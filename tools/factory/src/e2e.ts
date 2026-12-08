import { basename, join } from "node:path"
import { z } from "zod"
import { config, paths } from "./config.ts"
import { asAgent, exec } from "./exec.ts"
import { ghExec, ghExecOk } from "./github-auth.ts"
import { isDryRun } from "./github.ts"
import { isFlowPath } from "./router.ts"
import type { WorkOrder } from "./schemas.ts"

const e2eResultSchema = z.object({ ok: z.boolean(), screenshots: z.array(z.string()), error: z.string().nullable() })

export function storedFlow(issueNumber: number): string {
  return join(paths.flowsDir, `issue-${issueNumber}.e2e.ts`)
}

/** Moves the investigator's flow out of the worktree, as the agent, so only the spec gets committed. */
export async function stashFlow(order: WorkOrder): Promise<void> {
  const dest = storedFlow(order.source.number)
  await exec(asAgent(["rm", "-f", "--", dest]))
  const flow = order.findings?.e2eFlowPath
  if (!flow || !isFlowPath(flow)) return
  await exec(asAgent(["mkdir", "-p", paths.flowsDir]))
  await exec(asAgent(["mv", "-f", "--", join(config.worktree, flow), dest]))
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** Screenshots sit in an agent-writable directory, so they are read as the agent and must be PNGs. */
async function readScreenshot(path: string, outDir: string): Promise<Uint8Array | null> {
  if (!path.startsWith(`${outDir}/`) || path.includes("/../") || !path.endsWith(".png")) return null
  const proc = Bun.spawn(asAgent(["cat", "--", path]), { stdout: "pipe", stderr: "ignore" })
  const bytes = new Uint8Array(await new Response(proc.stdout).arrayBuffer())
  if ((await proc.exited) !== 0) return null
  return PNG_SIGNATURE.every((b, i) => bytes[i] === b) ? bytes : null
}

export function panelFor(order: WorkOrder): "admin" | "vendor" {
  const s = order.classification?.surfaces ?? []
  return s.includes("admin-ui") && !s.includes("vendor-ui") ? "admin" : "vendor"
}

async function evidenceBranchExists(): Promise<boolean> {
  const res = await ghExec(["api", `repos/${config.repo}/git/ref/heads/${config.evidenceBranch}`])
  return res.code === 0
}

async function createEvidenceBranch(): Promise<void> {
  const api = (path: string, body: unknown) =>
    ghExecOk(["api", "--method", "POST", `repos/${config.repo}/${path}`, "--input", "-"], { input: JSON.stringify(body) })
  const tree = JSON.parse(
    await api("git/trees", {
      tree: [{ path: "README.md", mode: "100644", type: "blob", content: "Screenshots attached to factory pull requests.\n" }],
    }),
  ) as { sha: string }
  const commit = JSON.parse(await api("git/commits", { message: "chore: start factory evidence", tree: tree.sha, parents: [] })) as { sha: string }
  await api("git/refs", { ref: `refs/heads/${config.evidenceBranch}`, sha: commit.sha })
}

async function upload(bytes: Uint8Array, remotePath: string): Promise<string> {
  const body = {
    message: `chore: evidence ${remotePath}`,
    branch: config.evidenceBranch,
    content: Buffer.from(bytes).toString("base64"),
  }
  await ghExecOk(["api", "--method", "PUT", `repos/${config.repo}/contents/${remotePath}`, "--input", "-"], {
    input: JSON.stringify(body),
  })
  return `https://github.com/${config.repo}/blob/${config.evidenceBranch}/${remotePath}?raw=true`
}

/** UI evidence only: failures are logged and never block the order. */
export async function captureUi(order: WorkOrder, label: "before" | "after", log: (msg: string) => void): Promise<{ label: string; url: string }[]> {
  if (!order.findings?.e2eFlowPath) return []
  const n = order.source.number
  const flow = storedFlow(n)
  const runId = `${Date.now()}`
  const outDir = join("/srv/worktrees/e2e-out", `issue-${n}`, `${label}-${runId}`)
  log(`#${n} e2e ${label}: ${flow} on the ${panelFor(order)} panel`)
  const res = await exec(
    asAgent(["bun", paths.runE2e, "--worktree", config.worktree, "--flow", flow, "--panel", panelFor(order), "--out", outDir]),
    { timeoutMs: 25 * 60_000 },
  )
  let result: z.infer<typeof e2eResultSchema>
  try {
    result = e2eResultSchema.parse(JSON.parse(res.stdout.trim().split("\n").at(-1) ?? ""))
  } catch {
    log(`#${n} e2e ${label} failed to report: ${(res.stderr || res.stdout).slice(-500)}`)
    return []
  }
  if (!result.ok || result.screenshots.length === 0) {
    log(`#${n} e2e ${label} produced no screenshots: ${result.error ?? "unknown"}`)
    return []
  }
  if (isDryRun()) {
    return result.screenshots.map((s) => ({ label, url: `file://${s}` }))
  }
  try {
    if (!(await evidenceBranchExists())) await createEvidenceBranch()
    const out: { label: string; url: string }[] = []
    for (const shot of result.screenshots) {
      const bytes = await readScreenshot(shot, outDir)
      if (!bytes) {
        log(`#${n} skipped ${shot}: not a PNG inside ${outDir}`)
        continue
      }
      out.push({ label, url: await upload(bytes, `issue-${n}/${runId}/${label}-${basename(shot)}`) })
    }
    return out
  } catch (err) {
    log(`#${n} evidence upload failed: ${err instanceof Error ? err.message : String(err)}`)
    return []
  }
}

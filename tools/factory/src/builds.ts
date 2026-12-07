import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { join } from "node:path"
import { exec, execOk, tail } from "./exec.ts"
import { locked } from "./lock.ts"

export type BuildTarget = { pkg: string; out: string }

// Specs and panels import built output (core's .medusa/server, the dashboards' dist), so a
// stale build hides source edits.
export const SPEC_BUILDS: BuildTarget[] = [
  { pkg: "packages/types", out: "dist" },
  { pkg: "packages/core", out: ".medusa" },
]

export function panelBuilds(panel: "admin" | "vendor"): BuildTarget[] {
  return [
    ...SPEC_BUILDS,
    { pkg: "packages/client", out: "dist" },
    { pkg: "packages/dashboard-sdk", out: "dist" },
    { pkg: "packages/dashboard-shared", out: "dist" },
    { pkg: `packages/${panel}`, out: "dist" },
  ]
}

const stampPath = (root: string, t: BuildTarget) => join(root, t.pkg, t.out, ".factory-src-hash")

export async function sourceHash(root: string, pkg: string): Promise<string> {
  const src = `${pkg}/src`
  const tracked = await execOk(["git", "ls-files", "-s", "--", src], { cwd: root })
  const diff = await execOk(["git", "diff", "HEAD", "--", src], { cwd: root })
  const untracked = (await execOk(["git", "ls-files", "--others", "--exclude-standard", "--", src], { cwd: root }))
    .split("\n")
    .filter(Boolean)
    .map((f) => `${f}:${statSync(join(root, f)).mtimeMs}`)
    .join("\n")
  return createHash("sha256").update(tracked).update(diff).update(untracked).digest("hex")
}

export async function stampBuilt(root: string, targets: BuildTarget[] = SPEC_BUILDS): Promise<void> {
  for (const t of targets) {
    if (existsSync(join(root, t.pkg, t.out))) writeFileSync(stampPath(root, t), await sourceHash(root, t.pkg))
  }
}

export async function rebuildChanged(root: string, log: (msg: string) => void, targets: BuildTarget[] = SPEC_BUILDS): Promise<void> {
  for (const t of targets) {
    const stamp = stampPath(root, t)
    const hash = await sourceHash(root, t.pkg)
    if (existsSync(stamp) && readFileSync(stamp, "utf8") === hash) continue
    log(`rebuilding ${t.pkg} (sources changed since the last build)`)
    // The dashboards' declaration build runs out of heap at Node's default limit.
    const res = await exec(locked(["bun", "run", "build"], 15 * 60), {
      cwd: join(root, t.pkg),
      env: { NODE_OPTIONS: "--max-old-space-size=4096" },
    })
    if (res.code !== 0) throw new Error(`build of ${t.pkg} failed:\n${tail(res.stdout + res.stderr, 40)}`)
    writeFileSync(stamp, hash)
  }
}

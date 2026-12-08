import { existsSync } from "node:fs"
import { join } from "node:path"
import { config } from "./config.ts"
import { exec, execOk } from "./exec.ts"
import { isDryRun } from "./github.ts"
import { gitAuth } from "./github-auth.ts"
import { protectedPaths } from "./router.ts"

const pushRepo = () => join(config.stateDir, "..", "push.git")

// The runner's own clone: agents never write to it, so git here runs only trusted config.
async function git(args: string[]): Promise<string> {
  const auth = await gitAuth()
  const cmd = ["git", "-C", pushRepo(), "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...auth.args, ...args]
  return (await execOk(cmd, { env: auth.env })).trim()
}

async function ensurePushRepo(): Promise<void> {
  if (existsSync(join(pushRepo(), "HEAD"))) return
  const auth = await gitAuth()
  await execOk(["git", ...auth.args, "clone", "--quiet", "--bare", "--filter=blob:none", `https://github.com/${config.repo}.git`, pushRepo()], { env: auth.env })
}

export class ProtectedChangeError extends Error {}

/**
 * Takes the branch from the agent's bundle, re-checks it where agents cannot interfere, and
 * pushes it. The lease is the sha this runner last pushed, so commits someone else pushed to
 * the branch are never overwritten.
 */
export async function publish(opts: {
  bundlePath: string
  branch: string
  baseSha: string
  specPath: string | null
  specSha: string | undefined
  lastPushedSha: string | undefined
}): Promise<string> {
  await ensurePushRepo()
  await git(["fetch", "--quiet", "origin", `+refs/heads/${config.baseBranch}:refs/heads/${config.baseBranch}`])
  const ref = `refs/factory/${opts.branch}`
  await git(["fetch", "--quiet", "--no-tags", opts.bundlePath, `+refs/heads/${opts.branch}:${ref}`])
  const head = await git(["rev-parse", ref])

  const changed = (await git(["diff", "--name-only", "-z", opts.baseSha, head])).split("\0").filter(Boolean)
  const blocked = protectedPaths(changed, null)
  if (blocked.length) throw new ProtectedChangeError(`the branch changes protected paths: ${blocked.join(", ")}`)
  if (opts.specPath && opts.specSha) {
    const before = await exec(["git", "-C", pushRepo(), "rev-parse", `${opts.specSha}:${opts.specPath}`])
    const after = await exec(["git", "-C", pushRepo(), "rev-parse", `${head}:${opts.specPath}`])
    if (before.stdout.trim() !== after.stdout.trim()) {
      throw new ProtectedChangeError(`the reproducing spec ${opts.specPath} changed after it was committed`)
    }
  }

  if (isDryRun()) {
    console.log(`[dry-run] push ${head.slice(0, 9)} to ${opts.branch} (lease ${opts.lastPushedSha?.slice(0, 9) ?? "new branch"})`)
    return head
  }
  await git([
    "push",
    "--quiet",
    `--force-with-lease=refs/heads/${opts.branch}:${opts.lastPushedSha ?? ""}`,
    "origin",
    `${ref}:refs/heads/${opts.branch}`,
  ])
  return head
}

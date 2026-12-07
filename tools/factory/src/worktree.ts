import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { dirname, join, normalize } from "node:path"
import { config, paths } from "./config.ts"
import { asAgent, exec, execOk, tail } from "./exec.ts"
import { locked, waitForQuiet } from "./lock.ts"

const worktree = () => config.worktree

// The shared worktree and its repository belong to the agent user. The runner only touches
// them through these agent-side git calls, never as itself.
export async function git(args: string[], cwd = worktree()): Promise<string> {
  return (await execOk(asAgent(["git", "-C", cwd, "-c", "core.hooksPath=/dev/null", ...args]))).trim()
}

async function gitRaw(args: string[]): Promise<string> {
  return execOk(asAgent(["git", "-C", worktree(), "-c", "core.hooksPath=/dev/null", ...args]))
}

export async function ensureWorktree(): Promise<void> {
  if (existsSync(join(worktree(), ".git"))) return
  await git(["fetch", "--quiet", "origin", config.baseBranch], config.repoDir)
  await git(["worktree", "add", "--detach", worktree(), `origin/${config.baseBranch}`], config.repoDir)
}

function lockHash(): string {
  return createHash("sha256").update(readFileSync(join(worktree(), "bun.lock"))).digest("hex")
}

// bun creates node_modules without group write, so the runner keeps this stamp in its own dir.
const installStamp = () => join(dirname(config.stateDir), "worktree-lock-hash")

export function needsInstall(): boolean {
  const stamp = installStamp()
  return !existsSync(stamp) || readFileSync(stamp, "utf8") !== lockHash()
}

export async function prepare(log: (msg: string) => void, force = false): Promise<void> {
  await ensureWorktree()
  if (!force && !needsInstall()) return
  await waitForQuiet(60 * 60_000, log)
  log("bun install --frozen-lockfile (heavy)")
  const install = await exec(asAgent(locked(["bun", "install", "--frozen-lockfile"], 45 * 60)), { cwd: worktree() })
  if (install.code !== 0) throw new Error(`bun install failed:\n${tail(install.stdout + install.stderr, 30)}`)
  log("build integration-test dependencies (turbo --concurrency=1)")
  const build = await exec(
    asAgent(locked(["bunx", "turbo", "run", "build", "--concurrency=1", "--filter=@mercurjs/integration-tests^..."], 45 * 60)),
    { cwd: worktree() },
  )
  if (build.code !== 0) throw new Error(`build failed:\n${tail(build.stdout + build.stderr, 40)}`)
  await execOk(asAgent(["bun", paths.runSpec, "--stamp", "--cwd", worktree()]))
  mkdirSync(dirname(installStamp()), { recursive: true })
  writeFileSync(installStamp(), lockHash())
}

/** Ignored files (node_modules, builds) survive the checkout. */
export async function checkoutBranch(branch: string): Promise<string> {
  await ensureWorktree()
  await git(["fetch", "--quiet", "origin", config.baseBranch])
  await git(["checkout", "--quiet", "-f", "-B", branch, `origin/${config.baseBranch}`])
  await git(["clean", "-fdq"])
  return git(["rev-parse", "HEAD"])
}

export async function resumeBranch(branch: string): Promise<string> {
  await ensureWorktree()
  await git(["checkout", "--quiet", "-f", branch])
  await git(["clean", "-fdq"])
  return git(["rev-parse", "HEAD"])
}

export async function detachAt(sha: string): Promise<void> {
  await git(["checkout", "--quiet", "-f", "--detach", sha])
  await git(["clean", "-fdq"])
  if ((await git(["status", "--porcelain"])) !== "") throw new Error(`worktree is not clean at ${sha}`)
}

/** Rejects absolute paths and anything that climbs out of the repository. */
export function safeRepoPath(path: string): string {
  const clean = normalize(path)
  if (clean.startsWith("/") || clean === ".." || clean.startsWith("../") || clean.includes("\0")) {
    throw new Error(`unsafe repository path: ${JSON.stringify(path)}`)
  }
  return clean
}

/** Parses `git status --porcelain=v1 -z`; a rename or copy carries its source path as an extra field. */
export function parsePorcelainZ(output: string): string[] {
  const fields = output.split("\0")
  const out: string[] = []
  for (let i = 0; i < fields.length; i++) {
    const entry = fields[i] ?? ""
    if (entry.length < 4) continue
    out.push(entry.slice(3))
    if (entry[0] === "R" || entry[0] === "C") i++
  }
  return out
}

export async function changedPaths(base: string): Promise<string[]> {
  const committed = (await gitRaw(["diff", "--name-only", "-z", `${base}...HEAD`])).split("\0")
  const working = parsePorcelainZ(await gitRaw(["status", "--porcelain=v1", "-z", "--untracked-files=all"]))
  return [...new Set([...committed, ...working].filter(Boolean))].map(safeRepoPath).sort()
}

export async function revertPaths(base: string, targets: string[]): Promise<void> {
  for (const p of targets.map(safeRepoPath)) {
    const tracked = (await exec(asAgent(["git", "-C", worktree(), "cat-file", "-e", `${base}:${p}`]))).code === 0
    if (tracked) await git(["checkout", base, "--", p])
    else await execOk(asAgent(["rm", "-rf", "--", join(worktree(), p)]))
  }
}

export async function diffStat(base: string): Promise<string> {
  return git(["diff", "--stat", base])
}

export async function commit(changed: string[], message: string, identity: { name: string; email: string }): Promise<string> {
  await git(["add", "-A", "--", ...changed.map(safeRepoPath)])
  await git(["-c", `user.name=${identity.name}`, "-c", `user.email=${identity.email}`, "commit", "--quiet", "--no-verify", "-m", message])
  return git(["rev-parse", "HEAD"])
}

export async function resetHard(sha: string): Promise<void> {
  await git(["reset", "--quiet", "--hard", sha])
  await git(["clean", "-fdq"])
}

/** Agent-written files are read through the agent user, so a symlink cannot reach the runner's files. */
export async function readAsAgent(relativePath: string): Promise<string | null> {
  const res = await exec(asAgent(["cat", "--", join(worktree(), safeRepoPath(relativePath))]))
  return res.code === 0 ? res.stdout : null
}

/** The branch leaves the worktree as a bundle: plain data the runner fetches into its own clone. */
export async function bundle(branch: string, baseSha: string, issueNumber: number): Promise<string> {
  const dir = join(dirname(worktree()), "bundles")
  const file = join(dir, `issue-${issueNumber}.bundle`)
  await execOk(asAgent(["mkdir", "-p", dir]))
  await git(["bundle", "create", file, branch, `^${baseSha}`])
  return file
}

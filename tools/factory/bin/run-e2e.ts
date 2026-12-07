#!/usr/bin/env bun
// Runs one e2e flow against the worktree's stack (API + one panel) and copies its screenshots
// out. Runs as the agent user, under the heavy lock. Prints one JSON line.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { APP_DIR, paths, readClaudeToken } from "../src/config.ts"
import { exec, tail } from "../src/exec.ts"
import { locked, waitForQuiet } from "../src/lock.ts"

const API_PORT = 9100
const PANEL_PORT = 7100

function arg(name: string): string {
  const i = process.argv.indexOf(`--${name}`)
  const value = i > -1 ? process.argv[i + 1] : undefined
  if (!value) throw new Error(`missing --${name}`)
  return value
}

function findPngs(dir: string): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile() && entry.name.endsWith(".png") && entry.parentPath.includes("screenshots")) out.push(join(entry.parentPath, entry.name))
  }
  return out.sort()
}

async function main(): Promise<void> {
  const worktree = resolve(arg("worktree"))
  const flow = resolve(arg("flow"))
  const panel = arg("panel") === "admin" ? "admin" : "vendor"
  const outDir = resolve(arg("out"))
  const allowed = [join(worktree, "tools/factory/e2e/flows/"), `${paths.flowsDir}/`]
  if (!allowed.some((dir) => flow.startsWith(dir)) || !existsSync(flow)) {
    throw new Error(`refusing flow ${flow}`)
  }

  const runDir = "/srv/worktrees/e2e-run"
  rmSync(runDir, { recursive: true, force: true })
  mkdirSync(join(runDir, "tests"), { recursive: true })
  symlinkSync(join(APP_DIR, "node_modules"), join(runDir, "node_modules"))
  cpSync(join(APP_DIR, "e2e", "e2e.config.ts"), join(runDir, "e2e.config.ts"))
  cpSync(flow, join(runDir, "tests", "flow.e2e.ts"))
  writeFileSync(join(runDir, "package.json"), JSON.stringify({ name: "factory-e2e-run", private: true, type: "module" }))

  await waitForQuiet(30 * 60_000, (m) => console.error(`[run-e2e] ${m}`))
  const res = await exec(locked(["node", join(APP_DIR, "node_modules", "e2e", "dist", "cli", "bin.js"), "run", "tests/flow.e2e.ts", "--retries", "0"], 20 * 60), {
    cwd: runDir,
    env: {
      CLAUDE_CODE_OAUTH_TOKEN: readClaudeToken(),
      CLAUDECODE: undefined,
      E2E_TELEMETRY_DISABLED: "1",
      FACTORY_LOCK_HELD: "1",
      FACTORY_STACK: join(APP_DIR, "e2e", "stack.sh"),
      FACTORY_WORKTREE: worktree,
      FACTORY_PANEL: panel,
      FACTORY_API_PORT: String(API_PORT),
      FACTORY_PANEL_PORT: String(PANEL_PORT),
    },
  })

  const shots = findPngs(join(runDir, ".e2e", "results"))
  mkdirSync(outDir, { recursive: true })
  const copied = shots.map((s, i) => {
    const dest = join(outDir, `${String(i + 1).padStart(2, "0")}-${s.split("/").at(-1)}`)
    cpSync(s, dest)
    return dest
  })
  const ok = res.code === 0 || copied.length > 0
  const stackLog = join(runDir, "stack.log")
  const stackTail = existsSync(stackLog) ? `\n--- stack.log ---\n${tail(readFileSync(stackLog, "utf8"), 40)}` : ""
  console.log(JSON.stringify({ ok, screenshots: copied, error: res.code === 0 ? null : tail(res.stdout + res.stderr, 15) + stackTail }))
}

main().catch((err: unknown) => {
  console.log(JSON.stringify({ ok: false, screenshots: [], error: err instanceof Error ? err.message : String(err) }))
  process.exit(1)
})

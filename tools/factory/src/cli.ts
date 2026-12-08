import { existsSync, mkdirSync, statfsSync } from "node:fs"
import { dirname, join } from "node:path"
import { config, LABELS } from "./config.ts"
import { asAgent, exec } from "./exec.ts"
import { captureEval, caseSchema, runClassifierEval } from "./evals.ts"
import * as github from "./github.ts"
import { ghExec, self, usesApp } from "./github-auth.ts"
import { advance, isTerminal, isWaiting, recordCrash, resumeFromSession, steered, type StageLimit } from "./pipeline.ts"
import type { WorkOrder } from "./schemas.ts"
import { listOrders, loadOrder, newWorkOrder, saveOrder, setStateDir } from "./store.ts"
import { changedPaths, needsInstall, prepare } from "./worktree.ts"

const log = (msg: string) => console.log(`[factory ${new Date().toISOString().slice(11, 19)}] ${msg}`)

function flag(args: string[], name: string): boolean {
  return args.includes(`--${name}`)
}

function option(args: string[], name: string): string | undefined {
  const i = args.indexOf(`--${name}`)
  return i > -1 ? args[i + 1] : undefined
}

const LOCKED_ENV = "FACTORY_RUN_LOCKED"
const LOCK_BUSY = 75

/**
 * Re-runs this command under `flock -n` on the run lock, so one run (or prepare) owns the
 * worktree at a time and a crashed run never leaves a stale lock behind.
 */
async function underRunLock(): Promise<number | null> {
  if (process.env[LOCKED_ENV] === "1") return null
  mkdirSync(dirname(config.runLock), { recursive: true })
  const proc = Bun.spawn(["flock", "-n", "-E", String(LOCK_BUSY), config.runLock, process.execPath, ...process.argv.slice(1)], {
    env: { ...process.env, [LOCKED_ENV]: "1" },
    stdio: ["inherit", "inherit", "inherit"],
  })
  const code = await proc.exited
  if (code === LOCK_BUSY) {
    log("another factory run is in progress")
    return 0
  }
  return code
}

async function doctor(): Promise<boolean> {
  const results: [string, boolean, string][] = []
  const check = async (name: string, fn: () => Promise<string>) => {
    try {
      results.push([name, true, await fn()])
    } catch (err) {
      results.push([name, false, err instanceof Error ? err.message.split("\n")[0] ?? "" : String(err)])
    }
  }
  const run = async (cmd: string[]) => {
    const r = await exec(cmd)
    if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || `exit ${r.code}`)
    return r.stdout.trim()
  }
  await check("node ≥ 24.9", async () => {
    const v = await run(["node", "-v"])
    const [major = 0, minor = 0] = v.slice(1).split(".").map(Number)
    if (major < 24 || (major === 24 && minor < 9)) throw new Error(v)
    return v
  })
  await check("bun 1.3.8", async () => {
    const v = await run(["bun", "--version"])
    if (v !== "1.3.8") throw new Error(v)
    return v
  })
  await check("github identity", async () => {
    const me = await self()
    if (!usesApp()) return `${me.login} (gh login; set FACTORY_GH_AUTH=app on the server)`
    return me.login
  })
  await check("repo access", async () => {
    const r = await ghExec(["api", `repos/${config.repo}`, "--jq", ".full_name"])
    if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim())
    return r.stdout.trim()
  })
  await check("postgres", async () => run(["pg_isready", "-h", "localhost"]))
  await check("redis", async () => run(["redis-cli", "ping"]))
  await check(`sudo as ${config.agentUser}`, async () => run(asAgent(["id", "-un"])))
  await check("claude (agent user)", async () => run(asAgent(["claude", "--version"])))
  await check("claude token readable", async () => run(asAgent(["test", "-r", config.claudeEnvFile])).then(() => config.claudeEnvFile))
  await check("paseo credential readable", async () => run(asAgent(["test", "-r", config.paseoCredential])).then(() => "ok"))
  await check("agent cannot read gh token", async () => {
    const r = await exec(asAgent(["cat", join(process.env.HOME ?? "/home/factory", ".config", "gh", "hosts.yml")]))
    if (r.code === 0) throw new Error("agent user can read the runner's GitHub token")
    return "denied"
  })
  await check("agent cannot read the App key", async () => {
    if (!usesApp()) return "skipped (gh login)"
    const r = await exec(asAgent(["cat", config.githubApp.keyPath]))
    if (r.code === 0) throw new Error(`agent user can read ${config.githubApp.keyPath}`)
    return "denied"
  })
  await check("labels", async () => {
    const r = await ghExec(["label", "list", "--repo", config.repo, "--limit", "200", "--json", "name", "--jq", ".[].name"])
    if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim())
    const names = r.stdout.trim()
    const missing = [config.triggerLabel, ...Object.values(LABELS)].filter((l) => !names.split("\n").includes(l))
    if (missing.length) throw new Error(`missing: ${missing.join(", ")} (created on the first live run)`)
    return "all present"
  })
  await check("disk ≥ 20 GB free", async () => {
    const s = statfsSync("/srv")
    const gb = (s.bavail * s.bsize) / 1e9
    if (gb < 20) throw new Error(`${gb.toFixed(1)} GB`)
    return `${gb.toFixed(0)} GB`
  })
  await check("worktree", async () => {
    if (!existsSync(join(config.worktree, ".git"))) throw new Error(`${config.worktree} missing; run prepare`)
    return needsInstall() ? "needs install (run prepare)" : "installed"
  })
  await check("state dir", async () => {
    mkdirSync(config.stateDir, { recursive: true })
    return config.stateDir
  })
  for (const [name, ok, detail] of results) console.log(`${ok ? "✓" : "✗"} ${name.padEnd(28)} ${detail}`)
  return results.every(([name, ok]) => ok || name === "labels")
}

function printStatus(orders: WorkOrder[]): void {
  if (orders.length === 0) {
    console.log("no work orders")
    return
  }
  for (const o of orders.sort((a, b) => a.source.number - b.source.number)) {
    const route = o.route ? `${o.route.lane}${o.route.approvalRequired ? "+approval" : ""} ` : ""
    const pr = o.pr?.url ? ` ${o.pr.url}` : ""
    console.log(`#${String(o.source.number).padEnd(6)} ${o.status.padEnd(20)} ${route}rev ${o.revisions} ${o.updatedAt.slice(0, 16)}${pr}  ${o.source.title.slice(0, 60)}`)
  }
}

async function safeAdvance(order: WorkOrder, limit: StageLimit): Promise<WorkOrder> {
  try {
    return await advance(order, { limit, log })
  } catch (err) {
    return recordCrash(order, err, log)
  }
}

/**
 * Waiting orders are cheap to check and advance in place; the run then spends itself on an
 * in-flight order or the lowest-numbered new issue.
 */
async function pickNext(dryRun: boolean, limit: StageLimit): Promise<WorkOrder | null> {
  const orders = listOrders().sort((a, b) => a.source.number - b.source.number)
  const inFlight = orders.find((o) => !isTerminal(o.status) && !isWaiting(o.status))
  if (inFlight) return inFlight
  for (const o of orders.filter((x) => x.parked)) {
    if (await steered(o).catch(() => false)) {
      log(`#${o.source.number} resuming the ${o.parked?.stage} session a maintainer steered`)
      return resumeFromSession(o)
    }
  }
  for (const o of orders.filter((x) => isWaiting(x.status))) {
    const moved = await safeAdvance(o, limit)
    if (moved.status !== o.status) log(`#${o.source.number} moved ${o.status} → ${moved.status}`)
  }
  const byNumber = new Map(orders.map((o) => [o.source.number, o]))
  for (const n of await github.listTriggeredIssues()) {
    const existing = byNumber.get(n)
    // A final status removes the trigger label, so finding it again means it was re-added.
    if (existing && !isTerminal(existing.status)) continue
    log(`#${n} ${existing ? "restarted" : "new"} work order${dryRun ? " (dry run)" : ""}`)
    return saveOrder(newWorkOrder(await github.fetchIssue(n)))
  }
  return null
}

async function runCommand(args: string[]): Promise<void> {
  const dryRun = flag(args, "dry-run")
  const untilArg = option(args, "until")
  if (untilArg && !["classify", "investigate", "build", "verify"].includes(untilArg)) throw new Error(`bad --until ${untilArg}`)
  const limit = (untilArg ?? null) as StageLimit
  github.setDryRun(dryRun)
  if (dryRun) setStateDir(join(config.stateDir, "dry-run"))
  const issueArg = option(args, "issue")
  if (!dryRun) await github.ensureLabels()
  let order: WorkOrder | null
  if (issueArg) {
    const n = Number(issueArg)
    const existing = loadOrder(n)
    if (existing && flag(args, "restart")) log(`#${n} restarting from received`)
    order = existing && !flag(args, "restart") ? existing : saveOrder(newWorkOrder(await github.fetchIssue(n)))
  } else {
    order = await pickNext(dryRun, limit)
  }
  if (!order) {
    log("nothing to do")
    return
  }
  const done = await safeAdvance(order, limit)
  log(`#${done.source.number} ${done.status}${done.pr?.url ? ` ${done.pr.url}` : ""}`)
}

async function evalCommand(args: string[]): Promise<boolean> {
  const sub = args[0]
  if (sub === "classify") return runClassifierEval("fixtures")
  if (sub === "run") return runClassifierEval("evals")
  if (sub === "capture") {
    const n = Number(args[1])
    const order = loadOrder(n)
    if (!order) throw new Error(`no work order for #${n}`)
    const outcome = option(args, "outcome")
    if (!outcome) throw new Error("--outcome proceed|clarify|wait|stop|ignore is required")
    const actionableArg = option(args, "actionable")
    const expected = caseSchema.shape.expected.parse({
      type: option(args, "type") ?? order.classification?.type ?? "unknown",
      actionable: actionableArg ? actionableArg === "true" : outcome !== "clarify",
      outcome,
    })
    const allowed = order.baseSha ? await changedPaths(order.baseSha).catch(() => []) : []
    console.log(`captured ${captureEval(order, expected, allowed, option(args, "note"))}`)
    return true
  }
  throw new Error("usage: factory eval classify | run | capture <n> --outcome <o> [--type t] [--actionable bool] [--note text]")
}

const USAGE = `usage: bun run factory <command>
  doctor                          check the server, tools, auth and worktree
  prepare [--force]               create, install and build the factory worktree (heavy)
  run [--issue n] [--restart] [--dry-run] [--until classify|investigate|build|verify]
  resume <n>                      same as run --issue <n>
  status [--dry-run]              list work orders
  eval classify | run | capture <n> --outcome <o>`

async function main(): Promise<void> {
  process.umask(0o002)
  const [cmd, ...args] = process.argv.slice(2)
  if (cmd === "run" || cmd === "resume" || cmd === "prepare") {
    const code = await underRunLock()
    if (code !== null) process.exit(code)
  }
  switch (cmd) {
    case "doctor":
      process.exit((await doctor()) ? 0 : 1)
    case "prepare":
      await prepare(log, flag(args, "force"))
      log("worktree ready")
      return
    case "run":
      return runCommand(args)
    case "resume":
      if (!args[0]) throw new Error("usage: factory resume <issue>")
      return runCommand(["--issue", args[0], ...args.slice(1)])
    case "status":
      if (flag(args, "dry-run")) setStateDir(join(config.stateDir, "dry-run"))
      printStatus(listOrders())
      return
    case "eval":
      process.exit((await evalCommand(args)) ? 0 : 1)
    default:
      console.log(USAGE)
      process.exit(cmd ? 1 : 0)
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})

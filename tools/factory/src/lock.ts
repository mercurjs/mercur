import { closeSync, mkdirSync, openSync } from "node:fs"
import { dirname } from "node:path"
import { config, HEAVY_PATTERN } from "./config.ts"
import { exec } from "./exec.ts"

async function ancestors(): Promise<Set<number>> {
  const out = new Set<number>([process.pid])
  let pid = process.ppid
  while (pid > 1 && !out.has(pid)) {
    out.add(pid)
    const res = await exec(["ps", "-o", "ppid=", "-p", String(pid)])
    pid = Number(res.stdout.trim())
    if (!Number.isFinite(pid)) break
  }
  return out
}

export async function foreignHeavy(): Promise<string[]> {
  const res = await exec(["pgrep", "-fl", HEAVY_PATTERN])
  if (res.code !== 0) return []
  const mine = await ancestors()
  return res.stdout
    .trim()
    .split("\n")
    .filter((line) => line && !mine.has(Number(line.split(" ")[0])))
}

export async function waitForQuiet(maxWaitMs = 30 * 60_000, log: (msg: string) => void = console.error): Promise<void> {
  const deadline = Date.now() + maxWaitMs
  let announced = false
  for (;;) {
    const running = await foreignHeavy()
    if (running.length === 0) return
    if (Date.now() > deadline) throw new Error(`heavy commands still running: ${running.join("; ")}`)
    if (!announced) {
      log(`waiting for heavy commands to finish: ${running.join("; ")}`)
      announced = true
    }
    await Bun.sleep(15_000)
  }
}

/**
 * Wraps a heavy command in the shared lock and a hard timeout. flock does not forward signals,
 * so the timeout runs inside the lock where it can reach the command itself. Children of a
 * command that already holds the lock set FACTORY_LOCK_HELD and must not take it again.
 */
export function locked(cmd: string[], timeoutSeconds: number, waitSeconds = 3600): string[] {
  const bounded = ["timeout", "-k", "10", String(timeoutSeconds), ...cmd]
  if (process.env.FACTORY_LOCK_HELD === "1") return bounded
  mkdirSync(dirname(config.heavyLock), { recursive: true })
  closeSync(openSync(config.heavyLock, "a"))
  return ["flock", "-w", String(waitSeconds), config.heavyLock, ...bounded]
}

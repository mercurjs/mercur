import { config } from "./config.ts"

export type ExecResult = { code: number; stdout: string; stderr: string; timedOut: boolean }

export type ExecOptions = {
  cwd?: string
  env?: Record<string, string | undefined>
  input?: string
  timeoutMs?: number
  inherit?: boolean
}

export async function exec(cmd: string[], opts: ExecOptions = {}): Promise<ExecResult> {
  const proc = Bun.spawn(cmd, {
    cwd: opts.cwd,
    env: { ...process.env, ...opts.env },
    stdin: opts.input === undefined ? "ignore" : new Blob([opts.input]),
    stdout: opts.inherit ? "inherit" : "pipe",
    stderr: opts.inherit ? "inherit" : "pipe",
  })
  let timedOut = false
  const timer = opts.timeoutMs
    ? setTimeout(() => {
        timedOut = true
        proc.kill("SIGTERM")
        setTimeout(() => proc.kill("SIGKILL"), 10_000)
      }, opts.timeoutMs)
    : null
  const [stdout, stderr] = opts.inherit
    ? ["", ""]
    : await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
  const code = await proc.exited
  if (timer) clearTimeout(timer)
  return { code, stdout, stderr, timedOut }
}

export async function execOk(cmd: string[], opts: ExecOptions = {}): Promise<string> {
  const res = await exec(cmd, opts)
  if (res.code !== 0) {
    throw new Error(`${cmd.slice(0, 4).join(" ")} exited ${res.code}: ${(res.stderr || res.stdout).trim().slice(-2000)}`)
  }
  return res.stdout
}

/**
 * Anything that executes repository code (installs, builds, specs, agents) runs as the
 * agent user, which holds no GitHub credentials. The runner user only does git and gh.
 */
export function asAgent(cmd: string[]): string[] {
  if (process.env.FACTORY_NO_SUDO === "1") return cmd
  // sudo forces umask 022; the shared worktree needs group-writable files.
  return ["sudo", "-n", "-u", config.agentUser, "-H", "--", "sh", "-c", 'umask 002; exec "$@"', "sh", ...cmd]
}

export function tail(text: string, lines: number): string {
  return text.trimEnd().split("\n").slice(-lines).join("\n")
}

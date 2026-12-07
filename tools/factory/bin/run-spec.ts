#!/usr/bin/env bun
// The only test command a factory agent may run: one integration spec, under the heavy lock.
import { existsSync, readFileSync, rmSync } from "node:fs"
import { join, relative, resolve } from "node:path"
import { tmpdir } from "node:os"
import { rebuildChanged, stampBuilt } from "../src/builds.ts"
import { exec } from "../src/exec.ts"
import { locked, waitForQuiet } from "../src/lock.ts"
import { classifySpecRun, escapeRegex, formatSpecRun, specRunExitCode, type JestJson } from "../src/spec-result.ts"

function parseArgs(argv: string[]): { spec: string; cwd: string; json: boolean } {
  let cwd = process.cwd()
  let json = false
  const rest: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--json") json = true
    else if (arg === "--cwd") cwd = resolve(argv[++i] ?? ".")
    else if (arg) rest.push(arg)
  }
  if (rest.length !== 1) {
    console.error("usage: bun run-spec.ts <integration-tests/http/.../name.spec.ts> [--json]")
    process.exit(2)
  }
  return { spec: rest[0] ?? "", cwd, json }
}

async function main(): Promise<void> {
  if (process.argv.includes("--stamp")) {
    const i = process.argv.indexOf("--cwd")
    await stampBuilt(resolve(i > -1 ? (process.argv[i + 1] ?? ".") : "."))
    return
  }
  const { spec, cwd, json } = parseArgs(process.argv.slice(2))
  const log = (msg: string) => console.error(`[run-spec] ${msg}`)
  const abs = resolve(cwd, spec)
  const rel = relative(cwd, abs)
  if (!rel.startsWith("integration-tests/http/") || !rel.endsWith(".spec.ts") || !existsSync(abs)) {
    console.error(`refusing ${spec}: must be an existing integration-tests/http/**/*.spec.ts file`)
    process.exit(2)
  }

  await waitForQuiet(30 * 60_000, log)
  await rebuildChanged(cwd, log)

  const outFile = join(tmpdir(), `factory-spec-${process.pid}.json`)
  const started = Date.now()
  const res = await exec(
    locked(["bun", "run", "test:integration:http", "--", "--json", `--outputFile=${outFile}`, `^${escapeRegex(abs)}$`], 20 * 60),
    { cwd: join(cwd, "integration-tests") },
  )
  const raw = res.stdout + res.stderr
  let parsed: JestJson | null = null
  if (existsSync(outFile)) {
    parsed = JSON.parse(readFileSync(outFile, "utf8")) as JestJson
    rmSync(outFile, { force: true })
  }
  const run = classifySpecRun(parsed, rel, Date.now() - started, res.code === 124 ? `timed out\n${raw}` : raw)
  console.log(json ? JSON.stringify(run) : formatSpecRun(run))
  process.exit(specRunExitCode(run))
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(3)
})

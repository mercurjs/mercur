#!/usr/bin/env bun
// The only tsc command a factory agent may run: `tsc --noEmit` per touched package, under the heavy lock.
import { existsSync } from "node:fs"
import { join, relative, resolve } from "node:path"
import { exec, tail } from "../src/exec.ts"
import { locked, waitForQuiet } from "../src/lock.ts"

async function main(): Promise<void> {
  const cwd = process.cwd()
  const pkgs = process.argv.slice(2)
  if (pkgs.length === 0) {
    console.error("usage: bun tools/factory/bin/typecheck.ts <packages/...> [more packages]")
    process.exit(2)
  }
  for (const pkg of pkgs) {
    const rel = relative(cwd, resolve(cwd, pkg))
    if (!rel.startsWith("packages/") || rel.includes("..") || !existsSync(join(cwd, rel, "tsconfig.json"))) {
      console.error(`refusing ${pkg}: must be a package directory under packages/ with a tsconfig.json`)
      process.exit(2)
    }
  }
  await waitForQuiet(30 * 60_000, (m) => console.error(`[typecheck] ${m}`))
  let failed = false
  for (const pkg of pkgs) {
    const res = await exec(locked(["bunx", "tsc", "--noEmit", "-p", "tsconfig.json"], 10 * 60), { cwd: join(cwd, pkg) })
    const out = (res.stdout + res.stderr).trim()
    console.log(`${res.code === 0 ? "PASS" : "FAIL"} ${pkg}${out ? `\n${tail(out, 60)}` : ""}`)
    if (res.code !== 0) failed = true
  }
  process.exit(failed ? 1 : 0)
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(3)
})

import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { panelBuilds, rebuildChanged } from "../src/builds.ts"
import { exec } from "../src/exec.ts"

type Env = Record<string, string | undefined>
type Handle = { url: string; shutdown?: () => Promise<void>; close?: () => Promise<void> }
type Db = { url: string; drop: () => Promise<void> }

const worktree = process.env.FACTORY_WORKTREE ?? "/srv/worktrees/work"
const panel = process.env.FACTORY_PANEL === "admin" ? "admin" : "vendor"
const apiPort = Number(process.env.FACTORY_API_PORT ?? 9100)
const panelPort = Number(process.env.FACTORY_PANEL_PORT ?? 7100)
const stackDir = join(worktree, "e2e-tests", "src", "stack")
const log = (msg: string) => console.error(`[stack] ${msg}`)

function psqlEnv(): Env {
  return { PGPASSWORD: process.env.DB_PASSWORD ?? "postgres" }
}

async function psql(sql: string): Promise<string> {
  const host = process.env.DB_HOST ?? "localhost"
  const user = process.env.DB_USERNAME ?? "postgres"
  const res = await exec(["psql", "-h", host, "-U", user, "-d", "postgres", "-Atc", sql], { env: psqlEnv() })
  return res.stdout.trim()
}

/** A killed earlier run can leave databases and port holders behind. */
async function cleanLeftovers(): Promise<void> {
  for (const name of (await psql("select datname from pg_database where datname like 'mercur_e2e_%'")).split("\n").filter(Boolean)) {
    await psql(`drop database if exists "${name}" with (force)`)
  }
  for (const port of [apiPort, panelPort]) await exec(["fuser", "-k", "-TERM", `${port}/tcp`])
}

async function main(): Promise<void> {
  await rebuildChanged(worktree, log, panelBuilds(panel))

  const bins = join(worktree, "e2e-tests", "node_modules", ".bin")
  // Migration scripts only backfill existing rows, and some assume tables an empty database
  // lacks, so the throwaway DB is migrated without them.
  const shimDir = mkdtempSync(join(tmpdir(), "factory-medusa-"))
  writeFileSync(
    join(shimDir, "medusa"),
    `#!/bin/sh\nif [ "$1" = "db:migrate" ]; then shift; exec "${bins}/medusa" db:migrate --skip-scripts "$@"; fi\nexec "${bins}/medusa" "$@"\n`,
    { mode: 0o755 },
  )
  // e2e-tests' own seed resolves Medusa's rbac module, which withMercur no longer registers.
  const seedFile = join(shimDir, "seed.ts")
  writeFileSync(
    seedFile,
    [
      `import { createAdminUser } from "${join(worktree, "integration-tests", "helpers", "create-admin-user")}"`,
      `import { createSellerUser } from "${join(worktree, "e2e-tests", "helpers", "create-seller-user")}"`,
      "export default async function ({ container }: { container: Parameters<typeof createSellerUser>[0] }) {",
      '  await createAdminUser(null, { headers: {} }, container, { email: "admin@medusa.js" })',
      '  await createSellerUser(container, { email: "seller@medusa.js", name: "E2E Seller" })',
      "}",
      "",
    ].join("\n"),
  )
  process.env.PATH = `${shimDir}:${bins}:${join(worktree, "node_modules", ".bin")}:${process.env.PATH ?? ""}`
  const { loadEnv } = (await import(join(stackDir, "env.ts"))) as { loadEnv: () => void }
  const { createEphemeralDb } = (await import(join(stackDir, "db.ts"))) as { createEphemeralDb: (env: Env) => Promise<Db> }
  const { startMedusa } = (await import(join(stackDir, "medusa.ts"))) as { startMedusa: (env: Env, port: number) => Promise<Handle> }
  const { startDashboard } = (await import(join(stackDir, "dashboard.ts"))) as {
    startDashboard: (o: { root: string; port: number; backendUrl: string; vendorUrl?: string }) => Promise<Handle>
  }
  const { runSeed } = (await import(join(stackDir, "seed.ts"))) as { runSeed: (env: Env, exec: string) => void }
  const paths = (await import(join(stackDir, "paths.ts"))) as { ADMIN_HOST_DIR: string; VENDOR_HOST_DIR: string }

  loadEnv()
  await cleanLeftovers()
  const origin = `http://localhost:${panelPort}`
  const env: Env = {
    ...process.env,
    NODE_ENV: "test",
    STORE_CORS: "*",
    ADMIN_CORS: origin,
    VENDOR_CORS: origin,
    AUTH_CORS: origin,
  }
  const db = await createEphemeralDb(env)
  env.DATABASE_URL = db.url
  log(`seeding ${db.url.replace(/\/\/[^@]*@/, "//")}`)
  runSeed(env, seedFile)
  const medusa = await startMedusa(env, apiPort)
  const ui = await startDashboard({
    root: panel === "admin" ? paths.ADMIN_HOST_DIR : paths.VENDOR_HOST_DIR,
    port: panelPort,
    backendUrl: medusa.url,
  })
  log(`up: api ${medusa.url}, ${panel} ${ui.url}`)

  await new Promise(() => {})
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.stack ?? err.message : String(err))
  process.exit(1)
})

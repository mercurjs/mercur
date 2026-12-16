import fs from "fs"
import os from "os"
import path from "path"
import { afterEach, expect, test } from "vitest"
import type { ConfigEnv, Plugin, UserConfig } from "vite"
import { mercurDashboardPlugin } from "../plugin"

const roots: string[] = []
const originalEnv = {
  ADMIN_AUTH_TYPE: process.env.ADMIN_AUTH_TYPE,
  ADMIN_JWT_TOKEN_STORAGE_KEY: process.env.ADMIN_JWT_TOKEN_STORAGE_KEY,
}

type ConfigHook = (config: UserConfig, env: ConfigEnv) => Promise<UserConfig>

const defines = async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dashboard-defines-"))
  roots.push(root)
  fs.mkdirSync(path.join(root, "src"))
  fs.writeFileSync(path.join(root, "medusa-config.cjs"), "module.exports = {}")
  const plugin: Plugin = mercurDashboardPlugin({ medusaConfigPath: "medusa-config.cjs" })
  const config = await (plugin.config as ConfigHook)(
    { root, mode: "production" },
    { command: "build", mode: "production" },
  )
  return config.define ?? {}
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

test("auth globals fall back to Medusa's dashboard defaults when unset", async () => {
  delete process.env.ADMIN_AUTH_TYPE
  delete process.env.ADMIN_JWT_TOKEN_STORAGE_KEY
  const define = await defines()
  expect(define.__AUTH_TYPE__).toBe(JSON.stringify("session"))
  expect(define.__JWT_TOKEN_STORAGE_KEY__).toBe(JSON.stringify(""))
})

test("auth globals follow ADMIN_AUTH_TYPE and ADMIN_JWT_TOKEN_STORAGE_KEY", async () => {
  process.env.ADMIN_AUTH_TYPE = "jwt"
  process.env.ADMIN_JWT_TOKEN_STORAGE_KEY = "foo"
  const define = await defines()
  expect(define.__AUTH_TYPE__).toBe(JSON.stringify("jwt"))
  expect(define.__JWT_TOKEN_STORAGE_KEY__).toBe(JSON.stringify("foo"))
})

import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import type { ConfigEnv, UserConfig } from "vite"

import { mercurDashboardPlugin } from "../../../../packages/dashboard-sdk/src/plugin"

type ConfigHook = (config: UserConfig, env: ConfigEnv) => Promise<UserConfig>

const cloudAdminBundle = (): string | null => {
  const store = path.resolve(__dirname, "../../../../node_modules/.bun")
  const dir = fs
    .readdirSync(store)
    .find((entry) => entry.startsWith("@medusajs+cloud@"))
  if (!dir) return null
  return path.join(
    store,
    dir,
    "node_modules/@medusajs/cloud/.medusa/server/src/admin/index.mjs"
  )
}

describe("mercurDashboardPlugin build-time auth globals", () => {
  let root: string

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "dashboard-defines-"))
    fs.mkdirSync(path.join(root, "src"))
    fs.writeFileSync(path.join(root, "medusa-config.cjs"), "module.exports = {}")
  })

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  it("defines every global the bundled @medusajs/cloud admin extension reads", async () => {
    const bundle = cloudAdminBundle()
    expect(bundle).not.toBeNull()
    const source = fs.readFileSync(bundle as string, "utf-8")
    expect(source).toContain("__AUTH_TYPE__")
    expect(source).toContain("__JWT_TOKEN_STORAGE_KEY__")

    const plugin = mercurDashboardPlugin({ medusaConfigPath: "medusa-config.cjs" })
    const config = (plugin.config as ConfigHook)(
      { root, mode: "production" },
      { command: "build", mode: "production" }
    )
    const define = (await config).define ?? {}

    expect(Object.keys(define)).toEqual(
      expect.arrayContaining(["__AUTH_TYPE__", "__JWT_TOKEN_STORAGE_KEY__"])
    )
  })
})

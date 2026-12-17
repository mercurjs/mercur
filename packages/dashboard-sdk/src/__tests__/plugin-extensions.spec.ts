import fs from "fs"
import os from "os"
import path from "path"
import { afterEach, expect, test } from "vitest"
import { createServer } from "vite"
import { mercurDashboardPlugin } from "../plugin"
import { RESOLVED_ROUTES_MODULE } from "../constants"

const roots: string[] = []

const writeFile = (file: string, content: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

// Medusa's defineConfig adds @medusajs/draft-order and @medusajs/cloud to every
// project's plugins; both ship admin extensions built for Medusa's dashboard.
const PLUGINS = ["@medusajs/draft-order", "@medusajs/cloud", "loyalty-plugin"]

const createWorkspace = () => {
  const workspace = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "dashboard-plugin-extensions-")),
  )
  roots.push(workspace)

  const admin = path.join(workspace, "apps/admin")
  writeFile(path.join(admin, "index.html"), "<!doctype html><html></html>")
  writeFile(path.join(admin, "package.json"), JSON.stringify({ name: "admin" }))

  const api = path.join(workspace, "packages/api")
  writeFile(
    path.join(api, "medusa-config.cjs"),
    `module.exports = { plugins: ${JSON.stringify(PLUGINS.map((resolve) => ({ resolve })))} }`,
  )
  for (const name of PLUGINS) {
    const pluginRoot = path.join(api, "node_modules", name)
    writeFile(path.join(pluginRoot, "package.json"), JSON.stringify({ name }))
    writeFile(
      path.join(pluginRoot, ".medusa/server/src/admin/index.mjs"),
      "export default { routeModule: { routes: [] } }\n",
    )
  }

  return { workspace, admin }
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

test("admin extensions of Medusa's dashboard-only default plugins stay out of the panel", async () => {
  const { workspace, admin } = createWorkspace()
  const server = await createServer({
    root: admin,
    configFile: false,
    logLevel: "silent",
    server: { middlewareMode: true, ws: false, fs: { allow: [workspace] } },
    plugins: [mercurDashboardPlugin({ medusaConfigPath: "../../packages/api/medusa-config.cjs" })],
  })

  try {
    const source = await server.environments.client.pluginContainer.load(RESOLVED_ROUTES_MODULE)
    const code = typeof source === "string" ? source : source?.code
    if (!code) throw new Error("Expected the routes module")

    expect(code).toContain("node_modules/loyalty-plugin/.medusa/server/src/admin/index.mjs")
    expect(code).not.toContain("node_modules/@medusajs/cloud/")
    expect(code).not.toContain("node_modules/@medusajs/draft-order/")
  } finally {
    await server.close()
  }
}, 60000)

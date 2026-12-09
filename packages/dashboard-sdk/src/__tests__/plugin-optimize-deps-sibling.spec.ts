import fs from "fs"
import os from "os"
import path from "path"
import { afterEach, expect, test } from "vitest"
import { createServer, resolveConfig } from "vite"
import { mercurDashboardPlugin } from "../plugin"

const roots: string[] = []

const writeFile = (file: string, content: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

// The template layout: the plugin is a dependency of the API package only, so
// it can't be resolved from the panel's root (`apps/admin`).
const createWorkspace = () => {
  const workspace = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "dashboard-optimize-sibling-")),
  )
  roots.push(workspace)

  const admin = path.join(workspace, "apps/admin")
  writeFile(path.join(admin, "index.html"), "<!doctype html><html></html>")
  writeFile(path.join(admin, "package.json"), JSON.stringify({ name: "admin" }))

  const api = path.join(workspace, "packages/api")
  writeFile(
    path.join(api, "medusa-config.cjs"),
    `module.exports = { plugins: [{ resolve: "stripe-like-plugin" }] }`,
  )

  const pluginRoot = path.join(api, "node_modules/stripe-like-plugin")
  writeFile(
    path.join(pluginRoot, "package.json"),
    JSON.stringify({ name: "stripe-like-plugin", dependencies: { cronstrue: "*" } }),
  )
  writeFile(
    path.join(pluginRoot, "node_modules/cronstrue/package.json"),
    JSON.stringify({ name: "cronstrue", main: "dist/cronstrue.js" }),
  )
  writeFile(
    path.join(pluginRoot, "node_modules/cronstrue/dist/cronstrue.js"),
    `module.exports = { toString: function (cron) { return "every " + cron } }\n`,
  )
  const chunk = path.join(pluginRoot, ".medusa/server/src/admin/_chunks/schedule.mjs")
  writeFile(
    path.join(pluginRoot, ".medusa/server/src/admin/index.mjs"),
    `export { schedule } from "./_chunks/schedule.mjs";\n`,
  )
  writeFile(
    chunk,
    `import cronstrue from "cronstrue";\nexport const schedule = cronstrue.toString("* * * * *");\n`,
  )

  return { workspace, admin, chunk }
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

const plugin = () =>
  mercurDashboardPlugin({ medusaConfigPath: "../../packages/api/medusa-config.cjs" })

test("deps of a plugin installed beside the Medusa config are aliased and pre-bundled", async () => {
  const { admin } = createWorkspace()
  const config = await resolveConfig(
    { root: admin, configFile: false, plugins: [plugin()] },
    "serve",
  )

  expect(config.optimizeDeps.include).toContain("cronstrue")
  expect(config.optimizeDeps.include).not.toContain("stripe-like-plugin > cronstrue")
  const alias = config.resolve.alias.find(
    (entry) => entry.find instanceof RegExp && entry.find.test("cronstrue"),
  )
  if (!alias) throw new Error("expected an alias for cronstrue")

  const find = alias.find as RegExp
  expect(alias.replacement).toContain(
    path.join("packages/api/node_modules/stripe-like-plugin/node_modules/cronstrue"),
  )
  expect(find.test("cronstrue/i18n")).toBe(true)
  expect(find.test("cronstrue-extra")).toBe(false)
})

test("the plugin's CommonJS dep is served from the optimized deps, not raw", async () => {
  const { workspace, admin, chunk } = createWorkspace()
  const server = await createServer({
    root: admin,
    configFile: false,
    logLevel: "silent",
    server: { middlewareMode: true, ws: false, fs: { allow: [workspace] } },
    plugins: [plugin()],
  })

  try {
    const result = await server.transformRequest(`/@fs${chunk}`)
    expect(result?.code).toMatch(/\.vite\/deps\/cronstrue\.js/)
  } finally {
    await server.close()
  }
}, 60000)

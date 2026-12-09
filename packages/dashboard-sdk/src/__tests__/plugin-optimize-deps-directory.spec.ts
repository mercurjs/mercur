import fs from "fs"
import os from "os"
import path from "path"
import { afterEach, expect, test } from "vitest"
import { resolveConfig } from "vite"
import { mercurDashboardPlugin } from "../plugin"

const roots: string[] = []

const writeFile = (file: string, content: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

test("a plugin chunk importing a directory keeps the plugin extension and base", async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dashboard-directory-")))
  roots.push(root)
  fs.mkdirSync(path.join(root, "src"))

  const nodeModules = path.join(root, "node_modules")
  writeFile(
    path.join(nodeModules, "chunk-dep/package.json"),
    JSON.stringify({ name: "chunk-dep", main: "./index.js" }),
  )

  const pluginRoot = path.join(nodeModules, "directory-plugin")
  const adminDir = path.join(pluginRoot, ".medusa/server/src/admin")
  writeFile(path.join(pluginRoot, "package.json"), JSON.stringify({ name: "directory-plugin" }))
  writeFile(
    path.join(adminDir, "index.mjs"),
    `import "./_chunks";\nimport dep from "chunk-dep";\nexport default dep;\n`,
  )
  fs.mkdirSync(path.join(adminDir, "_chunks/nested"), { recursive: true })

  writeFile(
    path.join(root, "medusa-config.cjs"),
    [
      `module.exports = {`,
      `  modules: { admin_ui: { options: { appDir: ${JSON.stringify(root)}, path: "/dashboard" } } },`,
      `  plugins: [{ resolve: "directory-plugin" }],`,
      `}`,
    ].join("\n"),
  )

  const config = await resolveConfig(
    {
      root,
      configFile: false,
      plugins: [mercurDashboardPlugin({ medusaConfigPath: "medusa-config.cjs" })],
    },
    "serve",
  )

  expect(config.base).toBe("/dashboard/")
  expect(config.optimizeDeps.include).toContain("chunk-dep")
})

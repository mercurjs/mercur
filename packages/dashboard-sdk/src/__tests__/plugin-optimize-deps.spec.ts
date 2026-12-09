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

const writePackage = (dir: string, pkg: Record<string, unknown>) =>
  writeFile(path.join(dir, "package.json"), JSON.stringify(pkg))

const createProject = () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dashboard-optimize-")))
  roots.push(root)
  fs.mkdirSync(path.join(root, "src"))

  const nodeModules = path.join(root, "node_modules")
  for (const name of ["@mercurjs/dashboard-shared", "@tanstack/react-table", "@hookform/resolvers"]) {
    writePackage(path.join(nodeModules, name), { name, exports: { ".": { import: "./index.js" } } })
  }

  const pluginRoot = path.join(nodeModules, "stripe-like-plugin")
  writePackage(pluginRoot, {
    name: "stripe-like-plugin",
    peerDependencies: {
      "@mercurjs/dashboard-shared": "*",
      "@tanstack/react-table": "*",
      "@hookform/resolvers": "*",
    },
    dependencies: { cronstrue: "*" },
  })
  writePackage(path.join(pluginRoot, "node_modules", "cronstrue"), { name: "cronstrue" })
  writeFile(
    path.join(pluginRoot, ".medusa/server/src/admin/index.mjs"),
    [
      `import { DataTable } from "@mercurjs/dashboard-shared";`,
      `import { createColumnHelper } from "@tanstack/react-table";`,
      `import { zodResolver } from "@hookform/resolvers/zod";`,
      `import { missing } from "not-installed";`,
      `export { schedule } from "./_chunks/schedule.mjs";`,
      `export default { DataTable, createColumnHelper, zodResolver, missing };`,
    ].join("\n"),
  )
  writeFile(
    path.join(pluginRoot, ".medusa/server/src/admin/_chunks/schedule.mjs"),
    `import cronstrue from "cronstrue";\nexport const schedule = cronstrue;\n`,
  )

  writeFile(
    path.join(root, "medusa-config.cjs"),
    `module.exports = { plugins: [{ resolve: "stripe-like-plugin" }] }`,
  )

  return root
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

test("bare imports of a prebuilt plugin entry in node_modules are pre-bundled", async () => {
  const root = createProject()
  const config = await resolveConfig(
    {
      root,
      configFile: false,
      plugins: [mercurDashboardPlugin({ medusaConfigPath: "medusa-config.cjs" })],
    },
    "serve",
  )

  const include = config.optimizeDeps.include ?? []
  expect(include).toEqual(
    expect.arrayContaining([
      "@mercurjs/dashboard-shared",
      "@tanstack/react-table",
      "@hookform/resolvers/zod",
      "stripe-like-plugin > cronstrue",
    ]),
  )
  expect(include.some((id) => id.includes("not-installed"))).toBe(false)
  expect(include).not.toContain("cronstrue")
})

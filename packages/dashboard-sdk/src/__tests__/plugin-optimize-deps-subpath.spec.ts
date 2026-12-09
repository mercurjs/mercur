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

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

test("un-exported subpaths of an installed package are not pre-bundled", async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dashboard-subpath-")))
  roots.push(root)
  fs.mkdirSync(path.join(root, "src"))

  const nodeModules = path.join(root, "node_modules")
  writePackage(path.join(nodeModules, "@hookform/resolvers"), {
    name: "@hookform/resolvers",
    exports: {
      ".": { import: "./dist/resolvers.mjs" },
      "./zod": { import: "./zod/dist/zod.mjs" },
    },
  })
  writePackage(path.join(nodeModules, "legacy-dep"), { name: "legacy-dep", main: "./index.js" })
  writeFile(path.join(nodeModules, "legacy-dep/locale/en.js"), "module.exports = {}\n")

  const pluginRoot = path.join(nodeModules, "subpath-plugin")
  writePackage(pluginRoot, { name: "subpath-plugin" })
  writeFile(
    path.join(pluginRoot, ".medusa/server/src/admin/index.mjs"),
    [
      `import { zodResolver } from "@hookform/resolvers/zod";`,
      `import { yupResolver } from "@hookform/resolvers/yup";`,
      `import en from "legacy-dep/locale/en";`,
      `import missing from "legacy-dep/locale/fr";`,
      `export default { zodResolver, yupResolver, en, missing };`,
    ].join("\n"),
  )
  writeFile(
    path.join(root, "medusa-config.cjs"),
    `module.exports = { plugins: [{ resolve: "subpath-plugin" }] }`,
  )

  const config = await resolveConfig(
    {
      root,
      configFile: false,
      plugins: [mercurDashboardPlugin({ medusaConfigPath: "medusa-config.cjs" })],
    },
    "serve",
  )

  const include = config.optimizeDeps.include ?? []
  expect(include).toEqual(expect.arrayContaining(["@hookform/resolvers/zod", "legacy-dep/locale/en"]))
  expect(include.some((id) => id.includes("@hookform/resolvers/yup"))).toBe(false)
  expect(include.some((id) => id.includes("legacy-dep/locale/fr"))).toBe(false)
})

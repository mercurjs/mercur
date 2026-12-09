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

const writePackage = (dir: string, name: string) =>
  writeFile(path.join(dir, "package.json"), JSON.stringify({ name, main: "./index.js" }))

const resolveInclude = async (entry: string, chunk: string) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dashboard-minified-")))
  roots.push(root)
  fs.mkdirSync(path.join(root, "src"))

  const nodeModules = path.join(root, "node_modules")
  for (const name of ["named-dep", "side-effect-dep", "reexport-dep", "lazy-dep", "chunk-dep"]) {
    writePackage(path.join(nodeModules, name), name)
  }

  const pluginRoot = path.join(nodeModules, "minified-plugin")
  writePackage(pluginRoot, "minified-plugin")
  writeFile(path.join(pluginRoot, ".medusa/server/src/admin/index.mjs"), entry)
  writeFile(path.join(pluginRoot, ".medusa/server/src/admin/_chunks/c-1a2b.mjs"), chunk)

  writeFile(
    path.join(root, "medusa-config.cjs"),
    `module.exports = { plugins: [{ resolve: "minified-plugin" }] }`,
  )

  const config = await resolveConfig(
    {
      root,
      configFile: false,
      plugins: [mercurDashboardPlugin({ medusaConfigPath: "medusa-config.cjs" })],
    },
    "serve",
  )
  return config.optimizeDeps.include ?? []
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

test("imports in minified tsup output are pre-bundled while import-like text is not", async () => {
  const include = await resolveInclude(
    [
      `import{a as b,c}from"named-dep";import"side-effect-dep";export*from"reexport-dep";import{d as e}from"./_chunks/c-1a2b.mjs";`,
      `/* import"comment-only-dep" */const f=()=>import("lazy-dep"),g="export*from'string-only-dep'";`,
      `var h={b,c,e,f,g};export{h as default};`,
    ].join(""),
    `import{x as d}from"chunk-dep";export{d};`,
  )

  expect(include).toEqual(
    expect.arrayContaining(["named-dep", "side-effect-dep", "reexport-dep", "lazy-dep", "chunk-dep"]),
  )
  expect(include.some((id) => id.includes("comment-only-dep"))).toBe(false)
  expect(include.some((id) => id.includes("string-only-dep"))).toBe(false)
  expect(include.some((id) => id.startsWith("."))).toBe(false)
})

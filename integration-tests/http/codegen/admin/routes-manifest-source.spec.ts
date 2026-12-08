import fs from "node:fs"
import path from "node:path"

import { loadBaselineRoutes } from "../../../../packages/cli/src/codegen/manifest"

type Manifest = Record<string, string>

const cliRoot = path.resolve(__dirname, "../../../../packages/cli")

const releasedManifest: Manifest = JSON.parse(
  fs.readFileSync(path.join(cliRoot, "routes-manifest.json"), "utf-8")
)

const driftedCanaryManifest: Manifest = {
  "/admin/rbac/roles": 'typeof import("@medusajs/medusa/api/admin/rbac/roles/route")',
}

describe("mercurjs codegen routes manifest source", () => {
  const originalFetch = global.fetch
  const originalUrl = process.env.MERCUR_ROUTES_MANIFEST_URL
  const requestedUrls: string[] = []

  beforeAll(() => {
    delete process.env.MERCUR_ROUTES_MANIFEST_URL

    global.fetch = jest.fn(async (input: string | URL | Request) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url
      requestedUrls.push(url)
      const body = url.includes("/mercur/canary/")
        ? driftedCanaryManifest
        : releasedManifest
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    })
  })

  afterAll(() => {
    global.fetch = originalFetch
    if (originalUrl === undefined) {
      delete process.env.MERCUR_ROUTES_MANIFEST_URL
    } else {
      process.env.MERCUR_ROUTES_MANIFEST_URL = originalUrl
    }
  })

  it("resolves the baseline routes for the installed version, not the moving canary branch", async () => {
    const baseline = await loadBaselineRoutes()

    expect(requestedUrls.filter((url) => url.includes("/mercur/canary/"))).toEqual([])
    expect(baseline["/admin/reviews"]).toBeDefined()
    expect(baseline["/admin/payouts/:id/retry"]).toBeDefined()
    expect(baseline["/admin/rbac/roles"]).toBeUndefined()
  })
})

jest.mock("@mercurjs/client", () => ({
  createClient: jest.fn((opts) => ({ opts })),
  vendorAuth: jest.fn(() => "vendor-auth"),
}))

describe("vendor client backendUrl", () => {
  const originalBackendUrl = (globalThis as Record<string, unknown>).__BACKEND_URL__

  afterEach(() => {
    jest.resetModules()
    if (originalBackendUrl === undefined) {
      delete (globalThis as Record<string, unknown>).__BACKEND_URL__
    } else {
      ;(globalThis as Record<string, unknown>).__BACKEND_URL__ = originalBackendUrl
    }
  })

  it("uses __BACKEND_URL__ when defined", () => {
    ;(globalThis as Record<string, unknown>).__BACKEND_URL__ = "https://api.example.com"
    const { createClient } = require("@mercurjs/client")
    const { backendUrl } = require("../client")

    expect(backendUrl).toBe("https://api.example.com")
    expect(createClient).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: "https://api.example.com" })
    )
  })

  it("preserves empty string __BACKEND_URL__ for same-origin requests", () => {
    ;(globalThis as Record<string, unknown>).__BACKEND_URL__ = ""
    const { createClient } = require("@mercurjs/client")
    const { backendUrl } = require("../client")

    expect(backendUrl).toBe("")
    expect(createClient).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: "" })
    )
  })

  it("falls back to http://localhost:9000 when __BACKEND_URL__ is undefined", () => {
    delete (globalThis as Record<string, unknown>).__BACKEND_URL__
    const { createClient } = require("@mercurjs/client")
    const { backendUrl } = require("../client")

    expect(backendUrl).toBe("http://localhost:9000")
    expect(createClient).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: "http://localhost:9000" })
    )
  })
})

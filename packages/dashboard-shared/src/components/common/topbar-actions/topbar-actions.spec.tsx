import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, test, vi } from "vitest"
import { TopbarActions } from "./topbar-actions"

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts?.version ? `${key}:${opts.version}` : key,
  }),
}))

describe("TopbarActions", () => {
  test("renders both version badge and feedback button when both props are provided", () => {
    const html = renderToStaticMarkup(
      <TopbarActions version="2.4.1" onSubmitFeedback={() => {}} />
    )
    expect(html).toContain('data-testid="topbar-version"')
    expect(html).toContain("2.4.1")
    expect(html).toContain('data-testid="topbar-feedback"')
  })

  test("omits feedback button when onSubmitFeedback is not provided", () => {
    const html = renderToStaticMarkup(<TopbarActions version="2.4.1" />)
    expect(html).toContain('data-testid="topbar-version"')
    expect(html).not.toContain('data-testid="topbar-feedback"')
  })

  test("omits version badge when version is not provided", () => {
    const html = renderToStaticMarkup(
      <TopbarActions onSubmitFeedback={() => {}} />
    )
    expect(html).not.toContain('data-testid="topbar-version"')
    expect(html).toContain('data-testid="topbar-feedback"')
  })

  test("renders nothing when neither version nor onSubmitFeedback is provided", () => {
    const html = renderToStaticMarkup(<TopbarActions />)
    expect(html).toBe("")
  })
})

import type { SpecRun } from "./schemas.ts"

type AssertionResult = { status: string; fullName?: string; title?: string; failureMessages?: string[] }
type SuiteResult = {
  name?: string
  status?: string
  message?: string
  testExecError?: unknown
  failureMessage?: string | null
  assertionResults?: AssertionResult[]
}
export type JestJson = {
  numTotalTestSuites?: number
  numRuntimeErrorTestSuites?: number
  numTotalTests?: number
  numPassedTests?: number
  numFailedTests?: number
  testResults?: SuiteResult[]
}

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g")

function clip(text: string, max: number): string {
  const clean = text.replace(ANSI, "").trim()
  return clean.length > max ? `${clean.slice(0, max)}\n…` : clean
}

/**
 * Red means the suite ran and an assertion failed. A suite that never ran (bootstrap,
 * import or database errors) is an env failure and never counts as red.
 */
export function classifySpecRun(json: JestJson | null, specPath: string, durationMs: number, rawOutput: string): SpecRun {
  const base = { specPath, durationMs }
  if (!json) {
    return { ...base, outcome: "env", suites: 0, tests: 0, passed: 0, failed: 0, failedTests: [], excerpt: clip(rawOutput.slice(-3000), 3000) }
  }
  const suites = json.numTotalTestSuites ?? 0
  const tests = json.numTotalTests ?? 0
  const passed = json.numPassedTests ?? 0
  const failed = json.numFailedTests ?? 0
  const suite = json.testResults?.[0]
  const assertions = suite?.assertionResults ?? []
  const failedAssertions = assertions.filter((a) => a.status === "failed")
  const failedTests = failedAssertions.map((a) => a.fullName ?? a.title ?? "unnamed test")
  const stats = { suites, tests, passed, failed, failedTests }

  const suiteDidNotRun =
    suites !== 1 ||
    (json.numRuntimeErrorTestSuites ?? 0) > 0 ||
    Boolean(suite?.testExecError) ||
    (suite?.status === "failed" && assertions.length === 0) ||
    tests === 0
  if (suiteDidNotRun) {
    const why = suites !== 1 ? `expected exactly 1 suite, jest matched ${suites}\n` : ""
    const message = suite?.failureMessage ?? suite?.message ?? rawOutput.slice(-3000)
    return { ...base, outcome: "env", ...stats, excerpt: clip(`${why}${message}`, 3000) }
  }
  if (failed > 0) {
    const excerpt = failedAssertions
      .map((a) => `● ${a.fullName ?? a.title}\n${(a.failureMessages ?? []).join("\n")}`)
      .join("\n\n")
    return { ...base, outcome: "red", ...stats, excerpt: clip(excerpt, 3000) }
  }
  return { ...base, outcome: "green", ...stats, excerpt: `${passed}/${tests} passed` }
}

export function specRunExitCode(run: SpecRun): number {
  return run.outcome === "green" ? 0 : run.outcome === "red" ? 1 : 2
}

export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

export function formatSpecRun(run: SpecRun): string {
  const head = `${run.outcome.toUpperCase()} ${run.specPath}: ${run.passed}/${run.tests} passed, ${run.failed} failed (${Math.round(run.durationMs / 1000)}s)`
  return run.outcome === "green" ? head : `${head}\n${run.excerpt}`
}

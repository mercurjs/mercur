import { describe, expect, test } from "bun:test"
import { classifySpecRun, escapeRegex, specRunExitCode } from "../src/spec-result.ts"

const spec = "integration-tests/http/x/vendor/x.spec.ts"

describe("classifySpecRun", () => {
  test("a failed assertion in a suite that ran is red", () => {
    const run = classifySpecRun(
      {
        numTotalTestSuites: 1,
        numTotalTests: 2,
        numPassedTests: 1,
        numFailedTests: 1,
        testResults: [
          {
            status: "failed",
            assertionResults: [
              { status: "passed", fullName: "ok" },
              { status: "failed", fullName: "returns 400", failureMessages: ["\u001b[31mExpected 400, received 500\u001b[39m"] },
            ],
          },
        ],
      },
      spec,
      1000,
      "",
    )
    expect(run.outcome).toBe("red")
    expect(run.failedTests).toEqual(["returns 400"])
    expect(run.excerpt).toContain("Expected 400, received 500")
    expect(run.excerpt).not.toContain("\u001b")
    expect(specRunExitCode(run)).toBe(1)
  })

  test("all passing is green", () => {
    const run = classifySpecRun(
      { numTotalTestSuites: 1, numTotalTests: 1, numPassedTests: 1, numFailedTests: 0, testResults: [{ status: "passed", assertionResults: [{ status: "passed" }] }] },
      spec,
      1,
      "",
    )
    expect(run.outcome).toBe("green")
    expect(specRunExitCode(run)).toBe(0)
  })

  test("a suite that failed to run is an env failure, never red", () => {
    const bootstrap = classifySpecRun(
      {
        numTotalTestSuites: 1,
        numRuntimeErrorTestSuites: 1,
        numTotalTests: 0,
        numFailedTests: 0,
        testResults: [{ status: "failed", failureMessage: "Cannot find module '@mercurjs/core'", assertionResults: [] }],
      },
      spec,
      1,
      "",
    )
    expect(bootstrap.outcome).toBe("env")
    expect(bootstrap.excerpt).toContain("Cannot find module")
    expect(specRunExitCode(bootstrap)).toBe(2)

    const execError = classifySpecRun(
      { numTotalTestSuites: 1, numTotalTests: 1, numFailedTests: 1, testResults: [{ testExecError: { message: "x" }, assertionResults: [{ status: "failed" }] }] },
      spec,
      1,
      "",
    )
    expect(execError.outcome).toBe("env")
  })

  test("matching zero or several suites is an env failure", () => {
    expect(classifySpecRun({ numTotalTestSuites: 0, numTotalTests: 0 }, spec, 1, "").outcome).toBe("env")
    expect(classifySpecRun({ numTotalTestSuites: 2, numTotalTests: 4, numFailedTests: 1, testResults: [] }, spec, 1, "").excerpt).toContain(
      "expected exactly 1 suite",
    )
  })

  test("no JSON at all is an env failure that keeps the raw output", () => {
    const run = classifySpecRun(null, spec, 1, "Error: connect ECONNREFUSED 127.0.0.1:5432")
    expect(run.outcome).toBe("env")
    expect(run.excerpt).toContain("ECONNREFUSED")
  })
})

test("escapeRegex anchors a literal path", () => {
  const re = new RegExp(`^${escapeRegex("/srv/w/a.b(1).spec.ts")}$`)
  expect(re.test("/srv/w/a.b(1).spec.ts")).toBe(true)
  expect(re.test("/srv/w/aXb(1).spec.ts")).toBe(false)
})

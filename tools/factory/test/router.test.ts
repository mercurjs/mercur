import { describe, expect, test } from "bun:test"
import { branchName, decideAfterInvestigation, decideAfterVerification, routeIssue } from "../src/router.ts"
import type { Classification, Findings, Route, SpecRun, Verdict } from "../src/schemas.ts"

const open = { state: "OPEN" as const, labels: [], isPullRequest: false }

function cls(over: Partial<Classification> = {}): Classification {
  return {
    type: "bug",
    actionable: true,
    risk: "low",
    confidence: 0.9,
    surfaces: ["core-api"],
    specTarget: "http/product/vendor",
    questions: [],
    rationale: "r",
    ...over,
  }
}

function findings(over: Partial<Findings> = {}): Findings {
  return {
    disposition: "proceed",
    claimSupported: true,
    problemStatement: "p",
    specPath: "integration-tests/http/x/vendor/x.spec.ts",
    reproduction: { command: "c", exitCode: 1, excerpt: "e" },
    affectedFiles: [],
    approach: "a",
    acceptanceCriteria: ["c"],
    risks: [],
    openQuestions: [],
    touchesUi: false,
    e2eFlowPath: null,
    ...over,
  }
}

function specRun(outcome: SpecRun["outcome"]): SpecRun {
  return { outcome, specPath: "s", suites: 1, tests: 1, passed: 0, failed: 1, failedTests: [], excerpt: "", durationMs: 1 }
}

function verdict(v: Verdict["verdict"]): Verdict {
  const none = "none" as const
  return {
    verdict: v,
    criteria: [],
    blockingFindings: v === "request-changes" ? ["fix it"] : [],
    riskAssessment: { compatibility: none, performance: none, security: none, sideEffects: none },
    summary: "s",
  }
}

describe("routeIssue", () => {
  test("row 0: closed, pull requests, wontfix and duplicate are ignored", () => {
    expect(routeIssue({ ...open, state: "CLOSED" }, cls()).outcome).toBe("ignore")
    expect(routeIssue({ ...open, isPullRequest: true }, cls()).outcome).toBe("ignore")
    expect(routeIssue({ ...open, labels: ["wontfix"] }, cls()).outcome).toBe("ignore")
    expect(routeIssue({ ...open, labels: ["duplicate"] }, cls()).outcome).toBe("ignore")
  })

  test("row 1: not actionable or unknown → clarify", () => {
    expect(routeIssue(open, cls({ actionable: false, questions: ["q"] })).outcome).toBe("clarify")
    expect(routeIssue(open, cls({ type: "unknown" })).outcome).toBe("clarify")
  })

  test("row 2: low confidence → clarify", () => {
    expect(routeIssue(open, cls({ confidence: 0.49 })).outcome).toBe("clarify")
    expect(routeIssue(open, cls({ confidence: 0.5 })).outcome).toBe("proceed")
  })

  test("row 3: public-api and feature need approval", () => {
    for (const type of ["public-api", "feature"] as const) {
      const r = routeIssue(open, cls({ type }))
      expect(r).toMatchObject({ outcome: "proceed", lane: type, approvalRequired: true })
    }
  })

  test("row 4: high risk needs approval in its own lane", () => {
    expect(routeIssue(open, cls({ risk: "high" }))).toMatchObject({ lane: "bug", approvalRequired: true })
    expect(routeIssue(open, cls({ type: "documentation", risk: "high" }))).toMatchObject({ lane: "documentation", approvalRequired: true })
  })

  test("rows 5–6: bugs and docs proceed without approval", () => {
    expect(routeIssue(open, cls())).toMatchObject({ outcome: "proceed", lane: "bug", approvalRequired: false })
    expect(routeIssue(open, cls({ type: "documentation", risk: "medium" }))).toMatchObject({ lane: "documentation", approvalRequired: false })
  })

  test("first match wins: a closed, unclear issue is ignored rather than clarified", () => {
    expect(routeIssue({ ...open, state: "CLOSED" }, cls({ type: "unknown" })).outcome).toBe("ignore")
  })
})

describe("decideAfterInvestigation", () => {
  const bug: Route = { outcome: "proceed", lane: "bug", approvalRequired: false, reason: "r" }
  const api: Route = { outcome: "proceed", lane: "public-api", approvalRequired: true, reason: "contract" }
  const docs: Route = { outcome: "proceed", lane: "documentation", approvalRequired: false, reason: "docs" }

  test("unsupported stops and needs-clarification clarifies whatever the spec did", () => {
    expect(decideAfterInvestigation(findings({ disposition: "unsupported" }), specRun("red"), bug).next).toBe("stop")
    const c = decideAfterInvestigation(findings({ disposition: "needs-clarification", openQuestions: ["q"] }), null, bug)
    expect(c).toEqual({ next: "clarify", questions: ["q"] })
  })

  test("the runner's own run decides: red builds or waits, green stops, env fails", () => {
    expect(decideAfterInvestigation(findings(), specRun("red"), bug).next).toBe("build")
    expect(decideAfterInvestigation(findings(), specRun("red"), api).next).toBe("wait")
    expect(decideAfterInvestigation(findings(), specRun("green"), bug).next).toBe("stop")
    expect(decideAfterInvestigation(findings(), specRun("env"), bug).next).toBe("failed")
    expect(decideAfterInvestigation(findings(), null, bug).next).toBe("failed")
  })

  test("a bug no integration spec can reproduce waits for approval instead of failing", () => {
    expect(decideAfterInvestigation(findings({ specPath: null }), null, bug).next).toBe("wait")
  })

  test("documentation skips the spec", () => {
    expect(decideAfterInvestigation(findings({ specPath: null }), null, docs).next).toBe("build")
  })
})

describe("decideAfterVerification", () => {
  test("approve + pass opens, approve + pending waits for CI", () => {
    expect(decideAfterVerification(verdict("approve"), "pass", 0, 2).next).toBe("open")
    expect(decideAfterVerification(verdict("approve"), "pending", 0, 2).next).toBe("await-ci")
  })

  test("approve + fail and request-changes revise until revisions run out", () => {
    expect(decideAfterVerification(verdict("approve"), "fail", 0, 2).next).toBe("revise")
    expect(decideAfterVerification(verdict("approve"), "fail", 2, 2).next).toBe("failed")
    const r = decideAfterVerification(verdict("request-changes"), "pending", 1, 2)
    expect(r).toMatchObject({ next: "revise", notes: ["fix it"] })
    expect(decideAfterVerification(verdict("request-changes"), "pass", 2, 2).next).toBe("failed")
  })

  test("reject always fails", () => {
    expect(decideAfterVerification(verdict("reject"), "pass", 0, 2).next).toBe("failed")
  })
})

describe("branchName", () => {
  test("lane picks the conventional type and the title becomes a short slug", () => {
    expect(branchName("bug", 1576, "bug: POST /vendor/payout-accounts returns 500 when data is omitted")).toBe(
      "fix/issue-1576-bug-post-vendor-payout-accounts-returns",
    )
    expect(branchName("documentation", 1081, "Docs!")).toBe("docs/issue-1081-docs")
    expect(branchName("feature", 7, "???")).toBe("feat/issue-7")
  })
})

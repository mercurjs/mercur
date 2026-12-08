import { describe, expect, test } from "bun:test"
import { prTitle, renderPrBody } from "../src/pr-body.ts"
import type { WorkOrder } from "../src/schemas.ts"

const order: WorkOrder = {
  id: "issue-1576",
  source: {
    number: 1576,
    title: "bug: POST /vendor/payout-accounts returns 500 when data is omitted",
    body: "",
    url: "https://github.com/mercurjs/mercur/issues/1576",
    author: "someone",
    updatedAt: "2026-01-01T00:00:00Z",
    state: "OPEN",
    labels: ["factory"],
    isPullRequest: false,
    comments: [],
  },
  status: "awaiting-ci",
  route: { outcome: "proceed", lane: "bug", approvalRequired: false, reason: "bug, low risk" },
  findings: {
    disposition: "proceed",
    claimSupported: true,
    problemStatement: "Omitting `data` crashes the route.",
    specPath: "integration-tests/http/payouts/vendor/payout-account-data.spec.ts",
    reproduction: { command: "bun run-spec.ts …", exitCode: 1, excerpt: "Expected 400, received 500" },
    affectedFiles: ["packages/core/src/api/vendor/payout-accounts/validators.ts"],
    approach: "Default data to {}",
    acceptanceCriteria: ["POST without data returns 200"],
    risks: [],
    openQuestions: [],
    touchesUi: false,
    e2eFlowPath: null,
  },
  baseRun: {
    outcome: "red",
    specPath: "integration-tests/http/payouts/vendor/payout-account-data.spec.ts",
    suites: 1,
    tests: 1,
    passed: 0,
    failed: 1,
    failedTests: ["creates an account without data"],
    excerpt: "Expected 400, received 500",
    durationMs: 20000,
  },
  candidate: {
    changes: [{ path: "packages/core/src/api/vendor/payout-accounts/validators.ts", summary: "make data optional | default {}" }],
    deviations: [],
    verification: [{ command: "bun /opt/factory/tools/factory/bin/typecheck.ts packages/core", exitCode: 0, output: "PASS" }],
  },
  review: {
    rounds: 2,
    fixed: [{ location: "packages/core/src/api/vendor/payout-accounts/route.ts:12", finding: "narrating comment", verification: "bunx oxlint --quiet packages/core/src/api" }],
    needsCall: [{ location: "packages/core/src/api/vendor/payout-accounts/validators.ts:4", finding: "default changes the response", recommendation: "keep" }],
    nits: ["rename x"],
    verified: ["typecheck packages/core"],
    notRun: ["dashboard build"],
  },
  verdict: {
    verdict: "approve",
    criteria: [{ criterion: "POST without data returns 200", evidence: "spec green", passed: true }],
    blockingFindings: [],
    riskAssessment: { compatibility: "none", performance: "none", security: "low", sideEffects: "none" },
    summary: "Small validator fix.",
  },
  revisions: 0,
  revisionNotes: [],
  crashes: 0,
  baseSha: "0123456789abcdef",
  headSha: "fedcba9876543210",
  pr: { number: 9, url: "https://github.com/mercurjs/mercur/pull/9" },
  ci: { state: "pass", checks: [{ name: "Integration tests passed", state: "pass", url: "https://ci/1" }] },
  uiEvidence: [],
  stages: [
    { name: "classifier", executor: "claude-cli", sessionId: "abc", agentId: null, startedAt: "2026-01-01T00:00:00Z", endedAt: "2026-01-01T00:00:05Z", turns: 1, exitCode: 0, logPath: null },
    { name: "builder", executor: "paseo", sessionId: "def", agentId: "agt", startedAt: "2026-01-01T00:00:00Z", endedAt: "2026-01-01T00:10:00Z", turns: null, exitCode: 0, logPath: null },
  ],
  evidence: [{ kind: "test", summary: "head: pass 1/1", recordedAt: "2026-01-01T00:00:00Z" }],
  updatedAt: "2026-01-01T00:00:00Z",
}

describe("renderPrBody", () => {
  const body = renderPrBody(order)

  test("links the issue and records the red run on the base", () => {
    expect(body.startsWith("<!-- factory:issue-1576 -->\nFixes #1576")).toBe(true)
    expect(body).toContain("On `main` @ 012345678: **fail**, 1 failed: \"creates an account without data\"")
  })

  test("lists changes, criteria, verification, review and the evidence log", () => {
    expect(body).toContain("| `packages/core/src/api/vendor/payout-accounts/validators.ts` | make data optional \\| default {} |")
    expect(body).toContain("- [x] POST without data returns 200 — spec green")
    expect(body).toContain("| `integration-tests/http/payouts/vendor/payout-account-data.spec.ts` on base | server | fail (expected) 0/1 |")
    expect(body).toContain("| `integration-tests/http/payouts/vendor/payout-account-data.spec.ts` on head | server | pass 1/1 |")
    expect(body).toContain("| Typecheck packages/core | server | pass |")
    expect(body).toContain("| typecheck packages/core | mercur-review | pass |")
    expect(body).toContain("| Integration tests passed | CI | [pass](https://ci/1) |")
    expect(body).toContain("Verdict: approve. Small validator fix.")
    expect(body).toContain("## Review (mercur-review)\nRounds: 2. Fixed 1, needs a call 1, nits 1.")
    expect(body).toContain("**Needs a maintainer call**")
    expect(body).toContain("Not run here: dashboard build")
    expect(body).toContain("| 2026-01-01 00:00 | test | head: pass 1/1 |")
    expect(body).toContain("Revisions: 0")
  })

  test("table cells escape backslashes before pipes", () => {
    const body = renderPrBody({
      ...order,
      candidate: { changes: [{ path: "a.ts", summary: "split on \\| here" }], deviations: [], verification: [] },
    })
    expect(body).toContain("| `a.ts` | split on \\\\\\| here |")
  })

  test("never mentions AI tooling", () => {
    expect(body).not.toMatch(/claude|anthropic|\bAI\b|generated with|co-authored|session/i)
  })
})

test("prTitle uses the lane's conventional type and strips the issue's own prefix", () => {
  expect(prTitle(order)).toBe("fix: POST /vendor/payout-accounts returns 500 when data is omitted")
})

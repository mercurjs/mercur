import type { Classification, Findings, IssueSource, Lane, Route, SpecRun, Verdict } from "./schemas.ts"

const IGNORED_LABELS = new Set(["wontfix", "duplicate"])

export function routeIssue(issue: Pick<IssueSource, "state" | "labels" | "isPullRequest">, c: Classification): Route {
  if (issue.state === "CLOSED" || issue.isPullRequest || issue.labels.some((l) => IGNORED_LABELS.has(l))) {
    return { outcome: "ignore", lane: "manual", approvalRequired: false, reason: "closed, pull request, or wontfix/duplicate" }
  }
  if (!c.actionable || c.type === "unknown") {
    return { outcome: "clarify", lane: "manual", approvalRequired: false, reason: "not actionable as written" }
  }
  if (c.confidence < 0.5) {
    return { outcome: "clarify", lane: "manual", approvalRequired: false, reason: `low confidence (${c.confidence})` }
  }
  if (c.type === "public-api" || c.type === "feature") {
    return { outcome: "proceed", lane: c.type, approvalRequired: true, reason: `${c.type} changes a public contract` }
  }
  const lane: Lane = c.type
  if (c.risk === "high") {
    return { outcome: "proceed", lane, approvalRequired: true, reason: "high risk" }
  }
  return { outcome: "proceed", lane, approvalRequired: false, reason: `${c.type}, ${c.risk} risk` }
}

export type InvestigationNext =
  | { next: "stop"; reason: string }
  | { next: "clarify"; questions: string[] }
  | { next: "wait"; reason: string }
  | { next: "build"; reason: string }
  | { next: "failed"; reason: string }

export function decideAfterInvestigation(
  findings: Findings,
  baseRun: SpecRun | null,
  route: Route,
): InvestigationNext {
  if (findings.disposition === "unsupported") {
    return { next: "stop", reason: "Investigator found the claim unsupported" }
  }
  if (findings.disposition === "needs-clarification") {
    return { next: "clarify", questions: findings.openQuestions }
  }
  if (route.lane === "documentation") {
    return route.approvalRequired
      ? { next: "wait", reason: "documentation change needs approval" }
      : { next: "build", reason: "documentation lane skips the red spec" }
  }
  if (!findings.specPath) {
    return { next: "wait", reason: "no integration spec can reproduce this, so a maintainer approves building without one" }
  }
  if (!baseRun) {
    return { next: "failed", reason: "the reproducing spec did not run" }
  }
  if (baseRun.outcome === "env") {
    return { next: "failed", reason: "spec failed to run (bootstrap/env); needs a human" }
  }
  if (baseRun.outcome === "green") {
    return { next: "stop", reason: "unsupported premise: the reproducing spec passes on the base" }
  }
  return route.approvalRequired
    ? { next: "wait", reason: route.reason }
    : { next: "build", reason: "spec is red on the base" }
}

export type CiState = "pending" | "pass" | "fail"

export type VerificationNext =
  | { next: "open"; reason: string }
  | { next: "revise"; reason: string; notes: string[] }
  | { next: "failed"; reason: string }
  | { next: "await-ci"; reason: string }

export function decideAfterVerification(verdict: Verdict, ci: CiState, revisions: number, maxRevisions: number): VerificationNext {
  if (verdict.verdict === "reject") {
    return { next: "failed", reason: "Verifier rejected the change" }
  }
  if (verdict.verdict === "request-changes") {
    if (revisions >= maxRevisions) return { next: "failed", reason: "revisions exhausted" }
    return { next: "revise", reason: "Verifier requested changes", notes: verdict.blockingFindings }
  }
  if (ci === "pending") return { next: "await-ci", reason: "waiting for CI" }
  if (ci === "pass") return { next: "open", reason: "approved and CI passed" }
  if (revisions >= maxRevisions) return { next: "failed", reason: "CI failed and revisions are exhausted" }
  return { next: "revise", reason: "CI failed", notes: [] }
}

// Paths no stage may change: CI, agent/editor config that would run or widen tools on a
// maintainer's machine or in later factory stages, git and package-manager config, lockfiles.
const PROTECTED_PREFIXES = [
  ".github/",
  ".claude/",
  ".agents/",
  ".husky/",
  ".vscode/",
  ".mcp.json",
  ".gitattributes",
  ".gitmodules",
  ".npmrc",
  "bunfig.toml",
  "bun.lock",
  "package-lock.json",
]
const PROTECTED_NAMES = new Set(["CLAUDE.md", "AGENTS.md", ".gitattributes", ".npmrc"])

export function protectedPaths(changed: string[], specPath: string | null): string[] {
  return changed.filter(
    (p) =>
      p === specPath ||
      PROTECTED_PREFIXES.some((prefix) => p === prefix || p.startsWith(prefix)) ||
      PROTECTED_NAMES.has(p.split("/").at(-1) ?? ""),
  )
}

export function commitType(lane: Lane | undefined): "fix" | "docs" | "feat" {
  return lane === "documentation" ? "docs" : lane === "bug" ? "fix" : "feat"
}

const SPEC_PATH = /^integration-tests\/http\/[\w.-]+(\/[\w.-]+)*\/[\w.-]+\.spec\.ts$/
const FLOW_PATH = /^tools\/factory\/e2e\/flows\/[\w.-]+\.e2e\.ts$/
const noDotSegments = (p: string) => !p.split("/").some((seg) => seg === "." || seg === "..")

export const isSpecPath = (p: string) => SPEC_PATH.test(p) && noDotSegments(p)
export const isFlowPath = (p: string) => FLOW_PATH.test(p) && noDotSegments(p)

export function branchName(lane: Lane, issueNumber: number, title: string, prefix = ""): string {
  const type = commitType(lane)
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .split("-")
    .slice(0, 6)
    .join("-")
  return `${prefix}${type}/issue-${issueNumber}${slug ? `-${slug}` : ""}`
}

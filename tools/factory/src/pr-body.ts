import { config } from "./config.ts"
import { commitType } from "./router.ts"
import type { WorkOrder } from "./schemas.ts"

function cell(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ")
}

function ciRow(order: WorkOrder): string[] {
  if (!order.ci) return ["| Integration tests | CI | pending |"]
  if (order.ci.checks.length === 0) return [`| CI | CI | ${order.ci.state} |`]
  return order.ci.checks.map((c) => `| ${cell(c.name)} | CI | ${c.url ? `[${c.state}](${c.url})` : c.state} |`)
}

export function renderPrBody(order: WorkOrder): string {
  const n = order.source.number
  const f = order.findings
  const base = order.baseRun
  const lines: string[] = [`<!-- factory:issue-${n} -->`, `Fixes #${n}`, "", "## Problem", f?.problemStatement ?? order.source.title, ""]

  if (f?.specPath && base) {
    lines.push(
      "## Reproduction",
      `\`${f.specPath}\`. On \`${config.baseBranch}\` @ ${order.baseSha?.slice(0, 9) ?? "?"}: **${base.outcome === "red" ? "fail" : base.outcome}**, ${base.failed} failed${base.failedTests[0] ? `: "${base.failedTests[0]}"` : ""}`,
      "<details><summary>output</summary>",
      "",
      "```",
      base.excerpt,
      "```",
      "</details>",
      "",
    )
  }

  if (order.candidate) {
    lines.push("## Change", "| File | Why |", "|---|---|")
    for (const c of order.candidate.changes) lines.push(`| \`${cell(c.path)}\` | ${cell(c.summary)} |`)
    lines.push("")
  }

  const criteria = order.verdict?.criteria
  if (criteria?.length) {
    lines.push("## Acceptance criteria")
    for (const c of criteria) lines.push(`- [${c.passed ? "x" : " "}] ${c.criterion} — ${c.evidence}`)
    lines.push("")
  } else if (f?.acceptanceCriteria.length) {
    lines.push("## Acceptance criteria")
    for (const c of f.acceptanceCriteria) lines.push(`- [ ] ${c}`)
    lines.push("")
  }

  lines.push("## Verification", "| Check | Where | Result |", "|---|---|---|")
  if (f?.specPath && base) {
    lines.push(`| \`${f.specPath}\` on base | server | ${base.outcome === "red" ? "fail (expected)" : base.outcome} ${base.passed}/${base.tests} |`)
  }
  const specRun = order.evidence.filter((e) => e.kind === "test" && e.summary.startsWith("head:")).at(-1)
  if (f?.specPath) lines.push(`| \`${f.specPath}\` on head | server | ${specRun ? cell(specRun.summary.replace(/^head:\s*/, "")) : "pending"} |`)
  for (const v of order.candidate?.verification ?? []) {
    if (!/typecheck|tsc/.test(v.command)) continue
    const target = v.command.split(" ").filter((part) => part.startsWith("packages/")).join(", ") || "touched packages"
    lines.push(`| Typecheck ${cell(target)} | server | ${v.exitCode === 0 ? "pass" : `fail (exit ${v.exitCode})`} |`)
  }
  for (const item of order.review?.verified ?? []) lines.push(`| ${cell(item)} | mercur-review | pass |`)
  lines.push(...ciRow(order), "")

  if (order.uiEvidence.length) {
    lines.push("## UI evidence")
    for (const shot of order.uiEvidence) lines.push(`**${shot.label}**`, "", `![${shot.label}](${shot.url})`, "")
  }

  const r = order.review
  if (r) {
    lines.push("## Review (mercur-review)", `Rounds: ${r.rounds}. Fixed ${r.fixed.length}, needs a call ${r.needsCall.length}, nits ${r.nits.length}.`)
    if (r.fixed.length) {
      lines.push("", "**Fixed**")
      for (const x of r.fixed) lines.push(`- \`${x.location}\` ${x.finding} (verified: \`${x.verification}\`)`)
    }
    if (r.needsCall.length) {
      lines.push("", "**Needs a maintainer call**")
      for (const x of r.needsCall) lines.push(`- \`${x.location}\` ${x.finding} Recommended: ${x.recommendation}`)
    }
    if (r.nits.length) {
      lines.push("", "<details><summary>Nits</summary>", "", ...r.nits.map((x) => `- ${x}`), "</details>")
    }
    if (r.notRun.length) lines.push("", `Not run here: ${r.notRun.join("; ")}`)
    lines.push("")
  }

  const v = order.verdict
  lines.push("## Verifier")
  if (v) {
    const risk = v.riskAssessment
    lines.push(
      `Verdict: ${v.verdict}. ${v.summary}`,
      `Risk: compatibility ${risk.compatibility}, performance ${risk.performance}, security ${risk.security}, side effects ${risk.sideEffects}`,
    )
    if (v.blockingFindings.length) {
      lines.push("", "Blocking findings:")
      for (const b of v.blockingFindings) lines.push(`- ${b}`)
    }
  } else {
    lines.push("Verdict: pending.")
  }
  const deviations = order.candidate?.deviations ?? []
  lines.push(`Deviations: ${deviations.length ? deviations.join("; ") : "none"}`, `Revisions: ${order.revisions}`, "")

  lines.push("<details><summary>Evidence log</summary>", "", "| When (UTC) | Kind | Record |", "|---|---|---|")
  for (const e of order.evidence) lines.push(`| ${e.recordedAt.slice(0, 16).replace("T", " ")} | ${e.kind} | ${cell(e.summary).slice(0, 300)} |`)
  if (order.stages.length) {
    lines.push("", "| Stage | Duration |", "|---|---|")
    for (const st of order.stages) {
      const secs = st.endedAt ? Math.round((Date.parse(st.endedAt) - Date.parse(st.startedAt)) / 1000) : null
      lines.push(`| ${st.name} | ${secs === null ? "-" : `${secs}s`} |`)
    }
  }
  lines.push("</details>")
  return `${lines.join("\n")}\n`
}

export function prTitle(order: WorkOrder): string {
  const type = commitType(order.route?.lane)
  const title = order.source.title.replace(/^\s*(\[[^\]]*\]|\w+(\([^)]*\))?!?:)\s*/i, "").trim()
  const first = /^[A-Z][a-z]/.test(title) ? title.charAt(0).toLowerCase() : title.charAt(0)
  return `${type}: ${first}${title.slice(1)}`
}

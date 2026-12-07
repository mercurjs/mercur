import type { Findings, SpecRun, WorkOrder } from "./schemas.ts"

const FOOTER = "\n\n<sub>Posted by the issue factory. Maintainers: add `factory:approved` or `factory:denied` where asked.</sub>"

function block(text: string): string {
  return ["```", text.trim().slice(0, 4000), "```"].join("\n")
}

export function clarifyComment(questions: string[]): string {
  return [
    "Thanks for the report. Before this can be worked on, could you answer:",
    "",
    ...questions.map((q, i) => `${i + 1}. ${q}`),
    "",
    "Reply in a comment and work resumes on its own.",
  ].join("\n") + FOOTER
}

export function stopComment(reason: string, findings: Findings | undefined, run: SpecRun | undefined, baseSha: string | undefined): string {
  const lines = [`**Stopped: ${reason}.** No code was changed.`, ""]
  if (findings) lines.push(findings.problemStatement, "")
  if (run && findings?.specPath) {
    lines.push(
      `A spec asserting the expected behaviour (\`${findings.specPath}\`) **${run.outcome === "green" ? "passes" : "did not fail"}** on \`${baseSha?.slice(0, 9) ?? "base"}\`:`,
      "",
      block(run.excerpt),
      "",
    )
  }
  lines.push("If this is wrong, add details to the issue and re-add the `factory` label.")
  return lines.join("\n") + FOOTER
}

export function approvalComment(order: WorkOrder, specSource: string | null): string {
  const f = order.findings
  const lines = [
    `**Waiting for approval** (${order.route?.reason ?? "public contract change"}).`,
    "",
    f?.problemStatement ?? "",
    "",
    "**Proposed approach**",
    f?.approach ?? "",
    "",
    "**Acceptance criteria**",
    ...(f?.acceptanceCriteria ?? []).map((c) => `- ${c}`),
  ]
  if (f?.risks.length) lines.push("", "**Risks**", ...f.risks.map((r) => `- ${r}`))
  if (specSource && f?.specPath) {
    lines.push(
      "",
      `<details><summary>Reproducing spec <code>${f.specPath}</code> (${order.baseRun?.outcome ?? "not run"} on base)</summary>`,
      "",
      "```ts",
      specSource.slice(0, 12000),
      "```",
      "</details>",
    )
  }
  lines.push("", "A maintainer can add `factory:approved` to build it, or `factory:denied` to stop.")
  return lines.join("\n") + FOOTER
}

export function failedComment(reason: string, details?: string): string {
  return [`**The factory could not finish this issue: ${reason}.** A maintainer needs to look at it.`, details ? `\n${block(details)}` : ""].join("\n") + FOOTER
}

export function prOpenedComment(prUrl: string, verified: boolean): string {
  const state = verified ? "reviewed and green in CI" : "under review, CI running"
  return `Draft PR: ${prUrl} (${state}). It stays a draft until a maintainer reviews it.${FOOTER}`
}

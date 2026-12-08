import { config, MEDUSA_DIRS, paths } from "../config.ts"
import { runStage, type StageRun } from "../executor/index.ts"
import { continuePrompt, renderPrompt, type Resume } from "../prompts.ts"
import { jsonSchema, verdictSchema, type Verdict, type WorkOrder } from "../schemas.ts"

export async function verify(order: WorkOrder, runnerNotes: string[], attempt: number, resume?: Resume): Promise<StageRun<Verdict>> {
  const f = order.findings
  if (!f || !order.baseSha || !order.headSha || !order.candidate) throw new Error("verify needs findings, shas and a candidate")
  const specStep = f.specPath
    ? `Run \`bun ${paths.runSpec} ${f.specPath}\` and confirm it prints GREEN. It was RED on the base.`
    : "There is no spec (documentation change). Check the docs diff is accurate against the code."
  const prompt = renderPrompt("verifier", {
    headSha: order.headSha,
    baseSha: order.baseSha,
    issueNumber: String(order.source.number),
    problemStatement: f.problemStatement,
    acceptanceCriteria: f.acceptanceCriteria.map((c) => `- ${c}`).join("\n"),
    changes: order.candidate.changes.map((c) => `- ${c.path}: ${c.summary}`).join("\n"),
    runnerNotes: runnerNotes.length ? runnerNotes.join("; ") : "none",
    specStep,
  })
  return runStage(
    order.source.number,
    {
      executor: "paseo",
      stage: "verifier",
      title: `#${order.source.number} verifier${order.revisions ? ` r${order.revisions}` : ""}`,
      prompt: resume ? continuePrompt(resume.note) : prompt,
      ...(resume ? { resumeAgentId: resume.agentId } : {}),
      cwd: config.worktree,
      model: config.models.code,
      outputSchema: jsonSchema(verdictSchema),
      tools: null,
      allowedTools: ["Read", "Grep", "Glob", "Bash(git diff:*)", "Bash(git log:*)", "Bash(git show:*)", `Bash(bun ${paths.runSpec}:*)`],
      disallowedTools: ["Edit", "Write", "NotebookEdit", "WebFetch", "WebSearch", "Task", "Agent"],
      additionalDirectories: MEDUSA_DIRS,
      timeoutMs: config.budgetsMs.verifier,
    },
    verdictSchema,
    attempt,
  )
}

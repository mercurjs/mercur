import { config, MEDUSA_DIRS, paths } from "../config.ts"
import { runStage, type StageRun } from "../executor/index.ts"
import { continuePrompt, renderPrompt, type Resume } from "../prompts.ts"
import { candidateSchema, jsonSchema, type Candidate, type WorkOrder } from "../schemas.ts"

export async function build(order: WorkOrder, attempt: number, resume?: Resume): Promise<StageRun<Candidate>> {
  const f = order.findings
  if (!f || !order.branch) throw new Error("build needs findings and a branch")
  const specPath = f.specPath ?? "(none: documentation change, no spec)"
  const notes = order.revisionNotes.length
    ? `\nThis is revision ${order.revisions}. Address every point:\n${order.revisionNotes.map((n) => `- ${n}`).join("\n")}\n`
    : ""
  const prompt = renderPrompt("builder", {
    issueNumber: String(order.source.number),
    branch: order.branch,
    problemStatement: f.problemStatement,
    specPath,
    approach: f.approach,
    affectedFiles: f.affectedFiles.join(", ") || "unknown",
    acceptanceCriteria: f.acceptanceCriteria.map((c) => `- ${c}`).join("\n"),
    revisionNotes: notes,
    runSpec: paths.runSpec,
    typecheck: paths.typecheck,
  })
  const deny = ["WebFetch", "WebSearch", "Task", "Agent"]
  if (f.specPath) deny.push(`Edit(${f.specPath})`, `Write(${f.specPath})`)
  return runStage(
    order.source.number,
    {
      executor: "paseo",
      stage: "builder",
      title: `#${order.source.number} builder${order.revisions ? ` r${order.revisions}` : ""}`,
      prompt: resume ? continuePrompt(resume.note) : prompt,
      ...(resume ? { resumeAgentId: resume.agentId } : {}),
      cwd: config.worktree,
      model: config.models.code,
      outputSchema: jsonSchema(candidateSchema),
      tools: null,
      allowedTools: ["Read", "Grep", "Glob", "Edit", "Write", "Bash(git rm:*)", "Bash(git mv:*)", `Bash(bun ${paths.runSpec}:*)`, `Bash(bun ${paths.typecheck}:*)`],
      disallowedTools: deny,
      additionalDirectories: MEDUSA_DIRS,
      timeoutMs: config.budgetsMs.builder,
    },
    candidateSchema,
    attempt,
  )
}

import { config, MEDUSA_DIRS, paths } from "../config.ts"
import { runStage, type StageRun } from "../executor/index.ts"
import { continuePrompt, renderPrompt, type Resume } from "../prompts.ts"
import { jsonSchema, reviewSchema, type Review, type WorkOrder } from "../schemas.ts"

export async function review(order: WorkOrder, attempt: number, resume?: Resume): Promise<StageRun<Review>> {
  const f = order.findings
  if (!f || !order.baseSha) throw new Error("review needs findings and a base sha")
  const prompt = renderPrompt("reviewer", {
    baseSha: order.baseSha,
    issueNumber: String(order.source.number),
    problemStatement: f.problemStatement,
    specPath: f.specPath ?? "(none: documentation change)",
    runSpec: paths.runSpec,
    typecheck: paths.typecheck,
  })
  const deny = ["WebFetch", "WebSearch"]
  if (f.specPath) deny.push(`Edit(${f.specPath})`, `Write(${f.specPath})`)
  return runStage(
    order.source.number,
    {
      executor: "paseo",
      stage: "reviewer",
      title: `#${order.source.number} mercur-review${order.revisions ? ` r${order.revisions}` : ""}`,
      prompt: resume ? continuePrompt(resume.note) : prompt,
      ...(resume ? { resumeAgentId: resume.agentId } : {}),
      cwd: config.worktree,
      model: config.models.code,
      outputSchema: jsonSchema(reviewSchema),
      tools: null,
      allowedTools: [
        "Read",
        "Grep",
        "Glob",
        "Edit",
        "Write",
        "Task",
        "Agent",
        "Skill",
        "Bash(git diff:*)",
        "Bash(git log:*)",
        "Bash(git show:*)",
        "Bash(git status:*)",
        "Bash(mkdir -p /tmp/review-:*)",
        "Bash(bunx oxlint --quiet:*)",
        `Bash(bun ${paths.runSpec}:*)`,
        `Bash(bun ${paths.typecheck}:*)`,
      ],
      disallowedTools: deny,
      additionalDirectories: [...MEDUSA_DIRS, `/tmp/review-${order.source.number}`],
      timeoutMs: config.budgetsMs.reviewer,
    },
    reviewSchema,
    attempt,
  )
}

import { isFactoryComment } from "./github.ts"
import { config } from "./config.ts"
import { runStage, type StageRun } from "./executor/index.ts"
import { fenceIssue, renderPrompt } from "./prompts.ts"
import { classificationSchema, classificationShape, jsonSchema, type Classification, type IssueSource } from "./schemas.ts"

/** The author's own comments are part of the report; everyone else's are not. */
export function authorComments(issue: IssueSource): { author: string; body: string }[] {
  return issue.comments
    .filter((c) => c.author === issue.author && !isFactoryComment(c.body))
    .map((c) => ({ author: c.author, body: c.body }))
}

export function classifierPrompt(issue: IssueSource): string {
  return renderPrompt("classifier", {
    issue: fenceIssue(issue.title, issue.body, authorComments(issue)),
    labels: issue.labels.join(", ") || "(none)",
  })
}

export async function classify(issue: IssueSource, attempt: number): Promise<StageRun<Classification>> {
  return runStage(
    issue.number,
    {
      executor: "claude-cli",
      stage: "classifier",
      title: `#${issue.number} classifier`,
      prompt: classifierPrompt(issue),
      cwd: config.worktree,
      model: config.models.classifier,
      outputSchema: jsonSchema(classificationShape),
      tools: [],
      allowedTools: [],
      disallowedTools: [],
      timeoutMs: config.budgetsMs.classifier,
    },
    classificationSchema,
    attempt,
  )
}

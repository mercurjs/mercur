import { config, MEDUSA_DIRS, paths } from "../config.ts"
import { authorComments } from "../classify.ts"
import { runStage, type StageRun } from "../executor/index.ts"
import { continuePrompt, fenceIssue, renderPrompt, type Resume } from "../prompts.ts"
import { findingsSchema, findingsShape, jsonSchema, type Findings, type WorkOrder } from "../schemas.ts"

export const INVESTIGATOR_WRITE_SCOPE = ["integration-tests/http/", "tools/factory/e2e/flows/"]

export async function investigate(order: WorkOrder, attempt: number, resume?: Resume): Promise<StageRun<Findings>> {
  const c = order.classification
  if (!c || !order.baseSha) throw new Error("investigate needs a classification and a base sha")
  const prompt = renderPrompt("investigator", {
    baseSha: order.baseSha,
    issue: fenceIssue(order.source.title, order.source.body, authorComments(order.source)),
    issueNumber: String(order.source.number),
    type: c.type,
    risk: c.risk,
    surfaces: c.surfaces.join(", ") || "unknown",
    specTarget: c.specTarget ?? "choose one",
    runSpec: paths.runSpec,
  })
  return runStage(
    order.source.number,
    {
      executor: "paseo",
      stage: "investigator",
      title: `#${order.source.number} investigator`,
      prompt: resume ? continuePrompt(resume.note) : prompt,
      ...(resume ? { resumeAgentId: resume.agentId } : {}),
      cwd: config.worktree,
      model: config.models.code,
      outputSchema: jsonSchema(findingsShape),
      tools: null,
      allowedTools: [
        "Read",
        "Grep",
        "Glob",
        "Write(integration-tests/http/**)",
        "Edit(integration-tests/http/**)",
        "Write(tools/factory/e2e/flows/**)",
        "Edit(tools/factory/e2e/flows/**)",
        `Bash(bun ${paths.runSpec}:*)`,
      ],
      disallowedTools: ["WebFetch", "WebSearch", "Task", "Agent"],
      additionalDirectories: MEDUSA_DIRS,
      timeoutMs: config.budgetsMs.investigator,
    },
    findingsSchema,
    attempt,
  )
}

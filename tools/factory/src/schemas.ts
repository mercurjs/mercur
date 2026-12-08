import { z } from "zod"

export const issueTypes = ["bug", "documentation", "public-api", "feature", "unknown"] as const
export const surfaces = [
  "core-api",
  "admin-ui",
  "vendor-ui",
  "storefront",
  "dashboard-sdk",
  "client",
  "cli",
  "docs",
] as const

export const classificationShape = z.object({
  type: z.enum(issueTypes),
  actionable: z.boolean(),
  risk: z.enum(["low", "medium", "high"]),
  confidence: z.number().min(0).max(1),
  surfaces: z.array(z.enum(surfaces)),
  specTarget: z.string().nullable(),
  questions: z.array(z.string().min(1)),
  rationale: z.string().min(1),
})

export const classificationSchema = classificationShape.superRefine((value, ctx) => {
  if (!value.actionable && value.questions.length === 0) {
    ctx.addIssue({ code: "custom", path: ["questions"], message: "a non-actionable issue needs at least one question" })
  }
  if (value.actionable && value.questions.length > 0) {
    ctx.addIssue({ code: "custom", path: ["questions"], message: "an actionable issue must not carry questions" })
  }
})
export type Classification = z.infer<typeof classificationSchema>

export const findingsShape = z.object({
  disposition: z.enum(["proceed", "needs-clarification", "unsupported"]),
  claimSupported: z.boolean(),
  problemStatement: z.string().min(1),
  specPath: z.string().nullable(),
  reproduction: z.object({
    command: z.string(),
    exitCode: z.number().int(),
    excerpt: z.string(),
  }),
  affectedFiles: z.array(z.string()),
  approach: z.string(),
  acceptanceCriteria: z.array(z.string().min(1)).min(1),
  risks: z.array(z.string()),
  openQuestions: z.array(z.string()),
  touchesUi: z.boolean(),
  e2eFlowPath: z.string().nullable(),
})

export const findingsSchema = findingsShape.superRefine((value, ctx) => {
  if (value.disposition === "needs-clarification" && value.openQuestions.length === 0) {
    ctx.addIssue({ code: "custom", path: ["openQuestions"], message: "needs-clarification requires questions" })
  }
})
export type Findings = z.infer<typeof findingsSchema>

export const candidateSchema = z.object({
  changes: z.array(z.object({ path: z.string().min(1), summary: z.string().min(1) })).min(1),
  deviations: z.array(z.string()),
  verification: z.array(z.object({ command: z.string(), exitCode: z.number().int(), output: z.string() })),
})
export type Candidate = z.infer<typeof candidateSchema>

export const reviewSchema = z.object({
  rounds: z.number().int().min(0),
  fixed: z.array(z.object({ location: z.string(), finding: z.string(), verification: z.string() })),
  needsCall: z.array(z.object({ location: z.string(), finding: z.string(), recommendation: z.string() })),
  nits: z.array(z.string()),
  verified: z.array(z.string()),
  notRun: z.array(z.string()),
})
export type Review = z.infer<typeof reviewSchema>

const level = z.enum(["none", "low", "medium", "high"])

export const verdictSchema = z.object({
  verdict: z.enum(["approve", "request-changes", "reject"]),
  criteria: z.array(z.object({ criterion: z.string(), evidence: z.string(), passed: z.boolean() })),
  blockingFindings: z.array(z.string()),
  riskAssessment: z.object({
    compatibility: level,
    performance: level,
    security: level,
    sideEffects: level,
  }),
  summary: z.string().min(1),
})
export type Verdict = z.infer<typeof verdictSchema>

export const specRunSchema = z.object({
  outcome: z.enum(["red", "green", "env"]),
  specPath: z.string(),
  suites: z.number().int(),
  tests: z.number().int(),
  passed: z.number().int(),
  failed: z.number().int(),
  failedTests: z.array(z.string()),
  excerpt: z.string(),
  durationMs: z.number(),
})
export type SpecRun = z.infer<typeof specRunSchema>

export const statuses = [
  "received",
  "classifying",
  "needs-clarification",
  "routed",
  "investigating",
  "awaiting-approval",
  "building",
  "verifying",
  "awaiting-ci",
  "draft-pr-open",
  "stopped",
  "failed",
] as const
export type Status = (typeof statuses)[number]

export const lanes = ["bug", "documentation", "public-api", "feature", "manual"] as const
export type Lane = (typeof lanes)[number]

export const routeSchema = z.object({
  outcome: z.enum(["proceed", "clarify", "stop", "wait", "ignore"]),
  lane: z.enum(lanes),
  approvalRequired: z.boolean(),
  reason: z.string(),
})
export type Route = z.infer<typeof routeSchema>

export const issueSourceSchema = z.object({
  number: z.number().int(),
  title: z.string(),
  body: z.string(),
  url: z.string(),
  author: z.string(),
  updatedAt: z.string(),
  state: z.enum(["OPEN", "CLOSED"]),
  labels: z.array(z.string()),
  isPullRequest: z.boolean(),
  comments: z.array(
    z.object({ id: z.number(), author: z.string(), body: z.string(), createdAt: z.string() }),
  ),
})
export type IssueSource = z.infer<typeof issueSourceSchema>

export const evidenceSchema = z.object({
  kind: z.enum(["observation", "command", "test", "decision", "diff"]),
  summary: z.string(),
  details: z.string().optional(),
  recordedAt: z.string(),
})
export type Evidence = z.infer<typeof evidenceSchema>

export const stageRecordSchema = z.object({
  name: z.string(),
  executor: z.enum(["claude-cli", "paseo", "runner"]),
  sessionId: z.string().nullable(),
  agentId: z.string().nullable().default(null),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  turns: z.number().int().nullable(),
  exitCode: z.number().int().nullable(),
  logPath: z.string().nullable(),
})
export type StageRecord = z.infer<typeof stageRecordSchema>

export const ciCheckSchema = z.object({ name: z.string(), state: z.string(), url: z.string() })
export type CiCheck = z.infer<typeof ciCheckSchema>

export const workOrderSchema = z.object({
  id: z.string(),
  source: issueSourceSchema,
  status: z.enum(statuses),
  classification: classificationSchema.optional(),
  route: routeSchema.optional(),
  findings: findingsSchema.optional(),
  baseRun: specRunSchema.optional(),
  approval: z
    .object({ by: z.string(), at: z.string(), decision: z.enum(["approved", "denied"]) })
    .optional(),
  candidate: candidateSchema.optional(),
  review: reviewSchema.optional(),
  verdict: verdictSchema.optional(),
  revisions: z.number().int().min(0).max(2),
  revisionNotes: z.array(z.string()).default([]),
  branch: z.string().optional(),
  baseSha: z.string().optional(),
  specSha: z.string().optional(),
  headSha: z.string().optional(),
  pushedSha: z.string().optional(),
  approvalRequestedAt: z.string().optional(),
  crashes: z.number().int().min(0).default(0),
  parked: z.object({ stage: z.string(), agentId: z.string(), at: z.string() }).optional(),
  resume: z.object({ stage: z.string(), agentId: z.string() }).optional(),
  pr: z.object({ number: z.number(), url: z.string() }).optional(),
  ci: z
    .object({ state: z.enum(["pending", "pass", "fail"]), checks: z.array(ciCheckSchema) })
    .optional(),
  uiEvidence: z.array(z.object({ label: z.string(), url: z.string() })).default([]),
  stages: z.array(stageRecordSchema),
  evidence: z.array(evidenceSchema),
  lastSeenCommentId: z.number().optional(),
  updatedAt: z.string(),
})
export type WorkOrder = z.infer<typeof workOrderSchema>

export function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const out = z.toJSONSchema(schema, { target: "draft-7", unrepresentable: "any" }) as Record<string, unknown>
  delete out.$schema
  return out
}

import { z } from "zod"

export const stageRequestSchema = z.object({
  executor: z.enum(["claude-cli", "paseo"]),
  stage: z.string(),
  title: z.string(),
  prompt: z.string(),
  cwd: z.string(),
  model: z.string(),
  outputSchema: z.record(z.string(), z.unknown()),
  tools: z.array(z.string()).nullable(),
  allowedTools: z.array(z.string()),
  disallowedTools: z.array(z.string()),
  additionalDirectories: z.array(z.string()).default([]),
  timeoutMs: z.number().int().positive(),
  resumeAgentId: z.string().optional(),
})
export type StageRequest = z.input<typeof stageRequestSchema>

export const stageResponseSchema = z.object({
  ok: z.boolean(),
  output: z.unknown(),
  sessionId: z.string().nullable(),
  agentId: z.string().nullable().default(null),
  turns: z.number().int().nullable(),
  denials: z.array(z.object({ tool: z.string(), input: z.string() })),
  error: z.string().nullable(),
  lastMessage: z.string().nullable(),
})
export type StageResponse = z.infer<typeof stageResponseSchema>

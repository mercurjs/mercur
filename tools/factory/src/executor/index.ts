import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { z } from "zod"
import { config, paths } from "../config.ts"
import { asAgent, exec } from "../exec.ts"
import type { StageRecord } from "../schemas.ts"
import { now } from "../store.ts"
import { stageResponseSchema, type StageRequest, type StageResponse } from "./types.ts"

export type StageRun<T> = {
  output: T | null
  response: StageResponse
  record: StageRecord
  validationError: string | null
}

export async function runStage<T>(
  issueNumber: number,
  req: StageRequest,
  schema: z.ZodType<T>,
  attempt: number,
): Promise<StageRun<T>> {
  const startedAt = now()
  const res = await exec(asAgent(["bun", paths.agentHost]), {
    input: JSON.stringify(req),
    timeoutMs: req.timeoutMs + 120_000,
  })
  const lastLine = res.stdout.trim().split("\n").at(-1) ?? ""
  let response: StageResponse
  try {
    response = stageResponseSchema.parse(JSON.parse(lastLine))
  } catch {
    response = {
      ok: false,
      output: null,
      sessionId: null,
      turns: null,
      denials: [],
      agentId: null,
      error: `agent host failed (exit ${res.code}): ${(res.stderr || res.stdout).slice(-1500)}`,
      lastMessage: null,
    }
  }

  let output: T | null = null
  let validationError: string | null = null
  if (response.ok) {
    const parsed = schema.safeParse(response.output)
    if (parsed.success) output = parsed.data
    else validationError = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
  }

  const dir = join(config.logDir, `issue-${issueNumber}`)
  mkdirSync(dir, { recursive: true })
  const logPath = join(dir, `${req.stage}-${attempt}.json`)
  writeFileSync(logPath, JSON.stringify({ request: req, response, validationError, stderr: res.stderr.slice(-4000) }, null, 2))

  return {
    output,
    response,
    validationError,
    record: {
      name: req.stage,
      executor: req.executor,
      sessionId: response.sessionId,
      agentId: response.agentId,
      startedAt,
      endedAt: now(),
      turns: response.turns,
      exitCode: res.code,
      logPath,
    },
  }
}

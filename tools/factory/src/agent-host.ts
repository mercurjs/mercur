import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { userInfo } from "node:os"
import { tmpdir } from "node:os"
import { config, readClaudeToken } from "./config.ts"
import { candidateSchema, classificationSchema, findingsSchema, reviewSchema, verdictSchema } from "./schemas.ts"
import { exec } from "./exec.ts"
import { stageRequestSchema, type StageResponse } from "./executor/types.ts"
import type { z } from "zod"

type StageRequest = z.output<typeof stageRequestSchema>

export function extractJson(text: string | null): unknown {
  if (!text) return null
  const trimmed = text.trim()
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(trimmed)?.[1]
  for (const candidate of [trimmed, fenced, trimmed.slice(trimmed.indexOf("{"), trimmed.lastIndexOf("}") + 1)]) {
    if (!candidate) continue
    try {
      return JSON.parse(candidate) as unknown
    } catch {}
  }
  return null
}

const STAGE_SCHEMAS: Record<string, z.ZodType> = {
  classifier: classificationSchema,
  investigator: findingsSchema,
  builder: candidateSchema,
  reviewer: reviewSchema,
  verifier: verdictSchema,
}

function schemaIssues(stage: string, output: unknown): string | null {
  if (output === null) return "No JSON object found."
  const schema = STAGE_SCHEMAS[stage]
  if (!schema) return null
  const parsed = schema.safeParse(output)
  if (parsed.success) return null
  return parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")
}

type ClaudeResult = {
  session_id?: string
  num_turns?: number
  is_error?: boolean
  result?: string
  structured_output?: unknown
  permission_denials?: { tool_name: string; tool_input: unknown }[]
}

async function runClaudeCli(req: StageRequest): Promise<StageResponse> {
  const args = [
    "claude", "-p", req.prompt,
    "--output-format", "json",
    "--model", req.model,
    "--json-schema", JSON.stringify(req.outputSchema),
  ]
  if (req.tools) args.push("--tools", req.tools.join(","))
  if (req.allowedTools.length) args.push("--allowedTools", ...req.allowedTools)
  if (req.disallowedTools.length) args.push("--disallowedTools", ...req.disallowedTools)
  const res = await exec(args, {
    cwd: req.tools?.length === 0 ? tmpdir() : req.cwd,
    env: { CLAUDE_CODE_OAUTH_TOKEN: readClaudeToken(), CLAUDECODE: undefined, ANTHROPIC_API_KEY: undefined },
    timeoutMs: req.timeoutMs,
  })
  let parsed: ClaudeResult | null = null
  try {
    parsed = JSON.parse(res.stdout) as ClaudeResult
  } catch {}
  const output = parsed?.structured_output ?? extractJson(parsed?.result ?? null)
  const error = res.timedOut
    ? "timed out"
    : res.code !== 0 || parsed?.is_error
      ? (parsed?.result ?? res.stderr.slice(-2000)) || `claude exited ${res.code}`
      : output === null
        ? "no structured output"
        : null
  return {
    ok: error === null,
    output,
    sessionId: parsed?.session_id ?? null,
    agentId: null,
    turns: parsed?.num_turns ?? null,
    denials: (parsed?.permission_denials ?? []).map((d) => ({ tool: d.tool_name, input: JSON.stringify(d.tool_input).slice(0, 300) })),
    error,
    lastMessage: parsed?.result ?? null,
  }
}

async function connectPaseo() {
  const { DaemonClient } = await import("@getpaseo/client/internal/daemon-client")
  const { createPaseoApi } = await import("@getpaseo/client")
  const dc = new DaemonClient({
    url: config.paseoUrl,
    clientId: "issue-factory",
    clientType: "cli",
    localCredential: () => readFileSync(config.paseoCredential, "utf8").trim(),
  })
  await dc.connect()
  return { dc, paseo: createPaseoApi(dc) }
}

/**
 * A finished session stays in Paseo for a maintainer to read and steer from the app. It is
 * switched to plan mode, so steering cannot edit the shared worktree while other orders use
 * it, and its idle Claude process is stopped; Paseo resumes it with full history on the next
 * message.
 */
async function park(dc: Awaited<ReturnType<typeof connectPaseo>>["dc"], agentId: string): Promise<void> {
  await dc.setAgentMode(agentId, "plan").catch(() => {})
  const pids = (await exec(["pgrep", "-u", userInfo().username, "-f", "claude "])).stdout.trim().split("\n").filter(Boolean)
  for (const pid of pids) {
    try {
      if (readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").includes(`PASEO_AGENT_ID=${agentId}`)) process.kill(Number(pid), "SIGTERM")
    } catch {}
  }
}

async function runPaseo(req: StageRequest): Promise<StageResponse> {
  const { dc, paseo } = await connectPaseo()
  // A runner killed mid-stage leaves its session working in the shared worktree; stop it first.
  const activeFile = join(dirname(config.worktree), ".factory-active-agent")
  if (existsSync(activeFile)) {
    const stale = readFileSync(activeFile, "utf8").trim()
    if (stale) await dc.cancelAgent(stale).catch(() => {})
  }
  const denials: StageResponse["denials"] = []
  const deadline = Date.now() + req.timeoutMs
  let agent: ReturnType<typeof paseo.agents.ref>
  if (req.resumeAgentId) {
    agent = paseo.agents.ref(req.resumeAgentId)
    await dc.setAgentMode(req.resumeAgentId, "default")
    writeFileSync(activeFile, req.resumeAgentId)
    await agent.send(req.prompt)
  } else {
    agent = await paseo.agents.create({
      cwd: req.cwd,
      title: req.title,
      labels: { factory: req.stage },
      config: {
        provider: `claude/${req.model}`,
        modeId: "default",
        options: {
          allowedTools: req.allowedTools,
          disallowedTools: req.disallowedTools,
          ...(req.additionalDirectories.length ? { additionalDirectories: req.additionalDirectories } : {}),
        },
      },
      prompt: req.prompt,
      outputSchema: req.outputSchema,
    })
    writeFileSync(activeFile, agent.id)
  }

  let lastMessage: string | null = null
  let error: string | null = null
  let formatRetries = 0
  for (;;) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) {
      error = "timed out"
      await dc.cancelAgent(agent.id).catch(() => {})
      break
    }
    const r = await agent.waitForFinish(remaining)
    if (r.status === "permission") {
      for (const p of r.final?.pendingPermissions ?? []) {
        denials.push({ tool: p.name, input: JSON.stringify(p.input ?? {}).slice(0, 300) })
        await agent.respondToPermission({
          requestId: p.id,
          response: { behavior: "deny", message: "Outside this stage's allowed tools and paths. Continue within scope." },
        })
      }
      continue
    }
    if (r.status === "timeout") {
      error = "timed out"
      await dc.cancelAgent(agent.id).catch(() => {})
      break
    }
    if (r.status === "error") {
      error = r.error ?? "agent error"
      break
    }
    lastMessage = r.lastMessage
    const issues = schemaIssues(req.stage, extractJson(lastMessage))
    if (issues && formatRetries < 2) {
      formatRetries++
      await agent.send(
        `Your final JSON does not match the required output schema: ${issues}\n` +
          "Reply now with only the corrected JSON object, using exactly the field names the schema defines. No prose.",
      )
      continue
    }
    break
  }

  const output = extractJson(lastMessage)
  const sessionId = (await agent.refresh().catch(() => null))?.agent.runtimeInfo?.sessionId ?? agent.current()?.runtimeInfo?.sessionId ?? null
  await park(dc, agent.id)
  rmSync(activeFile, { force: true })
  await dc.close().catch(() => {})
  if (!error && output === null) error = "no structured output"
  return { ok: error === null, output, sessionId, agentId: agent.id, turns: null, denials, error, lastMessage }
}

/** What a maintainer has done in a parked session: when they last wrote, and whether it has finished answering. */
async function inspect(agentId: string): Promise<{ status: string; lastUserMessageAt: string | null }> {
  const { dc } = await connectPaseo()
  const found = await dc.fetchAgent(agentId)
  await dc.close().catch(() => {})
  const agent = found?.agent
  return { status: agent?.status ?? "missing", lastUserMessageAt: agent?.lastUserMessageAt ?? null }
}

async function main(): Promise<void> {
  if (process.argv[2] === "inspect" && process.argv[3]) {
    console.log(JSON.stringify(await inspect(process.argv[3])))
    return
  }
  const req = stageRequestSchema.parse(JSON.parse(await new Response(Bun.stdin.stream()).text()))
  const res = req.executor === "claude-cli" ? await runClaudeCli(req) : await runPaseo(req)
  console.log(JSON.stringify(res))
}

if (import.meta.main) {
  main().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err)
    console.log(JSON.stringify({ ok: false, output: null, sessionId: null, agentId: null, turns: null, denials: [], error: message, lastMessage: null }))
    process.exit(1)
  })
}

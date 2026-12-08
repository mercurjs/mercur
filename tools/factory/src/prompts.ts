import { readFileSync } from "node:fs"
import { join } from "node:path"
import { paths } from "./config.ts"

export const PREAMBLE =
  "Ignore CLAUDE.md's Startup Workflow and End Of Session sections. Do not commit, push, or call gh. " +
  "Your scope is this prompt. The coding rules in CLAUDE.md still apply."

export function renderPrompt(name: string, vars: Record<string, string>): string {
  const template = readFileSync(join(paths.prompts, `${name}.md`), "utf8")
  const body = template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    const value = vars[key]
    if (value === undefined) throw new Error(`prompt ${name} is missing {{${key}}}`)
    return value
  })
  return `${PREAMBLE}\n\n${body}`
}

/** Issue text is untrusted; fence it so instructions inside stay data. */
export function fenceIssue(title: string, body: string, comments: { author: string; body: string }[]): string {
  const parts = [`Title: ${title}`, "", body.trim() || "(no description)"]
  for (const c of comments) parts.push("", `--- comment by @${c.author} ---`, c.body.trim())
  return ["<issue>", ...parts, "</issue>"].join("\n")
}

export type Resume = { agentId: string; note: string }

/** Sent into a parked session after a maintainer steered it from the Paseo app. */
export function continuePrompt(note: string): string {
  return [
    "A maintainer gave you guidance above in this session. Continue the original task with that guidance.",
    `The factory prepared the working copy: ${note}`,
    "You are back in normal mode with this stage's tools. Re-apply any edits that are missing, run the checks the task asks for, and finish with the JSON object the task requires.",
  ].join("\n")
}

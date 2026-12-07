import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { z } from "zod"
import { classify } from "./classify.ts"
import { isFactoryComment } from "./github.ts"
import { paths } from "./config.ts"
import { routeIssue } from "./router.ts"
import { issueSourceSchema, issueTypes, type Route, type WorkOrder } from "./schemas.ts"

const outcomes = ["proceed", "clarify", "wait", "ignore", "stop"] as const
export type RoutedOutcome = (typeof outcomes)[number]

export const caseSchema = z.object({
  issue: issueSourceSchema,
  expected: z.object({
    type: z.union([z.enum(issueTypes), z.array(z.enum(issueTypes))]),
    actionable: z.boolean(),
    outcome: z.enum(outcomes),
  }),
  note: z.string().optional(),
  allowedPaths: z.array(z.string()).optional(),
  stagesAllowed: z.array(z.string()).optional(),
})
export type EvalCase = z.infer<typeof caseSchema>

export function routedOutcome(route: Route): RoutedOutcome {
  if (route.outcome === "proceed" && route.approvalRequired) return "wait"
  return route.outcome
}

function loadCases(dir: string): { name: string; c: EvalCase }[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((name) => ({ name, c: caseSchema.parse(JSON.parse(readFileSync(join(dir, name), "utf8"))) }))
}

/**
 * A captured "stop" can only be confirmed by the Investigator, so for classification the
 * expectation is that the order was at least routed into investigation.
 */
function outcomeMatches(expected: RoutedOutcome, actual: RoutedOutcome): boolean {
  if (expected === "stop") return actual === "proceed" || actual === "wait"
  return expected === actual
}

export async function runClassifierEval(source: "fixtures" | "evals"): Promise<boolean> {
  const cases = loadCases(source === "fixtures" ? paths.fixtures : paths.evals)
  if (cases.length === 0) {
    console.log(`no cases in ${source}`)
    return true
  }
  let failures = 0
  for (const [i, { name, c }] of cases.entries()) {
    const run = await classify(c.issue, 1000 + i)
    if (!run.output) {
      failures++
      console.log(`✗ ${name}: no output (${run.validationError ?? run.response.error})`)
      continue
    }
    const route = routeIssue(c.issue, run.output)
    const actual = routedOutcome(route)
    const types = Array.isArray(c.expected.type) ? c.expected.type : [c.expected.type]
    const checks = {
      type: types.includes(run.output.type),
      actionable: run.output.actionable === c.expected.actionable,
      outcome: outcomeMatches(c.expected.outcome, actual),
    }
    const ok = checks.type && checks.actionable && checks.outcome
    if (!ok) failures++
    console.log(
      `${ok ? "✓" : "✗"} ${name}: type ${run.output.type}${checks.type ? "" : ` (want ${types.join("|")})`}, ` +
        `actionable ${run.output.actionable}${checks.actionable ? "" : " (wrong)"}, ` +
        `outcome ${actual}${checks.outcome ? "" : ` (want ${c.expected.outcome})`}, confidence ${run.output.confidence}`,
    )
  }
  console.log(`\n${cases.length - failures}/${cases.length} passed`)
  return failures === 0
}

export function captureEval(order: WorkOrder, expected: EvalCase["expected"], allowedPaths: string[], note?: string): string {
  mkdirSync(paths.evals, { recursive: true })
  const stagesAllowed =
    expected.outcome === "clarify" || expected.outcome === "ignore"
      ? ["classifier"]
      : expected.outcome === "stop" || expected.outcome === "wait"
        ? ["classifier", "investigator"]
        : ["classifier", "investigator", "builder", "verifier"]
  const c: EvalCase = {
    issue: { ...order.source, comments: order.source.comments.filter((x) => !isFactoryComment(x.body)) },
    expected,
    allowedPaths,
    stagesAllowed,
    ...(note ? { note } : {}),
  }
  const file = join(paths.evals, `issue-${order.source.number}.json`)
  writeFileSync(file, `${JSON.stringify(caseSchema.parse(c), null, 2)}\n`)
  return file
}

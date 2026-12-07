import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { extractJson } from "../src/agent-host.ts"
import { paths } from "../src/config.ts"
import { caseSchema, routedOutcome } from "../src/evals.ts"
import { classificationSchema, classificationShape, findingsSchema, jsonSchema } from "../src/schemas.ts"

const base = {
  type: "bug",
  actionable: true,
  risk: "low",
  confidence: 0.8,
  surfaces: [],
  specTarget: null,
  questions: [],
  rationale: "r",
}

describe("classification refinement", () => {
  test("actionable issues carry no questions; non-actionable need at least one", () => {
    expect(classificationSchema.safeParse(base).success).toBe(true)
    expect(classificationSchema.safeParse({ ...base, questions: ["q"] }).success).toBe(false)
    expect(classificationSchema.safeParse({ ...base, actionable: false }).success).toBe(false)
    expect(classificationSchema.safeParse({ ...base, actionable: false, questions: ["q"] }).success).toBe(true)
  })

  test("confidence is bounded", () => {
    expect(classificationSchema.safeParse({ ...base, confidence: 1.2 }).success).toBe(false)
  })

  test("the JSON schema sent to the model has every required field", () => {
    const schema = jsonSchema(classificationShape) as { required: string[]; additionalProperties: boolean }
    expect(schema.required.sort()).toEqual(Object.keys(base).sort())
    expect(schema.additionalProperties).toBe(false)
  })
})

describe("findings refinement", () => {
  test("needs-clarification requires questions and criteria are never empty", () => {
    const f = {
      disposition: "needs-clarification",
      claimSupported: false,
      problemStatement: "p",
      specPath: null,
      reproduction: { command: "", exitCode: 0, excerpt: "" },
      affectedFiles: [],
      approach: "",
      acceptanceCriteria: ["c"],
      risks: [],
      openQuestions: [],
      touchesUi: false,
      e2eFlowPath: null,
    }
    expect(findingsSchema.safeParse(f).success).toBe(false)
    expect(findingsSchema.safeParse({ ...f, openQuestions: ["q"] }).success).toBe(true)
    expect(findingsSchema.safeParse({ ...f, openQuestions: ["q"], acceptanceCriteria: [] }).success).toBe(false)
  })
})

describe("extractJson", () => {
  test("accepts bare, fenced and prose-wrapped JSON", () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 })
    expect(extractJson('Here:\n```json\n{"a":2}\n```')).toEqual({ a: 2 })
    expect(extractJson('Result: {"a":3} done')).toEqual({ a: 3 })
    expect(extractJson("no json")).toBeNull()
  })
})

describe("fixtures", () => {
  const files = readdirSync(paths.fixtures).filter((f) => f.endsWith(".json"))

  test("cover every routed outcome the classifier can reach", () => {
    const outcomes = new Set(files.map((f) => caseSchema.parse(JSON.parse(readFileSync(join(paths.fixtures, f), "utf8"))).expected.outcome))
    for (const o of ["proceed", "clarify", "wait"]) expect(outcomes.has(o as never)).toBe(true)
  })

  test("routedOutcome folds approval into wait", () => {
    expect(routedOutcome({ outcome: "proceed", lane: "feature", approvalRequired: true, reason: "" })).toBe("wait")
    expect(routedOutcome({ outcome: "proceed", lane: "bug", approvalRequired: false, reason: "" })).toBe("proceed")
  })
})

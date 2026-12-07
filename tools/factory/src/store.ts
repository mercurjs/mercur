import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs"
import { join } from "node:path"
import { config } from "./config.ts"
import { workOrderSchema, type Evidence, type IssueSource, type WorkOrder } from "./schemas.ts"

let stateDir: string = config.stateDir

/** Dry runs keep their own state so they never collide with live orders. */
export function setStateDir(dir: string): void {
  stateDir = dir
}

function file(issueNumber: number): string {
  return join(stateDir, `issue-${issueNumber}.json`)
}

export function now(): string {
  return new Date().toISOString()
}

export function newWorkOrder(source: IssueSource): WorkOrder {
  return {
    id: `issue-${source.number}`,
    source,
    status: "received",
    revisions: 0,
    revisionNotes: [],
    crashes: 0,
    uiEvidence: [],
    stages: [],
    evidence: [],
    updatedAt: now(),
  }
}

export function loadOrder(issueNumber: number): WorkOrder | null {
  const path = file(issueNumber)
  if (!existsSync(path)) return null
  return workOrderSchema.parse(JSON.parse(readFileSync(path, "utf8")))
}

export function saveOrder(order: WorkOrder): WorkOrder {
  mkdirSync(stateDir, { recursive: true })
  const next = workOrderSchema.parse({ ...order, updatedAt: now() })
  const path = file(next.source.number)
  writeFileSync(`${path}.tmp`, `${JSON.stringify(next, null, 2)}\n`)
  renameSync(`${path}.tmp`, path)
  return next
}

export function listOrders(): WorkOrder[] {
  if (!existsSync(stateDir)) return []
  return readdirSync(stateDir)
    .filter((name) => /^issue-\d+\.json$/.test(name))
    .map((name) => workOrderSchema.parse(JSON.parse(readFileSync(join(stateDir, name), "utf8"))))
}

export function addEvidence(order: WorkOrder, kind: Evidence["kind"], summary: string, details?: string): WorkOrder {
  return {
    ...order,
    evidence: [...order.evidence, { kind, summary, ...(details ? { details } : {}), recordedAt: now() }],
  }
}

import { z } from "zod"
import { classify } from "./classify.ts"
import { approvalComment, clarifyComment, failedComment, prOpenedComment, stopComment } from "./comments.ts"
import { config, LABELS, paths, type FactoryLabel } from "./config.ts"
import { captureUi, stashFlow } from "./e2e.ts"
import { asAgent, exec } from "./exec.ts"
import type { StageRun } from "./executor/index.ts"
import * as github from "./github.ts"
import { prTitle, renderPrBody } from "./pr-body.ts"
import { ProtectedChangeError, publish } from "./publish.ts"
import {
  branchName,
  decideAfterInvestigation,
  decideAfterVerification,
  isFlowPath,
  isSpecPath,
  protectedPaths,
  routeIssue,
} from "./router.ts"
import { specRunSchema, type SpecRun, type Status, type WorkOrder } from "./schemas.ts"
import { build } from "./stages/builder.ts"
import { INVESTIGATOR_WRITE_SCOPE, investigate } from "./stages/investigator.ts"
import { review } from "./stages/reviewer.ts"
import { verify } from "./stages/verifier.ts"
import { addEvidence, now, saveOrder } from "./store.ts"
import type { Resume } from "./prompts.ts"
import * as wt from "./worktree.ts"

export type StageLimit = "classify" | "investigate" | "build" | "verify" | null

export type RunOptions = { limit: StageLimit; log: (msg: string) => void }

const TERMINAL: Status[] = ["draft-pr-open", "stopped", "failed"]
const WAITING: Status[] = ["needs-clarification", "awaiting-approval", "awaiting-ci"]
const MAX_CRASHES = 3

export const isTerminal = (s: Status) => TERMINAL.includes(s)
export const isWaiting = (s: Status) => WAITING.includes(s)

const attemptOf = (order: WorkOrder, stage: string) => order.stages.filter((s) => s.name === stage).length + 1

function transition(order: WorkOrder, status: Status, why: string): WorkOrder {
  return saveOrder(addEvidence({ ...order, status }, "decision", `${order.status} → ${status}: ${why}`))
}

async function label(order: WorkOrder, l: FactoryLabel | null): Promise<void> {
  await github.setStatusLabel(order.source.number, l)
}

async function comment(order: WorkOrder, stage: string, body: string): Promise<void> {
  await github.upsertComment(order.source.number, stage, body)
}

/** A final status releases the trigger label, so adding `factory` again starts a new order. */
async function finish(order: WorkOrder, status: Status, why: string, statusLabel: FactoryLabel | null): Promise<WorkOrder> {
  await label(order, statusLabel)
  await github.removeLabels(order.source.number, [config.triggerLabel, LABELS.approved, LABELS.denied])
  return transition(order, status, why)
}

/** Keeps the order's latest session in Paseo so a maintainer can steer it from the app. */
function park(order: WorkOrder): WorkOrder {
  const last = order.stages.filter((st) => st.agentId).at(-1)
  if (!last?.agentId) return order
  return { ...order, parked: { stage: last.name, agentId: last.agentId, at: now() } }
}

const inspectSchema = z.object({ status: z.string(), lastUserMessageAt: z.string().nullable() })

/** True once a maintainer has written to the parked session and it has finished answering. */
export async function steered(order: WorkOrder): Promise<boolean> {
  if (!order.parked) return false
  const res = await exec(asAgent(["bun", paths.agentHost, "inspect", order.parked.agentId]), { timeoutMs: 60_000 })
  const parsed = inspectSchema.safeParse((() => {
    try {
      return JSON.parse(res.stdout.trim().split("\n").at(-1) ?? "")
    } catch {
      return null
    }
  })())
  if (!parsed.success) return false
  const { status, lastUserMessageAt } = parsed.data
  return status === "idle" && lastUserMessageAt !== null && lastUserMessageAt > order.parked.at
}

const RESUME_STATUS: Record<string, Status> = {
  investigator: "investigating",
  builder: "building",
  reviewer: "building",
  verifier: "verifying",
}

export function resumeFromSession(order: WorkOrder): WorkOrder {
  const parked = order.parked
  const status = parked ? RESUME_STATUS[parked.stage] : undefined
  if (!parked || !status) return order
  return transition(
    {
      ...order,
      parked: undefined,
      resume: { stage: parked.stage, agentId: parked.agentId },
      crashes: 0,
      ...(parked.stage === "builder" ? { candidate: undefined, review: undefined } : {}),
      ...(parked.stage === "reviewer" ? { review: undefined } : {}),
    },
    status,
    `maintainer steered the ${parked.stage} session`,
  )
}

function takeResume(order: WorkOrder, stage: string, note: string): { order: WorkOrder; resume: Resume | undefined } {
  if (order.resume?.stage !== stage) return { order, resume: undefined }
  return { order: { ...order, resume: undefined }, resume: { agentId: order.resume.agentId, note } }
}

async function fail(order: WorkOrder, reason: string, details?: string): Promise<WorkOrder> {
  order = park(order)
  await comment(order, "failed", failedComment(reason, details))
  if (order.pr) await github.updatePrBody(order.pr.number, renderPrBody({ ...order, status: "failed" }))
  return finish(order, "failed", reason, LABELS.failed)
}

export async function recordCrash(order: WorkOrder, err: unknown, log: (msg: string) => void): Promise<WorkOrder> {
  const message = err instanceof Error ? err.message : String(err)
  const crashed = saveOrder(addEvidence({ ...order, crashes: order.crashes + 1 }, "observation", `run crashed in ${order.status}`, message))
  log(`#${order.source.number} crashed (${crashed.crashes}/${MAX_CRASHES}): ${message.split("\n")[0]}`)
  if (crashed.crashes < MAX_CRASHES) return crashed
  return fail(crashed, `the run crashed ${MAX_CRASHES} times in ${order.status}`, message)
}

function stageError<T>(run: StageRun<T>): string | undefined {
  return run.validationError ?? run.response.error ?? undefined
}

function withRun<T>(order: WorkOrder, run: StageRun<T>): WorkOrder {
  let next: WorkOrder = { ...order, stages: [...order.stages, run.record] }
  for (const d of run.response.denials) next = addEvidence(next, "observation", `${run.record.name} denied ${d.tool}`, d.input)
  return next
}

async function askForClarification(order: WorkOrder, questions: string[], why: string): Promise<WorkOrder> {
  order = park(order)
  await comment(order, "clarify", clarifyComment(questions))
  await label(order, LABELS.needsInfo)
  const lastSeen = Math.max(0, ...order.source.comments.map((c) => c.id))
  return transition({ ...order, lastSeenCommentId: lastSeen }, "needs-clarification", why)
}

async function runSpecAsAgent(spec: string): Promise<SpecRun> {
  const res = await exec(asAgent(["bun", paths.runSpec, "--cwd", config.worktree, spec, "--json"]), { timeoutMs: 40 * 60_000 })
  try {
    return specRunSchema.parse(JSON.parse(res.stdout.trim().split("\n").at(-1) ?? ""))
  } catch {
    return {
      outcome: "env",
      specPath: spec,
      suites: 0,
      tests: 0,
      passed: 0,
      failed: 0,
      failedTests: [],
      excerpt: (res.stderr || res.stdout).slice(-3000),
      durationMs: 0,
    }
  }
}

function backstopNotes(order: WorkOrder): string[] {
  return order.evidence.filter((e) => e.kind === "decision" && e.summary.startsWith("backstop:")).map((e) => e.summary.slice(10))
}

async function stepClassify(order: WorkOrder, opts: RunOptions): Promise<WorkOrder> {
  order = transition(order, "classifying", "classifier started")
  await label(order, LABELS.working)
  const run = await classify(order.source, attemptOf(order, "classifier"))
  order = withRun(order, run)
  if (!run.output) return fail(order, "classifier produced no valid output", stageError(run))
  const route = routeIssue(order.source, run.output)
  order = saveOrder(addEvidence({ ...order, classification: run.output, route }, "decision", `route: ${route.outcome} (${route.lane}) — ${route.reason}`))
  opts.log(`#${order.source.number} classified ${run.output.type}/${run.output.risk} → ${route.outcome}`)

  if (route.outcome === "ignore") return finish(order, "stopped", route.reason, null)
  if (route.outcome === "clarify") {
    const questions = run.output.questions.length
      ? run.output.questions
      : ["Could you describe the steps to reproduce, and the expected versus actual behaviour?"]
    return askForClarification(order, questions, route.reason)
  }
  return transition(order, "routed", route.reason)
}

async function stepInvestigate(order: WorkOrder, opts: RunOptions): Promise<WorkOrder> {
  const n = order.source.number
  const route = order.route
  if (!route) return fail(order, "missing route")
  const branch = order.branch ?? branchName(route.lane, n, order.source.title, github.isDryRun() ? "dry-run/" : "")
  await wt.prepare(opts.log)
  const baseSha = await wt.checkoutBranch(branch)
  await wt.prepare(opts.log)
  order = transition({ ...order, branch, baseSha }, "investigating", `investigator on ${branch} @ ${baseSha.slice(0, 9)}`)
  await label(order, LABELS.working)

  const taken = takeResume(order, "investigator", `branch ${branch} was reset to origin/${config.baseBranch} at ${baseSha.slice(0, 9)}; files from your earlier attempt are gone, so recreate the spec.`)
  order = taken.order
  const run = await investigate(order, attemptOf(order, "investigator"), taken.resume)
  order = withRun(order, run)
  if (!run.output) return fail(saveOrder(order), "investigator produced no valid findings", stageError(run))
  const findings = {
    ...run.output,
    e2eFlowPath: run.output.e2eFlowPath && isFlowPath(run.output.e2eFlowPath) ? run.output.e2eFlowPath : null,
  }
  order = saveOrder({ ...order, findings })
  if (findings.specPath !== null && !isSpecPath(findings.specPath)) {
    await wt.resetHard(baseSha)
    return fail(order, "investigator reported a spec path outside integration-tests/http", findings.specPath)
  }

  const outOfScope = (await wt.changedPaths(baseSha)).filter((p) => !INVESTIGATOR_WRITE_SCOPE.some((prefix) => p.startsWith(prefix)))
  if (outOfScope.length) {
    await wt.revertPaths(baseSha, outOfScope)
    order = saveOrder(addEvidence(order, "decision", `backstop: reverted investigator edits outside its scope: ${outOfScope.join(", ")}`))
  }

  let baseRun: SpecRun | null = null
  if (findings.disposition === "proceed" && route.lane !== "documentation" && findings.specPath) {
    opts.log(`#${n} runner re-runs ${findings.specPath} on the base`)
    baseRun = await runSpecAsAgent(findings.specPath)
    order = saveOrder(addEvidence({ ...order, baseRun }, "test", `base: ${baseRun.outcome.toUpperCase()} ${baseRun.passed}/${baseRun.tests}`, baseRun.excerpt))
  }

  const next = decideAfterInvestigation(findings, baseRun, route)
  opts.log(`#${n} after investigation → ${next.next}`)
  if (next.next === "stop") {
    await wt.resetHard(baseSha)
    order = park(order)
    await comment(order, "stop", stopComment(next.reason, findings, baseRun ?? undefined, baseSha))
    return finish(order, "stopped", next.reason, LABELS.stopped)
  }
  if (next.next === "clarify") {
    await wt.resetHard(baseSha)
    return askForClarification(order, next.questions, "investigator asked questions")
  }
  if (next.next === "failed") {
    await wt.resetHard(baseSha)
    return fail(order, next.reason, baseRun?.excerpt)
  }

  await stashFlow(order)
  if (findings.touchesUi && findings.e2eFlowPath) {
    order = saveOrder({ ...order, uiEvidence: [...order.uiEvidence, ...(await captureUi(order, "before", opts.log))] })
  }

  const specFiles = (await wt.changedPaths(baseSha)).filter((p) => p.startsWith("integration-tests/http/"))
  const specSha = specFiles.length ? await wt.commit(specFiles, `test: reproduce #${n}`, await github.commitIdentity()) : undefined
  order = saveOrder({ ...order, specSha })

  if (next.next === "wait") {
    const spec = findings.specPath ? await wt.readAsAgent(findings.specPath) : null
    order = park(order)
    await comment(order, "approval", approvalComment(order, spec, next.reason))
    await label(order, LABELS.awaitingApproval)
    return transition({ ...order, approvalRequestedAt: now() }, "awaiting-approval", next.reason)
  }
  return transition(order, "building", next.reason)
}

async function stepAwaitApproval(order: WorkOrder): Promise<WorkOrder> {
  const n = order.source.number
  const since = order.approvalRequestedAt ?? order.updatedAt
  if (order.source.labels.includes(LABELS.denied)) {
    const grant = await github.labelGrantedBy(n, LABELS.denied, since)
    if (grant) {
      order = { ...order, approval: { ...grant, decision: "denied" } }
      await comment(order, "stop", stopComment(`denied by @${grant.by}`, order.findings, undefined, order.baseSha))
      return finish(order, "stopped", `denied by ${grant.by}`, LABELS.stopped)
    }
  }
  if (order.source.labels.includes(LABELS.approved)) {
    const grant = await github.labelGrantedBy(n, LABELS.approved, since)
    if (grant) {
      order = { ...order, approval: { ...grant, decision: "approved" } }
      await label(order, LABELS.working)
      return transition(order, "building", `approved by ${grant.by}`)
    }
  }
  return order
}

async function stepBuild(order: WorkOrder, opts: RunOptions): Promise<WorkOrder> {
  const { findings: f, branch, baseSha } = order
  if (!f || !branch || !baseSha) return fail(order, "missing findings or branch")
  const start = await wt.resumeBranch(branch)
  await wt.prepare(opts.log)
  await label(order, LABELS.working)
  const identity = await github.commitIdentity()

  // A run killed after the build commit resumes here: keep that commit instead of rebuilding on top.
  const taken = takeResume(order, "builder", `branch ${branch} is at ${start.slice(0, 9)}: committed work is kept, uncommitted edits from before were discarded.`)
  order = taken.order
  const alreadyBuilt = !taken.resume && Boolean(order.candidate && order.headSha && order.headSha === start)
  if (!alreadyBuilt) {
    const run = await build(order, attemptOf(order, "builder"), taken.resume)
    order = withRun(order, run)
    if (!run.output) {
      await wt.resetHard(start)
      return fail(saveOrder(order), "builder produced no valid candidate", stageError(run))
    }
    const candidate = run.output
    order = saveOrder({ ...order, candidate })

    const blocked = protectedPaths(await wt.changedPaths(start), f.specPath)
    if (blocked.length) {
      await wt.revertPaths(start, blocked)
      order = addEvidence(order, "decision", `backstop: reverted builder edits to protected paths: ${blocked.join(", ")}`)
    }
    const changed = await wt.changedPaths(start)
    const listed = new Set(candidate.changes.map((c) => c.path))
    const unlisted = changed.filter((p) => !listed.has(p))
    if (unlisted.length) order = addEvidence(order, "decision", `backstop: changed but not listed by the builder: ${unlisted.join(", ")}`)
    order = saveOrder(order)
    if (changed.length === 0) return fail(order, "builder made no changes", candidate.deviations.join("; ") || undefined)

    if (f.specPath) {
      const headRun = await runSpecAsAgent(f.specPath)
      order = saveOrder(addEvidence(order, "test", `head: ${headRun.outcome === "green" ? "pass" : headRun.outcome} ${headRun.passed}/${headRun.tests}`, headRun.excerpt))
      if (headRun.outcome !== "green") {
        await wt.resetHard(start)
        if (order.revisions >= config.maxRevisions) return fail(order, "the spec is still not green and revisions are exhausted", headRun.excerpt)
        return saveOrder(
          addEvidence(
            { ...order, candidate: undefined, revisions: order.revisions + 1, revisionNotes: [`The reproducing spec is still ${headRun.outcome}:\n${headRun.excerpt}`] },
            "decision",
            "revision: spec not green after build",
          ),
        )
      }
    }
    const builtSha = await wt.commit(changed, prTitle(order), identity)
    order = saveOrder(addEvidence({ ...order, headSha: builtSha, review: undefined }, "diff", `committed ${changed.length} file(s) at ${builtSha.slice(0, 9)}`))
  }

  if (!order.review) order = await stepReview(order, order.headSha ?? start, identity, opts)
  const localHead = order.headSha ?? start
  order = saveOrder(addEvidence(order, "diff", `head ${localHead.slice(0, 9)}`, await wt.diffStat(baseSha)))

  let pushed: string
  try {
    pushed = await publish({
      bundlePath: await wt.bundle(branch, baseSha, order.source.number),
      branch,
      baseSha,
      specPath: f.specPath,
      specSha: order.specSha,
      lastPushedSha: order.pushedSha,
    })
  } catch (err) {
    if (err instanceof ProtectedChangeError) return fail(order, err.message)
    throw err
  }
  const pr = await github.createDraftPr(branch, prTitle(order), renderPrBody(order))
  order = { ...order, pr, headSha: pushed, pushedSha: github.isDryRun() ? order.pushedSha : pushed, verdict: undefined, ci: undefined }
  if (!github.isDryRun()) await comment(order, "pr", prOpenedComment(pr.url, false))
  return transition(order, "verifying", `pushed ${pushed.slice(0, 9)}`)
}

async function stepReview(
  order: WorkOrder,
  builtSha: string,
  identity: { name: string; email: string },
  opts: RunOptions,
): Promise<WorkOrder> {
  const f = order.findings
  if (!f) return order
  opts.log(`#${order.source.number} mercur-review on ${builtSha.slice(0, 9)}`)
  const taken = takeResume(order, "reviewer", `the branch is at ${builtSha.slice(0, 9)}; uncommitted review edits from before were discarded.`)
  order = taken.order
  const run = await review(order, attemptOf(order, "reviewer"), taken.resume)
  order = withRun(order, run)
  if (!run.output) {
    await wt.resetHard(builtSha)
    return saveOrder(addEvidence(order, "decision", `backstop: mercur-review produced no result (${stageError(run) ?? "unknown"}); review fixes discarded`))
  }
  order = saveOrder({ ...order, review: run.output })
  for (const item of run.output.needsCall) {
    order = addEvidence(order, "decision", `backstop: review needs a maintainer call at ${item.location}: ${item.finding} (recommended: ${item.recommendation})`)
  }

  const blocked = protectedPaths(await wt.changedPaths(builtSha), f.specPath)
  if (blocked.length) {
    await wt.revertPaths(builtSha, blocked)
    order = addEvidence(order, "decision", `backstop: reverted review edits to protected paths: ${blocked.join(", ")}`)
  }
  const changed = await wt.changedPaths(builtSha)
  if (changed.length === 0) return saveOrder(order)

  if (f.specPath) {
    const after = await runSpecAsAgent(f.specPath)
    if (after.outcome !== "green") {
      await wt.resetHard(builtSha)
      return saveOrder(addEvidence(order, "decision", `backstop: review fixes reverted because the spec turned ${after.outcome}`, after.excerpt))
    }
    order = addEvidence(order, "test", `head: pass ${after.passed}/${after.tests}`, "after review fixes")
  }
  const headSha = await wt.commit(changed, "refactor: address review findings", identity)
  return saveOrder(addEvidence({ ...order, headSha }, "diff", `review fixes in ${changed.length} file(s) at ${headSha.slice(0, 9)}`))
}

async function stepVerify(order: WorkOrder, opts: RunOptions): Promise<WorkOrder> {
  if (!order.headSha || !order.findings) return fail(order, "missing head sha")
  await wt.detachAt(order.headSha)
  const taken = takeResume(order, "verifier", `the working copy is detached and clean at ${order.headSha.slice(0, 9)}.`)
  order = taken.order
  const run = await verify(order, backstopNotes(order), attemptOf(order, "verifier"), taken.resume)
  order = withRun(order, run)
  if (!run.output) return fail(saveOrder(order), "verifier produced no valid verdict", stageError(run))
  order = saveOrder(addEvidence({ ...order, verdict: run.output }, "decision", `verdict: ${run.output.verdict} — ${run.output.summary}`))

  if (order.findings?.touchesUi && order.findings.e2eFlowPath) {
    order = saveOrder({ ...order, uiEvidence: [...order.uiEvidence, ...(await captureUi(order, "after", opts.log))] })
  }
  return applyVerdict(order, "pending", opts)
}

async function applyVerdict(order: WorkOrder, ci: "pending" | "pass" | "fail", opts: RunOptions, ciNotes: string[] = []): Promise<WorkOrder> {
  const verdict = order.verdict
  if (!verdict) return fail(order, "missing verdict")
  const next = decideAfterVerification(verdict, ci, order.revisions, config.maxRevisions)
  opts.log(`#${order.source.number} verdict ${verdict.verdict}, CI ${ci} → ${next.next}`)
  if (order.pr) await github.updatePrBody(order.pr.number, renderPrBody(order))
  if (next.next === "failed") return fail(order, next.reason)
  if (next.next === "revise") {
    return transition(
      { ...order, candidate: undefined, review: undefined, revisions: order.revisions + 1, revisionNotes: [...next.notes, ...ciNotes] },
      "building",
      `revision ${order.revisions + 1}: ${next.reason}`,
    )
  }
  if (next.next === "await-ci") return transition(order, "awaiting-ci", next.reason)
  if (order.pr) await comment(order, "pr", prOpenedComment(order.pr.url, true))
  return finish(order, "draft-pr-open", next.reason, LABELS.draftPr)
}

async function stepAwaitCi(order: WorkOrder, opts: RunOptions): Promise<WorkOrder> {
  if (!order.pr || order.pr.number === 0) return order
  const checks = await github.prChecks(order.pr.number)
  if (checks.state === "pending") return order
  order = saveOrder(addEvidence({ ...order, ci: checks }, "test", `CI ${checks.state}: ${checks.checks.map((c) => `${c.name}=${c.state}`).join(", ")}`))
  const notes = checks.state === "fail" ? [`CI failed. Failing job output:\n${await github.failingLogExcerpt(checks.checks)}`] : []
  return applyVerdict(order, checks.state, opts, notes)
}

async function poll(order: WorkOrder, opts: RunOptions): Promise<WorkOrder> {
  if (order.status === "needs-clarification") {
    // Anyone can comment, but only the author or a maintainer can restart the order.
    const fresh = order.source.comments.filter((c) => c.id > (order.lastSeenCommentId ?? 0) && !github.isFactoryComment(c.body))
    const replies: typeof fresh = []
    for (const c of fresh) if (c.author === order.source.author || (await github.canWrite(c.author))) replies.push(c)
    if (replies.length === 0) return order
    const reset: WorkOrder = { ...order, classification: undefined, route: undefined, findings: undefined, baseRun: undefined }
    return transition(reset, "received", `author replied (${replies.length} comment(s))`)
  }
  if (order.status === "awaiting-approval") return stepAwaitApproval(order)
  if (order.status === "awaiting-ci") return stepAwaitCi(order, opts)
  return order
}

const LIMIT_AFTER: Record<Exclude<StageLimit, null>, Status[]> = {
  classify: ["routed"],
  investigate: ["building", "awaiting-approval"],
  build: ["verifying"],
  verify: ["awaiting-ci"],
}

export async function advance(order: WorkOrder, opts: RunOptions): Promise<WorkOrder> {
  order = saveOrder({ ...order, source: await github.fetchIssue(order.source.number) })
  if (order.source.state === "CLOSED" && !isTerminal(order.status)) return finish(order, "stopped", "issue was closed", null)

  for (let guard = 0; guard < 20; guard++) {
    if (isTerminal(order.status)) return order
    if (opts.limit && LIMIT_AFTER[opts.limit].includes(order.status)) {
      opts.log(`#${order.source.number} stopping at ${order.status} (--until ${opts.limit})`)
      return order
    }
    const before = order.status
    switch (order.status) {
      case "received":
      case "classifying":
        order = await stepClassify(order, opts)
        break
      case "routed":
      case "investigating":
        order = await stepInvestigate(order, opts)
        break
      case "building":
        order = await stepBuild(order, opts)
        break
      case "verifying":
        order = await stepVerify(order, opts)
        break
      default:
        order = await poll(order, opts)
    }
    if (order.status === before && isWaiting(order.status)) return order
  }
  return order
}

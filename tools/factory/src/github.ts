import { config, LABELS, type FactoryLabel } from "./config.ts"
import { tail } from "./exec.ts"
import { ghExec, ghExecOk, self } from "./github-auth.ts"
import type { CiCheck, IssueSource } from "./schemas.ts"

let dryRun = false
export function setDryRun(value: boolean): void {
  dryRun = value
}
export function isDryRun(): boolean {
  return dryRun
}

function say(msg: string): void {
  console.log(`[dry-run] ${msg}`)
}

async function gh(args: string[], input?: string): Promise<string> {
  return ghExecOk(args, input === undefined ? {} : { input })
}

async function ghJson<T>(args: string[]): Promise<T> {
  return JSON.parse(await gh(args)) as T
}

type ApiUser = { login: string }
type ApiIssue = {
  number: number
  title: string
  body: string | null
  html_url: string
  user: ApiUser | null
  updated_at: string
  state: "open" | "closed"
  labels: { name: string }[]
  pull_request?: unknown
}
type ApiComment = { id: number; user: ApiUser | null; body: string | null; created_at: string }

const repoPath = () => `repos/${config.repo}`

export async function listTriggeredIssues(): Promise<number[]> {
  const issues = await ghJson<{ number: number }[]>([
    "issue", "list", "--repo", config.repo, "--label", config.triggerLabel, "--state", "open",
    "--limit", "100", "--json", "number",
  ])
  return issues.map((i) => i.number).sort((a, b) => a - b)
}

// What this run has applied, so later calls in the same advance see their own writes.
const labelState = new Map<number, string[]>()
const commentState = new Map<number, IssueSource["comments"]>()

const SECRET_PATTERNS = [
  /sk-ant-[A-Za-z0-9_-]{10,}/g,
  /gh[pousr]_[A-Za-z0-9]{20,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /(CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY|GH_TOKEN|GITHUB_TOKEN)=\S+/g,
]

/** Everything posted publicly passes through here; agent output may echo credentials. */
export function redact(text: string): string {
  return SECRET_PATTERNS.reduce((acc, re) => acc.replace(re, "[redacted]"), text)
}

export function isFactoryComment(body: string): boolean {
  return body.startsWith("<!-- factory:")
}

export async function fetchIssue(n: number): Promise<IssueSource> {
  const issue = await ghJson<ApiIssue>(["api", `${repoPath()}/issues/${n}`])
  const comments = await ghJson<ApiComment[][]>(["api", "--paginate", "--slurp", `${repoPath()}/issues/${n}/comments`])
  const source: IssueSource = {
    number: issue.number,
    title: issue.title,
    body: issue.body ?? "",
    url: issue.html_url,
    author: issue.user?.login ?? "ghost",
    updatedAt: issue.updated_at,
    state: issue.state === "open" ? "OPEN" : "CLOSED",
    labels: issue.labels.map((l) => l.name),
    isPullRequest: issue.pull_request !== undefined,
    comments: comments.flat().map((c) => ({
      id: c.id,
      author: c.user?.login ?? "ghost",
      body: c.body ?? "",
      createdAt: c.created_at,
    })),
  }
  labelState.set(n, source.labels)
  commentState.set(n, source.comments)
  return source
}

const LABEL_COLORS: Record<FactoryLabel, string> = {
  [LABELS.working]: "1d76db",
  [LABELS.needsInfo]: "fbca04",
  [LABELS.awaitingApproval]: "d93f0b",
  [LABELS.approved]: "0e8a16",
  [LABELS.denied]: "b60205",
  [LABELS.stopped]: "cccccc",
  [LABELS.draftPr]: "5319e7",
  [LABELS.failed]: "b60205",
}

export async function ensureLabels(): Promise<void> {
  const existing = new Set(
    (await ghJson<{ name: string }[]>(["label", "list", "--repo", config.repo, "--limit", "200", "--json", "name"])).map((l) => l.name),
  )
  for (const name of [config.triggerLabel, ...Object.values(LABELS)]) {
    if (existing.has(name)) continue
    if (dryRun) {
      say(`create label ${name}`)
      continue
    }
    const color = LABEL_COLORS[name as FactoryLabel] ?? "ededed"
    await gh(["label", "create", name, "--repo", config.repo, "--color", color, "--description", "Issue factory"])
  }
}

const STATUS_LABELS: FactoryLabel[] = [
  LABELS.working,
  LABELS.needsInfo,
  LABELS.awaitingApproval,
  LABELS.stopped,
  LABELS.draftPr,
  LABELS.failed,
]

export async function setStatusLabel(n: number, label: FactoryLabel | null): Promise<void> {
  const current = labelState.get(n) ?? []
  const remove = STATUS_LABELS.filter((l) => l !== label && current.includes(l))
  const add = label && !current.includes(label) ? [label] : []
  if (remove.length === 0 && add.length === 0) return
  labelState.set(n, [...current.filter((l) => !remove.includes(l as FactoryLabel)), ...add])
  if (dryRun) {
    say(`#${n} labels +[${add.join(", ")}] -[${remove.join(", ")}]`)
    return
  }
  const args = ["issue", "edit", String(n), "--repo", config.repo]
  for (const l of add) args.push("--add-label", l)
  for (const l of remove) args.push("--remove-label", l)
  await gh(args)
}

export async function removeLabels(n: number, labels: string[]): Promise<void> {
  const current = labelState.get(n) ?? []
  const present = labels.filter((l) => current.includes(l))
  if (present.length === 0) return
  labelState.set(n, current.filter((l) => !present.includes(l)))
  if (dryRun) {
    say(`#${n} labels -[${present.join(", ")}]`)
    return
  }
  await gh(["issue", "edit", String(n), "--repo", config.repo, ...present.flatMap((l) => ["--remove-label", l])])
}

export function marker(n: number, stage: string): string {
  return `<!-- factory:issue-${n}:${stage} -->`
}

export async function upsertComment(n: number, stage: string, body: string): Promise<void> {
  const tag = marker(n, stage)
  const full = redact(`${tag}\n${body}`)
  const comments = commentState.get(n) ?? []
  const me = (await self()).login
  // Comments posted under an earlier identity can't be edited by this one; post a fresh one instead.
  const existing = comments.find((c) => c.body.startsWith(tag) && c.author === me)
  if (dryRun) {
    say(`#${n} ${existing ? "edit" : "post"} ${stage} comment:\n${full}\n`)
    if (!existing) commentState.set(n, [...comments, { id: -comments.length - 1, author: me, body: full, createdAt: new Date().toISOString() }])
    return
  }
  if (existing) {
    await gh(["api", "--method", "PATCH", `${repoPath()}/issues/comments/${existing.id}`, "--input", "-"], JSON.stringify({ body: full }))
    return
  }
  const created = JSON.parse(
    await gh(["api", "--method", "POST", `${repoPath()}/issues/${n}/comments`, "--input", "-"], JSON.stringify({ body: full })),
  ) as ApiComment
  commentState.set(n, [...comments, { id: created.id, author: created.user?.login ?? "", body: full, createdAt: created.created_at }])
}

const writers = new Map<string, boolean>()

export async function canWrite(login: string): Promise<boolean> {
  const known = writers.get(login)
  if (known !== undefined) return known
  const res = await ghExec(["api", `${repoPath()}/collaborators/${login}/permission`, "--jq", ".permission"])
  const ok = res.code === 0 && ["admin", "maintain", "write"].includes(res.stdout.trim())
  writers.set(login, ok)
  return ok
}

type LabelEvent = { event: string; label?: { name: string }; actor: ApiUser | null; created_at: string }

/** Who added `label` after `since`, if they can write to the repository. */
export async function labelGrantedBy(n: number, label: string, since: string): Promise<{ by: string; at: string } | null> {
  const pages = await ghJson<LabelEvent[][]>(["api", "--paginate", "--slurp", `${repoPath()}/issues/${n}/events`])
  const event = pages
    .flat()
    .filter((e) => e.event === "labeled" && e.label?.name === label && e.actor && e.created_at > since)
    .at(-1)
  if (!event?.actor) return null
  if (!(await canWrite(event.actor.login))) return null
  return { by: event.actor.login, at: event.created_at }
}

export async function commitIdentity(): Promise<{ name: string; email: string }> {
  const { name, email } = await self()
  return { name, email }
}

export async function findOpenPr(branch: string): Promise<{ number: number; url: string } | null> {
  const prs = await ghJson<{ number: number; url: string }[]>([
    "pr", "list", "--repo", config.repo, "--head", branch, "--state", "open", "--json", "number,url",
  ])
  return prs[0] ?? null
}

export async function createDraftPr(branch: string, title: string, body: string): Promise<{ number: number; url: string }> {
  if (dryRun) {
    say(`open draft PR ${branch} → ${config.baseBranch}: ${title}\n${body}\n`)
    return { number: 0, url: "(dry-run)" }
  }
  const existing = await findOpenPr(branch)
  if (existing) {
    await updatePrBody(existing.number, body)
    return existing
  }
  await gh(
    ["pr", "create", "--repo", config.repo, "--draft", "--base", config.baseBranch, "--head", branch, "--title", redact(title), "--body-file", "-"],
    redact(body),
  )
  const created = await findOpenPr(branch)
  if (!created) throw new Error(`draft PR for ${branch} was not found after creation`)
  return created
}

export async function updatePrBody(n: number, body: string): Promise<void> {
  if (dryRun) {
    say(`update PR #${n} body:\n${body}\n`)
    return
  }
  await gh(["pr", "edit", String(n), "--repo", config.repo, "--body-file", "-"], redact(body))
}

type PrCheck = { name: string; state: string; bucket: string; link: string }

export async function prChecks(n: number): Promise<{ state: "pending" | "pass" | "fail"; checks: CiCheck[] }> {
  const res = await ghExec(["pr", "checks", String(n), "--repo", config.repo, "--json", "name,state,bucket,link"])
  // gh exits 8 while checks are pending and 1 when some failed; the JSON is still printed.
  const checks = res.stdout.trim() ? (JSON.parse(res.stdout) as PrCheck[]) : []
  if (checks.length === 0) return { state: "pending", checks: [] }
  const mapped = checks.map((c) => ({ name: c.name, state: c.bucket, url: c.link }))
  if (checks.some((c) => c.bucket === "pending")) return { state: "pending", checks: mapped }
  if (checks.some((c) => c.bucket === "fail" || c.bucket === "cancel")) return { state: "fail", checks: mapped }
  return { state: "pass", checks: mapped }
}

export async function failingLogExcerpt(checks: CiCheck[], lines = 80): Promise<string> {
  const parts: string[] = []
  for (const check of checks.filter((c) => c.state === "fail").slice(0, 2)) {
    const runId = /\/actions\/runs\/(\d+)/.exec(check.url)?.[1]
    if (!runId) continue
    const res = await ghExec(["run", "view", runId, "--repo", config.repo, "--log-failed"])
    parts.push(`### ${check.name}\n${tail(res.stdout, lines)}`)
  }
  return parts.join("\n\n")
}

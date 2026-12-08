import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"

const env = process.env

export const APP_DIR = resolve(import.meta.dir, "..")

export const config = {
  repo: env.FACTORY_REPO ?? "mercurjs/mercur",
  baseBranch: env.FACTORY_BASE ?? "main",
  triggerLabel: "factory",
  stateDir: env.FACTORY_STATE_DIR ?? "/srv/factory/state",
  logDir: env.FACTORY_LOG_DIR ?? "/srv/factory/logs",
  repoDir: env.FACTORY_REPO_DIR ?? "/srv/mercur",
  worktree: env.FACTORY_WORKTREE ?? "/srv/worktrees/work",
  heavyLock: env.FACTORY_HEAVY_LOCK ?? "/srv/worktrees/.heavy.lock",
  runLock: env.FACTORY_RUN_LOCK ?? "/srv/factory/run.lock",
  agentUser: env.FACTORY_AGENT_USER ?? "paseo",
  claudeEnvFile: env.FACTORY_CLAUDE_ENV ?? "/etc/paseo/claude.env",
  paseoUrl: env.FACTORY_PASEO_URL ?? "ws://127.0.0.1:6767/ws",
  paseoCredential: env.FACTORY_PASEO_CREDENTIAL ?? "/srv/paseo/local-credential",
  evidenceBranch: "factory-evidence",
  // "gh" uses whoever `gh auth login` holds (local dev); the server posts as the GitHub App.
  githubAuth: env.FACTORY_GH_AUTH === "gh" ? "gh" : "app",
  githubApp: {
    appId: env.FACTORY_GH_APP_ID ?? "6115010",
    keyPath: env.FACTORY_GH_APP_KEY ?? "/etc/factory/github-app.pem",
  },
  medusaSource: env.FACTORY_MEDUSA_SOURCE ?? "/srv/medusa",
  models: {
    classifier: env.FACTORY_MODEL_CLASSIFIER ?? "sonnet",
    code: env.FACTORY_MODEL_CODE ?? "opus",
  },
  maxRevisions: 2,
  budgetsMs: {
    classifier: 3 * 60_000,
    investigator: 30 * 60_000,
    builder: 45 * 60_000,
    reviewer: 40 * 60_000,
    verifier: 20 * 60_000,
  },
} as const

export const paths = {
  agentHost: join(APP_DIR, "src", "agent-host.ts"),
  runSpec: join(APP_DIR, "bin", "run-spec.ts"),
  typecheck: join(APP_DIR, "bin", "typecheck.ts"),
  runE2e: join(APP_DIR, "bin", "run-e2e.ts"),
  prompts: join(APP_DIR, "prompts"),
  fixtures: join(APP_DIR, "fixtures", "issues"),
  evals: join(APP_DIR, "evals"),
  e2eDir: join(APP_DIR, "e2e"),
  // UI flows are runner evidence; they live outside the worktree so they never ship in a PR.
  flowsDir: process.env.FACTORY_FLOWS_DIR ?? "/srv/worktrees/e2e-flows",
}

// Medusa's source at the version Mercur pins; ~/Desktop/medusa is what the repo's skills cite.
export const MEDUSA_DIRS = [config.medusaSource, "/home/paseo/Desktop/medusa"]

export function readClaudeToken(): string {
  const line = readFileSync(config.claudeEnvFile, "utf8")
    .split("\n")
    .find((l) => l.startsWith("CLAUDE_CODE_OAUTH_TOKEN="))
  const token = line?.slice("CLAUDE_CODE_OAUTH_TOKEN=".length).trim()
  if (!token) throw new Error(`no CLAUDE_CODE_OAUTH_TOKEN in ${config.claudeEnvFile}`)
  return token
}

export const HEAVY_PATTERN = "tsc|turbo|tsup|jest|bun install"

export const LABELS = {
  working: "factory:working",
  needsInfo: "factory:needs-info",
  awaitingApproval: "factory:awaiting-approval",
  approved: "factory:approved",
  denied: "factory:denied",
  stopped: "factory:stopped",
  draftPr: "factory:draft-pr",
  failed: "factory:failed",
} as const

export type FactoryLabel = (typeof LABELS)[keyof typeof LABELS]

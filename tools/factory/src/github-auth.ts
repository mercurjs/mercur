import { createSign } from "node:crypto"
import { readFileSync } from "node:fs"
import { config } from "./config.ts"
import { exec, execOk, type ExecOptions, type ExecResult } from "./exec.ts"

const API = "https://api.github.com"

type Token = { value: string; expiresAt: number }
type Bot = { login: string; name: string; email: string }

let token: Token | null = null
let installationId: number | null = null
let bot: Bot | null = null

function base64url(input: string | Buffer): string {
  return Buffer.from(input).toString("base64url")
}

function appJwt(): string {
  const { appId, keyPath } = config.githubApp
  const now = Math.floor(Date.now() / 1000)
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))
  // GitHub rejects iat in the future; back-date it to absorb clock drift.
  const payload = base64url(JSON.stringify({ iat: now - 60, exp: now + 9 * 60, iss: appId }))
  const signer = createSign("RSA-SHA256")
  signer.update(`${header}.${payload}`)
  return `${header}.${payload}.${base64url(signer.sign(readFileSync(keyPath, "utf8")))}`
}

async function api<T>(path: string, auth: string, method = "GET"): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: auth, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
  })
  if (!res.ok) throw new Error(`GitHub ${method} ${path} → ${res.status}: ${(await res.text()).slice(0, 500)}`)
  return (await res.json()) as T
}

export function usesApp(): boolean {
  return config.githubAuth === "app"
}

/** An installation token, refreshed well before GitHub's one-hour expiry; runs last up to 4h. */
export async function appToken(): Promise<string> {
  if (token && token.expiresAt - Date.now() > 10 * 60_000) return token.value
  const jwt = `Bearer ${appJwt()}`
  installationId ??= (await api<{ id: number }>(`/repos/${config.repo}/installation`, jwt)).id
  const created = await api<{ token: string; expires_at: string }>(`/app/installations/${installationId}/access_tokens`, jwt, "POST")
  token = { value: created.token, expiresAt: Date.parse(created.expires_at) }
  return token.value
}

export async function ghEnv(): Promise<Record<string, string>> {
  return usesApp() ? { GH_TOKEN: await appToken() } : {}
}

export async function ghExec(args: string[], opts: ExecOptions = {}): Promise<ExecResult> {
  return exec(["gh", ...args], { ...opts, env: { ...opts.env, ...(await ghEnv()) } })
}

export async function ghExecOk(args: string[], opts: ExecOptions = {}): Promise<string> {
  return execOk(["gh", ...args], { ...opts, env: { ...opts.env, ...(await ghEnv()) } })
}

/**
 * Authenticates https git as the App, ignoring the host's credential helpers. The token travels
 * in the environment, never argv: the agent user can read other processes' command lines.
 */
export async function gitAuth(): Promise<{ args: string[]; env: Record<string, string> }> {
  if (!usesApp()) return { args: [], env: {} }
  const helper = '!f() { echo username=x-access-token; echo "password=$FACTORY_GIT_TOKEN"; }; f'
  return { args: ["-c", "credential.helper=", "-c", `credential.helper=${helper}`], env: { FACTORY_GIT_TOKEN: await appToken() } }
}

/** Who the factory posts and commits as. */
export async function self(): Promise<Bot> {
  if (bot) return bot
  if (usesApp()) {
    const app = await api<{ slug: string; name: string }>("/app", `Bearer ${appJwt()}`)
    const login = `${app.slug}[bot]`
    const user = await api<{ id: number }>(`/users/${encodeURIComponent(login)}`, `token ${await appToken()}`)
    bot = { login, name: login, email: `${user.id}+${login}@users.noreply.github.com` }
  } else {
    const user = JSON.parse(await execOk(["gh", "api", "user"])) as { login: string; id: number; name: string | null }
    bot = { login: user.login, name: user.name ?? user.login, email: `${user.id}+${user.login}@users.noreply.github.com` }
  }
  return bot
}

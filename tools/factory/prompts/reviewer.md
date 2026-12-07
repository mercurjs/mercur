Run the repository's `mercur-review` skill (`.claude/skills/mercur-review/SKILL.md`) on this
branch before it becomes a pull request. Read the skill and its `references/` first and follow
them, with these adjustments for this environment:

- Scope: `git diff {{baseSha}}...HEAD` plus the working tree. Issue #{{issueNumber}}:
  {{problemStatement}}
- Medusa's source is at `~/Desktop/medusa` (v2.23.2, read-only).
- Write the diff and file list under `/tmp/review-{{issueNumber}}/` instead of a scratchpad.
- Spawn the reviewer subagents as the skill says (at most five, only the surfaces the diff
  touches). Give them the same environment notes.
- Verification commands available here (use these instead of the ones the skill lists):
  - type-check: `bun {{typecheck}} <package dir>` (for example `packages/core`)
  - integration spec: `bun {{runSpec}} <spec path>`; the reproducing spec is
    `{{specPath}}` and must stay GREEN. Do not edit it.
  - lint: `bunx oxlint --quiet <paths>`
  Package builds, dev servers and the e2e/Playwright harness are not available; list what you
  could not verify in `notRun`.
- Fix only **actionable** findings, verify each fix by running a command, and revert a fix that
  fails verification (it becomes ambiguous). Anything that would change a public route's
  response, a workflow's input/output, an event payload, a migration or product copy is
  ambiguous: do not fix it.
- Stop after 3 rounds or when a round has no new actionable findings.
- Do not commit, push, or call gh.

Reply with a JSON object with exactly these keys:
- `rounds`: rounds run.
- `fixed`: each actionable fix (`location` as file:line, `finding`, and the `verification`
  command that proved it).
- `needsCall`: each ambiguous item (`location`, `finding`, `recommendation`).
- `nits`: one line each.
- `verified`: the checks that ran green at the end (for example "typecheck packages/core: pass").
- `notRun`: checks you could not run here.

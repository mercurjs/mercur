import { describe, expect, test } from "bun:test"
import { redact } from "../src/github.ts"
import { isFlowPath, isSpecPath, protectedPaths } from "../src/router.ts"
import { parsePorcelainZ, safeRepoPath } from "../src/worktree.ts"

describe("parsePorcelainZ", () => {
  test("keeps leading-space entries intact and skips a rename's source field", () => {
    const out = " M packages/core/src/a.ts\0?? integration-tests/http/x/vendor/x.spec.ts\0R  new.ts\0old.ts\0"
    expect(parsePorcelainZ(out)).toEqual(["packages/core/src/a.ts", "integration-tests/http/x/vendor/x.spec.ts", "new.ts"])
  })

  test("names with arrows, spaces or non-ASCII stay literal", () => {
    expect(parsePorcelainZ("?? zz -> ../x\0?? docs/café note.mdx\0")).toEqual(["zz -> ../x", "docs/café note.mdx"])
  })
})

describe("path guards", () => {
  test("safeRepoPath rejects escapes", () => {
    expect(safeRepoPath("packages/core/src/a.ts")).toBe("packages/core/src/a.ts")
    expect(() => safeRepoPath("../home/factory/.config/gh/hosts.yml")).toThrow()
    expect(() => safeRepoPath("/etc/passwd")).toThrow()
    expect(() => safeRepoPath("a/../../b")).toThrow()
  })

  test("spec and flow paths must stay in their directories", () => {
    expect(isSpecPath("integration-tests/http/product/vendor/title.spec.ts")).toBe(true)
    expect(isSpecPath("integration-tests/http/../../../home/factory/x.spec.ts")).toBe(false)
    expect(isSpecPath("packages/core/x.spec.ts")).toBe(false)
    expect(isFlowPath("tools/factory/e2e/flows/issue-1.e2e.ts")).toBe(true)
    expect(isFlowPath("tools/factory/e2e/flows/../../../x.e2e.ts")).toBe(false)
  })

  test("protected paths cover CI, agent config, git and package-manager config", () => {
    const changed = [
      "packages/core/src/a.ts",
      ".github/workflows/x.yml",
      ".claude/settings.json",
      "packages/vendor/CLAUDE.md",
      ".husky/pre-commit",
      "bun.lock",
      ".npmrc",
      "integration-tests/http/x/vendor/x.spec.ts",
    ]
    expect(protectedPaths(changed, "integration-tests/http/x/vendor/x.spec.ts")).toEqual(changed.slice(1))
  })
})

test("redact removes credentials before anything is posted", () => {
  const text = "token sk-ant-oat01-abcdefghijkl and ghp_abcdefghijklmnopqrstuvwxyz and CLAUDE_CODE_OAUTH_TOKEN=xyz"
  const out = redact(text)
  expect(out).not.toMatch(/sk-ant-|ghp_|=xyz/)
  expect(out.match(/\[redacted\]/g)?.length).toBe(3)
})

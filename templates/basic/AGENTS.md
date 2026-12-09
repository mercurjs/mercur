# Mercur Marketplace Project

**This is a Mercur marketplace project — an open-source AI-native multi-vendor marketplace built on MedusaJS v2.**

## Load the Mercur skill first

For any Mercur-related work, read `.claude/skills/mercur/SKILL.md` before writing code. If it is missing, install it with `bunx skills add mercurjs/skills`. It is an index: a task table, the rules that differ from plain Medusa, the common pitfalls, and links to topic files under `reference/` that you open only when the task needs them. Claude Code loads it automatically; other agents should open the file.

## Then look things up in the docs

For reference detail the skill doesn't carry (a module's data models, a workflow's input, an endpoint's shape), look it up in the Mercur documentation instead of relying on training data.

This project ships MCP config (`.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`) that connects your agent to the Mercur docs server at `https://docs.mercurjs.com/mcp`. Use its search tool to find the relevant page, then read the page before implementing.

If the MCP server is not connected, read the same content over HTTP:

1. Index: https://docs.mercurjs.com/llms.txt
2. Any page as Markdown: append `.md` to its URL

The docs cover the domain model (sellers, products, offers, attributes, commissions, payouts, order groups), the CLI, the typed API client, the dashboard SDK, and module references. Don't guess at an API or data model the docs already describe.

### Project Structure

```
├── packages/api/         # Backend API — modules, workflows, links, subscribers
├── apps/admin/           # Admin dashboard — operator panel
├── apps/vendor/          # Vendor portal — seller dashboard
└── blocks.json           # Block configuration and registry aliases
```

## Documentation

- **MCP server (use first)**: https://docs.mercurjs.com/mcp
- **Online docs**: https://docs.mercurjs.com
- **llms.txt**: https://docs.mercurjs.com/llms.txt

## Configuration Files

- `blocks.json` — block configuration and registry path aliases
- `packages/api/medusa-config.ts` — MedusaJS configuration
- `apps/admin/vite.config.ts` — admin dashboard build config
- `apps/vendor/vite.config.ts` — vendor portal build config

## Getting Started

```bash
bun run dev
```

This starts:

- Backend API at `http://localhost:9000`
- Admin Panel at `http://localhost:7000`
- Vendor Panel at `http://localhost:7001`

A built project serves the panels from the backend instead: admin at `http://localhost:9000/dashboard`, vendor at `http://localhost:9000/seller`.

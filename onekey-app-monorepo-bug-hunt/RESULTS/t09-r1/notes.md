# t09-r1 · mcp-scanner · OneKey app-monorepo @ 38e1509

Round 1 · lens: injection/deserialization in MCP/tool surfaces
Boundary: malicious web content / deep links / QR / third-party server data; ordinary local user.

## Skill read
Read `/Users/vikas/dev/research/bugs/.opencode/skills/mcp-scanner/SKILL.md` in full (64 lines).
It scans MCP servers/tools/prompts/resources for poisoned descriptions and unsafe behavior
(YARA rules, optional LLM judge). Interface: CLI (`mcp-scanner ...`). No MCP surface in target =>
nothing to scan.

## Triage
**MODEL-ONLY** - the pinned checkout implements no MCP server, MCP client, tools, prompts or
resources in the wallet runtime.

Search of the pinned checkout (excluding node_modules/.git):

| hit | what it is | relevance |
|---|---|---|
| `.cursor/mcp.json` | explicitly empty: `"mcpServers": {}` with a comment to configure MCP in `~/.cursor/mcp.json` | dev editor config, no server |
| `apps/playground/.storybook/main.ts:239` | `@storybook/addon-mcp` | Storybook dev tooling for the playground app, not shipped wallet code |
| `apps/playground/package.json:18` | `"@storybook/addon-mcp": "^0.7.0"` | dev dependency only |
| `.skillshare/.../agent-device-rn.md` | docs on wiring agent-device MCP for UI verification | developer docs, not product code |
| `apps/mobile/bundle-registry/module-id-registry.json` | lists `node_modules/@sentry/core/.../integrations/mcp-server/*` paths | third-party Sentry SDK module inventory, not OneKey code |

Whole-word grep for `mcp|MCP` across ts/tsx/js/json found no other matches. No MCP
server is started by the wallet, no MCP tool input is parsed, and no MCP tool
descriptions are shipped, so the injection/deserialization lens has no surface here.

## Verdict
No signal. mcp-scanner cannot be pointed at anything in this target (and per task rules no
software was installed). Not a duplicate of another finding - simply no MCP surface.

# t06-r1 · ida-pro-mcp · lens: secrets/config in binary surfaces

- Target: OneKey app-monorepo @ 38e1509, checkout /Users/vikas/dev/project/pra/onekey-app-monorepo-verify/src (read-only)
- STOP file: absent (checked before starting)
- Skill read in full: /Users/vikas/dev/research/bugs/.opencode/skills/ida-pro-mcp/SKILL.md

## Triage: TOOL-MISSING

The skill bridges **IDA Pro** to an agent over MCP. Its stated requirements (SKILL.md lines 18-24):
- IDA Pro 8.3+ (9 recommended) with a valid license; **IDA Free is not supported**
- IDA's bundled Python 3
- An MCP client such as Claude Code, Codex or Cursor

Environment check (no software installed):
- `command -v ida idat idat64 ida64 idalib-mcp ida-pro-mcp` → nothing found
- No IDA application under /Applications

IDA Pro is commercial/proprietary and is not available on this host, so the
skill cannot be applied to the pinned checkout. Per task rules, no software was
installed.

## Result

No binary analysis was performed; no secrets/config findings were produced.
Next: install licensed IDA Pro 8.3+ plus ida-pro-mcp, or rerun with a
binary-analysis skill that has an available backend.

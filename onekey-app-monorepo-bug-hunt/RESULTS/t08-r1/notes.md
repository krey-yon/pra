# t08-r1 · agentic-radar · authz/trust-boundary lens

Target: OneKey app-monorepo @ 38e1509 (`onekey-app-monorepo-verify/src`, read-only).

## Skill read (full)
agentic-radar (SPLX) is a CLI static scanner for agent code built with LangGraph, CrewAI, n8n, OpenAI Agents SDK or AutoGen; it draws the workflow graph, lists tools/MCP servers, maps risks. Test mode (prompt injection) supports OpenAI Agents only and needs OPENAI_API_KEY. Python 3.9+, Apache-2.0.

## Triage: TOOL-MISSING
- `agentic-radar` is not installed on this host (`command -v agentic-radar` → not found; `pip show` empty). Task forbids installing software.
- Scope: even if installed, the scanner supports only the 5 agent frameworks above. First-party OneKey source declares none of them (no `langgraph|crewai|openai-agents|autogen|@langchain|n8n` in any non-node_modules `package.json` or source grep). Only vendored `node_modules` hits (Storybook MCP, zod, supabase) appear, which are not agent code of the target and out of scanner scope.
- No model artifact / hosted agent endpoint is the subject here, so MODEL-ONLY / HOSTED do not apply.

## Authz/trust-boundary lens
No agentic surface exists in the target for this lens to evaluate: no agent workflow definitions, no tool/MCP registrations in first-party code. Nothing to assess for tool-permission or trust-boundary weaknesses via this skill.

## Result
BLOCKED (tool missing, install prohibited). No candidate.

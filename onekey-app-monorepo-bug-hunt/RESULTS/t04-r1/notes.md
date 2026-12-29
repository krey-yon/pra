# t04-r1 · ghidramcp · lens authz/trust-boundary

Target: OneKey app-monorepo @ 38e1509 (`onekey-app-monorepo-verify/src`, read-only)
Boundary: malicious web content / deep links / QR / third-party server data; ordinary local user.

## Skill read

Read `/Users/vikas/dev/research/bugs/.opencode/skills/ghidramcp/SKILL.md` in full (60 lines).
It describes GhidraMCP (LaurieWired): an MCP server + Ghidra plugin exposing
decompile/rename/list-function tools, requiring Ghidra 12.1.4 with the plugin running
(or headless mode) plus a JDK, uv/Python 3.10+.

## Triage: TOOL-MISSING

The ghidramcp MCP server/tools are not available in this session. The only MCP
namespaces exposed here are `coolify` and `rea`; no Ghidra/GhidraMCP tools are present.
Per task rules I did not install anything.

Install line (from the skill, for a future run):
```
claude mcp add ghidra -- uvx --from git+https://github.com/LaurieWired/GhidraMCP ghidra-mcp --ghidra-server http://127.0.0.1:8080/
```
Headless alternative:
```
uvx --python 3.13 --from "ghidra-mcp[headless] @ git+https://github.com/LaurieWired/GhidraMCP" ghidra-mcp --headless --binary /path/to/target
```

## Result

No binary analysis was performed; no findings. STOP file checked before and after: absent.

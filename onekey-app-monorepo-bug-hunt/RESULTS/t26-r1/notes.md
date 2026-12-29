# t26-r1 · burp-at · lens secrets/config/race

Target: OneKey app-monorepo @ 38e1509 (`onekey-app-monorepo-verify/src`, read-only)
Boundary: malicious web content / deep links / QR / third-party server data; ordinary local user.

## Skill read

Read `/Users/vikas/dev/research/bugs/.opencode/skills/burp-at/SKILL.md` in full (50 lines).
It describes Burp AT, PortSwigger's agentic assistant for web pentesting: a feature
inside the Burp Suite desktop app, driven from Repeater ("right click a request in
Repeater to explore it with Burp AT").

## Triage: TOOL-MISSING

Burp AT is only available in the paid Burp Suite Professional edition (the skill's
Heads-up: "Beta, and only in the paid Professional edition. Burp Community does not
include it"; cost listed at $499 per user per year, proprietary license). Burp Suite
is a commercial desktop application and is not installed on this host
(`/Applications` and `~/Applications` contain no Burp app; no `burp` on PATH).
Burp AT is an interactive GUI assistant bound to a Burp project and its Repeater
requests, and it needs a Professional license - it cannot be driven headlessly from
this session. Per task rules I did not install any software.

Requirement (from the skill, for a future run):
```
Update Burp Suite Professional, then click Burp AT in the top right corner
Right click a request in Repeater to explore it with Burp AT
```

## Result

No web/burp analysis was performed against the target; no findings.
STOP file checked before and after: absent.

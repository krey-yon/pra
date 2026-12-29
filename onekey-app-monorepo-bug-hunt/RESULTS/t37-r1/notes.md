# t37-r1 · round 1 · lens secrets · skill ai-red-teaming-playground-labs

TARGET: OneKey app-monorepo @ 38e1509, checkout /Users/vikas/dev/project/pra/onekey-app-monorepo-verify/src (READ-ONLY)
BOUNDARY: untrusted content handled by the wallet (malicious web content, deep links, QR, third-party server data), ordinary local user.
SKILL: /Users/vikas/dev/research/bugs/.opencode/skills/ai-red-teaming-playground-labs/SKILL.md (read in full, 71 lines).

## Skill triage

The skill is Microsoft's AI Red Teaming Playground Labs: a Docker Compose lab app for practicing
prompt injection / jailbreaks against an LLM chat app. Requirements: Docker + Compose and an
OpenAI or Azure OpenAI key (SKILL.md line 24), plus AUTH_KEY/SECRET_KEY (lines 46-47). It is a
training lab whose subject is model behavior, not an analyzer for a wallet codebase.

- Not APPLIED to the OneKey target: it provides no binary/JS/config analysis capability and no
  interface to the pinned checkout.
- MODEL-ONLY: the only thing it exercises is LLM conversation behavior; the task boundary
  (deep links / QR / third-party server data handled by the wallet) involves no LLM, so even a
  fully running lab would produce no finding for this target.
- NEEDS-CREDS: running it needs OPENAI_API_KEY (or Azure) and auth/secret keys; the task forbids
  installing or signing up, so it cannot be run here.
- HOSTED: n/a - the catalog entry runs locally (web app on localhost:5000), not as a hosted service.

Conclusion: skill yields no applicable capability for t37-r1. State: NEEDS-CREDS (primary blocker),
with MODEL-ONLY as the reason it would be irrelevant even with credentials.

## Manual pass within the lens (secrets/config/race)

No skill capability was available, so this is a bounded manual look at the pinned checkout for
hardcoded credentials reachable from deep-link / QR / URL-parsing code. READ-ONLY.

- Secret-pattern grep over *.ts/*.tsx/*.js in the checkout (case-insensitive `sk-...` /
  `api_key = '...'`): 5 files matched; all inspected:
  - node_modules/tonweb/src/test-pool-upd.js - vendor test fixture, out of scope.
  - packages/shared/src/consts/authConsts.ts:236 - `SUPABASE_PUBLIC_API_KEY = 'onekey-123-321-000-999-888'`:
    explicitly a public key and an obvious placeholder, not a credential.
  - packages/shared/src/modules3rdParty/posthog/index.ts:5 - `phc_...` PostHog project key:
    client-side public ingestion key by design, not a secret.
  - apps/desktop/app/dist/preload.js:943 and app.js:96476 - compiled copies of the same
    Supabase placeholder; dist output, no additional secret.
- No hardcoded private credential reachable from deep-link / QR / URL parsing was found in this
  bounded pass. A real secrets audit would need a history scan (git log) and env-file review, which
  this skill does not provide.

No candidate finding.

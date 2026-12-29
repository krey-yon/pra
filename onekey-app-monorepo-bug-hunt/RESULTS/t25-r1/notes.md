# t25-r1 · gepetto · lens: injection/deserialization

- Target: OneKey app-monorepo @ 38e1509, checkout `/Users/vikas/dev/project/pra/onekey-app-monorepo-verify/src` (read-only)
- Boundary: malicious web content / deep links / QR / third-party server data handled by the wallet; ordinary local user
- STOP file: absent (checked before starting and before finishing)
- Skill read in full: `/Users/vikas/dev/research/bugs/.opencode/skills/gepetto/SKILL.md` (57 lines)

## Triage: TOOL-MISSING

Gepetto is an **IDA Pro plugin** that sends decompiled functions to an LLM to explain them and
suggest better variable names. Its stated requirements (SKILL.md lines 18-24):
- IDA Pro 7.6+ with the **Hex-Rays decompiler** (IDA Pro is commercial/paid; the skill's own
  heads-up says "Needs IDA Pro with the Hex-Rays decompiler, which is paid")
- An LLM key, or local Ollama
- Install only through the Hex-Rays CLI (`pip install ida-hcli`, then `hcli plugin install gepetto`)

Environment check on this host (no software installed, per task rules):
- `which ida` → not found
- No IDA / Hex-Rays application in `/Applications` (only unrelated apps such as Hex.app, Xcode, VS Code)
- `~/.idapro` → does not exist (so no plugin dir and no `config.ini`)

Additionally, the pinned target is a TypeScript/JavaScript monorepo (source checkout), not a
Mach-O/ELF/PE binary, so there is no decompiled-function subject for Gepetto even if IDA were
licensed and installed. The `rea` MCP namespace in this session provides binary-analysis tools but
none of them is IDA/Hex-Rays, and the skill specifically depends on IDA's decompiler output.

Per task rules, nothing was installed. No LLM API key was used or needed.

## Bounded manual lens pass (static only, no candidate)

Since the skill cannot run, a quick manual injection/deserialization sweep of first-party code
was done as a sanity check (not a Gepetto result):

- `eval(` / `new Function(` / `vm.runIn*` / `unserialize(` in `packages/` → only test files and the
  vendored Stripe v3 bundle; no first-party runtime sink found.
- `dangerouslySetInnerHTML` → no matches.
- `addEventListener('message'|"message")` / `onmessage` → several wallet `postMessage` bridges
  (e.g. `CaptchaFrame.tsx`, `InpageProviderIframe.tsx`, `bitrefillUtils.ts`, WebView
  `translateInject.js`, WalletConnectPay `DataCollectionView`). These are plausible surfaces for
  the injection lens but were not verified to any concrete sink in this round; noting them as
  leads only. The codebase also ships SES hardening (`packages/shared/src/security/sesHarden`),
  which constrains `eval`/`new Function` at runtime.

No candidate was reproduced or confirmed by hand, so none is reported.

## Result

TOOL-MISSING (IDA Pro + Hex-Rays unavailable, install prohibited; no binary subject in target).
No fingerprintable sink from this skill. Next: run with licensed IDA Pro 8.x + hcli/gepetto, or
route the injection/deserialization lens to `semgrep`/`vulnhuntr`/manual review which have
available backends on this host.

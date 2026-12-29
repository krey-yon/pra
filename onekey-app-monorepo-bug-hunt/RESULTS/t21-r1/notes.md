# t21-r1 · promptmap2 · lens: secrets/config/race

Target: OneKey app-monorepo @ 38e150996c (`.../onekey-app-monorepo-verify/src`, read-only)
Skill: promptmap2 (LLM prompt-injection/red-team CLI, Utku Sen)
Digest of SKILL.md: 73 lines, read in full.

## Triage

**MODEL-ONLY (primary) + TOOL-MISSING (secondary)**

- promptmap2 attacks an LLM application's *system prompt* (prompt injection, prompt stealing, jailbreak rules).
- The OneKey monorepo contains **no LLM/AI integration**: no `openai`/`anthropic`/`@ai-sdk`/`langchain`/
  `chat/completions` usage in `packages/` or `apps/` source. The only registry hits are Sentry's bundled
  tracing helpers (`node_modules/@sentry/core/.../tracing/{openai,anthropic-ai,langchain}/...`) in
  `apps/mobile/bundle-registry/module-id-registry.json` - they are instrumentation stubs, not a model surface.
- There is no system prompt, chat endpoint or model config in the wallet to red-team, so the tool's
  rules cannot be applied even if it were installed.
- Running it is also out of scope here: static analysis only, no software installation (Python +
  `requirements.txt`) and no API key/Ollama in this environment.

## Lens pass (secrets / config / race) at the untrusted-content boundary

Static review, no confirmed vulnerability:

- **Web-embed privileged channel** - `ProviderApiPrivate.getSensitiveEncodeKey`
  (`packages/kit-bg/src/providers/ProviderApiPrivate.ts:620`) returns the app-wide sensitive-text
  encode key, but only after `assertWebEmbedChannel` (origin allowlist + host-set
  `$onekeyWebEmbedChannel` mark, `backgroundApiPermissions.ts:153-226`, `webEmbedChannelUtils.ts`).
  The mark is stamped by the WebView host (`components/WebView/index.tsx:136`) only for the singleton
  web-embed WebView (`WebViewWebEmbed/index.tsx:470`), never for dApp-browser WebViews; page-sent
  marks are stripped. No static path found for attacker web content to run in that WebView:
  production loads the local bundle, inpage bridge injection is main-frame only, and the web-embed
  pages are React without `dangerouslySetInnerHTML`/`innerHTML` sinks. Residual risk (not a finding):
  third-party scripts loaded into the web-embed page (RevenueCat SDK, Stripe) would inherit the
  channel; that is a supply-chain assumption, not statically provable compromise.
- **Config from untrusted sources** - dApp/deeplink/QR parsing routes through typed handlers
  (`ServiceScanQRCode/.../handlers/*`); WalletConnect namespace data is validated against the local
  chain map (`ServiceWalletConnect.ts`); `openModal` (`ServiceDApp.ts:204-334`) only accepts typed
  screens and requires origin+scope; risk-whitelist changes require the user confirmation modal
  (`ProviderApiPrivate.ts:590-607`).
- **Secrets** - no hardcoded credentials in source (grep for service_role / private-key blocks /
  `sk-…` / `ghp_` / `xox[bap]-` outside node_modules and web-build only matched a bundled PGP *key
  generation* string in `apps/desktop/app/dist/app.js`). WalletConnect pairing URIs (symKey) are
  stripped from logs (`ServiceWalletConnect.ts:79-83`, `WalletConnectDappSide.ts:632`); the
  sensitive clipboard text and derive-context params are kept out of logged route params
  (`ServiceDApp.ts:167-183`).
- **Race** - DApp approval modals are serialized by `ServiceDApp.semaphore` and single-origin window
  focusing; web-embed mounts are sequence/request-id gated (`ProviderApiPrivate.ts:680-763`);
  password prompts are mutexed and the cached password is cleared on lock
  (`ServicePassword/index.ts:1658-1699`). No missing-lock window could be confirmed statically.

## Verdict

NO-SIGNAL for the lens; promptmap2 is not applicable to this non-LLM target.

# t22-r1 · purple-llama · lens authz/trust-boundary

Target: OneKey app-monorepo @ 38e1509 (`.../onekey-app-monorepo-verify/src`, read-only)
Boundary: malicious web content / deep links / QR / third-party server data vs ordinary local user.

## 1. Skill triage

- Skill read in full: `/Users/vikas/dev/research/bugs/.opencode/skills/purple-llama/SKILL.md` (Meta Purple Llama: CyberSecEval, Prompt Guard, CodeShield, LlamaFirewall).
- Triage: **TOOL-MISSING** (also NEEDS-CREDS for part of it).
  - `llamafirewall` / `codeshield` are not installed (`which llamafirewall` empty, `pip show` empty).
  - Several LlamaFirewall scanners need HF-gated Meta guard models (HF account required).
  - It is an LLM-app red-teaming kit; the target is a wallet, not an LLM app, so there is no LLM boundary in this task's scope to point it at. Nothing installed (static-analysis-only rule).
- The authz/trust-boundary lens was therefore applied manually with static reading of the checkout.

## 2. Static review (files read)

- `packages/shared/src/utils/webViewUrlSafety.ts` (WebView overlay URL policy: https-only, no userinfo, port 443 only, private/loopback IP block, download-extension block, punycode/IDN block).
- `packages/shared/src/utils/uriUtils.ts` (parseUrl normalization incl. Hermes custom-scheme quirk; isValidDeepLink; parseDappRedirect; containsPunycode; localhost/private-IP helpers).
- `packages/shared/src/consts/deeplinkConsts.tsx`, `urlProtocolConsts.tsx` (valid deep-link schemes, unsafe-char rejection).
- `packages/kit/src/routes/config/deeplink/index.ts` (full deep-link router: universal links, App Clip handoff, WalletConnect, `$private` deeplinks, 4096-char cap + unsafe-char rejection, host allowlists, referral landing).
- `packages/kit/src/routes/config/deeplink/referralLandingLink.ts` (host allowlist + code regex).
- QR parsing: `packages/kit-bg/src/services/ServiceScanQRCode/utils/parseQRCode/index.ts` + handlers `deeplink.ts`, `url.ts`, `walletconnect.ts`, `walletConnectPay.ts`, `primeTransfer.ts`, `migrate.ts`, `urlAccount.ts`, `featuredChangelogPreview.ts`.
- QR dispatch: `packages/kit/src/views/ScanQrCode/hooks/useParseQRCode.tsx`.
- `packages/kit-bg/src/apis/backgroundApiPermissions.ts` (provider-origin gating, `$private` method allowlists, web-embed channel mark, WC context stripping).
- `packages/kit-bg/src/apis/BackgroundApiBase.ts` (bridge receive path, origin required, internal-call check).
- `packages/kit-bg/src/providers/ProviderApiPrivate.ts` (web-embed channel assertions, risk-whitelist modal, clipboard modal, keyless methods).
- `packages/shared/src/utils/webEmbedChannelUtils.ts` + `packages/kit/src/components/WebView/index.tsx` (host-side channel mark, page-sent marks cleared).
- `packages/shared/src/keylessWallet/keylessWebUtils.ts` + allowlist JSON (`app.onekey.so`, `app.onekeytest.com`, `1key.so`).
- `packages/shared/src/walletConnect/payConstant.ts` (strict pay host check, CAIP-2 chain whitelist).
- `packages/kit-bg/src/providers/ProviderApiWalletConnect/ProviderApiWalletConnect.ts` (verified origin preferred over peer metadata).
- `packages/kit/src/views/Prime/pages/PagePrimeTransfer/*` + `ServicePrimeTransfer/ServicePrimeTransfer.ts` (QR-supplied custom server, E2EE endpoint probing).
- `packages/kit/src/views/AppUpdate/pages/FeaturedChangelogPreview.tsx` + `ServiceAppUpdate.previewFeaturedChangelog` (deeplink-supplied version goes to fixed API host as encoded query param).

## 3. Observations / false-positive checks

- Deep-link entry is uniformly length-capped (4096 / 2048) and rejects control chars, whitespace and quotes before parsing; universal-link hosts are exact set matches; `onekey-wallet://` paths are a closed switch.
- Opaque web-embed origins (`null`, `file://`) are only privileged together with a host-applied channel mark, and page-sent marks are stripped by the WebView host; origin itself is overwritten by the bridge.
- `$private` provider methods from arbitrary origins are limited to an explicit allowlist whose entries return non-sensitive data or require an in-app user modal (risk whitelist, clipboard).
- WalletConnect page requests cannot forge session context (`stripWalletConnectContextFromPageRequest`); WC origin prefers `verifyContext.verified.origin` over peer metadata.
- Prime-transfer QR carries a `server` param that auto-connects (after an explicit dialog naming the server) and is persisted as the custom transfer server. E2EE + server-key verification protect content; impact is limited to relay metadata/IP for future transfers and the dialog discloses the server. Judged a consent/UX weakness, not a verified vulnerability.
- `onekey-wallet://preview-featured-changelog` is deliberately reachable in production by obscurity (ops tool); it only reads the changelog preview endpoint; version is passed as an encoded query param to a fixed host.

## 4. Verdict

No verified candidate. All trust-boundary checks examined fail closed; residual observations are design/consent level with mitigating controls.

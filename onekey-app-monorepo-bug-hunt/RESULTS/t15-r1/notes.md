# t15-r1 · owasp-top-10-llms · lens injection/deserialization · round 1

Target: OneKey app-monorepo @ 38e1509 (pinned checkout, read-only).
Boundary: malicious web content / deep links / QR / third-party server data; ordinary local user.

## Skill triage
- Guide (checklist, hosted, nothing to install) -> APPLIED as a lens, per "guide -> lens".
- LLM-specific items are MODEL-ONLY where no LLM component exists. The only LLM-adjacent
  surface in the repo is the dApp AI-translate feature (`servicePrime.apiTranslate`,
  `useWebViewTranslate.ts`, `translateInject.js`); the rest of the checklist was used as an
  injection / untrusted-output / excessive-agency checklist over wallet boundaries.

## Reviewed (static only)
- Deep links: `routes/config/deeplink/index.ts`, `shared/consts/deeplinkConsts.tsx`,
  `apps/desktop/app/libs/deepLink.ts`, `shared/utils/openUrlUtils.ts`.
- QR: `ServiceScanQRCode` dispatcher + handlers (deeplink, url, ethereum, primeTransfer,
  migrate, featuredChangelogPreview), `useParseQRCode.tsx`, `qr-wallet-sdk/airGapUrUtils.ts`,
  `shared/utils/boundedUr.ts`.
- Web content bridges: `NativeWebView.tsx`, `DesktopWebView.tsx` (ipc-message origin vs
  webview URL), `InpageProviderIframe.tsx` (source+origin), Bitrefill bridge/handler,
  web-embed channel (`WebViewWebEmbed/index.tsx`, `webEmbedChannelUtils.ts`),
  keyless-web bridge (`keylessWebBridge.ts`, `useKeylessWebFlow.ts`,
  `keylessWebUtils.ts`, `content-script-init.ts`).
- Electron: `app.ts` webPreferences, `webviewAttachGuard.ts`, `openExternalUrl.ts`.
- Deserialization / injection sinks: global grep for eval/new Function/vm/innerHTML/
  dangerouslySetInnerHTML/child_process; Markdown renderer (`components/content/Markdown`,
  href protocol allowlist, image scheme allowlist); `uriUtils.parseUrl`; JSON.parse sites
  in transfer/cloud-sync/QR paths.

## Observations (no confirmed exploitable finding)
1. LOW lead: `packages/kit/src/hooks/useWebDapp/useKeylessWebFlow.ts:103` installs
   `globalThis.addEventListener('message', ...)` in web-dapp mode with no `event.origin` /
   `event.source` check. A window with a handle to the OneKey web app can post a forged
   `ONEKEY_KEYLESS_WEB_CONNECT_ALERT` payload whose `provider`/`nonce` reach
   `connectToWalletForKeylessSilently` (pending-login cache write + connect request).
   Concrete code fact; impact (login CSRF vs. mere popup) unproven without runtime proof.
2. LOW: `WebView/translateInject.js:108` accepts `$$ONEKEY_TRANSLATE_COMMAND` /
   `_RESPONSE` messages without origin check. Runs in the untrusted page's own context,
   so no privilege boundary is crossed (nodeValue-only writes, no innerHTML).
3. LLM10 (unbounded consumption) note: while a translate session is active, page DOM
   churn drives unlimited billed translation requests; no per-session request cap was
   found in `useWebViewTranslate.ts` or `translateInject.js`. Server-side quota unknown.
4. All other inspected boundaries enforce origin/scheme/size checks; no eval/Function/vm
   on untrusted data, no shell injection from deep links, no prototype-pollution merge
   reachable from remote JSON was found.

## Next
- Runtime-verify lead 1 (attacker page opens app.onekey.so, postMessage forged alert):
  confirm whether a silent connect happens without user gesture, and whether the forged
  nonce can be consumed later by a legitimate flow.
- If quota abuse matters, check server-side rate limits for apiTranslate.

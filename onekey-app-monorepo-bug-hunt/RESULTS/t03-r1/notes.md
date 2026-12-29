# t03-r1 · codeql-copilot-autofix · lens secrets/config/race/business-logic

Target: OneKey app-monorepo @ 38e1509 (`onekey-app-monorepo-verify/src`, read-only).
Boundary: malicious web content / deep links / QR / third-party server data; ordinary local user.

## Skill read

Read `/Users/vikas/dev/research/bugs/.opencode/skills/codeql-copilot-autofix/SKILL.md` in full (55 lines).
It describes CodeQL + Copilot Autofix (GitHub): semantic code analysis, optional AI fix
suggestions, free on public repos; CLI needs the CodeQL bundle.

## Triage: HOSTED (methodology as lens) / TOOL-MISSING

CodeQL CLI is not installed in this session (`codeql not found`), and the task forbids
installing software or signing up for services. The skill's methodology (semantic taint
source→sink analysis over security queries) was applied manually as the lens instead.

## Static review performed (read-only)

Secrets
- Protocol/API-key scans over packages/apps sources: only i18n keys and a third-party
  Stripe bundle matched; no committed credentials.
- Root `.env` ships only empty placeholders (tokens injected by CI/1Password); `.env.version`
  and `.env.expo` carry no secrets.

Insecure configuration
- Electron windows: `contextIsolation: true`, `nodeIntegration: false`, `sandbox`/webview
  attach guard (`webviewAttachGuard.ts`), `will-navigate` + `setWindowOpenHandler` denials,
  https-only external URL opener. Desktop CSP: `script-src 'self'`, `object-src 'none'`.
- Extension MV3 CSP: `script-src 'self' 'wasm-unsafe-eval'` (dev-only relaxations);
  web-accessible resources limited to icons/injected.js.
- Android manifest: `usesCleartextTraffic="false"`, exported components limited to the
  launcher activity (+ widget configure), file providers not exported; iOS ATS has no
  arbitrary-loads exception.

Boundary inputs (deep links / QR / web content / server data)
- `routes/config/deeplink/index.ts`: URL length ≤4096, `hasUnsafeUrlChars`, host allowlists
  for universal links, WalletConnect URI length/charset re-check, memoized processing,
  per-feature sequence guards (swap activity), voucher-dialog task dedupe.
- `ServiceScanQRCode/parseQRCode/*`: handlers validate scheme/host; UR animation path uses
  bounded CBOR walk (`boundedUr.ts`), 1 MiB message / 32768 part caps, rejects indefinite
  lengths and oversized declared lengths.
- `webViewUrlSafety.ts` + `WebViewPage.tsx`: https-only overlay, no userinfo, no
  loopback/private/link-local hosts, port 443-only, download-extension block, punycode
  check, per-navigation and popup re-validation, media permissions denied.
- `InpageProviderIframe.tsx`: origin-pinned postMessage both directions.
- WalletConnect origin handling: verified-origin extraction distinguishes claimed metadata
  origin from SDK verify context; clipboard text kept out of route params/logs.
- Extension bridge origin comes from `port.sender.origin` (background side).

Race conditions / business logic
- `ServiceDApp.openModal`: semaphore-serialized approval windows; same-origin-only window
  focus; pending-approval bookkeeping cleared in `finally` with error propagation.
- `ServicePassword.verifyPassword`: attempt/cooldown state updated under
  `passwordErrorProtectionMutex`.
- `ServiceWebviewPerp` deposit-token cache: clear-epoch + write-generation guards against
  stale write-back; trade-target drafts TTL'd and request-scoped.

## Observations that did not meet the bar

- `webViewUrlSafety.isLocalAddress` checks IPv4-mapped IPv6 only via the `::ffff:` string
  prefix; NAT64 (`64:ff9b::/96`) forms are not classified as local. The overlay is
  https-only with certificate validation, so reaching a local plaintext service is not
  demonstrable and no practical SSRF was proven. Not reported as a candidate.
- `parseUrl` (uriUtils) rewrites a `&`-joined custom-scheme URI into a query string; all
  consumers re-check length/charset for WalletConnect URIs. No impact shown.
- `ServiceDApp` logs `modalParams` to console; contains dapp-supplied request data, not
  wallet secrets. No exploitable leak established.

## Result

No candidate met the evidence bar (real, reachable defect at the boundary with proof).
STOP file checked at start and before writing: absent.

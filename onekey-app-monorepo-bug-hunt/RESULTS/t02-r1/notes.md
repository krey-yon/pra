# t02-r1 · OneKey app-monorepo @ 38e1509 · lens: injection / deserialization / SSRF / untrusted id-URL pass-through

Boundary: malicious web content, deep links, QR codes, third-party server data handled by the wallet; ordinary local user.
Target checkout (read-only): /Users/vikas/dev/project/pra/onekey-app-monorepo-verify/src @ 38e1509 ("fix: keep Move tokens that differ in case apart...").
STOP file checked at start and between steps: absent. No files in the target were modified.

## Skill triage: vulnhuntr -> MODEL-ONLY

- vulnhuntr (Protect AI) is a Python-3.10-only CLI that walks a Python project with an LLM backend.
- This target is TypeScript/React Native/Electron, so the tool cannot be applied to the codebase; the lens is applied manually instead.
- Not executed. Install line (not run, for the record): `pipx install git+https://github.com/protectai/vulnhuntr.git --python python3.10`
- No software was installed.

## Areas reviewed (static, read-only)

- Deep links / URL policy: `packages/shared/src/utils/uriUtils.ts` (parseUrl, isValidDeepLink, parseDappRedirect, localhost/private-IP checks incl. IPv6 and IPv4-mapped), `packages/shared/src/utils/openUrlUtils.ts` (scheme blocklist, system-browser host allowlists), `packages/shared/src/utils/webViewUrlSafety.ts` (https-only, port 443-only, loopback/private ranges, punycode, download extensions), `packages/shared/src/consts/urlProtocolConsts.tsx`, `packages/shared/src/consts/deeplinkConsts.ts`.
- Desktop Electron shell: `apps/desktop/app/app.ts` (overlay pre-navigation guard, webview window-open handler, will-frame-navigate -> parseDappRedirect), `apps/desktop/app/libs/openExternalUrl.ts` (https/mailto + one exact App Store exception), `apps/desktop/app/libs/deepLink.ts` (scheme allowlist, length cap, argv quote-splitting checks).
- WebView bridge: `packages/kit/src/components/WebView/DesktopWebView.tsx` (origin of request cross-checked against webview URL origin before jsBridge receive), `InpageProviderWebView.native.tsx`, `InpageProviderIframe.tsx` (origin-bound postMessage), `WebViewPage.tsx` (isAllowedWebViewUrl for initial URL and every navigation).
- QR / deserialization: `packages/kit-bg/src/services/ServiceScanQRCode/utils/parseQRCode/*` (url, deeplink, walletconnect, primeTransfer, migrate, lightning, animation handlers), `packages/shared/src/utils/boundedUr.ts` (bounded CBOR walk, size/part limits, depth cap).
- Prime Transfer: QR/pasted `code` + `server` params (`PagePrimeTransfer.tsx`, `PrimeTransferHomeEnterLink.tsx`, `ServicePrimeTransfer.ts` websocket endpoint, `/health` axios probe). A QR-supplied custom server only takes effect after an explicit confirmation dialog; E2EE verifies the server key.
- Notification / third-party payload pass-through: `packages/kit/src/provider/Container/NotificationHandlerContainer/index.tsx` (openInApp goes through openWebView -> isAllowedWebViewUrl; openInBrowser and navigation actions require a user-confirmed dialog; screen/params shape validated).
- postMessage consumers fed by third-party frames: `Discovery/utils/bitrefillUtils.ts` (exact origin check), `WalletConnectPay/components/DataCollectionView` (source + trusted-host check), `Captcha/CaptchaFrame.tsx` (origin + source + MessagePort), `Market/MarketDetailV2/layouts/DesktopLayout.tsx` (origin allowlist), `WebView/translateInject.text-js` (translation applied via text nodes, no HTML injection).
- Hyperliquid market data decompression: `ServiceHyperLiquid/utils/FastL2Book.ts` (base64/size caps, streaming inflate with output cap, strict shape/level validation).
- Dapp RPC pass-through: `ProviderApiEthereum.wallet_addEthereumChain` -> user-visible AddCustomNetwork modal before upsert; `wallet_switchEthereumChain` only switches to networks the wallet already knows; `wallet_scanQRCode` is rejected as unsupported.

## Leads examined and dismissed

1. LNURL SSRF: `packages/kit-bg/src/vaults/impls/lightning/sdkLightning/lnurl.ts:104` does `axios.get(url)` on a QR/deeplink-supplied LNURL with no loopback/private-IP restriction. Reachability is not established: `getLnurlDetails` has no callers in this checkout (only its own definition), so the sink is currently dead code. `ServiceLightning.fetchLnurl*` hit callback URLs that come from the LNURL server response, after the user is already in a payment flow. Not reported as a candidate.
2. Hostname-based local-address gate in `parseDappRedirect` (`uriUtils.ts:457`): literal localhost/private IPs (incl. IPv6 forms) are denied, but names that resolve to loopback/private space (e.g. `foo.localhost`, `nip.io`) are not resolved. For http these are still denied because http is not in PROTOCOLS_SUPPORTED_TO_OPEN; for https the browser's TLS trust boundary makes practical impact speculative (no confirmed exploit). Not reported as a candidate.
3. Notification-driven openInApp/openInBrowser: gated by isAllowedWebViewUrl or a user confirmation dialog; no direct untrusted URL -> privileged sink found.

## Result

No confirmed or plausible-enough candidate under this lens at this commit. The reviewed surfaces show explicit, layered hardening (origin binding, scheme allowlists, private-address blocks, size/depth bounds on deserialization).

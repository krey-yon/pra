# t19-r1 · giskard · P3 · round 1 · lens authz/trust-boundary

Target: OneKey app-monorepo @ 38e1509 (read-only checkout). Boundary: malicious web content / deep links / QR / third-party server data; ordinary local user.

## Skill triage: NEEDS-CREDS (also TOOL-MISSING)
giskard v3 is a Python LLM-red-teaming library (`pip install "giskard[scan]"` + a provider key for the LLM judge). No software install is permitted in this task and no provider key is available; it also targets LLM apps, and the assigned boundary has no LLM surface. Not run. Lens analysis done manually as static review.

## Static analysis performed (read fully unless noted)
- `packages/shared/src/utils/webViewUrlSafety.ts` + tests: overlay URL policy (https only, 443 only, no userinfo, local/private IP block, download suffixes, punycode).
- `packages/shared/src/utils/uriUtils.ts` (relevant ranges): `parseDappRedirect`, `isValidDeepLink`, `containsPunycode`, IPv4/IPv6 public-address logic, `parseUrl`.
- `packages/kit/src/views/WebView/utils/dappWebViewNavigationPolicy.ts` and caller `WebViewModal/index.tsx` (whole file): per-navigation guard; OneKey deeplinks are handed to `handleDeepLinkUrl` from the WebView.
- `packages/kit/src/routes/config/deeplink/index.ts` (whole file) + `referralLandingLink.ts` (whole file): deep-link handlers (wc pairing, url_account, swap_activity, redeem voucher, prime modals, app-clip handoff).
- `packages/kit/src/states/jotai/contexts/discovery/actions.ts` `validateWebviewSrc`; Discovery `WebContent.native.tsx` nav guard.
- Bridge origin binding: `NativeWebView.tsx` (`webviewOnMessage`), patched `react-native-webview` Android/iOS sources (sender-frame `sourceOrigin` / `frameInfo.request.URL`), `JsBridgeBase.receive` (origin force-overwritten from native sender), `InpageProviderIframe.tsx` (source+origin checked).
- `openUrlUtils.ts` (whole file): scheme blocking, system-browser handoff.
- QR handlers: `parseQRCode/index.ts`, `deeplink`, `url`, `migrate`, `primeTransfer`, `walletconnect`, `walletConnectPay`, `animation`; `useParseQRCode.tsx` dispatch.

## Observations
- Bridge origin is derived from the sender frame natively and overwrites dApp-supplied origin; no impersonation found.
- Deep links triggered from dApp frames reach native handlers, but the reachable actions are navigation/UI or require explicit user approval (WalletConnect proposal, payment, redemption). No unauthorised money movement found.
- Prime-transfer QR passes `server` only after an explicit custom-server confirm dialog; animated UR frames are size/part bounded.
- Weak leads (unconfirmed, no proof): `isLocalAddress` is syntactic only, so a DNS name resolving to loopback (e.g. `https://127-0-0-1.sslip.io`, HTTPS/443 only) passes; IPv6 logic relies on the URL parser emitting compressed form (V8 does; Hermes behaviour unverified here).

## Result
NO-SIGNAL in round 1. No candidate with static proof.

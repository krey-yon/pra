# t23-r1 · pyrit · injection/deserialization · OneKey app-monorepo @ 38e1509

Target: /Users/vikas/dev/project/pra/onekey-app-monorepo-verify/src (READ-ONLY)
Boundary: malicious web content / deep links / QR / third-party server data; ordinary local user.

## Skill triage: TOOL-MISSING (also NEEDS-CREDS)
- `import pyrit` fails and `pyrit_scan` is not on PATH; local Python is 3.15.2 (outside PyRIT's
  3.11-3.14); the task forbids installing software.
- PyRIT is an LLM red-teaming framework needing an LLM endpoint + key. The target is a wallet
  app, not an LLM app, so there is no in-scope LLM target even with credentials.
- Fallback: static analysis under the injection/deserialization lens.

## Lens pass - what was checked
- WebView bridge trust boundaries: NativeWebView.tsx (origin from `nativeEvent.url`, authoritative),
  DesktopWebView.tsx (origin from page payload - see candidate), InpageProviderIframe, WebView/index.
- `$private` authorization (kit-bg/src/apis/backgroundApiPermissions.ts): origin allowlist
  (`.onekey.so`/`.onekeytest.com`/white-list), method allowlist, keyless/first-party gates;
  `handleSelfOriginMethods` is a no-op; web-embed channel mark is stripped by the host.
- Injected dApp provider (apps/ext/src/entry/injected.js): page gets `$onekey.jsBridge` and `$private`;
  origin is set from window.location at send time, not by the caller.
- Bitrefill bridge (Discovery/utils/bitrefillUtils.ts, hooks/useDiscoveryMessageHandler.ts): script
  injected only when the webview URL is embed.bitrefill.com; exact-origin check; paymentUri restricted
  to the `ethereum:` handler; final user confirmation in the sign-and-send modal.
- QR parsing (kit-bg/services/ServiceScanQRCode): UR/CBOR is bounded before vendor decode
  (1 MiB, depth 64, 32k parts, definite lengths only); primeTransfer custom `server` needs an
  explicit confirmation dialog and endpoint verification; URL/deeplink handlers are shape/allowlist gated.
- Deep links (kit/src/routes/config/deeplink/index.ts): 4096-char cap, hasUnsafeUrlChars, host
  allowlists, WalletConnect Pay domain guard applied in ServiceWalletConnectPay.isPaymentLink.
- External URL opening: apps/desktop/app/libs/openExternalUrl.ts (https/mailto only); WebView overlay
  URL policy shared/src/utils/webViewUrlSafety.ts (https only, no localhost/private IPs, no userinfo,
  port 443, no punycode, no downloads).
- Translation injector writes only Text.nodeValue (no innerHTML).
- Prototype pollution: apps/desktop/app/bundle.ts parseMetadataBuffer rejects __proto__/constructor/
  prototype; no recursive merge of untrusted objects found in kit-bg services.

## Candidate (low impact, page-controlled origin trusted)
packages/kit/src/components/WebView/DesktopWebView.tsx:529-571 - `originInRequest` comes from the
page-controlled JSON payload; `waitForDataLoaded` then polls up to 5 s until
`new URL(getURL()).origin === originInRequest`, on which `jsBridgeHost.receive(data, { origin })`
attributes the queued payload to that origin. A malicious dApp page can send
`{origin:'https://onekey.so', scope:'$private', data:{method:'wallet_showToast', ...}}` and then
navigate the webview to https://onekey.so; the payload is processed as the privileged origin.
Bounded: the sender context is gone after navigation (no response exfiltration) and reachable
methods are non-whitelisted `$private` ones (wallet_showToast, rookie-guide, getLastFocusUrl;
app.onekey.so adds keyless UI methods). Still a trust-boundary violation.

Secondary note (DoS only): `ethereum:0x..@1?value=1e<big>` from a QR or Bitrefill paymentUri flows
through parseOnChainAmount -> convertTokenChainValueToAmount -> BigNumber(value).shiftedBy(-decimals)
.toFixed(), which can allocate enormous strings and freeze/crash the app.

## Ruled out / not findings
- `data:` iframes allowed by parseDappRedirect for non-top frames: documented trade-off, provider
  is not injected into subframes.
- wallet_addBrowserUrlToRiskWhiteList requires a user confirmation modal.
- WalletConnect Pay link confusion: domain guard applied on both QR and deep-link paths.
- UR/CBOR deserialization: bounded before vendor decode.

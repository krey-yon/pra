# t14-r1 · mitre-atlas · lens authz/trust-boundary · round 1

Target: OneKey app-monorepo @ 38e1509 (read-only checkout).
Boundary: malicious web content / deep links / QR / third-party server data; ordinary local user.

## Skill triage
- MITRE ATLAS is a **knowledge base** (hosted docs + atlas-data YAML), not an executable tool.
  Triage: MODEL-ONLY as a lens → applied as an ATLAS threat-model lens, no tool run.
- ATLAS targets ML/AI adversary tactics. In this wallet the only AI-adjacent surfaces are
  server-side features (AI dApp translation `ServicePrime.apiTranslate`, `/prime/v1/translate/dapp`,
  and Prime scan/insight services). No on-device model artifacts, ML runtime, or agent tool-use
  surface was found, so ATLAS technique checks (prompt injection, model supply chain, inference
  exfiltration) map only to "web text is sent to OneKey's server and the reply is rendered as
  plain text" (`nodeValue`, no HTML sink in `translateInject.js`). No ATLAS-specific code finding.

## Authz / trust-boundary review performed (static only)
- Deep links: `packages/kit/src/routes/config/deeplink/index.ts` (length cap, unsafe-char
  reject, host allowlists, onekey://wc parsing, universal-link target allowlist, memoized).
  `cross_device_transfer` `server` param reaches `PrimeTransfer` but is gated by an explicit
  custom-server confirmation dialog (`PrimeTransferHomeEnterLink.tsx:232-255`).
- WebView overlay policy: `packages/shared/src/utils/webViewUrlSafety.ts`
  (https-only, no userinfo, port 443 only, literal local/private IP block, punycode block,
  download-extension block) + per-navigation `onShouldStartLoadWithRequest` and popup guard in
  `packages/kit/src/views/WebView/pages/WebViewPage.tsx`.
- dApp WebView navigation: `.../WebView/utils/dappWebViewNavigationPolicy.ts` +
  `packages/shared/src/utils/uriUtils.ts` `parseDappRedirect` (javascript: denied; data: only in
  subframes; localhost gated by dev setting; punycode and OneKey deeplinks intercepted).
- JSBridge/IPC origins: `packages/kit-bg/src/apis/backgroundApiPermissions.ts`
  (`isProviderApiPrivateOriginDenied`, opaque-origin channel mark, onekey.so/onekeytest.com
  allowlist, WC context fields stripped from page requests), `BackgroundApiBase.handleProviderMethods`,
  `InpageProviderIframe.tsx` (source + origin binding).
- Inpage provider authz: `ProviderApiEthereum.ts` (`eth_accounts` returns [] unless connected,
  `permissionRequired` on send, address assertion on every sign path, `eth_signTransaction`
  unsupported), WalletConnect proposal/request origin handling
  (`ProviderApiWalletConnect.ts`, `WalletConnectRequestProxy.ts`, `safeGetWalletConnect*Origin`).
- Bitrefill third-party embed: injected postMessage bridge is origin-pinned to
  `https://embed.bitrefill.com` and ends in the user-confirmed sign-and-send modal.
- WalletConnect Pay (server-supplied actions): chain allowlist, per-action confirm/inline gates,
  durable-progress and expiry guards (`useWcPayActionExecutor.ts`, `payConstant.ts`).
- QR handlers: `ServiceScanQRCode/.../parseQRCode/handlers/*` (URL handlers pinned to OneKey
  origins; deeplink handler limited to onekey-wallet; MIGRATE result has no consumer).

## Result
No confirmed authz/trust-boundary candidate in round 1. The reviewed entry points apply
fail-closed checks, and the remaining paths require an explicit user confirmation.

Residual leads for round 2 (not proven):
1. `webViewUrlSafety.isLocalAddress` checks hostname literals only (no DNS resolution), so a
   deeplink to a public DNS name that resolves to loopback (e.g. `127.0.0.1.nip.io`,
   `localtest.me`) would pass the overlay policy while reaching a local service; whether such a
   URL is reachable from an untrusted entry (deeplink/notification) into a bridged WebView was
   not proven.
2. `webembedCustomReceiveHandler` (WebViewModal) acts on `$private` payloads without an
   explicit origin check, relying on the web-embed WebView staying on the bundled page.
3. `$private` any-origin whitelist (`PROVIDER_API_PRIVATE_WHITE_LIST_METHOD`) semantics under
   cross-frame/opaque-origin delivery.

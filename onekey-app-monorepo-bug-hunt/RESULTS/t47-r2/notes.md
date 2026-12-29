# t47-r2 · nuclei-ai · P3 · round 2 · lens bridge-origin

Target: OneKey app-monorepo @ 38e1509 (read-only checkout).
Boundary: malicious web content / deep links / QR / third-party server data; ordinary local user.
STOP file: absent (checked before start and before writing).

## Skill triage: TOOL-MISSING (not run)
nuclei-ai is a network scanner CLI needing Go install, internet and a ProjectDiscovery API key.
No live host is in scope, software install is forbidden, and the work is static review of a
local checkout. Applied the skill's recon/OSINT lens manually to the wallet's bridge surfaces.

## Scope reviewed (static only)
- packages/kit/src/components/WebView/{DesktopWebView,NativeWebView,InpageProviderIframe}.tsx,
  index.tsx, InpageProviderWebView.desktop.tsx, utils.ts, translateBridge/translateInject.
- node_modules/@onekeyfe/cross-inpage-provider-core (JsBridgeBase, JsBridgeIframe, injectedFactory),
  extension-bridge-{injected,hosted}, onekey-cross-webview (JsBridgeDesktopHost/NativeHost),
  cross-inpage-provider-injected (injectedDesktop/Native/WebEmbed).
- apps/desktop/public/static/preload.js (webview preload), apps/desktop/app/preload.ts,
  packages/kit-bg/src/desktopApis/DesktopApiWebview.ts, apps/desktop/app/resoucePath.ts.
- packages/shared/src/walletConnect/**, packages/kit-bg/src/services/ServiceWalletConnectPay,
  packages/kit/src/views/WalletConnectPay/**, QR handler walletConnectPay.ts,
  packages/shared/src/consts/webEmbedConsts.ts, webEmbedChannelUtils.ts.

## CANDIDATE: DesktopWebView attributes a page-claimed origin after a URL race
packages/kit/src/components/WebView/DesktopWebView.tsx:529-571 (`originInRequest` -> `jsBridgeHost.receive`)

Concrete path:
1. A dApp page loaded in a Discovery tab (Electron `<webview>`, bridge connected via
   `backgroundApiProxy.connectBridge`) is hostile. The webview preload exposes
   `window.__onekeyDesktopBridge.sendToHost(channel, data)` to the page main world
   (apps/desktop/public/static/preload.js, contextBridge.exposeInMainWorld), so the page
   fully controls `data`, including its `origin` field.
2. Page sends `sendToHost(consts.JS_BRIDGE_MESSAGE_IPC_CHANNEL, JSON.stringify({id:<own pending id>,
   type:REQUEST, scope:'$private', data:{method:'...'}, origin:'https://onekey.so'}))` and then
   navigates the webview to https://onekey.so (allowed: WebContent.desktop `validateWebviewSrc`
   returns Valid for ordinary https).
3. DesktopWebView.handleMessage parses the page-supplied origin and calls `waitForDataLoaded`
   (600 ms poll, 5 s timeout): it only accepts once `new URL(event.target.getURL()).origin`
   equals that string. The navigation commits within the window, the check passes, and
   `jsBridgeHost.receive(data, {origin})` is called with the spoofed origin.
4. JsBridgeBase.receive overwrites `payload.origin` with that value; ProviderApiPrivate gates
   origin-allowlisted `$private` methods on it (PROVIDER_API_PRIVATE_WHITE_LIST_ORIGIN includes
   https://onekey.so, https://1key.so).

Impact (matches t23-r1 in BUGS-LEDGER, already PENDING): trust-boundary violation; in the plain
navigation variant the sender document is gone, so responses are not exfiltrated and reachable
methods are non-whitelisted `$private` ones (toast/rookie-guide/lastFocusUrl, keyless UI methods
for app.onekey.so origins).

Round-2 refinement (hypothesis, needs runtime proof): the code comment at line 541 says
`getURL()` "won't update immediately when goForward or goBack". If that stale window overlaps the
poll, the origin check can pass while the hostile page is still the live document (page A ->
victim -> history.forward() back to A). The page can read its own callback id from
`window.$onekey.jsBridge.callbacks` and include it in the forged request, so the response would
resolve in the hostile page: read-capable, not just attribution. Not proven statically.

## Ruled out in this lens
- InpageProviderIframe (TradingView frame): receives only when `event.source` is the frame window
  AND `event.origin` equals the origin derived from the frame src; sends with targetOrigin = frame
  origin. Navigation of the frame elsewhere only causes rejection.
- NativeWebView: origin comes from `nativeEvent.url`, which is browser frame provenance
  (iOS `message.frameInfo.request.URL`, Android WebMessage sourceOrigin + isMainFrame policy), then
  JsBridgeBase overwrites payload.origin. iOS web-embed origin is pinned to the constant
  `onekey-web-embed://bundle` only after exact document-URL match; Android web-embed uses a nonce
  WebMessagePort bound to the local document origin. `null` origin is handled by the opaque-origin gate.
- Extension: JsBridgeExtBackground derives origin from `port.sender` (Chrome-provided) and sets
  `internal` only for UI/offscreen ports; content-script relay only accepts HOST_TO_INPAGE
  messages from itself. Page-supplied origin is overwritten.
- JsBridgeBase.receive always overwrites payload.origin from the host-side sender object
  ("DO NOT trust dapp params"). DesktopWebView is the only caller whose sender.origin is built
  from page data.
- WalletConnect Pay: payment links pinned to https + *.pay.walletconnect.com (or wc:/pay_ shapes);
  the server-supplied collectData URL is re-validated in the dialog and modal, loaded in a
  sandboxed srcdoc wrapper with CSP frame-src, and completion messages require
  `event.source.parent === wrapper.contentWindow` plus a trusted https host. Server actions are
  chain-whitelisted before signing; final signing is user-confirmed.
- Other postMessage handlers (CaptchaFrame, Market wheel passthrough) check origin; JsBridgeIframe's
  commented-out origin check is only used by the hardware SDK iframe, not the wallet provider.

## Verdict
CANDIDATE (same underlying issue as t23-r1; this pass adds the read-capable timing hypothesis).

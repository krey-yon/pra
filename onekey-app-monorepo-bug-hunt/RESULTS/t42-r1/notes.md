# t42-r1 · llama-primus-merged · P3 · lens injection/deserialization

Target: OneKey app-monorepo @ 38e1509 (`38e150996c`)
Checkout: /Users/vikas/dev/project/pra/onekey-app-monorepo-verify/src (read-only)
Boundary: malicious web content / deep links / QR / third-party server data handled by the wallet; ordinary local user.

## Skill
- Read /Users/vikas/dev/research/bugs/.opencode/skills/llama-primus-merged/SKILL.md in full (66 lines).
- Skill is a local Llama 3.1 8B security LLM (Trend Micro AI Lab), served via Ollama/llama.cpp/LM Studio.
- No model/runtime is available in this environment and installing software is forbidden by the task.
- Triage: **APPLIED as a lens** (security LLM -> lens per roster rules). Its review framing
  (injection/deserialization, treat AI output as a lead only) guides the manual static review below;
  the model itself was not executed.
- STOP file absent at start and between steps.

## Injection/deserialization surfaces reviewed
- Deep links: packages/kit/src/routes/config/deeplink/index.ts (990 lines). 4096-char cap,
  hasUnsafeUrlChars (rejects <=0x20, 0x22, 0x7f), exact host sets for universal links, switch on
  fixed path enum, WalletConnect URI caps. No eval/HTML sink. NO-SIGNAL.
- Desktop deep link ingress: apps/desktop/app/libs/deepLinkHandler.ts + deepLink.ts allowlist before
  forwarding to renderer; argv never forwarded raw. NO-SIGNAL.
- QR parsing: packages/kit-bg/.../parseQRCode/index.ts + handlers (url, deeplink, ethereum, sui,
  solana, bitcoin, walletconnect, walletConnectPay, primeTransfer, migrate, ...). Handlers validate
  addresses via serviceValidator, cap params, use URL/URLSearchParams or node querystring (no qs
  prototype pollution). No code execution from QR content. NO-SIGNAL.
- WalletConnect Pay link recognition: packages/shared/src/walletConnect/payConstant.ts
  validateWcPayLinkDomain/isWcPayTrustedUrl - https + exact/​subdomain host check after the SDK's loose
  substring match. Correct.
- window.postMessage handlers in wallet UI:
  - packages/kit/src/components/WebView/InpageProviderIframe.tsx:81-83 - event.source identity +
    event.origin === frame URL origin. Correct.
  - packages/kit/src/views/WalletConnectPay/components/DataCollectionView/index.tsx:95-101 -
    source parent identity + https + trusted host set. Correct.
  - packages/kit/src/components/Captcha/CaptchaFrame.tsx:80-100 - MessagePort handshake with
    requestId/version, window messages never accepted. Correct.
  - packages/kit/src/views/Market/MarketDetailV2/layouts/DesktopLayout.tsx:132 - exact TradingView
    origin set. Correct.
  - packages/kit/src/views/Discovery/utils/bitrefillUtils.ts:47-61 - injected bridge listener checks
    e.origin === https://embed.bitrefill.com; host side re-checks origin and requires user
    confirmation in sign-and-send modal (payment params come from Bitrefill, trust boundary
    documented at useDiscoveryMessageHandler.ts:53-58).
  - packages/kit/src/components/WebView/translateInject.js:108 - page-world listener without
    origin/source check. Impact limited to the page's own DOM (translation text is written via
    nodeValue only), translation-API abuse and cosmetic spoofing; no wallet authority crosses this
    boundary. Not a candidate at the required severity.
- WebView JS injection: all executeJavaScript/injectJavaScript call sites reviewed (DesktopWebView,
  NativeWebView, useWebViewTranslate, syncTradingViewTheme, explorerUtils, WebContent) use static
  scripts or JSON-serialized data, not page-controlled string concatenation into JS.
- dangerouslySetInnerHTML: none in first-party code (only the vendored Stripe bundle).
- eval/new Function: only in vendored stripe-v3 and test files.
- Electron webview attach: apps/desktop/app/libs/webviewAttachGuard.ts forces nodeIntegration off,
  contextIsolation/sandbox on, strips untrusted preload path, http(s)/about:blank src only.
- DESKTOP_API_CALL IPC: apps/desktop/app/app.ts:1418-1461 - sender must be the trusted main window
  main frame, module + method allowlisted. Dapp webviews rejected by sender check.
- Extension: background.ts bridge; fetchStream.ts validates sender.id === chrome.runtime.id &&
  !sender.tab; content-script-init only forwards keyless messages with allowed origin.
- $private provider origin gate: packages/kit-bg/src/apis/backgroundApiPermissions.ts:153-190.
  Dot-prefixed suffix match on .onekey.so/.onekeytest.com, opaque origin ('null'/file://) only on
  native with a host-set web-embed channel mark, WC context fields stripped from page requests
  (238-256). Suffix check is not bypassable by host/userinfo tricks.
- OAuth loopback server: apps/desktop/app/service/oauthLocalServer/oauthLocalServer.ts. Local
  server accepts code/state from any local client but renderer validates expected state and
  onekey_oauth_state before exchange (OAuthPopup.desktop.tsx:349-353); error HTML escaped with
  lodash escape; openBrowser gated to exact Supabase origins.

## Decision
NO-SIGNAL for round 1. The injection/deserialization boundary code in this checkout is heavily
hardened (explicit origin checks, source identity checks, allowlists, caps, no dynamic code
execution from untrusted data). No candidate reaches a wallet-authority sink.
Residual risk / round-2 leads: Prime transfer (QR-supplied `server` param connects the app to an
attacker-chosen E2EE relay; imported payload parsing was not fully audited), third-party SDK
deserializers fed by dapp RPC payloads (e.g. ProviderApiNeoN3/Aptos deserialize), and the
translation channel (page-world listener without origin check).

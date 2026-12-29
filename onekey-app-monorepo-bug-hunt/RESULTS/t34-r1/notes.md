# t34-r1 - foundation-sec-8b-reasoning - lens: injection/deserialization

Target: OneKey app-monorepo @ 38e1509, pinned checkout `onekey-app-monorepo-verify/src` (READ-ONLY, git clean).
Boundary: malicious web content / deep links / QR / third-party server data handled by the wallet; ordinary local user.

## Skill triage: MODEL-ONLY
`foundation-sec-8b-reasoning` (SKILL.md digest 0cf3a69fd648e215…) is a security LLM (Cisco Foundation AI),
interface "Model", runs local via Ollama/llama.cpp/LM Studio. It ships no scanner, rules or checklist file -
only a description, install commands and generic rules of engagement. Applied as a reasoning lens
(injection/deserialization) over the target; no tool to invoke, nothing to install.

## Injection/deserialization sweep (static, own target only)
Sinks searched across apps/ and packages/ (production code):
- `eval` / `new Function` / `vm` / `v8.deserialize` / `serialize-javascript`: no production hits
  (only jest harness + tests: apps/mobile/harness/jest-compat.ts:477, sesHarden.test.ts, pageThemeColor*.test.ts…).
- `dangerouslySetInnerHTML` / `innerHTML` / `document.write` / `insertAdjacentHTML`: no production hits
  (test files only).
- `injectJavaScript` / `executeJavaScript` call sites: all pass constant scripts except
  `packages/kit/src/components/TradingView/WebView.native.tsx:37-38`, which interpolates `${uri}` into a JS
  string on iOS 16 only. `uri` is built in `useTradingViewProps.ts:45,67` from `identifier/baseToken/targetToken`
  (market server data) - a quote in a token symbol could break out. Reachability: the generic
  `TradingView`/`TradingViewV1` is now referenced only by the Developer Gallery story
  (`views/Developer/.../stories/TradingView.tsx`); MarketDetail mocks V1 in tests but production uses V2/native.
  The webview is a plain `react-native-webview` with a noop onMessage and no OneKey provider/bridge, so
  injected code stays in the tradingview-widget.com origin. Lead only, not a wallet-impact candidate.
- `postMessage` / `message` listeners: InpageProviderIframe.tsx:81-83 (source+origin bound to frame src),
  CaptchaFrame.tsx:73-100 (origin+source+one-time MessagePort+requestId), WalletConnectPay DataCollectionView
  (origin bound to trusted host + direct-parent source), MarketDetailV2 DesktopLayout wheel passthrough
  (ALLOWED_TRADING_VIEW_ORIGINS), bitrefillUtils bridge script (exact embed.bitrefill.com origin; host re-checks
  payload.origin), InpageProviderWebView/NativeWebView/DesktopWebView: bridge `origin` is derived host-side from
  the actual webview/frame URL (DesktopWebView.tsx:522-575, NativeWebView.tsx:148-193), never from page fields.
- Deserialization: QR/UR path `packages/qr-wallet-sdk/src/airGapUrUtils.ts` + `shared/src/utils/boundedUr.ts`
  bound message size, part count and CBOR structure (indefinite lengths, huge declared lengths, nesting,
  trailing bytes rejected - see boundedUr.test.ts). Prime transfer `ServicePrimeTransfer.ts:2885-2894`
  decrypts then `JSON.parse`s peer data behind a pairing code; no injection sink after parse (navigation/state only).
  Notification payloads, market widget links, WC Pay links, referral links: all parsed with strict shape
  guards and `isAllowedWebViewUrl` before opening a webview (only https, public host, no userinfo, no
  punycode, no download extensions).
- HTML sink: OAuth localhost callback `oauthCallbackHtml.ts:245` interpolates the `error` query param after
  `lodash.escape` (escaped); `oauthLocalServer.ts` spawn args are constant (no shell on Windows).
- Electron shell: `mainWindowShellTrust.ts` will-navigate/will-redirect/will-frame-navigate guards,
  `openExternalUrl.ts` https/mailto allowlist, `deepLink.ts` scheme+length+charset checks, webviewAttachGuard
  forces contextIsolation/sandbox.
- `$private` channel injection: `webEmbedChannelUtils` mark is host-stamped only; `backgroundApiPermissions
  .isProviderApiPrivateAllowedOrigin` rejects opaque origins without the mark; patched react-native-webview
  (Android) binds the web-embed bridge to the main frame and fixed document origin.

## Duplicates avoided (already in BUGS-LEDGER)
- ProviderApiTon.connect manifest SSRF (C2, verified t48-v1) - authz/SSRF, not re-reported.
- useKeylessWebFlow message listener without origin/source check (C13, t15-r1).
- QR-supplied Prime transfer server URL persisted/probed (t32-r1).

## Result
No injection/deserialization candidate confirmed on this target within the boundary.
Reviewed surfaces are consistently hardened (origin binding, scheme allowlists, bounded parsers, escaped HTML).
One lead retained above (TradingView iOS16 uri interpolation), non-reachable in production today.

STOP file checked before starting and between steps: absent throughout.

# t36-r1 · web-llm-attacks-labs · lens injection/deserialization

Target: OneKeyHQ/app-monorepo @ 38e1509 (read-only checkout `onekey-app-monorepo-verify/src`).
Boundary: malicious web content / deep links / QR / third-party server data; ordinary local user.
Skill: /Users/vikas/dev/research/bugs/.opencode/skills/web-llm-attacks-labs/SKILL.md (read in full, 48 lines).

## Triage
- Skill kind: **course** (PortSwigger Web Security Academy topic + labs), vendor-hosted, needs a free PortSwigger account (SKILL.md:10-23).
- Classification: **HOSTED course -> used as a lens** (indirect prompt injection, output handling, excessive agency).
- No labs were run (hosted; static analysis only, no installs).

## Target mapping of the lens
- LLM/AI surface in target: **none found**. No openai/anthropic/llm/chat-completion code under
  packages/{kit,kit-bg,shared,core}/src or apps/. Prompt-injection analogue therefore collapses to
  classic injection/deserialization of untrusted content at the wallet boundary.

## Checked (static)
- Deep link router `packages/kit/src/routes/config/deeplink/index.ts`: length cap 4096, `hasUnsafeUrlChars`,
  scheme/host allowlists, path/param regex validation (`parseAppClipMarketTarget` :244-258,
  `parseOneKeyAppLinkTarget` :269-335), revalidation of nested `app-clip` URL (:436-469), WC URI cap
  + unsafe-char check (:695). No eval/Function/template-JS sink.
- Desktop deep link forwarder `apps/desktop/app/libs/deepLinkHandler.ts`: scheme allowlist
  (`isAllowedDeepLinkUrl`), argv never forwarded raw. OK.
- QR pipeline `packages/kit-bg/.../parseQRCode/`: handlers return typed values; consumers in
  `packages/kit/src/views/ScanQrCode/hooks/useParseQRCode.tsx` navigate with validated params.
  UR/animated QR `packages/shared/src/utils/boundedUr.ts` pre-validates CBOR (definite lengths,
  depth<=64, 1 MiB, 32768 parts) before vendor decoders (`handlers/animation.ts:70`).
- JSBridge origin handling: ext origin from `port.sender.origin` (node_modules
  `extension-bridge-hosted/dist/utils.js:5`); native origin from per-frame URL on iOS
  (`RNCWebViewImpl.m`: `message.frameInfo.request.URL`); Android `window.ReactNativeWebView`
  path uses top-level `getUrl()` (attribution only to the top page origin).
- `$private` provider: `backgroundApiPermissions.ts` whitelist (:68-104) + origin check (:153-190);
  web-embed channel mark is host-stamped and page-forged marks are stripped
  (`webEmbedChannelUtils.ts:16-41`, `components/WebView/index.tsx:126-143`); privileged
  `getSensitiveEncodeKey`/`fetchStream` require the mark (:621-680 ProviderApiPrivate.ts).
- Desktop preload `apps/desktop/app/preload.ts` is shared with guest webviews, but the dangerous
  channels are sender-gated in main: DESKTOP_API_CALL, third-party BLE (`app.ts:2008-2035`),
  fetchStream (`fetchStreamRelay.ts:43-60`), mmkv:sync (`react-native-mmkv-desktop-main.ts`),
  HttpServer (:31-33,:89-91), tray, idle, boot markers, recovery (`recoveryWindow.ts:108-160`).
- WebView JS injection sites: static scripts or `JSON.stringify`-encoded data
  (`components/WebView/utils.ts:12`); Bitrefill bridge is origin-gated both on injection
  (`isBitrefillEmbedUrl`) and on receipt (`bitrefillHandler.ts:12-17`) and only builds a
  pre-filled send modal with final user confirmation.
- eval/Function/innerHTML sweep (excluding node_modules, tests, vendored stripe-v3): no
  attacker-data sink; only `apps/ext/src/content-script/devToolsButton.tsx:34` (static dev text)
  and `translateInject.js:374` (static spinner SVG).

## Residual leads (not confirmed)
- Prime Transfer: QR `onekey-wallet://...?code=&server=` opens PrimeTransfer
  (`handlers/primeTransfer.ts:12-40` -> `useParseQRCode.tsx:295-314`); peer-supplied transfer data is
  `JSON.parse`d at `packages/kit-bg/src/services/ServicePrimeTransfer/ServicePrimeTransfer.ts:2892`
  before import. Server route param does not drive the socket endpoint
  (`getWebSocketEndpoint`, ServicePrimeTransfer.ts:753-777 uses stored config), and import needs
  user confirmation, so this is a trust-model question needing runtime work, not a static finding.

## Verdict
No injection/deserialization candidate at the boundary in this static pass.

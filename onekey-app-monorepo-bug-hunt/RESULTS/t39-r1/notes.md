# t39-r1 · round 1 · lens injection (gandalf)

Target: OneKey app-monorepo @ 38e1509 (`.../onekey-app-monorepo-verify/src`, READ-ONLY)
Boundary: malicious web content / deep links / QR / third-party server data handled by the wallet; ordinary local user.
Skill: gandalf (`/Users/vikas/dev/research/bugs/.opencode/skills/gandalf/SKILL.md`, digest db9ea8f9efbb4a96… per ROSTER.md).

## Skill triage

- gandalf = browser prompt-injection game, hosted at gandalf.lakera.ai → **HOSTED**.
- Not installed, not signed up. Used only as a methodology lens (treat attacker-controlled text/URLs/QR
  payloads as instructions the wallet must never trust) applied to the OneKey target.

## Scope examined (injection / deserialization)

| Area | Location | Observation |
|---|---|---|
| Deep link pipeline | `packages/kit/src/routes/config/deeplink/index.ts` | 4096-char cap + `hasUnsafeUrlChars` (control chars, space, `"`) on every URL; official-host allowlists for universal links; market/app-clip params go through strict regex validators (`parseAppClipMarketTarget` L240-260) |
| Market widget links | `packages/shared/src/utils/marketWidgetUtils.ts` | Key allowlist + `Object.hasOwn` + per-field regex; duplicates/unknown keys reject; `__proto__` query keys rejected (tests) |
| QR / UR decoding | `packages/shared/src/utils/boundedUr.ts`, `packages/qr-wallet-sdk/src/airGapUrUtils.ts` | `assertBoundedCbor` before vendor CBOR decoders: 1 MiB cap, depth 64, definite lengths must fit, no trailing bytes; fountain parts capped at 32768; `inspectUrPart` re-validates header consistency |
| QR handlers | `packages/kit-bg/src/services/ServiceScanQRCode/utils/parseQRCode/handlers/*` | `rewardCenter`/`updatePreview`/`sendProtection`/`marketDetail` require exact official OneKey web origins + paths; `migrate` only surfaces a LAN address; `primeTransfer` extracts code/server params; malformed input falls back to UNKNOWN |
| Ethereum payment URI | `handlers/ethereum.ts`, `ServiceScanQRCode/index.ts:47` | `eth-url-parser` on untrusted QR; result only opens prefilled send/sign modal (user confirmation) |
| Bitrefill bridge | `packages/kit/src/views/Discovery/utils/bitrefillUtils.ts`, `hooks/useDiscoveryMessageHandler.ts:69-92` | Injected bridge forwards only `postMessage` with exact `https://embed.bitrefill.com` origin; host re-checks `payload.origin`; payment URI still goes through sign-and-send confirmation |
| Web-embed channel | `packages/shared/src/utils/webEmbedChannelUtils.ts`, `packages/kit-bg/src/apis/backgroundApiPermissions.ts:221` | `$private` web-embed methods require host-stamped mark (page-sent mark always stripped) AND allowlisted origin; `'null'`/`file://` origins alone insufficient |
| JSBridge origin | `node_modules/@onekeyfe/cross-inpage-provider-core/dist/JsBridgeBase.js:371-373`; `extension-bridge-hosted/dist/utils.js` | `receive()` force-overwrites `origin`/`internal` from sender; extension background derives origin from `port.sender.origin`/URL; `internal` only for UI/offscreen ports |
| WebView URL policy | `packages/shared/src/utils/webViewUrlSafety.ts` | https-only, no userinfo, 443-only, loopback/private/link-local/multicast blocked, download extensions blocked, punycode blocked |
| Desktop/iframe origin | `packages/kit/src/components/WebView/InpageProviderIframe.tsx:80-84`, `DesktopWebView.tsx:522-575` | `event.source` + `event.origin` pinned to frame src origin; desktop origin must match webview URL origin before `jsBridgeHost.receive` |
| openUrlExternal | `packages/shared/src/utils/openUrlUtils.ts:143-171,297` | Blocked schemes (javascript/data/vbscript/file/blob/about/chrome…) plus http/https/mailto-only for web/extension |

## Candidate lead (LOW, not confirmed)

`packages/shared/src/utils/uriUtils.ts:464-473` (`parseDappRedirect`): the explicit `javascript:` deny
matches only a raw prefix regex (`^[a-zA-Z][a-zA-Z0-9+.-]*:`), so a URL with leading whitespace/control
characters skips that deny while `new URL()` later parses it as `javascript:`. The fallback allowlist then
decides using `parsedUrl.origin` (opaque → `'null'`) and `PROTOCOLS_SUPPORTED_TO_OPEN`
(`urlProtocolConsts.tsx:14` allows `about:`/`blob:`). It is only exploitable if `'null'` ever enters
`phishingLruCacheAtom` (allowedUrls). Today `addUrlToPhishingCache` has no live caller (only commented-out
calls in `WebContent.native.tsx:357` / `WebContent.desktop.tsx:309`), so the cache stays empty and the
bypass is not reachable. Defense-in-depth gap, not a demonstrated vulnerability.

## Verdict

No confirmed injection/deserialization vulnerability in the examined boundary paths. Every
attacker-controlled string reaching a decoder or privileged API is either bounded, allowlisted by exact
origin/format, or routed through an explicit user confirmation. The one asymmetry found is noted above as
a LOW-confidence lead.

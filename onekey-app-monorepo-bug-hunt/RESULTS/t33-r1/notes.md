# t33-r1 · round 1 · lens authz

TARGET: OneKey app-monorepo @ 38e1509 (read-only checkout)
  /Users/vikas/dev/project/pra/onekey-app-monorepo-verify/src
BOUNDARY: malicious web content / deep links / QR / third-party server data handled by the wallet; ordinary local user.

## Skill triage

xbow (/Users/vikas/dev/research/bugs/.opencode/skills/xbow/SKILL.md) = commercial
hosted pentest platform (Interface: Platform, Runs: hosted, enterprise contract,
no self-serve). => **HOSTED**. Nothing to install or sign up for; analysis done
manually with the built-in tools (grep/read/shell). STOP file checked at start and
between steps: absent each time.

## Candidate (LOW confidence, low severity)

**Any web origin can persistently disable the wallet's floating security
indicator via the `$private` provider RPC.**

Chain:
1. `packages/kit/src/...` dapp pages get the injected provider; `$private` is
   callable from arbitrary origins by design (that is why the origin gate exists).
2. `packages/kit-bg/src/apis/backgroundApiPermissions.ts:77-95`
   `PROVIDER_API_PRIVATE_WHITE_LIST_METHOD` contains `wallet_disableFloatingButton`,
   `wallet_saveFloatingIconSettings`, `wallet_hideFloatingButtonOnSite`,
   `wallet_closeCurrentBrowserTab`, `wallet_lastFocusUrl`.
   `isProviderApiPrivateOriginDenied()` (lines 170-190) returns false for any of
   these regardless of origin, so e.g. https://evil.com is authorized.
   The list comment only reasons about confidentiality ("should NOT return
   sensitive data"); integrity is not considered.
3. `packages/kit-bg/src/providers/ProviderApiPrivate.ts:550-553`
   `wallet_disableFloatingButton()` -> `serviceSetting.setIsShowFloatingButton(false)`
   with no modal/consent.
4. `packages/kit-bg/src/services/ServiceSetting.ts:1043-1062`
   persists `isFloatingIconAlwaysDisplay: false` in settings.

Impact: the floating OneKey icon in the dapp browser/extension is the surface that
carries the site security level and malicious-dapp warning text (see
`wallet_isShowFloatingButton` at ProviderApiPrivate.ts:450-534). A malicious site
can switch it off globally (persisted, all sites) without consent, removing a
phishing-warning affordance. `wallet_saveFloatingIconSettings` additionally lets
any origin write the icon position (a free-form `bottom` string).
`wallet_hideFloatingButtonOnSite` lets it add itself to the hidden list.

Suggested fix: origin-gate or user-confirm these state-changing `$private`
methods (keep them out of the any-origin whitelist).

## Examined and found hardened (no finding)

- Deeplink dispatch `packages/kit/src/routes/config/deeplink/index.ts`:
  scheme/host allowlists, length cap 4096, `hasUnsafeUrlChars`, universal-link
  host allowlist, app-clip canonical URL re-parse, WC host/path checks.
  Observation (informational): `preview_featured_changelog` (lines 594-607) is the
  only switch case that does not `await whenAppUnlocked()`; the page is
  documented as "gated by obscurity" and is read-only (changelog preview fetch),
  so no impact was established. `invite_share` (532-561) also navigates without
  the unlock gate; lock is an AppStateLockContainer boundary, no bypass shown.
- Web-embed `$private` channel: `webEmbedChannelUtils.ts` + `WebView/index.tsx:136`
  + `backgroundApiPermissions.ts:151-226`. On Android the patched
  react-native-webview binds the webembed bridge to a main-frame WebMessagePort
  (RNCWebView.java:197-283, nonce handshake, `isVerifiedMainFrame=true`); on iOS
  with bundled assets it requires `frameInfo.isMainFrame` and the exact entry URL
  (RNCWebViewImpl.m:853-876). Residual: the mark is applied per WebView message,
  not per frame; the iOS main-frame check is only active when
  `_oneKeyWebEmbedAssets` is set (production + packaged bundle, no OTA path).
- Origin is host-derived, not page-claimed: `JsBridgeBase.receive` force
  overwrites `origin`/`internal` (cross-inpage-provider-core dist/JsBridgeBase.js:368-371);
  NativeWebView.js:27-37 uses `event.nativeEvent.url`; DesktopWebView.js:161-213
  requires the page origin to equal the webview URL origin; extension origin
  comes from `port.sender` (JsBridgeExtBackground.js:84-97, internal only for
  UI/offscreen ports).
- `privacyChainRelayTargets.ts` / `privacyChainNodeRelay.ts`: relay POST only to
  configured node URLs, path-prefix match, userinfo rejected.
- `openUrlUtils.ts` external scheme blocklist; `marketWidgetUtils.ts` strict
  param allowlists; `sendProtection.ts` origin allowlist.
- `ProviderApi.accountAuthorization.test.ts` asserts per-chain signer-address
  authorization for the covered chains.

## Residual unknowns (not resolved in round 1)

1. Floating-icon finding: whether the icon is rendered on all dapp pages and
   whether product treats `wallet_disableFloatingButton` as intentionally
   page-callable (would make it a non-issue).
2. Web-embed channel mark when the iOS main-frame check is inactive (OTA /
   hot-update `webEmbedPath`): could a third-party or opaque iframe in the
   webembed WebView reach `getSensitiveEncodeKey` / `fetchStream`? Needs a
   runtime test on iOS.
3. `*.onekey.so` suffix trust for `$private` incl. plain `http://` origins
   (backgroundApiPermissions.ts:160-168) depends on subdomain/DNS control.
4. Deeplink paths that navigate without an unlock gate (preview_featured_changelog,
   invite_share): no impact established.

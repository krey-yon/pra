# t31-r1 · pentestagent · injection/deserialization · round 1

Target: OneKey app-monorepo @ 38e1509 (`/Users/vikas/dev/project/pra/onekey-app-monorepo-verify/src`, read-only)
Boundary: malicious web content / deep links / QR / third-party server data handled by the wallet; ordinary local user.
Lens: injection / deserialization.
Method: static analysis only (no install, no execution of target code).

## Skill triage

pentestagent (CLI, GH05TCREW) — the CLI itself is not installed and needs an LLM API key,
so it cannot be run as a tool here. Its role is methodology only; the hunt was performed
with the injection/deserialization lens applied statically to the pinned checkout.
Triage: TOOL-MISSING (CLI), methodology APPLIED manually.

## Surfaces reviewed (first-party source, node_modules excluded)

1. Deep-link entry / dispatcher
   - `apps/desktop/app/libs/deepLink.ts`, `deepLinkHandler.ts`, `openExternalUrl.ts`
   - `packages/kit/src/routes/config/deeplink/index.ts`
   - `packages/shared/src/consts/deeplinkConsts.tsx`, `urlProtocolConsts.tsx`
2. QR parsing
   - `packages/kit-bg/src/services/ServiceScanQRCode/.../parseQRCode/index.ts` + handlers
     (`animation.ts`, `ethereum.ts`, `deeplink.ts`, `primeTransfer.ts`, `migrate.ts`, `url.ts`)
   - `packages/kit/src/views/ScanQrCode/hooks/useParseQRCode.tsx`
   - `packages/shared/src/utils/boundedUr.ts`, `packages/qr-wallet-sdk/src/airGapUrUtils.ts`
3. Web content / dapp bridge
   - `packages/kit/src/components/WebView/utils.ts`, `DesktopWebView.tsx`, `InpageProviderIframe.tsx`
   - `packages/kit/src/views/Discovery/utils/bitrefillUtils.ts`, `bitrefillHandler.ts`
   - `packages/kit-bg/src/apis/backgroundApiPermissions.ts`, `BackgroundApiBase.ts`
   - `packages/kit-bg/src/providers/ProviderApiPrivate.ts`
4. Third-party / server data
   - `packages/shared/src/utils/notificationsUtils.ts`, `packages/shared/src/appUpdate/featuredChangelog.ts`
   - `packages/kit/src/views/AppUpdate/dialogs/showFeaturedChangelogDialog.tsx`
   - `packages/kit-bg/src/services/ServiceWalletConnectPay/*`, `packages/shared/src/walletConnect/payConstant.ts`
   - `packages/kit/src/views/WalletConnectPay/components/DataCollectionView/index.tsx`
   - `packages/kit-bg/src/services/ServicePrimeTransfer/ServicePrimeTransfer.ts` (peer payload import)
5. Electron file/webview plumbing
   - `apps/desktop/app/libs/protocol.ts`, `webviewAttachGuard.ts`, `floatingChartWindow.ts`
   - `apps/desktop/app/app.ts` (`setWindowOpenHandler`, `file:` protocol handler)
   - `apps/desktop/app/bundle.ts` (`readVerifiedBundleFile`, `parseMetadataBuffer`)

## Controls observed (why most injection classes fail closed)

- Deep links: length cap 4096, control/space/quote rejection, scheme allowlist, webview URL
  policy `isAllowedWebViewUrl` (https-only, no userinfo, no local/private IP, default port,
  download-extension block, punycode/IDN block) applied before hosting URLs.
- Desktop: `will-attach-webview` forces sandbox/contextIsolation/webSecurity and pins the
  preload path to a trusted absolute path; `setWindowOpenHandler` denies and routes through a
  https/mailto-validated `openExternalUrl`; the intercepted `file:` handler serves only
  metadata-sha512-verified bundle files inside the bundle dir; OTA metadata parsing rejects
  `__proto__`/`constructor`/`prototype`.
- QR: UR parts bounded (1 MiB message, 32768 parts, CBOR definite-length/depth walk before
  vendor decoders); non-http(s) schemes become UNKNOWN and are copied, not executed;
  `ethereum:` payment URIs only prefill a send form.
- Web content: `$private` provider methods are origin-gated; page-supplied WalletConnect
  context fields are stripped; bitrefill origin is exact-matched in both page and host
  listener; injected message scripts use `JSON.stringify` (not string concatenation);
  `javascript:`/`data:`/`file:`/`intent:` external schemes are blocked.
- Server data: featured-changelog items are field-normalized and href protocol allowlisted;
  notification payloads JSON-parse into explicit modes with WebView URL re-validation before
  dispatch; WC Pay link domain is strictly checked against `pay.walletconnect.com`
  (subdomain-aware, `javascript:` rejected for loadable URLs) and action params are
  parsed/validated before signing; the WC Pay data-collection iframe URL is HTML-attribute
  escaped with a pinned CSP.

## Candidate assessment

No confirmed injection/deserialization candidate survived review.

Considered and rejected (insufficient proof / defense present):

- `processDeepLinkWalletConnect` builds the `wc:` URI by string concatenation
  (`uriParam` + `&symKey=`). The URI is the pairing secret itself; no cross-trust-boundary
  injection demonstrated.
- `parseNotificationPageEvent` (`notificationsUtils.ts:870`) accepts an arbitrary
  `screen` + `params` object from a server push payload and dispatches
  `StackActions.push(screen, params)`; only WebView URLs are re-validated. This is a
  navigation-data injection hardening gap, but impact is limited to opening an existing
  route with attacker-chosen params, and the push channel is OneKey's authenticated
  server. Not proven exploitable; recorded as residual unknown.
- `receiveTransferData` (`ServicePrimeTransfer.ts:2892`) `JSON.parse`s decrypted peer data
  with no schema validation before `privateData.watchingAccounts` access. Malformed peer
  data can throw inside the transfer flow, but code execution / prototype pollution was
  not demonstrated and the payload is E2EE peer data behind pairing.
- `parseUrl` (`uriUtils.ts:521`) builds `urlParamList` with attacker-chosen keys on a plain
  object (`__proto__`, `constructor`). Values are strings, so no prototype pollution was
  demonstrated; at most inherited-property shadowing for consumers that call such keys.

## Residual unknowns

- No dynamic verification was possible (no device/desktop runtime, no installed tooling).
- The injected dapp provider/content-script implementation lives in the
  `@onekeyfe/cross-inpage-provider-*` dependency, not in this checkout; the origin binding
  it performs was not audited.
- Minified/built bundles (`apps/ext/src/entry/injected.js`, `socketio-server.js`) were not
  treated as source.

# t35-r1 · P3 · round 1 · lens secrets/config/race

TARGET: OneKey app-monorepo @ 38e150996cd39a6fb8c6ea8970cf9db42cc152e2 (pinned checkout, READ-ONLY)
BOUNDARY: malicious web content / deep links / QR / third-party server data handled by the wallet; ordinary local user
SKILL: foundation-sec-1-1-8b-instruct (security LLM, Cisco Foundation AI)

## Triage
APPLIED as a reasoning lens. The skill is a Model-type security LLM (Foundation-Sec 1.1 8B Instruct),
not a scanner or CLI. No local Ollama/llama.cpp runtime is used in this environment (MODEL-ONLY install
would be required), so its security-review perspective is applied directly as the secrets/config/race lens.
No software was installed.

## Static surfaces reviewed (secrets / config / race)
- Deep link routing: packages/kit/src/routes/config/deeplink/{index.ts,handler.native.ts,referralLandingLink.ts}
  - URL length/unsafe-char caps, memoized processing, host allowlists for universal links,
    per-path query validation, app-clip handoff re-parse, market-widget race guard (`shouldContinue`).
  - Sensitive Binance deposit nonce consumed before generic pipeline; UTM logger only collects `utm_*` keys
    (packages/shared/src/logger/utmParams.ts), so voucher/referral codes are not logged there.
- WebView URL policy: packages/shared/src/utils/webViewUrlSafety.ts (https-only, port 443, no userinfo,
  loopback/private/link-local/multicast block incl. IPv6 masks + trailing-dot normalization, punycode block,
  download-extension block). Dapp navigation re-check: views/WebView/utils/dappWebViewNavigationPolicy.ts
  (documented known gap: synchronous callback cannot read Discovery phishing LRU).
- Dapp redirect policy: packages/shared/src/utils/uriUtils.ts (parseDappRedirect, protocol allowlist;
  public-IP plain http allowed by design, javascript: denied).
- WalletConnect: ProviderApiWalletConnect.ts + uriUtils safeGetWalletConnectOrigin / safeGetWalletConnectVerifiedOrigin.
  Claimed origin is separated from verified origin (display only); INVALID/UNKNOWN verify context is not
  presented as verified; WCSessionProposalModal surfaces unverified state.
- Connection approval race hardening: ServiceDApp.approveConnectionSession uses selection-intent epochs,
  approval invalidation IDs, promise-callback liveness and a persistence lock; invalidation TTL timer.
- QR chain: ServiceScanQRCode parse chain + useScanQrCodeLazy race guards (isCaptureCurrent, routeKey),
  boundedUr rejection path; only QR result *type* is logged.
- Secrets/config sweep: no live credentials in source; `.env` ships empty values; checked-in
  google-services.json / GoogleService-Info.plist / debug.keystore are standard public client artifacts;
  PostHog `phc_` and Supabase anon keys are publishable by design; Onramper pk_test key is a publishable key.
- Logging: WalletConnect request/response console.log dumps exist, but production builds strip console via
  babel-plugin-transform-remove-console (development/babelTools.js:164); native Sentry clears breadcrumbs
  before send (sentry/index.native.ts:126). No production secret-logging path found.
- Android config: apps/mobile/android/app/src/main/AndroidManifest.xml - custom schemes onekey-wallet/wc/ethereum
  exported as intended; https app links are host+path scoped with autoVerify; other components exported=false.
- Sentry filtering of Lightning invoice URLs; no eval/new Function in first-party web-content paths.

## Conclusion
No concrete, provable candidate found for the secrets/config/race lens in this round. The web-content /
deep-link surface shows deliberate prior hardening (caps, allowlists, epoch-based approval races, verified-vs-claimed
origin separation), and no new static finding meets a "reproducible evidence" bar.

## Limitations
- Static review only; no runtime execution, no device/webview instrumentation.
- The documented phishing-LRU gap in dappWebViewNavigationPolicy is a known limitation, not a new finding.
- Exhaustive line-by-line coverage of the full monorepo is out of scope for one round; high-risk paths prioritized.

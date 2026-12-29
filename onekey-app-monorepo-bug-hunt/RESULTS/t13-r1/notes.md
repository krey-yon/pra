# t13-r1 · OneKey app-monorepo @ 38e1509 · lens secrets/config/race/business-logic
Boundary: malicious web content / deep links / QR / third-party server data handled by the wallet; ordinary local user.

## Skill triage (strix)
TOOL-MISSING / NEEDS-CREDS: strix is an autonomous pentest-agent CLI that needs Docker and an LLM API key.
No installs allowed in this run and no credentials are available, so it cannot be executed here.
The lens was applied manually with repository reading only (target is READ-ONLY).

## Surfaces reviewed (manual, read-only)
- Deep link dispatcher: packages/kit/src/routes/config/deeplink/index.ts (onekey-wallet://, universal links, wc:, WalletConnect Pay, referral landing, app-clip handoff).
- Universal/App Clip/referral link parsers: referralLandingLink.ts, marketWidgetUtils.ts, deeplinkConsts.tsx (hasUnsafeUrlChars).
- QR pipeline: packages/kit-bg/src/services/ServiceScanQRCode/utils/parseQRCode/* (handlers: bitcoin, ethereum, solana, walletconnect, walletConnectPay, primeTransfer, deeplink, url, featuredChangelogPreview) + useParseQRCode.tsx + parseOnChainAmount.ts.
- Web content -> wallet boundary: Discovery WebContent.native.tsx / WebContent.desktop.tsx, dappWebViewNavigationPolicy.ts, webViewUrlSafety.ts, uriUtils.parseDappRedirect.
- Third-party server data: notificationsUtils.ts (openInApp/openInDapp/openInBrowser URL policy), WalletConnect origin/verify handling (uriUtils.safeGetWalletConnect*), WCSessionProposalModal.tsx, ServiceWalletConnectPay.
- Races: ServicePrimeTransfer import ownership/cancellation tests and code (prepareImportTask/startImport/currentImportTaskUUID), openRedeemBitcoinVoucherDialog, deep link memoizee + latestDeepLinkRequest guard.
- Secrets/config: endpoint config (endpointsMap.ts), logger sanitizers (sanitizeUrlForTelemetry / sanitizeUrlForRequestLog), grep for hardcoded credentials.

## Observations (leads only, NOT confirmed vulnerabilities)
1. Web content can reach the deep link dispatcher: dapp webview classifies onekey-wallet:/wc: as Deeplink and forwards to handleDeepLinkUrl (WebContent.native.tsx ~213; dappWebViewNavigationPolicy.ts:59). Several branches act without whenAppUnlocked (invite_share does navigation.reset; market_detail, url_account, preview_featured_changelog open modals). Impact so far looks like UI/navigation spoofing only; needs a phishing-impact follow-up.
2. Prime Transfer QR carries attacker-chosen code + server. After one confirm the custom server is persisted (usePrimeTransferSaveCustomServer.ts) and the pairing code auto-connects after 4s (PrimeTransferHomeEnterLink.tsx ~217-274). The pairing code is the E2EE trust anchor, so a scanned untrusted QR pairs the user with the QR creator; export direction then hands them decryptable data. Direction choice + preview confirmation are the remaining gates. Social-engineering/design risk, not proven code bug.
3. preview_featured_changelog is documented as "gated by the obscurity of this deeplink" (deeplink/index.ts ~594-598). Low impact (ops preview page consuming dashboard content), but it is a config/content trust question worth a later round.
4. parseOnChainAmount unit mapping (wei/uint256 via token decimals vs ERC-681 amount) reviewed; no mismatch found.
5. No hardcoded credential found in source. Firebase/Google API keys in GoogleService-Info.plist and google-services.json and the vendored Stripe JS bundle are public client identifiers by design, not secrets.

## Result
NO-SIGNAL this round: no verifiable vulnerability candidate in the assigned lens/boundary.
Recommended next rounds: (a) adversarial check of the QR->Prime Transfer pairing consent UI; (b) origin handling for opaque ('null') origins from sandboxed/data: iframes in the dapp webview; (c) Featured Changelog preview content rendering.

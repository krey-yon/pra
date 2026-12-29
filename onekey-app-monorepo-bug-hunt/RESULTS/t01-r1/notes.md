# t01-r1 · semgrep · P3 · lens authz/trust-boundary

Target: OneKey app-monorepo @ 38e1509
Checkout: /Users/vikas/dev/project/pra/onekey-app-monorepo-verify/src (read-only)
Boundary: malicious web content / deep links / QR / third-party server data; ordinary local user.

## Skill
- Read /Users/vikas/dev/research/bugs/.opencode/skills/semgrep/SKILL.md in full.
- Tool present: semgrep 1.190.0 at ~/.local/bin/semgrep (roster: APPLICABLE-NOT-RUN).
- Triage: **APPLIED** (TS/JS/React Native monorepo, CLI runs local).
- STOP file absent at start and between steps.

## Scope
Security-relevant surfaces only (apps/ is 1.3G with node_modules; semgrep skips node_modules and files >1MB):
packages/kit-bg/src, packages/shared/src, packages/kit/src/routes/config/deeplink,
packages/kit/src/views/Discovery, packages/kit/src/views/WebView, packages/kit/src/components/WebView,
apps/desktop/app, apps/ext/src, packages/core/src, packages/qr-wallet-sdk.

## Commands
1. Registry packs (14,050 TS/TSX files exist; 4,582 scanned in scope):
   semgrep --config p/typescript --config p/javascript --config p/xss --config p/jwt --metrics=off --json
2. Custom authz/trust-boundary ruleset (authz-rules.yml, 8 rules):
   origin-allowlist-protocol-prefix, hostname-suffix-without-dot, hostname-includes-domain,
   postmessage-wildcard-target, message-handler-trusts-event-data, electron-open-external,
   origin-compared-to-derived-value, window-open-dynamic-url
   semgrep --config authz-rules.yml --metrics=off --json

## Results
- Registry packs: 2 findings, both out of lens.
  - apps/desktop/app/process/Bridge.ts:21 http fetch to 127.0.0.1 bridge (local-only, Origin header constant).
  - packages/shared/src/utils/cliBotWalletExport/encrypt.ts:70 GCM decipher without explicit tag length (crypto).
- Custom rules: 31 findings -> all triaged benign. Key reviewed sites:
  - apps/desktop/app/libs/desktopApiModuleAllowlist.ts:29 `selected.origin !== frame.origin` in dev-server branch;
    main path compares exact href with hash stripped. Correct.
  - apps/ext/src/background/offscreenPortGuard.ts:16 exact origin+pathname of extension offscreen doc; sender id checked. Correct.
  - packages/kit-bg/src/services/ServiceApp.ts:224-226 checkout URL: exact origin (prod base) + pathname + sorted params, no userinfo. Correct.
  - packages/shared/src/utils/uriUtils.ts:795 WalletConnect verified origin: requires SDK validation VALID/INVALID, http(s), discards INVALID when it equals claimed origin. Correct.
  - apps/desktop/app/libs/openExternalUrl.ts:32 shell.openExternal after https/mailto allowlist (+ exact App Store link). Correct.
  - apps/desktop/app/app.ts:636-655 static menu URLs. Benign.
  - apps/desktop/app/service/oauthLocalServer/oauthLocalServer.ts:254 openExternal gated by OAUTH_ALLOWED_ORIGINS. Correct.
  - packages/shared/src/utils/systemTimeUtils.ts:637,1024 exact origin+pathname+single nonce/timestamp checks. Correct.
  - packages/kit-bg/src/vaults/impls/starknet/Vault.ts:1742 chain-event parsing, not a window message. False positive.
  - packages/kit/src/components/WebView/NativeWebView.tsx:173-177 origin derived from native webview URL; iOS web-embed origin verified via getIOSWebEmbedMessageOrigin. Checked.
  - packages/kit-bg/src/apis/backgroundApiPermissions.ts:131-168 origin allowlists; dev-localhost startsWith is dev-only;
    page-sent web-embed mark stripped by markWebEmbedChannelPayload (webEmbedChannelUtils.ts). Checked.
  - InpageProviderIframe.tsx:81-83 checks event.source identity + event.origin === frame URL origin. Correct.
  - ServiceHyperliquidReferral.ts:287 exact HYPER_LIQUID_ORIGIN + approveAgent gate. Correct.
  - Discovery/WalletConnectPay DataCollectionView/index.tsx:95-101 source===wrapper parent + trusted host set. Correct.
- Deep link parser (packages/kit/src/routes/config/deeplink/index.ts): length cap 4096, hasUnsafeUrlChars, exact host sets for universal links, WC uri caps; no candidate.

## Decision
NO-SIGNAL. No authz/trust-boundary candidate in this round. Residual risk: generic packs do not model wallet
account-binding logic; a round 2 with p/owasp-top-ten plus WalletConnect/account-selector-focused manual review is the next step.

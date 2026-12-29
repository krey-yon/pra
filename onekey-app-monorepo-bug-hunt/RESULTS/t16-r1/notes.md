# t16-r1 · nuclei-ai · P3 · round 1 · lens authz/trust-boundary

Target: OneKey app-monorepo @ 38e1509 (read-only checkout). Boundary: malicious web content / deep links / QR / third-party server data handled by the wallet; ordinary local user.

## Skill triage
- nuclei-ai is a network scanner CLI (needs install + internet + ProjectDiscovery API key to scan live hosts).
- No live host is in scope, software install is forbidden, and the task is static analysis of a local checkout.
- Triage: **TOOL-MISSING** for this round. Not run. Proceeded with manual static authz/trust-boundary review of the target.

## Static review (files read)
- `packages/kit/src/routes/config/deeplink/index.ts` (990 lines) - the central untrusted-URL entry (`handleDeepLinkUrl` / `processDeepLinkUrl`), covering OS deep links, universal links, WalletConnect, app-clip handoff, referral landing, swap-activity, prime, voucher, URL-account routes.
- `apps/desktop/app/libs/deepLink.ts`, `deepLinkHandler.ts` - desktop argv/deep-link intake.
- `apps/desktop/app/libs/webviewAttachGuard.ts` - Electron `<webview>` attach hardening.
- `apps/desktop/app/service/oauthLocalServer/oauthLocalServer.ts` (openOAuthBrowser) - URL origin allowlist before `shell.openExternal`.
- `packages/kit-bg/src/services/ServiceScanQRCode/utils/parseQRCode/index.ts` + handlers (`deeplink`, `migrate`, `primeTransfer`, `bitrefill` flow).
- `packages/kit/src/views/ScanQrCode/hooks/useParseQRCode.tsx` - QR result dispatch into navigation/actions.
- `packages/kit/src/views/Discovery/hooks/useDiscoveryMessageHandler.ts` + `utils/bitrefill*.ts` - postMessage from in-app web content into wallet signing.
- `packages/kit-bg/src/providers/ProviderApiPrivate.ts` - `$private` dapp-callable methods (`getSensitiveEncodeKey`, `fetchStream`, web-embed API, floating-icon settings).
- `packages/shared/src/utils/webEmbedChannelUtils.ts`, `packages/kit-bg/src/apis/backgroundApiPermissions.ts` - web-embed channel mark + origin allowlist.
- `apps/ext/src/entry/content-script-init.ts`, `apps/ext/src/background/sidePanel.ts` (keyless flow) - page -> extension messages.
- `packages/shared/src/keylessWallet/keylessWebUtils.ts` - hostname allowlist matching.
- `packages/shared/src/consts/deeplinkConsts.tsx` - `hasUnsafeUrlChars` and scheme constants.

## Observations that held (no candidate)
- Deep-link intake is gated in layers: scheme allowlist, 4096-byte cap, `hasUnsafeUrlChars` (rejects <=0x20, `"`, 0x7f), `URL` parse, then a host/path allowlist for universal links. Desktop forwards only the validated URL, never raw argv; second-instance requires exactly one post-`--` arg.
- Privileged deep-link actions (swap activity, voucher redeem, prime, WC pairing) call `whenAppUnlocked()`, and signing/payment always ends in a user-confirmed modal or dialog.
- QR results are typed and dispatched to specific routes; `primeTransfer`'s `server` param is only auto-used behind an explicit confirm dialog; unknown types fall back to copy/info.
- Bitrefill postMessage path checks the exact origin both in the injected page bridge and host-side (`payload.origin`), and the final sign-and-send modal is the safety net.
- Web-embed `getSensitiveEncodeKey` / `fetchStream` require a host-stamped channel mark (page-sent marks are stripped) plus an exact origin allowlist.
- Keyless side-panel messages validate `sender.url` against an exact hostname allowlist (top frame only); replies use `location.origin`, not `*`.
- Electron webview attach guard forces sandbox/contextIsolation/no nodeIntegration and strips any preload not equal to the trusted path; `openExternal` is https-only with an origin allowlist.

## Residual leads for later rounds
- Native WebView JSBridge origin derivation (does `payload.origin` always come from the host, never the page?) - `@onekeyfe/cross-inpage-provider-core` lives in node_modules, needs separate review.
- PrimeTransfer custom-server pairing UX (server from QR) - user-confirmed today; verify the confirmation cannot be bypassed by a crafted code.
- WalletConnect Pay link handling from QR (`walletConnectPay` handler -> `openWcPayDialog`).

## Verdict
NO-SIGNAL for round 1: no authz/trust-boundary defect proven from static reading of the reviewed entry points; the layers are consistently enforced.

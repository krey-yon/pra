# t27-r1 · P3 · round 1 · lens authz/trust-boundary

- Target: OneKey app-monorepo @ 38e150996c (pinned checkout, read-only)
- Boundary: malicious web content / deep links / QR / third-party server data handled by the wallet; ordinary local user
- Skill: robin (recon/OSINT web app; needs Docker + Tor + LLM key). STOP file absent at start and between steps.

## Skill triage

robin is a dark-web OSINT web UI (Streamlit) and MCP server. It is not a code-audit tool and cannot be pointed at a
source checkout; running it needs Docker, a Tor daemon and an LLM key, and this session must not install software or
sign up for credentials. Triage: HOSTED (web app) with TOOL-MISSING/NEEDS-CREDS dependencies - not run.
The authz/trust-boundary lens was applied manually to the pinned source instead.

## Areas examined

1. Deep link entry and dispatch
   - packages/kit/src/routes/config/deeplink/index.ts (processDeepLinkUrl, handlers, universal links)
   - packages/kit/src/routes/config/deeplink/walletConnectPayLink.ts
   - packages/kit/src/routes/config/deeplink/referralLandingLink.ts
   - packages/shared/src/consts/urlProtocolConsts.tsx, deeplinkConsts
2. In-app WebView / dapp bridge
   - packages/kit/src/views/WebView/pages/WebViewModal/index.tsx
   - packages/kit/src/views/WebView/utils/dappWebViewNavigationPolicy.ts
   - packages/shared/src/utils/webViewUrlSafety.ts
   - packages/shared/src/utils/uriUtils.ts (parseDappRedirect, isValidDeepLink, containsPunycode,
     safeGetWalletConnectVerifiedOrigin)
   - packages/kit/src/states/jotai/contexts/discovery/actions.ts (validateWebviewSrc)
3. $private provider permission model
   - packages/kit-bg/src/providers/ProviderApiPrivate.ts
   - packages/kit-bg/src/apis/backgroundApiPermissions.ts
   - packages/kit-bg/src/apis/BackgroundApiBase.ts (handleProviderMethods / _bridgeReceiveHandler)
   - packages/shared/src/utils/webEmbedChannelUtils.ts, packages/kit/src/components/WebView/index.tsx
4. WalletConnect
   - packages/kit-bg/src/providers/ProviderApiWalletConnect/WalletConnectRequestProxy.ts
   - packages/kit-bg/src/providers/ProviderApiWalletConnect/ProviderApiWalletConnect.ts
   - packages/kit-bg/src/services/ServiceDApp.ts (sourceInfo, connection lookup)
   - packages/kit-bg/src/dbs/simple/entity/SimpleDbEntityDappConnection.ts
5. QR parse/execute
   - packages/kit/src/views/ScanQrCode/hooks/useScanQrCodeLazy.ts, useParseQRCode.tsx
   - packages/kit-bg/src/services/ServiceScanQRCode/utils/parseQRCode/* (deeplink, url, migrate, primeTransfer)
6. Third-party server data
   - packages/shared/src/utils/notificationsUtils.ts (parseNotificationPayload / dispatchNotificationPayload)
   - PrimeTransfer custom-server entry (PagePrimeTransfer.tsx, PrimeTransferHomeEnterLink.tsx)
   - WalletConnect Pay entry (wcPayDialogStore / useWcPayActionExecutor)

## Cleared observations (checked, no candidate)

- QR payload that is a `onekey-wallet://` deeplink is parsed as DEEPLINK but the auto-execute switch in
  useParseQRCode.tsx has no DEEPLINK case: it falls to the copy dialog. QR deeplinks are not executed.
- $private method gating: per-origin allow-list plus per-method allow-list in backgroundApiPermissions.ts;
  opaque `null`/`file://` origins only count when the native WebView host stamped the web-embed channel mark,
  and a page-sent mark is stripped (webEmbedChannelUtils.ts, WebView/index.tsx:136).
- WalletConnect connection records are keyed by topic for walletConnect storage, so a dapp that claims
  another dapp's metadata URL origin does not inherit that dapp's connected accounts
  (SimpleDbEntityDappConnection.findAccountsInfoByOriginAndScope -> getConnectionKey).
- WalletConnect display origin prefers Reown verified origin (VALID/INVALID handling) and otherwise falls
  back to session metadata; the verify context is shown to the user via useRiskDetection.
- Notification openInApp/openInDapp URLs go through isAllowedWebViewUrl (https-only, no userinfo, no
  local/private addresses, no custom ports, no download extensions, no punycode).
- WebView top-frame navigation policy denies javascript:, local/private addresses (unless dev setting),
  punycode hosts, and non-allow-listed schemes; per-navigation re-check is in place.

## Lead (unverified, LOW confidence)

Fingerprint: robin:packages/kit/src/views/WebView/pages/WebViewModal/index.tsx:398:handleDeepLinkUrl:webview-to-native-deeplink

The dapp-bridge WebView routes any `onekey-wallet://` navigation to the native deep link dispatcher:

- WebViewModal/index.tsx:391-408: resolveDappWebViewNavigation -> Deeplink -> handleDeepLinkUrl({url: navUrl})
- dappWebViewNavigationPolicy.ts: uriUtils.isValidDeepLink(url) -> Deeplink (VALID_DEEP_LINK = onekey-wallet:, wc:)
- deeplink/index.ts: processDeepLinkUrl -> processDeepLinkUrlAccount / processDeepLinkWalletConnect
- handleDeepLinkUrl(data) carries no source/origin: the native handler cannot tell an OS link from a web page.

Consequence: a page loaded with the dapp bridge (entry via HyperlinkText link, ToastLinkHandler, or any
dapp-bridge WebView; the page may then navigate cross-origin - the code explicitly tracks that hop) can make the
app run native deep link actions without a user gesture, e.g.:
- `onekey-wallet://wc?uri=wc:...` starts WalletConnect pairing (connectWalletConnectToDapp) and surfaces a
  session proposal modal whose metadata the attacker controls;
- `onekey-wallet://invite_share?...` switches tab and resets navigation;
- `onekey-wallet://prime_subscription`, `prime_dashboard`, `redeem_bitcoin_voucher?...`,
  `preview_featured_changelog?...` push modals (some wait for unlock via whenAppUnlocked);
- WalletConnect Pay links open the payment dialog.
Sensitive steps (session approval, payment, signing) still require user confirmation, so this is a UI-redress /
auto-trigger lead, not yet a demonstrated account takeover.

Note: the same code path is intentional ("A OneKey deeplink: the app handles it natively, the WebView must not
load it"), so a verifier must decide whether any reachable action is security-relevant without a gesture.

## Suggested next probes (round 2)

- Reproduce in a dapp-bridge WebView: navigate to `onekey-wallet://wc?uri=<valid wc uri>` and observe whether the
  proposal modal opens with no click, and whether the proposal shows the attacker's metadata as trusted origin.
- Diff the origin shown in that proposal against verifyContext when validation is UNKNOWN.
- Check whether any deep link action mutates persistent state before a user confirmation
  (e.g. referral attribution, server config, saved payment link).
- Continue $private method review for any-origin methods that change settings
  (wallet_saveFloatingIconSettings, wallet_disableFloatingButton, wallet_hideFloatingButtonOnSite).

## Result

State: NO-SIGNAL. Skill robin could not run (Docker + Tor + LLM key, no install/signup allowed); the lens was
applied manually. No confirmed authz/trust-boundary defect in this pass. The webview->deeplink handoff lead above
is adjacent to already-swept surfaces (ledger t13-r1 Discovery WebContent.native.tsx:213, t16-r1
deeplink/index.ts:743, both NO-SIGNAL), so it is recorded for a possible round 2 rather than returned as a
candidate. No files were modified in the target checkout.


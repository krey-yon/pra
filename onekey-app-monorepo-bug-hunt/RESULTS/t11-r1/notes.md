# t11-r1 · cai · P3 · round 1 · lens authz/trust-boundary

Target: OneKey app-monorepo @ 38e1509 (`onekey-app-monorepo-verify/src`, read-only).
Boundary: malicious web content / deep links / QR / third-party server data; ordinary local user.

## Skill triage: TOOL-MISSING

`cai` CLI (CAI by Alias Robotics) is not installed (`which cai` → not found). Per instructions
I did not install software. Catalog install line, recorded for later:

```
python3.12 -m venv cai_env
source cai_env/bin/activate
pip install cai-framework
# then: export CAI_LICENSE_OFF=1 && cai   (needs an OPENAI/ANTHROPIC/DEEPSEEK key or local Ollama)
```

The lens review was therefore carried out with the built-in analysis tools.

## Reviewed surfaces (file:line)

- `packages/shared/src/utils/webViewUrlSafety.ts:166` `isAllowedWebViewUrl` — policy for
  deeplink/notification → WebView overlay: https-only, no userinfo, port 443 only,
  loopback/private/link-local/multicast block (incl. trailing-dot, IPv4-mapped, IDN/punycode),
  download-extension block with one decode. No bypass found (WHATWG normalisation covers
  decimal/octal IPv4, `[::1]`, `::ffff:*`, `localhost%2e`).
- `packages/kit/src/views/WebView/pages/WebViewPage.tsx:312` per-navigation guard,
  `:329` popup guard; `:340` `resolveOverlayDisplay` (`displayPolicy.ts:45`) forces header +
  address bar for `deeplink`/`notification`, strips attacker title.
- `packages/kit/src/views/WebView/utils/webViewNavigation.ts:26` single entry, re-checks policy.
- `packages/kit/src/routes/config/deeplink/index.ts:743` `processDeepLinkUrl` (length/control-char
  caps, universal-link host allowlist, WC URI extraction), `:594` `preview_featured_changelog`
  (ops-only page reachable in prod; low impact: read-only server content, no sensitive sink).
- `packages/kit/src/views/ScanQrCode/hooks/useParseQRCode.tsx:217-536` QR auto-execute switch:
  plain URLs / onekey deeplinks fall through to copy dialog; payment codes prefill send flow;
  `PRIME_TRANSFER` (`:295`) routes QR `code` + `server` into PrimeTransfer.
- Prime transfer trust chain: `PrimeTransferHomeEnterLink.tsx:228-262` (custom server requires a
  confirm dialog; server persisted only after confirm), `ServicePrimeTransfer.ts:752` endpoint,
  `:1225` ECDHE+pairing-code key exchange, `PrimeTransferDirection.tsx:240/432` (data send needs
  explicit Transfer press + OTP shown on the peer device; import needs preview approval).
- WalletConnect: `ProviderApiWalletConnect.ts:610` `getDAppOrigin` (unverified `metadata.url`
  fallback), but connection records are topic-keyed (`SimpleDbEntityDappConnection.ts:27`) and the
  proposal UI renders only `verifiedOrigin ?? ''` (`WCSessionProposalModal.tsx:217`).
- Notification data: `notificationsUtils.ts:960-1132` (openInApp/openInDapp/dialog/page all gated by
  `isAllowedWebViewUrl`, WebView entries forced `source: 'notification'`), `:315`.
- Inpage bridge: `InpageProviderIframe.tsx:79` checks `event.source` + `event.origin`;
  `BackgroundApiBase.ts:1084` routes scoped provider calls, internal calls extension-only
  (`backgroundApiPermissions.ts:258`), `$private` origin allowlist (`:170`);
  `stripWalletConnectContextFromPageRequest` removes page-supplied WC context.
- `bitrefillUtils.ts:41` bridge listens only for `embed.bitrefill.com`; `DataCollectionView/index.tsx:82`
  postMessage handler binds source window + trusted WC Pay host.
- Lock screen: `AppStateLockContainer/index.tsx:110` (children gated/inert behind lock;
  deeplink navigations happen underneath it).

## Leads examined, not raised as candidates

1. `getDAppOrigin` (ProviderApiWalletConnect.ts:610) trusts unverified WC `metadata.url` as origin.
   Not exploitable as authz: WC connection lookup is keyed by session topic, approval UI shows only
   verified origin. Residual: phishing display is a UX concern.
2. `preview_feature_changelog` deeplink is reachable in production (comment admits "gated by
   obscurity"); page is read-only, content comes from the official update server, no secret sink.
3. Custom prime-transfer server from scanned QR is persisted after a user confirm and is only used
   after re-connect; transfer data is E2EE and sending requires OTP + explicit action.

## Verdict

NO-SIGNAL. No candidate where attacker-controlled input crosses an authorization boundary with a
concrete sink in round 1. Next probes (round 2): line-by-line review of signature-confirm rendering
(dapp-supplied tx/message vs what is signed), `qr-wallet-sdk` parsers, and provider method
approval tables (`ProviderApiEthereum`).

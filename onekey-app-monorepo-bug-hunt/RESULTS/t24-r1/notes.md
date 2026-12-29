# t24-r1 · daila · authz/trust-boundary · OneKey app-monorepo @ 38e1509

Round 1. Static review only; target checkout read-only.

## Skill triage

`daila` (Ghidra/IDA/BinaryNinja/angr decompiler AI assistant, LiteLLM backends) reverses **binaries**.
The target is a TypeScript monorepo source checkout with no binary to decompile, so the toolchain
does not apply. Triage: **MODEL-ONLY** - the model-authored security review was performed; no
daila/Ghidra install was attempted (and the task forbids installing software).

## Boundary reviewed

Untrusted input reaches the wallet from: dApp web pages in Discovery / dApp-browser WebViews,
`onekey-wallet://` / `wc:` deep links, QR scans, WalletConnect dApp metadata and third-party
(OneKey/Reown) server responses. Ordinary local user, no attacker on the device.

## Surfaces checked (all read, no writes)

1. Deep-link entry - `packages/kit/src/routes/config/deeplink/index.ts`
   - `processDeepLinkUrl` rejects non-strings, >4096 chars, control chars/quotes
     (`hasUnsafeUrlChars`), memoizes per URL.
   - `processDeepLinkUrlAccount` switch only navigates / opens modals: `url_account`,
     `market_detail`, `invite_share`, `prime_*`, `preview_featured_changelog`; the voucher
     path only pre-fills the redemption form (`RedemptionCenterDialog.tsx:380-407`) - user must
     press Redeem. `cross_device_transfer` is a TODO (`index.ts:585`), no server param consumed.
   - WC deep links: `wcUri` length/charset checked; V1 rejected; universal link host/path fixed.
2. Web content -> deep link - `packages/kit/src/states/jotai/contexts/discovery/actions.ts`
   (1210, 1367, 1529, 1546, 1698): a page navigation to a `onekey-wallet://` URL or referral
   landing URL calls `handleDeepLinkUrl` without a user gesture. Reachable destinations are the
   same navigation-only paths above; no silent signing, no secret read found.
3. Navigation policy - `packages/kit/src/views/WebView/utils/dappWebViewNavigationPolicy.ts`,
   `packages/shared/src/utils/uriUtils.ts:457-500` (`parseDappRedirect`): `javascript:` denied;
   localhost/private IP denied unless dev flag; punycode denied; `data:` allowed only in
   sub-frames; `about:`/`blob:` allowed top-frame (origin stays opaque/truthful).
4. Origin trust - `packages/kit/src/components/WebView/NativeWebView.tsx:148-193`: the host
   overwrites the payload origin (`JsBridgeBase.receive` force-overwrites `origin`/`internal`);
   iOS uses `message.frameInfo.request.URL`, modern Android uses WebMessageListener
   `sourceOrigin`/`isMainFrame`. Web-embed channel mark is added per WebView
   (`WebView/index.tsx:126-143`) and `null`/`file://` origins only count when marked
   (`backgroundApiPermissions.ts:146-190`); iOS additionally requires the exact web-embed
   document URL (`webEmbedConsts.ts:20-32`).
5. `$private` provider authz - `packages/kit-bg/src/apis/backgroundApiPermissions.ts:74-190`
   and `packages/kit-bg/src/apis/BackgroundApiBase.ts:1042-1117`: per-method allowlists; keyless
   and first-party methods origin-restricted; app-only atoms not UI-writable.
6. WalletConnect - `uriUtils.safeGetWalletConnectVerifiedOrigin` (UNKNOWN -> null, INVALID with
   equal claimed origin -> null); `WCSessionProposalModal.tsx:42-70,217` displays only the
   verified origin; page-supplied `walletConnect*` envelope fields are stripped
   (`backgroundApiPermissions.stripWalletConnectContextFromPageRequest`).
7. Desktop Electron IPC - `apps/desktop/app/preload.ts`, `apps/desktop/app/app.ts:1419-1477`,
   `libs/mainWindowShellTrust.ts`, `libs/webviewAttachGuard.ts`: sender-id/frame checks on
   privileged IPC, tray surface scoped, untrusted preload paths stripped.

## Low leads (recorded, not promoted to candidates)

- `ProviderApiPrivate.wallet_disableFloatingButton` (~line 576) and
  `wallet_saveFloatingIconSettings` (~line 550) are in
  `PROVIDER_API_PRIVATE_WHITE_LIST_METHOD` (`backgroundApiPermissions.ts:74-90`), so any web
  origin can persistently set `settingsPersistAtom.isFloatingIconAlwaysDisplay = false`
  (`ServiceSetting.ts:1044-1062`) or move the in-page risk icon. The allowlist comment only says
  such methods "should NOT return sensitive data" - side effects were not scoped. Impact is low:
  the widget lives in the page DOM, which the page can already hide; no wallet data or key access.
- Legacy Android WebViews without `WEB_MESSAGE_LISTENER` attribute iframe messages to the top
  frame URL (`RNCWebViewBridge.postMessage` -> `mWebView.getUrl()`, patched
  `RNCWebView.java:820`). Modern WebViews use the correct per-frame `sourceOrigin`; no
  wallet-side escalation found (the top frame is the requester's own page).

## Conclusion

No authz/trust-boundary defect with a demonstrable security impact was found in round 1.
NO-SIGNAL; the low leads above are available for a later round if the orchestrator wants them.

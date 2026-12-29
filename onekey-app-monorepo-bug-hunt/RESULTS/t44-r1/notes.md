# t44-r1 · whiterabbitneo-33b-v1-5 · P3 · lens authz/trust-boundary

Target: OneKey app-monorepo @ 38e1509
Checkout: /Users/vikas/dev/project/pra/onekey-app-monorepo-verify/src (read-only)
Boundary: malicious web content / deep links / QR / third-party server data handled by the wallet; ordinary local user.

## Skill
- Read /Users/vikas/dev/research/bugs/.opencode/skills/whiterabbitneo-33b-v1-5/SKILL.md in full.
- Security LLM (Model interface, runs local, ~22.5 GB VRAM). No local model server in this environment.
- Triage: **MODEL-ONLY** as a tool; per the task's "security LLM -> lens" rule the authz/trust-boundary lens is
  applied manually by the agent (static review), which this run does.
- STOP file absent at start and between steps.

## Method
Manual static review of the trust boundary, guided by the authz lens:
- entry/attribution: how `payload.origin` is set for page messages (native/desktop/iframe bridges)
- gates: backgroundApiPermissions, webembed channel marks, $private method allowlists
- approval: ServiceDApp modal flow, account/PSBT/chain signer checks, WC session + namespace handling
- navigation: deep link parser, in-app browser navigation policy, QR parse handlers

## Files reviewed (key)
- packages/kit/src/routes/config/deeplink/index.ts (990 lines): 4096-char cap, hasUnsafeUrlChars, exact host sets
  for universal links, WC uri caps; deeplink actions only navigate/open dialogs.
- packages/kit-bg/src/apis/BackgroundApiBase.ts: `_bridgeReceiveHandler` requires origin; scope requests go to
  provider with `stripWalletConnectContextFromPageRequest`; internal calls only when isExtensionInternalCall.
- packages/kit-bg/src/apis/backgroundApiPermissions.ts: $private origin allowlist (suffix checks include the dot),
  any-origin method whitelist (sensitive ones gated: risk whitelist needs user confirm; webembed methods require
  marked channel + allowed origin); page-sent WC context keys stripped.
- packages/shared/src/utils/webEmbedChannelUtils.ts: page-sent mark always dropped; mark only stamped by host.
- packages/kit/src/components/WebView/index.tsx: isWebEmbedChannel only set by WebViewWebEmbed singleton.
- packages/kit/src/components/WebViewWebEmbed/index.tsx: remote URL only in dev/dev-settings; production singleton
  loads bundled local document.
- packages/kit/src/components/WebView/NativeWebView.tsx: origin derived from native event url (frame URL on
  modern Android WebMessageListener + iOS frameInfo), never from page data.
- node_modules/react-native-webview (patched): Android onMessage uses sourceOrigin + isMainFrame provenance;
  iOS uses message.frameInfo.request.URL; legacy fallback uses webView.getUrl().
- packages/kit/src/components/WebView/DesktopWebView.tsx: originInRequest must equal origin of the webview's own URL.
- packages/kit/src/components/WebView/InpageProviderIframe.tsx: event.source identity + event.origin === frame src origin.
- packages/kit-bg/src/providers/ProviderApiBase.ts: origin required; dispatches only `provider_*` methods.
- packages/kit-bg/src/providers/ProviderApiEthereum.ts: eth_sendTransaction/sign methods open approval modals and
  assert the dApp-connected account matches the requested signer; eth_signTransaction unsupported.
- packages/kit-bg/src/providers/ProviderApiPrivate.ts: any-origin methods are UI/settings only; keyless methods are
  session state / events; webembed channel asserted for privileged methods; callWebEmbedApiProxy checks bridge origin.
- packages/kit-bg/src/services/ServiceDApp.ts: approvals serialized by semaphore; $sourceInfo origin from payload;
  WC display origin from safeGetWalletConnectVerifiedOrigin; connection approval is account-availability-checked
  and epoch-guarded; deriveContextHash pins account/network in staged entry + password prompt.
- packages/kit-bg/src/services/ServiceWalletConnect/ServiceWalletConnect.ts: proposals only approve chains the user
  selected; methods from the wallet's supported list.
- packages/kit-bg/src/providers/ProviderApiWalletConnect/WalletConnectRequestProxy.ts: origin from session context.
- packages/kit-bg/src/dbs/simple/entity/SimpleDbEntityDappConnection.ts: WC records keyed by topic (legacy by
  metadata URL matched by topic only).
- packages/shared/src/utils/uriUtils.ts: safeGetWalletConnectVerifiedOrigin (VALID/INVALID only; INVALID discarded
  when equal to claimed origin); parseDappRedirect protocol policy.
- packages/core/src/chains/btc/sdkBtc/psbtAuthorization.ts (471 lines): SIGHASH exact-match whitelist, no
  SIGHASH_NONE, mixed-family refusal, SIGHASH_SINGLE must pay signer, outside-request input checks, signature
  dropping after device signing.
- packages/kit-bg/src/providers/ProviderApi.accountAuthorization.test.ts: cross-chain signer authorization
  invariants (EVM, Solana, BTC, Cosmos, Tron, Algo, Near, Sui, Aptos, stale-connection rejection).
- packages/kit-bg/src/providers/ProviderApiTon.ts / ProviderApiCardano.ts / ProviderApiPolkadot.ts: signer checks
  before approval; no signing without modal.
- packages/kit/src/views/Discovery/components/WebContent/WebContent.native.tsx + states/jotai/contexts/discovery/
  actions.ts validateWebviewSrc: navigation to onekey-wallet:/wc: is routed to deep link handler (UI-only); other
  protocols denied; punycode rejected.
- packages/kit-bg/src/services/ServiceDiscovery.ts checkUrlSecurity (server verdict is display/warning data).
- packages/kit-bg/src/services/ServiceScanQRCode/utils/parseQRCode/*: QR auto-actions navigate to input screens or
  start WC pairing; no silent signing.

## Verified properties (no violation found)
- Page cannot choose its own origin; origin is host-derived on native/desktop/iframe bridges.
- Extraction of WC context fields from page requests prevents origin/verify-context spoofing.
- Web-embed channel mark cannot be set by a page.
- Signing requests require an approval modal and the signer must match the connected account.
- WC sessions are keyed by topic; namespace approval limited to user-selected chains.

## Residual risks / limitations
- @onekeyfe/cross-inpage-provider-core and onekey-cross-webview sources are not in the checkout, so the exact
  injected-provider frame scope could not be read; attribution relies on the (readable) patched react-native-webview.
- Legacy Android WebView (< WebMessageListener, i.e. WebView < 88) fallback attributes messages to webView.getUrl()
  (top document). An iframe that can reach window.ReactNativeWebView could then post under the top origin. Not
  confirmed as exploitable (needs the injected bridge to be reachable from the iframe); recorded as a lead only.
- $private any-origin methods let any page toggle floating-button settings (wallet_disableFloatingButton,
  wallet_saveFloatingIconSettings) without confirmation; low-severity integrity/UI preference issue, not a
  signature/account authz bypass.
- TON connect fetches dApp-supplied manifestUrl in background (GET SSRF surface, no response returned to dApp).
- Server-driven risk verdicts (checkUrlSecurity) are a display/warning input; a compromised server could downgrade
  warnings. Outside static verification.

## Decision
NO-SIGNAL. No authz/trust-boundary candidate meeting the evidence bar in this round.

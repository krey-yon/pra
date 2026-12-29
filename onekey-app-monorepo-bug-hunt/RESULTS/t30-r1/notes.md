# t30-r1 · pentagi · lens authz · round 1

- Target: OneKeyHQ/app-monorepo @ 38e150996cd39a6fb8c6ea8970cf9db42cc152e2 (pinned checkout, read-only)
- Boundary: malicious web content / deep links / QR / third-party server data handled by the wallet; ordinary local user
- Skill: pentagi @ /Users/vikas/dev/research/bugs/.opencode/skills/pentagi/SKILL.md
  - sha256: 3cf09c5377222300422dbb2d7bf146e18bb426a4831fffc76edb424fe7513744 (matches ROSTER.md prefix)
  - STOP file checked before and between steps: absent both times.

## 1. Skill triage: TOOL-MISSING

PentAGI is a self-hosted, multi-agent autonomous pentest stack (web UI + Docker containers +
LLM provider). Running it needs:
- Docker/Compose and the Docker socket (SKILL.md:20 warns docker group = root equivalent),
- an LLM provider key or local Ollama (SKILL.md:24),
- installation of the whole stack (SKILL.md:31-47), which this task forbids ("never install software").

No PentAGI install/endpoint/credentials exist in this environment. Classification:
TOOL-MISSING (secondary: NEEDS-CREDS for the LLM provider). The authz lens was then
applied by static review of the target, which does not require the tool.

## 2. Static review (authz / trust boundary) - areas read

- QR/deep-link ingress:
  - packages/kit/src/views/ScanQrCode/hooks/useParseQRCode.tsx (553 lines, full read)
  - packages/kit-bg/src/services/ServiceScanQRCode/utils/parseQRCode/{index.ts,handlers/*}
    (primeTransfer, deeplink, url, urlAccount, migrate, animation, handlers/index)
  - packages/kit/src/routes/config/deeplink/index.ts (949 lines, full read)
  - packages/shared/src/consts/deeplinkConsts.tsx, urlProtocolConsts.tsx
- Dapp browser / WebView bridge:
  - packages/kit/src/views/WebView/utils/dappWebViewNavigationPolicy.ts
  - packages/kit/src/views/WebView/pages/WebViewModal/index.tsx
  - packages/shared/src/utils/uriUtils.ts (parseDappRedirect, isValidDeepLink, containsPunycode)
  - packages/kit/src/components/WebView/InpageProviderIframe.tsx
- Provider/background trust checks:
  - packages/kit-bg/src/providers/ProviderApiPrivate.ts
  - packages/kit-bg/src/apis/backgroundApiPermissions.ts
  - packages/kit-bg/src/apis/BackgroundApiBase.ts (handleProviderMethods, _bridgeReceiveHandler)
  - packages/shared/src/utils/webEmbedChannelUtils.ts
  - packages/shared/src/keylessWallet/keylessWebTabUrlPatternsJson.json
  - apps/ext/src/entry/background.ts, apps/ext/src/content-script/shouldInject.ts
- Desktop shell: apps/desktop/app/libs/openExternalUrl.ts, apps/desktop/app/app.ts
  (webPreferences: sandbox/contextIsolation/webSecurity, will-attach-webview guard,
  shell navigation trust state, setWindowOpenHandler).
- Prime transfer: packages/kit/src/views/Prime/pages/PagePrimeTransfer/*,
  packages/kit-bg/src/services/ServicePrimeTransfer/* (endpoint resolution, pairing,
  direction, chunked transfer, e2eeClientToClientApi).

## 3. Observations

Confirmed safe-by-design (no finding):
- $private provider origin gate: opaque origins (null/file://) only count on native with a
  host-set channel mark (backgroundApiPermissions.ts:151-168, webEmbedChannelUtils.ts);
  first-party-only methods are split from any-origin methods (backgroundApiPermissions.ts:106-112).
- Any-origin $private methods that have side effects (risk whitelist, clipboard, floating
  button) route through user-confirmation modals; wallet_sendSiteMetadata is a stub.
- Dapp WebView re-checks every top-frame navigation, denies javascript:, localhost/private
  IP (unless dev setting), punycode, and turns onekey-wallet://wc into the native deep-link
  path (dappWebViewNavigationPolicy.ts, uriUtils.ts:457-500).
- Desktop: sandbox + contextIsolation + webSecurity on, webview preload path pinned,
  external URLs limited to https/mailto (+ OneKey MAS listing) (app.ts:892-920,
  openExternalUrl.ts).
- Extension has no externally_connectable; the dev-only runtime reload listener is
  non-production (apps/ext/src/entry/background.ts:51-78).
- Deep links that act on state (swap activity, redeem voucher, prime checkout) call
  whenAppUnlocked() first; most others are navigation-only.

Unconfirmed lead (NOT a confirmed bug; needs manual reproduction):
- QR -> Prime Transfer custom server. A QR `onekey-wallet://cross_device_transfer/?code=..&server=..`
  is parsed by handlers/primeTransfer.ts (takes code AND server from the untrusted QR) and
  auto-executed in useParseQRCode.tsx (navigation.pushModal PrimeTransfer with code+server).
  PagePrimeTransfer.tsx passes server as autoConnectCustomServer to PrimeTransferHomeEnterLink.tsx,
  which (after a confirm dialog naming the server) saves it as the transfer server and
  auto-connects with the same QR-supplied pairing code. The pairing code is the only
  authentication secret of the E2EE handshake, so when one QR supplies both the code and the
  server, the later 6-digit verification-code comparison cannot distinguish an attacker.
  The transfer flow can export wallet credentials (buildScopedTransferCredentials) or import
  attacker data. Mitigations present: explicit server-confirm dialog, direction page, an
  explicit start button. Whether a user-observable mismatch exists (e.g. server-provided
  direction or auto-import) was not proven; no code path was found that sends credentials
  without a local user press.

## 4. Verdict

No confirmed authz vulnerability this round. Skill is TOOL-MISSING in this environment;
the lead above is documented for a later dynamic/round-2 check.

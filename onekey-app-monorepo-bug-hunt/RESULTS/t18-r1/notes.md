# t18-r1 · garak · P3 · round 1 · lens secrets/config/race

TARGET: OneKey app-monorepo @ 38e1509 (read-only checkout `onekey-app-monorepo-verify/src`).
BOUNDARY: malicious web content / deep links / QR / third-party server data; ordinary local user.

## Step 1-2: Skill read + triage

Read `/Users/vikas/dev/research/bugs/.opencode/skills/garak/SKILL.md` fully (digest e1ccf7aebcbdae7a in ROSTER).
garak is an LLM vulnerability scanner: it runs probes (prompt injection, jailbreak, data
leakage, toxicity) against a *model target* (local HF model or hosted API).

Triage: **MODEL-ONLY** (primary). The OneKey wallet has no LLM/AI component inside the
boundary. A grep for LLM SDK integration in `packages/shared/src` found nothing and in
`packages/kit/src` only a ChatGPT hyperlink in the developer Gallery typography story.
Secondary notes: the tool is also not installed in this environment (`python3 -c "import
garak"` -> ModuleNotFoundError) -> TOOL-MISSING, and hosted targets would need API keys
-> NEEDS-CREDS. No software was installed (static-analysis-only rule), and there is no
model under test to point garak at.

## Step 3: Static analysis with the secrets/config/race lens

Surveyed the boundary surfaces, looking for secret exposure, unsafe config trust and
races/TOCTOU that a malicious page, deep link, QR or server payload could drive:

- Desktop deep links: `apps/desktop/app/libs/deepLink.ts` + `deepLinkHandler.ts`
  (scheme allowlist, length cap, unsafe-char rejection, argv injection rejection, no raw
  URL logging, cold-start queue). `packages/kit/src/routes/config/deeplink/index.ts`
  (memoized processing, sequence counters for async swap-activity/stale results, voucher
  task dedupe, `whenAppUnlocked` gating, WC pay link validated before use).
- Native linking: `routes/config/deeplink/handler.native.ts` (Binance one-time nonce
  consumed before the generic pipeline).
- QR: `views/ScanQrCode/hooks/useParseQRCode.tsx` (capture/route-key checks after each
  await, overlay resets instead of goBack races), `packages/qr-wallet-sdk` +
  `shared/src/utils/boundedUr.ts` (bounded CBOR/UR parts, malformed frames dropped,
  oversized rejected).
- WalletConnect: `connectWalletConnectToDapp.tsx` (generation counter, single active
  progress dialog, pendingConnections accounting, entry guard in `wcPayDialogStore.ts`),
  `ServiceWalletConnect/*` (never logs the pairing URI/symKey; origin-scoped pending
  approval window).
- WC Pay: `ServiceWalletConnectPay.ts` (payment link re-validated at the background
  trust boundary, durable progress requirement, stored action results matched by index+content),
  `wcPayDialogStore.ts` (non-dismissible entry guard), `useWcPayPromptParking.ts`.
- Web content: `WebViewWebEmbed/index.tsx` (only TrackEvent/CaptureException accepted from
  embedded page; app settings object injected only into bundled first-party content -
  `remoteUrl` is dev/devSettings-only; `webViewNavigation`), `dappWebViewNavigationPolicy.ts`
  (per-navigation re-check, punycode deny, deeplink extraction).
- Extension boundary: `apps/ext/src/entry/content-script-init.ts` +
  `apps/ext/src/background/sidePanel.ts` (top-frame only, background re-checks
  `sender.url` against the keyless origin allowlist, tab/window required).
- Secrets/config: no hardcoded private keys/mnemonics/api secrets found; sensitive values
  go through SecureStorage/simpleDb split per the code; `vaults/localWallet/remoteConfig.ts`
  validates every server-supplied field independently (https-only node URLs without
  credentials, bounded integers) and fails back to built-in values.
- OAuth desktop localhost callback (`apps/desktop/app/service/oauthLocalServer/oauthLocalServer.ts`
  + `OAuthPopup.desktop.tsx`): loopback-only random port, PKCE, state and oneKeyState
  validated before code exchange; a racing injected code would settle/reject, not steal.
- Desktop cold-start deep link delivery: both `OPEN_DEEP_LINK_URL` (preload queue) and
  `EVENT_OPEN_URL` are sent once; the renderer drains the queue on registration, so a
  duplicate needs registration to interleave between the two IPC deliveries - not
  demonstrable statically and low impact (re-running a user-visible deep link action).

No reproducible candidate survived: every path checked has an explicit origin/domain or
schema check at or before the trust boundary, secrets are kept out of logs, and the
async flows use generation/sequence guards.

## Step 4: STOP check
No STOP file present before starting or between steps.

## Result
NO-SIGNAL (confidence MEDIUM: static review only; no dynamic confirmation).

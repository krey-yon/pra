# t32-r1 · P3 · round 1 · lens secrets/config/race

Target: OneKey app-monorepo @ 38e1509 (`/Users/vikas/dev/project/pra/onekey-app-monorepo-verify/src`, read-only)
Boundary: malicious web content / deep links / QR / third-party server data handled by the wallet; ordinary local user.
Date: 2026-12-22/23. Static analysis only; nothing installed or executed.

## Skill triage (pentestgpt)

- Status: **TOOL-MISSING for this round** (as an autonomous runner), methodology applied manually.
- PentestGPT is an interactive pentest agent: it needs a signed-in Claude Code / Codex CLI (or Docker flow, or LLM API key) and a *live* target to drive real tools against. This round is read-only static source review with no target process, no credentials and no install allowed, so the tool itself was not run. Its rules of engagement ("treat AI output as a lead, not proof; reproduce and confirm every finding by hand") were followed: the lead below is reported with its unverified parts called out.

## Reviewed surface (in-boundary)

- Deep link entry: `packages/kit/src/routes/config/deeplink/index.ts` (onekey-wallet:// + app.onekey.so universal links, WalletConnect URIs, wc-pay links, app-clip handoff). URL length cap, `hasUnsafeUrlChars`, origin allowlists and unlock gates are present and look deliberate.
- QR parse pipeline: `packages/kit-bg/src/services/ServiceScanQRCode/utils/parseQRCode/**` (handlers: deeplink, url, walletconnect, walletConnectPay, primeTransfer, migrate, updatePreview, featuredChangelogPreview, sendProtection, bitcoin/ethereum/solana/sui/lightning, animation/UR).
- Auto-execution in `packages/kit/src/views/ScanQrCode/hooks/useParseQRCode.tsx` (send prefill, WC pairing, wc-pay dialog, prime transfer, update/changelog previews).
- Prime Transfer server selection: `packages/kit-bg/src/services/ServicePrimeTransfer/ServicePrimeTransfer.ts` (`verifyWebSocketEndpoint`, `getWebSocketEndpoint`), `packages/kit-bg/src/dbs/simple/entity/SimpleDbEntityPrimeTransfer.ts` (persisted `serverConfig`), `packages/kit/src/views/Prime/pages/PagePrimeTransfer/**` (route params `code`/`server`, auto-connect, confirm dialog).
- wc-pay dialog entry guard: `packages/kit/src/views/WalletConnectPay/dialog/wcPayDialogStore.ts`.
- UTM/telemetry capture of deep-link URLs: `packages/shared/src/logger/utmParams.ts` (only `utm_*` keys are kept, values capped; no secret leak observed).

## Checks that came back clean

- `checkIsOneKeyDomain` compares parsed `host` against the endpoint host whitelist (no substring/suffix confusion): `packages/kit-bg/src/endpoints/index.ts:99`.
- QR handlers that act on official web URLs compare the URL-parser origin exactly against `WEB_APP_URL(_DEV/_SHORT)`.
- Universal-link routing is limited to hardcoded official hosts; `getOneKeyDeepLinkPath` requires the onekey-wallet scheme.
- Prime Transfer pairing is E2E (ECDHE + pairing code; pairing code is 59 chars, room id is derived locally and is 11 chars), so a malicious relay server does not trivially get plaintext.
- UR/animated QR decoder state is reset when the scanner opens/closes; `boundedUr` caps part count/size.
- Import re-entrancy is guarded by a task UUID with ownership checks before finalization (OK-56787 fix present).

## Candidate (LOW confidence, needs runtime verification)

**QR-supplied Prime Transfer `server` is persisted as the global transfer endpoint after one generic dialog, with the raw attacker string shown and plaintext HTTP accepted.**

Flow: QR `onekey-wallet://cross_device_transfer/?code=...&server=...` (or the TRANSFER_DEEPLINK_URL form) -> `primeTransfer` handler (`packages/kit-bg/src/services/ServiceScanQRCode/utils/parseQRCode/handlers/primeTransfer.ts:21-38`, no validation of `server`) -> navigation params -> `PagePrimeTransfer.tsx:37,170` -> `PrimeTransferHomeEnterLink.tsx:233-252`:
- the confirm dialog prints the raw `autoConnectCustomServer` string as `serverName` (line 239) - no hostname normalization, no scheme restriction, no "not official" warning; userinfo/bidi tricks are not stripped;
- on confirm `saveCustomServerConfig` calls `verifyWebSocketEndpoint` and then `simpleDb.primeTransfer.saveServerConfig` (persists globally, `SimpleDbEntityPrimeTransfer.ts:63-73`), so later transfers use the attacker-named server;
- `verifyWebSocketEndpoint` (`ServicePrimeTransfer.ts:670-746`) probes both `https://` and `http://` when the input has no scheme and accepts `http://` as `correctedUrl` (lines 717-735), so a plaintext ws endpoint can be saved; it also makes the device fetch `http(s)://<attacker-chosen>/health` (blind SSRF, incl. localhost/LAN) before any confirmation of content.
- secondary: for scheme-less *official* hosts the http probe attaches X-Onekey fingerprint headers over plaintext (lines 688-693), which the code's own comment intends to avoid for user-supplied servers.

Why LOW: E2E encryption limits confidentiality impact of a malicious relay; the user does see a confirm dialog. Unverified parts: whether the dialog is practically spoofable in the shipped UI and whether any transfer metadata/credential leaks to the custom server. Needs a runtime check on a device.

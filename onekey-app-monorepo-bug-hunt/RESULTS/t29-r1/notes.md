# t29-r1 · nebula · lens: secrets/config/race

Target: OneKey app-monorepo @ 38e1509 (read-only checkout).
Boundary: malicious web content / deep links / QR / third-party server data handled by the wallet; ordinary local user.

## Skill triage

- nebula is a Linux x86_64 desktop pentest harness (prebuilt preview) or a Tauri source build.
- Host is macOS; nebula is not installed (`command -v nebula` empty, no app bundle). Installing software is prohibited for this run.
- Verdict: **TOOL-MISSING** (terminal for this round). No skill-driven run was possible.

## Manual lens review (best-effort, no tool)

Reviewed boundary code with the secrets/config/race lens:

- Desktop deep link admission: `apps/desktop/app/libs/deepLink.ts`, `deepLinkHandler.ts`
  - scheme allowlist, 4096-char cap, control-char/quote rejection, single post-`--` argument, no raw argv/URL logging. No candidate.
- Renderer deep link router: `packages/kit/src/routes/config/deeplink/index.ts`
  - length/unsafe-char gates, WalletConnect `symKey` deliberately excluded from UTM analytics and log tests, sequence guard for swap-activity links, `whenAppUnlocked` gates before sensitive dialogs. No candidate.
- Overlay/WebView URL policy: `packages/shared/src/utils/webViewUrlSafety.ts`
  - https-only, default port, userinfo rejected, loopback/private/link-local IPv4+IPv6 blocked, download extensions blocked, IDN checked on the parsed hostname (percent-encoded punycode normalizes before the check). No candidate.
- Notification payload dispatch (third-party server data): `packages/shared/src/utils/notificationsUtils.ts`
  - WebView URLs re-validated after `{local_*}` template substitution; openInBrowser restricted to http(s); extension background fallback shares the same policy. No candidate.
- QR payload handling: `packages/shared/src/utils/boundedUr.ts`, `packages/qr-wallet-sdk/src/airGapUrUtils.ts`, `packages/kit-bg/.../parseQRCode/handlers/animation.ts`
  - CBOR walk bounds declared lengths to present bytes, depth, no indefinite/reserved lengths, no trailing bytes; UR part count/message size bounded; malformed frames dropped, oversize ends the scan. No candidate.
- Password attempt protection: `packages/kit-bg/src/services/ServicePassword/index.ts` (`verifyPasswordWithErrorProtection`, mutex), `packages/kit/src/components/Password/**`
  - counter capped and serialized where enforced; UI and bg increment paths are mutually exclusive by `enforcePasswordErrorProtection`. No candidate.
- WalletConnect secret handling: `packages/kit/src/components/WalletConnect/connectWalletConnectToDapp.tsx`, `packages/kit-bg/src/services/ServiceWalletConnect/**`
  - pairing URI shape validated, symKey never logged, extensive concurrency tests around relay/subscriptions. No candidate.
- Web-embed privileged channel: `packages/shared/src/utils/webEmbedChannelUtils.ts`, `packages/kit-bg/src/apis/backgroundApiPermissions.ts`, `packages/kit-bg/src/providers/ProviderApiPrivate.ts`
  - opaque web-embed origin only privileged with a host-set mark on native; page-forged marks are stripped by the WebView host. No candidate.
- OAuth local callback server: `apps/desktop/app/service/oauthLocalServer/oauthLocalServer.ts`
  - binds 127.0.0.1 with an ephemeral port; renderer validates `state` and `onekey_oauth_state`; error HTML is escaped.
  - Low-severity observation (not reported as a candidate): the 5-minute auto-close timer and the 1-second post-callback timer capture the module-level `oauthServer` variable rather than the server instance they were created for, so a stale timer from an earlier login attempt can close a newer server. Impact is a login DoS window, not an auth bypass (state + PKCE checks are in the renderer).

## Secrets scan

- Regex sweep for hardcoded `apiKey/secret/token` literals across `packages/` matched only synthetic values in `*.test.ts(x)` files.
- No real credentials observed in source.

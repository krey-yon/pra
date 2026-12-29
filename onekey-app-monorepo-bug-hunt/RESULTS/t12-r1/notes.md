# t12-r1 · P3 · round 1 · lens injection/deserialization

Target: OneKey app-monorepo @ 38e1509 (pinned checkout, READ-ONLY)
Skill: shannon (Keygraph pentest agent) - triage **TOOL-MISSING / NEEDS-CREDS**:
the Shannon CLI needs Docker, Node 22+, and an AI provider key; nothing was
installed (per task rules), so the engagement was executed as a manual
white-box source review in the same spirit (source-first, only provable issues).

## STOP gate
Checked before and between steps: no `STOP` file present.

## Surfaces inspected (injection / deserialization / SSRF)
- Deep links (kit routes/config/deeplink): scheme+host allowlists, 4096-byte
  cap, `hasUnsafeUrlChars` (control chars, space, `"`), strict host sets for
  universal links; query params typed via `getStringQueryParam`; market
  widget parser validates every key/value against regexes.
- Desktop protocol entry (apps/desktop/app/libs/deepLink.ts,
  openExternalUrl.ts): scheme allowlist, `--` argv separator handling, quote
  splitting rejected; `shell.openExternal` only for https/mailto (+ one pinned
  App Store link).
- OAuth localhost callback server (127.0.0.1, ephemeral port): forwards
  code/state to renderer; PKCE exchange happens in renderer. No origin check on
  the local callback (by design for redirects), low impact, no proof of exploit.
- QR parsing (kit-bg ServiceScanQRCode): UR/CBOR validated by
  `assertBoundedCbor` (depth 64, 1 MiB, no indefinite lengths, no trailing
  bytes), fountain part bounds, wallet-connect pay link domain validation.
- Notifications (shared notificationsUtils): every URL branch gated by
  `isAllowedWebViewUrl` (https only, no userinfo, port 443 only, private/
  loopback/link-local/multicast blocked incl. trailing-dot, IPv6 ranges,
  punycode/IDN rejected, download extensions rejected).
- WebView attach guard (desktop): `will-attach-webview` forces sandbox,
  contextIsolation, no nodeIntegration, strips untrusted preload, http(s) src
  only; main-window navigation trust predicate.
- WalletConnect Pay: host allowlist (`pay.walletconnect.com` + subdomains,
  https only) for both link recognition and iframe embedding; only
  frame-ancestors/X-Frame-Options stripped, and only for that host.
- Extension message handlers (fetchStream relay, sidePanel/keyless, keepAlive,
  extUI ports): sender checks (`sender.id`, `sender.tab`), origin allowlist,
  relay restricted to configured privacy-chain nodes.
- Prime Transfer QR `server` param: flows into custom-server config only after
  a confirm dialog and URL validation; QR code is a pairing/room code, no
  silent import.
- `eval`/`new Function` only in tests/harness; no `innerHTML`/
  dangerouslySetInnerHTML outside tests; SQL builders use schema-controlled
  identifiers + bound parameters.

## Result
No candidate. Every reachable boundary path inspected enforces an explicit
allowlist/bound and fails closed, and the checkout carries recent hardening
commits (e.g. #14261 desktop protocol/external URL validation). Coverage is a
sample, not the whole monorepo - absence is not proven.

## Suggested next probes
- Parser differentials: expo `Linking.parse` vs WHATWG `URL` on hostile inputs
  (backslashes, encoded `@`, IDN, `javascript:` smuggling) at every host check.
- WalletConnect session-proposal metadata (`metadata.url`) consumers that
  display or navigate to the claimed origin.
- Remaining deserialization sinks fed by third-party servers (market/NFT/
  swap payloads) with large/deep JSON.

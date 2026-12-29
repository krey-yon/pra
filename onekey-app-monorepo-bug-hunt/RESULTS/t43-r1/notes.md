# t43-r1 · round 1 · lens secrets/config/race · skill whiterabbitneo-2-5-7b

TARGET: OneKey app-monorepo @ 38e1509, pinned checkout
`/Users/vikas/dev/project/pra/onekey-app-monorepo-verify/src` (READ-ONLY).
BOUNDARY: malicious web content / deep links / QR / third-party server data handled by the
wallet; ordinary local user.
SKILL read in full: `whiterabbitneo-2-5-7b/SKILL.md` (security LLM; Apache-2.0 + usage limits).

## Skill triage
MODEL-ONLY. WhiteRabbitNeo 2.5 7B is an offline security LLM (Ollama/llama.cpp/LM Studio),
not a tool this environment can invoke; its offensive/defensive security lens is applied by
the running agent instead. No install attempted.

## Candidate (LOW confidence)
**Dapp-browser navigation guard does not treat `*.localhost` (or trailing-dot `localhost.`) as
local, unlike the sibling overlay policy.**

- Root cause: `packages/shared/src/utils/uriUtils.ts:224` in `isLocalhostOrPrivateIpParsedUrl`
  only matches the exact hostnames `localhost`, `127.0.0.1`, `::1`
  (`LOCALHOST_URL_HOSTNAMES`), plus literal IPs. `foo.localhost` and `localhost.` are neither
  in that set nor valid IPs, so they classify as *public*.
- Sink: `parseDappRedirect` (`uriUtils.ts:457-500`) returns ALLOW for any `https:` URL
  (`PROTOCOLS_SUPPORTED_TO_OPEN` includes `https:`), so `https://foo.localhost:<port>/...`
  passes. Reached from the dapp browser on native/desktop via
  `validateWebviewSrc` (`packages/kit/src/states/jotai/contexts/discovery/actions.ts:1671`)
  and `resolveDappWebViewNavigation`
  (`packages/kit/src/views/WebView/utils/dappWebViewNavigationPolicy.ts:47`), i.e. in the
  WebView that carries the inpage wallet provider.
- Why this is a real inconsistency: `packages/shared/src/utils/webViewUrlSafety.ts:76-88`
  (`isLocalAddress`, the overlay-route policy) explicitly strips trailing dots and rejects
  `lower === 'localhost' || lower.endsWith('.localhost')`, with a comment stating that
  without this normalization `https://localhost./` "would slip past every check below".
  Chromium's host resolver special-cases `localhost` and the `.localhost` TLD to loopback
  (RFC 6761), so the same bypass rationale applies to the dapp-browser guard.
- Impact caveat (why LOW): `http:` to such hosts is still denied by `parseDappRedirect`
  (http is only allowed for public literal IPs), so only an **https** loopback service is
  reachable, meaning a valid certificate for the hostname is needed (mkcert-style dev
  services, some router/admin UIs). The gap is defense-in-depth: a malicious dapp can
  navigate the wallet-bearing WebView to loopback services that the policy intends to block.
- Suggested fix/verification: normalize trailing dots and reject `.localhost` suffix in
  `isLocalhostOrPrivateIpParsedUrl` (mirroring `webViewUrlSafety.isLocalAddress`), add unit
  cases for `https://x.localhost:8443`, `https://localhost.:8443`, `https://[::ffff:127.0.0.1]`,
  and verify with a local https listener in the dapp WebView.

## Areas examined, no candidate
- Desktop deep links: `apps/desktop/app/libs/deepLink.ts`, `deepLinkHandler.ts` (scheme
  allowlist, argv quote-splitting rejection, no raw URL logging, cold-start cache drain),
  `openExternalUrl.ts` (https/mailto only + exact App Store exception). Config injection via
  argv looks closed.
- QR: `ServiceScanQRCode` handlers (`deeplink`, `walletconnect`, `ethereum`, `primeTransfer`,
  `migrate`, `updatePreview`); `boundedUr.ts` bounds CBOR/size/part-count before vendor
  decoders; `animation.ts` module-level UR decoder state is reset at scan start/end and
  message-keyed (type/seqLen/msgLen/checksum) to reject cross-message fragments.
- Air-gap QR signing sessions `ServiceQrWallet.ts`: session-id/owner/generation checks make a
  superseded scan a no-op instead of the next request's answer; cancellation races handled
  explicitly.
- WebView URL policies: `webViewUrlSafety.ts` (https-only, no userinfo, default port,
  local/private IP blocks incl. IPv4-mapped IPv6, punycode, download extensions),
  `dappWebViewNavigationPolicy.ts`, `InpageProviderIframe.tsx` (checks both event.source and
  event.origin for postMessage).
- Notifications: `notificationsUtils.ts` gates openInApp/openInDapp through
  `isAllowedWebViewUrl`; command mode limited to benign commands.
- Dapp approvals: `ServiceDApp.openModal` serializes approvals with a semaphore and binds the
  approval to a `$sourceInfo.id` callback; clipboard text kept out of logged params.
- WalletConnect pairing URIs: `symKey` never logged; pairing-code generation
  (`stringUtils.randomString`) uses `crypto.getRandomValues` with rejection sampling.
- Secrets: no hardcoded credentials found in source outside declared public client keys
  (`primeConsts.ts` comments) and documented BIP39 test vectors; committed `.env` files carry
  empty values only.

## Config/race notes
- No production-enabled insecure TLS/validation switches found; `ignore-certificate-errors`
  and `allow-insecure-localhost` are dev-server-only (`apps/desktop/app/app.ts:2798-2802`).
- Auto-lock deadline logic (`passwordUtils.ts`) is unit-tested at boundaries.

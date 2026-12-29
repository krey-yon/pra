# t17-r1 · deepteam · lens: injection/deserialization · round 1

Target: OneKeyHQ/app-monorepo @ 38e1509 (`.../onekey-app-monorepo-verify/src`, read-only)
Boundary: malicious web content / deep links / QR / third-party server data; ordinary local user.
STOP file: absent at start and at finish.

## Skill triage: MODEL-ONLY
`deepteam` (DeepTeam by Confident AI) is an LLM red-teaming Python library: it generates
adversarial prompts and scores an LLM `model_callback` (needs an LLM key, OpenAI by default).
It carries no static-analysis procedure and the wallet exposes no LLM surface to attack, so it
cannot be applied to this target; the lens work was done manually. (It also needs
OPENAI_API_KEY, so NEEDS-CREDS applies to actually running it.)

## Manual static sweep (injection/deserialization)
Checked, no candidate found:
- Code-execution sinks: `eval(` / `new Function(` / `vm.*` / `innerHTML` / `dangerouslySetInnerHTML`
  in apps+packages (excl. node_modules, tests, vendored Stripe bundle): only a static string
  `innerHTML` in ext dev-only `devToolsButton.tsx`, a jest harness `eval`, and SES-hardening
  comments. App code has no dynamic code execution sink.
- Deep link / URL entry: `packages/shared/src/utils/uriUtils.ts` (`parseUrl`, `parseDappRedirect`,
  `containsPunycode`, IP/host checks), `webViewUrlSafety.ts` (https-only, no userinfo, no
  private/loopback hosts, port 443 only, download-extension block, IDN block),
  `routes/config/deeplink/index.ts` (4096-byte cap + `hasUnsafeUrlChars`, host allowlists,
  regex-validated market/app-clip params, per-action user-visible flow).
- QR parsing: `ServiceScanQRCode/.../parseQRCode/*` handlers (bitcoin/ethereum/solana/sui/
  lightning/walletconnect/deeplink/primeTransfer/...). UR/animated-QR CBOR is pre-walked by
  `assertBoundedCbor` (`boundedUr.ts`: depth 64, 1 MiB, seq bound, definite lengths only).
  Prime-transfer `server` from QR only reaches a custom WS endpoint after an explicit
  confirm dialog; payload is E2EE with ECDHE verification.
- Notification payloads (`notificationsUtils.ts`): mode switch validates; openInApp/openInDapp
  URL passes `isAllowedWebViewUrl` before dispatch; openInBrowser restricted to http(s).
- WalletConnect: origin/verify context handling (`safeGetWalletConnectOrigin`,
  `safeGetWalletConnectVerifiedOrigin`); Pay links restricted to pay.walletconnect.com
  (`payConstant.ts`) and Solana base64 tx blobs are size-capped and consistency-checked
  (`solPayUtils.ts`, `wcPaySolanaConsistency.ts`).
- Extension: content-script bridge posts with `location.origin` targetOrigin; background bridge
  is the vendored `@onekeyfe/extension-bridge-hosted`; provider APIs origin-gated
  (`ProviderApiPrivate`, `BackgroundApiBase`). Bitrefill embed bridge is origin-pinned
  (`embed.bitrefill.com`) on injection, forwarding and handler attribution, and ends in a
  user-confirmed sign-and-send modal.
- Prototype pollution/deserialization: no lodash merge/set on untrusted data, no JSON.parse
  reviver on untrusted input (only starknet privacy BigInt reviver), explicit
  `__proto__/constructor/prototype` blocking where keys are dynamic, SES `lockdown` hardening.

## Unproven lead (not a candidate)
`webViewUrlSafety.isLocalAddress` relies on WHATWG URL host normalization for numeric/odd IPv4
forms; Hermes' URL parser is noted elsewhere in the repo as differing from V8. If Hermes does not
normalize e.g. `https://2130706433/`, a deeplink could load a loopback URL in the overlay WebView
(SSRF-ish). Requires runtime verification on Hermes; not reported as a candidate.

## Verdict
NO-SIGNAL for this round.

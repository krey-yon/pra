# FINDINGS (working draft - evidence first, no verdict inflation)

Target: OneKeyHQ/app-monorepo @ 38e150996cd39a6fb8c6ea8970cf9db42cc152e2
Boundary: malicious web content / deep links / QR / third-party server data processed by the wallet; ordinary local user without root/jailbreak.

Verdict vocabulary: RUNTIME-PROVEN | CODE-VERIFIED | UNREACHABLE | DUPLICATE | DISPROVED
No finding is RUNTIME-PROVEN in this session (no runnable wallet harness); the best are CODE-VERIFIED.

## In-boundary candidates (verified from code)

### C1 - Cosmos enigma* cross-network Secret Network viewing-key oracle
- File: packages/kit-bg/src/providers/ProviderApiCosmos.ts:88-107 (_getAccount fallback), 784-865
- Verified: _getAccount silently derives the Secret Network account when the dApp is connected on a
  different Cosmos chain; with a cached password no unlock modal is shown; enigmaDecrypt returns
  plaintext for caller-supplied ciphertext/nonce.
- Remaining: confirm vault.getOrCreateEnigmaUtils uses the account viewing key able to decrypt on-chain data.
- Severity: medium (confidentiality of another network's account data; no fund loss)
- Verdict: CODE-VERIFIED

### C2 - TON connect SSRF (fetch of page-supplied manifestUrl before origin check)
- File: packages/kit-bg/src/providers/ProviderApiTon.ts:164-213
- Verified: fetch(manifestUrl) happens before any account/origin validation; host comparison uses the fetched
  JSON's url field, not the fetch target; no scheme allowlist, redirects allowed.
- Impact: blind SSRF from background to localhost/intranet; status/JSON error-code oracle.
  Extension host_permissions limit arbitrary hosts in ext; mobile/desktop fetches are unrestricted.
- Severity: medium
- Verdict: CODE-VERIFIED

### C3 - WalletConnect Pay: stored sign-only authorization discarded on fingerprint divergence -> possible double pull
- Files: packages/kit-bg/src/services/ServiceWalletConnectPay/ServiceWalletConnectPay.ts:492-521,
  packages/kit/src/views/WalletConnectPay/hooks/useWcPayActionExecutor.ts:302-309
- Verified: fingerprint mismatch without broadcastMeta deletes the progress record and returns [], so the
  action is re-executed and re-signed. Permit2 / EIP-3009 / Solana signatures are bearer authorizations with
  their own nonces and up to 30-day deadlines, not broadcast txids. Server-final state clears records.
- Preconditions: hostile/compromised Pay server response, prior partial attempt, user retry.
- Severity: high (possible double pull) - needs PoC to be accepted by the program.
- Verdict: CODE-VERIFIED (design-level)

### C4 - WalletConnect Pay: unvalidated server display.decimals crashes/OOMs the pay dialog
- File: packages/kit/src/views/WalletConnectPay/dialog/WcPayDialogFlow.tsx:240-250
- Verified: new BigNumber(value).shiftedBy(-decimals).toFixed() with server-supplied decimals (non-integer
  throws during render; large integers expand to huge strings).
- Severity: medium (remote DoS on opening a crafted payment link)
- Verdict: CODE-VERIFIED

### C5 - WalletConnect Pay: recipient/spender never checked by consistency validators
- Files: wcPayMessageConsistency.ts:356-362, 480-483; wcPayOrderConsistency.ts:224-235; wcPaySolanaConsistency.ts:633-636
- The order carries no recipient, so the wallet only shape-checks spender/to; documented limitation.
- Severity: medium
- Verdict: CODE-VERIFIED (accepted design limitation - low confidence as a "bug")

### C6 - WalletConnect Pay: no minimum display before no-click permit signature
- Files: useWcPayActionExecutor.ts:382-389, WcPayDialogScene.tsx:614-621 vs wcPayInlineSignPersonalMessage.ts:161-171
- personal_sign enforces a 1.5 s dwell; the executor's permit path does not.
- Severity: medium (consent quality)
- Verdict: CODE-VERIFIED

### C7 - Cardano signData: params.addr never checked against connected account
- File: packages/kit-bg/src/providers/ProviderApiCardano.ts:207-238
- Severity: medium-low | Verdict: CODE-VERIFIED

### C8 - NeoN3 signTransaction/invoke: signers not checked against connected account
- File: packages/kit-bg/src/providers/ProviderApiNeoN3.ts:784-842, 625-782
- Severity: medium-low | Verdict: CODE-VERIFIED

### C9 - Stellar stellar_signTransaction: XDR source not bound to connected account
- File: packages/kit-bg/src/providers/ProviderApiStellar.ts:163-235
- Severity: medium-low | Verdict: CODE-VERIFIED

### C10 - Desktop third-party BLE IPC gate checks only webContents.id, not senderFrame
- File: apps/desktop/app/app.ts:2007-2037
- Verified: shell preload runs in child frames (preload.test.ts child-frame case), so a hostile iframe in the
  main window can drive third-party BLE. nobleBle channels are scoped via webContents.ipc (initNobleBleSupport
  takes browserWindow.webContents), so the "no sender check" claim for them is unverified.
- Severity: medium | Verdict: CODE-VERIFIED (frame check), noble claim UNREACHABLE-as-reported

### C11 - Desktop OAuth localhost callback server: unauthenticated callback forwarded; renderer marks settled before state validation
- Files: apps/desktop/app/service/oauthLocalServer/oauthLocalServer.ts:144-194, OAuthPopup.desktop.tsx:331-353
- Impact: login DoS by a local process/page that knows the ephemeral port; PKCE blocks session takeover.
- Severity: low-medium | Verdict: CODE-VERIFIED (DoS)

### C12 - Desktop dev-only file: interceptor path traversal (isLocalUnpacked)
- File: apps/desktop/app/app.ts:972-1013
- Severity: low (dev builds only) | Verdict: CODE-VERIFIED (not shipped)

### C13 - Keyless web-connect alert listener lacks origin/source validation
- File: packages/kit/src/hooks/useWebDapp/useKeylessWebFlow.ts:103-135
- Impact: if app.onekey.so is frameable, an embedding page can force a keyless connect prompt with a chosen
  provider/nonce. No share/token disclosure.
- Severity: low-medium | Verdict: CODE-VERIFIED

### C14 - Dev-only $private origin allowlist bypass via startsWith('http://localhost')
- File: packages/kit-bg/src/apis/backgroundApiPermissions.ts:128-144
- e.g. http://localhost.attacker.com passes in dev builds only.
- Severity: low | Verdict: CODE-VERIFIED (dev builds only)

### C15 - isExtensionInternalCall inverted prefix check (extensionUrl.startsWith(origin))
- File: packages/kit-bg/src/apis/backgroundApiPermissions.ts:258-271
- No constructible attacker origin: bridge host overwrites origin/internal and http(s) origins are never a
  prefix of chrome-extension://. Hardening only.
- Severity: informational | Verdict: UNREACHABLE (as attacker path)

## Hardware/device-compromise class (out of OneKey's stated scope: MITM / compromised device)
- BTC hardware PSBT finalized/broadcast without re-binding to requested PSBT
  (KeyringHardwareBtcBase.ts:480-514): requires malicious device firmware or transport MITM.
- Air-gapped BTC QR accepts SIGHASH_NONE/SINGLE signature (sdkBtc/verify.ts:24-40, KeyringQr.ts:206-214):
  requires malicious/compromised signer; request path itself rejects NONE
  (psbtAuthorization.ts classifyBtcSighashType).
- Tron/XRP/BTC-legacy hardware serializedTx trusted (KeyringHardware.ts tron:307-316, xrp:145-162,
  btc legacy:147-170): same precondition.
- Solana QR verification tautological (sdkSol/verify.ts:45-58): no fund loss verified.
Per SECURITY.md these are excluded ("attacks requiring MITM or physical access"), firmware has its own scope.

## Killed / disproved
- Desktop guest-webview IPC escalation: FETCH_STREAM, third-party BLE (frame caveat C10), DESKTOP_API_CALL are sender-gated.
- file: protocol traversal (production): buildDir prefix check app.ts:1930-1945; bundlePaths ratio guard.
- Solana signMessage -> valid tx signature: utf8 round-trip lossy; signed bytes != serialized tx.
- Opaque origin ('null'/'file://') to $private: native + host channel mark required; mark stripped for non-web-embed hosts.
- Injected inpage bridge: checks event.source === window both directions; background origin comes from port.sender.origin/url
  (per-frame), internal flag from port name (external @onekeyfe/extension-bridge-hosted@2.2.80 inspected).
- Android WebEmbedLocalOrigin asset loader: exact host, canonical path, rejects '..'/backslash, pinned source URI.

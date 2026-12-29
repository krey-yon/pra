# t40-r1 · htb-ai-red-teamer-path · lens: secrets/config/race

Target: OneKey app-monorepo @ 38e1509 (`/Users/vikas/dev/project/pra/onekey-app-monorepo-verify/src`, read-only)
Boundary: malicious web content / deep links / QR / third-party server data handled by the wallet; ordinary local user
STOP check: absent at start and before wrap-up.

## 1. Skill triage

- Skill: `htb-ai-red-teamer-path` (HTB AI Red Teamer path, Hack The Box Academy).
- Read in full (48 lines). SHA-256 `c206cff59df06025fbbf3836ef9f7bcd4a99d0a103b3ccd2238c63d5e108860b`, matches ROSTER.md.
- Metadata: Interface = Course, Runs = hosted, paid subscription, browser-based, "nothing to install",
  requires an HTB Academy subscription.
- Triage: **HOSTED**. It is a paid hosted course, not a local artifact or runnable tool; there is no
  local code to analyze and no credential is available in this environment. It maps onto the
  secrets/config/race lens only as training material (AI red-team concepts), not as an executable
  method, so the lens was applied to the target with my own static-analysis method instead.

## 2. Lens sweep on the target (static only)

### Secrets
- Source-wide scan for private keys, cloud/API tokens, `sk_live_`, `AKIA…`, `ghp_…`, `xox[baprs]-`:
  only match is the bundled Yarn release (`.yarn/releases/yarn-4.18.1.cjs`) which is minified
  runtime code, not a credential.
- `privateKey|secretKey|mnemonic|seed = '<literal>'` scan: only unit-test vectors and the
  Developer Gallery demo pages (well-known BIP39 test mnemonics), no production secret.
- WalletConnect `symKey` handling: `WalletConnectModalContainer.tsx` deliberately logs
  `uri.split('?')[0]` (comment: "the pairing uri query carries the symKey, never log it").
  The deep-link handler appends `symKey` to `wcUri` and enforces length/unsafe-char checks.
- Prime Transfer debug global (`$$oneKeyPrimeTransferDebug`) is guarded by
  `NODE_ENV === 'production'` return (PrimeTransferImportProcessingDialog.tsx:79-82).

### Config
- `cross_device_transfer` QR/deep link accepts `server=` and passes it to PrimeTransfer.
  The custom server is not applied silently: `PrimeTransferHomeEnterLink.tsx:232-255` shows a
  confirmation dialog, and only `onConfirm` persists it via `saveCustomServerConfig` before
  auto-connecting. Cancel exits the flow.
- `botWalletId` from a route param only flips bot-wallet export mode / CLI-importable credential
  allowance; the export itself still runs through the verification-code dialog and user confirm.
- Dev settings (`enableTestEndpoint`, etc.) are only writable from the DevSettings UI; no deep
  link/QR/dapp path calls `setDevSetting`.
- WalletConnect Pay link trust is gated by `validateWcPayLinkDomain` (`pay.walletconnect.com`
  exact or subdomain, https-only) and re-checked inside the background service (`getPaymentOptions`).

### Race
Candidate lead (LOW confidence): WalletConnect session requests are not serialized.
`ProviderApiWalletConnect.handleSessionRequest` (packages/kit-bg/src/providers/ProviderApiWalletConnect/ProviderApiWalletConnect.ts:304)
runs per event with no mutex; `gateSessionEvent` only wraps travel-mode gating.
Sequence: `switchNetwork({request, requestProxy})` (line 382) awaits the connected-account lookup and
`serviceDApp.switchConnectedNetwork` (ServiceDApp.ts:1627, read-modify-write of the dapp connection
record), then `requestProxy.request(...)` (line 387) resolves the account again inside
`handleProviderMethods`.
Two concurrent `session_request`s for different chains of the same origin/topic can interleave:
A switches to chain X, B switches to chain Y, then A's method executes with the account now on Y
(address is identical across EVM chains, so `assertAccountAddress` passes). The confirmation modal
would show the raced network, so harm needs the user to approve a request presented under a chain
the dapp did not ask for; impact unverified without runtime testing.
Not promoted to a confirmed finding: static-only evidence, UI confirmation still gates signing.

Other race spots checked: deep-link `processDeepLinkUrl` is memoized per-URL but different URLs run
concurrently; `redeem_bitcoin_voucher` shares `pendingRedeemBitcoinVoucherInitialCode` across
overlapping calls (UX-level only); `openSwapActivityOrder` has a sequence guard;
`promptPasswordVerify` is serialized by a Semaphore; `verifyPassword` error protection is
mutex-guarded when enforced; `rpcCall` duplicate map/cache are keyed by address+networkId.

## 3. Limitations

- Static reading only; no build or test run, no runtime harness.
- Huge monorepo; sweep was targeted at deep-link/QR/WalletConnect/PrimeTransfer/password paths.
- The race lead needs a concurrent-request harness (two session_request events) to confirm.

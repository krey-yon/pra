# t41-r1 · lily-cybersecurity-7b · P3 · lens authz/trust-boundary

Target: OneKey app-monorepo @ 38e1509 (`/Users/vikas/dev/project/pra/onekey-app-monorepo-verify/src`, read-only)
Boundary: malicious web content / deep links / QR / third-party server data handled by the wallet; ordinary local user.

## Skill triage
- Read `/Users/vikas/dev/research/bugs/.opencode/skills/lily-cybersecurity-7b/SKILL.md` in full (security LLM, Model interface, local).
- Triage: **MODEL-ONLY** -> used as a lens (per instructions: security LLM -> lens). No checklist beyond its
  rules of engagement (scope first, no invented findings, treat model output as a lead, verify by hand).
- No model was installed/queried; static analysis done by the agent under the authz lens.
- STOP file absent at start, between steps and before write.

## Surfaces reviewed (manual, source only)
- Deep link pipeline `packages/kit/src/routes/config/deeplink/index.ts`: URL length cap 4096 + `hasUnsafeUrlChars`,
  exact universal-link host sets, WC uri caps, `cross_device_transfer` is TODO-only, `prime_purchase_complete`
  is a hint only (RevenueCat re-check), `preview_featured_changelog` is a read-only ops preview.
- Deeplink sub-handlers: `referralLandingLink.ts` (https-only, exact/`.host` suffix match, code regex),
  `marketWidgetLink.ts` (travel-mode gate, unlock gate), `binanceConnectDeepLink.ts` (host-only, nonce never
  logged), `binanceDepositReturn.ts` (bg decides if a session waits for the nonce), `primeSubscriptionExtHandoff.ts`
  (typed allowlists for period/feature/currency/fallback).
- QR parse `packages/kit-bg/src/services/ServiceScanQRCode/utils/parseQRCode/*`: `deeplink.ts` only admits
  `onekey-wallet`, `useParseQRCode.tsx` has no generic DEEPLINK execution case; `migrate` type is parsed but
  unconsumed; `walletConnectPay.ts` domain-filtered; `primeTransfer.ts` `server` param only reaches
  `PrimeTransferHomeEnterLink.tsx:232` behind an explicit confirm dialog before it is saved as a custom server.
- Dapp providers (web content trust boundary): `ProviderApiBase.handleMethods` requires origin + connected
  account; `ProviderApiEthereum` asserts `from` against the connected account for
  `eth_sendTransaction/eth_sign/personal_sign/signTypedData*`; `ProviderApiSolana.assertTransactionAccount`
  requires the connected account among required signers; `ProviderApiBtc` `assertPsbtSigningAccount` +
  sign-policy + change classification.
- `$private` provider allowlist `backgroundApiPermissions.ts:153-190`: origin allowlist and per-method allowlist;
  `BackgroundApiBase.ts:1042-1117`: origin required, `$private` gated by `isProviderApiPrivateOriginDenied`,
  page-sent WalletConnect context stripped (`stripWalletConnectContextFromPageRequest`).
- Discovery message handler `useDiscoveryMessageHandler.ts`: Bitrefill bridge only, exact embed origin
  (`bitrefillHandler.ts:12`), bridge script filters `e.origin`; final sign-and-send modal still user-confirmed.
- Clipboard permission modal (`ClipboardPermissionModal.tsx`): shows requesting origin + risk detection, user checkbox.
- WalletConnect request proxy `WalletConnectRequestProxy.ts`: session-derived origin/topic/verifyContext only.
- Third-party data checks: `useRiskDetection.ts:103` backend result must match origin; `ServiceHyperliquidReferral.ts:287`
  origin check only gates a promotion checkbox.
- Live-activity deeplink `resolveOrderForDeepLink` (`ServiceLiveActivity/index.ts:1171`): mock branch is dev-only.

## Decision
NO-SIGNAL. No authz/trust-boundary candidate distinct from the known findings (TON manifest SSRF, keyless web
listener). Residual risk: wallet account-binding semantics are not modelled by generic scanners; the
`$private` per-method allowlist is a growing attack surface (dead entries `wallet_scanQrcode`,
`wallet_connectToWalletConnect` have no handler today) and would deserve review whenever a handler is added.

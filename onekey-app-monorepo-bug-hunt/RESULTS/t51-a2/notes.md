# t51-a2 · Algorand rekey/close hidden behind 0-ALGO self transfer

Target: OneKey app-monorepo @ 38e1509 (pinned checkout, read-only).
Round 1, role ATTACKER (independent reproduction). Own target only, synthetic data.

## Verdict

CANDIDATE confirmed by independent reproduction (HIGH confidence, static + unit repro).

## Root cause

- `packages/kit-bg/src/vaults/impls/algo/Vault.ts:306-335` (`_decodeAlgoTx`, `pay` branch)
  builds the displayed action only from `nativeTx.amt` and `nativeTx.rcv`:
  - line 313: `const amount = nativeTx.amt?.toString() || '0';`
  - line 315: `const to = sdkAlgo.encodeAddress(nativeTx.rcv!);`
  `nativeTx.rekey` (rekeyTo) and `nativeTx.close` (closeRemainderTo) are never read.
  `extraInfo` (Vault.ts:282-285) carries only `note` and `groupId`. A grep for
  `rekey|closeRemainder` under `packages/kit-bg/src/vaults/impls/algo` returns nothing.
- `packages/kit-bg/src/providers/ProviderApiAlgo.ts:120-130` (`algo_signTxn`)
  only asserts the transaction sender matches the connected account
  (`tx.authAddr ?? encodeAddress(transaction.from.publicKey)`); it does not inspect
  `rekey`/`close`. A malicious dApp sets sender = victim, so the check passes.
- `packages/core/src/chains/algo/CoreChainSoftware.ts:43-57` (`_signAlgoTx`)
  re-encodes the full decoded object (`transaction.get_obj_for_encoding()`) and signs
  `transaction.bytesToSign()`, so `rekey`/`close` ARE part of the signed bytes.

Net effect: the confirm screen shows "0 ALGO, from victim to victim" while the
signature commits to handing account control (rekey) or sweeping the whole balance
(closeRemainderTo) to an attacker address.

## Independent reproduction

`Vault.rekeyDisplay.t51a2.test.ts` (temporary; archived here, deleted from the tree):
- builds a real algosdk payment via `Transaction.from_obj_for_encoding` with
  amt=0 (dropped by algosdk, like a real tx), rcv = victim, and rekey/close = attacker,
  then base64 `toByte()` exactly like a dApp request;
- calls the real `Vault.buildDecodedTx` on `Object.create(Vault.prototype)` with
  `backgroundApi.serviceToken.getNativeToken`, `buildTxTransferAssetAction` and
  `getAccountAddress` stubbed (networkId `algo--4160`);
- asserts (a) displayed action = ASSET_TRANSFER, amount `0`, to/from victim;
  (b) attacker address absent from `decodedTx.actions` and `decodedTx.extraInfo`;
  (c) decoded tx carries `rekey`/`close` = attacker; plus sender check passes and
  `bytesToSign()` still contains `rekey = attacker`.

Result: 3/3 pass (`jest.log`). Run:
`yarn jest --config jest.t51a2.config.js packages/kit-bg/src/vaults/impls/algo/Vault.rekeyDisplay.t51a2.test.ts --coverage=false`
(jest.t51a2.config.js = repo config + algosdk in transformIgnorePatterns, default reporters)

## Notes / residual

- `nativeTx.amt` is optional: 0-amount payments are encoded without `amt`, so the
  display code's `|| '0'` is exactly the "harmless" value.
- rekey can ride on any tx type; `_decodeAlgoTx` only handles `pay`/`axfer`, so other
  types fall to UNKNOWN (still no rekey/close disclosure).
- No runtime/dApp capture used; reproduction is static decode + real Vault method.

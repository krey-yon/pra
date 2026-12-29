# t50-a1 · Algorand dApp rekey/close hidden behind 0-ALGO self transfer

Target: OneKey app-monorepo @ 38e1509, pinned checkout `onekey-app-monorepo-verify/src` (read-only).
Role: DEFENDER (kill attempt). Verdict: **SURVIVES** (no control found in-repo).

## 1) Precheck that rejects rekey/close on dApp txs? NO

- `VaultBase.precheckUnsignedTx` is a no-op that returns `true`
  (`packages/kit-bg/src/vaults/base/VaultBase.ts:718-725`).
  Algo `Vault.ts` does **not** override it: overrides exist only for dot, lightning,
  btc, ton, zcash (`grep precheckUnsignedTx(` over kit-bg).
- `ProviderApiAlgo.algo_signTxn` (`packages/kit-bg/src/providers/ProviderApiAlgo.ts:99-149`)
  only decodes each txn and asserts the account address against
  `tx.authAddr ?? encodeAddress(transaction.from.publicKey)` (lines 120-130).
  `assertAccountAddress` compares addresses only (`ProviderApiBase.ts:101-121`).
  A rekey/close payment has `from == victim`, so the check passes; neither `rekey`
  nor `close` is inspected anywhere in the provider.
- No `closeRemainderTo`/`reKeyTo`/`rekey` handling exists in app source outside
  tests (`grep` over kit/kit-bg/shared/core-algo: only a test file and `aclose`).
- Algo settings even allow zero-amount native transfers
  (`packages/kit-bg/src/vaults/impls/algo/settings.ts:46` `transferZeroNativeTokenEnabled: true`).

## 2) Confirm UI reveals rekey/close? NO

- `Vault._decodeAlgoTx` (`packages/kit-bg/src/vaults/impls/algo/Vault.ts:292-401`):
  - `pay` branch (306-335) renders only `amt` and `rcv`: `amount = nativeTx.amt?.toString() || '0'`,
    `to = encodeAddress(nativeTx.rcv!)`. `nativeTx.rekey` / `nativeTx.close` are ignored.
  - `axfer` branch reads `aclose` only to size an asset opt-out display (366-376).
  - A 0-ALGO payment to self therefore becomes an ASSET_TRANSFER send of `0`
    from victim to victim (`buildTxTransferAssetAction`, `VaultBase.ts:1260-1342`;
    direction is OUT for from==account, `shared/src/utils/txActionUtils.ts:41-62`).
- `buildDecodedTx` extraInfo is note/groupId only (`Vault.ts:282-285`);
  `IDecodedTxExtraAlgo` has just `note` (`packages/core/src/chains/algo/types.ts`);
  `ExtraInfoAlgo/index.tsx` renders only Memo/Tag/Note.
- Raw-data viewer is **not even available** for Algo: it is gated by
  `hasTxData = vaultSettings.canEditData || decodedTxs.some(tx => tx.showRawTxOnConfirm)`
  (`SignatureConfirmAdvanced/TxAdvancedSettings.tsx:208-212`, hidden at 362-364;
  new layout row gate `TxAdvancedSettings.tsx:435-447`, rendered from
  `TxConfirm.tsx:1320-1323` / 1262). `canEditData: true` exists only in
  `vaults/impls/evm/settings.ts:576`; `showRawTxOnConfirm` is set only by
  `vaults/impls/sui/Vault.ts:445-467`. Algo settings (`algo/settings.ts:22-68`)
  set neither.
- `TxConfirmDetails` renders only `decodedTx.txDisplay.components`
  (`SignatureConfirmDetails/TxConfirmDetails.tsx:63-149`), i.e. the 0-ALGO self row.

## 3) Server display override (ServiceSignatureConfirm)

- `buildDecodedTx` always attempts `parseTransaction` for a single non-custom,
  non-privacy tx (`packages/kit-bg/src/services/ServiceSignatureConfirm.ts:490-545`);
  Algo passes `encodedTx` through unchanged (`VaultBase.buildParseTransactionParams`,
  `VaultBase.ts:770-780`; Algo does not override).
- If the server returns `display`, it replaces the local component list
  (`ServiceSignatureConfirm.ts:680-688`), unless a force-local condition matches
  (rebase/permit2/TON/BTC PSBT/vault-local); none is Algo.
- Whether the server parses Algo, and whether it flags `rekey`/`close`, is
  server-side and **not verifiable in this repo**. On any parse failure/absence
  the local (hiding) display is used (`542-545`, `689-795`). The local
  `ExtraInfoAlgo` note row is not overridden by the server display.

## 4) Signing: full bytes, dangerous fields preserved

- `CoreChainSoftware._signAlgoTx` (`packages/core/src/chains/algo/CoreChainSoftware.ts:36-62`)
  decodes the full base64 txn, rebuilds via `Transaction.from_obj_for_encoding`,
  signs `transaction.bytesToSign()` and returns `{sig, txn}` of the same
  transaction object: `rekey`/`close` are committed to by the signature.
- `KeyringHd.signTransaction` delegates to core (`impls/algo/KeyringHd.ts:32-36`);
  `attachFeeInfoToDAppEncodedTx` returns the tx unchanged (`Vault.ts:489-498`);
  `_updateNativeTokenAmount` only changes `amt` and spreads all other fields
  (`Vault.ts:437-455`).

## Related gap strengthening the finding

The UI already has an account-handover warning channel:
`decodedTx.handsOverAccount` feeds `securityCheckModel.ts:844-849, 940, 1084`.
Solana and Tron populate it (`sol/Vault.ts:1823`, `tron/Vault.ts:956`);
Algorand never sets it.

## Notes / caveats

- `packages/kit-bg/src/vaults/impls/algo/Vault.rekeyDisplay.t51a2.test.ts` is an
  **untracked** file written by another agent in this shared checkout
  (`git status: ??`), not upstream code; it was not used as authority here.
- Site-level / server-level security warnings may still appear at runtime, but
  they cannot name the rekey/close target: nothing in the signed payload's
  dangerous fields reaches the UI, and the raw data view is gated off.

## Verdict

No control in-repo rejects, displays, or strips `rekey`/`close` on Algorand
dApp payments; the signed bytes keep them. Candidate **SURVIVES**.

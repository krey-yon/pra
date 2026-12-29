# t55-v1 · Cardano dApp signTx hides collateral / withdrawal / certificate

State: **CANDIDATE (confirmed by test)** · Confidence: **HIGH** for "display ignores those body fields"; collateral-return-to-attacker is a real theft primitive on script failure.

## What was proven (jest, real code paths)

Test: `t55.temp.test.ts.saved` (run from `packages/kit-bg/src/vaults/impls/ada/__tests__/`, deleted after the run).
It uses the **real** `dAppUtils.convertCborTxToEncodeTx` (cardano-coin-selection-asmjs, CJS build) and the **real** `Vault.buildDecodedTx` on a `new Vault({ isChainOnly: true, ... })` instance (only `getNetwork`/`getAccount`/`serviceToken.getToken` stubbed). CSL nodejs builds the tx body.

Body (both cases): 1 user input (10 ADA), output[0] 2 ADA to a merchant, output[1] 8.83 ADA change to the user, fee 0.17 ADA, **collateral input** = second user UTXO (5 ADA), **collateral return 4.8 ADA to a DISTINCT attacker address**, total_collateral 0.2 ADA, plus case A: **withdrawal 1 ADA from the user's reward address**, case B: **stake registration of the attacker's stake key**.

Assertions that passed:
- `encodedTx.inputs` = only body.inputs; `encodedTx.outputs` = only body.outputs (attacker address absent); `encodedTx` has no collateral/withdrawal key.
- `encodedTx.tx.body` === full body CBOR hex; parsing it back gives `collateral().len()===1`, `collateral_return().address().to_bech32()===attacker`, `withdrawals().len()===1` / `certs().len()===1`.
- `buildDecodedTx` → exactly one `ASSET_TRANSFER` action, one send: 2 ADA to the merchant; `to` = merchant; `nativeAmountValue` = `2000000`; `totalFeeInNative` = `0.17`; no `INTERNAL_STAKE` action even in the certificate case.
- The entire display projection contains neither the attacker address (bech32 or hex), the attacker stake hash, the user's reward address, nor the words collateral/withdraw/certificate.

So the confirmation UI shows "2 ADA to merchant + 0.17 ADA fee" while the user signs a body that also moves 5 ADA of collateral (4.8 ADA back to the attacker on script failure), withdraws the user's rewards, or registers the attacker's stake key.

## Exact code references (pinned 38e1509)

Conversion (`node_modules/@onekeyfe/cardano-coin-selection-asmjs/lib/esm/utils/onekey/dapp.js`, `convertCborTxToEncodeTx`):
- L73 `const body = tx.body();`
- L75-76 fee / totalFeeInNative
- L78-132 certificates: only StakeRegistration/Deregistration/Delegation are read into `staking`
- L138-151 inputs: only `body.inputs()`
- L152-209 outputs: only `body.outputs()`
- L222-242 encodedTx: `{inputs, outputs, fee, totalSpent, totalFeeInNative, transferInfo, tx:{body: raw_body, hash, size, rawTxHex}, signOnly, staking}`
- No read of `collateral()`, `collateral_return()`, `total_collateral()`, `withdrawals()`, `mint`, `required_signers`, `auxiliary_data`.
- `grep -in "collateral|withdrawal"` on this file: **no matches**.

Provider (`packages/kit-bg/src/providers/ProviderApiCardano.ts`):
- L191-195 `signTx` → `vault.buildTxCborToEncodeTx({txHex: params.tx, isSignOnly: true, partialSign})`
- L196-204 opens the sign-and-send modal with that encodedTx and returns `result.rawTx`

Vault (`packages/kit-bg/src/vaults/impls/ada/Vault.ts`):
- L718-771 `buildTxCborToEncodeTx` → `CardanoApi.dAppConvertCborTxToEncodeTx(...)`
- L219-220 `buildDecodedTx` destructures only `{inputs, outputs}` from encodedTx
- L230-242 `utxoFrom` from `inputs`; L244-255 `utxoTo` from `outputs.filter(!isChange)`
- L259-262 `isStakingTx` from `encodedTx.staking` is used only for the `toAddress` fallback
- L274 `nativeAmountMap = this._getOutputAmount(outputs, ...)` (first non-change output only)
- L278 staking UI branch requires `unsignedTx.stakingInfo` (set only by the internal staking flow, not from `encodedTx.staking`)
- L344 `for (const output of outputs.filter((o) => !o.isChange))`
- L395-407 the single `ASSET_TRANSFER` action
- L410-426 returned decodedTx: fee from `encodedTx.totalFeeInNative`
- `grep -in "collateral|withdrawal"` on Vault.ts: **no matches**.

Signed bytes (`packages/core/src/chains/ada/CoreChainSoftware.ts`):
- L126-134 `CardanoApi.signTransaction(encodedTx.tx.body, ...)` → the **whole body** (as stored at dapp.js L235) is what gets signed; the dapp then submits it (ProviderApiCardano.submitTx L240-256).

## Run

`yarn jest packages/kit-bg/src/vaults/impls/ada/__tests__/t55.temp.test.ts --config jest.t55.config.js --reporters=default`
(temp config only maps the asmjs CSL imports to the nodejs builds; log: `jest.log`)

Result: 2 passed.

## Limitations / next

- Synthetic body; the dapp path was not driven through the full UI modal. `ServiceSignatureConfirm.buildDecodedTx` may replace the display with the server parser (`parseTransaction`) when it recognizes the tx; on Cardano the local decode above is the fallback and the encodedTx fields it sees are the same.
- Next probe: submit a real preprod tx whose collateral return points at a non-owner address and observe the confirmation screen + whether the stake key hash / reward withdrawal appear anywhere in `txDisplay`.
- Temp files removed; checkout left clean (`git status --porcelain` empty).

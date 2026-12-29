# t56-v2 · Cardano dApp signTx hides collateral / certs / withdrawals

Target: OneKey app-monorepo @ 38e1509, pinned checkout `onekey-app-monorepo-verify/src` (read-only).
Boundary: malicious Cardano dApp connected to a Cardano account; ordinary user.
Verdict: **SURVIVES** (defender kill attempts failed).

## What the user is shown

- `packages/kit-bg/src/vaults/impls/ada/Vault.ts:215-428` `buildDecodedTx`:
  - inputs → `utxoFrom` only for `encodedTx.inputs` (regular inputs), all tagged `isMine: true` (lines 226-237).
  - outputs → `sends` for non-change outputs (lines 239-247, 340-395).
  - fee → `totalFeeInNative`.
  - staking UI only when `unsignedTx.stakingInfo` is set (line 278) — that field is the *internal staking page* payload, never set from `encodedTx.staking`.
- `Vault.ts:429-450` `buildUnsignedTx` for dApp txs returns `{encodedTx, transfersInfo, txSize}` only. It never maps `encodedTx.staking` → `unsignedTx.stakingInfo`.
- `encodedTx.staking` is read in exactly one display-adjacent place: `Vault.ts:259` (`isStakingTx`, used only to pick `toAddress` fallback). So certificates parsed by the SDK never reach the confirm screen.
- `packages/core/src/chains/ada/types.ts:70-91`: `IEncodedTxAda` has no collateral / collateral-return / total-collateral / withdrawals fields; `staking` carries only certificates.
- No Cardano-specific UI in `packages/kit/src/views/SignatureConfirm` (grep for cardano/ada/collateral returns nothing chain-specific; "collateral" hits are DeFi lending only).
- Raw-data viewer is unavailable for ADA: `TxAdvancedSettings.tsx:208-211` `hasTxData = canEditData || showRawTxOnConfirm`; `canEditData` is set only by EVM (`packages/kit-bg/src/vaults/impls/evm/settings.ts`) and `showRawTxOnConfirm` only by Sui (`packages/kit-bg/src/vaults/impls/sui/Vault.ts:467`). So the user cannot even read the CBOR/JSON there.

## What is signed

- `packages/kit-bg/src/providers/ProviderApiCardano.ts:179-207` `signTx`: accepts `params.tx` as-is, no inspection, no rejection of collateral/certs/withdrawals, then `openSignAndSendTransactionModal({encodedTx, signOnly: true})`.
- `Vault.ts:718-771` `buildTxCborToEncodeTx` → SDK `dAppConvertCborTxToEncodeTx` (`Vault.ts:755`; wired at `packages/core/src/chains/ada/sdkAda/sdk/adaWebSdk.ts:17`).
- `packages/core/src/chains/ada/CoreChainSoftware.ts:126-127`: `CardanoApi.signTransaction(encodedTx.tx.body, …)`; `encodedTx.tx.body = tx.raw_body()` from the SDK, i.e. the **whole body**, hidden fields included. The witness is made over the body hash.

## SDK behaviour (pinned dep @onekeyfe/cardano-coin-selection-asmjs@1.1.13, .yarn/cache zip; paths below are lib/esm/utils/onekey)

- `dapp.js:60` `convertCborTxToEncodeTx`:
  - `dapp.js:140-152` loops only `body.inputs()`; collateral inputs (`body.collateral()`) are never read.
  - `dapp.js:80-135` parses only cert kinds 0/1/2 into `stakingInfo` → `encodedTx.staking`; withdrawals (`body.withdrawals()`), collateral return and total collateral are never read.
  - `dapp.js:154-186` outputs only `body.outputs()`; collateral return is not an output.
  - No guard rejects a tx that carries collateral/certs/withdrawals.
- `signTx.js:5-31` `signTransaction`: builds the tx from the body, computes `keyHashes`, and `signTx` adds a witness per required hash.
- `signTx.js:82-148` `getKeyHashes` pushes the stake key hash from certificates (kinds 1/2/3/4/6, lines 85-133) and from withdrawals (lines 136-148).
- `signTx.js:42-49`: if a required hash equals `stakeKeyHash`, the **stake key witness is produced automatically**. So a dApp delegation cert or a reward withdrawal for the user's stake credential is authorized with zero UI.
- `signTx.js:178-190`: collateral key hashes are an explicit TODO (commented out). The payment key is still a signer because of the regular user input, which is what lets a collateral input be spent.

## Server display (question 3)

- `packages/kit-bg/src/services/ServiceSignatureConfirm.ts:681-688`: for a Cardano dApp tx (no `stakingInfo`/`swapInfo`) `decodedTx.txDisplay = parsedTx.display` replaces the local components.
- The parse is a remote call to `/wallet/v1/account/parse-transaction` (`ServiceSignatureConfirm.ts:955-968`). The server's Cardano coverage/content is **not verifiable in-repo** (no Cardano parser, fixtures or tests; `ServiceSignatureConfirm.test.ts` has none). This cannot kill the finding: the in-repo fallback (`convertDecodedTxActionsToSignatureConfirmTxDisplayComponents`) only shows sends, and nothing in-repo renders collateral/certs/withdrawals.

## Real loss (question 4)

- Collateral is consumed only when phase-2 script validation fails (or the tx is submitted with `is_valid=false`, which is outside the signed body hash) — both controlled by the malicious dApp. The collateral input must be a VKey UTXO spendable by the signing key; the OneKey account uses payment key 0/0 for its address and change address, so it is one of the user's UTXOs, and `getUtxos` (`ProviderApiCardano.ts:120-130`) hands them all to the dApp. The dApp sets `total_collateral` and `collateral_return` (can pay itself). Loss up to the full collateral UTXO.
- Certificates: a delegation to the attacker's pool silently redirects all future staking rewards; registration costs the 2 ADA deposit (also not displayed).
- Withdrawals: the user's reward balance is pulled into the tx and auto-authorized by the stake key; destinations appear only as ordinary outputs.

## Kill attempts and outcome

1. UI shows certs/collateral via staking components → FAILED (only `unsignedTx.stakingInfo`, never set for dApps).
2. dApp path rejects such txs → FAILED (no check in ProviderApiCardano.signTx or dapp.js).
3. Server display covers it → unverifiable in-repo; not a kill, and the local fallback still hides it.
4. Stake key not available → FAILED (auto-signed from cert/withdrawal key hashes).
5. Collateral not the user's → FAILED for the loss claim (must be user-key-spendable; dApp receives the UTXO list).

Confidence: HIGH on the display gap and signing coverage; MEDIUM-HIGH on maximum collateral loss (depends on the chosen UTXO and script failure).

Note: `packages/kit-bg/src/vaults/impls/ada/__tests__/t55.temp.test.ts` (leftover from an earlier run) encodes the same expectations; not executed here to keep the checkout read-only.

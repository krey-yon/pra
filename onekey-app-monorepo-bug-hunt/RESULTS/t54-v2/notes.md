# t54-v2 · Tron TriggerSmartContract: call_value + token-transfer calldata displays only the token transfer

Target: OneKey app-monorepo @ 38e1509 (`onekey-app-monorepo-verify/src`, read-only)
Role: DEFENDER (kill attempt) · Boundary: malicious dApp → Tron account, ordinary user

## Verdict: SURVIVES (no exact control found on the ordinary-user app path)

## 1) Does the Tron confirmation page show call_value anywhere else?

No display site reads `call_value` for Tron. `grep -rn 'call_value|callValue' packages/kit/src packages/shared`
returns nothing.

- `packages/kit-bg/src/vaults/impls/tron/Vault.ts:1045-1133` `_buildTxActionFromContract` destructures only
  `contract_address`, `data`, `owner_address` (1050-1055). `call_value` is never read. The `transfer(address,uint256)`
  selector branch (1073-1099) builds a pure TRC-20 `ASSET_TRANSFER` action from calldata.
- `Vault.ts:911-919` `buildDecodedTx`: TriggerSmartContract → only that function; no native-value action.
- Contrast EVM: `packages/kit-bg/src/vaults/impls/evm/Vault.ts:356-364` adds an `extraNativeTransferAction` from
  `encodedTx.value`, and `packages/kit/src/views/SignatureConfirm/pages/TxConfirm/TxConfirm.tsx:616-627` renders a
  `txValue` line **only when `networkUtils.isEvmNetwork({networkId})`**; Tron gets `txValue: undefined`.
- Extra info: `SignatureConfirmExtraInfo/ExtraInfoTron/index.tsx` shows only energy/bandwidth resources.
- Raw-data/hex viewer: `SignatureConfirmAdvanced/TxAdvancedSettings.tsx:207-211` gates it on
  `vaultSettings.canEditData || decodedTx.showRawTxOnConfirm`. `canEditData: true` only exists in
  `vaults/impls/evm/settings.ts:576`; `packages/kit-bg/src/vaults/impls/tron/settings.ts` has no such flag, and
  `showRawTxOnConfirm` is set only for fixed Sui proposals (`sui/Vault.ts:445`). So the DATA/ABI/HEX tabs
  (`TxAdvancedSettings.tsx:427-444,462`) are unreachable for Tron; nonce editing is also off (nonceRequired false).
  Same for the old layout (`TxConfirm.tsx:1322`).

## 2) Does ProviderApiTron validate/reject call_value or rebuild the tx?

No. `packages/kit-bg/src/providers/ProviderApiTron.ts:188-244`:
- 201-211: `txCheck` only re-serializes `raw_data` and compares to `raw_data_hex`/`txID` (consistency, not content).
- 217-232: asserts `owner_address` matches the account.
- 234-243: passes the original `encodedTx` to `openSignAndSendTransactionModal({signOnly:true})` unchanged.
No call_value check, no rebuild. `Vault.ts:870-881` `verifyUnsignedTxDigest` is likewise only `txCheck`.
Only Trezor rejects non-zero call_value (`KeyringHardwareTrezor.ts:104-113`, ThirdPartyMethodNotSupported) — a
hardware path, not the ordinary-user software path; Ledger/Keystone even forward call_value to the device
(`KeyringHardware.ts:159-172`).

## 3) Does the server display override the local action and show call_value?

The override exists but the server's content is not verifiable in-repo:
- `packages/kit-bg/src/services/ServiceSignatureConfirm.ts:681-688`: when `parsedTx.display` exists and no local
  force applies, `decodedTx.txDisplay = parsedTx.display` replaces the local action display. Tron has no force case.
- The server parser implementation is not in this repo; the in-repo Tron sample
  (`SignatureConfirm/pageModel/__fixtures__/tron_usdt.json`) shows a "Send" display with only the USDT token and
  recipient, no TRX value component.
- No security/simulation fallback can show it for Tron: `canAttemptTransactionSecurityEncodedTx`
  (`shared/src/utils/transactionSecurityUtils.ts:254-262`) requires a string or an encodedTx with only known keys or
  `to/data/value`; the Tron encodedTx is `{visible, raw_data, raw_data_hex, txID}`, so no scan/simulation runs.
So: local fallback definitively hides call_value; server display is UNKNOWN (could show it, could not).

## 4) Is token metadata required to be resolvable for the display?

Yes for the token-transfer display, and an attacker can satisfy it:
- `Vault.ts:1069`: `if (!token) return;` → action stays UNKNOWN; the page then shows "Interact with contract"
  + address only (`shared/src/utils/txActionUtils.ts:841-861`, page title contractInteraction) — safer, no false
  transfer.
- But `ServiceToken.getToken` (`kit-bg/src/services/ServiceToken.ts:1514-1589`) does not require a local token:
  on a miss it fetches token details from the vault/indexer (1544-1583) and caches them. An attacker-deployed TRC-20
  contract implementing name/symbol/decimals + transfer() resolves, so the token-transfer display (and the hidden
  call_value paid to that same contract) is reachable. If metadata cannot be fetched, result is UNKNOWN (safer).

## Residual uncertainty

- Server-side parse-transaction display content is out of repo (UNKNOWN).
- Page title/hero for the local Tron path follow the token action; call_value has no row in any layout.

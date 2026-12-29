# t53-v1 · Tron TriggerSmartContract call_value hidden behind token transfer

Target: onekey-app-monorepo @ 38e1509 (pinned checkout, read-only)
Class: P0 · Round 1 · ATTACKER (independent reproduction)

## Verdict
CANDIDATE reproduced from source. The decoder reads only
`contract_address`, `data` and `owner_address` from a TriggerSmartContract
value (packages/kit-bg/src/vaults/impls/tron/Vault.ts:1045-1053) and never
reads `call_value`. When `data` carries the TRC-20 `transfer(address,uint256)`
selector (Vault.ts:1073), the confirm display is the token transfer alone,
while the native TRX attached to the call (call_value) is absent from the
display. `call_value` stays in `raw_data`, which is what the provider signs
over: ProviderApiTron.tron_signTransaction verifies raw_data against
raw_data_hex/txID with txCheck (ProviderApiTron.ts:201-211) and passes the
whole transaction to openSignAndSendTransactionModal (lines 234-241), so the
signed txID commits to call_value. A malicious dApp can therefore make the
user sign a token transfer that also sends up to the fee limit / balance in
TRX.

## Reproduction
Temp jest test (saved copy: Vault.t53CallValue.temp.test.ts.saved; deleted from
the checkout afterwards, git status clean):

- IEncodedTxTron TriggerSmartContract { owner_address 41-hex,
  contract_address 41-hex (USDT), data = a9059cbb + abi(address,uint256),
  call_value = 1_000_000_000 }.
- serviceToken.getToken and buildTxTransferAssetAction stubbed;
  `_buildTxActionFromContract` called on Object.create(Vault.prototype).
- Assertions (both passed, see jest.log):
  1. `action` equals the stubbed token transfer action;
     JSON.stringify(result) contains neither "1000000000", "1000",
     "call_value" nor "trx".
  2. txID computed by TronWeb.utils.transaction.txJsonToPb/txPbToTxID
     differs between call_value = 1_000_000_000 and 0, proving the signed
     txID commits to call_value; call_value = 1000000000 in raw_data.

## Fingerprint
tron:Vault.ts:1052:display:call_value

## Confidence
HIGH for the display gap and txID commitment on this revision.

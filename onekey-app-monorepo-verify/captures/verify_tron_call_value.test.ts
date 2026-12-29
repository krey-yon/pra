// TEMPORARY verification test (not part of the repo): Tron contract call with
// a familiar token-transfer selector plus a native call_value. The display
// decodes only `data`, but the signed raw_data also carries call_value.
import VaultTron from './Vault';

const OWNER_HEX = `41${'11'.repeat(20)}`;
const TOKEN_HEX = `41${'22'.repeat(20)}`;
const RECIPIENT_HEX = `41${'33'.repeat(20)}`;

function buildEncodedTx({
  data,
  callValue,
}: {
  data: string;
  callValue: number;
}) {
  return {
    visible: false,
    txID: 'deadbeef',
    raw_data_hex: '00',
    raw_data: {
      contract: [
        {
          type: 'TriggerSmartContract',
          parameter: {
            type_url: 'type.googleapis.com/protocol.TriggerSmartContract',
            value: {
              owner_address: OWNER_HEX,
              contract_address: TOKEN_HEX,
              data,
              call_value: callValue,
            },
          },
        },
      ],
    },
  } as any;
}

function makeVault() {
  const vault = Object.create(VaultTron.prototype) as any;
  vault.accountId = 'hd-1--0';
  vault.networkId = 'tron--0x2b6653dc';
  vault.backgroundApi = {
    serviceToken: {
      getToken: async () => ({
        address: 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf',
        symbol: 'USDT',
        name: 'Tether USD',
        decimals: 6,
        logoURI: '',
      }),
    },
  };
  vault.buildTxTransferAssetAction = async (params: any) => ({
    type: 'ASSET_TRANSFER',
    assetTransfer: { sends: params.transfers },
  });
  return vault;
}

describe('Tron display vs signed fields', () => {
  it('EXPLOIT PRECONDITION: token transfer display omits call_value', async () => {
    // transfer(address,uint256) with 10 USDT
    const amount = (10n * 10n ** 6n).toString(16).padStart(64, '0');
    const recipient = RECIPIENT_HEX.slice(2).padStart(64, '0');
    const data = `a9059cbb${recipient}${amount}`;
    const encodedTx = buildEncodedTx({ data, callValue: 1_000_000_000 });

    const result = await makeVault()._buildTxActionFromContract({ encodedTx });

    expect(result?.action?.type).toBe('ASSET_TRANSFER');
    const display = JSON.stringify(result);
    // The 1000 TRX call_value is part of the signed raw_data but not the display.
    expect(display).not.toContain('1000');
    expect(display).not.toContain('1000000000');
    expect(encodedTx.raw_data.contract[0].parameter.value.call_value).toBe(
      1_000_000_000,
    );
  });
});

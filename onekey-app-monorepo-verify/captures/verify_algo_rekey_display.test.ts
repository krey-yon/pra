// TEMPORARY verification test (not part of the repo): the Algorand confirm
// display for a payment transaction that also rekeys the account or closes it.
jest.mock('algosdk', () => {
  const cjs = jest.requireActual('algosdk/dist/cjs/index.js');
  return { __esModule: true, ...cjs };
});

import VaultAlgo from './Vault';
import sdkAlgo from '@onekeyhq/core/src/chains/algo/sdkAlgo';

const OWNER = sdkAlgo.encodeAddress(new Uint8Array(32).fill(1));
const ATTACKER = sdkAlgo.encodeAddress(new Uint8Array(32).fill(2));

function makeVault() {
  const vault = Object.create(VaultAlgo.prototype) as any;
  vault.networkId = 'algo--mainnet';
  vault.accountId = 'hd-1--0';
  vault.backgroundApi = {
    serviceToken: {
      getNativeToken: async () => ({
        address: '0',
        symbol: 'ALGO',
        name: 'Algorand',
        decimals: 6,
        logoURI: '',
      }),
    },
  };
  vault.getAccountAddress = async () => OWNER;
  vault.buildTxTransferAssetAction = async (params: any) => ({
    type: 'ASSET_TRANSFER',
    assetTransfer: { sends: params.transfers },
  });
  return vault;
}

function encodePayment({
  rekeyTo,
  closeRemainderTo,
}: {
  rekeyTo?: string;
  closeRemainderTo?: string;
}) {
  const txn = sdkAlgo.makePaymentTxnWithSuggestedParamsFromObject({
    from: OWNER,
    to: OWNER,
    amount: 0,
    closeRemainderTo,
    rekeyTo,
    suggestedParams: {
      fee: 1000,
      firstRound: 1,
      lastRound: 1000,
      genesisHash: 'SGO1GKSzyE7IEPItTxCByw9x8FmnrCDexi9/cOUJOiI=',
      genesisID: 'mainnet-v1.0',
      flatFee: true,
      minFee: 1000,
    },
  } as any);
  return Buffer.from(sdkAlgo.encodeUnsignedTransaction(txn as any)).toString(
    'base64',
  );
}

describe('Algorand confirm display vs signed fields', () => {
  it('EXPLOIT PRECONDITION: rekey transaction displays as a 0-ALGO self transfer', async () => {
    const encodedTx = encodePayment({ rekeyTo: ATTACKER });
    const decoded = sdkAlgo.decodeObj(Buffer.from(encodedTx, 'base64')) as any;
    expect(sdkAlgo.encodeAddress(decoded.rekey)).toBe(ATTACKER);

    const decodedTx = await makeVault().buildDecodedTx({
      unsignedTx: { encodedTx },
    });
    expect(decodedTx.actions).toHaveLength(1);
    expect(decodedTx.actions[0].type).toBe('ASSET_TRANSFER');
    expect(decodedTx.actions[0].assetTransfer.sends[0].amount).toBe('0');
    expect(decodedTx.actions[0].assetTransfer.sends[0].to).toBe(OWNER);
    // Nothing in the display names the rekey.
    expect(JSON.stringify(decodedTx.actions)).not.toContain(ATTACKER);
    expect(decodedTx.extraInfo).toEqual(
      expect.objectContaining({ note: '', groupId: '' }),
    );
    expect(Object.keys(decodedTx.extraInfo)).not.toContain('rekey');
  });

  it('EXPLOIT PRECONDITION: close-remainder transaction displays as a 0-ALGO self transfer', async () => {
    const encodedTx = encodePayment({ closeRemainderTo: ATTACKER });
    const decoded = sdkAlgo.decodeObj(Buffer.from(encodedTx, 'base64')) as any;
    expect(sdkAlgo.encodeAddress(decoded.close)).toBe(ATTACKER);

    const decodedTx = await makeVault().buildDecodedTx({
      unsignedTx: { encodedTx },
    });
    expect(decodedTx.actions[0].assetTransfer.sends[0].amount).toBe('0');
    expect(JSON.stringify(decodedTx.actions)).not.toContain(ATTACKER);
  });
});

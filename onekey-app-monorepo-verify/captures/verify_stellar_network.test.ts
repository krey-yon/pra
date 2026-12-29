// TEMPORARY verification test (not part of the repo): proves ProviderApiStellar
// forwards the dApp-supplied networkPassphrase (used for the signed hash)
// instead of the connected network's passphrase.
jest.mock('@onekeyhq/shared/src/background/backgroundDecorators', () => {
  const passthroughDecorator =
    () =>
    (...args: unknown[]) =>
      args.length === 1 ? args[0] : args[2];
  return {
    backgroundClass: passthroughDecorator,
    backgroundMethod: passthroughDecorator,
    providerApiMethod: passthroughDecorator,
    toastIfError: passthroughDecorator,
  };
});

import { Networks } from '@stellar/stellar-base';

import ProviderApiStellar from './ProviderApiStellar';

const CONNECTED_ADDRESS =
  'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

describe('ProviderApiStellar.stellar_signTransaction network binding', () => {
  it('EXPLOIT PRECONDITION: signs with the dApp passphrase, not the connected network', async () => {
    let captured: any;
    const backgroundApi = {
      serviceDApp: {
        dAppGetConnectedAccountsInfo: jest.fn(async () => [
          {
            account: {
              id: 'account-1',
              addressDetail: { normalizedAddress: CONNECTED_ADDRESS },
              path: "m/44'/148'/0'",
            },
            accountInfo: {
              accountId: 'account-1',
              networkId: 'stellar--testnet',
              address: CONNECTED_ADDRESS,
            },
          },
        ]),
        openSignAndSendTransactionModal: jest.fn(async (params: any) => {
          captured = params;
          return { rawTx: 'signed-xdr' };
        }),
      },
    };
    const provider = new ProviderApiStellar({ backgroundApi } as any);

    await provider.stellar_signTransaction(
      {
        origin: 'https://evil.example',
        scope: 'stellar',
        id: 1,
        data: { method: 'stellar_signTransaction', params: [] },
      } as any,
      {
        xdr: 'AAAAAgAAAAA=',
        // dApp claims the mainnet passphrase while connected to testnet
        networkPassphrase: Networks.PUBLIC,
        submit: false,
      } as any,
    );

    expect(captured.networkId).toBe('stellar--testnet');
    expect(captured.encodedTx.networkPassphrase).toBe(Networks.PUBLIC);
    expect(captured.encodedTx.networkPassphrase).not.toBe(
      Networks.TESTNET,
    );
  });
});

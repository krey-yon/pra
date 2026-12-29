/**
 * TEMP reproduction test for t52-v3 (TON manifest SSRF).
 * Asserts that ProviderApiTon.connect fetches a dApp-supplied manifestUrl
 * on an arbitrary host BEFORE any origin check.
 *
 * The origin check in connect() (manifest.url host vs request.origin host)
 * happens only AFTER the fetch at ProviderApiTon.ts:179.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';

jest.mock('@onekeyhq/shared/src/background/backgroundDecorators', () => ({
  PROVIDER_API_METHOD_PREFIX: 'PROVIDER_API_',
  backgroundClass: () => (target: unknown) => target,
  backgroundMethod: () => (_t: unknown, _k: string, d: PropertyDescriptor) => d,
  providerApiMethod: () => (_t: unknown, _k: string, d: PropertyDescriptor) => d,
  permissionRequired: () => (_t: unknown, _k: string, d: PropertyDescriptor) => d,
}));

jest.mock('../vaults/factory', () => ({
  vaultFactory: { getVault: jest.fn() },
}));

jest.mock('../vaults/impls/ton/sdkTon/utils', () => ({
  getAccountVersion: jest.fn(() => 4),
  getWalletContractInstance: jest.fn(() => ({
    createStateInit: async () => ({
      stateInit: { toBoc: async () => Buffer.from('b5ee9c72', 'hex') },
    }),
  })),
}));

// eslint-disable-next-line import/first
import ProviderApiTon from './ProviderApiTon';

describe('ProviderApiTon.connect manifest SSRF (t52-v3)', () => {
  it('fetches the dApp-supplied manifestUrl from an unrelated origin before any origin check', async () => {
    const hits: string[] = [];
    const server = http.createServer((req, res) => {
      hits.push(req.url ?? '');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          name: 'Synthetic Manifest',
          url: 'https://dapp.example',
        }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const manifestUrl = `http://127.0.0.1:${port}/m.json`;

    const openConnectionModal = jest.fn();
    const dAppGetConnectedAccountsInfo = jest.fn().mockResolvedValue([
      {
        account: {
          id: 'hd-1--1',
          pub: '02aabbccdd',
          addressDetail: { baseAddress: 'EQDummyBaseAddress' },
        },
        accountInfo: { networkId: 'ton--mainnet' },
      },
    ]);
    const backgroundApi = {
      serviceDApp: {
        dAppGetConnectedAccountsInfo,
        openConnectionModal,
      },
    };

    let result: unknown;
    try {
      const provider = new ProviderApiTon({ backgroundApi });
      const request = {
        origin: 'https://dapp.example',
        scope: 'tonconnect',
        data: {
          method: 'ton_connect',
          params: [{}, { manifestUrl }],
        },
      };
      result = await provider.connect(request as any, [] as any);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // eslint-disable-next-line no-console
    console.log(
      `[t52-v3] server hits=${JSON.stringify(hits)} result=${JSON.stringify(result)}`,
    );

    // The dApp-supplied URL (127.0.0.1) is fetched even though the dApp
    // origin is https://dapp.example.
    expect(hits).toEqual(['/m.json']);
    expect(dAppGetConnectedAccountsInfo).toHaveBeenCalledTimes(1);
    expect(openConnectionModal).not.toHaveBeenCalled();
  });
});

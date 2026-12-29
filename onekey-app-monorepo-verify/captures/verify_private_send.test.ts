// TEMPORARY verification test (not part of the repo): drives the real
// ServiceSignatureConfirm.buildDecodedTxs with stubs and observes whether the
// on-chain pay-in address is rewritten to the user's intended recipient.
jest.mock('@onekeyhq/shared/src/background/backgroundDecorators', () => {
  const passthroughDecorator =
    () =>
    (...args: unknown[]) =>
      args.length === 1 ? args[0] : args[2];
  return {
    backgroundClass: passthroughDecorator,
    backgroundMethod: passthroughDecorator,
    backgroundMethodForDev: passthroughDecorator,
    toastIfError: passthroughDecorator,
  };
});
jest.mock('./ServiceBase', () => ({
  __esModule: true,
  default: class ServiceBase {
    backgroundApi: unknown;

    constructor({ backgroundApi }: { backgroundApi: unknown }) {
      this.backgroundApi = backgroundApi;
    }
  },
}));
jest.mock('../vaults/factory', () => ({
  vaultFactory: { getVault: jest.fn() },
}));
jest.mock('../states/jotai/atoms/devSettings', () => {
  const actual = jest.requireActual('../states/jotai/atoms/devSettings');
  return {
    ...actual,
    devSettingsPersistAtom: {
      get: async () => ({ enabled: false, settings: {} }),
    },
  };
});
jest.setTimeout(60000);

import { EParseTxComponentType } from '@onekeyhq/shared/types/signatureConfirm';

import { vaultFactory } from '../vaults/factory';

import ServiceSignatureConfirm from './ServiceSignatureConfirm';

const PAYIN = '0x1111111111111111111111111111111111111111';
const RECIPIENT = '0x2222222222222222222222222222222222222222';
const OWNER = '0x3333333333333333333333333333333333333333';

describe('Private Send confirm display', () => {
  it('EXPLOIT PRECONDITION: pay-in address component is rewritten to the intended recipient', async () => {
    (vaultFactory.getVault as jest.Mock).mockResolvedValue({
      buildDecodedTx: async () => ({
        owner: OWNER,
        actions: [],
        outputActions: [],
        txDisplay: {
          title: 'Send',
          components: [
            {
              type: EParseTxComponentType.Address,
              address: PAYIN,
              highlight: true,
            },
          ],
        },
      }),
    });
    const backgroundApi = {
      serviceNetwork: {
        isCustomNetwork: async () => false,
        getVaultSettings: async () => ({ isUtxo: false }),
      },
      serviceAccount: {
        getAccountAddressForApi: async () => OWNER,
      },
    };
    const service = new ServiceSignatureConfirm({
      backgroundApi,
    } as any);

    const result = await service.buildDecodedTxs({
      networkId: 'evm--1',
      accountId: 'hd-1--0',
      accountAddress: OWNER,
      unsignedTxs: [
        {
          uuid: 'unsigned-1',
          encodedTx: { to: PAYIN, value: '0x0' },
        } as any,
      ],
      transferPayload: {
        isPrivateSend: true,
        originalRecipient: RECIPIENT,
        privateSend: { payinAddress: PAYIN },
      } as any,
      isMultiTxs: true,
      saveToLocalHistory: false,
    });

    const components = result[0]?.txDisplay?.components ?? [];
    const addresses = components
      .filter((c) => c.type === EParseTxComponentType.Address)
      .map((c) => String((c as any).address).toLowerCase());
    expect(addresses).toContain(RECIPIENT.toLowerCase());
    expect(addresses).not.toContain(PAYIN.toLowerCase());
  });
});

// TEMPORARY verification test (not part of the repo): proves the resume
// behaviour of ServiceWalletConnectPay.getStoredActionResults for a stored
// sign-only bearer authorization whose action fingerprint changed.
jest.mock('@onekeyhq/shared/src/background/backgroundDecorators', () => {
  const passthroughDecorator =
    () =>
    (...args: unknown[]) =>
      args.length === 1 ? args[0] : args[2];
  return {
    backgroundClass: passthroughDecorator,
    backgroundMethod: passthroughDecorator,
    toastIfError: passthroughDecorator,
  };
});
jest.mock('../ServiceBase', () => ({
  __esModule: true,
  // Same contract as the real base: it only stores backgroundApi.
  default: class ServiceBase {
    backgroundApi: unknown;

    constructor({ backgroundApi }: { backgroundApi: unknown }) {
      this.backgroundApi = backgroundApi;
    }
  },
}));

import { getWcPayActionFingerprint } from './payFingerprintUtils';
import ServiceWalletConnectPay from './ServiceWalletConnectPay';

const actionA = {
  walletRpc: {
    chainId: 'eip155:8453',
    method: 'eth_signTypedData_v4',
    params: JSON.stringify({ nonce: '1', spender: '0xaaaa' }),
  },
};
const actionB = {
  walletRpc: {
    chainId: 'eip155:8453',
    method: 'eth_signTypedData_v4',
    params: JSON.stringify({ nonce: '2', spender: '0xaaaa' }),
  },
};

function makeService(record: unknown) {
  const removeProgress = jest.fn(async () => undefined);
  const simpleDb = {
    walletConnectPay: {
      hasBroadcastElsewhereForPayment: jest.fn(async () => false),
      getProgress: jest.fn(async () => record),
      removeProgress,
    },
  };
  const service = new ServiceWalletConnectPay({
    backgroundApi: { simpleDb },
  });
  return { service, removeProgress };
}

describe('WC Pay resume of a stored sign-only authorization', () => {
  it('CONTROL: same fingerprint resumes the stored result without re-signing', async () => {
    const fingerprint = getWcPayActionFingerprint(actionA as any);
    expect(fingerprint).toBeTruthy();
    const { service, removeProgress } = makeService({
      entries: [{ fingerprint, result: 'sig-from-first-attempt' }],
    });
    const results = await service.getStoredActionResults({
      paymentId: 'p',
      optionId: 'o',
      accountKey: 'a',
      actions: [actionA as any],
    });
    expect(results).toEqual(['sig-from-first-attempt']);
    expect(removeProgress).not.toHaveBeenCalled();
  });

  it('EXPLOIT PRECONDITION: changed fingerprint (no broadcast meta) deletes the record and returns [], so the caller re-signs', async () => {
    const fingerprint = getWcPayActionFingerprint(actionA as any);
    const { service, removeProgress } = makeService({
      entries: [{ fingerprint, result: 'permit-signed-and-sent-to-server' }],
    });
    const results = await service.getStoredActionResults({
      paymentId: 'p',
      optionId: 'o',
      accountKey: 'a',
      actions: [actionB as any],
    });
    expect(results).toEqual([]);
    expect(removeProgress).toHaveBeenCalledTimes(1);
  });

  it('CONTROL: the same divergence with broadcast evidence refuses instead', async () => {
    const fingerprint = getWcPayActionFingerprint(actionA as any);
    const { service, removeProgress } = makeService({
      entries: [
        {
          fingerprint,
          result: '0xtxid',
          broadcastMeta: { txid: '0xtxid' },
        },
      ],
    });
    await expect(
      service.getStoredActionResults({
        paymentId: 'p',
        optionId: 'o',
        accountKey: 'a',
        actions: [actionB as any],
      }),
    ).rejects.toMatchObject({ code: expect.any(Number) });
    expect(removeProgress).not.toHaveBeenCalled();
  });
});

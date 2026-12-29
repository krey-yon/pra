// TEMPORARY verification test (not part of the repo): proves that an incoming
// air-gap account entry for an already-known chain:path replaces the stored
// xpub/xfp (the overwrite primitive behind the QR response substitution).
import { mergeQrWalletAirGapAccounts } from './qrWalletSyncUtils';

describe('mergeQrWalletAirGapAccounts', () => {
  it('keeps stored entries for new paths', () => {
    const merged = mergeQrWalletAirGapAccounts(
      [{ chain: 'btc', path: "m/84'/0'/0'", extendedPublicKey: 'local-xpub' }],
      [{ chain: 'evm', path: "m/44'/60'/0'", extendedPublicKey: 'other-xpub' }],
    );
    expect(merged).toHaveLength(2);
  });

  it('EXPLOIT PRECONDITION: an incoming xpub/xfp for the same chain:path replaces the stored one', () => {
    const merged = mergeQrWalletAirGapAccounts(
      [
        {
          chain: 'btc',
          path: "m/84'/0'/0'",
          extendedPublicKey: 'victim-xpub',
          xfp: 'deadbeef',
        },
      ],
      [
        {
          chain: 'btc',
          path: "m/84'/0'/0'",
          extendedPublicKey: 'attacker-xpub',
          xfp: 'cafebabe',
        },
      ],
    );
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      extendedPublicKey: 'attacker-xpub',
      xfp: 'cafebabe',
    });
  });
});

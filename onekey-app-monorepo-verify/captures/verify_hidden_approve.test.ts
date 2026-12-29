// TEMPORARY verification test (not part of the repo): exercises the real
// Solana local decoder and shows a hidden SPL Approve when a transfer is
// also present in the same transaction.
import {
  PublicKey,
  SystemProgram,
  TransactionInstruction,
} from '@solana/web3.js';

import VaultSol from './Vault';

const TOKEN_PROGRAM_ID = new PublicKey(
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
);
const OWNER = new PublicKey('11111111111111111111111111111112');
const SOURCE_ATA = new PublicKey('11111111111111111111111111111113');
const MINT = new PublicKey('11111111111111111111111111111114');
const DESTINATION_ATA = new PublicKey('11111111111111111111111111111115');
const DELEGATE = new PublicKey('11111111111111111111111111111116');
const PAYEE = new PublicKey('11111111111111111111111111111117');

function buildApproveMaxInstruction() {
  // SPL Token Approve (instruction index 4) with u64::MAX allowance.
  const data = Buffer.alloc(9);
  data[0] = 4;
  data.writeBigUInt64LE(2n ** 64n - 1n, 1);
  return new TransactionInstruction({
    programId: TOKEN_PROGRAM_ID,
    keys: [
      { pubkey: SOURCE_ATA, isSigner: false, isWritable: true },
      { pubkey: OWNER, isSigner: false, isWritable: false },
      { pubkey: DELEGATE, isSigner: false, isWritable: false },
    ],
    data,
  });
}

function createVault() {
  const vault = Object.create(VaultSol.prototype) as any;
  vault.accountId = 'hd-1--0';
  vault.networkId = 'sol--101';
  vault.backgroundApi = {
    serviceToken: {
      getNativeToken: async () => ({
        address: '11111111111111111111111111111111',
        symbol: 'SOL',
        name: 'Solana',
        decimals: 9,
        logoURI: '',
      }),
      getToken: async () => ({
        address: MINT.toBase58(),
        symbol: 'USDC',
        name: 'USD Coin',
        decimals: 6,
        logoURI: '',
      }),
    },
  };
  vault._getAssociatedAccountInfo = async () => ({
    mint: MINT.toBase58(),
    owner: OWNER.toBase58(),
  });
  vault.buildTxTransferAssetAction = async (params: any) => ({
    type: 'transfer',
    assetTransfer: { sends: params.transfers },
  });
  vault.getAccountAddress = async () => OWNER.toBase58();
  return vault;
}

describe('Solana local decoder display gap', () => {
  it('EXPLOIT PRECONDITION: transfer + SPL Approve(max) displays only the transfer', async () => {
    const vault = createVault();
    const transfer = SystemProgram.transfer({
      fromPubkey: OWNER,
      toPubkey: PAYEE,
      lamports: 1000,
    });

    const actions = await vault._decodeNativeTxActions({
      instructions: [transfer, buildApproveMaxInstruction()],
      isNFT: false,
      amountToSend: undefined,
      sendTokenInfo: undefined,
    });

    expect(actions).toHaveLength(1);
    expect(actions[0].type).toBe('transfer');
    // No action describes the Approve the transaction also contains.
    expect(
      actions.some((a: any) => a.tokenApprove || a.type === 'tokenApprove'),
    ).toBe(false);
  });

  it('CONTROL: Approve alone falls back to the UNKNOWN action', async () => {
    const vault = createVault();
    const actions = await vault._decodeNativeTxActions({
      instructions: [buildApproveMaxInstruction()],
      isNFT: false,
      amountToSend: undefined,
      sendTokenInfo: undefined,
    });
    expect(actions.some((a: any) => a.type === 'UNKNOWN')).toBe(true);
  });
});

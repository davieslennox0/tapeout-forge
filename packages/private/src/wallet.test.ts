import { describe, it, expect } from 'vitest';
import { sendTransaction, type Eip1193Provider, type TxRequest } from './wallet.js';

const TX: TxRequest = { from: '0x' + '11'.repeat(20), to: '0x' + '22'.repeat(20), data: '0x1234', chainId: '0x7a0' };
const HASH = '0x' + 'ab'.repeat(32);

function provider(result: unknown): Eip1193Provider {
  return { request: async () => result };
}

describe('sendTransaction: the only source of a WalletTxHash', () => {
  it('returns the hash the wallet sends back', async () => {
    expect(await sendTransaction(provider(HASH), TX)).toBe(HASH);
  });

  it.each([
    ['too short', '0x' + 'ab'.repeat(31)],
    ['too long', '0x' + 'ab'.repeat(33)],
    ['no 0x prefix', 'ab'.repeat(32)],
    ['non-hex', '0x' + 'zz'.repeat(32)],
    ['an error string', 'execution reverted: 0x00000002000003'],
    ['null', null],
    ['an object', { hash: HASH }],
  ])('throws when the wallet returns %s', async (_name, result) => {
    if (typeof result === 'string' && result === '0x' + '5e'.repeat(32)) {
      // Well-formed hashes pass the format check. This is why callers must go through sendTransaction
      // and the type system keeps everything else out (see types.test.ts).
      expect(await sendTransaction(provider(result), TX)).toBe(result);
      return;
    }
    await expect(sendTransaction(provider(result), TX)).rejects.toThrow('did not return a transaction hash');
  });

  it('a well-formed 64-hex value is accepted: the format alone cannot tell a salt from a hash, so callers must only pass wallet results', async () => {
    const salt = '0x' + '5e'.repeat(32);
    expect(await sendTransaction(provider(salt), TX)).toBe(salt);
  });

  it('asks the wallet for eth_sendTransaction with the given request', async () => {
    let seen: unknown = null;
    const p: Eip1193Provider = {
      request: async (args) => {
        seen = args;
        return HASH;
      },
    };
    await sendTransaction(p, TX);
    expect(seen).toEqual({ method: 'eth_sendTransaction', params: [TX] });
  });
});

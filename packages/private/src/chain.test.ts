import { describe, it, expect } from 'vitest';
import { decodeQuestion, encodeQuestionsCall, ensureTestnet, explorerTxUrl, simulate, waitForReceipt, chainIdOf } from './chain.js';
import { PlainError, plainError } from './tap.js';
import type { Eip1193Provider } from './wallet.js';

const w = (v: string | number | bigint) => (typeof v === 'string' ? v.replace(/^0x/, '') : BigInt(v).toString(16)).padStart(64, '0');

describe('questions() decoding', () => {
  it('reads the seven fields in order', () => {
    const owner = '00000000000000000000000000000000000000ab';
    const asker = '00000000000000000000000000000000000000cd';
    const hex = '0x' + w(owner) + w(1700000000) + w(1) + w(3) + w(12345) + w(asker) + w(5);
    expect(decodeQuestion(hex)).toEqual({
      owner: '0x' + owner,
      deadline: 1700000000,
      answered: true,
      y: 3,
      commit: 12345n,
      asker: '0x' + asker,
      x: 5,
    });
  });

  it('the selector is questions(uint256)', () => {
    expect(encodeQuestionsCall(7n).slice(0, 10)).toBe('0x31b1b978');
  });

  it('refuses data of the wrong length', () => {
    expect(() => decodeQuestion('0x00')).toThrow(/unexpected/);
  });
});

function fakeProvider(handler: (method: string, params: unknown[]) => unknown): Eip1193Provider & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    request: async ({ method, params = [] }) => {
      calls.push(method);
      return handler(method, params);
    },
  };
}

describe('network', () => {
  it('asks the wallet to switch when it is on another chain, then checks', async () => {
    let chain = '0x1';
    const p = fakeProvider((m) => {
      if (m === 'eth_chainId') return chain;
      if (m === 'wallet_switchEthereumChain') {
        chain = '0x7a0';
        return null;
      }
      return null;
    });
    await ensureTestnet(p, '0x7a0');
    expect(p.calls).toEqual(['eth_chainId', 'wallet_switchEthereumChain', 'eth_chainId']);
  });

  it('refuses if the wallet stays on another chain', async () => {
    const p = fakeProvider((m) => (m === 'eth_chainId' ? '0x1' : null));
    await expect(ensureTestnet(p, '0x7a0')).rejects.toThrow(/chain 1/);
  });

  it('reads the chain id', async () => {
    expect(await chainIdOf(fakeProvider(() => '0x7a0'))).toBe(1952);
  });
});

describe('simulation and receipts', () => {
  it('a revert in the simulation becomes a plain sentence', async () => {
    const p = fakeProvider(() => {
      throw new Error('execution reverted: late');
    });
    await expect(simulate(p, '0x' + '11'.repeat(20), '0x' + '22'.repeat(20), '0x')).rejects.toThrow(/deadline/);
  });

  it('a plain sentence passes through unchanged, and simulation uses the block tag it is given', async () => {
    const seenTags: unknown[] = [];
    const p = fakeProvider((_m, params) => {
      seenTags.push((params as unknown[])[1]);
      throw new Error('execution reverted: too early');
    });
    let caught: unknown = null;
    try {
      await simulate(p, '0x' + '11'.repeat(20), '0x' + '22'.repeat(20), '0x', 'pending');
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(PlainError);
    expect(plainError(caught)).toMatch(/block after registration/);
    expect(seenTags).toEqual(['pending']);
  });

  it('returns true for a successful receipt and false for a failed one', async () => {
    const ok = fakeProvider(() => ({ status: '0x1' }));
    const bad = fakeProvider(() => ({ status: '0x0' }));
    expect(await waitForReceipt(ok, '0x' + 'ab'.repeat(32), 1000, 1)).toBe(true);
    expect(await waitForReceipt(bad, '0x' + 'ab'.repeat(32), 1000, 1)).toBe(false);
  });

  it('builds an explorer link only for a real transaction hash', () => {
    expect(explorerTxUrl('https://www.okx.com/web3/explorer/xlayer-test/', '0x' + 'ab'.repeat(32))).toBe(
      'https://www.okx.com/web3/explorer/xlayer-test/tx/0x' + 'ab'.repeat(32),
    );
    expect(() => explorerTxUrl('https://x', '0x1234')).toThrow(/not a transaction hash/);
  });
});

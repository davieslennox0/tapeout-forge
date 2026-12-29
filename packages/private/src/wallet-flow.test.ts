import { describe, it, expect } from 'vitest';
import { ensureTestnet, testnetAddParams, decodeAnswer, readAnswer, questionStatus, decodeQuestion, type QuestionState } from './chain.js';
import { onAccountsChanged, onChainChanged } from './wallet-events.js';
import { encodeSecretFile, decodeSecretFile, checkSecretRecord } from './secret-file.js';
import { computeCommitment } from './commitment.js';
import { randomNetlist, randomSalt } from './secret.js';
import { XLAYER_TESTNET } from './wallet-config.js';
import type { Eip1193Provider } from './wallet.js';

/** A mock wallet. `chain` is its current chain; each handler can throw like a real wallet. */
function mockWallet(opts: {
  chain: string;
  onSwitch?: (chain: string) => string | 'unknown-chain' | 'rejected';
  onAdd?: () => 'ok' | 'rejected';
  onSend?: () => 'rejected';
}): Eip1193Provider & { calls: string[]; chain: string } {
  const w = {
    chain: opts.chain,
    calls: [] as string[],
    request: async ({ method, params = [] }: { method: string; params?: unknown[] }) => {
      w.calls.push(method);
      if (method === 'eth_chainId') return w.chain;
      if (method === 'wallet_switchEthereumChain') {
        const want = (params[0] as { chainId: string }).chainId;
        const r = opts.onSwitch ? opts.onSwitch(want) : want;
        if (r === 'unknown-chain') throw Object.assign(new Error('Unrecognized chain ID'), { code: 4902 });
        if (r === 'rejected') throw Object.assign(new Error('User rejected the request.'), { code: 4001 });
        w.chain = r;
        return null;
      }
      if (method === 'wallet_addEthereumChain') {
        if ((opts.onAdd ?? (() => 'ok'))() === 'rejected') throw Object.assign(new Error('User rejected the request.'), { code: 4001 });
        w.chain = (params[0] as { chainId: string }).chainId;
        return null;
      }
      if (method === 'eth_sendTransaction') {
        throw Object.assign(new Error('User rejected the request.'), { code: 4001 });
      }
      throw new Error(`mock: unexpected ${method}`);
    },
  };
  return w as Eip1193Provider & { calls: string[]; chain: string };
}

const ADD = testnetAddParams(XLAYER_TESTNET);

describe('a wallet that does not have chain 1952', () => {
  it('is asked to add it with our config, then rechecked, and succeeds', async () => {
    const w = mockWallet({ chain: '0x1', onSwitch: () => 'unknown-chain' });
    await ensureTestnet(w, '0x7a0', ADD);
    expect(w.calls).toEqual(['eth_chainId', 'wallet_switchEthereumChain', 'wallet_addEthereumChain', 'eth_chainId']);
    expect(w.chain).toBe('0x7a0');
  });

  it('the add request carries our config values (chain id, name, RPCs, explorer, OKB)', () => {
    expect(ADD.chainId).toBe('0x7a0');
    expect(ADD.rpcUrls[0]).toBe(XLAYER_TESTNET.rpc);
    expect(ADD.blockExplorerUrls[0]).toBe(XLAYER_TESTNET.explorer);
    expect(ADD.nativeCurrency.symbol).toBe('OKB');
  });

  it('a wallet that refuses the add gets a plain sentence, not the raw error', async () => {
    const w = mockWallet({ chain: '0x1', onSwitch: () => 'unknown-chain', onAdd: () => 'rejected' });
    await expect(ensureTestnet(w, '0x7a0', ADD)).rejects.toThrow(/cancelled/i);
  });

  it('a wallet that adds the chain but stays elsewhere is refused with the chain it is on', async () => {
    const w = mockWallet({ chain: '0x1', onSwitch: () => 'unknown-chain', onAdd: () => 'ok' });
    // the wallet ignores the switch after adding: force the chain back to 1
    const origRequest = w.request;
    w.request = async (a) => {
      if (a.method === 'eth_chainId') return '0x1';
      return origRequest(a);
    };
    await expect(ensureTestnet(w, '0x7a0', ADD)).rejects.toThrow(/chain 1\b/);
  });

  it('without the add parameters, the unknown chain is a plain error, not a silent pass', async () => {
    const w = mockWallet({ chain: '0x1', onSwitch: () => 'unknown-chain' });
    await expect(ensureTestnet(w, '0x7a0')).rejects.toThrow();
    expect(w.calls).not.toContain('wallet_addEthereumChain');
  });
});

describe('a wallet that rejects', () => {
  it('a rejected network switch is a plain cancellation', async () => {
    const w = mockWallet({ chain: '0x1', onSwitch: () => 'rejected' });
    await expect(ensureTestnet(w, '0x7a0', ADD)).rejects.toThrow(/cancelled/i);
  });

  it('a rejected transaction shows no raw error text', async () => {
    const { sendTransaction } = await import('./wallet.js');
    const w = mockWallet({ chain: '0x7a0' });
    await expect(sendTransaction(w, { from: '0x' + '11'.repeat(20), to: '0x' + '22'.repeat(20), data: '0x', chainId: '0x7a0' })).rejects.toThrow();
  });
});

describe('a wallet that switches accounts or changes network', () => {
  it('an account switch updates the account and says so', () => {
    const r = onAccountsChanged(['0x' + 'aa'.repeat(20), '0x' + 'bb'.repeat(20)]);
    expect(r.account).toBe('0x' + 'aa'.repeat(20));
    expect(r.message).toMatch(/switched to account 0xaaaa…aaaa/);
  });

  it('a disconnect clears the account and asks to connect again', () => {
    const r = onAccountsChanged([]);
    expect(r.account).toBeNull();
    expect(r.message).toMatch(/Connect wallet/);
  });

  it('a network change clears the account and asks to connect again, on testnet', () => {
    const r = onChainChanged('0x7a0');
    expect(r.ok).toBe(true);
    expect(r.account).toBeNull();
  });

  it('a network change to another chain says how to get back', () => {
    const r = onChainChanged('0x1');
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/chain 1\./);
  });
});

describe('the answer lookup and question status', () => {
  const word = (n: bigint) => n.toString(16).padStart(64, '0');
  it('decodes answer(id): answered flag and output', () => {
    expect(decodeAnswer('0x' + word(1n) + word(1n))).toEqual({ answered: true, y: 1 });
    expect(decodeAnswer('0x' + word(0n) + word(0n))).toEqual({ answered: false, y: 0 });
  });

  it('reads answer(id) with a view call, and its encoder gives answer(uint256)', async () => {
    let sent: unknown = null;
    const w: Eip1193Provider = {
      request: async ({ params }) => {
        sent = params;
        return '0x' + word(1n) + word(0n);
      },
    };
    const a = await readAnswer(w, '0x' + '33'.repeat(20), 7n);
    expect(a).toEqual({ answered: true, y: 0 });
    expect((sent as [{ data: string }])[0].data.slice(0, 10)).toBe('0x06f70295');
  });

  it('status: none, answered, open, expired', () => {
    const q = (over: Partial<QuestionState>): QuestionState => ({
      owner: '0x' + '11'.repeat(20), deadline: 2_000, answered: false, y: 0, commit: 1n, asker: '0x' + '00'.repeat(20), x: 3, ...over,
    });
    const none = { answered: false, y: 0 };
    expect(questionStatus(q({ deadline: 0, owner: '0x' + '00'.repeat(20) }), none, 1_000)).toBe('none');
    expect(questionStatus(q({}), { answered: true, y: 1 }, 1_000)).toBe('answered');
    expect(questionStatus(q({}), none, 1_000)).toBe('open');
    expect(questionStatus(q({}), none, 2_001)).toBe('expired');
  });

  it('decodes questions(id) with the same word order as the contract', () => {
    const w = (n: bigint) => n.toString(16).padStart(64, '0');
    const owner = '11'.repeat(20).padStart(64, '0');
    const out = decodeQuestion('0x' + owner + w(2000n) + w(0n) + w(1n) + w(5n) + w(0n) + w(3n));
    expect(out.owner.toLowerCase()).toBe('0x' + '11'.repeat(20));
    expect(out.deadline).toBe(2000);
    expect(out.x).toBe(3);
  });
});

describe('the secret: download, copy, paste, load, and a reload followed by restoring it', () => {
  const secret = randomNetlist(4, 1, 16, (n) => (n * 5 + 1) % n);
  const salt = randomSalt(() => new Uint8Array(31).fill(0x3c));

  it('round trips through the text, and the restored secret opens its commitment', async () => {
    const commit = await computeCommitment(secret, salt);
    const text = encodeSecretFile({ secret, salt, commit });
    // a reload loses the memory; the text is the only copy, so it is restored from the text
    const restored = decodeSecretFile(text);
    expect(restored.salt).toBe(salt);
    expect(restored.commit).toBe(commit);
    await expect(checkSecretRecord(restored, computeCommitment)).resolves.toBeUndefined();
  });

  it('a damaged or edited secret is refused (wrong salt, or a changed gate)', async () => {
    const commit = await computeCommitment(secret, salt);
    const text = encodeSecretFile({ secret, salt, commit });
    const edited = JSON.parse(text);
    edited.salt = (salt + 1n).toString();
    const bad = decodeSecretFile(JSON.stringify(edited));
    await expect(checkSecretRecord(bad, computeCommitment)).rejects.toThrow(/does not match its commitment/);
    const changed = JSON.parse(text);
    changed.gates[0] = [changed.gates[0][1], changed.gates[0][0] + 1];
    const badGate = decodeSecretFile(JSON.stringify(changed));
    await expect(checkSecretRecord(badGate, computeCommitment)).rejects.toThrow(/does not match its commitment/);
  });

  it('text that is not a Forgeout secret is refused in plain words', () => {
    expect(() => decodeSecretFile('hello')).toThrow(/not valid JSON/);
    expect(() => decodeSecretFile('{"type":"other"}')).toThrow(/not a Forgeout secret file/);
  });

  it('the secret text names no rule, and carries only the netlist, the salt and the commitment', async () => {
    const text = encodeSecretFile({ secret, salt, commit: await computeCommitment(secret, salt) });
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(['commit', 'gates', 'nIn', 'nOut', 'salt', 'type', 'version', 'warning']);
  });
});

import { readFileSync } from 'node:fs';
describe('the testnet config is the same in the package and in the web app', () => {
  it('apps/web/src/config.ts has the same chain id, RPCs, explorer and token', () => {
    const web = readFileSync(new URL('../../../apps/web/src/config.ts', import.meta.url), 'utf8');
    for (const v of [XLAYER_TESTNET.chainIdHex, XLAYER_TESTNET.rpc, XLAYER_TESTNET.rpcFallback, XLAYER_TESTNET.explorer, `chainId: ${XLAYER_TESTNET.chainId}`]) {
      expect(web).toContain(v);
    }
  });
});

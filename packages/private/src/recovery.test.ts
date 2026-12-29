import { describe, it, expect } from 'vitest';
import { TOPICS, matches, hashFromMatch, scanRange, waitForOnchainMatch, type ChainLog, type Expectation } from './recovery.js';
import { type Eip1193Provider } from './wallet.js';

const OWNER = '0x' + '11'.repeat(20);
const OTHER = '0x' + '33'.repeat(20);
const TX = '0x' + 'cd'.repeat(32);
const TAP = '0x' + 'ee'.repeat(20);
const word = (n: bigint) => n.toString(16).padStart(64, '0');
const addrWord = (a: string) => '0'.repeat(24) + a.slice(2).toLowerCase();
const COMMIT = 123456789n;

const registeredLog = (owner: string, commit: bigint): ChainLog => ({
  topics: [TOPICS.Registered, '0x' + addrWord(owner)],
  data: '0x' + word(commit) + word(4n) + word(1n) + word(0n) + word(3600n),
  transactionHash: TX,
});
const askedLog = (asker: string, commit: bigint): ChainLog => ({
  topics: [TOPICS.Asked, '0x' + word(9n), '0x' + addrWord(OWNER)],
  data: '0x' + word(commit) + addrWord(asker) + word(1n) + word(99n),
  transactionHash: TX,
});
const answeredLog = (id: bigint): ChainLog => ({
  topics: [TOPICS.Answered, '0x' + word(id)],
  data: '0x' + word(5n),
  transactionHash: TX,
});

describe('event topics match the contract signatures', () => {
  it('Registered', () => expect(TOPICS.Registered).toBe('0xa886b06711fc6839aa2af6c214f4ac59bfca3015b1c9fee1b603ab05d02735c1'));
  it('Asked', () => expect(TOPICS.Asked).toBe('0xb00f3f8b30c5990cfd6cbe6b0cef317390b3806002428be740a359edb5e7ace1'));
});

describe('matching: register', () => {
  const e: Expectation = { kind: 'register', owner: OWNER, commit: COMMIT };
  it('matches this owner and commitment', () => expect(matches(registeredLog(OWNER, COMMIT), e)).toBe(true));
  it('takes the hash from the log', () => expect(hashFromMatch(registeredLog(OWNER, COMMIT), e)).toBe(TX));
  it('another owner does not match', () => expect(matches(registeredLog(OTHER, COMMIT), e)).toBe(false));
  it('another commitment does not match', () => expect(matches(registeredLog(OWNER, COMMIT + 1n), e)).toBe(false));
  it('an Asked log does not match a register', () => expect(matches(askedLog(OWNER, COMMIT), e)).toBe(false));
});

describe('matching: ask', () => {
  const e: Expectation = { kind: 'ask', asker: OWNER, commit: COMMIT };
  it('matches this asker and commitment', () => expect(matches(askedLog(OWNER, COMMIT), e)).toBe(true));
  it('another asker does not match', () => expect(matches(askedLog(OTHER, COMMIT), e)).toBe(false));
  it('another commitment does not match', () => expect(matches(askedLog(OWNER, 1n), e)).toBe(false));
});

describe('matching: answer', () => {
  const e: Expectation = { kind: 'answer', id: 42n };
  it('matches the question id', () => expect(matches(answeredLog(42n), e)).toBe(true));
  it('another question does not match', () => expect(matches(answeredLog(43n), e)).toBe(false));
});

describe('scanRange reads in windows of at most 100 blocks', () => {
  it('splits the range and returns the first match', async () => {
    const ranges: Array<[bigint, bigint]> = [];
    const reader: Eip1193Provider = {
      request: async ({ params }: { params?: unknown[] }) => {
        const f = (params as Array<{ fromBlock: string; toBlock: string }>)[0];
        const from = BigInt(f.fromBlock);
        const to = BigInt(f.toBlock);
        ranges.push([from, to]);
        return from <= 250n && to >= 250n ? [registeredLog(OWNER, COMMIT)] : [];
      },
    };
    const found = await scanRange(reader, TAP, { kind: 'register', owner: OWNER, commit: COMMIT }, 0n, 299n);
    expect(found).toBe(TX);
    expect(ranges.every(([a, b]) => b - a < 100n)).toBe(true);
  });
});

describe('waitForOnchainMatch polls, and gives up after the timeout', () => {
  // A fake clock: each sleep advances time by the requested amount.
  function clock() {
    let t = 0;
    return { now: () => t, sleep: async (ms: number) => { t += ms; } };
  }
  it('finds the event on a later poll', async () => {
    const c = clock();
    let head = 100n;
    const reader: Eip1193Provider = {
      request: async ({ method, params }: { method: string; params?: unknown[] }) => {
        if (method === 'eth_blockNumber') { head += 10n; return '0x' + head.toString(16); }
        const f = (params as Array<{ toBlock: string }>)[0];
        return BigInt(f.toBlock) >= 120n ? [registeredLog(OWNER, COMMIT)] : [];
      },
    };
    const found = await waitForOnchainMatch(reader, TAP, { kind: 'register', owner: OWNER, commit: COMMIT }, 100n, { now: c.now, sleep: c.sleep, pollMs: 3000 });
    expect(found).toBe(TX);
  });
  it('gives up after 60 seconds with nothing found', async () => {
    const c = clock();
    const reader: Eip1193Provider = {
      request: async ({ method }: { method: string }) => (method === 'eth_blockNumber' ? '0x64' : []),
    };
    const found = await waitForOnchainMatch(reader, TAP, { kind: 'answer', id: 1n }, 100n, { now: c.now, sleep: c.sleep, timeoutMs: 60_000, pollMs: 3000 });
    expect(found).toBeNull();
    expect(c.now()).toBeGreaterThanOrEqual(60_000);
    expect(c.now()).toBeLessThanOrEqual(60_000);
  });
  it('a failed read is retried, not fatal', async () => {
    const c = clock();
    let calls = 0;
    const reader: Eip1193Provider = {
      request: async ({ method, params }: { method: string; params?: unknown[] }) => {
        calls += 1;
        if (calls === 1) throw new Error('network down');
        if (method === 'eth_blockNumber') return '0x64';
        return [answeredLog(7n)];
      },
    };
    expect(await waitForOnchainMatch(reader, TAP, { kind: 'answer', id: 7n }, 100n, { now: c.now, sleep: c.sleep })).toBe(TX);
  });
});

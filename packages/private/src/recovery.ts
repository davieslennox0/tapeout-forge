// When the wallet returns no usable transaction hash, look on chain for the event this action would have
// emitted, and take the transaction hash from that log. Only addresses and commitments from this page are
// matched, so another account's event never counts.
import { keccak256 } from 'js-sha3';
import { walletTxHashFromChainLog, type Eip1193Provider, type WalletTxHash } from './wallet.js';

export const TOPICS = {
  Registered: '0x' + keccak256('Registered(address,uint256,uint256,uint256,address,uint256)'),
  Asked: '0x' + keccak256('Asked(uint256,address,uint256,address,uint256,uint256)'),
  Answered: '0x' + keccak256('Answered(uint256,uint256)'),
};

export interface ChainLog {
  topics: string[];
  data: string;
  transactionHash: string;
}

/** What the page just tried to do, as the event it would emit. */
export type Expectation =
  | { kind: 'register'; owner: string; commit: bigint }
  | { kind: 'ask'; asker: string; commit: bigint }
  | { kind: 'answer'; id: bigint };

const addrWord = (a: string) => '0x' + '0'.repeat(24) + a.slice(2).toLowerCase();
const wordsOf = (data: string): string[] => {
  const body = data.startsWith('0x') ? data.slice(2) : data;
  const out: string[] = [];
  for (let i = 0; i + 64 <= body.length; i += 64) out.push(body.slice(i, i + 64));
  return out;
};
const wordBig = (w: string | undefined): bigint | null => (w === undefined ? null : BigInt('0x' + w));
const wordAddr = (w: string | undefined): string | null => (w === undefined ? null : '0x' + w.slice(24).toLowerCase());
const topicBig = (t: string | undefined): bigint | null => (t === undefined ? null : BigInt(t));

/** True if the log is the event this action would emit. Checks the event topic, then the indexed and data fields. */
export function matches(log: ChainLog, expect: Expectation): boolean {
  const t0 = log.topics[0]?.toLowerCase();
  const words = wordsOf(log.data);
  if (expect.kind === 'register') {
    // Registered(owner indexed, commit, nIn, nOut, allowedAsker, window)
    return t0 === TOPICS.Registered && log.topics[1]?.toLowerCase() === addrWord(expect.owner) && wordBig(words[0]) === expect.commit;
  }
  if (expect.kind === 'ask') {
    // Asked(id indexed, owner indexed, commit, asker, x, deadline)
    return t0 === TOPICS.Asked && wordAddr(words[1]) === expect.asker.toLowerCase() && wordBig(words[0]) === expect.commit;
  }
  // Answered(id indexed, y)
  return t0 === TOPICS.Answered && topicBig(log.topics[1]) === expect.id;
}

/** The log's transaction hash as a WalletTxHash, but only if the log matches. */
export function hashFromMatch(log: ChainLog, expect: Expectation): WalletTxHash | null {
  if (!matches(log, expect)) return null;
  return walletTxHashFromChainLog(log.transactionHash);
}

const CHUNK = 100n; // the public RPC refuses wider ranges

const hex = (n: bigint) => '0x' + n.toString(16);

/** The current head block. Throws if the RPC does not give a usable number. */
export async function headBlock(reader: Eip1193Provider): Promise<bigint> {
  const raw = await reader.request({ method: 'eth_blockNumber', params: [] });
  if (typeof raw !== 'string' || !/^0x[0-9a-fA-F]+$/.test(raw)) throw new Error('no block number');
  return BigInt(raw);
}

/** Scans [from, to] for a matching log, in windows the RPC accepts. Returns the hash of the first match. */
export async function scanRange(
  reader: Eip1193Provider, tap: string, expect: Expectation, from: bigint, to: bigint,
): Promise<WalletTxHash | null> {
  for (let s = from; s <= to; s += CHUNK) {
    const e = s + CHUNK - 1n > to ? to : s + CHUNK - 1n;
    const logs = (await reader.request({
      method: 'eth_getLogs',
      params: [{ address: tap, fromBlock: hex(s), toBlock: hex(e), topics: expect.kind === 'answer' ? [TOPICS.Answered] : undefined }],
    })) as ChainLog[];
    for (const log of logs ?? []) {
      const h = hashFromMatch(log, expect);
      if (h) return h;
    }
  }
  return null;
}

export interface WaitOptions {
  timeoutMs?: number;
  pollMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Polls the chain for the expected event, starting after `startBlock`, until `timeoutMs` has passed.
 * A failed read is not fatal: the poll tries again until the time is up. Returns null if nothing matched.
 */
export async function waitForOnchainMatch(
  reader: Eip1193Provider, tap: string, expect: Expectation, startBlock: bigint, opts: WaitOptions = {},
): Promise<WalletTxHash | null> {
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const pollMs = opts.pollMs ?? 3_000;
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const end = now() + timeoutMs;
  let cursor = startBlock;
  while (now() < end) {
    try {
      const head = await headBlock(reader);
      if (head >= cursor) {
        const found = await scanRange(reader, tap, expect, cursor, head);
        if (found) return found;
        cursor = head + 1n;
      }
    } catch {
      // A failed read is retried on the next poll.
    }
    if (now() >= end) break;
    await sleep(Math.min(pollMs, Math.max(0, end - now())));
  }
  return null;
}

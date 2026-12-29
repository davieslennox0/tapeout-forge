// Read-only and simulation helpers for the page. Every call goes through an EIP-1193 provider (the wallet).
import { assertTestnet, plainError, PlainError, SELECTORS } from './tap.js';
import { type Eip1193Provider } from './wallet.js';

export interface QuestionState {
  owner: string;
  deadline: number; // unix seconds; 0 = no such question
  answered: boolean;
  y: number;
  commit: bigint;
  asker: string;
  x: number;
}

const QUESTIONS_SELECTOR = '31b1b978'; // questions(uint256), checked against cast sig in the tests

function wordAt(hex: string, i: number): string {
  return hex.slice(i * 64, i * 64 + 64);
}
const addr = (w: string) => '0x' + w.slice(24);

/** Decodes questions(uint256)'s return value: owner, deadline, answered, y, commit, asker, x. */
export function decodeQuestion(result: string): QuestionState {
  const h = result.replace(/^0x/, '');
  if (h.length !== 7 * 64) throw new Error('unexpected question data');
  return {
    owner: addr(wordAt(h, 0)),
    deadline: Number(BigInt('0x' + wordAt(h, 1))),
    answered: BigInt('0x' + wordAt(h, 2)) === 1n,
    y: Number(BigInt('0x' + wordAt(h, 3))),
    commit: BigInt('0x' + wordAt(h, 4)),
    asker: addr(wordAt(h, 5)),
    x: Number(BigInt('0x' + wordAt(h, 6))),
  };
}

export function encodeQuestionsCall(id: bigint): string {
  return '0x' + QUESTIONS_SELECTOR + id.toString(16).padStart(64, '0');
}

export async function chainIdOf(p: Eip1193Provider): Promise<number> {
  return Number(BigInt(String(await p.request({ method: 'eth_chainId' }))));
}

/** Asks the wallet to switch to X Layer testnet, then checks it did. Refuses any other chain. */
export async function ensureTestnet(p: Eip1193Provider, hexChainId: string): Promise<void> {
  if ((await chainIdOf(p)) !== Number(BigInt(hexChainId))) {
    await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hexChainId }] });
  }
  assertTestnet(await chainIdOf(p));
}

/**
 * eth_call as the wallet would send it. A revert becomes one plain sentence (a PlainError).
 * Use 'pending' when the transaction will be mined after the latest block (for example, asking right after
 * registering: the contract needs a later block than the registration, and 'latest' is still that block).
 */
export async function simulate(p: Eip1193Provider, from: string, to: string, data: string, block: 'latest' | 'pending' = 'latest'): Promise<string> {
  try {
    return String(await p.request({ method: 'eth_call', params: [{ from, to, data }, block] }));
  } catch (e) {
    throw new PlainError(plainError(e));
  }
}

export async function readQuestion(p: Eip1193Provider, contract: string, id: bigint): Promise<QuestionState> {
  return decodeQuestion(String(await p.request({ method: 'eth_call', params: [{ to: contract, data: encodeQuestionsCall(id) }, 'latest'] })));
}

/** Polls for a receipt until it appears or the time limit passes. Returns whether it succeeded. */
export async function waitForReceipt(p: Eip1193Provider, hash: string, timeoutMs = 120_000, pollMs = 2_000): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const r = (await p.request({ method: 'eth_getTransactionReceipt', params: [hash] })) as { status?: string } | null;
    if (r) return r.status === '0x1';
    await new Promise((res) => setTimeout(res, pollMs));
  }
  throw new Error('The transaction is still pending. Check its link below later.');
}

export function explorerTxUrl(base: string, hash: string): string {
  if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new Error('not a transaction hash');
  return `${base.replace(/\/$/, '')}/tx/${hash}`;
}

export { SELECTORS };

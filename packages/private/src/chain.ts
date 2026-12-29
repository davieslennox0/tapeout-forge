// Read-only and simulation helpers for the page. Every call goes through an EIP-1193 provider (the wallet).
import { assertTestnet, PlainError, SELECTORS } from './tap.js';
import { stepError } from './errors.js';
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

export interface ChainAddParams {
  chainId: string;
  chainName: string;
  nativeCurrency: { name: string; symbol: string; decimals: number };
  rpcUrls: string[];
  blockExplorerUrls: string[];
}

/** The parameters for wallet_addEthereumChain, from the testnet config. */
export function testnetAddParams(c: { chainIdHex: string; name: string; nativeToken: string; rpc: string; rpcFallback: string; explorer: string }): ChainAddParams {
  return {
    chainId: c.chainIdHex,
    chainName: c.name,
    nativeCurrency: { name: c.nativeToken, symbol: c.nativeToken, decimals: 18 },
    rpcUrls: [c.rpc, c.rpcFallback],
    blockExplorerUrls: [c.explorer],
  };
}

const UNRECOGNIZED_CHAIN = 4902; // EIP-3326: the wallet does not know this chain

/**
 * Switches the wallet to X Layer testnet. If the wallet does not know the chain (4902), adds it with our
 * config values, then checks the chain again. Refuses any other chain.
 */
export async function ensureTestnet(p: Eip1193Provider, hexChainId: string, add?: ChainAddParams): Promise<void> {
  if ((await chainIdOf(p)) === Number(BigInt(hexChainId))) return assertTestnet(await chainIdOf(p));
  try {
    await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hexChainId }] });
  } catch (e) {
    if ((e as { code?: number }).code !== UNRECOGNIZED_CHAIN || !add) throw stepError('network', e, 'wallet');
    try {
      await p.request({ method: 'wallet_addEthereumChain', params: [add] });
    } catch (addErr) {
      throw stepError('network', addErr, 'wallet');
    }
  }
  try {
    assertTestnet(await chainIdOf(p));
  } catch (e) {
    throw new PlainError((e as Error).message);
  }
}

/** The answer(id) view: answered flag and the output. */
export interface AnswerState {
  answered: boolean;
  y: number;
}

export function decodeAnswer(result: string): AnswerState {
  const h = result.replace(/^0x/, '');
  if (h.length !== 2 * 64) throw new Error('unexpected answer data');
  return { answered: BigInt('0x' + h.slice(0, 64)) === 1n, y: Number(BigInt('0x' + h.slice(64))) };
}

export async function readAnswer(p: Eip1193Provider, contract: string, id: bigint): Promise<AnswerState> {
  const data = '0x' + SELECTORS.answer + id.toString(16).padStart(64, '0');
  return decodeAnswer(String(await p.request({ method: 'eth_call', params: [{ to: contract, data }, 'latest'] })));
}

export type QuestionStatus = 'none' | 'answered' | 'open' | 'expired';

/** The status a person needs: no such question, already answered, still open, or past its deadline. */
export function questionStatus(q: QuestionState, a: AnswerState, nowSec: number): QuestionStatus {
  if (q.deadline === 0 || /^0x0+$/.test(q.owner)) return 'none';
  if (a.answered) return 'answered';
  return nowSec <= q.deadline ? 'open' : 'expired';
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
    throw stepError('simulation', e, 'node');
  }
}

export async function readQuestion(p: Eip1193Provider, contract: string, id: bigint): Promise<QuestionState> {
  try {
    return decodeQuestion(String(await p.request({ method: 'eth_call', params: [{ to: contract, data: encodeQuestionsCall(id) }, 'latest'] })));
  } catch (e) {
    throw stepError('reading', e, 'node');
  }
}

/** Polls for a receipt until it appears or the time limit passes. Returns whether it succeeded. */
export async function waitForReceipt(p: Eip1193Provider, hash: string, timeoutMs = 120_000, pollMs = 2_000): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    let r: { status?: string } | null;
    try {
      r = (await p.request({ method: 'eth_getTransactionReceipt', params: [hash] })) as { status?: string } | null;
    } catch (e) {
      throw stepError('confirming', e, 'node');
    }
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

// Client helpers for the PrivateTap contract: calldata, question ids, the testnet guard and plain-language errors.
import { keccak256 } from 'js-sha3';
import { XLAYER_TESTNET_CHAIN_ID } from './pins.js';

const hexOf = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const hexToBytes = (h: string) => Uint8Array.from(h.match(/.{2}/g) ?? [], (b) => parseInt(b, 16));

function selector(sig: string): string {
  return keccak256(sig).slice(0, 8);
}

export const SELECTORS = {
  register: selector('register(uint256,uint256,uint256,address,uint256)'),
  ask: selector('ask(address,uint256,uint256)'),
  submit: selector('submit(uint256,uint256,bytes)'),
  answer: selector('answer(uint256)'),
  setAllowedAsker: selector('setAllowedAsker(uint256,address)'),
  close: selector('close(uint256)'),
} as const;

function word(v: bigint | number | string): string {
  const n = typeof v === 'string' ? BigInt(v) : BigInt(v);
  if (n < 0n || n >= 1n << 256n) throw new RangeError('value does not fit in 256 bits');
  return n.toString(16).padStart(64, '0');
}

function addressWord(a: string): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(a)) throw new TypeError('not an address');
  return a.slice(2).toLowerCase().padStart(64, '0');
}

/** Calldata for register(commit, nIn, nOut, allowedAsker, window). allowedAsker 0x0…0 means anyone. */
export function encodeRegister(commit: bigint, nIn: number, nOut: number, allowedAsker: string, windowSeconds: number): string {
  return '0x' + SELECTORS.register + word(commit) + word(nIn) + word(nOut) + addressWord(allowedAsker) + word(windowSeconds);
}

export function encodeAsk(owner: string, commit: bigint, x: number): string {
  return '0x' + SELECTORS.ask + addressWord(owner) + word(commit) + word(x);
}

/** Calldata for submit(id, y, proof). The proof is a dynamic bytes value. */
export function encodeSubmit(id: bigint, y: number, proof: Uint8Array): string {
  const padded = Math.ceil(proof.length / 32) * 64;
  const len = word(proof.length);
  const body = hexOf(proof).padEnd(padded, '0');
  return '0x' + SELECTORS.submit + word(id) + word(y) + word(96) + len + body;
}

export function encodeAnswer(id: bigint): string {
  return '0x' + SELECTORS.answer + word(id);
}

export function encodeSetAllowedAsker(commit: bigint, allowedAsker: string): string {
  return '0x' + SELECTORS.setAllowedAsker + word(commit) + addressWord(allowedAsker);
}

export function encodeClose(commit: bigint): string {
  return '0x' + SELECTORS.close + word(commit);
}

/**
 * The question id, as PrivateTap.questionId computes it: keccak256 of the ABI-encoded
 * (chainId, contract, owner, commit, x, asker, n), shifted right by 8 bits (248 bits, below the field modulus).
 */
export function questionId(chainId: number, contract: string, owner: string, commit: bigint, x: number, asker: string, n: number): bigint {
  const data = [chainId, contract, owner, commit, x, asker, n]
    .map((v) => (typeof v === 'string' ? addressWord(v) : word(v)))
    .join('');
  const digest = keccak256.arrayBuffer(hexToBytes(data));
  return BigInt('0x' + hexOf(new Uint8Array(digest))) >> 8n;
}

/** Throws unless the chain is X Layer testnet. Every send and every simulation goes through this. */
export function assertTestnet(chainId: number | string): void {
  const id = typeof chainId === 'string' ? Number(BigInt(chainId)) : chainId;
  if (id !== XLAYER_TESTNET_CHAIN_ID) {
    throw new Error(`The wallet is on chain ${id}. This page only works on X Layer testnet (${XLAYER_TESTNET_CHAIN_ID}).`);
  }
}

// The contract's revert messages, in plain language.
const PLAIN: Record<string, string> = {
  registered: 'This commitment is already registered by this address.',
  shape: 'The circuit shape is outside the limits (1–16 inputs, 1–8 outputs).',
  window: 'The answer window must be between 10 minutes and 7 days.',
  unregistered: 'This circuit is not registered.',
  closed: 'This circuit is closed for new questions.',
  'too early': 'Questions can be asked in the block after registration. Try again in a moment.',
  'asker not allowed': 'The owner has restricted who may ask this circuit a question.',
  'x too large': 'That input does not fit the circuit’s input count.',
  'no question': 'There is no such question.',
  'not owner': 'Only the circuit owner can answer this question.',
  answered: 'This question has already been answered.',
  late: 'The deadline for this question has passed, so it can no longer be answered.',
  'y too large': 'That output does not fit the circuit’s output count.',
  'bad proof': 'The proof does not verify for this question. The answer was not recorded.',
};

/** An error whose message is already a plain sentence. */
export class PlainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlainError';
  }
}

/** Turns a wallet or RPC error into one plain sentence. Never includes raw hex. */
export function plainError(err: unknown): string {
  if (err instanceof PlainError) return err.message;
  if ((err as { code?: number })?.code === 4001) return 'You cancelled this in your wallet. Nothing was sent.';
  const raw = String((err as { message?: string })?.message ?? err ?? '');
  for (const [key, text] of Object.entries(PLAIN)) {
    if (raw.includes(key)) return text;
  }
  if (/user (rejected|denied)/i.test(raw)) return 'You cancelled the transaction in your wallet.';
  if (/insufficient funds/i.test(raw)) return 'The wallet needs more testnet OKB for gas. Get some from the faucet.';
  if (/SumcheckFailed|Sumcheck|sumcheck/i.test(raw)) return 'The proof does not verify for this answer. The answer was not recorded.';
  return 'Something went wrong. You can report the problem; the report never includes your circuit.';
}

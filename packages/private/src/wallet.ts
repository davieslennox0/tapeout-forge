// The only value that may be passed to a report as a transaction hash.
// The brand is private to this module: outside code cannot write a WalletTxHash without going
// through sendTransaction(), so a plain string (a salt, a netlist, error text) does not type-check.
declare const walletTxHashBrand: unique symbol;
export type WalletTxHash = string & { readonly [walletTxHashBrand]: true };

const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}

export interface TxRequest {
  from: string;
  to: string;
  data: string;
  value?: string;
  chainId: string;
}

/**
 * Sends a transaction through the wallet and returns its hash. The hash must come from the wallet's
 * eth_sendTransaction result, and must be exactly 0x + 64 hex characters. Anything else throws.
 */
/** A hash as the wallet may return it: 0x plus 64 hex, or 64 hex without 0x. */
const HASH_BODY = /^(0x)?[0-9a-fA-F]{64}$/;
const HASH_KEYS = ['hash', 'txHash', 'transactionHash', 'result'] as const;

/**
 * The transaction hash in a wallet's return value, or null. Accepts a string, or an object holding one under
 * hash, txHash, transactionHash or result (one level down). Every candidate is validated the same way.
 */
export function normalizeTxHash(value: unknown, depth = 2): string | null {
  if (typeof value === 'string') {
    if (!HASH_BODY.test(value)) return null;
    return value.startsWith('0x') ? value : '0x' + value;
  }
  if (depth > 0 && value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const rec = value as Record<string, unknown>;
    for (const k of HASH_KEYS) {
      const found = normalizeTxHash(rec[k], depth - 1);
      if (found) return found;
    }
  }
  return null;
}

/**
 * The TYPE and the KEYS of a return value, never its values (a value could be a secret or a private field).
 * Used only for debugging: it goes into the error text and the problem report.
 */
export function returnShape(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'string') return value === '' ? 'empty string' : 'string';
  if (typeof value === 'object') return `object with keys: ${Object.keys(value as object).slice(0, 12).join(', ') || 'none'}`;
  return typeof value;
}

export type SendOutcome = { hash: WalletTxHash } | { hash: null; shape: string };

/**
 * Asks the wallet to send. A usable hash is returned as a WalletTxHash. Anything else is returned as a shape
 * (type and keys only), so the caller can look on chain instead of reporting a failure. Errors from the wallet
 * (cancel, insufficient funds, and so on) are thrown as before.
 */
export async function sendTransaction(provider: Eip1193Provider, tx: TxRequest): Promise<SendOutcome> {
  const result = await provider.request({ method: 'eth_sendTransaction', params: [tx] });
  const hash = normalizeTxHash(result);
  if (hash !== null) return { hash: hash as WalletTxHash };
  return { hash: null, shape: returnShape(result) };
}

/**
 * The only other place a WalletTxHash is created: from the hash of a matching event log on chain, found by
 * the recovery search (recovery.ts). Anything that is not a valid hash is refused.
 */
export function walletTxHashFromChainLog(txHash: string): WalletTxHash {
  if (!TX_HASH.test(txHash)) throw new Error('not a transaction hash');
  return txHash as WalletTxHash;
}

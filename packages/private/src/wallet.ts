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
export async function sendTransaction(provider: Eip1193Provider, tx: TxRequest): Promise<WalletTxHash> {
  const result = await provider.request({ method: 'eth_sendTransaction', params: [tx] });
  if (typeof result !== 'string' || !TX_HASH.test(result)) {
    throw new Error('wallet did not return a transaction hash');
  }
  return result as WalletTxHash;
}

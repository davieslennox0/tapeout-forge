// Reads from the testnet RPC, with a fallback URL. Reads never go through the wallet: a wallet's own node
// can be behind, or refuse calls inside its app browser. The wallet is used only to connect, switch network
// and send.
import { type Eip1193Provider } from './wallet.js';

/** A JSON-RPC reader over fetch. A network failure or a 5xx/429 answer moves on to the next URL. A JSON-RPC
 *  error (such as a contract revert) is returned to the caller at once, as an error with its code and data. */
export function rpcReader(urls: readonly string[], fetchImpl: typeof fetch = (...a) => fetch(...a)): Eip1193Provider {
  let nextId = 1;
  return {
    request: async ({ method, params = [] }: { method: string; params?: unknown[] }) => {
      let last: unknown = null;
      for (const url of urls) {
        let res: Response;
        try {
          res = await fetchImpl(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
          });
        } catch (e) {
          last = e;
          continue;
        }
        if (res.status >= 500 || res.status === 429) {
          last = new Error(`HTTP ${res.status}`);
          continue;
        }
        let body: { result?: unknown; error?: { code?: number | string; message?: string; data?: unknown } };
        try {
          body = (await res.json()) as typeof body;
        } catch (e) {
          last = e;
          continue;
        }
        if (body.error) {
          throw Object.assign(new Error(String(body.error.message ?? 'RPC error')), { code: body.error.code, data: body.error.data });
        }
        return body.result;
      }
      throw Object.assign(new Error('The testnet RPC could not be reached.'), { network: true, cause: last });
    },
  };
}

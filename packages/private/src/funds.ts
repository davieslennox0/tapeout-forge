// The balance check before Register, Ask and Answer. It reads the balance and the gas through the RPC (not the
// wallet), so a wallet that cannot read its own balance does not block the check.
import { PlainError } from './errors.js';
import { type Eip1193Provider } from './wallet.js';

export class NoFundsError extends PlainError {
  constructor(
    readonly address: string,
    readonly neededWei: bigint,
    readonly balanceWei: bigint,
  ) {
    super('This wallet has no test OKB.');
    this.name = 'NoFundsError';
  }
}

/** Gas margin: the estimate times 1.5, so a rise in gas price does not fail the send. */
export function neededWei(gas: bigint, gasPrice: bigint): bigint {
  return (gas * gasPrice * 3n) / 2n;
}

/** Throws NoFundsError if the balance cannot pay for this transaction. Returns the amount needed. */
export async function checkFunds(reader: Eip1193Provider, from: string, to: string, data: string): Promise<bigint> {
  const gas = BigInt(String(await reader.request({ method: 'eth_estimateGas', params: [{ from, to, data }] })));
  const gasPrice = BigInt(String(await reader.request({ method: 'eth_gasPrice', params: [] })));
  const need = neededWei(gas, gasPrice);
  const balance = BigInt(String(await reader.request({ method: 'eth_getBalance', params: [from, 'latest'] })));
  if (balance < need) throw new NoFundsError(from, need, balance);
  return need;
}

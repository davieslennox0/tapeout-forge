import { describe, it, expect } from 'vitest';
import { checkFunds, neededWei, NoFundsError } from './funds.js';
import { type Eip1193Provider } from './wallet.js';

const FROM = '0x' + '11'.repeat(20);
const TO = '0x' + '22'.repeat(20);

/** A reader that answers the three calls the check makes. */
function reader(gas: string, gasPrice: string, balance: string): Eip1193Provider {
  return {
    request: async ({ method }: { method: string }) => {
      if (method === 'eth_estimateGas') return gas;
      if (method === 'eth_gasPrice') return gasPrice;
      if (method === 'eth_getBalance') return balance;
      throw new Error(`unexpected ${method}`);
    },
  };
}

describe('the balance check', () => {
  it('needs the estimate times the price, with a 50% margin', () => {
    expect(neededWei(100n, 10n)).toBe(1500n);
  });

  it('passes when the balance covers the transaction', async () => {
    const need = await checkFunds(reader('0xc350', '0x4a817c800', '0x56bc75e2d63100000'), FROM, TO, '0x');
    expect(need).toBe(neededWei(50000n, 20_000_000_000n));
  });

  it('refuses with NoFundsError when the balance is too low', async () => {
    const r = checkFunds(reader('0xc350', '0x4a817c800', '0x0'), FROM, TO, '0x');
    await expect(r).rejects.toBeInstanceOf(NoFundsError);
    await expect(r).rejects.toThrow('This wallet has no test OKB.');
  });

  it('NoFundsError carries the address and the amounts', async () => {
    try {
      await checkFunds(reader('0xc350', '0x4a817c800', '0x1'), FROM, TO, '0x');
      throw new Error('should not pass');
    } catch (e) {
      expect(e).toBeInstanceOf(NoFundsError);
      expect((e as NoFundsError).address).toBe(FROM);
      expect((e as NoFundsError).balanceWei).toBe(1n);
      expect((e as NoFundsError).neededWei).toBeGreaterThan(1n);
    }
  });

  it('a balance exactly equal to the need passes', async () => {
    const need = neededWei(50000n, 20_000_000_000n);
    const hex = '0x' + need.toString(16);
    await expect(checkFunds(reader('0xc350', '0x4a817c800', hex), FROM, TO, '0x')).resolves.toBe(need);
  });
});

import { describe, it, expect } from 'vitest';
import { normalizeTxHash, returnShape, sendTransaction, walletTxHashFromChainLog, type Eip1193Provider } from './wallet.js';

const H = '0x' + 'ab'.repeat(32);
const BARE = 'ab'.repeat(32);

describe('normalizeTxHash: every shape a wallet may return', () => {
  it('a 0x hash string', () => expect(normalizeTxHash(H)).toBe(H));
  it('a hash without 0x gets the prefix', () => expect(normalizeTxHash(BARE)).toBe(H));
  it('uppercase hex is accepted', () => expect(normalizeTxHash('0x' + 'AB'.repeat(32))).toBe('0x' + 'AB'.repeat(32)));
  it('object under hash, txHash, transactionHash, result', () => {
    expect(normalizeTxHash({ hash: H })).toBe(H);
    expect(normalizeTxHash({ txHash: BARE })).toBe(H);
    expect(normalizeTxHash({ transactionHash: H })).toBe(H);
    expect(normalizeTxHash({ result: H })).toBe(H);
  });
  it('one level deeper: result.hash', () => expect(normalizeTxHash({ result: { hash: H } })).toBe(H));
  it('a bad candidate does not block a good one', () => expect(normalizeTxHash({ hash: 'nope', txHash: H })).toBe(H));
  it('wrong length is refused', () => {
    expect(normalizeTxHash('0x' + 'ab'.repeat(31))).toBeNull();
    expect(normalizeTxHash('0x' + 'ab'.repeat(33))).toBeNull();
  });
  it('non-hex is refused', () => expect(normalizeTxHash('0x' + 'zz'.repeat(32))).toBeNull());
  it('empty string is refused', () => expect(normalizeTxHash('')).toBeNull());
  it('null, undefined, numbers, arrays and unrelated objects are refused', () => {
    expect(normalizeTxHash(null)).toBeNull();
    expect(normalizeTxHash(undefined)).toBeNull();
    expect(normalizeTxHash(42)).toBeNull();
    expect(normalizeTxHash([H])).toBeNull();
    expect(normalizeTxHash({ status: 'ok' })).toBeNull();
  });
  it('an object nested two levels down is not read', () => {
    expect(normalizeTxHash({ result: { result: { hash: H } } })).toBeNull();
  });
});

describe('returnShape: type and keys only, never values', () => {
  it('names the type of simple values', () => {
    expect(returnShape(null)).toBe('null');
    expect(returnShape(undefined)).toBe('undefined');
    expect(returnShape('')).toBe('empty string');
    expect(returnShape(H)).toBe('string');
    expect(returnShape(7)).toBe('number');
    expect(returnShape([H])).toBe('array');
  });
  it('lists the keys of an object without the values', () => {
    const shape = returnShape({ status: 'secret-value-123', code: 4001 });
    expect(shape).toBe('object with keys: status, code');
    expect(shape).not.toMatch(/secret-value-123|4001/);
  });
  it('an object with no keys', () => expect(returnShape({})).toBe('object with keys: none'));
});

describe('sendTransaction returns a hash or a shape, and throws only on a wallet error', () => {
  const provider = (result: unknown): Eip1193Provider => ({ request: async () => result });
  const tx = { from: '0x' + '11'.repeat(20), to: '0x' + '22'.repeat(20), data: '0x', chainId: '0x7a0' };
  it('a usable string gives the hash', async () => expect(await sendTransaction(provider(BARE), tx)).toEqual({ hash: H }));
  it('an object gives the hash', async () => expect(await sendTransaction(provider({ txHash: H }), tx)).toEqual({ hash: H }));
  it('null gives a shape, not an error', async () => expect(await sendTransaction(provider(null), tx)).toEqual({ hash: null, shape: 'null' }));
  it('undefined gives a shape', async () => expect(await sendTransaction(provider(undefined), tx)).toEqual({ hash: null, shape: 'undefined' }));
  it('an empty string gives a shape', async () => expect(await sendTransaction(provider(''), tx)).toEqual({ hash: null, shape: 'empty string' }));
  it('an unrelated object gives its keys', async () => {
    expect(await sendTransaction(provider({ ok: true }), tx)).toEqual({ hash: null, shape: 'object with keys: ok' });
  });
  it('a wallet error still throws', async () => {
    const failing: Eip1193Provider = { request: async () => { throw Object.assign(new Error('User rejected'), { code: 4001 }); } };
    await expect(sendTransaction(failing, tx)).rejects.toMatchObject({ code: 4001 });
  });
});

describe('walletTxHashFromChainLog: the only other creator', () => {
  it('accepts a valid hash', () => expect(walletTxHashFromChainLog(H)).toBe(H));
  it('refuses anything else', () => {
    expect(() => walletTxHashFromChainLog(BARE)).toThrow();
    expect(() => walletTxHashFromChainLog('0x1234')).toThrow();
  });
});

import { describe, it, expect } from 'vitest';
import {
  SELECTORS, encodeRegister, encodeAsk, encodeSubmit, encodeAnswer, encodeSetAllowedAsker, encodeClose,
  questionId, assertTestnet, plainError,
} from './tap.js';

// Reference values are from `cast sig` and `cast calldata` (Foundry 1.11.0), not from this code.
const OWNER = '0x00000000000000000000000000000000000000AB';
const ASKER = '0x00000000000000000000000000000000000000CD';
const CONTRACT = '0x00000000000000000000000000000000000001A7';

describe('PrivateTap calldata matches cast', () => {
  it('selectors', () => {
    expect('0x' + SELECTORS.register).toBe('0x31655271');
    expect('0x' + SELECTORS.ask).toBe('0x90edf065');
    expect('0x' + SELECTORS.submit).toBe('0x2e35732f');
    expect('0x' + SELECTORS.answer).toBe('0x06f70295');
    expect('0x' + SELECTORS.setAllowedAsker).toBe('0x0e0444aa');
    expect('0x' + SELECTORS.close).toBe('0x0aebeb4e');
  });

  it('register', () => {
    expect(encodeRegister(12345n, 4, 1, OWNER, 600)).toBe(
      '0x3165527100000000000000000000000000000000000000000000000000000000000030390000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000ab0000000000000000000000000000000000000000000000000000000000000258',
    );
  });

  it('submit with a proof of 4 bytes', () => {
    expect(encodeSubmit(7n, 1, Uint8Array.from([0xde, 0xad, 0xbe, 0xef]))).toBe(
      '0x2e35732f0000000000000000000000000000000000000000000000000000000000000007000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000600000000000000000000000000000000000000000000000000000000000000004deadbeef00000000000000000000000000000000000000000000000000000000',
    );
  });

  it('ask', () => {
    expect(encodeAsk(OWNER, 9n, 3)).toBe(
      '0x90edf06500000000000000000000000000000000000000000000000000000000000000ab00000000000000000000000000000000000000000000000000000000000000090000000000000000000000000000000000000000000000000000000000000003',
    );
  });

  it('answer, setAllowedAsker, close', () => {
    expect(encodeAnswer(7n)).toBe('0x06f70295' + '0'.repeat(63) + '7');
    expect(encodeSetAllowedAsker(12345n, ASKER)).toBe(
      '0x0e0444aa000000000000000000000000000000000000000000000000000000000000303900000000000000000000000000000000000000000000000000000000000000cd',
    );
    expect(encodeClose(12345n)).toBe('0x0aebeb4e' + '0'.repeat(60) + '3039');
  });

  it('rejects an address or value that is malformed', () => {
    expect(() => encodeAsk('0x1234', 1n, 1)).toThrow(TypeError);
    expect(() => encodeRegister(2n ** 256n, 1, 1, OWNER, 1)).toThrow(RangeError);
  });
});

describe('question id matches PrivateTap.questionId', () => {
  it('the same value as the contract formula, computed with cast over the same encoding', () => {
    const id = questionId(1952, CONTRACT, OWNER, 12345n, 3, ASKER, 0);
    expect(id).toBe(338463916568754509845334075554520097440532152469272680759085208305427915295n);
    expect(id < 2n ** 253n).toBe(true);
  });
});

describe('testnet guard', () => {
  it('accepts X Layer testnet in number or hex form', () => {
    expect(() => assertTestnet(1952)).not.toThrow();
    expect(() => assertTestnet('0x7a0')).not.toThrow();
  });
  it('refuses mainnet and anything else', () => {
    expect(() => assertTestnet(196)).toThrow(/chain 196/);
    expect(() => assertTestnet('0x1')).toThrow(/testnet/);
  });
});

describe('plain-language errors', () => {
  it('maps contract reverts', () => {
    expect(plainError(new Error('execution reverted: late'))).toMatch(/deadline/);
    expect(plainError(new Error('execution reverted: bad proof'))).toMatch(/does not verify/);
  });
  it('maps wallet cancellation and low funds', () => {
    expect(plainError(new Error('User rejected the request.'))).toMatch(/cancelled/);
    expect(plainError(new Error('insufficient funds for gas'))).toMatch(/This wallet has no test OKB/);
  });
  it('never echoes hex from an unknown error', () => {
    const msg = plainError(new Error('weird 0x00000002000003000000020000060000 thing'));
    expect(msg).not.toMatch(/00000002000003/);
    expect(msg).toMatch(/0x…/);
  });
});

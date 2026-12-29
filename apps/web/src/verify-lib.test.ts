import { describe, it, expect } from 'vitest';
import { serialize, type Netlist } from '@forgeout/core';
import { verifyTexts, readNetlist, VerifyInputError, VERIFY_MAX_INPUTS } from './verify-lib.js';
import { EXAMPLE_ORIGINAL, EXAMPLE_OPTIMIZED, EXAMPLE_TAMPERED } from './examples/verify-example.js';

const json = (o: unknown) => JSON.stringify(o);

describe('verify: the example pair', () => {
  it('PASSes the optimized example', () => {
    const r = verifyTexts({ text: json(EXAMPLE_ORIGINAL) }, { text: json(EXAMPLE_OPTIMIZED) });
    expect(r.status).toBe('PASS');
  });

  it('FAILs the tampered example with a counterexample and both outputs', () => {
    const r = verifyTexts({ text: json(EXAMPLE_ORIGINAL) }, { text: json(EXAMPLE_TAMPERED) });
    expect(r.status).toBe('FAIL');
    if (r.status !== 'FAIL') return;
    expect(r.reason).toBe('outputs');
    expect(r.inputBits).toHaveLength(4);
    expect(r.originalOutputs).toHaveLength(4);
    expect(r.optimizedOutputs).toHaveLength(4);
    // the reported outputs really differ at the reported input
    expect(r.originalOutputs).not.toEqual(r.optimizedOutputs);
  });
});

describe('verify: input forms', () => {
  it('accepts a hex netlist when nIn and nOut are given', () => {
    const hex = (EXAMPLE_ORIGINAL as any).netlistHex;
    const r = verifyTexts({ text: hex, nIn: 4, nOut: 4 }, { text: hex, nIn: 4, nOut: 4 });
    expect(r.status).toBe('PASS');
  });

  it('refuses a hex netlist without nIn and nOut', () => {
    expect(() => readNetlist('original', { text: (EXAMPLE_ORIGINAL as any).netlistHex })).toThrow(VerifyInputError);
  });

  it('refuses empty input and invalid JSON', () => {
    expect(() => readNetlist('original', { text: '   ' })).toThrow(/paste a netlist/);
    expect(() => readNetlist('original', { text: '{not json' })).toThrow(/not valid JSON/);
  });

  it('refuses odd-length hex', () => {
    expect(() => readNetlist('original', { text: '0x0', nIn: 2, nOut: 1 })).toThrow(/even-length/);
  });
});

describe('verify: limits match the CLI', () => {
  function netlistHex(nl: Netlist): string {
    return '0x' + Array.from(serialize(nl)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  const nand: Netlist = { nIn: 2, nOut: 1, gates: [{ kind: 'NAND', a: 2, b: 3 }] };

  it('refuses a LATCH gate with exit-2 style message', () => {
    const latch = { nIn: 2, nOut: 1, gates: [{ kind: 'LATCH', d: 2 } as any] } as Netlist;
    const r = () => verifyTexts({ text: json({ netlistHex: netlistHex(latch), nIn: 2, nOut: 1 }) }, { text: json({ netlistHex: netlistHex(nand), nIn: 2, nOut: 1 }) });
    expect(r).toThrow(VerifyInputError);
    expect(r).toThrow(/LATCH gates/);
  });

  it(`refuses more than ${VERIFY_MAX_INPUTS} inputs`, () => {
    const big = { nIn: 21, nOut: 1, gates: [{ kind: 'NAND', a: 2, b: 2 }] } as Netlist;
    const r = () => verifyTexts({ text: json({ netlistHex: netlistHex(big), nIn: 21, nOut: 1 }) }, { text: json({ netlistHex: netlistHex(big), nIn: 21, nOut: 1 }) });
    expect(r).toThrow(/up to 20/);
  });

  it('accepts several outputs', () => {
    const two: Netlist = { nIn: 2, nOut: 2, gates: [{ kind: 'NAND', a: 2, b: 3 }, { kind: 'NAND', a: 2, b: 2 }] };
    const r = verifyTexts({ text: json({ netlistHex: netlistHex(two), nIn: 2, nOut: 2 }) }, { text: json({ netlistHex: netlistHex(two), nIn: 2, nOut: 2 }) });
    expect(r.status).toBe('PASS');
  });

  it('reports a shape mismatch as FAIL, not as an error', () => {
    const r = verifyTexts({ text: json({ netlistHex: netlistHex(nand), nIn: 2, nOut: 1 }) }, { text: json({ netlistHex: netlistHex(two3()), nIn: 3, nOut: 1 }) });
    expect(r.status).toBe('FAIL');
    if (r.status === 'FAIL') expect(r.reason).toBe('shape');
  });
});

function two3(): Netlist {
  return { nIn: 3, nOut: 1, gates: [{ kind: 'NAND', a: 2, b: 3 }] };
}

import { XOR_ORIGINAL, XOR_MATCHING, XOR_BROKEN } from './examples/xor-pairs.js';
describe('verify: the XOR pairs on the page', () => {
  it('PASSes the matching pair (4 NANDs against 5)', () => {
    const r = verifyTexts({ text: JSON.stringify(XOR_ORIGINAL) }, { text: JSON.stringify(XOR_MATCHING) });
    expect(r.status).toBe('PASS');
  });
  it('FAILs the broken pair with a counterexample', () => {
    const r = verifyTexts({ text: JSON.stringify(XOR_ORIGINAL) }, { text: JSON.stringify(XOR_BROKEN) });
    expect(r.status).toBe('FAIL');
  });
});

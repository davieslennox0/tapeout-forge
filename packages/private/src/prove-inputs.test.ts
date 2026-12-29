import { describe, it, expect } from 'vitest';
import { evalCombinational, type Netlist } from '@forgeout/core';
import { evalSecret, evalSecretValue, buildProveInputs } from './prove-inputs.js';
import type { SecretNetlist } from './secret.js';

// A small 3-input, 2-output netlist.
const s: SecretNetlist = {
  nIn: 3,
  nOut: 2,
  // signals: 0,1 constants; 2,3,4 inputs; gate k defines signal 5+k
  gates: [
    [2, 3], // 5
    [4, 5], // 6
    [5, 6], // 7
    [2, 4], // 8
    [7, 8], // 9  (output 0)
    [8, 5], // 10 (output 1)
  ],
};

describe('evaluating the secret netlist', () => {
  it('matches the core evaluator for every input', () => {
    const nl: Netlist = { nIn: s.nIn, nOut: s.nOut, gates: s.gates.map(([a, b]) => ({ kind: 'NAND' as const, a, b })) };
    for (let x = 0; x < 2 ** s.nIn; x++) {
      const bits = Array.from({ length: s.nIn }, (_, j) => (x >> j) & 1);
      expect(evalSecret(s, x)).toEqual(evalCombinational(nl, bits));
    }
  });

  it('packs the outputs with output 0 as bit 0', () => {
    const bits = evalSecret(s, 5);
    expect(evalSecretValue(s, 5)).toBe(bits[0] | (bits[1] << 1));
  });

  it('refuses an input outside the range', () => {
    expect(() => evalSecret(s, 8)).toThrow(RangeError);
    expect(() => evalSecret(s, -1)).toThrow(RangeError);
  });
});

describe('circuit inputs', () => {
  it('builds every field as a decimal string and computes y from the netlist', () => {
    const inputs = buildProveInputs({
      secret: s,
      salt: 99n,
      commit: 1234n,
      x: 5,
      binding: [1952n, 0x1a7n, 0xabn, 42n],
    });
    expect(inputs.n_in).toBe('3');
    expect(inputs.n_out).toBe('2');
    expect(inputs.x).toBe('5');
    expect(inputs.y).toBe(String(evalSecretValue(s, 5)));
    expect(inputs.binding).toEqual(['1952', '423', '171', '42']);
    expect((inputs.gates as string[]).length).toBe(128);
  });
});

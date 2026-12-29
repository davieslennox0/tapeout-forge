import { describe, it, expect } from 'vitest';
import { MAJORITY_OF_THREE, COUNT_OF_THREE } from './examples.js';
import { checkSecretShape } from './secret.js';
import { evalSecret, evalSecretValue } from './prove-inputs.js';

const bits = (x: number) => [x & 1, (x >> 1) & 1, (x >> 2) & 1];

describe('ready-made circuits', () => {
  it('both have a valid shape', () => {
    expect(() => checkSecretShape(MAJORITY_OF_THREE)).not.toThrow();
    expect(() => checkSecretShape(COUNT_OF_THREE)).not.toThrow();
  });
  it('"at least two of three" gives 1 exactly when two or more switches are on, for all 8 inputs', () => {
    for (let x = 0; x < 8; x++) {
      const [a, b, c] = bits(x);
      const want = a + b + c >= 2 ? 1 : 0;
      expect(evalSecretValue(MAJORITY_OF_THREE, x), `input ${x}`).toBe(want);
    }
  });
  it('"count the switches that are on" gives the number on, for all 8 inputs', () => {
    for (let x = 0; x < 8; x++) {
      const [a, b, c] = bits(x);
      expect(evalSecretValue(COUNT_OF_THREE, x), `input ${x}`).toBe(a + b + c);
    }
  });
  it('the outputs are the last signals, in order (bit 0 first)', () => {
    expect(evalSecret(COUNT_OF_THREE, 7)).toEqual([1, 1]); // three on: 3 = binary 11
    expect(evalSecret(COUNT_OF_THREE, 0)).toEqual([0, 0]);
  });
});

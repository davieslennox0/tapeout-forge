import { describe, it, expect } from 'vitest';
import { randomNetlist, checkSecretShape } from './secret.js';

describe('random example netlist', () => {
  it('always has a valid shape', () => {
    for (let trial = 0; trial < 20; trial++) {
      const s = randomNetlist(4, 1, 16);
      expect(() => checkSecretShape(s)).not.toThrow();
      expect(s.gates.length).toBe(16);
    }
  });
  it('uses the given random source', () => {
    const s = randomNetlist(2, 1, 3, () => 0);
    expect(s.gates).toEqual([
      [0, 0],
      [0, 0],
      [0, 0],
    ]);
  });
});

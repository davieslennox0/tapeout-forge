import { describe, it, expect } from 'vitest';
import { classifyProveError } from './memory.js';

describe('prover failures', () => {
  it('a RangeError or an out-of-memory message is a memory failure', () => {
    expect(classifyProveError(new RangeError('Array buffer allocation failed'))).toBe('memory');
    expect(classifyProveError(new Error('WebAssembly.Memory.grow(): could not allocate memory'))).toBe('memory');
    expect(classifyProveError({ message: 'out of memory' })).toBe('memory');
  });
  it('anything else is a plain failure', () => {
    expect(classifyProveError(new Error('wrong commitment'))).toBe('failed');
    expect(classifyProveError('nope')).toBe('failed');
  });
});

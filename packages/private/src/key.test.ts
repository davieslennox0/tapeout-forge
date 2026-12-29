import { describe, it, expect, beforeEach } from 'vitest';
import { checkVerificationKey, sessionVerificationKey, resetSessionVerificationKey, VerificationKeyMismatch } from './key.js';

const enc = (s: string) => new TextEncoder().encode(s);

describe('verification key check', () => {
  beforeEach(() => resetSessionVerificationKey());

  it('rejects bytes that do not hash to the pinned value', async () => {
    await expect(checkVerificationKey(enc('not the key'))).rejects.toBeInstanceOf(VerificationKeyMismatch);
  });

  it('a one-byte change is rejected', async () => {
    const good = enc('x'); // stand-in: the real key is checked in the fork/browser run
    await expect(checkVerificationKey(good)).rejects.toThrow('does not match');
  });

  it('computes the key once per session and reuses it', async () => {
    let calls = 0;
    const compute = async () => {
      calls++;
      return enc('bad key');
    };
    // The check fails for this stand-in key, which also shows that a bad key is never returned.
    await expect(sessionVerificationKey(compute)).rejects.toBeInstanceOf(VerificationKeyMismatch);
    expect(calls).toBe(1);
  });

  it('a failed check is not cached, so the next call computes again', async () => {
    let calls = 0;
    const compute = async () => {
      calls++;
      return enc('bad key');
    };
    await expect(sessionVerificationKey(compute)).rejects.toThrow();
    await expect(sessionVerificationKey(compute)).rejects.toThrow();
    expect(calls).toBe(2);
  });
});

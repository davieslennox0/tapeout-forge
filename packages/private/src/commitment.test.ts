import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { computeCommitment } from './commitment.js';
import { checkSecretShape, SecretShapeError, randomSalt, gateWords } from './secret.js';
import { COMMIT_CIRCUIT_SHA256 } from './pins.js';

const vec = JSON.parse(readFileSync(fileURLToPath(new URL('../test/fixtures/commit-vector.json', import.meta.url)), 'utf8'));

describe('commitment', () => {
  it('the commit circuit artifact is the pinned one', () => {
    const bytes = readFileSync(fileURLToPath(new URL('../artifacts/commit.json', import.meta.url)));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(COMMIT_CIRCUIT_SHA256);
  });

  it('matches the commitment nargo computed for the same netlist and salt', async () => {
    const c = await computeCommitment({ nIn: vec.nIn, nOut: vec.nOut, gates: vec.gates }, BigInt(vec.salt));
    expect('0x' + c.toString(16)).toBe(vec.commit);
  });

  it('a different salt gives a different commitment', async () => {
    const s = { nIn: vec.nIn, nOut: vec.nOut, gates: vec.gates };
    const a = await computeCommitment(s, BigInt(vec.salt));
    const b = await computeCommitment(s, BigInt(vec.salt) + 1n);
    expect(a).not.toBe(b);
  });
});

describe('secret netlist shape', () => {
  const ok = { nIn: 2, nOut: 1, gates: [[2, 3] as [number, number]] };
  it('accepts a valid netlist', () => expect(() => checkSecretShape(ok)).not.toThrow());
  it('refuses a gate that reads a later signal', () => {
    expect(() => checkSecretShape({ nIn: 2, nOut: 1, gates: [[2, 4]] })).toThrow(SecretShapeError);
  });
  it('refuses the limits: 17 inputs, 9 outputs, 129 gates', () => {
    expect(() => checkSecretShape({ ...ok, nIn: 17 })).toThrow(/inputs/);
    expect(() => checkSecretShape({ ...ok, nOut: 9 })).toThrow(/outputs/);
    expect(() => checkSecretShape({ nIn: 1, nOut: 1, gates: Array.from({ length: 129 }, () => [0, 1] as [number, number]) })).toThrow(/gates/);
  });
  it('gate words are a + (b << 24), padded to 128', () => {
    const w = gateWords({ nIn: 2, nOut: 1, gates: [[2, 3]] });
    expect(w[0]).toBe(String(2 + (3 << 24)));
    expect(w.length).toBe(128);
  });
});

describe('salt', () => {
  it('is below 2^248 and uses all the bytes it is given', () => {
    const s = randomSalt(() => new Uint8Array(31).fill(0xff));
    expect(s < 1n << 248n).toBe(true);
    expect(s).toBe((1n << 248n) - 1n);
  });
});

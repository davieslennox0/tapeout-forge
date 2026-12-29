// The circuit and salt must never appear in anything that leaves the page: transaction calldata, and the
// strings the report builder and the console scrubber produce. Checked in the forms a leak could take.
import { describe, it, expect } from 'vitest';
import { encodeAsk, encodeAnswer, encodeRegister, encodeSubmit } from './tap.js';
import { randomNetlist, randomSalt } from './secret.js';

function forms(label: string, v: bigint): string[] {
  const hex = v.toString(16);
  return [v.toString(), hex, '0x' + hex, hex.padStart(64, '0'), '0x' + hex.padStart(64, '0')].filter((s) => s.length >= 6);
}

function needlesOf(salt: bigint, gates: [number, number][]): string[] {
  const out = forms('salt', salt);
  gates.forEach(([a, b]) => {
    out.push(...forms('gate', BigInt(a) + (BigInt(b) << 24n)));
  });
  return out;
}

describe('the circuit and salt never reach calldata', () => {
  const salt = randomSalt(() => new Uint8Array(31).fill(0xa5));
  const netlist = randomNetlist(4, 1, 16, (n) => (n * 7 + 3) % n);
  const needles = needlesOf(salt, netlist.gates);
  const commit = 0x2217e563b43bf6c0589265c5a7d12aa783ad8c0c460d8cb728328e89a269bf33n;
  const owner = '0x' + '11'.repeat(20);
  const proof = new Uint8Array(8000).map((_, i) => (i * 31) & 0xff);

  it('the needles are present in the test data (the check can see them)', () => {
    expect(needles.length).toBeGreaterThan(20);
  });

  it('register, ask, submit and answer calldata contain no circuit or salt value', () => {
    const calls = [
      encodeRegister(commit, 4, 1, owner, 3600),
      encodeAsk(owner, commit, 3),
      encodeSubmit(12345n, 1, proof),
      encodeAnswer(12345n),
    ];
    for (const data of calls) {
      const lower = data.toLowerCase();
      for (const n of needles) expect(lower.includes(n.toLowerCase())).toBe(false);
    }
  });
});

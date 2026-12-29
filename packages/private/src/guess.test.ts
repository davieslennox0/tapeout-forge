import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Netlist } from '@forgeout/core';
import { checkGuess } from './guess.js';
import { checkPrivateLimits, PrivateLimitError } from './limits.js';

// A separate dummy puzzle (test/fixtures/dummy-puzzle.json): its answers come from rule R3, not from a real puzzle.
const answers: { x: number; y: number }[] = JSON.parse(
  readFileSync(fileURLToPath(new URL('../test/fixtures/dummy-puzzle.json', import.meta.url)), 'utf8'),
).answers;

/**
 * Builds a NAND-only netlist that computes exactly the given 4-input table, as a sum of minterms.
 * Used to make a guess whose answers match the public puzzle, so the accept path is tested for real.
 */
function netlistFromTable(table: number[]): Netlist {
  const gates: Netlist['gates'] = [];
  let next = 2 + 4; // signals 0,1 are constants, 2..5 are the inputs
  const nand = (a: number, b: number): number => {
    gates.push({ kind: 'NAND', a, b });
    return next++;
  };
  const not = (a: number) => nand(a, a);
  const and = (a: number, b: number) => not(nand(a, b));
  const or = (a: number, b: number) => nand(not(a), not(b));
  const terms: number[] = [];
  for (let x = 0; x < 16; x++) {
    if (table[x] !== 1) continue;
    let term: number | null = null;
    for (let j = 0; j < 4; j++) {
      const lit = (x >> j) & 1 ? 2 + j : not(2 + j);
      term = term === null ? lit : and(term, lit);
    }
    terms.push(term as number);
  }
  if (terms.length === 0) {
    // constant 0: x0 AND NOT x0
    terms.push(and(2, not(2)));
  }
  let out = terms[0];
  for (let k = 1; k < terms.length; k++) out = or(out, terms[k]);
  return { nIn: 4, nOut: 1, gates };
}

const TABLE = Array.from({ length: 16 }, (_, x) => answers.find((a) => a.x === x)!.y);

describe('guess the circuit: checking a guess against the public answers', () => {
  it('accepts a guess with the same function as the hidden circuit (the dummy puzzle, rule R3)', () => {
    expect(checkGuess(netlistFromTable(TABLE), answers)).toEqual({ ok: true });
  });

  it('reports the first input where the guess is wrong, with the expected and the guessed output', () => {
    // flip the output for input 5 in the table the guess is built from
    const wrong = [...TABLE];
    wrong[5] = 1 - wrong[5];
    const result = checkGuess(netlistFromTable(wrong), answers);
    expect(result).toEqual({ ok: false, x: 5, expected: TABLE[5], got: 1 - TABLE[5] });
  });

  it('refuses a guess with the wrong shape', () => {
    const wrong: Netlist = { nIn: 3, nOut: 1, gates: [] };
    expect(() => checkGuess(wrong, answers)).toThrow(PrivateLimitError);
  });

  it('refuses a guess that uses a latch', () => {
    const latch = { nIn: 4, nOut: 1, gates: [{ kind: 'LATCH' as const, d: 2 }] } as Netlist;
    expect(() => checkGuess(latch, answers)).toThrow(/Latches/);
  });
});

describe('private limits', () => {
  it('refuses LATCH and REF', () => {
    expect(() => checkPrivateLimits({ nIn: 1, nOut: 1, gates: [{ kind: 'LATCH', d: 2 }] } as Netlist)).toThrow(/Latches/);
    expect(() =>
      checkPrivateLimits({ nIn: 1, nOut: 1, gates: [{ kind: 'REF', addr: 0n, id: 0n, nIn: 1, nOut: 1, inputs: [2] }] } as unknown as Netlist),
    ).toThrow(/REF/);
  });

  it('refuses more than 16 inputs, 8 outputs or 128 gates', () => {
    expect(() => checkPrivateLimits({ nIn: 17, nOut: 1, gates: [] })).toThrow(/16 inputs/);
    expect(() => checkPrivateLimits({ nIn: 1, nOut: 9, gates: [] })).toThrow(/8 outputs/);
    const many = Array.from({ length: 129 }, () => ({ kind: 'NAND' as const, a: 0, b: 1 }));
    expect(() => checkPrivateLimits({ nIn: 1, nOut: 1, gates: many })).toThrow(/128 gates/);
  });

  it('accepts a netlist at the limits', () => {
    const at = Array.from({ length: 128 }, () => ({ kind: 'NAND' as const, a: 0, b: 1 }));
    expect(() => checkPrivateLimits({ nIn: 16, nOut: 8, gates: at })).not.toThrow();
  });
});

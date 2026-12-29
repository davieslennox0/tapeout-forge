import { evalCombinational, type Netlist } from '@forgeout/core';
import { checkPrivateLimits, PrivateLimitError } from './limits.js';

/** The guess puzzle has 4 inputs and 1 output. The answers are the public y for each of the 16 inputs. */
export const GUESS_NIN = 4;
export const GUESS_NOUT = 1;

export interface GuessAnswer {
  x: number;
  y: number;
}

export type GuessResult =
  | { ok: true }
  | { ok: false; x: number; expected: number; got: number };

/** Compares a guessed netlist with the public answers. Refuses shapes the puzzle does not use. */
export function checkGuess(guess: Netlist, answers: readonly GuessAnswer[]): GuessResult {
  checkPrivateLimits(guess);
  if (guess.nIn !== GUESS_NIN || guess.nOut !== GUESS_NOUT) {
    throw new PrivateLimitError(
      `The guess must have ${GUESS_NIN} inputs and ${GUESS_NOUT} output; this one has ${guess.nIn} and ${guess.nOut}.`,
    );
  }
  if (answers.length !== 1 << GUESS_NIN) {
    throw new Error('the puzzle must have one answer for each of the 16 inputs');
  }
  for (const { x, y } of answers) {
    const bits = Array.from({ length: GUESS_NIN }, (_, j) => (x >> j) & 1);
    const got = evalCombinational(guess, bits)[0];
    if (got !== y) return { ok: false, x, expected: y, got };
  }
  return { ok: true };
}

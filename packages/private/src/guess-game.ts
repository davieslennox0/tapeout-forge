// The Guess the circuit game state. Pure functions: the page keeps the state, these decide what counts.
import { RULES, ruleById, ruleForTable, type Rule } from './rules.js';

export interface GameState {
  /** Questions asked so far: each reveal of a new input, and each guess (right or wrong). */
  questions: number;
  /** Inputs already revealed, in the order asked. */
  revealed: number[];
  /** Rules already ruled out by a wrong guess. */
  eliminated: string[];
  won: boolean;
}

export const NEW_GAME: GameState = { questions: 0, revealed: [], eliminated: [], won: false };

export type MoveResult =
  | { kind: 'ignored'; reason: string; state: GameState }
  | { kind: 'revealed'; x: number; y: number; state: GameState }
  | { kind: 'right' | 'wrong'; ruleId: string; state: GameState };

export interface Answer {
  x: number;
  y: number;
}

/** Reveals the answer for input x. Asking again for an input already revealed does not count. */
export function askGame(s: GameState, x: number, answers: readonly Answer[]): MoveResult {
  if (s.won) return { kind: 'ignored', reason: 'already solved', state: s };
  if (!Number.isInteger(x) || x < 0 || x > 15) return { kind: 'ignored', reason: 'choose an input from 0 to 15', state: s };
  const y = answers.find((a) => a.x === x)?.y;
  if (y === undefined) return { kind: 'ignored', reason: 'no answer for that input', state: s };
  if (s.revealed.includes(x)) return { kind: 'ignored', reason: 'already revealed', state: s };
  return { kind: 'revealed', x, y, state: { ...s, questions: s.questions + 1, revealed: [...s.revealed, x] } };
}

/**
 * A guess at one of the eight rules. Right ends the game. Wrong counts as a question and rules the rule out.
 * Guessing a rule already ruled out does not count.
 */
export function guessGame(s: GameState, ruleId: string, answers: readonly Answer[]): MoveResult {
  if (s.won) return { kind: 'ignored', reason: 'already solved', state: s };
  if (!RULES.some((r) => r.id === ruleId)) return { kind: 'ignored', reason: 'unknown rule', state: s };
  if (s.eliminated.includes(ruleId)) return { kind: 'ignored', reason: 'already ruled out', state: s };
  const hidden = hiddenRuleOf(answers);
  const questions = s.questions + 1;
  if (hidden && hidden.id === ruleId) {
    return { kind: 'right', ruleId, state: { ...s, questions, won: true } };
  }
  return { kind: 'wrong', ruleId, state: { ...s, questions, eliminated: [...s.eliminated, ruleId] } };
}

/** The rule the answers come from, or null if they match none. Used by the page's check, not shown as-is. */
export function hiddenRuleOf(answers: readonly Answer[]): Rule | null {
  const table = Array.from({ length: 16 }, (_, x) => answers.find((a) => a.x === x)?.y ?? -1);
  return ruleForTable(table);
}

/** Text to share. Says how many questions it took. Never says which rule, or any answer. */
export function shareText(questions: number, siteUrl: string): string {
  const q = questions === 1 ? '1 question' : `${questions} questions`;
  return `I solved Forgeout's Guess the circuit in ${q}. ${siteUrl}`;
}

export { ruleById };

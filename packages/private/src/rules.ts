// The eight plain-English rules for "Guess the circuit". Each is a 4-input truth table (16 rows, input x
// with switch 1 as bit 0). All eight tables are different, and the three questions on inputs 1, 3 and 9
// tell all eight apart (see rules.test.ts).

export interface Rule {
  id: string;
  text: string;
  /** Output for input x = 0..15 (switch k is bit k-1 of x). */
  table: number[];
}

const bits = (x: number) => [0, 1, 2, 3].map((j) => (x >> j) & 1);

function rule(id: string, text: string, f: (s: number[]) => boolean): Rule {
  return { id, text, table: Array.from({ length: 16 }, (_, x) => (f(bits(x)) ? 1 : 0)) };
}

const count = (s: number[]) => s.reduce((a, b) => a + b, 0);

export const RULES: readonly Rule[] = [
  rule('R1', 'Exactly one of the four switches is on.', (s) => count(s) === 1),
  rule('R2', 'At least three of the four switches are on.', (s) => count(s) >= 3),
  rule('R3', 'An even number of the four switches are on.', (s) => count(s) % 2 === 0),
  rule('R4', 'Switches 1 and 2 are both on, or switches 3 and 4 are both on.', (s) => (s[0] && s[1]) === 1 || (s[2] && s[3]) === 1),
  rule('R5', 'Switch 1 or switch 2 is on, and switch 3 or switch 4 is on.', (s) => (s[0] || s[1]) === 1 && (s[2] || s[3]) === 1),
  rule('R6', 'Switch 1 is on, unless switch 4 is on.', (s) => s[0] === 1 && s[3] === 0),
  rule('R7', 'Switch 1 or switch 2 is on, but not both.', (s) => s[0] !== s[1]),
  rule('R12', 'Switch 1 is on, or switches 3 and 4 are both on.', (s) => s[0] === 1 || (s[2] === 1 && s[3] === 1)),
];

/** The three questions (inputs x) that tell all eight rules apart. */
export const SEPARATING_QUESTIONS: readonly number[] = [1, 3, 9];

export function ruleById(id: string): Rule {
  const r = RULES.find((q) => q.id === id);
  if (!r) throw new Error(`no rule ${id}`);
  return r;
}

/** The rule whose truth table equals these answers, or null if none does. */
export function ruleForTable(table: readonly number[]): Rule | null {
  return RULES.find((r) => r.table.every((v, x) => v === table[x])) ?? null;
}

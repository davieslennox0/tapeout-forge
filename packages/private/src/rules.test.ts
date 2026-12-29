import { describe, it, expect } from 'vitest';
import { RULES, SEPARATING_QUESTIONS, ruleForTable, ruleById } from './rules.js';

describe('the eight rules', () => {
  it('there are eight, with distinct ids and plain-English text', () => {
    expect(RULES.length).toBe(8);
    expect(new Set(RULES.map((r) => r.id)).size).toBe(8);
    for (const r of RULES) {
      expect(r.text.endsWith('.')).toBe(true);
      expect(r.text).not.toMatch(/0x|\b[01]{4}\b/); // no hex or bit strings in the words
    }
  });

  it('all eight truth tables are different', () => {
    const tables = new Set(RULES.map((r) => r.table.join('')));
    expect(tables.size).toBe(8);
  });

  it('no rule is constant, so none can be guessed from one answer', () => {
    for (const r of RULES) expect(new Set(r.table).size).toBe(2);
  });

  it('three questions tell all eight apart', () => {
    expect(SEPARATING_QUESTIONS.length).toBe(3);
    const signatures = new Set(RULES.map((r) => SEPARATING_QUESTIONS.map((x) => r.table[x]).join('')));
    expect(signatures.size).toBe(8);
  });

  it('finds the rule for a table, and nothing for a table no rule matches', () => {
    expect(ruleForTable(ruleById('R3').table)?.id).toBe('R3');
    expect(ruleForTable(new Array(16).fill(1))).toBeNull();
  });
});

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

describe('the rules file the generator reads is current', () => {
  it('artifacts/rules.json matches RULES (regenerate with tools/export-rules.ts)', () => {
    const json = JSON.parse(readFileSync(fileURLToPath(new URL('../artifacts/rules.json', import.meta.url)), 'utf8'));
    expect(json).toEqual(RULES.map((r) => ({ id: r.id, table: r.table })));
  });
});

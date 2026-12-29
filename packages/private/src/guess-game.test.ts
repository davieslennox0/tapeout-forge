import { describe, it, expect } from 'vitest';
import { askGame, guessGame, NEW_GAME, shareText, hiddenRuleOf } from './guess-game.js';
import { ruleById, RULES } from './rules.js';

// Answers come from the rule under test; a dummy puzzle, not the real one.
const answersFrom = (id: string) => Array.from({ length: 16 }, (_, x) => ({ x, y: ruleById(id).table[x] }));
const ANS = answersFrom('R3');

describe('asking', () => {
  it('reveals one answer and counts it', () => {
    const r = askGame(NEW_GAME, 5, ANS);
    expect(r.kind).toBe('revealed');
    if (r.kind !== 'revealed') return;
    expect(r.y).toBe(ruleById('R3').table[5]);
    expect(r.state.questions).toBe(1);
    expect(r.state.revealed).toEqual([5]);
  });

  it('asking the same input again does not count', () => {
    const once = askGame(NEW_GAME, 5, ANS);
    if (once.kind !== 'revealed') throw new Error('expected a reveal');
    const again = askGame(once.state, 5, ANS);
    expect(again.kind).toBe('ignored');
    expect(again.state.questions).toBe(1);
  });

  it('refuses an input outside 0 to 15', () => {
    expect(askGame(NEW_GAME, 16, ANS).kind).toBe('ignored');
    expect(askGame(NEW_GAME, -1, ANS).kind).toBe('ignored');
  });
});

describe('guessing', () => {
  it('a wrong guess counts as a question and rules that rule out', () => {
    const r = guessGame(NEW_GAME, 'R1', ANS);
    expect(r.kind).toBe('wrong');
    expect(r.state.questions).toBe(1);
    expect(r.state.eliminated).toEqual(['R1']);
    expect(r.state.won).toBe(false);
  });

  it('guessing a ruled-out rule again does not count', () => {
    const w = guessGame(NEW_GAME, 'R1', ANS);
    const again = guessGame(w.state, 'R1', ANS);
    expect(again.kind).toBe('ignored');
    expect(again.state.questions).toBe(1);
  });

  it('the right guess wins and counts', () => {
    const r = guessGame(NEW_GAME, 'R3', ANS);
    expect(r.kind).toBe('right');
    expect(r.state.won).toBe(true);
    expect(r.state.questions).toBe(1);
  });

  it('after a win, nothing more counts', () => {
    const won = guessGame(NEW_GAME, 'R3', ANS);
    expect(askGame(won.state, 2, ANS).kind).toBe('ignored');
    expect(guessGame(won.state, 'R4', ANS).kind).toBe('ignored');
  });

  it('a unknown rule is refused without counting', () => {
    expect(guessGame(NEW_GAME, 'R99', ANS).kind).toBe('ignored');
  });
});

describe('a full game', () => {
  it('the three separating questions and then the right guess, counted as four', () => {
    // Every rule's answers work the same way: pick each rule as the hidden one and win.
    for (const rule of RULES) {
      const answers = answersFrom(rule.id);
      let s = NEW_GAME;
      for (const x of [1, 3, 9]) {
        const r = askGame(s, x, answers);
        if (r.kind !== 'revealed') throw new Error('expected a reveal');
        s = r.state;
      }
      expect(s.questions).toBe(3);
      const win = guessGame(s, rule.id, answers);
      expect(win.kind).toBe('right');
      expect(win.state.questions).toBe(4);
    }
  });
});

describe('the hidden rule and sharing', () => {
  it('hiddenRuleOf finds the rule the answers come from', () => {
    expect(hiddenRuleOf(ANS)?.id).toBe('R3');
  });

  it('the share text gives the count and never a rule or an answer', () => {
    const t = shareText(4, 'https://forgeout.xyz/guess.html');
    expect(t).toContain('4 questions');
    expect(t).not.toMatch(/R\d|rule|answer|switch/i);
    expect(shareText(1, 'x')).toContain('in 1 question. x');
  });
});

import { describe, it, expect } from 'vitest';
import { exprToRows, fromRows, serialize, checkEquivalence, type Netlist, type Objective, exhaustiveTruthTable } from '@forgeout/core';
import { parseTarget, optimizeTarget, score, hexToBytes } from './input.js';

const OBJECTIVES: Objective[] = ['area', 'depth', 'balanced', 'c'];
const CASES: { expr: string; gates: number }[] = [
  { expr: '(a&b)|(c&d)', gates: 3 },
  { expr: 'a&b&c&d', gates: 6 },
  { expr: 'a^b^c^d', gates: 12 },
];

/** The truth table as CSV (one row per input x, in order). */
function csvOf(expr: string): string {
  return exprToRows(expr).rows.join('\n');
}
/** The truth table as hex: bit x is row x. */
function hexTtOf(expr: string): string {
  const rows = exprToRows(expr).rows;
  const tt = rows.reduce((acc, r, x) => acc | (BigInt(r) << BigInt(x)), 0n);
  return '0x' + tt.toString(16).padStart(rows.length / 4, '0');
}
function netlistHex(nl: Netlist): string {
  return '0x' + Array.from(serialize(nl)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

describe('the expression input: area gate counts 3, 6, 12', () => {
  for (const { expr, gates } of CASES) {
    for (const obj of OBJECTIVES) {
      it(`${expr} · ${obj}: equivalent, never worse than the reference on ${obj}${obj === 'area' ? `, ${gates} gates` : ''}`, () => {
        const t = parseTarget('expr', expr);
        const r = optimizeTarget(t, obj);
        expect(checkEquivalence(r.netlist, t.reference!).equivalent).toBe(true);
        expect(score(r.netlist, obj)).toBeLessThanOrEqual(score(t.reference!, obj));
        if (obj === 'area') expect(r.netlist.gates.length).toBe(gates);
      });
    }
  }
});

// Known gap: a truth table has no expression to start from, and the browser cannot run yosys-abc (the CLI
// runs it when it is installed, and gets 3, 6, 12). So these are what the browser optimizer produces.
const BROWSER_TT_AREA: Record<string, number> = { '(a&b)|(c&d)': 8, 'a&b&c&d': 10, 'a^b^c^d': 12 };
describe('truth-table inputs (csv, hex): equivalent, browser area counts recorded', () => {
  for (const { expr } of CASES) {
    const nin = exprToRows(expr).vars.length;
    const inputs: [string, ReturnType<typeof parseTarget>][] = [
      ['csv', parseTarget('csv', csvOf(expr), { nin })],
      ['hex', parseTarget('hex', hexTtOf(expr), { nin, nout: 1 })],
    ];
    for (const [label, target] of inputs) {
      for (const obj of OBJECTIVES) {
        it(`${expr} · ${label} · ${obj}: equivalent${obj === 'area' ? `, ${BROWSER_TT_AREA[expr]} gates in the browser` : ''}`, () => {
          const r = optimizeTarget(target, obj);
          const ref = parseTarget('expr', expr).reference!;
          expect(checkEquivalence(r.netlist, ref).equivalent).toBe(true);
          if (obj === 'area') expect(r.netlist.gates.length).toBe(BROWSER_TT_AREA[expr]);
        });
      }
    }
  }
});

describe('a pasted netlist is never returned worse', () => {
  // The 3-gate netlist for (a&b)|(c&d), built from the expression, padded with two useless NOT gates.
  const best = parseTarget('expr', '(a&b)|(c&d)').reference!;
  const bloated: Netlist = {
    ...best,
    gates: [...best.gates, { kind: 'NAND', a: best.nIn + 1 + best.gates.length, b: best.nIn + 1 + best.gates.length }],
  };
  bloated.gates.push({ kind: 'NAND', a: bloated.nIn + bloated.gates.length, b: bloated.nIn + bloated.gates.length });
  // Re-point the output at the end so the bloated netlist still computes the same function.
  const last = bloated.gates.length - 1;
  bloated.gates[last] = { kind: 'NAND', a: bloated.nIn + last, b: bloated.nIn + last };

  for (const obj of OBJECTIVES) {
    it(`pasted hex netlist, ${obj}: result scores no worse than the paste`, () => {
      const hex = netlistHex(bloated);
      const t = parseTarget('hex', hex, { nin: 4, nout: 1 });
      const r = optimizeTarget(t, obj);
      expect(checkEquivalence(r.netlist, bloated).equivalent).toBe(true);
      expect(score(r.netlist, obj)).toBeLessThanOrEqual(score(bloated, obj));
    });
  }

  it('the best netlist pasted comes back unchanged on every objective', () => {
    const t = parseTarget('hex', netlistHex(best), { nin: 4, nout: 1 });
    for (const obj of OBJECTIVES) {
      const r = optimizeTarget(t, obj);
      expect(r.netlist.gates.length).toBe(3);
    }
  });

  it('a multi-output netlist is shown unchanged, with a note', () => {
    const multi: Netlist = { nIn: 2, nOut: 2, gates: [{ kind: 'NAND', a: 2, b: 3 }, { kind: 'NAND', a: 2, b: 2 }] };
    const r = optimizeTarget(parseTarget('hex', netlistHex(multi), { nin: 2, nout: 2 }), 'area');
    expect(r.note).toMatch(/shown unchanged/);
    expect(r.netlist).toEqual(multi);
  });
});

describe('input parsing', () => {
  it('reads an expression, with its variables in alphabetical order', () => {
    const t = parseTarget('expr', 'c&a');
    expect(t.nIn).toBe(2);
  });
  it('refuses an expression with no variables', () => {
    expect(() => parseTarget('expr', '1')).toThrow();
  });
  it('refuses hex without nIn', () => {
    expect(() => parseTarget('hex', '0x1234')).toThrow(/nIn is required/);
  });
  it('refuses csv with the wrong number of rows', () => {
    expect(() => parseTarget('csv', '1\n0\n1', { nin: 2 })).toThrow(/power of 2|doesn't match/);
  });
  it('hexToBytes refuses non-hex text', () => {
    expect(() => hexToBytes('0xzz')).toThrow(/not hex/);
  });
  it('the truth table of the expression equals its exhaustive truth table from the reference', () => {
    const t = parseTarget('expr', '(a&b)|(c&d)');
    const got = exhaustiveTruthTable(t.reference!).map((r) => r[0]);
    expect(got).toEqual(exprToRows('(a&b)|(c&d)').rows);
    expect(fromRows(got)).toBe(t.tt);
  });
});

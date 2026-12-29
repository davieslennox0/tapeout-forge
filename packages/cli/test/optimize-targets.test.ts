import { describe, it, expect } from "vitest";
import { optimize, fromRows, checkEquivalence, evalCombinational } from "@forgeout/core";
import { exprToRows, exprToNandNetlist } from "../src/expr.js";

// Area targets for single-output expressions: the optimizer must reach these gate counts.
const TARGETS: [string, number][] = [
  ["(a&b)|(c&d)", 3],
  ["a&b&c&d", 6],
  ["a^b^c^d", 12],
];

describe("optimize: area targets from expressions", () => {
  for (const [expr, gates] of TARGETS) {
    it(`${expr} reaches ${gates} gates`, () => {
      const { vars, rows } = exprToRows(expr);
      const reference = exprToNandNetlist(expr);
      const result = optimize(vars.length, fromRows(rows), "area", { reference });
      expect(result.gates).toBe(gates);
      expect(checkEquivalence(result.netlist, reference).equivalent).toBe(true);
    });
  }

  it("the expression NAND netlist computes the expression on every row", () => {
    for (const [expr] of TARGETS) {
      const { vars, rows } = exprToRows(expr);
      const reference = exprToNandNetlist(expr);
      const got = rows.map((_, x) =>
        evalCombinational(reference, Array.from({ length: vars.length }, (_, j) => (x >> j) & 1))[0]
      );
      expect(got).toEqual(rows);
    }
  });
});

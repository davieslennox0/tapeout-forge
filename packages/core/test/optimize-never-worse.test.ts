import { describe, it, expect } from "vitest";
import type { Netlist } from "../src/netlist.js";
import { optimize, type Objective } from "../src/optimize.js";
import { checkEquivalence } from "../src/equivalence.js";
import { circuitDepth } from "../src/aig.js";
import { exhaustiveTruthTable } from "../src/simulate.js";
import { fromRows } from "../src/truthtable.js";

// Deterministic PRNG so the random circuits are the same on every run.
function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/** A random single-output NAND-only netlist: each gate reads two earlier signals (or a constant). */
function randomNetlist(rnd: () => number, nIn: number, nGates: number): Netlist {
  const gates: Netlist["gates"] = [];
  const pick = (limit: number) => Math.floor(rnd() * limit);
  for (let i = 0; i < nGates; i++) {
    const available = 2 + nIn + i; // constants 0 and 1, the inputs, then earlier gates
    gates.push({ kind: "NAND", a: pick(available), b: pick(available) });
  }
  return { nIn, nOut: 1, gates };
}

/** The score each objective minimizes (same definitions as optimize()). */
function score(nl: Netlist, objective: Objective): number {
  const gates = nl.gates.length;
  const depth = circuitDepth(nl);
  if (objective === "area") return gates;
  if (objective === "depth") return depth;
  return gates + depth; // balanced
}

describe("optimize: never worse than its input, always equivalent", () => {
  it("500 random circuits: every result is equivalent to its input and no worse on the objective", () => {
    const rnd = prng(20260101);
    const objectives: Objective[] = ["area", "depth", "balanced"];
    for (let i = 0; i < 500; i++) {
      const nIn = 1 + Math.floor(rnd() * 6); // 1..6 inputs
      const nGates = 1 + Math.floor(rnd() * 30);
      const input = randomNetlist(rnd, nIn, nGates);
      const rows = exhaustiveTruthTable(input).map((r) => r[0]);
      const objective = objectives[i % objectives.length];

      const result = optimize(nIn, fromRows(rows), objective, { reference: input });

      expect(checkEquivalence(result.netlist, input).equivalent, `circuit ${i}`).toBe(true);
      expect(score(result.netlist, objective), `circuit ${i} (${objective})`).toBeLessThanOrEqual(
        score(input, objective)
      );
    }
  }, 120_000);

  it("refuses a reference that does not match the truth table", () => {
    const and2: Netlist = { nIn: 2, nOut: 1, gates: [{ kind: "NAND", a: 2, b: 3 }, { kind: "NAND", a: 4, b: 4 }] };
    const or2: Netlist = { nIn: 2, nOut: 1, gates: [{ kind: "NAND", a: 2, b: 2 }, { kind: "NAND", a: 3, b: 3 }, { kind: "NAND", a: 4, b: 5 }] };
    const tt = fromRows(exhaustiveTruthTable(and2).map((r) => r[0]));
    expect(() => optimize(2, tt, "area", { reference: or2 })).toThrow(/does not match the truth table/);
  });
});

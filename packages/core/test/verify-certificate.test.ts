import { describe, it, expect } from "vitest";
import type { Netlist } from "../src/netlist.js";
import { dedupe } from "../src/optimize.js";
import { checkCertificate } from "../src/verify-certificate.js";
import type { DedupeCertificate } from "../src/certificate.js";

const SIMPLE: Netlist = {
  nIn: 2,
  nOut: 1,
  gates: [
    { kind: "NAND", a: 2, b: 3 }, // signal4
    { kind: "NAND", a: 2, b: 3 }, // signal5 - redundant duplicate of signal4
    { kind: "NAND", a: 4, b: 5 }, // signal6 (output), reads both
  ],
};

// Same shape as optimize.test.ts's dedupe regression fixture: nOut=2, output 0's own gate is
// itself redundant, forcing dedupe()'s "not already trailing" buffer-insertion path - exactly
// the path the real on-chain bug (2026-11-18) lived in, so the certificate checker needs to be
// exercised there too, not just on the trivial already-trailing case.
const MULTI_OUTPUT: Netlist = {
  nIn: 2,
  nOut: 2,
  gates: [
    { kind: "NAND", a: 2, b: 3 }, // signal4 (helper, kept)
    { kind: "NAND", a: 4, b: 4 }, // signal5 (helper, kept)
    { kind: "NAND", a: 2, b: 3 }, // signal6 (OUT0) - duplicate of signal4
    { kind: "NAND", a: 5, b: 5 }, // signal7 (OUT1) - unique
  ],
};

describe("checkCertificate - real dedupe() output", () => {
  it("accepts the certificate for a simple already-trailing case", () => {
    const { netlist, certificate } = dedupe(SIMPLE);
    expect(checkCertificate(SIMPLE, netlist, certificate)).toEqual({ valid: true });
  });

  it("accepts the certificate when dedupe needed the buffer-insertion (not-already-trailing) path", () => {
    const { netlist, certificate } = dedupe(MULTI_OUTPUT);
    expect(checkCertificate(MULTI_OUTPUT, netlist, certificate)).toEqual({ valid: true });
  });
});

describe("checkCertificate - deliberately corrupted certificates are rejected", () => {
  it("rejects a wrong mapping (one gate's gateMap entry points at an unrelated signal)", () => {
    const { netlist, certificate } = dedupe(MULTI_OUTPUT);
    const corrupted: DedupeCertificate = { ...certificate, gateMap: [...certificate.gateMap] };
    // Point gate 0's mapping at some other, unrelated gate in the optimized netlist instead of
    // its real match - if this were accepted, the checker would be rubber-stamping, not proving.
    const lastOptGateSignal = 2 + netlist.nIn + netlist.gates.length - 1;
    const firstOptGateSignal = 2 + netlist.nIn;
    corrupted.gateMap[0] = corrupted.gateMap[0] === lastOptGateSignal ? firstOptGateSignal : lastOptGateSignal;
    const result = checkCertificate(MULTI_OUTPUT, netlist, corrupted);
    expect(result.valid).toBe(false);
  });

  it("rejects a swapped output (the netlist's own trailing output 0/1 gates exchanged, gateMap left untouched)", () => {
    // MULTI_OUTPUT forces dedupe()'s buffer-insertion path, so the two real trailing gates are
    // its last two (each a double-negation buffer for one output) - swapping what THOSE two
    // gates compute, while leaving the certificate's (still-correct) direct matches alone, is a
    // genuine "output 0 and output 1 swapped" bug: exactly what the output-specific buffer-chain
    // check (not the generic per-gate check) must catch.
    const { netlist, certificate } = dedupe(MULTI_OUTPUT);
    const n = netlist.gates.length;
    const swapped: Netlist = { ...netlist, gates: [...netlist.gates] };
    [swapped.gates[n - 2], swapped.gates[n - 1]] = [swapped.gates[n - 1], swapped.gates[n - 2]];
    const result = checkCertificate(MULTI_OUTPUT, swapped, certificate);
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(/output/);
  });

  it("rejects a mutated gate (the optimized netlist's own gate no longer matches what the certificate claims)", () => {
    const { netlist, certificate } = dedupe(MULTI_OUTPUT);
    const mutated: Netlist = { ...netlist, gates: netlist.gates.map((g) => ({ ...g })) };
    const victim = mutated.gates[0] as { kind: "NAND"; a: number; b: number };
    // Flip one input of the first gate to something it never actually reads - the certificate
    // still claims the old (correct) mapping, so this must be caught, not silently accepted.
    victim.b = victim.a === 0 ? 1 : 0;
    const result = checkCertificate(MULTI_OUTPUT, mutated, certificate);
    expect(result.valid).toBe(false);
  });
});

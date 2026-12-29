import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { serialize, type Netlist } from "@forgeout/core";

// The CLI runs as a process so its exit code, stdout, stderr and written files are checked.
const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "../../..");
const TSX = join(repo, "node_modules/.bin/tsx");
const CLI = join(here, "../src/index.ts");

function run(args: string[]) {
  const r = spawnSync(TSX, [CLI, ...args], { encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

const MULTI_OUTPUT_MESSAGE = "optimize supports one output for now; `forgeout verify` supports several";

describe("optimize: single-output limit", () => {
  let dir: string;
  let twoOutputs: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "forgeout-limits-"));
    // 2 inputs, 2 outputs: NAND(a,b) and NAND(a,a) as the two output gates
    const nl: Netlist = {
      nIn: 2,
      nOut: 2,
      gates: [
        { kind: "NAND", a: 2, b: 3 },
        { kind: "NAND", a: 2, b: 2 },
      ],
    };
    twoOutputs = join(dir, "two-outputs.hex");
    writeFileSync(twoOutputs, "0x" + Buffer.from(serialize(nl)).toString("hex") + "\n");
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("refuses a multi-output netlist with exit 1 and the exact message, before any gate counts", () => {
    const out = join(dir, "should-not-exist.hex");
    const r = run(["optimize", twoOutputs, "--format", "netlist", "--nin", "2", "--nout", "2", "--objective", "area", "--out", out]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(MULTI_OUTPUT_MESSAGE);
    expect(r.out).not.toMatch(/gates=/);
    expect(r.out).not.toMatch(/netlist \(/);
    expect(existsSync(out)).toBe(false);
  });

  it("refuses --nout 2 for a truth-table input too", () => {
    const tt = join(dir, "tt.hex");
    writeFileSync(tt, "8\n"); // 2-input AND truth table
    const r = run(["optimize", tt, "--format", "hex", "--nin", "2", "--nout", "2", "--objective", "area"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(MULTI_OUTPUT_MESSAGE);
    expect(r.out).toBe("");
  });

  it("still optimizes a single-output netlist", () => {
    const single: Netlist = { nIn: 2, nOut: 1, gates: [{ kind: "NAND", a: 2, b: 3 }, { kind: "NAND", a: 4, b: 4 }] };
    const f = join(dir, "single.hex");
    writeFileSync(f, "0x" + Buffer.from(serialize(single)).toString("hex") + "\n");
    const r = run(["optimize", f, "--format", "netlist", "--nin", "2", "--nout", "1", "--objective", "area"]);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/verified: true/);
  });
});

describe("optimize: 18-input warning", () => {
  it("prints the warning to stderr for 18 inputs, and not for 2", () => {
    const dir = mkdtempSync(join(tmpdir(), "forgeout-warn-"));
    try {
      const f18 = join(dir, "zero18.hex");
      writeFileSync(f18, "0".repeat((1 << 18) / 4) + "\n"); // constant 0 over 18 inputs
      const r18 = run(["optimize", f18, "--format", "hex", "--nin", "18", "--objective", "area"]);
      expect(r18.code).toBe(0);
      expect(r18.err).toContain("this can take several minutes");

      const f2 = join(dir, "zero2.hex");
      writeFileSync(f2, "0\n");
      const r2 = run(["optimize", f2, "--format", "hex", "--nin", "2", "--objective", "area"]);
      expect(r2.err).not.toContain("this can take several minutes");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

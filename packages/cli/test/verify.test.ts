import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { parse, exhaustiveTruthTable } from "@forgeout/core";

// main() runs on import, so the CLI is spawned as a process and its exit code and output checked.
const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "../../..");
const TSX = join(repo, "node_modules/.bin/tsx");
const CLI = join(here, "../src/index.ts");
const FIX = join(here, "fixtures");

function run(args: string[]) {
  const r = spawnSync(TSX, [CLI, ...args], { encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
const verify = (args: string[]) => run(["verify", ...args]);
const fix = (name: string) => join(FIX, name);

describe("forge verify: fixtures", () => {
  it("PASSes a valid original/optimized JSON pair with exit 0", () => {
    const r = verify(["--original", fix("small-4in.original.json"), "--optimized", fix("small-4in.optimized.json")]);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^PASS:/);
  });

  it("PASSes the 6-input pair, which has a different structure (27 vs 32 gates) and the same function", () => {
    const rec = (f: string) => JSON.parse(readFileSync(fix(f), "utf8")).netlistHex;
    expect(parse(Uint8Array.from(Buffer.from(rec("small-6in.original.json").slice(2), "hex")), 6, 4).gates.length).toBe(27);
    expect(parse(Uint8Array.from(Buffer.from(rec("small-6in.optimized.json").slice(2), "hex")), 6, 4).gates.length).toBe(32);
    const r = verify(["--original", fix("small-6in.original.json"), "--optimized", fix("small-6in.optimized.json")]);
    expect(r.code).toBe(0);
  });

  it("PASSes the 9-input valid pair", () => {
    for (const n of ["small-6in", "medium-9in"]) {
      const r = verify(["--original", fix(`${n}.original.json`), "--optimized", fix(`${n}.optimized.json`)]);
      expect(r.code, n).toBe(0);
      expect(r.out, n).toMatch(/^PASS:/);
    }
  });

  it("FAILs each tampered optimized netlist with exit 1 and a reason", () => {
    for (const n of ["small-4in", "small-6in", "medium-9in"]) {
      const r = verify(["--original", fix(`${n}.original.json`), "--optimized", fix(`${n}.tampered.json`)]);
      expect(r.code, n).toBe(1);
      expect(r.out, n).toMatch(/^FAIL: outputs differ/);
      expect(r.out, n).toMatch(/original outputs:/);
    }
  });

  it("each tampered fixture really computes a different function (not just a different structure)", () => {
    for (const n of ["small-4in", "small-6in", "medium-9in"]) {
      const load = (f: string) => {
        const rec = JSON.parse(readFileSync(fix(f), "utf8"));
        return parse(Uint8Array.from(Buffer.from(rec.netlistHex.replace(/^0x/, ""), "hex")), rec.nIn, rec.nOut);
      };
      const orig = load(`${n}.original.json`);
      const tampered = load(`${n}.tampered.json`);
      const a = exhaustiveTruthTable(orig);
      const b = exhaustiveTruthTable(tampered);
      let differing = 0;
      for (let x = 0; x < a.length; x++) for (let k = 0; k < orig.nOut; k++) if (a[x][k] !== b[x][k]) differing++;
      expect(differing, n).toBeGreaterThan(0);
    }
  });
});

describe("forge verify: optimize output", () => {
  let tmp: string;
  let orig: string;
  beforeAll(() => {
    tmp = mkdtempSync(join(tmpdir(), "forge-verify-"));
    writeFileSync(join(tmp, "in6.expr"), "(a&b)|(c&d)|(e&f)\n");
    // a single-output netlist, written by optimize --out (hex text)
    const gen = run(["optimize", join(tmp, "in6.expr"), "--format", "expr", "--objective", "depth", "--out", join(tmp, "orig.hex")]);
    expect(gen.code).toBe(0);
    orig = join(tmp, "orig.hex");
  });
  afterAll(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it("PASSes the netlist optimize --out re-synthesized from the original", () => {
    const opt = join(tmp, "opt-area.hex");
    const gen = run(["optimize", orig, "--format", "netlist", "--nin", "6", "--nout", "1", "--objective", "area", "--out", opt]);
    expect(gen.code).toBe(0);
    const r = verify(["--original", orig, "--optimized", opt, "--nin", "6", "--nout", "1"]);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^PASS: the two netlists compute the same function for every input/);
  });

  it("PASSes an expression-built netlist with a different objective against the original", () => {
    const opt = join(tmp, "expr-area.hex");
    const gen = run(["optimize", join(tmp, "in6.expr"), "--format", "expr", "--objective", "area", "--out", opt]);
    expect(gen.code).toBe(0);
    const r = verify(["--original", orig, "--optimized", opt, "--nin", "6", "--nout", "1"]);
    expect(r.code).toBe(0);
  });

  it("requires --nin and --nout for a hex netlist", () => {
    const r = verify(["--original", orig, "--optimized", orig]);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/needs --nin and --nout/);
  });
});

describe("forge verify: refusals and bad input", () => {
  let tmp: string;
  beforeAll(() => {
    tmp = mkdtempSync(join(tmpdir(), "forge-verify-bad-"));
  });
  afterAll(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it("FAILs when nIn/nOut differ, with exit 1", () => {
    const r = verify(["--original", fix("small-4in.original.json"), "--optimized", fix("small-6in.optimized.json")]);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/^FAIL: shape mismatch/);
  });

  it("refuses more than 20 inputs with exit 2 and a not-supported message", () => {
    const hex = join(tmp, "nand21.hex");
    writeFileSync(hex, "0x00000002000002\n"); // one NAND gate, valid for nIn = 21
    const r = verify(["--original", hex, "--optimized", hex, "--nin", "21", "--nout", "1"]);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/not supported: .* 21 inputs; forgeout verify covers up to 20/);
    expect(r.out).not.toMatch(/PASS/);
  });

  it("refuses a LATCH netlist with exit 2 and a not-supported message", () => {
    const hex = join(tmp, "latch.hex");
    writeFileSync(hex, "0x01000002\n");
    const r = verify(["--original", hex, "--optimized", hex, "--nin", "1", "--nout", "1"]);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/not supported: .* LATCH gates/);
    expect(r.out).not.toMatch(/PASS/);
  });

  it("exits 2 for a missing file", () => {
    const r = verify(["--original", join(tmp, "does-not-exist.json"), "--optimized", fix("small-4in.optimized.json")]);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/cannot read/);
  });

  it("exits 2 for malformed JSON", () => {
    const bad = join(tmp, "bad.json");
    writeFileSync(bad, "{ not json");
    const r = verify(["--original", bad, "--optimized", fix("small-4in.optimized.json")]);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/not valid JSON/);
  });

  it("exits 2 for a record with a non-hex netlistHex", () => {
    const bad = join(tmp, "badhex.json");
    writeFileSync(bad, JSON.stringify({ netlistHex: "0xzz", nIn: 4, nOut: 4 }));
    const r = verify(["--original", bad, "--optimized", fix("small-4in.optimized.json")]);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/not an even-length hex string/);
  });

  it("exits 2 when arguments are missing", () => {
    const r = verify(["--original", fix("small-4in.original.json")]);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/--original and --optimized are required/);
  });

  it("exits 2 for an unknown flag", () => {
    const r = verify(["--original", fix("small-4in.original.json"), "--optimized", fix("small-4in.optimized.json"), "--bogus"]);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/unknown flag --bogus/);
  });
});

# Phase 0 findings (dedupe / audit index): NO-GO

Status: dedupe and the audit index are stopped. Phase 0A and later phases of that plan are not started.

## Corrections to the earlier Phase 0 report

- The "16-gate break-even" was wrong. REF'd gates still execute on chain, so a REF call never saves eval gas. The measurements below show REF costs more than inlining.
- The `simulate.ts` comment that said "FabX submissions forbid REF" overstated the spec. BUILD.md section 3 says REF is ineligible for FabX PoD scoring. That is a scoring rule, not a submission ban. The comment is fixed.

## REF semantics (TAP-02, from ref/TAP-02.md in the TapeScope repo)

- Signals: 0 and 1 are constants, then inputs, then one signal per element output in record order. A REF produces `nOut` signals. Outputs are the last `nOut` signals.
- References go backwards only, except LATCH `d`. The REF graph is acyclic.
- No nesting limit is imposed at tape-out. Deep chains fail on gas or call depth.
- Tape-out does not re-burn transistors for REF'd gates.

## Eval gas (cast estimate, X Layer RPC, read-only)

| Circuit | Gates | Eval gas |
|---|---|---|
| NAND-only, processor 0x8A60 id 9 | 1 | 51,755 |
| NAND-only, processor 0x8A60 id 1 | 4 | 58,594 |
| NAND-only, processor 0x8A60 id 3 | 13 | 79,652 |
| REF circuit, processor 0x69f6 id 1388 (also 1392) | 3 | 93,734 |

One REF call adds about 37k gas over the NAND-only cost of its subcircuit, so REF is never cheaper than inlining here.

## Live data

- 26 netlists on processors 0x8A60 and 0x57F3 were parsed. None contains a REF gate.
- TapeScope's snapshot lists 337 REF circuits on other processors (max depth 3).

## Overlap with existing work

- TapeScope (jayanth-kumar-morem/tapescope): family clustering, truth-table equivalence up to 12 inputs, REF graph, and a 12,298-circuit snapshot. It overlaps the audit and dedupe index.
- CircuitDepot (Suvom106/CircuitDepot): registry of reusable circuits with a PR-based manifest format. It overlaps dedupe and intake.
- Xnor (Nailer/xnor): on-chain row checking and a bounty market. Overlap is conceptual.

## Decision

NO-GO on dedupe and the audit index, per the user's direction. No Phase 1 work.

## New direction (Step 1, no product code)

Question: can a changed safety rule be proven no looser than the original, with a proof others can check without trusting us?

Test rule: block if amount > limit, or recipient not approved, or frozen. Eight-bit amount and limit.

- Safe edit: `allow = (amount <= limit) & approved & ~frozen`. Equivalent to the original. Exhaustive check over 262,144 inputs: 0 differences. Yosys miter passes. Z3 proves no loosening.
- Loosened edit: the limit comparison uses bits 7:1 only. Differs from the original on 128 inputs, all of them looser. Example: amount=1, limit=0 is allowed. Yosys (`sat -prove`), ABC (`cec`) and Z3 all find it.

Tools checked: Yosys 0.52, yosys-abc, CaDiCaL 1.7.3, Z3 5.5.0 (scratch venv). Not installed: cvc5, EQY, Lean, Cedar CLI, drat-trim, cake_lpr.

Related work:
- Cedar policy analysis: equivalence and implication checks via cvc5, with counterexamples. Works on Cedar policies, not bit-level rules.
- Lean `bv_decide`: runs CaDiCaL, checks an LRAT certificate with a verified checker. Suitable for proof of a bit-level theorem.
- Certifaiger: checks AIGER witness circuits for model checking. Better fit for model checking than rule diffs.

Status: awaiting user go for Step 2 (smallest prototype).

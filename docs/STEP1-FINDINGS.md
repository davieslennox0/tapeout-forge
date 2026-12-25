# Step 1 findings: can a loosened safety rule be caught? (kill-test)

Status: the kill condition was met, so Step 2 (prototype) and Step 3 (evaluation) are NOT started. No product code was written. Scripts are in `docs/step1/`.

## Question

Given a safety rule and an edited version, can a tool show with an independently checkable result that the edit is no looser than the original, and give a concrete counterexample when it is looser?

## Test rule

Block if `amount > limit`, or recipient not approved, or account frozen. Amount and limit are 8-bit.

- `old.v`: the original.
- `safe.v`: `allow = (amount <= limit) & approved & ~frozen`. Logically equivalent to the original.
- `loose.v`: the limit comparison uses bits 7:1 only. Looser. Example: amount=1, limit=0 is allowed although the original blocks it.

## Results (reproduced in this repo)

| Check | Safe edit | Loosened edit |
|---|---|---|
| Exhaustive enumeration (262,144 inputs) | 0 differences | 128 differences, all looser |
| Z3 containment (`docs/step1/z3_containment.py`) | unsat (not looser) | sat, e.g. amount=1, limit=0 |
| Yosys `sat -prove looser` (`run_yosys.sh`) | proven, no model | model found (amount=129, limit=128) |
| Yosys miter `-equiv` | passes | fails |
| ABC `cec` | equivalent | not equivalent, counterexample |

Note: for the safe-edit miter, `run_yosys.sh` prints no explicit success line. It reports no error, which I read as a pass.

## Cedar result (reported by the user, not reproduced here)

Cedar 4.16 `cedar symcc implies` with cvc5 1.3.1 proved the safe wallet-rule rewrite equivalent and produced a counterexample for the loosened one, in under 20 ms.

Caveat: `symcc` exits with status 0 even when the property does NOT hold. Callers must read the printed verdict, not the exit code.

## Existing tools

- **cedar-owl**: named by the user as an existing CI tool for Cedar policies. Not checked by me.
- **Lean `bv_decide`**: runs CaDiCaL and checks an LRAT certificate with a verified checker. Good for independently checkable bit-level proofs. Not tested here.
- **Certifaiger**: checks AIGER witness circuits for model checking. Weaker fit for rule diffs.

## Environment

Yosys 0.52, yosys-abc, CaDiCaL 1.7.3, Z3 5.5.0 (scratch venv, not committed). Not installed: cvc5, EQY, Lean, Cedar CLI, drat-trim, cake_lpr.

## Open

- Whether the Cedar result holds for the real wallet-rule format.
- Whether a checkable proof artifact (LRAT) is needed for the claim. Not tested.

#!/bin/sh
# Step 1 Yosys and ABC checks. Run from this directory. Needs yosys and yosys-abc.
set -e

echo "== miter: safe vs old (expect pass, no counterexample)"
yosys -p "read_verilog old.v safe.v; miter -equiv -flatten -make_assert -make_outputs rule_old rule_new m_safe; hierarchy -top m_safe; sat -verify -prove trigger 0 m_safe" 2>&1 | tail -3

echo "== miter: loose vs old (expect failure, counterexample)"
yosys -p "read_verilog old.v loose.v; miter -equiv -flatten -make_assert -make_outputs rule_old rule_new m_loose; hierarchy -top m_loose; sat -verify -prove trigger 0 m_loose" 2>&1 | grep -E "SUCCESS|FAIL|ERROR" | tail -2 || true

echo "== looser?: safe (expect proven, no model)"
yosys -p "read_verilog old.v safe.v chk.v; hierarchy -top chk; flatten; sat -prove looser 0 chk" 2>&1 | grep -E "SUCCESS|FAIL" | tail -2

echo "== looser?: loose (expect model found)"
yosys -p "read_verilog old.v loose.v chk.v; hierarchy -top chk; flatten; sat -prove looser 0 -show-ports chk" 2>&1 | grep -E "SUCCESS|FAIL|amount|limit|approved|frozen" | tail -8

echo "== ABC cec (synthesize to BLIF first)"
yosys -q -p "read_verilog old.v; synth -top rule_old; write_blif old.blif" >/dev/null 2>&1
yosys -q -p "read_verilog loose.v; synth -top rule_new; write_blif loose.blif" >/dev/null 2>&1
yosys -q -p "read_verilog safe.v; synth -top rule_new; write_blif safe.blif" >/dev/null 2>&1
yosys-abc -c "read_blif old.blif; cec loose.blif" 2>&1 | tail -2
yosys-abc -c "read_blif old.blif; cec safe.blif" 2>&1 | tail -2

# Sealed-proof feasibility spike (not a product)

Private input: a NAND netlist. Public: rule hash, gate count, equivalent flag.
The guest checks the netlist against the rule on all 2^3 inputs and panics on any
mismatch, so a wrong circuit produces no receipt.

Rule (public, compiled into the guest ELF): majority of three inputs, `maj3-v1`.

Cases: 6-gate MAJ3 (expect proof), 6-gate wrong (expect no proof), 51-gate MAJ3
padded with 45 unused NANDs (expect proof), 51-gate wrong (expect no proof).
The 51-gate case is a padded MAJ3, not a real 51-gate stop-rule circuit, because no
51-gate spec was supplied.

Not tested: zero-knowledge of the receipt, Groth16 wrapping, rule validity.

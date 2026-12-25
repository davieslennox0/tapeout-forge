`tap02.nr` and `poseidon2.nr` are taken from https://github.com/martinvibes/Shroud
(circuits/lib/src/tap02.nr and circuits/lib/src/poseidon2.nr), MIT licence, Copyright (c) 2026 martinvibes.
Licence text: LICENSE in this folder.

Changes made here: the netlist is a private witness, not public input; the commitment and
public-input binding are in `tapcommit` and `private_tap`. The evaluator (`tap02.nr`) is unchanged.

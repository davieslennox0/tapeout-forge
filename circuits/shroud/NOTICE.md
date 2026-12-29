`tap02.nr` and `poseidon2.nr` are taken from https://github.com/martinvibes/Shroud
(circuits/lib/src/tap02.nr and circuits/lib/src/poseidon2.nr), MIT licence, Copyright (c) 2026 martinvibes.
Licence text: LICENSE in this folder.

Changes made here: the netlist is a private witness, not public input; the commitment and
public-input binding are in `tapcommit` and `private_tap`. The evaluator (`tap02.nr`) is unchanged.

Outdated comment: the header of `tap02.nr` (lines 3-6) says the contract reads the netlist from the TapeOut processor
and passes it in as public inputs. That describes Shroud, not this project. Here the netlist is private, no contract
reads it, and the public inputs hold only a commitment to it. The file is kept byte-identical to upstream, so the
comment was left as it is.

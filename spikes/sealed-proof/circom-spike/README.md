# Sealed proof spike (25 Dec 2026)
Proves a SECRET NAND circuit computes a PUBLIC truth table. Circom + snarkjs Groth16. Unaudited test code.

    npm init -y && npm i snarkjs circom2
    node mk.mjs maj ; node mk.mjs stop 3        # write inputs + main circuit
    npx circom2 maj.circom --r1cs --wasm --O1   # same for stop3
    npx snarkjs powersoftau new bn128 15 p0 ; npx snarkjs powersoftau contribute p0 p1 -e=test ; npx snarkjs powersoftau prepare phase2 p1 p15
    npx snarkjs groth16 setup maj.r1cs p15 maj.zk0 ; npx snarkjs zkey contribute maj.zk0 maj.zkey -e=test ; npx snarkjs zkey export verificationkey maj.zkey maj.vk
    python3 t.py

Public: rule table, input count, exact gate count. Private: every wire.
Cost grows with 2^inputs. Checked sizes: maj 366 constraints, stop3 18,900, stop4 91,773 (compiled only, not proven).
Single-output, combinational only. The trusted setup here is a throwaway; never use it for anything real.

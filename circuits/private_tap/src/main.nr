// Proves: the hidden TAP-02 netlist behind `commit` outputs `y` on public input `x`.
// Private: the gates, the gate count (inside the commitment) and the salt.
// Public: commit, nIn, nOut, x, y and binding = [chain id, contract, caller, nonce]; the nonce is the question id.
// The verifier supplies binding, so the proof only verifies for that chain, contract, caller and nonce.
use shroud_lib::tap02;
use tapcommit::commitment;

fn main(
    gates: [Field; tap02::MAX_GATES],
    g: u32,
    salt: Field,
    commit: pub Field,
    n_in: pub u32,
    n_out: pub u32,
    x: pub Field,
    y: pub Field,
    binding: pub [Field; 4],
) {
    assert(commitment(gates, g, n_in, n_out, salt) == commit, "wrong commitment");
    x.assert_max_bit_size::<16>();
    let mut inputs: [bool; tap02::MAX_IN] = [false; tap02::MAX_IN];
    let mut rem = x as u64;
    for j in 0..tap02::MAX_IN {
        inputs[j] = (rem % 2) == 1;
        rem = rem / 2;
    }
    let out = tap02::eval_nand(inputs, n_in, gates, g, n_out);
    assert(tap02::pack_bits(out) == y, "wrong output");
    let _ = binding;
}

// Commitment to a hidden TAP-02 netlist. It binds every gate word, the gate count, nIn, nOut and a salt.
use shroud_lib::{poseidon2, tap02};

pub fn commitment(gates: [Field; tap02::MAX_GATES], g: u32, n_in: u32, n_out: u32, salt: Field) -> Field {
    let mut pre: [Field; 132] = [0; 132];
    for i in 0..tap02::MAX_GATES {
        pre[i] = gates[i];
    }
    pre[128] = g as Field;
    pre[129] = n_in as Field;
    pre[130] = n_out as Field;
    pre[131] = salt;
    poseidon2::hash(pre)
}

// Prints the commitment for a netlist (used by the host to build the public commit value).
use shroud_lib::tap02;
use tapcommit::commitment;

fn main(gates: [Field; tap02::MAX_GATES], g: u32, salt: Field, n_in: u32, n_out: u32) {
    std::println(commitment(gates, g, n_in, n_out, salt));
}

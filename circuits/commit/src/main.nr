// Returns the commitment for a netlist. The page runs this circuit with noir_js to get the public
// commit value; nothing is proved with it.
use shroud_lib::tap02;
use tapcommit::commitment;

fn main(gates: [Field; tap02::MAX_GATES], g: u32, salt: Field, n_in: u32, n_out: u32) -> pub Field {
    commitment(gates, g, n_in, n_out, salt)
}

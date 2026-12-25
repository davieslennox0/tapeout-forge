#![no_main]

use risc0_zkvm::guest::env;
use sealed_common::{check, Input};

risc0_zkvm::guest::entry!(main);

fn main() {
    let input: Input = env::read();
    match check(&input.netlist) {
        Ok(journal) => env::commit(&journal),
        // Panicking makes execution fail, so no receipt is produced for a wrong circuit.
        Err(e) => panic!("not equivalent: {e}"),
    }
}

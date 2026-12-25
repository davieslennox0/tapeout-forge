#![no_main]

use risc0_zkvm::guest::env;
use sealed_common::{check_maj3, check_stop8, Input};

risc0_zkvm::guest::entry!(main);

fn main() {
    let input: Input = env::read();
    let result = match input.mode {
        0 => check_maj3(&input.netlist, &input.salt),
        1 => check_stop8(&input.netlist, &input.lrat, &input.salt),
        m => Err(format!("unknown mode {m}")),
    };
    match result {
        Ok(journal) => env::commit(&journal),
        // Panicking makes execution fail, so no receipt is produced for a wrong circuit or bad proof.
        Err(e) => panic!("rejected: {e}"),
    }
}

#![no_main]

use risc0_zkvm::guest::env;
use sealed_common::{check_pair, legacy::legacy_cost, Input};

risc0_zkvm::guest::entry!(main);

fn main() {
    let input: Input = env::read();
    match input.mode {
        // Measurement only: previous guest with the truth-table hash.
        0 => legacy_cost(&input.private, &input.lrat, &input.salt, true)
            .unwrap_or_else(|e| panic!("rejected: {e}")),
        // Measurement only: previous guest without the truth-table hash.
        1 => legacy_cost(&input.private, &input.lrat, &input.salt, false)
            .unwrap_or_else(|e| panic!("rejected: {e}")),
        2 => match check_pair(&input.private, &input.public, &input.lrat, &input.salt) {
            // Panicking makes execution fail, so no receipt is produced for a wrong circuit or proof.
            Ok(journal) => env::commit(&journal),
            Err(e) => panic!("rejected: {e}"),
        },
        m => panic!("unknown mode {m}"),
    }
}

#![no_main]

use risc0_zkvm::guest::env;
use sealed_common::{check_pair, Input};

risc0_zkvm::guest::entry!(main);

fn main() {
    let input: Input = env::read();
    match check_pair(&input.private, &input.public, &input.lrat, &input.salt) {
        // Panicking makes execution fail, so no receipt is produced for a wrong circuit or proof.
        Ok(journal) => env::commit(&journal),
        Err(e) => panic!("rejected: {e}"),
    }
}

use std::time::Instant;

use anyhow::{bail, Result};
use risc0_zkvm::{default_prover, ExecutorEnv};
use sealed_common::{Input, Journal, Netlist};
use sealed_methods::{SEALED_GUEST_ELF, SEALED_GUEST_ID};

fn maj3_6() -> Netlist {
    // n0=NAND(a,b) n1=NAND(b,c) n2=NAND(n0,n1) n3=NAND(a,c) n4=NAND(n2,n2) out=NAND(n4,n3)
    Netlist { n_inputs: 3, gates: vec![(0, 1), (1, 2), (3, 4), (0, 2), (5, 5), (7, 6)], output: 8 }
}

fn maj3_6_wrong() -> Netlist {
    let mut n = maj3_6();
    n.gates[5] = (7, 3); // drops the a&c term
    n
}

fn maj3_51() -> Netlist {
    let mut n = maj3_6();
    for _ in 0..45 {
        n.gates.push((0, 1)); // unused gates, output unchanged
    }
    n
}

fn maj3_51_wrong() -> Netlist {
    let mut n = maj3_51();
    n.gates[5] = (7, 3);
    n
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn run(name: &str, nl: Netlist, expect_proof: bool) -> Result<()> {
    let input = Input { netlist: nl };
    let env = ExecutorEnv::builder().write(&input)?.build()?;
    let t = Instant::now();
    let result = default_prover().prove(env, SEALED_GUEST_ELF);
    let prove_s = t.elapsed().as_secs_f64();
    match result {
        Ok(info) => {
            let receipt = info.receipt;
            let receipt_bytes = bincode::serialize(&receipt)?.len();
            let t2 = Instant::now();
            receipt.verify(SEALED_GUEST_ID)?;
            let verify_s = t2.elapsed().as_secs_f64();
            let j: Journal = receipt.journal.decode()?;
            println!(
                "RESULT {name} proof=yes expected={expect_proof} gate_count={} equivalent={} rule_hash={} prove_s={prove_s:.1} verify_s={verify_s:.3} receipt_bytes={receipt_bytes}",
                j.gate_count,
                j.equivalent,
                hex(&j.rule_hash)
            );
            if !expect_proof {
                bail!("{name}: proof produced for a wrong circuit");
            }
        }
        Err(e) => {
            println!("RESULT {name} proof=no expected={expect_proof} prove_s={prove_s:.1} error={e}");
            if expect_proof {
                bail!("{name}: no proof for a correct circuit");
            }
        }
    }
    Ok(())
}

fn main() -> Result<()> {
    if std::env::var("RISC0_DEV_MODE").map(|v| !v.is_empty()).unwrap_or(false) {
        bail!("RISC0_DEV_MODE is set; refusing to run (dev mode does not produce real proofs)");
    }
    run("maj3_6_correct", maj3_6(), true)?;
    run("maj3_6_wrong", maj3_6_wrong(), false)?;
    run("maj3_51_correct", maj3_51(), true)?;
    run("maj3_51_wrong", maj3_51_wrong(), false)?;
    println!("ALL CASES AS EXPECTED");
    Ok(())
}

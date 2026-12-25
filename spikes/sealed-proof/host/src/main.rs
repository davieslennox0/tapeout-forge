use std::process::Command;
use std::time::Instant;

use anyhow::{anyhow, bail, Result};
use risc0_zkvm::{default_prover, ExecutorEnv};
use sealed_common::miter::{stop8_miter, to_dimacs};
use sealed_common::{Input, Journal, Netlist};
use sealed_methods::{SEALED_GUEST_ELF, SEALED_GUEST_ID};

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn prove_case(name: &str, input: Input, expect_proof: bool) -> Result<()> {
    let n_gates = input.netlist.gates.len();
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
                "RESULT {name} proof=yes expected={expect_proof} n_inputs={} gate_count={} equivalent={} rule_hash={} prove_s={prove_s:.1} verify_s={verify_s:.3} receipt_bytes={receipt_bytes}",
                j.n_inputs,
                j.gate_count,
                j.equivalent,
                hex(&j.rule_hash)
            );
            if !expect_proof {
                bail!("{name}: proof produced for a wrong circuit or bad proof");
            }
        }
        Err(e) => {
            println!("RESULT {name} proof=no expected={expect_proof} gates={n_gates} prove_s={prove_s:.1} error={e}");
            if expect_proof {
                bail!("{name}: no proof for a correct circuit");
            }
        }
    }
    Ok(())
}

fn run_maj() -> Result<()> {
    use sealed_common::Netlist as N;
    let maj6 = N { n_inputs: 3, gates: vec![(0, 1), (1, 2), (3, 4), (0, 2), (5, 5), (7, 6)], output: 8 };
    let mut wrong6 = maj6.clone();
    wrong6.gates[5] = (7, 3);
    let mut maj51 = maj6.clone();
    for _ in 0..45 {
        maj51.gates.push((0, 1));
    }
    let mut wrong51 = maj51.clone();
    wrong51.gates[5] = (7, 3);
    let mk = |nl: N| Input { mode: 0, netlist: nl, lrat: Vec::new() };
    prove_case("maj3_6_correct", mk(maj6), true)?;
    prove_case("maj3_6_wrong", mk(wrong6), false)?;
    prove_case("maj3_51_correct", mk(maj51), true)?;
    prove_case("maj3_51_wrong", mk(wrong51), false)?;
    Ok(())
}

/// Runs the solver on the miter for `nl`. Returns Some(lrat text) if UNSAT, None if SAT.
fn solve(nl: &Netlist, dir: &std::path::Path, tag: &str) -> Result<Option<Vec<u8>>> {
    let cnf = stop8_miter(nl).map_err(|e| anyhow!(e))?;
    let cnf_path = dir.join(format!("{tag}.cnf"));
    let lrat_path = dir.join(format!("{tag}.lrat"));
    std::fs::write(&cnf_path, to_dimacs(&cnf))?;
    let _ = std::fs::remove_file(&lrat_path);
    let t = Instant::now();
    let st = Command::new("cadical")
        .args(["--lrat=true", "--binary=false", "-q"])
        .arg(&cnf_path)
        .arg(&lrat_path)
        .status()?;
    println!("solver {tag}: vars={} clauses={} exit={:?} time={:.2}s", cnf.nvars, cnf.clauses.len(), st.code(), t.elapsed().as_secs_f64());
    match st.code() {
        Some(20) => Ok(Some(std::fs::read(&lrat_path)?)),
        Some(10) => Ok(None),
        other => bail!("cadical failed: {other:?}"),
    }
}

fn run_stop8(netlist_path: &str) -> Result<()> {
    let nl: Netlist = serde_json::from_str(&std::fs::read_to_string(netlist_path)?)?;
    println!("netlist: inputs={} gates={} output={}", nl.n_inputs, nl.gates.len(), nl.output);
    let dir = std::env::temp_dir().join("sealed-stop8");
    std::fs::create_dir_all(&dir)?;
    let lrat = solve(&nl, &dir, "good")?.ok_or_else(|| anyhow!("solver found a counterexample for the good netlist"))?;
    println!("lrat bytes={} lines={}", lrat.len(), lrat.iter().filter(|&&b| b == b'\n').count());

    // Case 1: correct netlist, real LRAT proof.
    prove_case(
        "stop8_correct",
        Input { mode: 1, netlist: nl.clone(), lrat: lrat.clone() },
        true,
    )?;

    // Case 2: correct netlist, proof with the empty-clause lines removed.
    let tampered: Vec<u8> = String::from_utf8(lrat.clone())?
        .lines()
        .filter(|l| l.split_whitespace().nth(1) != Some("0"))
        .collect::<Vec<_>>()
        .join("\n")
        .into_bytes();
    prove_case(
        "stop8_tampered_proof",
        Input { mode: 1, netlist: nl.clone(), lrat: tampered },
        false,
    )?;

    // Case 3: one gate rewired (wrong circuit), replayed with the good proof.
    let mut wrong = nl.clone();
    let g = wrong.gates.len() - 1;
    wrong.gates[g] = (wrong.gates[g].0, wrong.gates[g].0);
    match solve(&wrong, &dir, "wrong")? {
        Some(_) => bail!("wrong netlist unexpectedly UNSAT"),
        None => println!("RESULT stop8_wrong_solver counterexample=yes proof=no (solver is SAT, no LRAT exists)"),
    }
    prove_case(
        "stop8_wrong_replayed_proof",
        Input { mode: 1, netlist: wrong, lrat: lrat.clone() },
        false,
    )?;
    Ok(())
}

fn main() -> Result<()> {
    if std::env::var("RISC0_DEV_MODE").map(|v| !v.is_empty()).unwrap_or(false) {
        bail!("RISC0_DEV_MODE is set; refusing to run (dev mode does not produce real proofs)");
    }
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("stop8") => run_stop8(args.get(2).ok_or_else(|| anyhow!("usage: stop8 <netlist.json>"))?)?,
        _ => run_maj()?,
    }
    println!("ALL CASES AS EXPECTED");
    Ok(())
}

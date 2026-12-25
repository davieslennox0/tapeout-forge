use std::io::Read;
use std::process::Command;
use std::time::Instant;

use anyhow::{anyhow, bail, Result};
use risc0_zkvm::{default_prover, ExecutorEnv, ProverOpts, Receipt};
use sealed_common::miter::{stop8_miter, to_dimacs};
use sealed_common::{circuit_commit, rule_hash, stop8_bit, Input, Journal, Netlist, STOP8_NAME};
use sealed_methods::{SEALED_GUEST_ELF, SEALED_GUEST_ID};

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Peak resident memory of this process so far (VmHWM), in MB.
fn peak_rss_mb() -> u64 {
    std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|s| {
            s.lines()
                .find(|l| l.starts_with("VmHWM:"))
                .and_then(|l| l.split_whitespace().nth(1)?.parse::<u64>().ok())
        })
        .map(|kb| kb / 1024)
        .unwrap_or(0)
}

/// Fresh 32-byte salt from the OS RNG. Never printed or uploaded.
fn new_salt() -> Result<[u8; 32]> {
    let mut s = [0u8; 32];
    std::fs::File::open("/dev/urandom")?.read_exact(&mut s)?;
    Ok(s)
}

fn kind_of(r: &Receipt) -> String {
    format!("{:?}", r.inner).split('(').next().unwrap_or("?").to_string()
}

/// Proves one case. Returns the receipt when a proof was produced.
fn prove_case(name: &str, input: Input, expect_proof: bool, opts: &ProverOpts) -> Result<Option<Receipt>> {
    let n_gates = input.netlist.gates.len();
    let env = ExecutorEnv::builder().write(&input)?.build()?;
    let t = Instant::now();
    let result = default_prover().prove_with_opts(env, SEALED_GUEST_ELF, opts);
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
                "RESULT {name} proof=yes kind={} expected={expect_proof} n_inputs={} gate_count={} equivalent={} rule_hash={} circuit_commit={} prove_s={prove_s:.1} verify_s={verify_s:.3} receipt_bytes={receipt_bytes} peak_rss_mb={}",
                kind_of(&receipt),
                j.n_inputs,
                j.gate_count,
                j.equivalent,
                hex(&j.rule_hash),
                hex(&j.circuit_commit),
                peak_rss_mb()
            );
            if !expect_proof {
                bail!("{name}: proof produced for a wrong circuit or bad proof");
            }
            Ok(Some(receipt))
        }
        Err(e) => {
            println!("RESULT {name} proof=no expected={expect_proof} gates={n_gates} prove_s={prove_s:.1} error={e}");
            if expect_proof {
                bail!("{name}: no proof for a correct circuit");
            }
            Ok(None)
        }
    }
}

fn run_maj() -> Result<()> {
    let maj6 = Netlist { n_inputs: 3, gates: vec![(0, 1), (1, 2), (3, 4), (0, 2), (5, 5), (7, 6)], output: 8 };
    let mut wrong6 = maj6.clone();
    wrong6.gates[5] = (7, 3);
    let mut maj51 = maj6.clone();
    for _ in 0..45 {
        maj51.gates.push((0, 1));
    }
    let mut wrong51 = maj51.clone();
    wrong51.gates[5] = (7, 3);
    let salt = new_salt()?;
    let mk = |nl: Netlist| Input { mode: 0, netlist: nl, lrat: Vec::new(), salt };
    let opts = ProverOpts::default();
    prove_case("maj3_6_correct", mk(maj6), true, &opts)?;
    prove_case("maj3_6_wrong", mk(wrong6), false, &opts)?;
    prove_case("maj3_51_correct", mk(maj51), true, &opts)?;
    prove_case("maj3_51_wrong", mk(wrong51), false, &opts)?;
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
    // Salt is written next to the netlist for the recompute step; it is never printed.
    let salt = new_salt()?;
    let salt_path = std::path::Path::new(netlist_path).with_file_name("salt.hex");
    std::fs::write(&salt_path, hex(&salt))?;

    let lrat = solve(&nl, &dir, "good")?.ok_or_else(|| anyhow!("solver found a counterexample for the good netlist"))?;
    println!("lrat bytes={} lines={}", lrat.len(), lrat.iter().filter(|&&b| b == b'\n').count());
    let want_rule = rule_hash(STOP8_NAME, 18, stop8_bit);
    let want_commit = circuit_commit(&nl, &salt);
    println!("host expects rule_hash={} circuit_commit={}", hex(&want_rule), hex(&want_commit));

    // Case 1: correct netlist, real LRAT, succinct receipt.
    let succinct = ProverOpts::succinct();
    let receipt = prove_case(
        "stop8_correct",
        Input { mode: 1, netlist: nl.clone(), lrat: lrat.clone(), salt },
        true,
        &succinct,
    )?
    .ok_or_else(|| anyhow!("no receipt for correct case"))?;
    let j: Journal = receipt.journal.decode()?;
    if j.rule_hash != want_rule || j.circuit_commit != want_commit {
        bail!("journal commitments differ from host recomputation");
    }
    println!("COMMIT check: journal matches host recomputation");

    // Commitment hiding/binding checks (no proof; pure hash comparisons).
    let mut other_salt = salt;
    other_salt[0] ^= 1;
    let mut other_nl = nl.clone();
    let g = other_nl.gates.len() - 1;
    other_nl.gates[g] = (other_nl.gates[g].0, other_nl.gates[g].0);
    println!(
        "COMMIT other_salt_differs={} other_netlist_differs={}",
        circuit_commit(&nl, &other_salt) != j.circuit_commit,
        circuit_commit(&other_nl, &salt) != j.circuit_commit
    );

    // Case 2: correct netlist, proof with the empty-clause lines removed.
    let tampered: Vec<u8> = String::from_utf8(lrat.clone())?
        .lines()
        .filter(|l| l.split_whitespace().nth(1) != Some("0"))
        .collect::<Vec<_>>()
        .join("\n")
        .into_bytes();
    prove_case("stop8_tampered_proof", Input { mode: 1, netlist: nl.clone(), lrat: tampered, salt }, false, &succinct)?;

    // Case 3: wrong netlist. Solver is SAT, so no LRAT exists; replay the good proof.
    match solve(&other_nl, &dir, "wrong")? {
        Some(_) => bail!("wrong netlist unexpectedly UNSAT"),
        None => println!("RESULT stop8_wrong_solver counterexample=yes proof=no"),
    }
    prove_case(
        "stop8_wrong_replayed_proof",
        Input { mode: 1, netlist: other_nl, lrat: lrat.clone(), salt },
        false,
        &succinct,
    )?;

    // Groth16 wrap of the succinct receipt (needs Docker on x86). Failure is recorded, not fatal.
    let t = Instant::now();
    match default_prover().compress(&ProverOpts::groth16(), &receipt) {
        Ok(g16) => {
            let secs = t.elapsed().as_secs_f64();
            let bytes = bincode::serialize(&g16)?.len();
            let t2 = Instant::now();
            match g16.verify(SEALED_GUEST_ID) {
                Ok(()) => {
                    let vs = t2.elapsed().as_secs_f64();
                    println!("RESULT stop8_groth16 kind={} compress_s={secs:.1} verify_s={vs:.3} receipt_bytes={bytes} peak_rss_mb={} verified=true", kind_of(&g16), peak_rss_mb());
                }
                Err(e) => println!("RESULT stop8_groth16 verify_failed={e}"),
            }
        }
        Err(e) => println!("RESULT stop8_groth16 failed_after_s={:.1} peak_rss_mb={} error={e}", t.elapsed().as_secs_f64(), peak_rss_mb()),
    }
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

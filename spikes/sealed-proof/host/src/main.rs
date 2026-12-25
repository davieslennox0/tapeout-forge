use std::io::Read;
use std::process::Command;
use std::time::Instant;

use anyhow::{anyhow, bail, Result};
use risc0_zkvm::{default_executor, default_prover, ExecutorEnv, ProverOpts, Receipt};
use sealed_common::lrat;
use sealed_common::miter::{pair_miter, to_dimacs};
use sealed_common::{circuit_commit, public_hash, Input, Journal, Netlist};
use sealed_methods::{SEALED_GUEST_ELF, SEALED_GUEST_ID};

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn new_salt() -> Result<[u8; 32]> {
    let mut s = [0u8; 32];
    std::fs::File::open("/dev/urandom")?.read_exact(&mut s)?;
    Ok(s)
}

/// Public reference: the private netlist with `k` dead gates NAND(2,3) inserted before the
/// real gates. Signals >= 2+n are shifted by k, so the function is unchanged.
fn pad_public(nl: &Netlist, k: usize) -> Netlist {
    let n = nl.n_inputs as usize;
    let shift = |s: u16| -> u16 { if (s as usize) >= 2 + n { s + k as u16 } else { s } };
    let mut gates = vec![(2u16, 3u16); k];
    gates.extend(nl.gates.iter().map(|&(a, b)| (shift(a), shift(b))));
    Netlist { n_inputs: nl.n_inputs, gates, output: shift(nl.output) }
}

fn peak_rss_mb() -> u64 {
    std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|s| s.lines().find(|l| l.starts_with("VmHWM:")).and_then(|l| l.split_whitespace().nth(1)?.parse::<u64>().ok()))
        .map(|kb| kb / 1024)
        .unwrap_or(0)
}

/// Solves the pair miter with CaDiCaL and returns the text LRAT proof (UNSAT required).
fn solve_pair(pair: &sealed_common::miter::Cnf, dir: &std::path::Path) -> Result<String> {
    let cnf_path = dir.join("pair.cnf");
    let lrat_path = dir.join("pair.lrat");
    std::fs::write(&cnf_path, to_dimacs(pair))?;
    let _ = std::fs::remove_file(&lrat_path);
    let t = Instant::now();
    let st = Command::new("cadical")
        .args(["--lrat=true", "--binary=false", "-q"])
        .arg(&cnf_path)
        .arg(&lrat_path)
        .status()?;
    println!("solver pair: vars={} clauses={} exit={:?} time={:.2}s", pair.nvars, pair.clauses.len(), st.code(), t.elapsed().as_secs_f64());
    match st.code() {
        Some(20) => Ok(std::fs::read_to_string(&lrat_path)?),
        other => bail!("expected UNSAT from the solver, got {other:?}"),
    }
}

/// Executor only (no proof): cycles and the journal if the guest accepted.
fn exec(input: Input) -> Result<(u64, Option<Journal>)> {
    let env = ExecutorEnv::builder().write(&input)?.build()?;
    let session = default_executor().execute(env, SEALED_GUEST_ELF)?;
    let cycles = session.cycles();
    let journal = session.journal.decode::<Journal>().ok();
    Ok((cycles, journal))
}

fn expect_reject(name: &str, input: Input) -> Result<()> {
    match exec(input) {
        Ok((cycles, _)) => {
            println!("REJECT {name} accepted=true cycles={cycles}");
            bail!("{name}: guest accepted a case it must reject");
        }
        Err(e) => {
            println!("REJECT {name} accepted=false error={e}");
            Ok(())
        }
    }
}

fn run(netlist_path: &str, do_prove: bool) -> Result<()> {
    let nl: Netlist = serde_json::from_str(&std::fs::read_to_string(netlist_path)?)?;
    let pubn = pad_public(&nl, 45);
    println!("private: inputs={} gates={}  public (padded with 45 dead gates): inputs={} gates={}", nl.n_inputs, nl.gates.len(), pubn.n_inputs, pubn.gates.len());
    let dir = std::env::temp_dir().join("sealed-prove");
    std::fs::create_dir_all(&dir)?;
    let salt = new_salt()?; // never printed or uploaded
    let base = std::path::Path::new(netlist_path);
    std::fs::write(base.with_file_name("salt.hex"), hex(&salt))?;
    std::fs::write(base.with_file_name("public.json"), serde_json::to_string(&pubn)?)?;

    let pair = pair_miter(&nl, &pubn).map_err(|e| anyhow!(e))?;
    let text = solve_pair(&pair, &dir)?;
    let lrat_bin = lrat::encode_text(&text).map_err(|e| anyhow!(e))?;
    println!("lrat text_bytes={} binary_bytes={}", text.len(), lrat_bin.len());
    let want_hash = public_hash(&pubn).map_err(|e| anyhow!(e))?;
    let want_commit = circuit_commit(&nl, &salt).map_err(|e| anyhow!(e))?;
    println!("host expects public_hash={} circuit_commit={}", hex(&want_hash), hex(&want_commit));

    // Cycle count for the real check (executor only).
    let good = Input { private: nl.clone(), public: pubn.clone(), lrat: lrat_bin.clone(), salt };
    let t = Instant::now();
    let (cycles, journal) = exec(good.clone())?;
    let j = journal.ok_or_else(|| anyhow!("no journal from executor"))?;
    println!("CYCLES new_pair_check cycles={cycles} exec_s={:.1}", t.elapsed().as_secs_f64());
    let matches = j.public_hash == want_hash && j.circuit_commit == want_commit && j.equivalent;
    println!("JOURNAL new_pair_check public_gates={} circuit_gates={} n_inputs={} equivalent={} public_hash={} circuit_commit={} matches_host={matches}", j.public_gates, j.circuit_gates, j.n_inputs, j.equivalent, hex(&j.public_hash), hex(&j.circuit_commit));
    if !matches {
        bail!("journal does not match host recomputation");
    }

    // Rejection tests (executor only).
    let mut wrong = nl.clone();
    let g = wrong.gates.len() - 1;
    wrong.gates[g] = (wrong.gates[g].0, wrong.gates[g].0);
    expect_reject("wrong_private_circuit", Input { private: wrong, ..good.clone() })?;

    let mut swapped = pubn.clone();
    let sg = swapped.gates.len() - 1;
    swapped.gates[sg] = (swapped.gates[sg].0, swapped.gates[sg].0);
    expect_reject("swapped_public_circuit", Input { public: swapped, ..good.clone() })?;

    let tampered_text: String = text.lines().filter(|l| l.split_whitespace().nth(1) != Some("0")).collect::<Vec<_>>().join("\n");
    let tampered = lrat::encode_text(&tampered_text).map_err(|e| anyhow!(e))?;
    expect_reject("tampered_proof", Input { lrat: tampered, ..good.clone() })?;

    let mut short_public = pubn.clone();
    short_public.n_inputs = 17;
    expect_reject("mismatched_input_counts", Input { public: short_public, ..good.clone() })?;

    if do_prove {
        let t = Instant::now();
        let env = ExecutorEnv::builder().write(&good)?.build()?;
        let info = default_prover().prove_with_opts(env, SEALED_GUEST_ELF, &ProverOpts::succinct())?;
        let prove_s = t.elapsed().as_secs_f64();
        let receipt: Receipt = info.receipt;
        let receipt_bytes = bincode::serialize(&receipt)?.len();
        let t2 = Instant::now();
        receipt.verify(SEALED_GUEST_ID)?;
        let verify_s = t2.elapsed().as_secs_f64();
        let jr: Journal = receipt.journal.decode()?;
        println!("RESULT succinct proof=yes prove_s={prove_s:.1} verify_s={verify_s:.3} receipt_bytes={receipt_bytes} journal_matches={} peak_rss_mb_host={}", jr.public_hash == want_hash && jr.circuit_commit == want_commit, peak_rss_mb());

        let t3 = Instant::now();
        match default_prover().compress(&ProverOpts::groth16(), &receipt) {
            Ok(g16) => {
                let secs = t3.elapsed().as_secs_f64();
                let bytes = bincode::serialize(&g16)?.len();
                match g16.verify(SEALED_GUEST_ID) {
                    Ok(()) => println!("RESULT groth16 proof=yes compress_s={secs:.1} receipt_bytes={bytes} verified=true journal_matches={}", g16.journal.decode::<Journal>().map(|x| x.public_hash == want_hash && x.circuit_commit == want_commit).unwrap_or(false)),
                    Err(e) => println!("RESULT groth16 verify_failed={e}"),
                }
            }
            Err(e) => println!("RESULT groth16 proof=no compress_failed_after_s={:.1} error={e}", t3.elapsed().as_secs_f64()),
        }
    }

    let id: Vec<String> = SEALED_GUEST_ID.iter().map(|w| format!("{w:08x}")).collect();
    println!("IMAGE_ID {}", id.join(""));
    Ok(())
}

fn main() -> Result<()> {
    if std::env::var("RISC0_DEV_MODE").map(|v| !v.is_empty()).unwrap_or(false) {
        bail!("RISC0_DEV_MODE is set; refusing to run (dev mode does not produce real proofs)");
    }
    let args: Vec<String> = std::env::args().collect();
    let path = args.get(2).ok_or_else(|| anyhow!("usage: <cycles|prove> <netlist.json>"))?;
    match args.get(1).map(String::as_str) {
        Some("cycles") => run(path, false)?,
        Some("prove") => run(path, true)?,
        _ => bail!("usage: <cycles|prove> <netlist.json>"),
    }
    println!("ALL CASES AS EXPECTED");
    Ok(())
}

use std::io::Read;
use std::process::Command;
use std::time::Instant;

use anyhow::{anyhow, bail, Result};
use risc0_zkvm::{default_executor, ExecutorEnv};
use sealed_common::legacy_miter;
use sealed_common::miter::{pair_miter, to_dimacs, Cnf};
use sealed_common::{check_pair, circuit_commit, public_hash, Input, Journal, Netlist};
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

fn solve(cnf: &Cnf, dir: &std::path::Path, tag: &str) -> Result<Option<Vec<u8>>> {
    let cnf_path = dir.join(format!("{tag}.cnf"));
    let lrat_path = dir.join(format!("{tag}.lrat"));
    std::fs::write(&cnf_path, to_dimacs(cnf))?;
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

/// Runs the guest in the executor only (no proof). Returns cycles and the journal if it ran.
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

fn run_cycles(netlist_path: &str) -> Result<()> {
    let nl: Netlist = serde_json::from_str(&std::fs::read_to_string(netlist_path)?)?;
    let pubn = pad_public(&nl, 45);
    println!("private: inputs={} gates={}  public (padded): inputs={} gates={}", nl.n_inputs, nl.gates.len(), pubn.n_inputs, pubn.gates.len());
    let dir = std::env::temp_dir().join("sealed-cycles");
    std::fs::create_dir_all(&dir)?;
    let salt = new_salt()?; // never printed or uploaded
    std::fs::write(std::path::Path::new(netlist_path).with_file_name("salt.hex"), hex(&salt))?;
    std::fs::write(std::path::Path::new(netlist_path).with_file_name("public.json"), serde_json::to_string(&pubn)?)?;

    // Proofs: legacy miter (current guest) and pair miter (new guest).
    let legacy_cnf = {
        let c = legacy_miter::stop8_miter(&nl).map_err(|e| anyhow!(e))?;
        Cnf { nvars: c.nvars, clauses: c.clauses }
    };
    let lrat_legacy = solve(&legacy_cnf, &dir, "legacy")?.ok_or_else(|| anyhow!("legacy: solver SAT"))?;
    let pair = pair_miter(&nl, &pubn).map_err(|e| anyhow!(e))?;
    let lrat_pair = solve(&pair, &dir, "pair")?.ok_or_else(|| anyhow!("pair: solver SAT"))?;
    println!("lrat legacy bytes={} pair bytes={}", lrat_legacy.len(), lrat_pair.len());
    println!("host expects public_hash={} circuit_commit={}", hex(&public_hash(&pubn).map_err(|e| anyhow!(e))?), hex(&circuit_commit(&nl, &salt).map_err(|e| anyhow!(e))?));

    // Cycle counts (executor only).
    for (mode, name, lrat) in [(0u8, "current_with_table_hash", &lrat_legacy), (1u8, "current_without_table_hash", &lrat_legacy), (2u8, "new_pair_check", &lrat_pair)] {
        let input = Input { mode, private: nl.clone(), public: pubn.clone(), lrat: lrat.clone(), salt };
        let t = Instant::now();
        let (cycles, journal) = exec(input)?;
        println!("CYCLES {name} mode={mode} cycles={cycles} exec_s={:.1}", t.elapsed().as_secs_f64());
        if let Some(j) = journal {
            let ok = j.public_hash == public_hash(&pubn).map_err(|e| anyhow!(e))? && j.equivalent;
            println!("JOURNAL {name} public_gates={} circuit_gates={} n_inputs={} equivalent={} public_hash={} circuit_commit={} matches_host={ok}", j.public_gates, j.circuit_gates, j.n_inputs, j.equivalent, hex(&j.public_hash), hex(&j.circuit_commit));
        }
    }

    // Rejection tests (executor only).
    let mut wrong = nl.clone();
    let g = wrong.gates.len() - 1;
    wrong.gates[g] = (wrong.gates[g].0, wrong.gates[g].0);
    expect_reject("wrong_private_circuit", Input { mode: 2, private: wrong, public: pubn.clone(), lrat: lrat_pair.clone(), salt })?;

    let mut swapped = pubn.clone();
    let sg = swapped.gates.len() - 1;
    swapped.gates[sg] = (swapped.gates[sg].0, swapped.gates[sg].0);
    expect_reject("swapped_public_circuit", Input { mode: 2, private: nl.clone(), public: swapped, lrat: lrat_pair.clone(), salt })?;

    let tampered: Vec<u8> = String::from_utf8(lrat_pair.clone())?
        .lines()
        .filter(|l| l.split_whitespace().nth(1) != Some("0"))
        .collect::<Vec<_>>()
        .join("\n")
        .into_bytes();
    expect_reject("tampered_proof", Input { mode: 2, private: nl.clone(), public: pubn.clone(), lrat: tampered, salt })?;

    let mut short_public = pubn.clone();
    short_public.n_inputs = 17;
    expect_reject("mismatched_input_counts", Input { mode: 2, private: nl.clone(), public: short_public, lrat: lrat_pair.clone(), salt })?;

    // Image ID (words, little-endian hex), for reproduction.
    let id: Vec<String> = SEALED_GUEST_ID.iter().map(|w| format!("{w:08x}")).collect();
    println!("IMAGE_ID {}", id.join(""));
    Ok(())
}

fn main() -> Result<()> {
    if std::env::var("RISC0_DEV_MODE").map(|v| !v.is_empty()).unwrap_or(false) {
        bail!("RISC0_DEV_MODE is set; refusing to run (dev mode does not produce real proofs)");
    }
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("cycles") => run_cycles(args.get(2).ok_or_else(|| anyhow!("usage: cycles <netlist.json>"))?)?,
        _ => bail!("usage: cycles <netlist.json>"),
    }
    println!("ALL CASES AS EXPECTED");
    Ok(())
}

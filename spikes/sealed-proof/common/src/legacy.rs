//! MEASUREMENT ONLY. Reproduces the work of the previous guest (hardcoded stop8 miter, and
//! optionally the 2^18-row truth-table hash), so cycle counts can be compared. Not a design.
use sha2::{Digest, Sha256};

use crate::{legacy_miter, lrat, miter, Netlist};

pub fn stop8_bit(r: u32) -> bool {
    let a = r & 0xff;
    let b = (r >> 8) & 0xff;
    a < b || (r >> 16) & 1 == 1 || (r >> 17) & 1 == 1
}

fn table_bytes(n: u8, f: fn(u32) -> bool) -> Vec<u8> {
    let rows = 1usize << n;
    let mut out = vec![0u8; (rows + 7) / 8];
    for r in 0..rows {
        if f(r as u32) {
            out[r / 8] |= 1 << (r % 8);
        }
    }
    out
}

/// The old per-run work: rule hash over the full truth table (only when `with_table`), the old
/// miter against the hardcoded stop8 rule, the LRAT check, and the old commitment.
pub fn legacy_cost(nl: &Netlist, lrat_bytes: &[u8], salt: &[u8; 32], with_table: bool) -> Result<(), String> {
    if with_table {
        let mut h = Sha256::new();
        h.update(b"sealed-rule/v1");
        h.update(b"stop8");
        h.update([18u8]);
        h.update(table_bytes(18, stop8_bit));
        let _rule: [u8; 32] = h.finalize().into();
    }
    let old = legacy_miter::stop8_miter(nl)?;
    let cnf = miter::Cnf { nvars: old.nvars, clauses: old.clauses };
    let proof = std::str::from_utf8(lrat_bytes).map_err(|_| "proof is not UTF-8".to_string())?;
    lrat::check(&cnf, proof)?;
    let mut h = Sha256::new();
    h.update(b"sealed-circuit/v1");
    h.update([nl.n_inputs]);
    h.update(nl.output.to_be_bytes());
    h.update((nl.gates.len() as u32).to_be_bytes());
    for &(a, b) in &nl.gates {
        h.update(a.to_be_bytes());
        h.update(b.to_be_bytes());
    }
    h.update(salt);
    let _c: [u8; 32] = h.finalize().into();
    Ok(())
}

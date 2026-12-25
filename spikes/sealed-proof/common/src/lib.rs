use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub mod lrat;
pub mod miter;

pub const MAJ3_NAME: &str = "maj3";
pub const STOP8_NAME: &str = "stop8";

/// Canonical byte form of a netlist: n_inputs (1 B) || output (u16 BE) || gate count (u32 BE)
/// || for each gate: a (u16 BE) || b (u16 BE).
pub fn netlist_bytes(nl: &Netlist) -> Vec<u8> {
    let mut v = vec![nl.n_inputs];
    v.extend_from_slice(&nl.output.to_be_bytes());
    v.extend_from_slice(&(nl.gates.len() as u32).to_be_bytes());
    for &(a, b) in &nl.gates {
        v.extend_from_slice(&a.to_be_bytes());
        v.extend_from_slice(&b.to_be_bytes());
    }
    v
}

/// circuit_commit = SHA-256("sealed-circuit/v1" || netlist_bytes || salt).
pub fn circuit_commit(nl: &Netlist, salt: &[u8; 32]) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(b"sealed-circuit/v1");
    h.update(netlist_bytes(nl));
    h.update(salt);
    h.finalize().into()
}

/// Packed truth table: row r is bit (r % 8) of byte (r / 8), LSB first. Row r sets input i
/// to bit i of r, so input order is the order of the signals 2, 3, ... in the netlist.
pub fn table_bytes(n: u8, f: fn(u32) -> bool) -> Vec<u8> {
    let rows = 1usize << n;
    let mut out = vec![0u8; (rows + 7) / 8];
    for r in 0..rows {
        if f(r as u32) {
            out[r / 8] |= 1 << (r % 8);
        }
    }
    out
}

/// rule_hash = SHA-256("sealed-rule/v1" || name || n_inputs (1 B) || packed truth table).
pub fn rule_hash(name: &str, n: u8, f: fn(u32) -> bool) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(b"sealed-rule/v1");
    h.update(name.as_bytes());
    h.update([n]);
    h.update(table_bytes(n, f));
    h.finalize().into()
}

/// stop8 rule: stop if a < b (8-bit each, inputs 0..8 and 8..16), or flag bit 16, or flag bit 17.
pub fn stop8_bit(r: u32) -> bool {
    let a = r & 0xff;
    let b = (r >> 8) & 0xff;
    a < b || (r >> 16) & 1 == 1 || (r >> 17) & 1 == 1
}

/// maj3 rule: majority of inputs 0, 1, 2.
pub fn maj3_bit(r: u32) -> bool {
    (r & 1) + ((r >> 1) & 1) + ((r >> 2) & 1) >= 2
}

/// Private: NAND netlist. Signals 0 and 1 are constants, 2..2+n_inputs are inputs,
/// then one signal per gate in order. Each gate is NAND(a, b) over earlier signals.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Netlist {
    pub n_inputs: u8,
    pub gates: Vec<(u16, u16)>,
    pub output: u16,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Input {
    /// 0 = exhaustive check of the maj3 rule; 1 = stop8 rule checked with an LRAT proof.
    pub mode: u8,
    pub netlist: Netlist,
    /// LRAT proof text for mode 1 (empty for mode 0).
    pub lrat: Vec<u8>,
    /// Private random salt for the circuit commitment.
    pub salt: [u8; 32],
}

/// Public journal committed by the guest.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Journal {
    pub rule_hash: [u8; 32],
    pub circuit_commit: [u8; 32],
    pub n_inputs: u8,
    pub gate_count: u32,
    pub equivalent: bool,
}

pub fn rule(x: &[bool]) -> bool {
    (x[0] & x[1]) | (x[1] & x[2]) | (x[0] & x[2])
}

pub fn eval(nl: &Netlist, inputs: &[bool]) -> Result<bool, &'static str> {
    if inputs.len() != nl.n_inputs as usize {
        return Err("input count");
    }
    let mut sig: Vec<bool> = inputs.to_vec();
    for &(a, b) in &nl.gates {
        let (a, b) = (a as usize, b as usize);
        if a >= sig.len() || b >= sig.len() {
            return Err("gate references a later signal");
        }
        let v = !(sig[a] && sig[b]);
        sig.push(v);
    }
    sig.get(nl.output as usize).copied().ok_or("output out of range")
}

/// Mode 0: exhaustive check of the maj3 rule.
pub fn check_maj3(nl: &Netlist, salt: &[u8; 32]) -> Result<Journal, String> {
    if nl.n_inputs != 3 {
        return Err("maj3 rule has 3 inputs".into());
    }
    for x in 0u8..8 {
        let bits = [x & 1 == 1, (x >> 1) & 1 == 1, (x >> 2) & 1 == 1];
        let got = eval(nl, &bits).map_err(|e| e.to_string())?;
        if got != rule(&bits) {
            return Err(format!("mismatch at input {x:03b}"));
        }
    }
    Ok(Journal {
        rule_hash: rule_hash(MAJ3_NAME, 3, maj3_bit),
        circuit_commit: circuit_commit(nl, salt),
        n_inputs: 3,
        gate_count: nl.gates.len() as u32,
        equivalent: true,
    })
}

/// Mode 1: rebuild the miter CNF from the netlist and check the LRAT proof against it.
pub fn check_stop8(nl: &Netlist, lrat: &[u8], salt: &[u8; 32]) -> Result<Journal, String> {
    let cnf = miter::stop8_miter(nl)?;
    let proof = std::str::from_utf8(lrat).map_err(|_| "proof is not UTF-8".to_string())?;
    lrat::check(&cnf, proof)?;
    Ok(Journal {
        rule_hash: rule_hash(STOP8_NAME, 18, stop8_bit),
        circuit_commit: circuit_commit(nl, salt),
        n_inputs: nl.n_inputs,
        gate_count: nl.gates.len() as u32,
        equivalent: true,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn maj6() -> Netlist {
        Netlist { n_inputs: 3, gates: vec![(0, 1), (1, 2), (3, 4), (0, 2), (5, 5), (7, 6)], output: 8 }
    }

    #[test]
    fn maj3_check_passes_for_correct_netlist() {
        let j = check_maj3(&maj6(), &[7u8; 32]).unwrap();
        assert_eq!(j.gate_count, 6);
        assert_eq!(j.rule_hash, rule_hash(MAJ3_NAME, 3, maj3_bit));
    }

    #[test]
    fn maj3_check_fails_for_wrong_netlist() {
        let mut wrong = maj6();
        wrong.gates[5] = (7, 3);
        assert!(check_maj3(&wrong, &[7u8; 32]).is_err());
    }

    #[test]
    fn commit_changes_with_salt_and_netlist() {
        let s1 = [1u8; 32];
        let mut s2 = s1;
        s2[31] ^= 1;
        let base = circuit_commit(&maj6(), &s1);
        assert_ne!(base, circuit_commit(&maj6(), &s2));
        let mut other = maj6();
        other.gates[5] = (7, 3);
        assert_ne!(base, circuit_commit(&other, &s1));
        assert_eq!(base, circuit_commit(&maj6(), &s1));
    }

    #[test]
    fn stop8_table_is_32768_bytes() {
        assert_eq!(table_bytes(18, stop8_bit).len(), 32768);
    }
}

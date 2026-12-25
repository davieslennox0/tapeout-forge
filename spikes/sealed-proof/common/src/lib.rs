use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub mod legacy;
pub mod legacy_miter;
pub mod lrat;
pub mod miter;

/// NAND netlist. Signals 0 and 1 are constants, 2..2+n_inputs are inputs, then one signal
/// per gate in order. Each gate is NAND(a, b) over earlier signals. `output` is the last signal.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Netlist {
    pub n_inputs: u8,
    pub gates: Vec<(u16, u16)>,
    pub output: u16,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Input {
    /// 0, 1: legacy measurement paths (see legacy.rs). 2: pair check (the real design).
    pub mode: u8,
    /// Private netlist (the one being proved).
    pub private: Netlist,
    /// Public reference netlist.
    pub public: Netlist,
    /// LRAT proof for the pair miter (mode 2) or legacy miter (modes 0, 1).
    pub lrat: Vec<u8>,
    /// Private random salt for the circuit commitment.
    pub salt: [u8; 32],
}

/// Public journal committed by the guest.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Journal {
    /// SHA-256 of the public netlist's TAP-02 gate bytes.
    pub public_hash: [u8; 32],
    pub public_gates: u32,
    /// SHA-256("sealed-circuit/v1" || n_inputs || private TAP-02 bytes || salt).
    pub circuit_commit: [u8; 32],
    pub circuit_gates: u32,
    pub n_inputs: u8,
    pub equivalent: bool,
}

/// Shape rules shared by miter encoding and hashing (TAP-02 subset: NAND only, no constants,
/// output is the last signal, references point backwards).
pub fn check_shape(nl: &Netlist) -> Result<(), String> {
    let n = nl.n_inputs as usize;
    if n == 0 || n > 20 {
        return Err("input count must be 1..=20".into());
    }
    if nl.gates.is_empty() {
        return Err("no gates".into());
    }
    let last = 2 + n + nl.gates.len() - 1;
    if nl.output as usize != last {
        return Err("output must be the last signal (TAP-02)".into());
    }
    for (i, &(a, b)) in nl.gates.iter().enumerate() {
        let own = 2 + n + i;
        for s in [a as usize, b as usize] {
            if s < 2 || s >= own {
                return Err(format!("gate {i} input {s} out of range"));
            }
        }
    }
    Ok(())
}

/// TAP-02 gate bytes: each NAND is 0x00 | a (u24 BE) | b (u24 BE), 7 bytes.
pub fn tap02_bytes(nl: &Netlist) -> Result<Vec<u8>, String> {
    check_shape(nl)?;
    let mut v = Vec::with_capacity(nl.gates.len() * 7);
    for &(a, b) in &nl.gates {
        v.push(0u8);
        v.extend_from_slice(&(a as u32).to_be_bytes()[1..]);
        v.extend_from_slice(&(b as u32).to_be_bytes()[1..]);
    }
    Ok(v)
}

pub fn public_hash(nl: &Netlist) -> Result<[u8; 32], String> {
    Ok(Sha256::digest(tap02_bytes(nl)?).into())
}

/// circuit_commit = SHA-256("sealed-circuit/v1" || n_inputs (1 B) || TAP-02 bytes || salt).
pub fn circuit_commit(nl: &Netlist, salt: &[u8; 32]) -> Result<[u8; 32], String> {
    let mut h = Sha256::new();
    h.update(b"sealed-circuit/v1");
    h.update([nl.n_inputs]);
    h.update(tap02_bytes(nl)?);
    h.update(salt);
    Ok(h.finalize().into())
}

/// Mode 2: check that the private netlist equals the public netlist on all inputs, using the
/// LRAT proof for the pair miter. The guest rebuilds the miter itself.
pub fn check_pair(private: &Netlist, public: &Netlist, lrat_bytes: &[u8], salt: &[u8; 32]) -> Result<Journal, String> {
    if private.n_inputs != public.n_inputs {
        return Err(format!("input count mismatch: private {} vs public {}", private.n_inputs, public.n_inputs));
    }
    let cnf = miter::pair_miter(private, public)?;
    let proof = std::str::from_utf8(lrat_bytes).map_err(|_| "proof is not UTF-8".to_string())?;
    lrat::check(&cnf, proof)?;
    Ok(Journal {
        public_hash: public_hash(public)?,
        public_gates: public.gates.len() as u32,
        circuit_commit: circuit_commit(private, salt)?,
        circuit_gates: private.gates.len() as u32,
        n_inputs: private.n_inputs,
        equivalent: true,
    })
}

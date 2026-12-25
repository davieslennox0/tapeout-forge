use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub mod lrat;
pub mod miter;

pub const RULE_NAME: &str = "maj3-v1";
pub const STOP8_RULE_NAME: &str = "stop8-v1";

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
}

/// Public journal committed by the guest.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Journal {
    pub rule_hash: [u8; 32],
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
pub fn check_maj3(nl: &Netlist) -> Result<Journal, String> {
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
        rule_hash: Sha256::digest(RULE_NAME.as_bytes()).into(),
        n_inputs: 3,
        gate_count: nl.gates.len() as u32,
        equivalent: true,
    })
}

/// Mode 1: rebuild the miter CNF from the netlist and check the LRAT proof against it.
pub fn check_stop8(nl: &Netlist, lrat: &[u8]) -> Result<Journal, String> {
    let cnf = miter::stop8_miter(nl)?;
    let proof = std::str::from_utf8(lrat).map_err(|_| "proof is not UTF-8".to_string())?;
    lrat::check(&cnf, proof)?;
    Ok(Journal {
        rule_hash: Sha256::digest(STOP8_RULE_NAME.as_bytes()).into(),
        n_inputs: nl.n_inputs,
        gate_count: nl.gates.len() as u32,
        equivalent: true,
    })
}

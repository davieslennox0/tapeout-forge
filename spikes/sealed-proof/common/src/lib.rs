use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub const RULE_NAME: &str = "maj3-v1";

/// Private: NAND netlist. Signals 0..n_inputs are inputs, then one signal per gate
/// in order. Each gate is NAND(a, b) over earlier signals. `output` is a signal index.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Netlist {
    pub n_inputs: u8,
    pub gates: Vec<(u16, u16)>,
    pub output: u16,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Input {
    pub netlist: Netlist,
}

/// Public journal committed by the guest.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Journal {
    pub rule_hash: [u8; 32],
    pub gate_count: u32,
    pub equivalent: bool,
}

/// The public rule: majority of three.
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

/// Exhaustive equivalence check against the public rule. Returns the journal on success.
pub fn check(nl: &Netlist) -> Result<Journal, String> {
    if nl.n_inputs != 3 {
        return Err("rule is defined for 3 inputs".into());
    }
    for x in 0u8..8 {
        let bits = [x & 1 == 1, (x >> 1) & 1 == 1, (x >> 2) & 1 == 1];
        let got = eval(nl, &bits).map_err(|e| e.to_string())?;
        let want = rule(&bits);
        if got != want {
            return Err(format!("mismatch at input {x:03b}: got {got}, want {want}"));
        }
    }
    Ok(Journal {
        rule_hash: Sha256::digest(RULE_NAME.as_bytes()).into(),
        gate_count: nl.gates.len() as u32,
        equivalent: true,
    })
}

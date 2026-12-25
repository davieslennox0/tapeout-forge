//! Miter CNF for private netlist vs public netlist. Shared by host and guest, so the guest
//! rebuilds the CNF from its own inputs and never trusts a host-supplied CNF.
use crate::{check_shape, Netlist};

pub struct Cnf {
    pub nvars: usize,
    pub clauses: Vec<Vec<i32>>,
}

struct Enc {
    nv: usize,
    cl: Vec<Vec<i32>>,
}

/// Variable layout: inputs are vars 1..=n (shared by both netlists); the private gates come
/// next, then the public gates. Signal s >= 2+n in a netlist with gate offset `off` is var
/// (s - 1) + off.
fn encode(e: &mut Enc, nl: &Netlist, off: usize) -> Result<i32, String> {
    check_shape(nl)?;
    let n = nl.n_inputs as usize;
    let lit = |s: usize| -> i32 {
        if s < 2 + n {
            s as i32 - 1
        } else {
            (s - 1 + off) as i32
        }
    };
    for (i, &(a, b)) in nl.gates.iter().enumerate() {
        let o = lit(2 + n + i);
        let (x, y) = (lit(a as usize), lit(b as usize));
        e.cl.extend([vec![-o, -x, -y], vec![o, x], vec![o, y]]);
    }
    Ok(lit(nl.output as usize))
}

/// Miter asserting that the two outputs differ. UNSAT iff the netlists compute the same function.
pub fn pair_miter(private: &Netlist, public: &Netlist) -> Result<Cnf, String> {
    if private.n_inputs != public.n_inputs {
        return Err("input count mismatch".into());
    }
    let n = private.n_inputs as usize;
    let gp = private.gates.len();
    let gq = public.gates.len();
    let mut e = Enc { nv: n + gp + gq, cl: Vec::new() };
    let op = encode(&mut e, private, 0)?;
    let oq = encode(&mut e, public, gp)?;
    e.cl.extend([vec![op, oq], vec![-op, -oq]]);
    Ok(Cnf { nvars: e.nv, clauses: e.cl })
}

pub fn to_dimacs(c: &Cnf) -> String {
    let mut s = format!("p cnf {} {}\n", c.nvars, c.clauses.len());
    for cl in &c.clauses {
        for l in cl {
            s.push_str(&l.to_string());
            s.push(' ');
        }
        s.push_str("0\n");
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    fn maj6() -> Netlist {
        Netlist { n_inputs: 3, gates: vec![(2, 3), (3, 4), (5, 6), (2, 4), (7, 7), (9, 8)], output: 10 }
    }
    #[test]
    fn pair_miter_has_expected_size() {
        let p = maj6();
        let cnf = pair_miter(&p, &p).unwrap();
        // 3 inputs + 6 + 6 gate vars
        assert_eq!(cnf.nvars, 3 + 6 + 6);
        assert_eq!(cnf.clauses.len(), 6 * 3 + 6 * 3 + 2);
    }
    #[test]
    fn pair_miter_rejects_input_mismatch() {
        let p = maj6();
        let mut q = maj6();
        q.n_inputs = 2;
        assert!(pair_miter(&p, &q).is_err());
    }
}

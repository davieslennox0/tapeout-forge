//! Miter CNF for an 18-input stop rule. Shared by host and guest, so the guest
//! rebuilds the CNF from the private netlist itself and never trusts a host CNF.
use crate::Netlist;

pub struct Cnf {
    pub nvars: usize,
    pub clauses: Vec<Vec<i32>>,
}

struct Enc {
    nv: usize,
    cl: Vec<Vec<i32>>,
}

impl Enc {
    fn new_var(&mut self) -> i32 {
        self.nv += 1;
        self.nv as i32
    }
    fn and(&mut self, x: i32, y: i32) -> i32 {
        let v = self.new_var();
        self.cl.extend([vec![-v, x], vec![-v, y], vec![v, -x, -y]]);
        v
    }
    fn or(&mut self, x: i32, y: i32) -> i32 {
        let v = self.new_var();
        self.cl.extend([vec![-x, v], vec![-y, v], vec![-v, x, y]]);
        v
    }
}

/// Netlist signal s >= 2 is variable s-1. Inputs are signals 2..2+n_inputs.
/// Miter asserts output != rule, so the CNF is UNSAT iff the netlist equals the rule.
pub fn stop8_miter(nl: &Netlist) -> Result<Cnf, String> {
    let ni = nl.n_inputs as usize;
    if ni != 18 {
        return Err("stop8 rule has 18 inputs".into());
    }
    let g = nl.gates.len();
    let total = 2 + ni + g; // signals 0..total
    let mut e = Enc { nv: ni + g, cl: Vec::new() };
    let lit = |s: usize| -> Result<i32, String> {
        if s < 2 || s >= total {
            return Err(format!("signal {s} out of range or a constant"));
        }
        Ok(s as i32 - 1)
    };
    for (i, &(p, q)) in nl.gates.iter().enumerate() {
        let (p, q) = (p as usize, q as usize);
        if p >= 2 + ni + i || q >= 2 + ni + i {
            return Err(format!("gate {i} references a later signal"));
        }
        let o = lit(2 + ni + i)?;
        let (x, y) = (lit(p)?, lit(q)?);
        e.cl.extend([vec![-o, -x, -y], vec![o, x], vec![o, y]]);
    }
    let out = lit(nl.output as usize)?;
    // Rule (stop8-v1): a = bits 0..8 of input, b = bits 8..16, flags at bits 16 and 17.
    let a: Vec<i32> = (0..8).map(|i| lit(2 + i)).collect::<Result<_, _>>()?;
    let b: Vec<i32> = (0..8).map(|i| lit(2 + 8 + i)).collect::<Result<_, _>>()?;
    let f16 = lit(2 + 16)?;
    let f17 = lit(2 + 17)?;
    let mut lt = e.and(-a[0], b[0]);
    for i in 1..8 {
        let differs = e.and(-a[i], b[i]);
        let keep = e.or(-a[i], b[i]);
        let carry = e.and(keep, lt);
        lt = e.or(differs, carry);
    }
    let t = e.or(lt, f16);
    let rule = e.or(t, f17);
    e.cl.extend([vec![out, rule], vec![-out, -rule]]);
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

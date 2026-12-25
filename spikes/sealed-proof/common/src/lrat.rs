//! Minimal LRAT checker (RUP-only, text format). Deletions are ignored, which is sound
//! because keeping a clause never makes an implied lemma unprovable.
use crate::miter::Cnf;
use std::collections::HashMap;

pub fn check(cnf: &Cnf, proof: &str) -> Result<(), String> {
    let mut db: HashMap<u64, Vec<i32>> = HashMap::new();
    for (i, c) in cnf.clauses.iter().enumerate() {
        db.insert(i as u64 + 1, c.clone());
    }
    let mut val = vec![0i8; cnf.nvars + 1]; // 0 unassigned, 1 true, -1 false
    let mut derived_empty = false;
    for (ln, line) in proof.lines().enumerate() {
        let toks: Vec<&str> = line.split_whitespace().collect();
        if toks.is_empty() {
            continue;
        }
        if toks.len() >= 2 && toks[1] == "d" {
            continue;
        }
        let id: u64 = toks[0].parse().map_err(|_| format!("line {ln}: bad id"))?;
        let mut i = 1;
        let mut lits: Vec<i32> = Vec::new();
        loop {
            let t = *toks.get(i).ok_or(format!("line {ln}: truncated"))?;
            i += 1;
            let v: i32 = t.parse().map_err(|_| format!("line {ln}: bad literal"))?;
            if v == 0 {
                break;
            }
            if v.unsigned_abs() as usize > cnf.nvars {
                return Err(format!("line {ln}: literal {v} out of range"));
            }
            lits.push(v);
        }
        let mut hints: Vec<u64> = Vec::new();
        loop {
            let t = *toks.get(i).ok_or(format!("line {ln}: truncated hints"))?;
            i += 1;
            let v: i64 = t.parse().map_err(|_| format!("line {ln}: bad hint"))?;
            if v == 0 {
                break;
            }
            if v < 0 {
                return Err(format!("line {ln}: RAT hints not supported"));
            }
            hints.push(v as u64);
        }
        if i != toks.len() {
            return Err(format!("line {ln}: trailing tokens"));
        }
        if db.contains_key(&id) {
            return Err(format!("line {ln}: id {id} reused"));
        }
        let mut trail: Vec<usize> = Vec::new();
        let mut ok = false;
        // Assume the negation of the lemma.
        for &l in &lits {
            let v = l.unsigned_abs() as usize;
            let want: i8 = if l > 0 { -1 } else { 1 };
            if val[v] == 0 {
                val[v] = want;
                trail.push(v);
            } else if val[v] != want {
                ok = true; // tautological lemma: trivially implied
            }
        }
        if !ok {
            for h in &hints {
                let c = db.get(h).ok_or(format!("line {ln}: unknown hint {h}"))?;
                let mut unassigned: Option<i32> = None;
                let mut n_un = 0;
                for &l in c {
                    let lv = val[l.unsigned_abs() as usize] * if l > 0 { 1 } else { -1 };
                    match lv {
                        1 => return Err(format!("line {ln}: hint {h} is satisfied")),
                        0 => {
                            n_un += 1;
                            unassigned = Some(l);
                        }
                        _ => {}
                    }
                }
                if n_un == 0 {
                    ok = true;
                    break;
                }
                if n_un > 1 {
                    return Err(format!("line {ln}: hint {h} is not unit"));
                }
                let l = unassigned.unwrap();
                let v = l.unsigned_abs() as usize;
                val[v] = if l > 0 { 1 } else { -1 };
                trail.push(v);
            }
        }
        for v in trail {
            val[v] = 0;
        }
        if !ok {
            return Err(format!("line {ln}: lemma {id} not implied by its hints"));
        }
        if lits.is_empty() {
            derived_empty = true;
        }
        db.insert(id, lits);
    }
    if derived_empty {
        Ok(())
    } else {
        Err("no empty clause derived".into())
    }
}

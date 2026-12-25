//! LRAT checker (RUP only). Input is a binary stream of addition records, little-endian:
//!   id u32 | nlits u32 | lits i32 * nlits | nhints u32 | hints u32 * nhints
//! Ids must run consecutively from (number of CNF clauses + 1), which is how CaDiCaL numbers
//! its lemmas. Deletion lines are dropped by the encoder; keeping a clause never makes an
//! implied lemma unprovable, so this is sound. Nothing else is relaxed.
use crate::miter::Cnf;

/// Host side: convert CaDiCaL text LRAT into the binary format. Drops deletions.
pub fn encode_text(text: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    for (ln, line) in text.lines().enumerate() {
        let toks: Vec<&str> = line.split_whitespace().collect();
        if toks.is_empty() || (toks.len() >= 2 && toks[1] == "d") {
            continue;
        }
        let mut i = 0;
        let id: u32 = toks[i].parse().map_err(|_| format!("line {ln}: bad id"))?;
        i += 1;
        let mut lits: Vec<i32> = Vec::new();
        loop {
            let v: i32 = toks.get(i).ok_or(format!("line {ln}: truncated"))?.parse().map_err(|_| format!("line {ln}: bad literal"))?;
            i += 1;
            if v == 0 {
                break;
            }
            lits.push(v);
        }
        let mut hints: Vec<u32> = Vec::new();
        loop {
            let v: i64 = toks.get(i).ok_or(format!("line {ln}: truncated hints"))?.parse().map_err(|_| format!("line {ln}: bad hint"))?;
            i += 1;
            if v == 0 {
                break;
            }
            if v < 0 || v > u32::MAX as i64 {
                return Err(format!("line {ln}: unsupported hint {v}"));
            }
            hints.push(v as u32);
        }
        if i != toks.len() {
            return Err(format!("line {ln}: trailing tokens"));
        }
        out.extend_from_slice(&id.to_le_bytes());
        out.extend_from_slice(&(lits.len() as u32).to_le_bytes());
        for l in &lits {
            out.extend_from_slice(&l.to_le_bytes());
        }
        out.extend_from_slice(&(hints.len() as u32).to_le_bytes());
        for h in &hints {
            out.extend_from_slice(&h.to_le_bytes());
        }
    }
    Ok(out)
}

fn take<'a>(bin: &'a [u8], pos: &mut usize, n: usize) -> Result<&'a [u8], String> {
    let s = bin.get(*pos..*pos + n).ok_or("truncated proof")?;
    *pos += n;
    Ok(s)
}

fn read_u32(bin: &[u8], pos: &mut usize) -> Result<u32, String> {
    Ok(u32::from_le_bytes(take(bin, pos, 4)?.try_into().unwrap()))
}

fn read_i32(bin: &[u8], pos: &mut usize) -> Result<i32, String> {
    Ok(i32::from_le_bytes(take(bin, pos, 4)?.try_into().unwrap()))
}

pub fn check(cnf: &Cnf, bin: &[u8]) -> Result<(), String> {
    let m = cnf.clauses.len();
    let mut lemmas: Vec<Vec<i32>> = Vec::new();
    let mut val = vec![0i8; cnf.nvars + 1]; // 0 unassigned, 1 true, -1 false
    let mut derived_empty = false;
    let mut pos = 0usize;
    let mut rec = 0usize;
    while pos < bin.len() {
        let id = read_u32(bin, &mut pos)? as usize;
        if id != m + lemmas.len() + 1 {
            return Err(format!("record {rec}: id {id} is not the next id"));
        }
        let nl = read_u32(bin, &mut pos)? as usize;
        // Capacity is bounded by the bytes actually left, so a malformed count cannot force a huge allocation.
        let mut lits: Vec<i32> = Vec::with_capacity(nl.min((bin.len() - pos) / 4));
        for _ in 0..nl {
            let v = read_i32(bin, &mut pos)?;
            if v == 0 || v.unsigned_abs() as usize > cnf.nvars {
                return Err(format!("record {rec}: literal {v} out of range"));
            }
            lits.push(v);
        }
        let nh = read_u32(bin, &mut pos)? as usize;
        let mut hints: Vec<usize> = Vec::with_capacity(nh.min((bin.len() - pos) / 4));
        for _ in 0..nh {
            hints.push(read_u32(bin, &mut pos)? as usize);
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
                ok = true; // tautological lemma
            }
        }
        if !ok {
            for &h in &hints {
                if h == 0 {
                    return Err(format!("record {rec}: hint 0"));
                }
                let c: &[i32] = if h <= m {
                    &cnf.clauses[h - 1]
                } else {
                    lemmas.get(h - m - 1).ok_or(format!("record {rec}: hint {h} not yet defined"))?
                };
                let mut unassigned: Option<i32> = None;
                let mut n_un = 0usize;
                for &l in c {
                    let lv = val[l.unsigned_abs() as usize] * if l > 0 { 1 } else { -1 };
                    match lv {
                        1 => return Err(format!("record {rec}: hint {h} is satisfied")),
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
                    return Err(format!("record {rec}: hint {h} is not unit"));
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
            return Err(format!("record {rec}: lemma {id} not implied by its hints"));
        }
        if lits.is_empty() {
            derived_empty = true;
        }
        lemmas.push(lits);
        rec += 1;
    }
    if derived_empty {
        Ok(())
    } else {
        Err("no empty clause derived".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tiny_unsat_proof_checks() {
        // (x1) and (-x1) are UNSAT. Lemma 3 is empty, derived from hints 1 and 2.
        let cnf = Cnf { nvars: 1, clauses: vec![vec![1], vec![-1]] };
        let bin = encode_text("3 0 1 2 0\n").unwrap();
        check(&cnf, &bin).unwrap();
    }

    #[test]
    fn non_consecutive_id_rejected() {
        let cnf = Cnf { nvars: 1, clauses: vec![vec![1], vec![-1]] };
        let bin = encode_text("5 0 1 2 0\n").unwrap();
        assert!(check(&cnf, &bin).is_err());
    }

    #[test]
    fn huge_counts_return_err_not_abort() {
        let cnf = Cnf { nvars: 1, clauses: vec![vec![1], vec![-1]] };
        // Record id 3 with nlits = u32::MAX and no data after it.
        let mut huge_lits = 3u32.to_le_bytes().to_vec();
        huge_lits.extend_from_slice(&u32::MAX.to_le_bytes());
        assert!(check(&cnf, &huge_lits).is_err());
        // Record id 3 with no literals, nhints = u32::MAX and no data after it.
        let mut huge_hints = 3u32.to_le_bytes().to_vec();
        huge_hints.extend_from_slice(&0u32.to_le_bytes());
        huge_hints.extend_from_slice(&u32::MAX.to_le_bytes());
        assert!(check(&cnf, &huge_hints).is_err());
    }

    #[test]
    fn missing_empty_clause_rejected() {
        let cnf = Cnf { nvars: 2, clauses: vec![vec![1, 2], vec![-1]] };
        let bin = encode_text("").unwrap();
        assert!(check(&cnf, &bin).is_err());
    }
}

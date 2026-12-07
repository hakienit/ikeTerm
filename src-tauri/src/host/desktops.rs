//! The Desktops a host accepts (IKE-203, docs/desktop-identity-spec.md section 9): their public keys in `desktops.json` of the data folder.
//! A key that proves itself while no key is accepted is accepted (first come); any later one waits for a proven Desktop to accept it.
use crate::host_proto::proof::verify;
use crate::host_proto::{DesktopKeyInfo, DesktopProve};
use std::path::Path;

pub const LIST: &str = "desktops.json";
pub const LIST_TMP: &str = "desktops.json.tmp";
/// Keys that wait, at most: a stranger who has the token cannot grow the file without end.
const WAITING_MAX: usize = 10;

/// Err: the file is there and cannot be read: nobody is accepted, and it is never written over.
pub fn load(dir: &Path) -> Result<Vec<DesktopKeyInfo>, String> {
    match std::fs::read(dir.join(LIST)) {
        Ok(b) => serde_json::from_slice(&b).map_err(|e| format!("{LIST} cannot be read: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(e) => Err(format!("{LIST}: {e}")),
    }
}

fn save(dir: &Path, list: &[DesktopKeyInfo]) -> Result<(), String> {
    let tmp = dir.join(LIST_TMP);
    let _ = std::fs::remove_file(&tmp);
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    let mut f = o.open(&tmp).map_err(|e| format!("{LIST}: {e}"))?;
    std::io::Write::write_all(&mut f, &serde_json::to_vec_pretty(list).map_err(|e| e.to_string())?).map_err(|e| format!("{LIST}: {e}"))?;
    std::fs::rename(&tmp, dir.join(LIST)).map_err(|e| format!("{LIST}: {e}"))
}

pub fn label(l: &str) -> String {
    l.chars().filter(|c| !c.is_control()).take(80).collect()
}

/// Checks a proof of `nonce` and says whether its key is accepted, adding it as accepted (none is yet) or waiting.
pub fn prove(dir: &Path, nonce: &str, p: &DesktopProve) -> Result<bool, String> {
    if !verify(&p.public_key, nonce, &p.signature) {
        return Err("the proof does not hold".into());
    }
    let mut list = load(dir)?;
    if let Some(k) = list.iter().find(|k| k.public_key == p.public_key) {
        return Ok(k.accepted);
    }
    let first = !list.iter().any(|k| k.accepted);
    if !first && list.iter().filter(|k| !k.accepted).count() >= WAITING_MAX {
        return Err("too many Desktops wait to be accepted".into());
    }
    list.push(DesktopKeyInfo { public_key: p.public_key.clone(), label: label(&p.label), accepted: first, added_at: super::time::now_iso() });
    save(dir, &list)?;
    Ok(first)
}

/// The Desktop of this machine, before it starts the host that shares its data folder: its key is accepted when no list is there yet.
pub fn register_first(dir: &Path, public_key: &str, l: &str) -> Result<(), String> {
    if dir.join(LIST).exists() {
        return Ok(());
    }
    save(dir, &[DesktopKeyInfo { public_key: public_key.into(), label: label(l), accepted: true, added_at: super::time::now_iso() }])
}

pub fn accept(dir: &Path, public_key: &str) -> Result<Vec<DesktopKeyInfo>, String> {
    let mut list = load(dir)?;
    let k = list.iter_mut().find(|k| k.public_key == public_key).ok_or("no such Desktop")?;
    k.accepted = true;
    save(dir, &list)?;
    Ok(list)
}

pub fn remove(dir: &Path, public_key: &str) -> Result<Vec<DesktopKeyInfo>, String> {
    let mut list = load(dir)?;
    let before = list.len();
    list.retain(|k| k.public_key != public_key);
    if list.len() == before {
        return Err("no such Desktop".into());
    }
    // with no key accepted, the next one to prove would be accepted on its own
    if !list.iter().any(|k| k.accepted) {
        return Err("the last accepted Desktop cannot be removed".into());
    }
    save(dir, &list)?;
    Ok(list)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host_proto::proof::{new_nonce, DesktopKey};

    #[test]
    fn the_first_key_is_accepted_a_later_one_waits_and_a_bad_proof_or_file_accepts_nobody() {
        let d = std::env::temp_dir().join(format!("ikdesk-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let (a, b) = (DesktopKey::ensure(&d, "a").unwrap(), DesktopKey::ensure(&d, "b").unwrap());
        let proof = |k: &DesktopKey, n: &str| DesktopProve { public_key: k.public(), signature: k.sign(n), label: "Mac\u{7}".into() };
        let n = new_nonce().unwrap();
        assert!(prove(&d, &n, &DesktopProve { signature: b.sign(&n), ..proof(&a, &n) }).is_err(), "another key's signature");
        assert!(prove(&d, &new_nonce().unwrap(), &proof(&a, &n)).is_err(), "another nonce");
        assert!(load(&d).unwrap().is_empty(), "a bad proof adds nothing");
        assert!(prove(&d, &n, &proof(&a, &n)).unwrap(), "first come");
        assert!(!prove(&d, &n, &proof(&b, &n)).unwrap(), "a later one waits");
        assert!(!prove(&d, &n, &proof(&b, &n)).unwrap(), "and still waits");
        assert_eq!(load(&d).unwrap()[1].label, "Mac");
        assert!(accept(&d, &b.public()).unwrap()[1].accepted);
        assert!(prove(&d, &n, &proof(&b, &n)).unwrap());
        assert_eq!(remove(&d, &a.public()).unwrap().len(), 1);
        assert!(remove(&d, &b.public()).is_err(), "the last accepted one stays");
        assert!(remove(&d, "nobody").is_err());
        register_first(&d, &a.public(), "x").unwrap();
        assert_eq!(load(&d).unwrap().len(), 1, "a list that is there is not replaced");
        std::fs::write(d.join(LIST), "{bad").unwrap();
        assert!(prove(&d, &n, &proof(&b, &n)).is_err());
        assert_eq!(std::fs::read_to_string(d.join(LIST)).unwrap(), "{bad");
        let _ = std::fs::remove_dir_all(&d);
    }
}

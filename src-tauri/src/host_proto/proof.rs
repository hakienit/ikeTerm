//! How a Desktop proves it is one (IKE-203, docs/desktop-identity-spec.md section 9). A host answers a `hello` that says `desktop` with a
//! nonce; the Desktop signs [`CONTEXT`] and the nonce with its Ed25519 key for that host and sends `desktop.prove`. A host keeps the public
//! keys of the Desktops it accepts. No sockets here: the host, the Desktop and the tests share it.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use ring::signature::{Ed25519KeyPair, KeyPair, UnparsedPublicKey, ED25519};
use std::path::{Path, PathBuf};

/// What is signed before the nonce: a signature made for anything else is not a proof.
const CONTEXT: &[u8] = b"ikeTerm desktop proof v1\0";
/// The Desktop's private keys in its data folder, one per host id (`local`, or a remote host's id): a host that is not this one cannot pass
/// another host's nonce to the Desktop and use the answer there.
pub const KEYS_DIR: &str = "desktop-keys";

/// A Desktop's key for one host.
pub struct DesktopKey(Ed25519KeyPair);

fn key_path(dir: &Path, host_id: &str) -> Result<PathBuf, String> {
    if host_id.is_empty() || host_id.len() > 64 || !host_id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return Err(format!("not a host id: {host_id:?}"));
    }
    Ok(dir.join(KEYS_DIR).join(format!("{host_id}.key")))
}

impl DesktopKey {
    /// The key saved for `host_id`. None: there is none. Err: there is one that cannot be read, which is the user's to see, never a cue to
    /// make another.
    pub fn load(dir: &Path, host_id: &str) -> Result<Option<DesktopKey>, String> {
        let path = key_path(dir, host_id)?;
        let text = match std::fs::read_to_string(&path) {
            Ok(t) => t,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(format!("{}: {e}", path.display())),
        };
        let pkcs8 = B64.decode(text.trim()).map_err(|e| format!("{}: {e}", path.display()))?;
        Ed25519KeyPair::from_pkcs8(&pkcs8).map(|k| Some(DesktopKey(k))).map_err(|e| format!("{}: {e}", path.display()))
    }

    /// The key for `host_id`, made and saved (mode 600) when there is none. Only the Desktop's start calls it, never a connection.
    pub fn ensure(dir: &Path, host_id: &str) -> Result<DesktopKey, String> {
        // mode 0700 for the folder, an existing one too
        if let Some(folder) = key_path(dir, host_id)?.parent() {
            std::fs::create_dir_all(folder).map_err(|e| e.to_string())?;
            crate::host::owner_only::dir(folder);
        }
        if let Some(k) = Self::load(dir, host_id)? {
            return Ok(k);
        }
        let path = key_path(dir, host_id)?;
        let pkcs8 = Ed25519KeyPair::generate_pkcs8(&ring::rand::SystemRandom::new()).map_err(|e| e.to_string())?;
        std::fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
        let mut f = new_private_file(&path).map_err(|e| format!("{}: {e}", path.display()))?;
        std::io::Write::write_all(&mut f, B64.encode(pkcs8.as_ref()).as_bytes()).map_err(|e| e.to_string())?;
        Self::load(dir, host_id)?.ok_or_else(|| "the key just saved is gone".into())
    }

    pub fn public(&self) -> String {
        B64.encode(self.0.public_key().as_ref())
    }

    pub fn sign(&self, nonce: &str) -> String {
        B64.encode(self.0.sign(&[CONTEXT, nonce.as_bytes()].concat()).as_ref())
    }
}

/// A file only its owner reads, made new (an existing one is an error).
fn new_private_file(path: &Path) -> std::io::Result<std::fs::File> {
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    o.open(path)
}

/// Whether `signature` is `public`'s over the nonce.
pub fn verify(public: &str, nonce: &str, signature: &str) -> bool {
    let (Ok(p), Ok(s)) = (B64.decode(public), B64.decode(signature)) else { return false };
    UnparsedPublicKey::new(&ED25519, p).verify(&[CONTEXT, nonce.as_bytes()].concat(), &s).is_ok()
}

/// How a Desktop names itself in a host's list: the machine's name, and "dev" for a debug build (its own data folder, its own key).
pub fn label() -> String {
    // Windows names it in the environment (no console window flashes for a command)
    let machine = if cfg!(windows) {
        std::env::var("COMPUTERNAME").ok()
    } else {
        std::process::Command::new("hostname").output().ok().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
    };
    let machine = machine.filter(|n| !n.is_empty());
    let machine = machine.unwrap_or_else(|| std::env::consts::OS.to_string());
    if cfg!(debug_assertions) {
        format!("{machine} (dev)")
    } else {
        machine
    }
}

/// A nonce for one connection: 32 random bytes.
pub fn new_nonce() -> Result<String, String> {
    let mut b = [0u8; 32];
    getrandom::fill(&mut b).map_err(|e| e.to_string())?;
    Ok(B64.encode(b))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_proof_holds_only_for_its_key_and_its_nonce_and_a_key_is_made_once() {
        let d = std::env::temp_dir().join(format!("ikproof-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        assert!(DesktopKey::load(&d, "local").unwrap().is_none());
        let k = DesktopKey::ensure(&d, "local").unwrap();
        assert_eq!(DesktopKey::ensure(&d, "local").unwrap().public(), k.public(), "made once, then read");
        #[cfg(unix)]
        assert_eq!(std::os::unix::fs::PermissionsExt::mode(&std::fs::metadata(d.join(KEYS_DIR).join("local.key")).unwrap().permissions()) & 0o777, 0o600);
        let other = DesktopKey::ensure(&d, "h1").unwrap();
        assert_ne!(other.public(), k.public(), "one key per host");
        let n = new_nonce().unwrap();
        let sig = k.sign(&n);
        assert!(verify(&k.public(), &n, &sig));
        assert!(!verify(&other.public(), &n, &sig));
        assert!(!verify(&k.public(), &new_nonce().unwrap(), &sig));
        assert!(!verify(&k.public(), &n, "not base64!") && !verify("x", &n, &sig));
        assert!(DesktopKey::load(&d, "../x").is_err());
        std::fs::write(d.join(KEYS_DIR).join("bad.key"), "garbage").unwrap();
        assert!(DesktopKey::load(&d, "bad").is_err() && DesktopKey::ensure(&d, "bad").is_err(), "a damaged key is not replaced");
        let _ = std::fs::remove_dir_all(&d);
    }
}

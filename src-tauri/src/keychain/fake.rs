//! The stand-in for `/usr/bin/security` that every `cargo test` uses (IKE-276): items in a JSON file under its own lock, so two stores or two
//! processes can share it. It parses the same argv and `-i` line as the real tool, records each call WITHOUT the value, and can answer
//! locked, absent, a wrong value, or hang until the bound ends it. A call with no `-s` or no `-a`, or an empty one, is recorded as `bad`:
//! the real tool would match the first item of the keychain (S10).
use super::security::{Call, Timeout};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Mode {
    Normal,
    /// rc 36
    Locked,
    /// rc 37
    Absent,
    /// Does not end until the bound does.
    Hang,
    /// A find answers a value that was not stored.
    WrongValue,
    /// A find of an item that is there ends well and prints nothing, as one whose output came too late.
    NoBytes,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Rec {
    pub op: String,
    pub service: String,
    pub account: String,
    pub keychain: String,
    /// A value went by stdin (an add). The value itself is not kept.
    pub value_on_stdin: bool,
    pub bad: bool,
}

pub struct Fake {
    pub dir: PathBuf,
    /// The login keychain file the store is told about: it exists, so the store is not `absent` for want of it.
    pub login: PathBuf,
    mode: Mutex<Mode>,
    calls: Mutex<Vec<Rec>>,
    /// From this many calls on it is locked, and says so when asked (`quiet`).
    lock_at: std::sync::atomic::AtomicUsize,
    /// Every call for this service answers locked.
    refused: Mutex<Option<&'static str>>,
}

static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

impl Fake {
    /// A new stand-in in its own folder.
    pub fn new(tag: &str) -> Arc<Fake> {
        let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("ikfake-{tag}-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        Fake::at(dir)
    }

    /// The stand-in in `dir`, which another process or store may have made: the items are shared.
    pub fn at(dir: PathBuf) -> Arc<Fake> {
        let _ = std::fs::create_dir_all(&dir);
        let login = dir.join("login.keychain-db");
        let _ = std::fs::write(&login, b"");
        Arc::new(Fake { dir, login, mode: Mutex::new(Mode::Normal), calls: Mutex::new(vec![]), lock_at: usize::MAX.into(), refused: Mutex::default() })
    }

    pub fn mode(&self, m: Mode) {
        *self.mode.lock().unwrap() = m;
    }

    /// Locks after `n` more calls: what `quiet` answers from then on is no.
    pub fn lock_after(&self, n: usize) {
        self.lock_at.store(self.count() + n, std::sync::atomic::Ordering::Relaxed);
    }

    /// The answer to "can it be asked without a dialog", which is not a call. Apart from `mode`, so a call can still answer locked.
    pub fn quiet(&self) -> bool {
        self.count() < self.lock_at.load(std::sync::atomic::Ordering::Relaxed)
    }

    pub fn refuse(&self, service: Option<&'static str>) {
        *self.refused.lock().unwrap() = service;
    }

    pub fn calls(&self) -> Vec<Rec> {
        self.calls.lock().unwrap().clone()
    }

    pub fn count(&self) -> usize {
        self.calls.lock().unwrap().len()
    }

    /// What is kept, as `(service, account)` to the hex value, read straight from the file (not a call).
    pub fn items(&self) -> BTreeMap<(String, String), String> {
        self.with_items(|m| m.clone())
    }

    pub fn item(&self, service: &str, account: &str) -> Option<String> {
        self.items().get(&(service.to_string(), account.to_string())).cloned()
    }

    /// Puts an item as the release before (or a test) would have, with no call recorded.
    pub fn put(&self, service: &str, account: &str, value: &str) {
        self.with_items(|m| drop(m.insert((service.to_string(), account.to_string()), value.to_string())));
    }

    fn with_items<T>(&self, f: impl FnOnce(&mut BTreeMap<(String, String), String>) -> T) -> T {
        let lock = std::fs::OpenOptions::new().write(true).create(true).truncate(false).open(self.dir.join("items.lock")).unwrap();
        lock.lock().unwrap();
        let file = self.dir.join("items.json");
        let flat: BTreeMap<String, String> = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let mut m: BTreeMap<(String, String), String> = flat.into_iter().filter_map(|(k, v)| k.split_once('\u{1}').map(|(s, a)| ((s.to_string(), a.to_string()), v))).collect();
        let out = f(&mut m);
        let flat: BTreeMap<String, String> = m.into_iter().map(|((s, a), v)| (format!("{s}\u{1}{a}"), v)).collect();
        std::fs::write(&file, serde_json::to_vec(&flat).unwrap()).unwrap();
        out
    }

    pub fn run(&self, call: &Call, bound: Duration) -> Result<(i32, String), Timeout> {
        let (tokens, from_line) = match call {
            Call::Argv(a) => (a.clone(), false),
            Call::Line(l) => (split_line(l), true),
        };
        let op = tokens.first().cloned().unwrap_or_default();
        let mut rec = Rec { op: op.clone(), service: String::new(), account: String::new(), keychain: tokens.last().cloned().unwrap_or_default(), value_on_stdin: from_line, bad: false };
        let (mut value, mut i) = (None, 1);
        while i < tokens.len().saturating_sub(1) {
            match tokens[i].as_str() {
                "-s" => rec.service = tokens.get(i + 1).cloned().unwrap_or_default(),
                "-a" => rec.account = tokens.get(i + 1).cloned().unwrap_or_default(),
                "-w" if op == "add-generic-password" => value = tokens.get(i + 1).cloned(),
                _ => {}
            }
            i += if tokens[i] == "-U" || tokens[i] == "-w" && op != "add-generic-password" { 1 } else { 2 };
        }
        let known = ["find-generic-password", "add-generic-password", "delete-generic-password"].contains(&op.as_str());
        // the real tool cuts a line at about 4095 bytes and runs the pieces as commands of their own: the same limit as `line()`, so a
        // builder that let one through would show here as a bad call and nothing written
        let long = matches!(call, Call::Line(l) if l.len() >= super::security::LINE_MAX);
        rec.bad = long || !known || rec.service.is_empty() || rec.account.is_empty() || rec.service.starts_with('-') || rec.account.starts_with('-') || (op == "add-generic-password") != from_line;
        let (svc, acct) = (rec.service.clone(), rec.account.clone());
        self.calls.lock().unwrap().push(rec.clone());
        if rec.bad {
            return Ok((2, String::new()));
        }
        let refused = *self.refused.lock().unwrap() == Some(svc.as_str());
        let mode = if refused { Mode::Locked } else { *self.mode.lock().unwrap() };
        match mode {
            Mode::Locked => return Ok((36, String::new())),
            Mode::Absent => return Ok((37, String::new())),
            Mode::Hang => {
                std::thread::sleep(bound);
                return Err(Timeout);
            }
            _ => {}
        }
        let key = (svc, acct);
        Ok(match op.as_str() {
            "add-generic-password" => match value {
                Some(v) => {
                    self.with_items(|m| drop(m.insert(key, v)));
                    (0, String::new())
                }
                None => (2, String::new()),
            },
            "find-generic-password" => match self.with_items(|m| m.get(&key).cloned()) {
                Some(_) if mode == Mode::WrongValue => (0, "ffff\n".into()),
                Some(_) if mode == Mode::NoBytes => (0, String::new()),
                Some(v) => (0, format!("{v}\n")),
                None => (44, String::new()),
            },
            _ => match self.with_items(|m| m.remove(&key)) {
                Some(_) => (0, String::new()),
                None => (44, String::new()),
            },
        })
    }
}

/// The tokens of an `-i` line: split at spaces, a quoted part one token.
fn split_line(l: &str) -> Vec<String> {
    let (mut out, mut cur, mut quoted) = (vec![], String::new(), false);
    for c in l.chars() {
        match c {
            '"' => quoted = !quoted,
            ' ' if !quoted => out.extend(Some(std::mem::take(&mut cur)).filter(|t| !t.is_empty())),
            _ => cur.push(c),
        }
    }
    out.extend(Some(cur).filter(|t| !t.is_empty()));
    out
}

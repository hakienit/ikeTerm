//! The macOS `security` tool, the only thing that reads or writes an item of the login keychain (IKE-276); `quiet_real` asks no item,
//! only whether it is unlocked. Every call of the tool is built by [`line`], which refuses what could name another item, and run by
//! [`run_real`] with a hard bound. The value of a token is hex on the stdin of `security -i`, never on argv.
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// By absolute path: a `security` earlier in `PATH` would receive every token. No setting, variable or argument changes it.
pub const PROGRAM: &str = "/usr/bin/security";
/// A call that has not ended by then waits on an unlock dialog (measured, S7c): it is killed and the store is `unavailable`.
pub const BOUND: Duration = Duration::from_secs(5);
/// The service of the release before IKE-276: named on argv only, to find and delete, never in an `-i` line.
const LEGACY: &str = super::SERVICE;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Op {
    Find,
    Add,
    Delete,
}

/// One call. `Line` is the single stdin line of `security -i` and holds the hex value: it has no `Debug` text of its own.
#[derive(Clone, PartialEq)]
pub enum Call {
    Argv(Vec<String>),
    Line(String),
}

impl std::fmt::Debug for Call {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Call::Argv(a) => write!(f, "Argv({a:?})"),
            Call::Line(_) => write!(f, "Line(..)"),
        }
    }
}

/// The call did not end within the bound, and the child was killed.
#[derive(Debug, PartialEq)]
pub struct Timeout;

/// The answer of the two calls of `quiet_real` (K1): yes only for a keychain that was opened and whose state was told with the unlock bit.
/// Everything else is no clear answer.
#[cfg(any(target_os = "macos", test))]
pub fn quiet_answer(open: i32, status: i32, bits: u32) -> bool {
    /// `kSecUnlockStateStatus`
    const UNLOCKED: u32 = 1;
    open == 0 && status == 0 && bits & UNLOCKED != 0
}

/// Whether the keychain at `path` can be asked for an item without the system's dialog (4F.9 D4 (a)): it can when it is unlocked. The state
/// of that one keychain is asked, never the default one or the search list; no item is read and nothing is changed, the process's interaction
/// setting included. The two Security functions are deprecated, and they are all of the framework that this code calls.
#[cfg(target_os = "macos")]
pub fn quiet_real(path: &str) -> bool {
    use std::ffi::{c_char, c_void};
    // SAFETY: the signatures of <Security/SecKeychain.h> and <CoreFoundation/CFBase.h>: OSStatus is i32, SecKeychainStatus is u32, and a
    // reference is a pointer that only the framework looks into.
    #[link(name = "Security", kind = "framework")]
    unsafe extern "C" {
        fn SecKeychainOpen(path: *const c_char, keychain: *mut *const c_void) -> i32;
        fn SecKeychainGetStatus(keychain: *const c_void, status: *mut u32) -> i32;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFRelease(cf: *const c_void);
    }
    let Ok(path) = std::ffi::CString::new(path) else { return false };
    let mut keychain: *const c_void = std::ptr::null();
    // SAFETY: `path` is NUL-terminated and outlives the call, and `keychain` is a place for one reference.
    let open = unsafe { SecKeychainOpen(path.as_ptr(), &mut keychain) };
    // with no reference SecKeychainGetStatus would tell of the default keychain, so it is never given none
    if keychain.is_null() {
        return false;
    }
    let mut bits = 0u32;
    // SAFETY: `keychain` is the reference just made and not null, and `bits` is a place for the answer.
    let status = unsafe { SecKeychainGetStatus(keychain, &mut bits) };
    // SAFETY: the reference is ours to release, and it is not used after.
    unsafe { CFRelease(keychain) };
    quiet_answer(open, status, bits)
}

/// Elsewhere there is no login keychain to ask.
#[cfg(not(target_os = "macos"))]
pub fn quiet_real(_path: &str) -> bool {
    false
}

fn word(s: &str) -> bool {
    !s.is_empty() && s.len() <= 220 && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-'))
}

/// A token name the store keeps: 1 to 1024 bytes, no control character. It never reaches a `security` line as it is: the account is made from
/// a digest of it (`store::account`), so `"`, `/`, a space or non-ASCII in a name is safe.
pub fn name_ok(name: &str) -> bool {
    !name.is_empty() && name.len() <= 1024 && !name.chars().any(char::is_control)
}

/// `security -i` cuts each line of its input at about 4095 bytes and runs every piece as a command of its own (measured: a 5000 character
/// line gave two "unknown command" errors, and the first piece, an add with a cut value and no keychain, would go to the DEFAULT keychain).
/// So a line of this many bytes or more is never made.
pub const LINE_MAX: usize = 4000;

/// The path of the keychain file goes between quotes in the `-i` line: nothing that ends the quote or the line.
pub fn path_ok(p: &str) -> bool {
    !p.is_empty() && !p.contains(['"', '\\', '\n', '\r', '\0'])
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn unhex(h: &str) -> Option<String> {
    let b = h.as_bytes();
    if !b.len().is_multiple_of(2) {
        return None;
    }
    let nib = |c: u8| (c as char).to_digit(16).map(|d| d as u8);
    let bytes: Option<Vec<u8>> = b.chunks(2).map(|p| Some(nib(p[0])? << 4 | nib(p[1])?)).collect();
    String::from_utf8(bytes?).ok()
}

/// The one place a `security` line is made. It always names the service, the account and the keychain, each in full: S10 measured that a
/// MISSING `-s` or `-a` matches the first item of the keychain (a find printed it, a delete removed it); an empty one finds nothing.
/// Refused: an empty or unsafe service or account (only `[A-Za-z0-9._:-]`, an account never starts with `-`), a service that starts with
/// `Claude Code-credentials`, a value that is not lowercase hex (add) or is given to find or delete, an unsafe keychain path. The legacy
/// service is accepted for find and delete only, and with it an account of any text that has no control character and does not start
/// with `-` (those go on argv, which nothing splits). A line of `LINE_MAX` bytes or more is refused: no partial write.
pub fn line(op: Op, service: &str, account: &str, hex: Option<&str>, keychain: &str) -> Result<Call, String> {
    let legacy = op != Op::Add && service == LEGACY;
    if !(word(service) || legacy) || service.starts_with("Claude Code-credentials") {
        return Err("the service is not allowed".into());
    }
    let account_ok = if legacy { name_ok(account) } else { word(account) };
    if !account_ok || account.starts_with('-') {
        return Err("the account is not allowed".into());
    }
    if !path_ok(keychain) {
        return Err("the keychain path is not allowed".into());
    }
    match (op, hex) {
        (Op::Add, Some(h)) if !h.is_empty() && h.len().is_multiple_of(2) && h.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) => {
            let line = format!("add-generic-password -U -s {service} -a {account} -w {h} \"{keychain}\"");
            if line.len() >= LINE_MAX {
                return Err("the line is too long for security -i".into());
            }
            Ok(Call::Line(line))
        }
        (Op::Add, _) => Err("the value is not hex".into()),
        (_, Some(_)) => Err("a value goes with an add only".into()),
        (Op::Find, None) => Ok(Call::Argv(["find-generic-password", "-s", service, "-a", account, "-w", keychain].map(String::from).to_vec())),
        (Op::Delete, None) => Ok(Call::Argv(["delete-generic-password", "-s", service, "-a", account, keychain].map(String::from).to_vec())),
    }
}

/// What process a call becomes: the program, its argv and what goes to its stdin. The value is never in the argv.
pub fn invocation(call: &Call) -> (&'static str, Vec<String>, Option<String>) {
    match call {
        Call::Argv(a) => (PROGRAM, a.clone(), None),
        Call::Line(l) => (PROGRAM, vec!["-i".into()], Some(format!("{l}\n"))),
    }
}

/// The login keychain file of the user whose home is `home`.
pub fn login_keychain(home: &Path) -> std::path::PathBuf {
    home.join("Library").join("Keychains").join("login.keychain-db")
}

/// Runs one call: stdout only for a find, stderr to null, killed after `bound`. A tool that cannot start is "no key store" (37).
pub fn run_real(call: &Call, bound: Duration) -> Result<(i32, String), Timeout> {
    let (program, args, input) = invocation(call);
    let wants_out = matches!(call, Call::Argv(a) if a.first().is_some_and(|c| c == "find-generic-password"));
    let mut cmd = Command::new(program);
    cmd.args(args);
    run_command(cmd, input, wants_out, bound)
}

/// Spawns `cmd` with `input` on its stdin (closed at once), stderr to null, stdout read on a thread while it runs (a value of 8192 bytes is
/// 16 KiB of hex, as much as a pipe holds), and waits `bound`: after that the child is killed. `run_real` is its only product caller; it is a
/// function of its own so a test can run it on `/bin/sh` without touching a keychain.
pub fn run_command(mut cmd: Command, input: Option<String>, wants_out: bool, bound: Duration) -> Result<(i32, String), Timeout> {
    cmd.stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() }).stdout(if wants_out { Stdio::piped() } else { Stdio::null() }).stderr(Stdio::null());
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(_) => return Ok((37, String::new())),
    };
    // written and closed at once: `try_wait` does not close it, and `security -i` reads to the end of its input before it ends
    if let (Some(text), Some(mut pipe)) = (input, child.stdin.take()) {
        let _ = pipe.write_all(text.as_bytes());
    }
    let (tx, rx) = std::sync::mpsc::channel();
    if let Some(out) = child.stdout.take() {
        std::thread::spawn(move || {
            let mut text = String::new();
            let _ = out.take(1 << 20).read_to_string(&mut text);
            let _ = tx.send(text);
        });
    }
    let deadline = Instant::now() + bound;
    let code = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st.code().unwrap_or(-1),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(Timeout);
            }
        }
    };
    Ok((code, rx.recv_timeout(Duration::from_secs(1)).unwrap_or_default()))
}

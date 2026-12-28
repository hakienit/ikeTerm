//! `iketerm-host stop-automatic [--data-dir <dir>]` and the app's own `iketerm stop-automatic` (V1-7, docs/v1-7-kill-switch-spec.md 3.5, 12.10).
//!
//! The command stops everything the host starts by itself, with the host token as its only proof, and it never starts a host. With a host running
//! it sends `automatic.stop`, waits for the sweep and prints one line. With no host running it takes `host.lock`, writes the stopped state into the
//! store of its own version (never migrating, never making a file) and prints one line. Every failure is one fixed line on stderr and an exit code
//! of its own, never the host's words, a path, a token or a PIN.
//!
//! Exit codes: 0 stopped; 1 the store failed with no host; 2 usage; 10 `host.json` cannot be read; 11 the host is older and has no stop; 12 the
//! store is newer; 13 no data folder or no `host.db`; 14 a host is starting or cannot be reached; 15 the store is older; 16 `host.db` is
//! another user's; 17 no answer in time or the connection broke (the stop may have taken effect); 18 the host refused or could not write the
//! stop; 19 stopped, but some runs could not be ended.
use super::audit::Keeper;
use super::client::{ClientError, HostClient};
use super::store::{db_path, OpenRefused, Store};
use crate::host_proto::auth::{host_info_path, HostInfo};
use crate::host_proto::*;
use crate::lang::tr;
use std::ffi::OsString;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// The whole command with a host running: the stop, the wait for its sweep and the reads in between.
const TOTAL: Duration = Duration::from_secs(120);
/// The time a host has to answer the `hello`.
const CONNECT: Duration = Duration::from_secs(5);
/// How often the sweep is looked at.
const POLL: Duration = Duration::from_secs(1);
/// The name this command says in the `hello`: never `desktop`, so it proves nothing and the host calls it a token-only connection.
const CLIENT: &str = "stop-cli";

/// Which door the command came in by: it decides the words of "a store older than this command".
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Entry {
    /// The app's own `iketerm`.
    App,
    /// `iketerm-host`, for a machine with no screen.
    Headless,
}

/// What follows `stop-automatic`: `Ok(Some(dir))` for `--data-dir <dir>`, `Ok(None)` for nothing, `Err` for anything else (a missing or empty
/// value, a second `--data-dir`, an unknown word): the usage error.
fn parse(rest: &[String]) -> Result<Option<PathBuf>, ()> {
    match rest {
        [] => Ok(None),
        [flag, value] if flag == "--data-dir" && !value.is_empty() => Ok(Some(PathBuf::from(value))),
        _ => Err(()),
    }
}

/// The folder the app gives its own host (`state::data_dir`): the home folder (`USERPROFILE` then `HOME` on Windows, `HOME` elsewhere) joined with
/// `.iketerm`, or `.iketerm-dev` for a debug build. Never canonicalized: the pipe name of a host hashes the folder as it was given, and a
/// canonical path on Windows is `\\?\C:\...`, another name. An empty variable is none.
pub fn app_folder(home: Option<OsString>, userprofile: Option<OsString>, windows: bool, debug: bool) -> Option<PathBuf> {
    let set = |v: Option<OsString>| v.filter(|v| !v.is_empty());
    let home = if windows { set(userprofile).or(set(home)) } else { set(home) };
    home.map(|h| PathBuf::from(h).join(if debug { ".iketerm-dev" } else { ".iketerm" }))
}

/// The data folder of a call: `--data-dir`, else `default_dir` (the folder of the matching host). A usage error is written to `err` and is exit 2.
pub fn folder(rest: &[String], default_dir: Option<PathBuf>, err: &mut dyn Write) -> Result<PathBuf, i32> {
    let found = match parse(rest) {
        Ok(Some(d)) => Ok(d),
        Ok(None) => default_dir.ok_or_else(|| {
            let _ = writeln!(err, "{}", tr("stop-automatic: không có --data-dir và không có thư mục home", "stop-automatic: no --data-dir and no home folder"));
            2
        }),
        Err(()) => {
            let _ = writeln!(err, "{}", tr("cách dùng: stop-automatic [--data-dir <thư mục>]", "usage: stop-automatic [--data-dir <dir>]"));
            Err(2)
        }
    };
    // what the command prints from here on is in the folder's language
    if let Ok(d) = &found {
        crate::lang::load(d);
    }
    found
}

/// `run_with` over this process's stdout and stderr.
pub fn run(dir: &Path, entry: Entry) -> i32 {
    run_with(dir, entry, &mut std::io::stdout(), &mut std::io::stderr())
}

/// The command over `dir`, with its two streams given (what the tests call). Its exit code.
pub fn run_with(dir: &Path, entry: Entry, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    run_timed(dir, entry, TOTAL, CONNECT, POLL, out, err)
}

/// A failure: its fixed line on `err`, then its code.
fn fail(err: &mut dyn Write, code: i32, line: String) -> i32 {
    let _ = writeln!(err, "{line}");
    code
}

fn run_timed(dir: &Path, entry: Entry, total: Duration, connect: Duration, poll: Duration, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    // 1 and 2: nothing is made, and no lock is taken, for a folder that is not a host's or a store that is not the user's
    if !dir.is_dir() || !db_path(dir).is_file() {
        return fail(err, 13, no_store_line());
    }
    #[cfg(unix)]
    {
        match super::store::owns_db(dir) {
            Ok(true) => {}
            Ok(false) => return fail(err, 16, not_owner_line()),
            Err(_) => return fail(err, 1, write_failed_line()),
        }
    }
    // 3: the lock is the only proof that no host runs here. It is made only now, after the two checks above.
    let lock = match std::fs::OpenOptions::new().create(true).truncate(false).write(true).open(dir.join("host.lock")) {
        Ok(f) => f,
        Err(_) => return fail(err, 1, write_failed_line()),
    };
    match lock.try_lock() {
        Ok(()) => offline(dir, entry, out, err),
        Err(std::fs::TryLockError::WouldBlock) => with_host(dir, total, connect, poll, out, err),
        Err(std::fs::TryLockError::Error(_)) => fail(err, 1, write_failed_line()),
    }
}

/// 4: no host runs and this process holds the lock: the state is written into the store, then the lock is let go (it is held until `lock` drops,
/// after this returns).
fn offline(dir: &Path, entry: Entry, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    match stop_offline(dir) {
        Ok(_) => {
            let _ = writeln!(out, "{}", offline_line());
            0
        }
        Err(OpenRefused::Newer) => fail(err, 12, newer_line()),
        Err(OpenRefused::Older) => fail(err, 15, older_line(entry)),
        Err(OpenRefused::Missing) => fail(err, 13, no_store_line()),
        #[cfg(unix)]
        Err(OpenRefused::NotOwner) => fail(err, 16, not_owner_line()),
        Err(OpenRefused::Failed) => fail(err, 1, write_failed_line()),
    }
}

/// V1-7 P4, 12.10: writes the stopped state of `cli` into the store of `dir`, for a host that is not running (the caller holds `host.lock`). Opens
/// only a store of this build's version (`Store::open_existing`) and sweeps nothing: no run is going. The audit row is written with the unchained
/// signer, which asks no key store: a process that is not the host must never make or renew the chain key. The host's next keyed row names it
/// `unvouched`, so `audit.verify` says "cannot verify" for that one row and never "broken".
pub(crate) fn stop_offline(dir: &Path) -> Result<AutomaticState, OpenRefused> {
    let store = Store::open_existing(dir)?;
    let uid = super::lifecycle::host_uid_of(dir).ok_or(OpenRefused::Failed)?;
    write_stop(&store, &Keeper::new(dir, &uid))
}

/// The write of `stop_offline`, with the keeper given so that a test can see it asks the key store nothing.
fn write_stop(store: &Store, keeper: &Keeper) -> Result<AutomaticState, OpenRefused> {
    let signer = keeper.unchained_stop_signer();
    store.automatic_stop("cli", "cli", None, true, &signer).map_err(|_| OpenRefused::Failed)?;
    let g = store.automatic_guard().map_err(|_| OpenRefused::Failed)?;
    Ok(AutomaticState { stopped: g.stopped, channel: g.channel(), since: g.since, ended: g.ended, failed: g.failed, ..Default::default() })
}

/// 5: a host holds the lock. Within `total` for the whole command.
fn with_host(dir: &Path, total: Duration, connect: Duration, poll: Duration, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    let end = Instant::now() + total;
    match std::fs::read(host_info_path(dir)) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return fail(err, 14, starting_line()),
        Err(_) => return fail(err, 10, unreadable_line()),
        Ok(bytes) if serde_json::from_slice::<HostInfo>(&bytes).is_err() => return fail(err, 10, unreadable_line()),
        Ok(_) => {}
    }
    let Ok(client) = HostClient::connect_as(dir, connect, CLIENT) else {
        return fail(err, 14, starting_line());
    };
    if !client.hello.caps.iter().any(|c| c == CAP_AUTOMATIC_STOP) {
        return fail(err, 11, old_host_line());
    }
    let left = || end.saturating_duration_since(Instant::now());
    let stopped: AutomaticStopOk = match client.call_within(Command::AutomaticStop(Empty {}), left()) {
        Ok(s) => s,
        Err(ClientError::Failed(e)) => return fail(err, 18, if e.code == ErrorCode::Forbidden { refused_line() } else { host_failed_line() }),
        Err(_) => return fail(err, 17, no_answer_line()),
    };
    // the answer does not wait for the sweep: read the state once a second until it is done or the time is spent
    let mut state = stopped.state.clone();
    let mut read_failed = false;
    while state.sweeping && !left().is_zero() {
        std::thread::sleep(poll.min(left()));
        match client.call_within::<AutomaticState>(Command::AutomaticGet(Empty {}), left()) {
            Ok(s) => state = s,
            // a read the budget cut short is the time running out, not a broken read
            Err(_) => {
                read_failed = !left().is_zero();
                break;
            }
        }
    }
    // a read that failed after the stop answered Ok: the stop is stored, so the line says it without counts
    let counts = (!read_failed).then(|| {
        let done = (state.ended + state.failed).saturating_sub(stopped.state.ended + stopped.state.failed);
        let ending = if state.sweeping { stopped.ending.saturating_sub(done) } else { 0 };
        (state.ended, state.failed, ending)
    });
    let _ = writeln!(out, "{}", stopped_line(&state, counts));
    // the code is for what THIS call's sweep could not end: the period's total (earlier stops too) stays in the line only
    let failed_now = state.failed.saturating_sub(stopped.state.failed);
    match counts {
        Some(_) if failed_now > 0 => fail(err, 19, partial_line()),
        _ => 0,
    }
}

// the lines: each one sentence in the app's language, none with a path, a token or the host's own words

/// What an ended run left, and what keeps running: said by the CLI, the phone and the banner alike (AC41).
const KEEPS_VI: &str = "Lệnh lấy dữ liệu của monitor và push đã duyệt vẫn chạy; lần chạy nối với một Việc không bị hủy, dừng ở ranh giới giai đoạn, chạy tiếp khi bật lại, trừ khi host khởi động lại. Những gì lần chạy đã ghi vẫn còn; hãy xem lại thư mục.";
const KEEPS_EN: &str = "A monitor's fetch commands and an approved push still run; a run linked to a Việc is not cancelled, it waits at its stage boundary and goes on after re-arm, unless the host restarts. What a run wrote stays; check the folder.";

fn stopped_line(s: &AutomaticState, counts: Option<(u32, u32, u32)>) -> String {
    // a time as the host writes it (digits, `T`, `:`, `-`, `+`, `.`, `Z`): any other text from the host is never printed to a terminal
    let since = s.since.as_deref().filter(|s| !s.is_empty() && s.len() <= 40 && s.bytes().all(|b| b.is_ascii_digit() || b"T:-+.Z ".contains(&b)));
    let mut vi = vec![format!("Host đã dừng việc tự chạy{}.", since.map(|s| format!(" (từ {s})")).unwrap_or_default())];
    let mut en = vec![format!("The host's automatic work is stopped{}.", since.map(|s| format!(" (since {s})")).unwrap_or_default())];
    if let Some((ended, failed, left)) = counts {
        let (f_vi, f_en) = if failed > 0 { (format!(", {failed} lần không dừng được"), format!(", {failed} could not be")) } else { Default::default() };
        let (l_vi, l_en) = if left > 0 { (format!(", còn {left} lần đang dừng"), format!(", {left} still ending")) } else { Default::default() };
        vi.push(format!("Đã dừng {ended} lần chạy hoặc kiểm tra{f_vi}{l_vi}."));
        en.push(format!("{ended} runs or checks ended{f_en}{l_en}."));
    }
    vi.push(KEEPS_VI.into());
    en.push(KEEPS_EN.into());
    tr(vi.join(" "), en.join(" "))
}

fn offline_line() -> String {
    tr(
        "Đã ghi trạng thái dừng vào host.db. Không có host nào chạy, nên không có lần chạy nào đang đi. Lệnh lấy dữ liệu của monitor và push đã duyệt vẫn chạy khi host chạy lại.",
        "The stop is written into host.db. No host runs, so no run was going. A monitor's fetch commands and an approved push still run when a host starts.",
    )
}

fn no_store_line() -> String {
    tr("Không có host.db trong thư mục dữ liệu này. Kiểm tra --data-dir.", "There is no host.db in this data folder. Check --data-dir.")
}

#[cfg(unix)]
fn not_owner_line() -> String {
    tr(
        "host.db thuộc về người dùng khác (có thể do sudo). Chạy lệnh bằng chính tài khoản đã chạy ikeTerm.",
        "host.db belongs to another user (maybe through sudo). Run the command as the user who runs ikeTerm.",
    )
}

fn write_failed_line() -> String {
    tr("Không ghi được trạng thái dừng vào host.db.", "The stop could not be written into host.db.")
}

fn newer_line() -> String {
    tr("host.db mới hơn lệnh này: cập nhật ikeTerm-host.", "host.db is newer than this command: update ikeTerm-host.")
}

fn older_line(entry: Entry) -> String {
    match entry {
        Entry::App => tr("host.db cũ hơn lệnh này: mở ikeTerm một lần, rồi chạy lại lệnh.", "host.db is older than this command: open ikeTerm once, then run the command again."),
        Entry::Headless => tr("host.db cũ hơn lệnh này: chạy iketerm-host run một lần, rồi chạy lại lệnh.", "host.db is older than this command: run iketerm-host run once, then run the command again."),
    }
}

fn starting_line() -> String {
    tr("Host đang khởi động hoặc đang kết thúc, hoặc không kết nối được. Thử lại sau một lúc.", "The host is starting or ending, or cannot be reached. Try again in a moment.")
}

fn unreadable_line() -> String {
    tr("Không đọc được host.json trong khi một host đang chạy.", "host.json cannot be read while a host runs.")
}

fn old_host_line() -> String {
    tr("Host này cũ hơn và chưa có lệnh dừng. Mở ikeTerm để cập nhật.", "This host is older and cannot be stopped from here. Open ikeTerm to update it.")
}

fn no_answer_line() -> String {
    tr("Host không trả lời kịp hoặc kết nối bị ngắt: lệnh dừng có thể đã có hiệu lực. Chạy lại lệnh để xem.", "No answer in time, or the connection broke: the stop may have taken effect. Run the command again to see.")
}

fn refused_line() -> String {
    tr("Host từ chối lệnh dừng.", "This host refused the stop.")
}

fn host_failed_line() -> String {
    tr("Host không ghi được lệnh dừng.", "The host could not write the stop.")
}

fn partial_line() -> String {
    tr("Đã dừng, nhưng một số lần chạy chưa dừng được.", "Stopped, but some runs could not be ended.")
}

#[cfg(test)]
mod tests;

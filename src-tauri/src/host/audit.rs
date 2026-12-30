//! The audit record (IKE-306, docs/v1-2-audit-spec.md section 9): the row and the bytes a link covers, the chain key and its `Keeper`, the
//! `Signer` that every audited decision holds, the verify of a chain (pure, over rows and logged heads) and the tamper-evidence flag.
//!
//! No SQL here (`store/audit.rs` has every statement) and no Tauri type. The key is 32 random bytes the host makes at the first audited write and
//! keeps in the login keychain by its own route (`keychain::chain_key_get`); it never reaches a log, an event, an answer or an error. Only
//! macOS keys the chain: the other OSes take the no-key-store path (unchained rows marked `key_id = "none"`, nothing refused).
use crate::host::store::Store;
use crate::host_proto::audit::{AuditFlag, AuditRange, AuditStatus};
use crate::host_proto::msg::SandboxState;
use crate::keychain::{Cause, KErr};
use crate::lang::tr;
use ring::hmac;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

/// The `prev` of row 1.
pub const START: &str = "0000000000000000000000000000000000000000000000000000000000000000";
/// The `key_id` that marks an unchained row written with no key store.
pub const NONE: &str = "none";
const KEYED: &[u8] = b"iketerm.audit.v1.keyed\0";
const UNCHAINED: &[u8] = b"iketerm.audit.v1.unchained\0";
/// Every text field is at most this many bytes in a row.
const TEXT_MAX: usize = 256;

/// The kinds of the decisions of groups A and B (9.2), and of the audit's own rows.
pub const DECISION_KINDS: &[&str] = &[
    "item.created", "item.moved", "item.cancelled", "item.reopened", "item.blocked", "item.unblocked", "item.linked", "item.unlinked", "item.edited", "gate.decided",
    "plan.approved", "plan.rejected", "plan.cancelled", "wfrun.started", "wfrun.cancelled", "wfrun.resumed", "wfrun.deleted", "wfrun.stage_done",
    "automatic.stopped", "automatic.rearmed", "monitor.rule_voided", "column_rule.approved", "column_rule.disabled", "column_rule.deleted", "column_rule.voided", "check_list.approved", "check_list.removed", "check_list.voided",
    "agent_def.saved", "agent_def.widened", "agent_def.available", "agent_def.paused", "agent_def.terminated", "agent_def.deleted", "agent_def.run",
    "team.saved", "team.deleted", "department.saved", "department.deleted",
    "workflow_use.saved", "workflow_use.deleted",
    "workflow.checks_removed", "item.closed_unmet",
];
const KEY_KINDS: &[&str] = &["key.created", "key.renewed", "audit.restarted", "audit.unvouched"];
pub const CHECKPOINT: &str = "audit.checkpoint";

/// One stored row, every column.
#[derive(Clone, Debug, PartialEq)]
pub struct Row {
    pub num: i64,
    pub id: String,
    pub at: String,
    pub host_uid: String,
    pub kind: String,
    pub actor: String,
    pub decider_id: Option<String>,
    pub target_kind: String,
    pub target_id: String,
    pub item_id: Option<String>,
    pub task_id: Option<String>,
    pub execution_id: Option<String>,
    pub from_state: Option<String>,
    pub to_state: Option<String>,
    pub rev_before: Option<i64>,
    pub rev_after: Option<i64>,
    pub outcome: Option<String>,
    pub keyed: bool,
    pub key_id: Option<String>,
    pub cp_first: Option<i64>,
    pub cp_last: Option<i64>,
    pub cp_count: Option<i64>,
    pub cp_link: Option<String>,
    pub prev: String,
    pub link: String,
}

/// What a decision path gives the one insert; the number, the time, the key and the links are added there.
#[derive(Clone, Debug, Default)]
pub struct NewRow {
    pub kind: String,
    pub actor: String,
    pub decider_id: Option<String>,
    pub target_kind: String,
    pub target_id: String,
    pub item_id: Option<String>,
    pub task_id: Option<String>,
    pub execution_id: Option<String>,
    pub from_state: Option<String>,
    pub to_state: Option<String>,
    pub rev_before: Option<i64>,
    pub rev_after: Option<i64>,
    pub outcome: Option<String>,
    /// `(cp_first, cp_last, cp_count, cp_link)` of a checkpoint.
    pub cp: Option<(i64, i64, i64, String)>,
}

impl NewRow {
    pub fn new(kind: &str, actor: &str, decider_id: Option<&str>, target_kind: &str, target_id: &str) -> NewRow {
        NewRow { kind: kind.into(), actor: actor.into(), decider_id: decider_id.map(String::from), target_kind: target_kind.into(), target_id: target_id.into(), ..Default::default() }
    }

    /// A row of the audit's own: the host is the actor, the target is the audit.
    pub fn of_audit(kind: &str, to_state: Option<&str>, outcome: Option<&str>) -> NewRow {
        NewRow { to_state: to_state.map(String::from), outcome: outcome.map(String::from), ..NewRow::new(kind, "host", None, "audit", "audit") }
    }
}

/// The actor of a row from the text a path records in `Decider.by`: `phone:<name>` is stored as `phone` (a device name is not a row's to hold).
pub fn actor(by: &str) -> String {
    if by.starts_with("phone:") { "phone".into() } else { by.into() }
}

/// A text of at most `TEXT_MAX` bytes: a longer one is cut to at most 200 bytes on a character boundary and given `~` and the first 16 hex of
/// the SHA-256 of the whole value, so the insert never fails on length and two long values stay apart.
pub fn clip(s: &str) -> String {
    if s.len() <= TEXT_MAX {
        return s.to_string();
    }
    let mut end = 200;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}~{}", &s[..end], &hex(&Sha256::digest(s.as_bytes()))[..16])
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn unhex(s: &str) -> Option<Vec<u8>> {
    if !s.len().is_multiple_of(2) || !s.is_ascii() {
        return None;
    }
    s.as_bytes().chunks(2).map(|p| Some((char::from(p[0]).to_digit(16)? << 4 | char::from(p[1]).to_digit(16)?) as u8)).collect()
}

enum F<'a> {
    Null,
    Text(&'a str),
    Int(i64),
}

fn put(out: &mut Vec<u8>, f: F) {
    match f {
        F::Null => out.push(0),
        F::Text(t) => {
            out.push(1);
            out.extend_from_slice(&(t.len() as u32).to_be_bytes());
            out.extend_from_slice(t.as_bytes());
        }
        F::Int(i) => {
            out.push(2);
            out.extend_from_slice(&i.to_be_bytes());
        }
    }
}

/// The bytes a link covers (9.2): the domain, then the 24 columns but `link`, each as null, text (length-prefixed) or integer, in a fixed order.
/// The domain differs for a keyed and an unchained row, so a digest and a MAC never take the same input.
pub fn message(r: &Row) -> Vec<u8> {
    let mut o = Vec::with_capacity(512);
    o.extend_from_slice(if r.keyed { KEYED } else { UNCHAINED });
    fn t(s: &str) -> F<'_> {
        F::Text(s)
    }
    fn ot(s: &Option<String>) -> F<'_> {
        s.as_deref().map_or(F::Null, F::Text)
    }
    fn oi(i: Option<i64>) -> F<'static> {
        i.map_or(F::Null, F::Int)
    }
    for f in [
        F::Int(r.num),
        t(&r.id),
        t(&r.at),
        t(&r.host_uid),
        t(&r.kind),
        t(&r.actor),
        ot(&r.decider_id),
        t(&r.target_kind),
        t(&r.target_id),
        ot(&r.item_id),
        ot(&r.task_id),
        ot(&r.execution_id),
        ot(&r.from_state),
        ot(&r.to_state),
        oi(r.rev_before),
        oi(r.rev_after),
        ot(&r.outcome),
        F::Int(i64::from(r.keyed)),
        ot(&r.key_id),
        oi(r.cp_first),
        oi(r.cp_last),
        oi(r.cp_count),
        ot(&r.cp_link),
        t(&r.prev),
    ] {
        put(&mut o, f);
    }
    o
}

pub fn digest(msg: &[u8]) -> String {
    hex(&Sha256::digest(msg))
}

/// The chain key. Its bytes are zeroed when it is dropped; it has no `Debug` text of its own but its id.
pub struct ChainKey {
    bytes: [u8; 32],
    id: String,
}

impl ChainKey {
    pub fn new(bytes: [u8; 32]) -> ChainKey {
        let id = hex(&Sha256::digest([b"iketerm.audit.v1.key-id\0".as_slice(), &bytes].concat()))[..16].to_string();
        ChainKey { bytes, id }
    }

    /// From the 64 hex characters the key store keeps; anything else is no key.
    pub fn from_hex(s: &str) -> Option<ChainKey> {
        let b: [u8; 32] = unhex(s.trim())?.try_into().ok()?;
        Some(ChainKey::new(b))
    }

    /// The text the key store keeps: for `chain_key_set`, and for the filter of a run's record (`Keeper::peek`).
    fn to_hex(&self) -> String {
        hex(&self.bytes)
    }

    /// First 16 hex of SHA-256 of the key under a domain: the only value derived from the key that leaves memory besides the links.
    pub fn id(&self) -> &str {
        &self.id
    }

    pub fn mac(&self, msg: &[u8]) -> String {
        hex(hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256, &self.bytes), msg).as_ref())
    }

    fn check(&self, msg: &[u8], link: &str) -> bool {
        unhex(link).is_some_and(|tag| hmac::verify(&hmac::Key::new(hmac::HMAC_SHA256, &self.bytes), msg, &tag).is_ok())
    }
}

/// Zeroes bytes with volatile writes, so the compiler cannot drop the writes.
fn zero(bytes: &mut [u8]) {
    for b in bytes.iter_mut() {
        // SAFETY: `b` is a valid, aligned, exclusive reference to a byte.
        unsafe { std::ptr::write_volatile(b, 0) };
    }
}

impl Drop for ChainKey {
    fn drop(&mut self) {
        zero(&mut self.bytes);
    }
}

impl std::fmt::Debug for ChainKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "ChainKey({})", self.id)
    }
}

/// What an audited decision does when the key cannot be used: a decision that only stops or refuses is written unchained, anything else is refused.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Class {
    Stop,
    Refused,
}

/// The stop class (D5 and the EM's ruling): cancel, reject, block, unblock, unlink, a manual stage reported failed. One function, used by the
/// signer's callers, by the insert and by verify.
pub fn stop_class(kind: &str, outcome: Option<&str>) -> bool {
    match kind {
        "item.cancelled" | "item.blocked" | "item.unblocked" | "item.unlinked" | "plan.rejected" | "plan.cancelled" | "wfrun.cancelled" | "automatic.stopped" | "monitor.rule_voided" | "column_rule.disabled" | "column_rule.deleted" | "column_rule.voided" | "check_list.removed" | "check_list.voided" | "agent_def.saved" | "agent_def.paused" | "agent_def.terminated" | "agent_def.deleted" | "team.saved" | "team.deleted" | "department.saved" | "department.deleted" | "workflow_use.saved" | "workflow_use.deleted" => true,
        "gate.decided" => outcome == Some("rejected"),
        "wfrun.stage_done" => outcome == Some("failed"),
        _ => false,
    }
}

/// The newest row's number and link, as the event log keeps it.
#[derive(Clone, Debug, PartialEq)]
pub struct Head {
    pub num: i64,
    pub link: String,
}

/// What every audited decision holds, got from `Tasks::audit_signer` before any lock of the decision's own: the key (none: unchained), whether
/// this is a no-key-store `Signer` (set by the `Keeper` alone), and where the heads of the rows it appended wait for the event log.
pub struct Signer {
    key: Option<Arc<ChainKey>>,
    no_store: bool,
    route: &'static str,
    host_uid: String,
    unchained: Arc<Mutex<BTreeMap<i64, String>>>,
    /// False on a build that can never hold a keyed row (no chain route): the set of unchained rows is then not kept.
    track: bool,
    heads: Mutex<Vec<Head>>,
    /// What the rows appended so far change in `unchained`: applied by `settle` once their transaction has committed, so a rolled-back row leaves
    /// no trace in the set.
    staged: Mutex<Staged>,
}

#[derive(Default)]
struct Staged {
    unchained: Vec<(i64, String)>,
    clear: bool,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Signer {
    pub fn key(&self) -> Option<&ChainKey> {
        self.key.as_deref()
    }

    pub fn is_no_store(&self) -> bool {
        self.no_store
    }

    pub fn host_uid(&self) -> &str {
        &self.host_uid
    }

    pub fn route(&self) -> &'static str {
        self.route
    }

    /// The `(number, link)` pairs of unchained rows this process wrote and no keyed row follows yet.
    pub fn unchained_written(&self) -> BTreeMap<i64, String> {
        lock(&self.unchained).clone()
    }

    /// A keyed row was appended: once it commits, no unchained row is left without a keyed row after it.
    pub fn stage_clear(&self) {
        lock(&self.staged).clear = true;
    }

    /// An unchained row was appended: once it commits, this process has written it.
    pub fn stage_unchained(&self, num: i64, link: &str) {
        if self.track {
            lock(&self.staged).unchained.push((num, link.to_string()));
        }
    }

    /// Called right after the transaction that appended the staged rows committed, still under the store's mutex.
    pub fn settle(&self) {
        let st = std::mem::take(&mut *lock(&self.staged));
        let mut set = lock(&self.unchained);
        if st.clear {
            set.clear();
        }
        set.extend(st.unchained);
    }

    /// The transaction that appended rows was rolled back and is tried again without them (V1-7): what the rows staged and the heads they left
    /// are dropped, so no head is logged for a row that does not exist.
    pub fn abandon(&self) {
        drop(std::mem::take(&mut *lock(&self.staged)));
        lock(&self.heads).clear();
    }

    pub fn push_head(&self, h: Head) {
        lock(&self.heads).push(h);
    }

    /// The heads of the rows appended since the last call, oldest first.
    pub fn take_heads(&self) -> Vec<Head> {
        std::mem::take(&mut *lock(&self.heads))
    }

    /// A keyed `Signer` with a fixed key (32 bytes of `0x11`) for the store-level tests; the tests that verify a chain use the `Keeper`.
    #[cfg(test)]
    pub fn test() -> Signer {
        Signer { key: Some(Arc::new(ChainKey::new([0x11; 32]))), no_store: false, route: "keychain", host_uid: "test-host".into(), unchained: Arc::default(), track: true, heads: Mutex::default(), staged: Mutex::default() }
    }

    /// A no-key-store `Signer` (what the `Keeper` hands out with no key store and no keyed row).
    #[cfg(test)]
    pub fn test_no_store() -> Signer {
        Signer { key: None, no_store: true, ..Signer::test() }
    }

    /// An unchained `Signer` that is not a no-key-store one: what a stop-class decision gets while the key is unusable.
    #[cfg(test)]
    pub fn test_unchained() -> Signer {
        Signer { key: None, ..Signer::test() }
    }

    /// A `Signer` of the same host as this one, keyed or not: it shares the set of unchained rows (the `Keeper` gives every `Signer` of a host the
    /// same set, and a new `Signer` to every decision).
    #[cfg(test)]
    pub fn test_like(&self, keyed: bool) -> Signer {
        Signer { unchained: self.unchained.clone(), key: if keyed { Signer::test().key } else { None }, ..Signer::test() }
    }
}

/// Why a decision is refused while the key cannot be used. The texts are fixed (app language), name the cause and the remedy, and hold no key,
/// key id, link, path or name, and never the key store's own error text.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Refusal {
    Locked,
    Gone,
    MacRecord,
    /// The key item is there but is not a key.
    Damaged,
}

impl Refusal {
    /// The fixed texts, Vietnamese then English.
    pub fn texts(self) -> (&'static str, &'static str) {
        match self {
            Refusal::Locked => (
                "Keychain đang khóa nên chưa ghi được dấu vết; quyết định này bị từ chối. Mở khóa máy Mac rồi bấm Thử lại trong Cài đặt.",
                "The Keychain is locked, so the decision cannot be recorded and is refused. Unlock the Mac, then press Thử lại in Settings.",
            ),
            Refusal::Gone => (
                "Không tìm thấy Keychain đăng nhập mà host này đã dùng để ghi dấu vết, nên quyết định này bị từ chối. Đăng nhập vào máy Mac để Keychain trở lại, rồi bấm Thử lại trong Cài đặt.",
                "The login Keychain this host used for its audit record is gone, so the decision is refused. Log in to the Mac so the Keychain is back, then press Thử lại in Settings.",
            ),
            Refusal::MacRecord => ("Thư mục dữ liệu này giữ dấu vết có khóa được ghi trên máy Mac; quyết định này bị từ chối.", "This data folder holds a record keyed on a Mac; the decision is refused."),
            Refusal::Damaged => (
                "Khóa ghi dấu vết của ikeTerm trong Keychain bị hỏng nên quyết định này bị từ chối. Xóa mục đó bằng ứng dụng Keychain Access (chỉ xem tên, không xem giá trị) rồi mở lại ikeTerm, hoặc liên hệ hỗ trợ.",
                "The record key ikeTerm keeps in the Keychain is damaged, so the decision is refused. Remove that item with the Keychain Access app (look at its name only, never its value), then restart ikeTerm, or ask support.",
            ),
        }
    }

    /// The text in the app language.
    pub fn text(self) -> String {
        let (vi, en) = self.texts();
        tr(vi, en)
    }
}

/// Why `Keeper::signer` gave none.
#[derive(Debug, PartialEq)]
pub enum SignerErr {
    Refused(Refusal),
    /// A failure of the host's own store, text starting `host.db`.
    Store(String),
}

/// What `verify` knows of the key.
pub enum KeyState {
    Usable(Arc<ChainKey>),
    Unavailable,
    /// The key store works but the item is gone while keyed rows exist.
    Lost,
    NoStore,
}

/// Where the chain key is kept. A test swaps it for a stand-in on every OS. `set` saves the key and reads it back before it answers.
#[derive(Clone)]
pub enum KeySource {
    Keychain,
    /// The real macOS route over a stand-in of its own (tests, macOS).
    #[cfg(all(test, target_os = "macos"))]
    Fake(Arc<crate::keychain::FakeKeys>),
    #[cfg(test)]
    Mem(Arc<MemKeys>),
    /// No key store at all: the production none path, on every OS.
    #[cfg(test)]
    NoStore,
}

impl KeySource {
    /// No chain key route: Windows, Linux, the macOS file switch. No call is made to know it.
    fn no_store(&self, dir: &Path) -> bool {
        match self {
            KeySource::Keychain => crate::keychain::route_kind(dir) == "none",
            #[cfg(all(test, target_os = "macos"))]
            KeySource::Fake(_) => crate::keychain::route_kind(dir) == "none",
            #[cfg(test)]
            KeySource::Mem(_) => false,
            #[cfg(test)]
            KeySource::NoStore => true,
        }
    }

    /// The route a key row names.
    fn route(&self) -> &'static str {
        match self {
            KeySource::Keychain => crate::keychain::chain_route(),
            #[cfg(all(test, target_os = "macos"))]
            KeySource::Fake(_) => crate::keychain::chain_route(),
            #[cfg(test)]
            KeySource::Mem(_) => "keychain",
            #[cfg(test)]
            KeySource::NoStore => "none",
        }
    }

    fn get(&self, dir: &Path, name: &str) -> Result<Option<String>, KErr> {
        match self {
            KeySource::Keychain => crate::keychain::chain_key_get(dir, name),
            #[cfg(all(test, target_os = "macos"))]
            KeySource::Fake(f) => f.get(dir, name),
            #[cfg(test)]
            KeySource::Mem(m) => m.get(name),
            #[cfg(test)]
            KeySource::NoStore => Err(KErr { cause: Cause::Absent, msg: String::new() }),
        }
    }

    /// `get` for a run's record: the real key store is asked on terms that mark nothing and raise no dialog.
    fn peek(&self, dir: &Path, name: &str) -> Result<Option<String>, KErr> {
        match self {
            KeySource::Keychain => crate::keychain::chain_key_peek(dir, name),
            #[cfg(all(test, target_os = "macos"))]
            KeySource::Fake(f) => f.peek(dir, name),
            #[cfg(test)]
            KeySource::Mem(m) => m.get(name),
            #[cfg(test)]
            KeySource::NoStore => Err(KErr { cause: Cause::Absent, msg: String::new() }),
        }
    }

    fn set(&self, dir: &Path, name: &str, value: &str) -> Result<(), KErr> {
        match self {
            KeySource::Keychain => crate::keychain::chain_key_set(dir, name, value),
            #[cfg(all(test, target_os = "macos"))]
            KeySource::Fake(f) => f.set(dir, name, value),
            #[cfg(test)]
            KeySource::Mem(m) => m.set(name, value),
            #[cfg(test)]
            KeySource::NoStore => Err(KErr { cause: Cause::Absent, msg: String::new() }),
        }
    }
}

/// How the stand-in key store answers.
#[cfg(test)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum KeyMode {
    Usable,
    Locked,
    Absent,
    /// Sleeps `hang_for`, then answers locked.
    Hang,
    /// Sleeps `hang_for`, then answers as usable.
    Slow,
    /// Holds each call until another mode is set, then answers as that one.
    Held,
}

/// The stand-in key store of every test: keyed by name only, records each call, remembers nothing but its items (the stickiness under test is
/// the `Keeper`'s mark).
#[cfg(test)]
pub struct MemKeys {
    items: Mutex<HashMap<String, String>>,
    mode: Mutex<KeyMode>,
    calls: Mutex<Vec<String>>,
    hang: Mutex<std::time::Duration>,
    /// Every write fails (a key store that reads but cannot save).
    fail_set: std::sync::atomic::AtomicBool,
    /// Every write fails with an error that is not "locked" (the key store's own, unnamed failure).
    fail_set_other: std::sync::atomic::AtomicBool,
}

#[cfg(test)]
impl MemKeys {
    pub fn new() -> Arc<MemKeys> {
        Arc::new(MemKeys { items: Mutex::default(), mode: Mutex::new(KeyMode::Usable), calls: Mutex::default(), hang: Mutex::new(std::time::Duration::from_secs(5)), fail_set: Default::default(), fail_set_other: Default::default() })
    }

    pub fn answer(&self, m: KeyMode) {
        *lock(&self.mode) = m;
    }

    pub fn fail_sets(&self, on: bool) {
        self.fail_set.store(on, std::sync::atomic::Ordering::SeqCst);
    }

    pub fn fail_sets_other(&self, on: bool) {
        self.fail_set_other.store(on, std::sync::atomic::Ordering::SeqCst);
    }

    pub fn hang_for(&self, d: std::time::Duration) {
        *lock(&self.hang) = d;
    }

    /// Every call so far, as `get <name>` or `set <name>`.
    pub fn calls(&self) -> Vec<String> {
        lock(&self.calls).clone()
    }

    pub fn remove(&self, name: &str) {
        lock(&self.items).remove(name);
    }

    pub fn names(&self) -> Vec<String> {
        lock(&self.items).keys().cloned().collect()
    }

    /// The key's hex, for the test that scans for it.
    pub fn value(&self, name: &str) -> Option<String> {
        lock(&self.items).get(name).cloned()
    }

    /// Puts an item as another tool (or damage) would have left it.
    pub fn put(&self, name: &str, value: &str) {
        lock(&self.items).insert(name.to_string(), value.to_string());
    }

    fn answer_for(&self, what: &str, name: &str) -> Result<(), KErr> {
        lock(&self.calls).push(format!("{what} {name}"));
        let mut mode = *lock(&self.mode);
        while mode == KeyMode::Held {
            std::thread::sleep(std::time::Duration::from_millis(5));
            mode = *lock(&self.mode);
        }
        match mode {
            KeyMode::Usable | KeyMode::Held => Ok(()),
            KeyMode::Locked => Err(KErr { cause: Cause::Unavailable, msg: "locked".into() }),
            KeyMode::Absent => Err(KErr { cause: Cause::Absent, msg: "absent".into() }),
            KeyMode::Hang => {
                std::thread::sleep(*lock(&self.hang));
                Err(KErr { cause: Cause::Unavailable, msg: "locked".into() })
            }
            KeyMode::Slow => {
                std::thread::sleep(*lock(&self.hang));
                Ok(())
            }
        }
    }

    fn get(&self, name: &str) -> Result<Option<String>, KErr> {
        self.answer_for("get", name)?;
        Ok(lock(&self.items).get(name).cloned())
    }

    /// Like the real route, a write is followed by its read-back (recorded as a call of its own).
    fn set(&self, name: &str, value: &str) -> Result<(), KErr> {
        self.answer_for("set", name)?;
        if self.fail_set_other.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(KErr { cause: Cause::Other, msg: "broken".into() });
        }
        if self.fail_set.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(KErr { cause: Cause::Unavailable, msg: "locked".into() });
        }
        lock(&self.items).insert(name.to_string(), value.to_string());
        lock(&self.calls).push(format!("get {name}"));
        Ok(())
    }
}

#[derive(Default)]
struct KState {
    key: Option<Arc<ChainKey>>,
    /// The key store answered absent or unavailable, in this epoch of "Thử lại" presses: no call follows until `retry` or a restart.
    mark: Option<(Cause, u64)>,
}

/// The key of this data folder in memory, its unavailable mark, the unchained rows this process wrote and its source. In `Tasks`.
pub struct Keeper {
    dir: PathBuf,
    host_uid: String,
    name: String,
    source: Mutex<KeySource>,
    key: Mutex<KState>,
    unchained: Arc<Mutex<BTreeMap<i64, String>>>,
    pruned_on: Mutex<Option<String>>,
}

/// `audit:<16 hex of SHA-256 of the data folder's canonical path>`: one key per data folder, whatever route keys by name only.
pub fn chain_key_name(dir: &Path) -> String {
    let real = std::fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
    format!("{}{}", crate::keychain::AUDIT_PREFIX, &hex(&Sha256::digest(real.as_os_str().as_encoded_bytes()))[..16])
}

impl Keeper {
    pub fn new(dir: &Path, host_uid: &str) -> Keeper {
        #[cfg(test)]
        let source = KeySource::Mem(MemKeys::new());
        #[cfg(not(test))]
        let source = KeySource::Keychain;
        Keeper { dir: dir.to_path_buf(), host_uid: host_uid.to_string(), name: chain_key_name(dir), source: Mutex::new(source), key: Mutex::default(), unchained: Arc::default(), pruned_on: Mutex::new(None) }
    }

    /// How many times "Thử lại" was pressed: a mark of an older epoch is void.
    fn epoch(&self) -> u64 {
        crate::keychain::retry_epoch()
    }

    pub fn set_source(&self, s: KeySource) {
        *lock(&self.source) = s;
    }

    fn source(&self) -> KeySource {
        lock(&self.source).clone()
    }

    fn signer_with(&self, source: &KeySource, key: Option<Arc<ChainKey>>, no_store: bool) -> Signer {
        Signer { key, no_store, route: source.route(), host_uid: self.host_uid.clone(), unchained: self.unchained.clone(), track: !(no_store && source.route() == NONE), heads: Mutex::default(), staged: Mutex::default() }
    }

    /// V1-7: the `Signer` of a stop-class decision that must go through whatever the key store says: unchained, with no call to the key store and no
    /// row of its own. The stop and each cancel the stop's sweep makes use it when `signer` fails; the CLI's stop with no host (R2) uses it always.
    pub fn unchained_stop_signer(&self) -> Signer {
        self.signer_with(&self.source(), None, false)
    }

    /// The `Signer` for a decision of `class`, with the heads of the key rows this call wrote (the caller logs them). Called after the caller
    /// and decider checks and before any lock of the decision's own: it may wait up to 5 seconds on the key store.
    pub fn signer(&self, store: &Store, class: Class) -> Result<(Signer, Vec<Head>), SignerErr> {
        let source = self.source();
        let mut st = lock(&self.key);
        if let Some(k) = &st.key {
            return Ok((self.signer_with(&source, Some(k.clone()), false), Vec::new()));
        }
        let keyed = store.audit_has_keyed().map_err(SignerErr::Store)?;
        if !keyed && source.no_store(&self.dir) {
            return Ok((self.signer_with(&source, None, true), Vec::new()));
        }
        let epoch = self.epoch();
        match st.mark.filter(|(_, e)| *e == epoch).map(|(c, _)| c) {
            Some(Cause::Absent) if !keyed => return Ok((self.signer_with(&source, None, true), Vec::new())),
            Some(Cause::Absent) => return self.unusable(&source, class, Refusal::Gone),
            Some(Cause::Other) => return self.unusable(&source, class, Refusal::Damaged),
            Some(_) => return self.unusable(&source, class, Refusal::Locked),
            None => {}
        }
        if keyed && source.route() == NONE {
            return self.unusable(&source, class, Refusal::MacRecord);
        }
        match source.get(&self.dir, &self.name) {
            Ok(Some(v)) => {
                let Some(k) = ChainKey::from_hex(&v) else {
                    st.mark = Some((Cause::Other, epoch));
                    return self.unusable(&source, class, Refusal::Damaged);
                };
                let k = Arc::new(k);
                let s = self.signer_with(&source, Some(k.clone()), false);
                let mut heads = Vec::new();
                // A readable key is never renewed from. If its id is not the newest keyed row's, the table was edited or restored from an older
                // copy: verify reports `key_id` as broken, and nothing here hides that by signing a `key.renewed` row.
                if !keyed {
                    // a row that cannot be written is marked like a key store that cannot answer: no lookup is repeated until "Thử lại"
                    self.key_row(store, &s, "audit.restarted", None, &mut heads).inspect_err(|_| st.mark = Some((Cause::Unavailable, epoch)))?;
                }
                st.key = Some(k);
                Ok((s, heads))
            }
            Ok(None) if !keyed => self.make_key(&source, &mut st, store, class, "key.created", None),
            Ok(None) => {
                // lost: a second answer must agree, and the route the key rows name must be this one
                match source.get(&self.dir, &self.name) {
                    Ok(None) => {}
                    Ok(Some(_)) => {
                        // the two answers disagree: marked, so the next decision does not ask again
                        st.mark = Some((Cause::Unavailable, epoch));
                        return self.unusable(&source, class, Refusal::Locked);
                    }
                    Err(e) => return self.failed(&source, &mut st, class, keyed, e, true),
                }
                // 9.4 step 6: the route check compares the newest key row that is still in the table; a prune that removed every key row leaves
                // nothing to compare and the renewal goes on (the checkpoint, keyed, then names the route of the key that signed it)
                if store.audit_last_key_route().map_err(SignerErr::Store)?.is_some_and(|r| r != source.route()) {
                    return self.unusable(&source, class, Refusal::MacRecord);
                }
                let before = store.audit_newest_keyed_key_id().map_err(SignerErr::Store)?;
                self.make_key(&source, &mut st, store, class, "key.renewed", before)
            }
            Err(e) => self.failed(&source, &mut st, class, keyed, e, true),
        }
    }

    /// The key store failed: absent with no keyed row is the no-key-store path, every other failure is unusable, and the mark keeps the answer
    /// until "Thử lại".
    /// `read`: the failure came from a read, where `Other` is an item that is not a key (the key store's own text for it is never shown).
    fn failed(&self, source: &KeySource, st: &mut KState, class: Class, keyed: bool, e: KErr, read: bool) -> Result<(Signer, Vec<Head>), SignerErr> {
        match e.cause {
            Cause::Absent => {
                st.mark = Some((Cause::Absent, self.epoch()));
                if keyed { self.unusable(source, class, Refusal::Gone) } else { Ok((self.signer_with(source, None, true), Vec::new())) }
            }
            Cause::Unavailable => {
                st.mark = Some((Cause::Unavailable, self.epoch()));
                self.unusable(source, class, Refusal::Locked)
            }
            Cause::Other if read => {
                st.mark = Some((Cause::Other, self.epoch()));
                self.unusable(source, class, Refusal::Damaged)
            }
            Cause::Other => {
                // a first key that could not be saved: unavailable until "Thử lại", not asked again on every decision
                st.mark = Some((Cause::Unavailable, self.epoch()));
                self.unusable(source, class, Refusal::Locked)
            }
        }
    }

    /// The key cannot be used: a stop-class decision is written unchained, any other is refused.
    fn unusable(&self, source: &KeySource, class: Class, why: Refusal) -> Result<(Signer, Vec<Head>), SignerErr> {
        match class {
            Class::Stop => Ok((self.signer_with(source, None, false), Vec::new())),
            Class::Refused => Err(SignerErr::Refused(why)),
        }
    }

    /// A first key, or a renewal: 32 random bytes made in memory.
    /// - First key: saved and read back, then its `key.created` row (a crash between leaves a key and no keyed row, which the next call answers
    ///   with `audit.restarted`).
    /// - Renewal: its `key.renewed` row (signed with the new key, outcome the key id of the newest keyed row) is committed first, in one
    ///   transaction with the `audit.unvouched` rows that follow it, and only then is the key saved. If the save fails the key is dropped, not
    ///   cached, and the answer is unusable with the Unavailable mark: the row is an orphan segment of one row, which the next renewal (after
    ///   "Thử lại" or a restart) names. A key that is readable but not the newest row's is never renewed from (`signer`), so a table writer cannot
    ///   make the host adopt a segment it forged.
    fn make_key(&self, source: &KeySource, st: &mut KState, store: &Store, class: Class, kind: &str, outcome: Option<String>) -> Result<(Signer, Vec<Head>), SignerErr> {
        let mut b = [0u8; 32];
        getrandom::fill(&mut b).map_err(|e| SignerErr::Store(format!("host.db: no random key: {e}")))?;
        let k = Arc::new(ChainKey::new(b));
        zero(&mut b);
        let s = self.signer_with(source, Some(k.clone()), false);
        let mut heads = Vec::new();
        if kind == "key.renewed" {
            self.key_row(store, &s, kind, outcome.as_deref(), &mut heads).inspect_err(|_| st.mark = Some((Cause::Unavailable, self.epoch())))?;
            if source.set(&self.dir, &self.name, &k.to_hex()).is_err() {
                st.mark = Some((Cause::Unavailable, self.epoch()));
                // the orphan row's head is logged by the stop-class `Signer`'s caller; a refused decision has no caller to log it, and a head
                // that is not logged only weakens the tail check by one line
                return self.unusable(source, class, Refusal::Locked).map(|(s, _)| (s, heads));
            }
            st.key = Some(k);
            return Ok((s, heads));
        }
        // `set` saves, reads back and compares (`chain_key_set`): a value that did not come back is an error of the key store
        if let Err(e) = source.set(&self.dir, &self.name, &k.to_hex()) {
            return self.failed(source, st, class, false, e, false);
        }
        self.key_row(store, &s, kind, outcome.as_deref(), &mut heads).inspect_err(|_| st.mark = Some((Cause::Unavailable, self.epoch())))?;
        st.key = Some(k);
        Ok((s, heads))
    }

    /// One keyed row of the audit's own, in its own transaction; its heads go to `heads`.
    fn key_row(&self, store: &Store, s: &Signer, kind: &str, outcome: Option<&str>, heads: &mut Vec<Head>) -> Result<(), SignerErr> {
        store.audit_write(&NewRow::of_audit(kind, Some(s.route()), outcome), s).map_err(SignerErr::Store)?;
        heads.extend(s.take_heads());
        Ok(())
    }

    /// The key as hex, for the filter of a run's record (V3-6, 4F.9 D4): from memory, else one read, only with a keyed row and only where the
    /// chain has a key store (macOS). It obeys the "cannot be read" mark and never sets one, so no record can stop decisions or monitors,
    /// and it keeps nothing. With the file switch on, a key that cannot be had, by a mark, a keychain that cannot be asked or a call that
    /// fails, is none and does not end the record: the owner set the switch because the keychain does not work. An error of the event store
    /// is one all the same. The key's lock is not held during the read.
    pub fn peek(&self, store: &Store) -> Result<Option<String>, KErr> {
        if let Some(k) = &lock(&self.key).key {
            return Ok(Some(k.to_hex()));
        }
        let source = self.source();
        if source.route() == NONE || !store.audit_has_keyed().map_err(|msg| KErr { cause: Cause::Other, msg })? {
            return Ok(None);
        }
        let mark = lock(&self.key).mark.filter(|(_, e)| *e == self.epoch()).map(|(cause, _)| cause);
        let asked = match mark {
            Some(cause) => Err(KErr { cause, msg: String::new() }),
            None => source.peek(&self.dir, &self.name),
        };
        match asked {
            Err(_) if crate::keychain::in_file(&self.dir) => Ok(None),
            asked => asked,
        }
    }

    /// For verify and prune (9.4): the key in memory, else (with a keyed row in the table, the switch ignored) one read of the key store.
    /// With no keyed row: `NoStore` when there is no route or the mark says absent.
    pub fn verify_key(&self, store: &Store) -> Result<KeyState, String> {
        let source = self.source();
        let mut st = lock(&self.key);
        if let Some(k) = &st.key {
            return Ok(KeyState::Usable(k.clone()));
        }
        let keyed = store.audit_has_keyed()?;
        let epoch = self.epoch();
        let mark = st.mark.filter(|(_, e)| *e == epoch).map(|(c, _)| c);
        if keyed {
            if mark.is_some() || source.route() == NONE {
                return Ok(KeyState::Unavailable);
            }
        } else if source.no_store(&self.dir) || mark == Some(Cause::Absent) {
            return Ok(KeyState::NoStore);
        } else if mark.is_some() {
            return Ok(KeyState::Unavailable);
        }
        Ok(match source.get(&self.dir, &self.name) {
            Ok(Some(v)) => match ChainKey::from_hex(&v) {
                Some(k) => {
                    let k = Arc::new(k);
                    // With no keyed row `signer` has an `audit.restarted` to write before this key signs anything: it is not put in memory here.
                    if !keyed {
                        return Ok(KeyState::Usable(k));
                    }
                    st.key = Some(k.clone());
                    KeyState::Usable(k)
                }
                None => {
                    st.mark = Some((Cause::Other, epoch));
                    KeyState::Unavailable
                }
            },
            // lost only when a second answer agrees (9.5 rule 8), as `signer` asks before it renews
            Ok(None) => match source.get(&self.dir, &self.name) {
                Ok(None) => KeyState::Lost,
                _ => KeyState::Unavailable,
            },
            Err(e) => {
                // `Other` from a read is an item that is not a key: marked like the damaged key `signer` finds
                st.mark = Some((e.cause, epoch));
                if e.cause == Cause::Absent && !keyed { KeyState::NoStore } else { KeyState::Unavailable }
            }
        })
    }

    /// The `Signer` of a prune: keyed with the key, or no-key-store.
    pub fn signer_for(&self, key: &KeyState) -> Option<Signer> {
        let source = self.source();
        match key {
            KeyState::Usable(k) => Some(self.signer_with(&source, Some(k.clone()), false)),
            KeyState::NoStore => Some(self.signer_with(&source, None, true)),
            KeyState::Unavailable | KeyState::Lost => None,
        }
    }

    /// `keychain` or `none`, with no key-store call (9.4): `none` when no key is in memory, no keyed row exists and either there is no route, the
    /// mark says absent, or the newest row carries the "no key store" mark.
    pub fn key_kind(&self, keyed: bool, newest_marked: bool) -> &'static str {
        let source = self.source();
        let st = lock(&self.key);
        let epoch = self.epoch();
        let absent = st.mark.is_some_and(|(c, e)| c == Cause::Absent && e == epoch);
        if st.key.is_none() && !keyed && (source.no_store(&self.dir) || absent || newest_marked) { "none" } else { source.route() }
    }

    /// Whether a prune has run today; sets the day. At most one prune a day, after an audited decision.
    pub fn prune_due(&self, today: &str) -> bool {
        let mut d = lock(&self.pruned_on);
        if d.as_deref() == Some(today) {
            return false;
        }
        *d = Some(today.to_string());
        true
    }
}

/// What a verify found.
#[derive(Debug, Clone, PartialEq)]
pub struct Verdict {
    pub status: AuditStatus,
    pub rows: u64,
    pub unchained: u64,
    pub first_bad: Option<u64>,
    pub why: Option<&'static str>,
    pub ranges: Vec<AuditRange>,
}

fn runs(mut nums: Vec<i64>) -> Vec<(i64, i64)> {
    nums.sort_unstable();
    let mut out: Vec<(i64, i64)> = Vec::new();
    for n in nums {
        match out.last_mut() {
            Some(last) if last.1 + 1 == n => last.1 = n,
            _ => out.push((n, n)),
        }
    }
    out
}

/// Verifies a chain (9.5): `rows` in `num` order, the heads the event log holds, and what is known of the key.
pub fn verify(rows: &[Row], heads: &[Head], key: &KeyState) -> Verdict {
    check(rows, None, heads, key)
}

/// `verify`, looking at the rows up to `upto` only (the prune's prefix): the anchor, the segments and the "keyed row below" tests still read
/// the whole table, and the tail rule is not applied.
pub fn check(rows: &[Row], upto: Option<i64>, heads: &[Head], key: &KeyState) -> Verdict {
    // (row number, rank of the rule, why): the lowest row wins, then the earlier rule
    let mut bad: Vec<(i64, u8, &'static str)> = Vec::new();
    let mut ranges: Vec<AuditRange> = Vec::new();
    let in_scope = |r: &Row| upto.is_none_or(|u| r.num <= u);
    let first_keyed = rows.iter().find(|r| r.keyed).map(|r| r.num);
    let last_keyed = rows.iter().rev().find(|r| r.keyed).map(|r| r.num);

    // segments: a keyed `key.renewed` row (not the first row) starts one
    let mut seg_of = Vec::with_capacity(rows.len());
    let mut renewed: Vec<usize> = Vec::new();
    for (i, r) in rows.iter().enumerate() {
        if i > 0 && r.keyed && r.kind == "key.renewed" {
            renewed.push(i);
        }
        seg_of.push(renewed.len());
    }
    let last_seg = renewed.len();
    let mut seg_first_id: HashMap<usize, String> = HashMap::new();
    let mut seg_keyed: HashMap<usize, (i64, i64)> = HashMap::new();
    let mut tail_nums = Vec::new();
    let mut marked_nums = Vec::new();
    let mut unchained = 0u64;
    let mut scoped = 0u64;
    let by_num: BTreeMap<i64, &Row> = rows.iter().map(|r| (r.num, r)).collect();

    for (i, r) in rows.iter().enumerate().filter(|(_, r)| in_scope(r)) {
        scoped += 1;
        let n = r.num;
        if i > 0 && r.num != rows[i - 1].num + 1 {
            bad.push((n, 1, "gap"));
        }
        if i == 0 {
            let anchored = if r.num == 1 {
                r.prev == START
            } else {
                rows.iter().any(|c| {
                    c.kind == CHECKPOINT
                        && c.num > r.num
                        && c.cp_last == Some(r.num - 1)
                        && c.cp_link.as_deref() == Some(r.prev.as_str())
                        && (c.keyed || (c.key_id.as_deref() == Some(NONE) && first_keyed.is_none_or(|k| k > c.num)))
                })
            };
            if !anchored {
                bad.push((n, 2, "start"));
            }
        } else if r.prev != rows[i - 1].link {
            bad.push((n, 3, "link"));
        }
        let msg = message(r);
        if r.keyed {
            let seg = seg_of[i];
            let e = seg_keyed.entry(seg).or_insert((n, n));
            e.1 = n;
            match r.key_id.as_deref() {
                None | Some(NONE) => bad.push((n, 4, "key_id")),
                Some(id) => {
                    let expected: Option<String> = if seg < last_seg {
                        rows[renewed[seg]].outcome.clone()
                    } else if let KeyState::Usable(k) = key {
                        Some(k.id().to_string())
                    } else {
                        Some(seg_first_id.entry(seg).or_insert_with(|| id.to_string()).clone())
                    };
                    if expected.as_deref() != Some(id) {
                        bad.push((n, 4, "key_id"));
                    } else if seg == last_seg
                        && let KeyState::Usable(k) = key
                        && !k.check(&msg, &r.link)
                    {
                        bad.push((n, 5, "link"));
                    }
                }
            }
            if r.kind == "audit.unvouched"
                && let (Some(a), Some(b)) = (r.cp_first, r.cp_last)
            {
                ranges.push(AuditRange { from: a as u64, to: b as u64, why: "unvouched".into() });
            }
            if r.kind == "audit.restarted" {
                ranges.push(AuditRange { from: n as u64, to: n as u64, why: "restarted".into() });
            }
        } else {
            unchained += 1;
            let marked = r.key_id.as_deref() == Some(NONE);
            if r.key_id.is_some() && !marked {
                bad.push((n, 4, "key_id"));
            }
            if KEY_KINDS.contains(&r.kind.as_str()) {
                bad.push((n, 6, "unchained_kind"));
            } else if marked {
                if !DECISION_KINDS.contains(&r.kind.as_str()) && r.kind != CHECKPOINT {
                    bad.push((n, 6, "unchained_kind"));
                } else if first_keyed.is_some_and(|k| k < n) {
                    bad.push((n, 7, "key_store_dropped"));
                } else {
                    marked_nums.push(n);
                }
            } else if !stop_class(&r.kind, r.outcome.as_deref()) {
                bad.push((n, 6, "unchained_kind"));
            } else if last_keyed.is_none_or(|k| k < n) {
                tail_nums.push(n);
            }
            if digest(&msg) != r.link {
                bad.push((n, 5, "link"));
            }
        }
    }

    // segments of an earlier key cannot be checked; the last one cannot be when there is no key
    for (seg, (from, to)) in &seg_keyed {
        if *seg < last_seg {
            ranges.push(AuditRange { from: *from as u64, to: *to as u64, why: "key_lost".into() });
        } else if !matches!(key, KeyState::Usable(_)) {
            let why = if matches!(key, KeyState::Lost) { "key_lost" } else { "key_unavailable" };
            ranges.push(AuditRange { from: *from as u64, to: *to as u64, why: why.into() });
        }
    }
    for (a, b) in runs(marked_nums) {
        ranges.push(AuditRange { from: a as u64, to: b as u64, why: "no_key_store".into() });
    }
    for (a, b) in runs(tail_nums) {
        ranges.push(AuditRange { from: a as u64, to: b as u64, why: "unchained_tail".into() });
    }

    if upto.is_none() {
        let top = rows.last().map_or(0, |r| r.num);
        if let Some(h) = heads.iter().map(|h| h.num).max()
            && h > top
        {
            bad.push((h, 8, "tail_missing"));
        }
        for h in heads {
            if by_num.get(&h.num).is_some_and(|r| r.link != h.link) {
                bad.push((h.num, 8, "fork"));
            }
        }
    }
    ranges.sort_by_key(|r| (r.from, r.to));
    let worst = bad.iter().min_by_key(|(n, rank, _)| (*n, *rank));
    let status = if worst.is_some() {
        AuditStatus::Broken
    } else if ranges.is_empty() {
        AuditStatus::Ok
    } else {
        AuditStatus::CannotVerify
    };
    Verdict { status, rows: scoped, unchained, first_bad: worst.map(|b| b.0 as u64), why: worst.map(|b| b.2), ranges }
}

/// The tamper-evidence flag (9.6): true only with no reason. `windows` is `cfg!(windows)` in a command and a built value in a test; `key_kind` is
/// `Keeper::key_kind`.
pub fn flag(st: &SandboxState, windows: bool, key_kind: &str) -> AuditFlag {
    let mut reasons: Vec<String> = Vec::new();
    if windows {
        reasons.push("no_fence_on_this_os".into());
    }
    if !crate::host::runtime::claude::sandbox::fences(st) {
        reasons.push("not_fenced".into());
    }
    if !st.widened_by.is_empty() {
        reasons.push("fence_widened".into());
    }
    if key_kind == NONE {
        reasons.push("no_key_store".into());
    }
    AuditFlag { tamper_evident: reasons.is_empty(), reasons, key_kind: key_kind.into() }
}

/// What the scan tests of the crate read (AC6, AC11c, AC25): the code that ships, every `.rs` file but the test files, with comment lines and
/// the bodies of inline test modules cut. A `mod x;` declaration cuts nothing: the first version cut a file at the first `#[cfg(test)] mod` of any
/// kind and so never read most of `host/tasks.rs`.
#[cfg(test)]
pub(crate) mod scan {
    use std::path::Path;

    /// `src` without its inline test modules (`#[cfg(test)]` then `mod name {` up to the `}` that closes it at column 0).
    pub fn production(src: &str) -> String {
        let lines: Vec<&str> = src.lines().collect();
        let (mut out, mut i) = (String::new(), 0);
        while i < lines.len() {
            let inline = lines[i].trim() == "#[cfg(test)]"
                && lines.get(i + 1).is_some_and(|n| {
                    let n = n.trim_start();
                    let n = n.strip_prefix("pub(crate) ").or_else(|| n.strip_prefix("pub ")).unwrap_or(n);
                    n.starts_with("mod ") && n.trim_end().ends_with('{')
                });
            if inline {
                i += 2;
                while i < lines.len() && lines[i] != "}" {
                    i += 1;
                }
                i += 1;
                continue;
            }
            out.push_str(lines[i]);
            out.push('\n');
            i += 1;
        }
        out
    }

    /// Every production file of the crate as `(path under src, text)`.
    pub fn production_all() -> Vec<(String, String)> {
        fn walk(dir: &Path, root: &Path, out: &mut Vec<(String, String)>) {
            for e in std::fs::read_dir(dir).unwrap().flatten() {
                let p = e.path();
                if p.is_dir() {
                    walk(&p, root, out);
                } else if p.extension().is_some_and(|x| x == "rs") {
                    let rel = p.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
                    if rel.ends_with("tests.rs") || rel.ends_with("_tests.rs") || rel.contains("/tests/") || rel.contains("testdata") {
                        continue;
                    }
                    let text: String = std::fs::read_to_string(&p).unwrap().lines().filter(|l| !l.trim_start().starts_with("//")).map(|l| format!("{l}\n")).collect();
                    out.push((rel, production(&text)));
                }
            }
        }
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut out = vec![];
        walk(&root, &root, &mut out);
        out
    }

    /// What breaks the rule of the audit table in `files`: one `INSERT` (in `host/store/audit.rs`), one `DELETE`, no `UPDATE`, no other statement.
    /// The statements are put together here, so this file holds none of them as text for another scan to count.
    pub fn table_problems(files: &[(String, String)]) -> Vec<String> {
        let t = "audit_log";
        let at = |pat: &str| -> Vec<String> { files.iter().flat_map(|(p, s)| s.matches(pat).map(move |_| p.clone())).collect() };
        let mut bad = vec![];
        for (pat, only) in [(format!("INTO {t}"), Some("host/store/audit.rs")), (format!("DELETE FROM {t}"), Some("host/store/audit.rs")), (format!("UPDATE {t}"), None), (format!("ALTER TABLE {t}"), None), (format!("DROP TABLE {t}"), None)] {
            let found = at(&pat);
            let want: Vec<String> = only.map(String::from).into_iter().collect();
            // the one statement is made once, from a format string over the column list: its text is `INTO audit_log (`
            if found != want {
                bad.push(format!("{pat}: found in {found:?}, expected {want:?}"));
            }
        }
        bad
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(b: u8) -> Arc<ChainKey> {
        Arc::new(ChainKey::new([b; 32]))
    }

    /// A row of a hand-made chain: `keyed` with `k`, or unchained (marked or not).
    fn row(num: i64, prev: &str, kind: &str, outcome: Option<&str>, k: Option<&ChainKey>, marked: bool) -> Row {
        let mut r = Row {
            num,
            id: format!("au-{num:012x}"),
            at: "2026-12-12T00:00:00Z".into(),
            host_uid: "h".into(),
            kind: kind.into(),
            actor: "desktop".into(),
            decider_id: None,
            target_kind: "item".into(),
            target_id: "wi-1".into(),
            item_id: Some("wi-1".into()),
            task_id: None,
            execution_id: None,
            from_state: None,
            to_state: None,
            rev_before: None,
            rev_after: None,
            outcome: outcome.map(String::from),
            keyed: k.is_some(),
            key_id: k.map(|k| k.id().to_string()).or_else(|| marked.then(|| NONE.to_string())),
            cp_first: None,
            cp_last: None,
            cp_count: None,
            cp_link: None,
            prev: prev.into(),
            link: String::new(),
        };
        let m = message(&r);
        r.link = k.map_or_else(|| digest(&m), |k| k.mac(&m));
        r
    }

    fn chain(k: &ChainKey, kinds: &[&str]) -> Vec<Row> {
        let mut out: Vec<Row> = Vec::new();
        for (i, kind) in kinds.iter().enumerate() {
            let prev = out.last().map_or(START.to_string(), |r| r.link.clone());
            out.push(row(i as i64 + 1, &prev, kind, None, Some(k), false));
        }
        out
    }

    /// A fixed row, a fixed key and the answers of an independent HMAC-SHA256 and SHA-256 (made once with Python's `hmac` and `hashlib` from the
    /// encoding of 9.2): dropping a length prefix, reordering two fields, a little-endian integer or a changed domain breaks every constant.
    #[test]
    fn the_message_of_a_fixed_row_has_known_answers() {
        let mut r = Row {
            num: 7,
            id: "au-0123456789ab".into(),
            at: "2026-12-12T01:02:03Z".into(),
            host_uid: "host-1".into(),
            kind: "item.moved".into(),
            actor: "desktop".into(),
            decider_id: Some("dec".into()),
            target_kind: "item".into(),
            target_id: "wi-1".into(),
            item_id: Some("wi-1".into()),
            task_id: None,
            execution_id: None,
            from_state: Some("todo".into()),
            to_state: Some("doing".into()),
            rev_before: Some(1),
            rev_after: Some(2),
            outcome: None,
            keyed: true,
            key_id: Some("0123456789abcdef".into()),
            cp_first: None,
            cp_last: None,
            cp_count: Some(300),
            cp_link: None,
            prev: "ab".repeat(32),
            link: "not covered".into(),
        };
        let k = ChainKey::new([0x11; 32]);
        assert_eq!(k.id(), "a84f6bc364a59c03");
        let m = message(&r);
        assert_eq!(m.len(), 301);
        assert!(m.starts_with(b"iketerm.audit.v1.keyed\0\x02\0\0\0\0\0\0\0\x07\x01\0\0\0\x0fau-0123456789ab"));
        assert_eq!(digest(&m), "a39683617b1011ec9d6b6fa16574dcffb45c180e567ae96aa8702e72d6aaef4b");
        assert_eq!(k.mac(&m), "96ac49eeb46ff57a71d041b2a85e9cbf85720d7477af3cc6448a7905e231efc9");
        assert!(k.check(&m, &k.mac(&m)));
        r.keyed = false;
        assert_eq!(digest(&message(&r)), "905b8824bdbf52497f184748cfb7befe5d57077623894601e18a50debd572d01", "the unchained domain and the flag as 0");
    }

    #[test]
    fn the_message_is_unambiguous_and_the_domain_keeps_a_digest_from_a_mac() {
        let a = row(1, START, "item.moved", None, None, false);
        let mut b = a.clone();
        b.actor = "desktopx".into();
        b.kind = "item.move".into();
        assert_ne!(message(&a), message(&b), "a text moved across a field boundary is another message");
        let mut c = a.clone();
        c.decider_id = Some(String::new());
        assert_ne!(message(&a), message(&c), "no value and an empty text are not the same");
        let mut d = a.clone();
        d.keyed = true;
        assert_ne!(message(&a), message(&d));
        assert!(message(&a).starts_with(b"iketerm.audit.v1.unchained\0") && message(&d).starts_with(b"iketerm.audit.v1.keyed\0"));
        let k = ChainKey::new([7; 32]);
        assert_eq!(k.mac(&message(&d)).len(), 64);
        assert!(k.check(&message(&d), &k.mac(&message(&d))) && !k.check(&message(&a), &k.mac(&message(&d))) && !k.check(&message(&d), "zz"));
        assert_eq!(k.id().len(), 16);
        assert_eq!(format!("{k:?}"), format!("ChainKey({})", k.id()), "no byte of the key in its debug text");
    }

    #[test]
    fn a_long_text_is_cut_with_a_digest_and_a_phone_name_never_reaches_a_row() {
        let short = "x".repeat(256);
        assert_eq!(clip(&short), short);
        let long = format!("extension:{}", "é".repeat(200));
        let cut = clip(&long);
        assert!(cut.len() <= TEXT_MAX && cut.contains('~'), "{}", cut.len());
        assert_ne!(clip(&format!("{long}a")), cut, "two long values stay apart");
        assert_eq!((actor("phone:Ike's iPhone").as_str(), actor("desktop").as_str(), actor("rule:r1").as_str()), ("phone", "desktop", "rule:r1"));
    }

    #[test]
    fn the_stop_class_is_cancel_reject_block_unblock_unlink_and_a_failed_stage() {
        for (k, o) in [("item.cancelled", None), ("item.blocked", None), ("item.unblocked", None), ("item.unlinked", None), ("gate.decided", Some("rejected")), ("plan.rejected", None), ("plan.cancelled", None), ("wfrun.cancelled", None), ("wfrun.stage_done", Some("failed")), ("wfrun.cancelled", Some("stop")), ("automatic.stopped", None), ("monitor.rule_voided", Some("fence"))] {
            assert!(stop_class(k, o), "{k}");
        }
        for (k, o) in [("item.created", None), ("item.moved", None), ("item.reopened", None), ("item.linked", None), ("item.edited", None), ("gate.decided", Some("approved")), ("plan.approved", None), ("wfrun.started", None), ("wfrun.resumed", None), ("wfrun.deleted", None), ("wfrun.stage_done", Some("succeeded")), ("audit.checkpoint", None), ("key.created", None), ("automatic.rearmed", None)] {
            assert!(!stop_class(k, o), "{k}");
        }
    }

    /// V1-7 (AC15): the re-arm opens, so it is not in the stop class (an unusable key refuses it); all three kinds of the kill switch are decisions.
    #[test]
    fn the_kill_switch_kinds_are_decision_kinds_and_only_the_stop_and_the_void_are_stop_class() {
        for k in ["automatic.stopped", "automatic.rearmed", "monitor.rule_voided"] {
            assert!(DECISION_KINDS.contains(&k), "{k}");
        }
        assert!(stop_class("automatic.stopped", None) && stop_class("monitor.rule_voided", None) && !stop_class("automatic.rearmed", None));
    }

    /// V1-8 (IKE-332, 12.8): the four column-rule kinds are decisions; turning off, deleting and the fence's void are stop class, the approval opens
    /// (an unusable key refuses it).
    #[test]
    fn the_column_rule_kinds_are_decision_kinds_and_only_the_approval_is_not_stop_class() {
        for k in ["column_rule.approved", "column_rule.disabled", "column_rule.deleted", "column_rule.voided"] {
            assert!(DECISION_KINDS.contains(&k), "{k}");
        }
        for k in ["column_rule.disabled", "column_rule.deleted", "column_rule.voided"] {
            assert!(stop_class(k, None) && stop_class(k, Some("fence")), "{k}");
        }
        assert!(!stop_class("column_rule.approved", None));
        assert!(!stop_class("column_rule.started", None) && !stop_class("column_rule", None), "no other kind of the family is a stop");
    }

    /// V4-1 (IKE-411, 11.4): the three check list kinds are decisions; a removal and the fence's void are stop class, the approval opens.
    #[test]
    fn the_check_list_kinds_are_decision_kinds_and_only_the_approval_is_not_stop_class() {
        for k in ["check_list.approved", "check_list.removed", "check_list.voided"] {
            assert!(DECISION_KINDS.contains(&k), "{k}");
        }
        assert!(stop_class("check_list.removed", None) && stop_class("check_list.voided", Some("fence")));
        assert!(!stop_class("check_list.approved", None));
    }

    /// V2-1 (IKE-336, 12.8): the six agent definition kinds are decisions; a save (a narrowing or a stored-only change), pause, terminate and delete
    /// close, so they are stop class; becoming available and a widening open (an unusable key refuses them).
    #[test]
    fn the_agent_def_kinds_are_decision_kinds_and_only_available_and_widened_are_not_stop_class() {
        for k in ["agent_def.saved", "agent_def.widened", "agent_def.available", "agent_def.paused", "agent_def.terminated", "agent_def.deleted", "agent_def.run"] {
            assert!(DECISION_KINDS.contains(&k), "{k}");
        }
        for k in ["agent_def.saved", "agent_def.paused", "agent_def.terminated", "agent_def.deleted"] {
            assert!(stop_class(k, None) && stop_class(k, Some("abc")), "{k}");
        }
        // V2-2 (AC56): the row of a run that starts under a definition opens work, so it is not a stop
        assert!(!stop_class("agent_def.widened", None) && !stop_class("agent_def.available", None) && !stop_class("agent_def.run", None));
        assert!(!stop_class("agent_def.moved", None) && !stop_class("agent_def", None), "no other kind of the family is a stop");
    }

    /// V2-3 (IKE-339, 16.5, AC103): the four kinds of the Đội and the departments are decisions, and every one is a stop class: no change of them opens
    /// power, so an unusable key never refuses one. A later step that lets a record open power adds a kind that is not in `stop_class`; these four stay.
    #[test]
    fn the_team_and_department_kinds_are_decision_kinds_and_all_four_are_stop_class() {
        for k in ["team.saved", "team.deleted", "department.saved", "department.deleted"] {
            assert!(DECISION_KINDS.contains(&k), "{k}");
            assert!(stop_class(k, None) && stop_class(k, Some("abc")), "{k}");
        }
        assert!(!stop_class("team.widened", None) && !stop_class("team", None) && !stop_class("department.approved", None), "no other kind of the families is a stop");
    }

    /// V2-4 (IKE-340, 18.6, AC143): the two kinds of the workflow use are decisions of the closing class: a use only narrows a start a person can make
    /// without it, so an unusable key never refuses a change. A later step that lets a use open power adds a new kind that is not a stop.
    #[test]
    fn the_workflow_use_kinds_are_decision_kinds_and_both_are_stop_class() {
        for k in ["workflow_use.saved", "workflow_use.deleted"] {
            assert!(DECISION_KINDS.contains(&k), "{k}");
            assert!(stop_class(k, None) && stop_class(k, Some("abc")), "{k}");
        }
        assert!(!stop_class("workflow_use.run", None) && !stop_class("workflow_use", None), "no other kind of the family is a stop");
    }

    #[test]
    fn a_clean_chain_is_ok_and_an_empty_one_too() {
        let k = key(1);
        let rows = chain(&k, &["key.created", "item.created", "item.moved"]);
        let v = verify(&rows, &[], &KeyState::Usable(k.clone()));
        assert_eq!((v.status, v.rows, v.unchained, v.first_bad), (AuditStatus::Ok, 3, 0, None));
        let v = verify(&[], &[], &KeyState::NoStore);
        assert_eq!((v.status, v.rows), (AuditStatus::Ok, 0));
    }

    #[test]
    fn the_lowest_broken_row_is_reported_with_the_first_rule_that_fails() {
        let k = key(1);
        let mut rows = chain(&k, &["key.created", "item.created", "item.moved", "item.moved"]);
        rows[3].actor = "x".into();
        rows[2].target_id = "wi-2".into();
        let v = verify(&rows, &[], &KeyState::Usable(k));
        assert_eq!((v.status, v.first_bad, v.why), (AuditStatus::Broken, Some(3), Some("link")));
    }

    #[test]
    fn a_key_that_cannot_be_used_leaves_the_keyed_rows_unverified_and_never_ok() {
        let k = key(1);
        let rows = chain(&k, &["key.created", "item.created"]);
        for (state, why) in [(KeyState::Unavailable, "key_unavailable"), (KeyState::Lost, "key_lost"), (KeyState::NoStore, "key_unavailable")] {
            let v = verify(&rows, &[], &state);
            assert_eq!((v.status, v.first_bad), (AuditStatus::CannotVerify, None));
            assert_eq!(v.ranges.iter().map(|r| (r.from, r.to, r.why.as_str())).collect::<Vec<_>>(), [(1, 2, why)]);
        }
    }

    #[test]
    fn an_edited_key_id_cannot_turn_a_break_into_cannot_verify() {
        let (k, other) = (key(1), key(2));
        let mut rows = chain(&k, &["key.created", "item.created"]);
        rows[1].key_id = Some(other.id().to_string());
        let v = verify(&rows, &[], &KeyState::Usable(k));
        assert_eq!((v.status, v.first_bad, v.why), (AuditStatus::Broken, Some(2), Some("key_id")));
    }

    #[test]
    fn a_marked_row_is_cannot_verify_and_a_marked_row_after_a_keyed_one_is_dropped() {
        let k = key(1);
        let a = row(1, START, "item.created", None, None, true);
        let b = row(2, &a.link, "item.moved", None, None, true);
        let v = verify(&[a.clone(), b.clone()], &[], &KeyState::NoStore);
        assert_eq!((v.status, v.unchained), (AuditStatus::CannotVerify, 2));
        assert_eq!(v.ranges.iter().map(|r| (r.from, r.to, r.why.as_str())).collect::<Vec<_>>(), [(1, 2, "no_key_store")]);
        // the same rows after a keyed one
        let first = row(1, START, "key.created", None, Some(&k), false);
        let m = row(2, &first.link, "item.moved", None, None, true);
        let v = verify(&[first, m], &[], &KeyState::Usable(k));
        assert_eq!((v.status, v.first_bad, v.why), (AuditStatus::Broken, Some(2), Some("key_store_dropped")));
    }

    #[test]
    fn an_unchained_row_outside_the_stop_class_or_of_a_key_kind_is_broken_and_a_stop_row_at_the_tail_is_cannot_verify() {
        let k = key(1);
        let first = row(1, START, "key.created", None, Some(&k), false);
        let approve = row(2, &first.link, "item.moved", None, None, false);
        assert_eq!(verify(&[first.clone(), approve], &[], &KeyState::Usable(k.clone())).why, Some("unchained_kind"));
        let renewed = row(2, &first.link, "key.renewed", None, None, true);
        assert_eq!(verify(&[first.clone(), renewed], &[], &KeyState::Usable(k.clone())).why, Some("unchained_kind"), "a marked key row splits nothing and is broken");
        let stop = row(2, &first.link, "item.cancelled", None, None, false);
        let v = verify(&[first, stop], &[], &KeyState::Usable(k));
        assert_eq!((v.status, v.unchained), (AuditStatus::CannotVerify, 1));
        assert_eq!(v.ranges.iter().map(|r| (r.from, r.to, r.why.as_str())).collect::<Vec<_>>(), [(2, 2, "unchained_tail")]);
    }

    #[test]
    fn the_tail_rule_and_a_forked_head_are_broken_and_a_head_of_a_removed_row_is_not() {
        let k = key(1);
        let rows = chain(&k, &["key.created", "item.created"]);
        let head = |num: i64, link: &str| Head { num, link: link.into() };
        let usable = KeyState::Usable(k);
        assert_eq!(verify(&rows, &[head(3, "x")], &usable).why, Some("tail_missing"));
        assert_eq!(verify(&rows, &[head(2, "x")], &usable).why, Some("fork"));
        assert_eq!(verify(&rows, &[head(2, &rows[1].link), head(1, &rows[0].link)], &usable).status, AuditStatus::Ok);
        let v = verify(&rows[1..], &[head(1, "gone")], &usable);
        assert_eq!(v.why, Some("start"), "a lowest row above 1 with no checkpoint is a bad start");
    }

    #[test]
    fn the_flag_is_true_only_with_no_reason() {
        use crate::host_proto::msg::SandboxSet;
        let st = |off: bool, widened: Vec<String>| SandboxState { set: SandboxSet { off, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: None, read_extra: None }, defaults: vec![], missing: None, dropped: vec![], read_builtin: vec![], read_dropped: vec![], widened_by: widened };
        let fenced = crate::host::runtime::claude::sandbox::fences(&st(false, vec![]));
        let f = flag(&st(false, vec![]), false, "keychain");
        assert_eq!((f.tamper_evident, f.reasons.is_empty()), (fenced, fenced), "{f:?}");
        let f = flag(&st(false, vec!["/x".into()]), false, "keychain");
        assert!(!f.tamper_evident && f.reasons.contains(&"fence_widened".to_string()));
        let f = flag(&st(false, vec![]), false, "none");
        assert!(!f.tamper_evident && f.reasons.contains(&"no_key_store".to_string()) && f.key_kind == "none");
        let f = flag(&st(false, vec![]), true, "keychain");
        assert!(!f.tamper_evident && f.reasons[0] == "no_fence_on_this_os", "{f:?}");
        let f = flag(&st(true, vec![]), false, "keychain");
        assert_eq!(f.reasons, ["not_fenced"]);
        // 9.6: the two reasons are independent, so a Windows host that does not fence says both
        let f = flag(&st(true, vec![]), true, "keychain");
        assert_eq!(f.reasons, ["no_fence_on_this_os", "not_fenced"]);
    }

    #[test]
    fn the_refusal_names_the_cause_and_the_remedy_in_both_languages() {
        for (why, vi, en) in [(Refusal::Locked, "khóa", "locked"), (Refusal::Gone, "Đăng nhập", "Log in"), (Refusal::MacRecord, "máy Mac", "Mac"), (Refusal::Damaged, "hỏng", "damaged")] {
            let (v, e) = why.texts();
            assert!(v.contains(vi) && e.contains(en) && v != e, "{why:?}");
            for t in [v, e] {
                assert!(!t.contains('/') && !t.contains("audit:") && !t.contains("secrets.mode") && !t.contains("login.keychain"), "no path, name or switch in {t}");
            }
        }
        assert!(Refusal::Locked.texts().1.contains("Thử lại") && Refusal::Gone.texts().0.contains("Thử lại") && !Refusal::MacRecord.texts().0.contains("Thử lại"), "the Mac record has no remedy");
        let (v, e) = Refusal::Damaged.texts();
        assert!(v.contains("Keychain Access") && e.contains("Keychain Access") && !v.contains("Thử lại") && !e.contains("Thử lại"), "the way out is the Keychain Access app");
    }

    use super::scan::{production_all as sources, table_problems};

    /// V3-6, 4F.9 D4: the read of a run's record. After a mark decisions are refused and monitors stop, which a record must never cause.
    #[test]
    fn a_records_read_of_the_key_marks_nothing_obeys_a_mark_and_asks_only_with_a_keyed_row() {
        let dir = std::env::temp_dir().join(format!("ikaudit-peek-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let store = Store::open(&dir).unwrap();
        let mem = MemKeys::new();
        let keeper = || {
            let k = Keeper::new(&dir, "h");
            k.set_source(KeySource::Mem(mem.clone()));
            k
        };
        assert_eq!(keeper().peek(&store), Ok(None));
        assert!(mem.calls().is_empty(), "no keyed row, no read");
        let first = keeper();
        first.signer(&store, Class::Refused).ok().unwrap();
        assert!(store.audit_has_keyed().unwrap());
        let value = mem.value(&chain_key_name(&dir)).unwrap();
        let calls = mem.calls().len();
        assert_eq!(first.peek(&store), Ok(Some(value.clone())), "from memory");
        assert_eq!(mem.calls().len(), calls);

        let fresh = keeper();
        mem.answer(KeyMode::Locked);
        assert!(fresh.peek(&store).is_err());
        mem.answer(KeyMode::Usable);
        assert_eq!(fresh.peek(&store), Ok(Some(value)), "no mark was set, and nothing is kept");
        assert_eq!(mem.calls().len(), calls + 2);

        let marked = keeper();
        mem.answer(KeyMode::Locked);
        assert!(marked.signer(&store, Class::Refused).is_err());
        mem.answer(KeyMode::Usable);
        let calls = mem.calls().len();
        assert_eq!(marked.peek(&store).map_err(|e| e.cause), Err(Cause::Unavailable));
        assert_eq!(mem.calls().len(), calls, "a mark that is there is obeyed");

        #[cfg(not(windows))]
        {
            std::fs::write(dir.join(crate::keychain::FILE_MODE), b"file\n").unwrap();
            assert_eq!(marked.peek(&store), Ok(None), "with the switch on, a mark ends no record");
            mem.answer(KeyMode::Locked);
            assert_eq!(fresh.peek(&store), Ok(None), "with the switch on, a call that fails ends none either");
            mem.answer(KeyMode::Usable);
            let c = rusqlite::Connection::open(dir.join("host.db")).unwrap();
            c.execute_batch("ALTER TABLE audit_log RENAME TO audit_away").unwrap();
            assert!(fresh.peek(&store).is_err(), "an error of the event store is one all the same");
            c.execute_batch("ALTER TABLE audit_away RENAME TO audit_log").unwrap();
            std::fs::remove_file(dir.join(crate::keychain::FILE_MODE)).unwrap();
            mem.answer(KeyMode::Locked);
            assert!(fresh.peek(&store).is_err(), "with the switch off, as before");
            mem.answer(KeyMode::Usable);
        }

        let none = keeper();
        none.set_source(KeySource::NoStore);
        assert_eq!(none.peek(&store), Ok(None), "no key store for the chain: nothing to filter");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_the_audit_module_calls_chain_key() {
        for name in ["chain_key_get(", "chain_key_set(", "chain_key_peek("] {
            let at: Vec<String> = sources().into_iter().filter(|(p, s)| s.contains(name) && !p.starts_with("keychain")).map(|(p, _)| p).collect();
            assert_eq!(at, ["host/audit.rs"], "{name}");
        }
    }

    /// The statements on the audit table in the code that ships: one insert, one delete, no update, no other way to change a row.
    #[test]
    fn the_audit_table_has_one_insert_one_delete_and_no_update() {
        assert_eq!(table_problems(&sources()), Vec::<String>::new());
    }

    /// The scan reads a file past a `mod x;` line: a statement planted after one is seen (the first version cut the file at such a line and never read
    /// the rest of `host/tasks.rs`), and the body of an inline test block is not.
    #[test]
    fn the_scans_read_past_a_declared_test_module_and_skip_an_inline_one() {
        use super::scan::production;
        let planted = "#[cfg(test)]\nmod items_tests;\n#[cfg(test)]\nmod audit_tests;\nfn evil(c: &Connection) {\n    c.execute(\"INSERT INTO audit_log (num) VALUES (1)\", []);\n    chain_key_get(d, n);\n}\n";
        let mut all = sources();
        all.push(("host/tasks.rs".into(), production(planted)));
        let bad = table_problems(&all);
        assert!(bad.iter().any(|b| b.contains("INTO audit_log")), "{bad:?}");
        assert!(production(planted).contains("chain_key_get("), "the code after `mod x;` is kept");
        let inline = "fn real() {}\n#[cfg(test)]\nmod tests {\n    fn t() { \"INSERT INTO audit_log\"; }\n}\nfn after() { \"kept\"; }\n";
        let kept = production(inline);
        assert!(!kept.contains("audit_log") && kept.contains("real()") && kept.contains("after()"), "{kept}");
    }

    #[test]
    fn only_keychain_calls_wincred() {
        let at: Vec<String> = sources().into_iter().filter(|(p, s)| s.contains(&["wincred", "::"].concat()) && !p.starts_with("keychain")).map(|(p, _)| p).collect();
        assert!(at.is_empty(), "{at:?}");
    }

    #[test]
    fn the_four_monitor_callers_reach_the_key_store_through_get_set_and_delete_only() {
        let monitor = sources().into_iter().find(|(p, _)| p == "monitor.rs").unwrap().1;
        for line in monitor.lines().filter(|l| l.contains("keychain::")) {
            assert!(["keychain::get(", "keychain::set(", "keychain::delete("].iter().any(|c| line.contains(c)), "{line}");
        }
    }
}

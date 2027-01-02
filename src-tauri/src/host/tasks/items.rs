//! The Việc on the host (IKE-305, docs/v1-work-item-spec.md section 8.5): its commands, who may write its status, and the checks that keep a
//! start of work from a Việc that is parked, closed or without a repo.
//!
//! Three rules hold here and are held by scan tests:
//! - G4: `item_close_by` is the one function that passes `Done` to the status write, and it accepts only the Desktop (with the fingerprint of the
//!   key that proved the connection) or a paired phone. It has two non-test callers: the `item.close` arm of `server.rs` and the close of the
//!   phone page (`phone_web.rs`).
//! - G5: the status is written by `Store::item_status_write` only, with the decider in the same statement.
//! - G6: a move to Xong or Đã hủy waits while a lần chạy of the Việc is going; a start of a Lượt giao of a Việc in Chờ xếp, Xong or Đã hủy, or
//!   with no repo, is refused (`item_start_refusal`, called from `startable` and the early checks of the steps).
//!
//! A Việc's text (title, description, criteria, labels, assignee, reason, source) is data: it reaches no event, log line or error, and no prompt
//! the host builds. Since V1-5 the Desktop may put it in the prompt of a Lượt giao or a run it gives (inside a data frame, built by the Desktop
//! from `item.get`): the host passes it on as the task's text and builds nothing from it.
use super::checks::{CHECKS_MAX, NAME_MAX};
use super::*;
use crate::host::audit::Class;
use std::collections::BTreeSet;
use crate::host::store::{clean_url, ItemChange, ItemGate, Linked, NewItem, StatusWrite, TargetOff};
use crate::host_proto::CheckUnmet;
use crate::lang::tr;
use serde::Serialize;
use std::path::Path;

/// Who asks for a change of a Việc, as the host knows it from the connection and never from what the client says. The fields are private:
/// the only way to make a Desktop is `from_proven_key` (one non-test caller, in `server.rs`), so no other host code can build one.
pub struct ItemDecider {
    by: String,
    id: String,
}

impl ItemDecider {
    /// The Desktop, with the fingerprint of the key its connection proved.
    pub(in crate::host) fn from_proven_key(public_key: &str) -> ItemDecider {
        ItemDecider { by: CLIENT_DESKTOP.into(), id: fingerprint(public_key) }
    }

    /// A paired phone, by the id of the device whose token the phone page checked (`phone_device_use`), never its name. `item_check` accepts it
    /// only while that id is a row of `phone_devices`. One non-test caller: the phone page (`phone_web.rs`), whose decider this is for every kind.
    pub(super) fn phone(device_id: &str) -> ItemDecider {
        ItemDecider { by: format!("phone:{device_id}"), id: device_id.into() }
    }

    /// Any decider, to test the refusals.
    #[cfg(test)]
    pub(in crate::host) fn raw(by: &str, id: &str) -> ItemDecider {
        ItemDecider { by: by.into(), id: id.into() }
    }

    pub fn by(&self) -> &str {
        &self.by
    }

    pub fn id(&self) -> &str {
        &self.id
    }
}

/// The fingerprint of a Desktop key: the SHA-256 of its public key as text, 64 lowercase hex. A digest of a public key is not a secret, and it
/// is the same at every host start.
fn fingerprint(public_key: &str) -> String {
    super::api::sha256_hex(public_key)
}

/// A Desktop key that is accepted now, made in `dir` for a test: the decider of what a proven connection would send.
#[cfg(test)]
pub(super) fn test_desktop(dir: &Path) -> ItemDecider {
    let key = crate::host_proto::proof::DesktopKey::ensure(dir, "local").unwrap();
    crate::host::desktops::register_first(dir, &key.public(), "test").unwrap();
    ItemDecider::from_proven_key(&key.public())
}

const TITLE_MAX: usize = 200;
const TEXT_MAX: usize = 16 * 1024;
const LABELS_MAX: usize = 20;
const LABEL_MAX: usize = 40;
const REASON_MAX: usize = 200;
const TRACKER_MAX: usize = 32;
const KEY_MAX: usize = 64;
const ID_MAX: usize = 64;

fn invalid(vi: &str, en: &str) -> ErrorBody {
    err(ErrorCode::InvalidArgs, tr(vi, en))
}

fn changed() -> ErrorBody {
    err(ErrorCode::Exists, tr("Việc đã đổi; hãy xem lại", "the Việc changed; look again"))
}

fn still_going() -> ErrorBody {
    err(ErrorCode::Exists, tr("dừng Lượt giao trước", "stop the run of the Lượt giao first"))
}

fn no_viec() -> ErrorBody {
    err(ErrorCode::NotFound, tr("không có Việc này", "no such Việc"))
}

/// The words a check's state has in `check.unmet`, each with what the owner reads.
pub(super) const UNMET_STATES: [(&str, &str, &str); 10] = [
    ("never", "Chưa chạy", "Not started"),
    ("waiting", "Chờ chạy", "Queued"),
    ("running", "Đang chạy", "Running"),
    ("passed", "Đạt", "Pass"),
    ("failed", "Không đạt", "Fail"),
    ("timeout", "Quá giờ", "Timed out"),
    ("stopped", "Đã dừng", "Stopped"),
    ("lost", "Mất liên lạc", "Lost"),
    ("refused", "Không chạy", "Did not run"),
    ("stale", "Cũ", "Out of date"),
];

/// What the owner reads for a check's state; a state with no word of its own reads as it is.
pub(super) fn state_word(state: &str, vi: bool) -> &str {
    UNMET_STATES.iter().find(|s| s.0 == state).map_or(state, |s| if vi { s.1 } else { s.2 })
}

/// The refusal of "Xong" for checks that do not pass. A list that cannot be read has the empty name.
fn unmet_refused(key: &str, unmet: &[CheckUnmet]) -> ErrorBody {
    let names = |vi: bool| {
        let one = |u: &CheckUnmet| {
            let name = match u.name.as_str() {
                "" if vi => "danh sách kiểm tra",
                "" => "check list",
                name => name,
            };
            format!("{name} ({})", state_word(&u.state, vi))
        };
        unmet.iter().map(one).collect::<Vec<_>>().join(", ")
    };
    err(ErrorCode::GateRequired, tr(format!("Chưa đóng được {key}. Kiểm tra chưa đạt: {}.", names(true)), format!("{key} is not closed. Checks not passed: {}.", names(false))))
}

/// A delete of an Đội or a use that a Việc's typed assignee still names (V2-5, Q24): the one text both delete commands answer.
pub(super) fn still_assigned() -> ErrorBody {
    err(ErrorCode::Exists, tr("còn Việc giao cho mục này; hãy gỡ người nhận của các Việc đó trước", "a Việc is still assigned to this; clear its assignee first"))
}

/// The words of a typed assignee that is not to be set (V2-5, 19.3): a record that is not there is `NotFound`, one that is there and cannot be used is
/// `InvalidArgs`. They name the kind and no id, name or state.
fn target_off(off: TargetOff) -> ErrorBody {
    match off {
        TargetOff::NoAgent => err(ErrorCode::NotFound, tr("không có agent này", "there is no such agent")),
        TargetOff::AgentOff => invalid("agent chưa Sẵn sàng; hãy chọn agent khác", "this agent is not available; choose another"),
        TargetOff::NoTeam => err(ErrorCode::NotFound, tr("không có Đội này", "there is no such Đội")),
        TargetOff::NoUse => err(ErrorCode::NotFound, tr("không có cách dùng quy trình này", "there is no such use")),
        TargetOff::UseOff => invalid("quy trình của cách dùng này không còn dùng được", "the workflow of this use cannot be used"),
    }
}

/// A store error of a write that holds a typed assignee: one of the five fixed texts of `TargetOff` read back by equality, else the store's own.
fn write_error(e: String) -> ErrorBody {
    TargetOff::from_text(&e).map_or_else(|| from_store(e), target_off)
}

fn target_shape(t: &AssigneeRef) -> Result<AssigneeRef, ErrorBody> {
    if t.shape() {
        Ok(t.clone())
    } else {
        Err(invalid("người nhận có kiểu không đúng dạng", "the typed assignee is not well formed"))
    }
}

fn both_set() -> ErrorBody {
    invalid("đặt người nhận bằng tên hoặc bằng mục có kiểu, không cùng lúc", "set the assignee as a name or as a typed target, not both")
}

fn not_allowed() -> ErrorBody {
    invalid("Việc không đi từ trạng thái này sang trạng thái kia được", "a Việc cannot move from this status to that one")
}

/// The event kind of a move, or `None` for a pair that is not a row of table A of V0-4 that a person causes: A2, A3, A4, A5, A11, A6 (the close
/// only), A7 and A8. Of the 36 pairs of statuses, 14 are moves.
fn move_kind(from: ItemStatus, to: ItemStatus) -> Option<&'static str> {
    use ItemStatus::*;
    match (from, to) {
        (Backlog, Todo) | (Todo, Doing) | (Doing, Review) | (Review, Doing) | (Review, Todo) | (Doing, Todo) | (Doing, Done) | (Review, Done) => Some("item.moved"),
        (Backlog | Todo | Doing | Review, Cancelled) => Some("item.cancelled"),
        (Done | Cancelled, Todo) => Some("item.reopened"),
        _ => None,
    }
}

/// A line of plain text: no control character, 1 to `max` characters once trimmed.
fn line(s: &str, max: usize, vi: &str, en: &str) -> Result<String, ErrorBody> {
    let t = s.trim();
    if t.is_empty() || t.chars().count() > max || t.chars().any(char::is_control) {
        return Err(invalid(vi, en));
    }
    Ok(t.to_string())
}

/// A long text: up to 16 KiB, a line break and a tab allowed, no other control character.
fn text(s: &str, vi: &str, en: &str) -> Result<String, ErrorBody> {
    if s.len() > TEXT_MAX || s.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t')) {
        return Err(invalid(vi, en));
    }
    Ok(s.to_string())
}

fn title(s: &str) -> Result<String, ErrorBody> {
    line(s, TITLE_MAX, "tiêu đề của Việc dài 1 đến 200 ký tự, không có ký tự điều khiển", "the title of a Việc is 1 to 200 characters with no control character")
}

fn priority(p: u8) -> Result<u8, ErrorBody> {
    if p > 4 {
        return Err(invalid("độ ưu tiên là từ 0 đến 4", "priority is 0 to 4"));
    }
    Ok(p)
}

fn labels(l: &[String]) -> Result<Vec<String>, ErrorBody> {
    if l.len() > LABELS_MAX {
        return Err(invalid("một Việc có tối đa 20 nhãn", "a Việc has at most 20 labels"));
    }
    l.iter().map(|x| line(x, LABEL_MAX, "mỗi nhãn dài 1 đến 40 ký tự", "each label is 1 to 40 characters")).collect()
}

pub(super) fn id_ok(id: &str) -> Result<(), ErrorBody> {
    if id.is_empty() || id.len() > ID_MAX {
        return Err(invalid("mã không hợp lệ", "not a valid id"));
    }
    Ok(())
}

/// A source: a tracker (one plain word), a key and an optional link cleaned by `clean_url`. A link that cannot be cleaned is refused as a whole;
/// no error text holds it.
fn source(s: &ItemSource) -> Result<ItemSource, ErrorBody> {
    let tracker_ok = !s.tracker.is_empty() && s.tracker.chars().count() <= TRACKER_MAX && s.tracker.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    let key_ok = !s.key.is_empty() && s.key.chars().count() <= KEY_MAX && !s.key.chars().any(|c| c.is_control() || c.is_whitespace());
    if !tracker_ok || !key_ok {
        return Err(invalid("nguồn gồm một từ tên tracker và một khóa không có khoảng trắng", "a source is one plain word for the tracker and a key with no space"));
    }
    let url = match &s.url {
        None => None,
        Some(u) => Some(clean_url(u).ok_or_else(|| invalid("liên kết nguồn không dùng được: chỉ nhận http hoặc https, hãy bỏ dấu @, phần sau ? hoặc #, và các ký tự lạ rồi thử lại", "the source link cannot be used: only http or https; remove any @, the part after ? or #, and unusual characters, then try again"))?),
    };
    Ok(ItemSource { tracker: s.tracker.clone(), key: s.key.clone(), url })
}

/// A repo: an absolute folder inside a git repository, stored as the main worktree's path (two worktrees of one repo give one path).
pub(super) fn repo(path: &str) -> Result<String, ErrorBody> {
    let p = Path::new(path);
    if !crate::host::repoid::path_ok(path) {
        return Err(invalid("repo là đường dẫn tuyệt đối của một thư mục", "a repo is the absolute path of a folder"));
    }
    crate::host::repoid::main_worktree(p).ok_or_else(|| invalid("thư mục này không nằm trong một repo git", "this folder is not inside a git repo"))
}

fn without_text(mut i: WorkItem) -> WorkItem {
    i.description = String::new();
    i.criteria = String::new();
    i
}

/// Tests: a function that runs between the pre-check of a typed assignee and the write that checks it again (V2-5, AC161). Nothing else is kept.
#[cfg(test)]
#[derive(Default)]
pub(super) struct ItemsState {
    after_check: Mutex<Option<Arc<dyn Fn() + Send + Sync>>>,
}

#[cfg(test)]
impl ItemsState {
    pub(super) fn set_after_check(&self, f: Option<Arc<dyn Fn() + Send + Sync>>) {
        *self.after_check.lock().unwrap_or_else(|e| e.into_inner()) = f;
    }

    fn run_after_check(&self) {
        let f = self.after_check.lock().unwrap_or_else(|e| e.into_inner()).clone();
        if let Some(f) = f {
            f();
        }
    }
}

/// A page of a list is held to what one answer can always carry (a frame is at most 1 MiB; a repo path is up to 4096 bytes and labels about 3 KB).
pub(super) const PAGE_BYTES: usize = 512 * 1024;

/// What the JSON around a list of rows takes: the two brackets of the array and the object that holds it (`{"cards":[...],"next":"..."}`).
const WRAP_BYTES: usize = 2 + 126;

/// The rows of a page up to `max` bytes as they go on the wire (at least one), and whether the page was cut: the next page then goes on after
/// the last row kept. The array counts as it is written: each row and its comma (one more than the commas, to be safe) and a 128-byte allowance
/// for the wrapper. So the rows and their separators stay within `max`, and the answer does too, except one row alone that is over, or a wrapper
/// with a long field (an audit page's `flag`, the Response envelope) that may pass by a little: the 1 MiB frame still holds.
pub(super) fn cut_page<T: Serialize>(items: Vec<T>, max: usize) -> (Vec<T>, bool) {
    let (mut used, mut out) = (WRAP_BYTES, Vec::with_capacity(items.len()));
    for i in items {
        let size = serde_json::to_vec(&i).map_or(0, |v| v.len()) + 1;
        if !out.is_empty() && used + size > max {
            return (out, true);
        }
        used += size;
        out.push(i);
    }
    (out, false)
}

impl Tasks {
    /// `label_each` for one Việc.
    fn labelled(&self, mut i: WorkItem) -> WorkItem {
        self.label_each(std::iter::once(&mut i));
        i
    }

    /// What an answer of Việc adds to the stored row, for a page whatever shape its Việc sit in (a list, a card). The repo id is computed on read from the
    /// repo (a few file reads): one for each distinct repo of the page. The typed assignee is what the store finds now, each distinct target read once,
    /// in one hold of the store's connection (V2-5, 20.6). Never inside the store's mutex, and never while the start lock is held.
    pub(super) fn label_each<'a>(&self, items: impl Iterator<Item = &'a mut WorkItem>) {
        let mut items: Vec<&mut WorkItem> = items.collect();
        let mut seen: std::collections::HashMap<String, Option<String>> = std::collections::HashMap::new();
        for i in items.iter_mut() {
            i.repo_id = i.repo.as_ref().and_then(|p| seen.entry(p.clone()).or_insert_with(|| crate::host::repoid::repo_id(Path::new(p))).clone());
        }
        let key = |i: &WorkItem| i.assignee_target.as_ref().and_then(|t| Some((t.kind?.as_str().to_string(), t.id.clone()?)));
        let pairs: BTreeSet<(String, String)> = items.iter().filter_map(|i| key(i)).collect();
        if pairs.is_empty() {
            return;
        }
        let now = self.store.assignee_now(&pairs);
        for i in items.iter_mut() {
            if let Some(n) = key(i).and_then(|k| now.get(&k)) {
                i.assignee_target = Some(n.clone());
            }
        }
    }

    /// What a Việc is given to, as words (kind, id, state), for the bot's read: found by `label_each`, as for every answer.
    pub(super) fn bot_given_to(&self, item: &mut WorkItem) -> Option<(&'static str, String, &'static str)> {
        self.label_each(std::iter::once(&mut *item));
        let n = item.assignee_target.take()?;
        let state = match () {
            _ if n.unreadable => "unreadable",
            _ if n.missing => "missing",
            _ if n.workflow_missing => "workflow_missing",
            _ => n.state.map_or("ok", |s| s.as_str()),
        };
        Some((n.kind.map_or("unreadable", |k| k.as_str()), n.id.unwrap_or_default(), state))
    }

    /// Who may change a Việc. The Desktop passes only when its id is the fingerprint of a key `desktops.json` lists as accepted now (a key
    /// removed since the connection proved it loses its right at the next command); `phone:<id>` passes only where `phone` is true, and only
    /// when `<id>` is the id in `by` and is a device paired now. Everything else is refused: a rule, an extension, a plan, the chat, an API
    /// token, the engine, the orchestrator, a monitor, the host itself, `phone:<name>` and an empty `by`.
    pub(super) fn item_check(&self, by: &ItemDecider, phone: bool) -> Result<(), ErrorBody> {
        let refuse = || err(ErrorCode::Forbidden, tr("chỉ Desktop đã được chấp nhận mới được thay đổi Việc", "only an accepted Desktop may change a Việc"));
        if by.by == CLIENT_DESKTOP {
            let accepted = self.desktop_accepted(&by.id).unwrap_or(false);
            return if accepted { Ok(()) } else { Err(refuse()) };
        }
        if phone
            && let Some(device) = by.by.strip_prefix("phone:")
            && !device.is_empty()
            && device == by.id
            && self.store.item_device_paired(device).map_err(from_store)?
        {
            return Ok(());
        }
        Err(refuse())
    }

    /// Whether the key with this fingerprint is accepted now. An error: the list cannot be read.
    pub(super) fn desktop_accepted(&self, id: &str) -> Result<bool, String> {
        crate::host::desktops::load(self.store.dir()).map(|l| l.iter().any(|k| k.accepted && fingerprint(&k.public_key) == id))
    }

    /// The event of a Việc, written after the store as a notice. It holds ids and statuses, never a text of the Việc; `corr` is the Việc id.
    pub(super) fn item_event(&self, kind: &str, item: &str, data: Value) {
        let _ = self.item_event_caused(kind, item, data, None);
    }

    /// `item_event` with a `cause` (V1-8: the `item.linked` a column rule's start writes names the move that caused it) and the id of the line
    /// written, `None` when the log failed. A `cause` that is not an id is left out, as the log does.
    pub(super) fn item_event_caused(&self, kind: &str, item: &str, data: Value, cause: Option<&str>) -> Option<String> {
        self.log.append_id(None, kind, data, Some(item), cause).ok()
    }

    /// The event of a move, and its id: what a start that this move causes names as its `cause`. `None` when the log failed (D9: no cause is invented).
    fn item_moved(&self, kind: &str, from: ItemStatus, item: &WorkItem) -> Option<String> {
        let mut data = json!({ "item": item.id, "from": from, "rev": item.rev, "decidedBy": item.decided_by });
        if kind == "item.moved" {
            data["to"] = json!(item.status);
        }
        self.item_event_caused(kind, &item.id, data, None)
    }

    pub fn item_create(&self, a: &ItemCreate, by: &ItemDecider) -> Result<WorkItem, ErrorBody> {
        self.item_check(by, false)?;
        let status = match a.status {
            None | Some(ItemStatus::Backlog) => ItemStatus::Backlog,
            Some(ItemStatus::Todo) => ItemStatus::Todo,
            Some(_) => return Err(invalid("một Việc mới ở Chờ xếp hoặc Chưa giao", "a new Việc is in Chờ xếp or Chưa giao")),
        };
        if a.assignee_target.is_some() && a.assignee.is_some() {
            return Err(both_set());
        }
        let target = a.assignee_target.as_ref().map(target_shape).transpose()?;
        if let Some(p) = &a.parent {
            id_ok(p)?;
        }
        let new = NewItem {
            title: title(&a.title)?,
            item_type: a.item_type,
            description: text(&a.description, "mô tả quá dài hoặc có ký tự điều khiển", "the description is too long or has a control character")?,
            criteria: text(&a.criteria, "tiêu chí quá dài hoặc có ký tự điều khiển", "the criteria are too long or have a control character")?,
            status,
            parent: a.parent.clone(),
            priority: priority(a.priority.unwrap_or(0))?,
            labels: labels(&a.labels)?,
            assignee: a.assignee.as_deref().map(|x| line(x, ASSIGNEE_MAX, "người nhận dài 1 đến 80 ký tự", "the assignee is 1 to 80 characters")).transpose()?,
            source: a.source.as_ref().map(source).transpose()?,
            repo: a.repo.as_deref().map(repo).transpose()?,
            target,
        };
        // the check with no write comes before the key is asked; the store checks again in its transaction, which is the authority
        if let Some(t) = &new.target
            && let Some(off) = self.store.item_target_check(None, t).map_err(from_store)?
        {
            return Err(target_off(off));
        }
        #[cfg(test)]
        self.items.run_after_check();
        let s = self.audit_signer(Class::Refused)?;
        // the key store may have waited: a Desktop key removed meanwhile writes nothing
        self.item_check(by, false)?;
        let item = self.labelled(self.store.item_create(&new, by.by(), by.id(), &s).map_err(write_error)?);
        self.audit_flush(&s);
        self.item_event("item.created", &item.id, json!({ "item": item.id, "status": item.status, "rev": item.rev, "decidedBy": item.decided_by }));
        Ok(item)
    }

    pub fn item_get(&self, id: &str, by: &ItemDecider) -> Result<WorkItem, ErrorBody> {
        self.item_check(by, false)?;
        id_ok(id)?;
        self.store.item_get(id).map_err(from_store)?.map(|i| self.labelled(i)).ok_or_else(|| err(ErrorCode::NotFound, tr("không có Việc này", "no such Việc")))
    }

    /// A page of Việc, newest change first, without the description and the criteria (one answer is one frame; `item.get` has them). The limit
    /// is 50 when absent, at least 1 and at most 200; a page that would pass 512 KiB is cut, and the id to ask `before` from is given.
    pub fn item_page(&self, a: &ItemList, by: &ItemDecider) -> Result<(Vec<WorkItem>, Option<String>), ErrorBody> {
        self.item_check(by, false)?;
        let items = self.store.item_list(a.status, a.parent.as_deref(), a.limit.unwrap_or(50).clamp(1, 200), a.before.as_deref()).map_err(from_store)?;
        let mut items: Vec<WorkItem> = items.into_iter().map(without_text).collect();
        self.label_each(items.iter_mut());
        let (items, cut) = cut_page(items, PAGE_BYTES);
        let next = if cut { items.last().map(|l| l.id.clone()) } else { None };
        Ok((items, next))
    }

    /// `item_page` without the cursor.
    #[cfg(test)]
    pub fn item_list(&self, a: &ItemList, by: &ItemDecider) -> Result<Vec<WorkItem>, ErrorBody> {
        self.item_page(a, by).map(|p| p.0)
    }

    /// What an edit asks, checked, and the names of the fields it changes (never their values).
    fn edit_change(a: &ItemEdit) -> Result<(ItemChange, Vec<&'static str>), ErrorBody> {
        let mut ch = ItemChange::default();
        let mut fields: Vec<&'static str> = Vec::new();
        let (mut parent, mut assignee, mut source_, mut repo_) = (false, false, false, false);
        for name in &a.clear {
            match name.as_str() {
                "parent" if a.parent.is_none() => (parent, ch.parent) = (true, Some(None)),
                "assignee" if a.assignee.is_none() => (assignee, ch.assignee) = (true, Some(None)),
                "source" if a.source.is_none() => (source_, ch.source) = (true, Some(None)),
                "repo" if a.repo.is_none() => (repo_, ch.repo) = (true, Some(None)),
                _ => return Err(invalid("chỉ xóa được parent, assignee, source hoặc repo, và không cùng lúc đặt giá trị", "only parent, assignee, source or repo can be cleared, and not while setting it")),
            }
        }
        // V2-5: the typed target and the text are not set together, and a clear of the text beside a target is the same two ways at once
        if let Some(t) = &a.assignee_target {
            if a.assignee.is_some() || ch.assignee.is_some() {
                return Err(both_set());
            }
            ch.target = Some(target_shape(t)?);
            assignee = true;
        }
        if let Some(t) = &a.title {
            ch.title = Some(title(t)?);
            fields.push("title");
        }
        if let Some(t) = a.item_type {
            ch.item_type = Some(t);
            fields.push("type");
        }
        if let Some(t) = &a.description {
            ch.description = Some(text(t, "mô tả quá dài hoặc có ký tự điều khiển", "the description is too long or has a control character")?);
            fields.push("description");
        }
        if let Some(t) = &a.criteria {
            ch.criteria = Some(text(t, "tiêu chí quá dài hoặc có ký tự điều khiển", "the criteria are too long or have a control character")?);
            fields.push("criteria");
        }
        if let Some(p) = &a.parent {
            id_ok(p)?;
            ch.parent = Some(Some(p.clone()));
            parent = true;
        }
        if let Some(p) = a.priority {
            ch.priority = Some(priority(p)?);
            fields.push("priority");
        }
        if let Some(l) = &a.labels {
            ch.labels = Some(labels(l)?);
            fields.push("labels");
        }
        if let Some(x) = &a.assignee {
            ch.assignee = Some(Some(line(x, ASSIGNEE_MAX, "người nhận dài 1 đến 80 ký tự", "the assignee is 1 to 80 characters")?));
            assignee = true;
        }
        if let Some(s) = &a.source {
            ch.source = Some(Some(source(s)?));
            source_ = true;
        }
        if let Some(r) = &a.repo {
            ch.repo = Some(Some(repo(r)?));
            repo_ = true;
        }
        for (touched, name) in [(parent, "parent"), (assignee, "assignee"), (source_, "source"), (repo_, "repo")] {
            if touched {
                fields.push(name);
            }
        }
        Ok((ch, fields))
    }

    /// Changes the fields given. Never the status or the revision. It takes the start lock for its check and its write, so a change of the repo
    /// cannot slip between the G6 check of a start and the lần chạy that start makes.
    pub fn item_edit(&self, a: &ItemEdit, by: &ItemDecider) -> Result<WorkItem, ErrorBody> {
        self.item_check(by, false)?;
        id_ok(&a.id)?;
        // a card of the bot assigns and does nothing else
        if a.card.is_some() && (a.assignee_target.is_none() || *a != ItemEdit { id: a.id.clone(), assignee_target: a.assignee_target.clone(), card: a.card.clone(), ..Default::default() }) {
            return Err(invalid("thẻ của bot chỉ giao Việc cho một mục, không đổi gì khác", "a card of the bot only assigns the Việc to a target and changes nothing else"));
        }
        let shown = a.card.as_ref().map(|c| &c.shown);
        let (ch, fields) = Self::edit_change(a)?;
        // a target the Việc holds already is not checked again (AC160); the store checks a new one again in its transaction
        if let Some(t) = &ch.target
            && let Some(off) = self.store.item_target_check(Some(&a.id), t).map_err(from_store)?
        {
            return Err(target_off(off));
        }
        #[cfg(test)]
        self.items.run_after_check();
        // an edit that sets or clears the repo is a decision (a change of where a start may work), and so is a card of the bot: they need the key
        let s = if ch.repo.is_some() || shown.is_some() { Some(self.audit_signer(Class::Refused)?) } else { None };
        let written = self.under_start_lock(by, false, || {
            let (written, removed) = self.store.item_edit(&a.id, &ch, by.by(), by.id(), s.as_ref(), shown).map_err(write_error)?;
            // the starts that waited are gone: their entries and their lines, before another start can be asked
            self.places_removed(&removed, "assignee");
            Ok(written)
        })?;
        let item = match written {
            StatusWrite::Written(item) => *item,
            StatusWrite::Changed => return Err(err(ErrorCode::Changed, tr("Việc đã đổi từ lúc bot đọc", "the Việc has changed since the bot read it"))),
            StatusWrite::Missing => return Err(err(ErrorCode::NotFound, tr("không có Việc này", "no such Việc"))),
        };
        if let Some(s) = &s {
            self.audit_flush(s);
        }
        let item = self.labelled(item);
        if !fields.is_empty() {
            self.item_event("item.edited", &item.id, json!({ "item": item.id, "fields": fields }));
        }
        Ok(item)
    }

    /// Runs `f` under the start lock, with the decider checked AGAIN once the lock is held: a start holds that lock across its spawn, so a Desktop
    /// key removed while this waited must not write.
    fn under_start_lock<T>(&self, by: &ItemDecider, phone: bool, f: impl FnOnce() -> Result<T, ErrorBody>) -> Result<T, ErrorBody> {
        let _start_lock = self.starting.lock().unwrap_or_else(|e| e.into_inner());
        self.item_check(by, phone)?;
        f()
    }

    /// Runs `write` (the one status write) under the start lock that `cancel_task` takes. A move to Xong or Đã hủy first checks that no lần chạy of
    /// the Việc is going (G6 1): none can start in between, as every start passes `startable` under the same lock.
    fn item_written(&self, id: &str, by: &ItemDecider, phone: bool, stops_work: bool, write: impl FnOnce() -> Result<StatusWrite, ErrorBody>) -> Result<WorkItem, ErrorBody> {
        self.under_start_lock(by, phone, || {
            if stops_work && self.store.item_going(id).map_err(from_store)? {
                return Err(still_going());
            }
            match write()? {
                StatusWrite::Written(item) => Ok(*item),
                StatusWrite::Changed => Err(changed()),
                StatusWrite::Missing => Err(no_viec()),
            }
        })
    }

    /// G4: the one function that writes Xong. It accepts the Desktop and a paired phone, and refuses every other decider. `seen`: the unmet
    /// checks the owner was shown when they chose to close anyway. It is the Desktop's alone, and only compared with what is unmet now.
    pub fn item_close_by(&self, id: &str, by: &ItemDecider, shown: ItemStatus, rev: u32, seen: Option<&[CheckUnmet]>) -> Result<WorkItem, ErrorBody> {
        self.item_check(by, true)?;
        id_ok(id)?;
        let kind = move_kind(shown, ItemStatus::Done).ok_or_else(not_allowed)?;
        if let Some(seen) = seen {
            if by.by != CLIENT_DESKTOP {
                return Err(err(ErrorCode::Forbidden, tr("chỉ đóng dù kiểm tra chưa đạt được trong ikeTerm", "closing over unmet checks is done in ikeTerm only")));
            }
            let known = |u: &CheckUnmet| u.name.chars().count() <= NAME_MAX && UNMET_STATES.iter().any(|s| s.0 == u.state);
            if seen.len() > CHECKS_MAX || !seen.iter().all(known) {
                return Err(invalid("danh sách kiểm tra gửi kèm lệnh đóng không hợp lệ", "the checks sent with the close are not valid"));
            }
        }
        // what can be refused at once is refused before anything is measured; each is looked at again under the start lock
        let now = self.store.item_get(id).map_err(from_store)?.ok_or_else(no_viec)?;
        if (now.status, now.rev) != (shown, rev) {
            return Err(changed());
        }
        if self.store.item_going(id).map_err(from_store)? {
            return Err(still_going());
        }
        // a host that runs no checks holds no close for them, so there is nothing to compare either
        let checks = !self.checks_off();
        // measured before the key and the start lock: it can take as long as a measurement takes
        let measured = self.item_unmet(id)?;
        #[cfg(test)]
        self.items.run_after_check();
        let unmet = measured.as_ref().map_or(&[][..], |m| &m.unmet.unmet);
        if !unmet.iter().all(|u| seen.unwrap_or_default().contains(u)) {
            return Err(unmet_refused(&now.key, unmet));
        }
        // what the audit rows hold is the host's own answer, never what the client sent
        let over = match &measured {
            Some(m) if !unmet.is_empty() => Some((unmet, m.unmet.list.as_ref().ok_or_else(|| err(ErrorCode::Internal, tr("không xác định được danh sách kiểm tra", "the check list is not known")))?)),
            _ => None,
        };
        let s = self.audit_signer(Class::Refused)?;
        let write = || {
            // the newest Lượt giao and the Việc's repo are compared by themselves: neither a link nor a new repo changes its `rev`
            let same = !checks || {
                let newest = self.store.item_newest_root(id).map_err(from_store)?.map(|(task, _)| task);
                newest.as_ref() == measured.as_ref().map(|m| &m.task)
                    && match &measured {
                        Some(m) => self.store.item_get(id).map_err(from_store)?.and_then(|i| i.repo) == m.repo && self.checks_same(&m.unmet)?,
                        None => true,
                    }
            };
            if !same {
                return Ok(StatusWrite::Changed);
            }
            self.store.item_status_write(id, shown, rev, ItemStatus::Done, kind, by.by(), by.id(), over, &s).map_err(from_store)
        };
        let item = self.labelled(self.item_written(id, by, true, true, write)?);
        self.audit_flush(&s);
        self.item_moved(kind, shown, &item);
        Ok(item)
    }

    /// A move that is not the close: its target has no Xong, so this path cannot write it. The Desktop only (A10 does not exist).
    pub fn item_move_by(&self, a: &ItemMove, by: &ItemDecider) -> Result<WorkItem, ErrorBody> {
        self.item_check(by, false)?;
        id_ok(&a.id)?;
        let to = ItemStatus::from(a.to);
        let kind = move_kind(a.shown_status, to).ok_or_else(not_allowed)?;
        let s = self.audit_signer(if to == ItemStatus::Cancelled { Class::Stop } else { Class::Refused })?;
        let item = self.labelled(self.item_written(&a.id, by, false, to == ItemStatus::Cancelled, || self.store.item_status_write(&a.id, a.shown_status, a.shown_rev, to, kind, by.by(), by.id(), None, &s).map_err(from_store))?);
        self.audit_flush(&s);
        let cause = self.item_moved(kind, a.shown_status, &item);
        // V1-8: the start a column rule makes for this move, on a thread of its own: the move is final and never waits for it (D7)
        self.column_trigger(&item, a.shown_rev, cause);
        Ok(item)
    }

    /// The blocked flag (A9), set and cleared by the Desktop: no revision and no status change, and the host sets it by no rule.
    pub fn item_block(&self, a: &ItemBlock, by: &ItemDecider) -> Result<WorkItem, ErrorBody> {
        self.item_check(by, false)?;
        id_ok(&a.id)?;
        let reason = match (a.blocked, a.reason.as_deref()) {
            (true, Some(r)) => Some(line(r, REASON_MAX, "lý do dài 1 đến 200 ký tự", "the reason is 1 to 200 characters")?),
            (true, None) => return Err(invalid("cần một lý do để đánh dấu bị chặn", "a reason is needed to mark a Việc blocked")),
            (false, _) => None,
        };
        let s = self.audit_signer(Class::Stop)?;
        self.item_check(by, false)?;
        let item = self.store.item_block(&a.id, a.blocked, reason.as_deref(), by.by(), by.id(), &s).map_err(from_store)?.map(|i| self.labelled(i)).ok_or_else(|| err(ErrorCode::NotFound, tr("không có Việc này", "no such Việc")))?;
        self.audit_flush(&s);
        self.item_event(if a.blocked { "item.blocked" } else { "item.unblocked" }, &item.id, json!({ "item": item.id }));
        Ok(item)
    }

    /// Links a root Lượt giao of this host to a Việc, under the start lock: the lock keeps a link from slipping a going lần chạy under a close
    /// that has just checked. Refused in exactly the statuses where a start is refused, and for a Việc with no repo.
    pub fn item_link(&self, a: &ItemLink, by: &ItemDecider) -> Result<WorkItem, ErrorBody> {
        self.item_check(by, false)?;
        id_ok(&a.item)?;
        id_ok(&a.task)?;
        let s = self.audit_signer(Class::Refused)?;
        let linked = self.under_start_lock(by, false, || self.store.item_link(&a.item, &a.task, by.by(), by.id(), &s).map_err(from_store))?;
        match linked {
            Linked::Done(item) => {
                self.audit_flush(&s);
                self.item_event("item.linked", &item.id, json!({ "item": item.id, "task": a.task }));
                Ok(self.labelled(*item))
            }
            Linked::NoTask => Err(err(ErrorCode::NotFound, tr("không có Lượt giao này", "no such Lượt giao"))),
            Linked::NotRoot => Err(invalid("chỉ Lượt giao gốc mới nối được với Việc, không phải một bước của kế hoạch hay quy trình", "only a root Lượt giao links to a Việc, not a step of a plan or a run")),
            Linked::Taken => Err(err(ErrorCode::Exists, tr("Lượt giao này đã nối với một Việc: gỡ nối trước", "this Lượt giao is linked to a Việc: unlink it first"))),
            Linked::NoItem => Err(err(ErrorCode::NotFound, tr("không có Việc này", "no such Việc"))),
            Linked::NoRepo => Err(invalid("Việc này chưa có repo: đặt repo trước", "this Việc has no repo: set the repo first")),
            Linked::Status(s) => Err(Self::item_status_refusal(s)),
        }
    }

    pub fn item_unlink(&self, a: &ItemUnlink, by: &ItemDecider) -> Result<(), ErrorBody> {
        self.item_check(by, false)?;
        id_ok(&a.task)?;
        let s = self.audit_signer(Class::Stop)?;
        self.item_check(by, false)?;
        let item = self.store.item_unlink(&a.task, by.by(), by.id(), &s).map_err(from_store)?.ok_or_else(|| err(ErrorCode::NotFound, tr("Lượt giao này không nối với Việc nào", "this Lượt giao is not linked to a Việc")))?;
        self.audit_flush(&s);
        self.item_event("item.unlinked", &item, json!({ "item": item, "task": a.task }));
        Ok(())
    }

    /// Why a start is refused for a Việc in this status; the status is one of Chờ xếp, Xong and Đã hủy.
    fn item_status_refusal(s: ItemStatus) -> ErrorBody {
        match s {
            ItemStatus::Backlog => invalid("Việc này đang ở Chờ xếp: chuyển sang Chưa giao trước", "this Việc is waiting in Chờ xếp: move it to Chưa giao first"),
            _ => invalid("Việc này đã đóng: mở lại trước", "this Việc is closed: reopen it first"),
        }
    }

    /// G6 (2) and (3): a start of the Lượt giao `task_id` is refused when its Việc (its own link, else its root's) is in Chờ xếp, Xong or Đã hủy,
    /// or has no repo. It answers an error code and a fixed message, never a text of the Việc. It stops no lần chạy that is going (G0), and it
    /// never takes the start lock: `startable` calls it with the lock held, and the early checks of the steps are answers without it.
    pub(super) fn item_start_refusal(&self, task_id: &str) -> Result<(), ErrorBody> {
        let Some(gate) = self.store.item_gate_of_task(task_id).map_err(from_store)? else { return Ok(()) };
        Self::gate_refusal(&gate)
    }

    /// Why a start is refused for a Việc in this state: the words of the link and of the start check, said once. The order is the link's
    /// (`Store::item_link`): no repo first, then the status, so one Việc gets the same words from every path.
    fn gate_refusal(gate: &ItemGate) -> Result<(), ErrorBody> {
        if !gate.has_repo {
            return Err(invalid("Việc này chưa có repo: đặt repo trước", "this Việc has no repo: set the repo first"));
        }
        if matches!(gate.status, ItemStatus::Backlog | ItemStatus::Done | ItemStatus::Cancelled) {
            return Err(Self::item_status_refusal(gate.status));
        }
        Ok(())
    }

    /// The check of a `wfrun.start` that names a Việc (V1-5), under the start lock: it exists, has a repo and is in a status a start accepts.
    pub(super) fn item_start_gate(&self, item: &str) -> Result<(), ErrorBody> {
        let gate = self.store.item_gate(item).map_err(from_store)?.ok_or_else(|| err(ErrorCode::NotFound, tr("không có Việc này", "no such Việc")))?;
        Self::gate_refusal(&gate)
    }

    /// One workflow run at a time for a Việc, asked of a Desktop start under the start lock, before it makes anything. A column rule's
    /// start asks a wider question of its own (`rule_expect`), and the insert asks both again.
    pub(super) fn item_run_gate(&self, item: &str) -> Result<(), ErrorBody> {
        match self.store.item_run_going(item).map_err(from_store)? {
            true => Err(Self::item_run_refusal()),
            false => Ok(()),
        }
    }

    /// The words of a start refused because a run of the Việc is going. No new code on the wire: an older Desktop cannot read one it does not know.
    pub(super) fn item_run_refusal() -> ErrorBody {
        err(ErrorCode::Exists, tr("Việc này đang có lần chạy quy trình chưa xong: đợi nó xong hoặc dừng nó rồi giao lại", "a workflow run of this Việc is still going: wait for it to end, or stop it, then give it again"))
    }
}

#[cfg(test)]
#[path = "assignee_tests.rs"]
pub(super) mod assignee_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::eventlog::Limits;
    use crate::host::store::{NewRun, RunStageSeed, Store};
    use crate::host::{NoObserver, RING_BYTES};
    use std::collections::HashSet;
    use std::path::PathBuf;
    use std::sync::atomic::AtomicBool;

    struct Rig {
        t: Arc<Tasks>,
        log: Arc<EventLog>,
        d: PathBuf,
        by: ItemDecider,
    }

    fn folder(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("iketerm-items-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn rig(name: &str) -> Rig {
        let d = folder(name);
        let log = EventLog::open(&d.join("events"), 1).unwrap();
        let t = Tasks::new(Store::open(&d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
        let by = test_desktop(&d);
        Rig { t, log, d, by }
    }

    /// A folder that is a git repo for the host (`.git/config`, no git run): its main worktree's path as the host stores it.
    fn repo(d: &Path, name: &str) -> String {
        std::fs::create_dir_all(d.join(name).join(".git")).unwrap();
        std::fs::write(d.join(name).join(".git").join("config"), "").unwrap();
        crate::host::repoid::main_worktree(&d.join(name)).unwrap()
    }

    fn new_item(title: &str) -> ItemCreate {
        ItemCreate { title: title.into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: None, parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: None, assignee_target: None }
    }

    fn made(r: &Rig, a: ItemCreate) -> WorkItem {
        r.t.item_create(&a, &r.by).unwrap()
    }

    fn items(r: &Rig) -> usize {
        r.t.store.item_list(None, None, 200, None).unwrap().len()
    }

    fn code(r: Result<impl std::fmt::Debug, ErrorBody>) -> ErrorCode {
        r.unwrap_err().code
    }

    fn task(r: &Rig, title: &str, prompt: &str) -> Task {
        r.t.create(&NewTask { title: title.into(), prompt: prompt.into(), cwd: r.d.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap()
    }

    fn move_to(r: &Rig, i: &WorkItem, to: ItemTarget) -> WorkItem {
        r.t.item_move_by(&ItemMove { id: i.id.clone(), to, shown_status: i.status, shown_rev: i.rev }, &r.by).unwrap()
    }

    fn events(d: &Path) -> Vec<Value> {
        let mut all = vec![];
        for f in std::fs::read_dir(d.join("events")).unwrap().flatten() {
            if let Ok(text) = std::fs::read_to_string(f.path()) {
                all.extend(text.lines().filter_map(|l| serde_json::from_str::<Value>(l).ok()));
            }
        }
        all.sort_by_key(|v| v["seq"].as_u64());
        all
    }

    fn wait_for(what: &str, mut f: impl FnMut() -> bool) {
        let end = Instant::now() + Duration::from_secs(60);
        while !f() {
            assert!(Instant::now() < end, "gave up waiting for {what}");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    const HANG: &str = r#"[{"event":"started"},{"event":"hang"}]"#;

    #[test]
    fn a_new_viec_gets_its_id_key_status_and_revision_and_bad_input_writes_nothing() {
        let r = rig("create");
        let a = made(&r, new_item("First"));
        assert!(a.id.starts_with("wi-") && a.id.len() == 15 && a.id[3..].chars().all(|c| c.is_ascii_hexdigit()), "{}", a.id);
        assert_eq!((a.key.as_str(), a.status, a.rev, a.item_type, a.decided_by.as_str()), ("VIEC-1", ItemStatus::Backlog, 1, ItemType::Task, "desktop"));
        let b = made(&r, ItemCreate { status: Some(ItemStatus::Todo), item_type: ItemType::Bug, ..new_item("Second") });
        assert_eq!((b.key.as_str(), b.status, b.item_type), ("VIEC-2", ItemStatus::Todo, ItemType::Bug));
        assert_ne!(a.id, b.id);
        // what is refused writes nothing, not even the counter
        let long = "x".repeat(TEXT_MAX + 1);
        let bad = [
            ItemCreate { title: "  ".into(), ..new_item("") },
            new_item(&"t".repeat(TITLE_MAX + 1)),
            new_item("a\u{7}b"),
            ItemCreate { status: Some(ItemStatus::Doing), ..new_item("s") },
            ItemCreate { status: Some(ItemStatus::Done), ..new_item("s") },
            ItemCreate { status: Some(ItemStatus::Cancelled), ..new_item("s") },
            ItemCreate { description: long.clone(), ..new_item("d") },
            ItemCreate { criteria: long, ..new_item("c") },
            ItemCreate { priority: Some(5), ..new_item("p") },
            ItemCreate { labels: vec!["l".into(); LABELS_MAX + 1], ..new_item("l") },
            ItemCreate { labels: vec!["l".repeat(LABEL_MAX + 1)], ..new_item("l") },
            ItemCreate { assignee: Some("a".repeat(ASSIGNEE_MAX + 1)), ..new_item("a") },
            ItemCreate { parent: Some("wi-nothere0000".into()), ..new_item("p") },
            ItemCreate { repo: Some("relative/path".into()), ..new_item("r") },
            ItemCreate { source: Some(ItemSource { tracker: "jira".into(), key: "K 1".into(), url: None }), ..new_item("s") },
            ItemCreate { source: Some(ItemSource { tracker: "jira".into(), key: "K-1".into(), url: Some("javascript:alert(1)".into()) }), ..new_item("s") },
        ];
        for (n, a) in bad.iter().enumerate() {
            assert_eq!(code(r.t.item_create(a, &r.by)), ErrorCode::InvalidArgs, "case {n}");
        }
        assert_eq!(items(&r), 2);
        assert_eq!(made(&r, new_item("Third")).key, "VIEC-3", "a refused create did not use a number");
        // a type outside the list never reaches the host: it does not parse
        assert!(serde_json::from_value::<ItemCreate>(json!({ "title": "x", "type": "saga" })).is_err());
        let _ = std::fs::remove_dir_all(&r.d);
    }

    #[test]
    fn ids_and_keys_never_repeat_across_a_store_reopen() {
        let r = rig("repeat");
        let (mut ids, mut keys) = (HashSet::new(), HashSet::new());
        for n in 0..1000 {
            let i = made(&r, new_item(&format!("a{n}")));
            assert!(ids.insert(i.id) && keys.insert(i.key));
        }
        // a host restart: the store and the Tasks over it are made again
        let (d, log) = (r.d.clone(), r.log.clone());
        crate::host::tasks::engine_tests::host_ended(&r.t);
        drop(r);
        let t = Tasks::new(Store::open(&d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
        let r = Rig { t, log, by: test_desktop(&d), d };
        for n in 0..1000 {
            let i = made(&r, new_item(&format!("b{n}")));
            assert!(ids.insert(i.id) && keys.insert(i.key), "repeated at {n}");
        }
        assert!(keys.contains("VIEC-1") && keys.contains("VIEC-2000"));
        let _ = std::fs::remove_dir_all(&r.d);
    }

    #[test]
    fn a_parent_must_exist_and_make_no_cycle() {
        let r = rig("parent");
        let a = made(&r, new_item("A"));
        let b = made(&r, ItemCreate { parent: Some(a.id.clone()), ..new_item("B") });
        let c = made(&r, ItemCreate { parent: Some(b.id.clone()), ..new_item("C") });
        assert_eq!(c.parent.as_deref(), Some(b.id.as_str()));
        let before = items(&r);
        assert_eq!(code(r.t.item_create(&ItemCreate { parent: Some("wi-ghost0000000".into()), ..new_item("X") }, &r.by)), ErrorCode::InvalidArgs);
        assert_eq!(items(&r), before);
        // A below C would close the chain; A below itself is the same
        for parent in [c.id.clone(), a.id.clone(), b.id.clone()] {
            let e = r.t.item_edit(&ItemEdit { id: a.id.clone(), parent: Some(parent), ..Default::default() }, &r.by);
            assert_eq!(code(e), ErrorCode::InvalidArgs);
        }
        assert_eq!(r.t.item_get(&a.id, &r.by).unwrap().parent, None, "a refused parent wrote nothing");
        let moved = r.t.item_edit(&ItemEdit { id: c.id.clone(), parent: Some(a.id.clone()), ..Default::default() }, &r.by).unwrap();
        assert_eq!(moved.parent.as_deref(), Some(a.id.as_str()));
        let cleared = r.t.item_edit(&ItemEdit { id: c.id.clone(), clear: vec!["parent".into()], ..Default::default() }, &r.by).unwrap();
        assert_eq!(cleared.parent, None);
        assert_eq!(code(r.t.item_edit(&ItemEdit { id: c.id.clone(), clear: vec!["title".into()], ..Default::default() }, &r.by)), ErrorCode::InvalidArgs, "a title cannot be cleared");
        let _ = std::fs::remove_dir_all(&r.d);
    }

    #[test]
    fn the_decider_is_written_with_the_status_even_when_the_log_fails() {
        use chrono::TimeZone;
        let d = folder("decider");
        let late = Arc::new(AtomicBool::new(false));
        let flag = late.clone();
        let clock = Box::new(move || chrono::Local.with_ymd_and_hms(2026, 12, if flag.load(std::sync::atomic::Ordering::SeqCst) { 12 } else { 10 }, 12, 0, 0).unwrap());
        let log = EventLog::open_with(&d.join("events"), 1, Limits::default(), clock).unwrap();
        let t = Tasks::new(Store::open(&d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
        let by = test_desktop(&d);
        let key = crate::host_proto::proof::DesktopKey::ensure(&d, "local").unwrap().public();
        let created = t.item_create(&ItemCreate { status: Some(ItemStatus::Todo), ..new_item("W") }, &by).unwrap();
        assert_eq!((created.decided_by.as_str(), created.decider_id.as_str()), ("desktop", fingerprint(&key).as_str()), "the first status write (A1) holds the decider too");
        assert!(!created.decided_at.is_empty());
        // the log fails from here on: the file of the next day is a folder
        std::fs::create_dir_all(d.join("events").join("2026-12-12.jsonl")).unwrap();
        late.store(true, std::sync::atomic::Ordering::SeqCst);
        assert!(log.append(None, "probe", json!({})).is_err(), "the log is made to fail");
        let doing = t.item_move_by(&ItemMove { id: created.id.clone(), to: ItemTarget::Doing, shown_status: created.status, shown_rev: created.rev }, &by).unwrap();
        let closed = t.item_close_by(&created.id, &by, doing.status, doing.rev, None).unwrap();
        assert_eq!((closed.status, closed.rev), (ItemStatus::Done, 3));
        assert_eq!((closed.decided_by.as_str(), closed.decider_id.as_str()), ("desktop", fingerprint(&key).as_str()));
        assert!(!log.tail(0, 100).iter().any(|e| e["type"] == "item.moved"), "no event of the failed log");
        // every file of the log deleted: the status is still there, with its decider
        drop((t, log));
        let _ = std::fs::remove_dir_all(d.join("events"));
        let s = Store::open(&d).unwrap();
        let got = s.item_get(&created.id).unwrap().unwrap();
        assert_eq!((got.status, got.rev, got.decided_by.as_str(), got.decider_id.as_str(), got.decided_at.is_empty()), (ItemStatus::Done, 3, "desktop", fingerprint(&key).as_str(), false));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_root_luot_giao_links_to_one_viec_and_a_step_reaches_it_through_its_root() {
        use crate::host::workflow::tests::{flow, role};
        let r = rig("link");
        let repo = repo(&r.d, "r");
        let a = made(&r, ItemCreate { status: Some(ItemStatus::Todo), repo: Some(repo.clone()), ..new_item("A") });
        let b = made(&r, ItemCreate { status: Some(ItemStatus::Todo), repo: Some(repo), ..new_item("B") });
        let root = task(&r, "root", "p");
        assert_eq!(r.t.store.item_of_task(&root.id).unwrap(), None);
        let linked = r.t.item_link(&ItemLink { item: a.id.clone(), task: root.id.clone() }, &r.by).unwrap();
        assert_eq!(linked.id, a.id);
        assert_eq!(r.t.store.item_of_task(&root.id).unwrap().as_deref(), Some(a.id.as_str()));
        // at most one Việc; another needs an unlink first
        assert_eq!(code(r.t.item_link(&ItemLink { item: b.id.clone(), task: root.id.clone() }, &r.by)), ErrorCode::Exists);
        // a step of a Plan and a step of a run reach the Việc through their root
        let plan = r.t.store.plan_create(&root.id, None, &[Step::new("a", "t", "p", vec![], false)]).unwrap();
        let by = Decider::by("plan:x");
        let new = NewTask { title: "step".into(), prompt: "p".into(), cwd: "/".into(), repo: None, legacy: None, grant: None };
        let plan_step = r.t.store.task_create_for(&new, Some(&PlanLink { plan: plan.id.clone(), step: "a".into() }), None, &by).unwrap();
        assert_eq!(r.t.store.item_of_task(&plan_step.id).unwrap().as_deref(), Some(a.id.as_str()));
        r.t.store.wf_apply(&[role("dev")], &[flow()]).unwrap();
        let stages = vec![RunStageSeed { id: "s1".into(), name: "Build".into(), manual: false, steps: vec![("a".into(), "dev".into())] }];
        let run = r.t.store.wfrun_create(&NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: &root.id, ticket: "IKE-9", decided_by: "desktop", origin: None, settings: "", stages: &stages }, &crate::host::audit::Signer::test()).unwrap();
        let run_step = r.t.store.task_create_for(&new, None, Some(&RunLink { run: run.id.clone(), stage: "s1".into(), step: "a".into(), round: 0 }), &by).unwrap();
        assert_eq!(r.t.store.item_of_task(&run_step.id).unwrap().as_deref(), Some(a.id.as_str()));
        // a step is no root; a Lượt giao this host does not hold (one of a remote host) is not found
        assert_eq!(code(r.t.item_link(&ItemLink { item: b.id.clone(), task: plan_step.id.clone() }, &r.by)), ErrorCode::InvalidArgs);
        assert_eq!(code(r.t.item_link(&ItemLink { item: b.id.clone(), task: "tk-remote0000".into() }, &r.by)), ErrorCode::NotFound);
        // unlink, and the other Việc takes it
        r.t.item_unlink(&ItemUnlink { task: root.id.clone() }, &r.by).unwrap();
        assert_eq!(r.t.store.item_of_task(&plan_step.id).unwrap(), None, "the step follows its root");
        assert_eq!(code(r.t.item_unlink(&ItemUnlink { task: root.id.clone() }, &r.by)), ErrorCode::NotFound, "not linked any more");
        assert_eq!(r.t.item_link(&ItemLink { item: b.id.clone(), task: root.id.clone() }, &r.by).unwrap().id, b.id);
        let _ = std::fs::remove_dir_all(&r.d);
    }

    #[test]
    fn a_link_is_refused_for_a_viec_in_cho_xep_xong_or_da_huy() {
        let r = rig("link-status");
        let repo = repo(&r.d, "r");
        let root = task(&r, "root", "p");
        let link = |i: &WorkItem| r.t.item_link(&ItemLink { item: i.id.clone(), task: root.id.clone() }, &r.by);
        let a = made(&r, ItemCreate { repo: Some(repo), ..new_item("A") });
        assert_eq!(code(link(&a)), ErrorCode::InvalidArgs, "Chờ xếp");
        assert_eq!(r.t.store.item_of_task(&root.id).unwrap(), None, "nothing was written");
        let a = move_to(&r, &a, ItemTarget::Todo);
        let a = move_to(&r, &a, ItemTarget::Doing);
        let done = r.t.item_close_by(&a.id, &r.by, a.status, a.rev, None).unwrap();
        assert_eq!(code(link(&done)), ErrorCode::InvalidArgs, "Xong");
        let reopened = move_to(&r, &done, ItemTarget::Todo);
        let cancelled = move_to(&r, &reopened, ItemTarget::Cancelled);
        assert_eq!(code(link(&cancelled)), ErrorCode::InvalidArgs, "Đã hủy");
        let again = move_to(&r, &cancelled, ItemTarget::Todo);
        assert!(link(&again).is_ok(), "after a reopen the link works");
        let _ = std::fs::remove_dir_all(&r.d);
    }

    #[test]
    fn linked_task_execution_and_item_events_carry_the_viec_id_as_corr_and_unlinked_ones_none() {
        let r = rig("corr");
        let repo = repo(&r.d, "r");
        let a = made(&r, ItemCreate { status: Some(ItemStatus::Todo), repo: Some(repo), description: "DESC-CANARY".into(), criteria: "CRIT-CANARY".into(), assignee: Some("ASSIGNEE-CANARY".into()), labels: vec!["LABEL-CANARY".into()], source: Some(ItemSource { tracker: "jira".into(), key: "KEY-CANARY".into(), url: Some("https://h/o/URL-CANARY".into()) }), ..new_item("TITLE-CANARY") });
        let linked_task = task(&r, "Linked work", "p");
        let plain_task = task(&r, "Plain work", "p");
        r.t.item_link(&ItemLink { item: a.id.clone(), task: linked_task.id.clone() }, &r.by).unwrap();
        let a = move_to(&r, &a, ItemTarget::Doing);
        r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: true, reason: Some("REASON-CANARY".into()) }, &r.by).unwrap();
        r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: false, reason: None }, &r.by).unwrap();
        r.t.item_edit(&ItemEdit { id: a.id.clone(), title: Some("TITLE-2-CANARY".into()), ..Default::default() }, &r.by).unwrap();
        for t in [&linked_task, &plain_task] {
            let e = run_of(&r, &t.id);
            r.t.update_execution(&e.id, &ExecutionPatch { observed: Some(ExecutionObserved::Running), ..Default::default() }, "execution.running").unwrap();
            r.t.run_event(&e.id, RunEvent::EnvDropped { names: vec!["X".into()] });
            r.t.update_execution(&e.id, &ExecutionPatch { observed: Some(ExecutionObserved::Exited), exit_code: Some(1), ..Default::default() }, "execution.exited").unwrap();
        }
        r.t.cancel_task(&linked_task.id).unwrap();
        r.t.cancel_task(&plain_task.id).unwrap();
        r.t.item_unlink(&ItemUnlink { task: linked_task.id.clone() }, &r.by).unwrap();
        let all = events(&r.d);
        let kinds = |of: &str| -> Vec<(String, Option<String>)> {
            all.iter().filter(|e| e["data"]["task"] == of).map(|e| (e["type"].as_str().unwrap_or("").to_string(), e["corr"].as_str().map(String::from))).collect()
        };
        let linked = kinds(&linked_task.id);
        for want in ["task.updated", "execution.running", "execution.exited", "task.cancelled"] {
            assert!(linked.iter().any(|(k, c)| k == want && c.as_deref() == Some(a.id.as_str())), "{want} of the linked Lượt giao carries corr: {linked:?}");
        }
        assert!(linked.iter().any(|(k, c)| k == "task.created" && c.is_none()), "made before the link: no corr");
        assert!(all.iter().any(|e| e["type"] == "execution.env_dropped" && e["corr"] == a.id.as_str()), "the env_dropped line of the linked one");
        let plain = kinds(&plain_task.id);
        assert!(plain.len() >= 4 && plain.iter().all(|(_, c)| c.is_none()), "an unlinked Lượt giao's events have no corr: {plain:?}");
        assert!(all.iter().filter(|e| e["type"] == "execution.env_dropped").all(|e| e["corr"] == a.id.as_str() || e.get("corr").is_none()));
        let items: Vec<&Value> = all.iter().filter(|e| e["type"].as_str().is_some_and(|k| k.starts_with("item."))).collect();
        let item_kinds: Vec<&str> = items.iter().filter_map(|e| e["type"].as_str()).collect();
        assert_eq!(item_kinds, ["item.created", "item.linked", "item.moved", "item.blocked", "item.unblocked", "item.edited", "item.unlinked"]);
        assert!(items.iter().all(|e| e["corr"] == a.id.as_str()), "every item.* event has the Việc id as corr");
        // no event holds a title, a description, criteria, a label, an assignee, a reason or a link of the Việc
        let text: String = all.iter().map(|e| e.to_string()).collect();
        assert!(!text.contains("CANARY"), "a text of the Việc is in an event");
        let _ = std::fs::remove_dir_all(&r.d);
    }

    /// AC18 (IKE-308, V1-1 D7): the events of the families `gate.*`, `plan.*` and `wfrun.*` of a linked chain carry the Việc id as `corr`, as `task.*`
    /// and `execution.*` do; the same lines of an unlinked chain have no `corr` key; the lines written before the link have none. `wfrun.deleted` is
    /// written after the run's Tasks are gone and still has it. The named exception is `wfrun.pruned`: a count over many runs, no chain.
    #[test]
    fn gate_plan_and_run_events_of_a_linked_chain_carry_the_viec_as_corr() {
        let r = rig("corr-families");
        let repo = repo(&r.d, "r");
        let a = made(&r, ItemCreate { status: Some(ItemStatus::Todo), repo: Some(repo), ..new_item("A") });
        let key = crate::host::audit::Signer::test();
        let stages = [RunStageSeed { id: "s1".into(), name: "Build".into(), manual: false, steps: vec![("a".into(), "dev".into())] }];
        // one chain of each kind: a gate, a Plan and a run, on a root; the first before the link, so its first lines have no `corr`
        let chain = |title: &str| -> (Task, Gate, Plan, WorkflowRun) {
            let t = task(&r, title, "p");
            let g = r.t.store.gate_ensure(&t.id, GateKind::BeforeRun, None).unwrap().0;
            let p = r.t.store.plan_create(&t.id, None, &[Step::new("s", "S", "p", vec![], false)]).unwrap();
            let run = r.t.store.wfrun_create(&NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: &t.id, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &stages }, &key).unwrap();
            (t, g, p, run)
        };
        let (linked, lg, lp, lrun) = chain("linked");
        let (plain, pg, pp, prun) = chain("plain");
        r.t.announce_gate("gate.created", &linked, &lg);
        r.t.announce_gate("gate.created", &plain, &pg);
        r.t.item_link(&ItemLink { item: a.id.clone(), task: linked.id.clone() }, &r.by).unwrap();
        for (t, g, p, run) in [(&linked, &lg, &lp, &lrun), (&plain, &pg, &pp, &prun)] {
            r.t.gate_decide(&GateDecide { id: g.id.clone(), approve: true, ..Default::default() }, "desktop").unwrap();
            r.t.announce_plan("plan.proposed", t, p, None);
            r.t.decide_plan(&PlanDecide { id: p.id.clone(), approve: false, ..Default::default() }, "desktop").unwrap();
            r.t.announce_run("wfrun.started", t, run, None, None);
            r.t.wfrun_cancel_by(&run.id, "desktop").unwrap();
            r.t.wfrun_delete_by(&run.id, "desktop").unwrap();
        }
        let all = events(&r.d);
        let family = |e: &Value| e["type"].as_str().is_some_and(|k| ["gate.", "plan.", "wfrun."].iter().any(|p| k.starts_with(p)));
        let by_task = |t: &Task, run: &str, plan: &str, gate: &str| -> Vec<(String, Option<String>)> {
            all.iter()
                .filter(|e| family(e) && (e["data"]["task"] == t.id.as_str() || e["data"]["run"] == run || e["data"]["plan"] == plan || e["data"]["gate"]["id"] == gate))
                .map(|e| (e["type"].as_str().unwrap().to_string(), e["corr"].as_str().map(String::from)))
                .collect()
        };
        let mine = by_task(&linked, &lrun.id, &lp.id, &lg.id);
        for want in ["gate.decided", "plan.proposed", "plan.rejected", "wfrun.started", "wfrun.cancelled", "wfrun.deleted"] {
            assert!(mine.iter().any(|(k, c)| k == want && c.as_deref() == Some(a.id.as_str())), "{want} of the linked chain carries corr: {mine:?}");
        }
        assert!(mine.iter().any(|(k, c)| k == "gate.created" && c.is_none()), "written before the link: no corr");
        assert!(mine.iter().filter(|(k, _)| k != "gate.created").all(|(_, c)| c.as_deref() == Some(a.id.as_str())), "no other line of the chain is without it: {mine:?}");
        let theirs = by_task(&plain, &prun.id, &pp.id, &pg.id);
        assert!(theirs.len() >= 6 && theirs.iter().all(|(_, c)| c.is_none()), "an unlinked chain's lines have no corr key: {theirs:?}");
        assert!(all.iter().filter(|e| family(e) && e["type"] != "wfrun.pruned").all(|e| e.get("corr").is_none() || e["corr"] == a.id.as_str()));
        // no line gained a field: the keys of a gate line are those of before
        let gate_line = all.iter().find(|e| e["type"] == "gate.decided" && e["corr"] == a.id.as_str()).unwrap();
        let mut keys: Vec<&str> = gate_line.as_object().unwrap().keys().map(String::as_str).collect();
        keys.sort();
        assert_eq!(keys, ["corr", "data", "host", "hostUid", "id", "seq", "session", "ts", "type", "v"]);
    }

    /// AC18 (the rest of the chain): a step of a Plan and a step of a run reach their Việc through the root, so their gate and Plan lines carry it
    /// too; a push gate's `gate.pushed` and the `gate.push_failed_build` of the thread that builds it do as well. The unlinked step's lines do not.
    #[test]
    fn the_steps_and_the_push_gate_of_a_linked_chain_carry_the_viec_as_corr() {
        let r = rig("corr-steps");
        let repo = repo(&r.d, "r");
        let a = made(&r, ItemCreate { status: Some(ItemStatus::Todo), repo: Some(repo), ..new_item("A") });
        let key = crate::host::audit::Signer::test();
        let stages = [RunStageSeed { id: "s1".into(), name: "Build".into(), manual: false, steps: vec![("a".into(), "dev".into())] }];
        let root = task(&r, "root", "p");
        let alone = task(&r, "alone", "p");
        let plan = r.t.store.plan_create(&root.id, None, &[Step::new("s", "S", "p", vec![], false)]).unwrap();
        let run = r.t.store.wfrun_create(&NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: &root.id, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &stages }, &key).unwrap();
        let alone_plan = r.t.store.plan_create(&alone.id, None, &[Step::new("s", "S", "p", vec![], false)]).unwrap();
        r.t.item_link(&ItemLink { item: a.id.clone(), task: root.id.clone() }, &r.by).unwrap();
        // a step of the Plan, a step of the run and a step of the other Plan, made as the host makes them
        let db = rusqlite::Connection::open(crate::host::store::db_path(&r.d)).unwrap();
        let step = |id: &str, col: &str, owner: &str| {
            db.execute(&format!("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at, {col}) VALUES (?1, ?1, 'p', '/tmp', 'active', 'new', '2026-12-12T10:00:00Z', '2026-12-12T10:00:00Z', ?2)"), rusqlite::params![id, owner]).unwrap();
            r.t.store.task_get(id).unwrap().unwrap()
        };
        let (plan_step, run_step, alone_step) = (step("tk-planstep", "plan_id", &plan.id), step("tk-runstep", "run_id", &run.id), step("tk-alonestep", "plan_id", &alone_plan.id));
        let mut gates = vec![];
        for t in [&plan_step, &run_step, &alone_step] {
            let g = r.t.store.gate_ensure(&t.id, GateKind::BeforeRun, None).unwrap().0;
            r.t.gate_decide(&GateDecide { id: g.id.clone(), approve: true, ..Default::default() }, "desktop").unwrap();
            let p = r.t.store.plan_create(&t.id, None, &[Step::new("s", "S", "p", vec![], false)]).unwrap();
            r.t.announce_plan("plan.proposed", t, &p, None);
            r.t.decide_plan(&PlanDecide { id: p.id.clone(), approve: false, ..Default::default() }, "desktop").unwrap();
            gates.push((t.id.clone(), g.id));
        }
        // the push gate of a stage of the run, then its `gate.pushed`
        let push = r.t.store.gate_ensure_stage(&root.id, &run.id, "s1", "Push", Some(&PushGate { branch: "b".into(), ..Default::default() })).unwrap().0;
        r.t.announce_gate("gate.pushed", &root, &push);
        // a push gate that cannot be built: the thread that builds it writes its failure under the Việc
        db.execute_batch("CREATE TRIGGER no_more_gates BEFORE INSERT ON gates BEGIN SELECT RAISE(ABORT, 'no'); END;").unwrap();
        r.t.push_build_later(&root, &run.id, "s2", "Push 2", "body".into());
        let end = Instant::now() + Duration::from_secs(20);
        while !events(&r.d).iter().any(|e| e["type"] == "gate.push_failed_build") && Instant::now() < end {
            std::thread::sleep(Duration::from_millis(50));
        }
        let all = events(&r.d);
        let corr_of_line = |kind: &str, key: &str, id: &str| -> Vec<Option<String>> { all.iter().filter(|e| e["type"] == kind && (e["data"][key] == id || e["data"][key]["id"] == id)).map(|e| e["corr"].as_str().map(String::from)).collect() };
        let mine = Some(a.id.clone());
        for (t, g) in &gates[..2] {
            assert_eq!(corr_of_line("gate.decided", "gate", g), std::slice::from_ref(&mine), "the gate of {t}");
        }
        assert_eq!(corr_of_line("gate.decided", "gate", &gates[2].1), [None], "the unlinked step's gate has no corr");
        let plan_lines: Vec<(String, Option<String>)> = all.iter().filter(|e| e["type"].as_str().is_some_and(|k| k.starts_with("plan."))).map(|e| (e["data"]["task"].as_str().unwrap_or("").to_string(), e["corr"].as_str().map(String::from))).collect();
        for t in [&plan_step, &run_step] {
            assert!(plan_lines.iter().any(|(task, _)| *task == t.id), "the Plan of {} was announced", t.id);
        }
        assert!(plan_lines.iter().all(|(task, c)| (*task == alone_step.id) == c.is_none()), "a Plan line has the Việc exactly when its step is linked: {plan_lines:?}");
        let pushed: Vec<_> = all.iter().filter(|e| e["type"] == "gate.pushed").map(|e| e["corr"].as_str().map(String::from)).collect();
        assert_eq!(pushed, std::slice::from_ref(&mine), "gate.pushed");
        let failed: Vec<_> = all.iter().filter(|e| e["type"] == "gate.push_failed_build").map(|e| e["corr"].as_str().map(String::from)).collect();
        assert_eq!(failed, [mine], "gate.push_failed_build: the thread's line is under the Việc");
    }

    /// What breaks the rule of the test below in `files` (`(path under src, text)`).
    fn corr_problems(files: &[(String, String)]) -> Vec<String> {
        let mut bad = vec![];
        for (path, raw) in files {
            let text = raw.replace("\r\n", "\n");
            // (a) a literal name of the three families, on a call that writes (this line or the one before)
            for family in ["\"gate.", "\"plan.", "\"wfrun."] {
                for (i, _) in text.match_indices(family) {
                    let name = text[i + 1..].split('"').next().unwrap_or("");
                    let from = text[..i].rfind('\n').map_or(0, |n| text[..n].rfind('\n').map_or(0, |m| m + 1));
                    let before = &text[from..i];
                    let linked = before.contains("append_linked(") || before.contains("append_id(");
                    if name == "wfrun.pruned" || !(before.contains(".append(") || linked || before.contains("logged(")) {
                        continue;
                    }
                    let stmt = text[i..].split(';').next().unwrap_or("").trim_end().trim_end_matches(')');
                    if !linked || stmt.ends_with("None, None") {
                        bad.push(format!("{path}: {name} is written without the Việc"));
                    }
                }
            }
            // (b) a name that is not a literal: an `append_linked` must have a corr; a plain `append` is for the files that carry no such family
            for call in [".append(", ".append_linked(", ".append_id("] {
                for (i, _) in text.match_indices(call) {
                    let args = &text[i + call.len()..];
                    let mut depth = 0;
                    let mut comma = None;
                    for (k, ch) in args.char_indices() {
                        match ch {
                            '(' | '[' | '{' => depth += 1,
                            ')' | ']' | '}' if depth == 0 => break,
                            ')' | ']' | '}' => depth -= 1,
                            ',' if depth == 0 => {
                                comma = Some(k);
                                break;
                            }
                            _ => {}
                        }
                    }
                    // no comma: not a call that names a line (`OpenOptions::append(true)`); a literal name is read by (a)
                    let Some(k) = comma else { continue };
                    if args[k + 1..].trim_start().starts_with('"') {
                        continue;
                    }
                    let stmt = args.split(';').next().unwrap_or("").trim_end().trim_end_matches(')');
                    let plain_ok = ["host/server.rs", "host/eventlog.rs", "host/tasks/workflows.rs"].contains(&path.as_str());
                    if (call == ".append(" && !plain_ok) || (call != ".append(" && stmt.ends_with("None, None")) {
                        bad.push(format!("{path}: a line named by a variable is written without the Việc"));
                    }
                }
            }
        }
        bad
    }

    /// The scan can fail: each way of writing such a line without the Việc is found, and the right ways are not.
    #[test]
    fn the_corr_scan_finds_each_way_to_write_a_line_without_the_viec() {
        let file = |path: &str, text: &str| vec![(path.to_string(), text.to_string())];
        for wrong in [
            "let _ = self.log.append(None, \"gate.made\", json!({}));",
            "self.logged(\"plan.made\", json!({}));",
            "let _ = self.log.append_linked(None, \"wfrun.made\", json!({}), None, None);",
            "let _ = self.log.append_linked(\n    None, \"wfrun.made\", json!({}), None, None);",
            "let _ = self.log.append(None, kind, data);",
            "let _ = self.log.append_linked(None, kind, data, None, None);",
            "let _ = self.log.append_id(None, kind, data, None, None);",
        ] {
            assert_eq!(corr_problems(&file("host/tasks/engine.rs", wrong)).len(), 1, "{wrong}");
        }
        for right in [
            "let _ = self.log.append_linked(None, \"gate.made\", json!({}), self.corr_of(&t.id).as_deref(), None);",
            "let _ = self.log.append(None, \"wfrun.pruned\", json!({ \"count\": n }));",
            "let _ = self.log.append(None, \"role.saved\", json!({}));",
            "let _ = self.log.append_linked(None, kind, data, corr.as_deref(), None);",
            "let _ = self.log.append_id(None, kind, data, Some(item), cause);",
            "let f = OpenOptions::new().append(true).open(p);",
        ] {
            assert!(corr_problems(&file("host/tasks/engine.rs", right)).is_empty(), "{right}");
        }
        assert!(corr_problems(&file("host/tasks/workflows.rs", "let _ = self.log.append(None, kind, data);")).is_empty(), "the library's own lines");
    }

    /// The writers of the three families all give the line the Việc: no production call writes a line of `gate.*`, `plan.*` or `wfrun.*` with a plain
    /// `append`, through the `logged` helper, or with an `append_linked` whose corr is `None`, except the named `wfrun.pruned` (a count over many
    /// runs, no chain); and a name that is a variable (`kind`) is written by a plain `append` only in the files that never carry those families.
    /// The writers that a test cannot drive (`wfrun.skills_missing` needs a skill file, `gate.push_failed_build` a failed build) are held here.
    #[test]
    fn every_writer_of_a_gate_plan_or_run_line_gives_it_the_viec_as_corr() {
        let files = crate::host::audit::scan::production_all();
        let bad = corr_problems(&files);
        assert!(bad.is_empty(), "{bad:#?}");
        for (path, name) in [("host/tasks.rs", "fn announce_gate("), ("host/tasks/orchestrator.rs", "fn announce_plan("), ("host/tasks/engine.rs", "fn announce_run(")] {
            let text = files.iter().find(|(p, _)| p == path).unwrap().1.replace("\r\n", "\n");
            let body = &text[text.find(name).unwrap()..];
            let body = &body[..body.find("\n    }\n").unwrap()];
            assert!(body.contains("append_linked(") && body.contains("corr_of("), "{name} gives its line the Việc");
        }
    }

    fn run_of(r: &Rig, task: &str) -> Execution {
        r.t.store.execution_create(task, "", None).unwrap()
    }

    #[test]
    fn a_source_link_is_stored_without_userinfo_query_or_fragment_and_the_canary_is_nowhere() {
        let r = rig("canary");
        let mut said = String::new();
        let mut stored = String::new();
        for (url, want) in [
            ("https://user:CANARY@h/o/r/issues/1", "https://h/o/r/issues/1"),
            ("https://h/o/r/issues/1?access_token=CANARY#CANARY", "https://h/o/r/issues/1"),
            ("https://user:pa%40CANARY@h/o/r/issues/1", "https://h/o/r/issues/1"),
            ("HTTPS://h/o/r/issues/1", "https://h/o/r/issues/1"),
            ("https://h:8443/o/r/issues/1#frag", "https://h:8443/o/r/issues/1"),
            ("https://user:CANARY@[::1]:8443/o/r", "https://[::1]:8443/o/r"),
        ] {
            let i = made(&r, ItemCreate { source: Some(ItemSource { tracker: "jira".into(), key: "K-1".into(), url: Some(url.into()) }), ..new_item("S") });
            stored.push_str(&serde_json::to_string(&i).unwrap());
            assert!(i.source.unwrap().url.as_deref() == Some(want), "work_items.source_url is not {want}");
        }
        assert!(!stored.contains("CANARY"), "an answer holds the canary");
        let nul = "https://h/o\u{0}/CANARY";
        let long = format!("https://h/{}CANARY", "a".repeat(4096));
        for (n, url) in [
            "javascript:alert(1)//CANARY",
            "ftp://h/CANARY",
            "git+ssh://user:CANARY@h/o/r",
            "https://h:CANARY/x",
            "//h/CANARY",
            "https://[CANARY]/x",
            "https://h/CANARY with space",
            "https://h/o/r?x=a@CANARY",
            "https://h/o/r#a@CANARY",
            "https://user:CAN/ARY@h/o/r",
            // the `@` is in the query, the fragment or after a backslash, or userinfo holds `#` or `?`: refused, never read as a host
            "https://h/p@CANARY",
            "https://h/\"><CANARY>",
            "https://h/\u{202E}gpj.exe",
            "https://h/\u{200B}CANARY",
            "https://h/\u{43E}CANARY",
            "https://h/o|x",
            "https://h/{x}",
            "https://h/a^b",
            "https://h/a`b",
            "https://h/a\\b",
            "https://h?x=a@CANARY",
            "https://h#a@CANARY",
            "https://h\\x@CANARY",
            "https://h?e=me@corp.com/&token=SECRET",
            "https://u:CANARY#CANARY@h/o/r/issues/1",
            "https://u:1234#5678@h/",
            "https://h/o/r/issues/1?x=a%40b@CANARY",
            "https://h/o\n/CANARY",
            nul,
            long.as_str(),
        ].into_iter().enumerate() {
            let e = r.t.item_create(&ItemCreate { source: Some(ItemSource { tracker: "jira".into(), key: "K-1".into(), url: Some(url.into()) }), ..new_item("S") }, &r.by);
            let e = e.err().unwrap_or_else(|| panic!("link {n}, which is to be refused, was kept"));
            assert_eq!(e.code, ErrorCode::InvalidArgs);
            said.push_str(&format!("{:?} {}", e.code, e.message));
        }
        // a legal link that is refused says why and what to do, and never echoes the link
        let e = r.t.item_create(&ItemCreate { source: Some(ItemSource { tracker: "jira".into(), key: "K-1".into(), url: Some("https://medium.com/@u".into()) }), ..new_item("S") }, &r.by).unwrap_err();
        assert!(e.message.contains('@') && e.message.contains('?') && !e.message.contains("medium"), "the refusal is to name `@` and `?`, and not the link");
        // an edit of the link is cleaned too
        let one = made(&r, new_item("E"));
        let edited = r.t.item_edit(&ItemEdit { id: one.id.clone(), source: Some(ItemSource { tracker: "jira".into(), key: "K-2".into(), url: Some("https://x:CANARY@h/p?q=CANARY".into()) }), ..Default::default() }, &r.by).unwrap();
        assert!(edited.source.unwrap().url.as_deref() == Some("https://h/p"), "work_items.source_url after an edit");
        assert!(!said.contains("CANARY") && !said.contains("SECRET"), "an error text holds a part of a link");
        let store = crate::host::store::searchable_store(&r.d);
        assert!(store.windows(27).any(|w| w == b"https://h:8443/o/r/issues/1"), "the search finds a kept link");
        assert!(!store.windows(6).any(|w| w == b"CANARY" || w == b"SECRET"), "the canary is in the store");
        let files: Vec<PathBuf> = std::fs::read_dir(r.d.join("events")).unwrap().flatten().map(|f| f.path()).collect();
        let _ = r.log.append(None, "probe", json!({}));
        for f in files {
            let bytes = std::fs::read(&f).unwrap_or_default();
            assert!(!bytes.windows(6).any(|w| w == b"CANARY" || w == b"SECRET"), "the canary is in {}", f.display());
        }
        let _ = std::fs::remove_dir_all(&r.d);
    }

    #[test]
    fn a_decider_that_is_not_an_accepted_desktop_is_refused_and_writes_nothing() {
        let r = rig("decider-refused");
        let i = made(&r, ItemCreate { status: Some(ItemStatus::Todo), ..new_item("A") });
        let i = move_to(&r, &i, ItemTarget::Doing);
        let key = crate::host_proto::proof::DesktopKey::ensure(&r.d, "local").unwrap().public();
        let stranger_dir = folder("decider-stranger");
        let stranger = crate::host_proto::proof::DesktopKey::ensure(&stranger_dir, "local").unwrap().public();
        let refused = [
            ItemDecider::raw("rule:r1", "r1"),
            ItemDecider::raw("engine", "engine"),
            ItemDecider::raw("phone:Ann", "Ann"),
            ItemDecider::raw("phone:dev-not-paired", "dev-not-paired"),
            ItemDecider::raw("", ""),
            ItemDecider::raw("desktop", "not-a-fingerprint"),
            ItemDecider::raw("desktop", &fingerprint(&stranger)),
            ItemDecider::from_proven_key(&stranger),
        ];
        for by in &refused {
            assert_eq!(code(r.t.item_close_by(&i.id, by, i.status, i.rev, None)), ErrorCode::Forbidden, "{} {}", by.by(), by.id());
            assert_eq!(code(r.t.item_move_by(&ItemMove { id: i.id.clone(), to: ItemTarget::Review, shown_status: i.status, shown_rev: i.rev }, by)), ErrorCode::Forbidden);
        }
        assert_eq!(r.t.item_get(&i.id, &r.by).unwrap(), i, "nothing was written");
        assert_eq!(r.t.item_close_by(&i.id, &ItemDecider::raw("desktop", &fingerprint(&key)), i.status, i.rev, None).unwrap().status, ItemStatus::Done);
        let _ = std::fs::remove_dir_all(&stranger_dir);
        let _ = std::fs::remove_dir_all(&r.d);
    }

    /// A Desktop key removed after the connection proved it, while a write waits for the start lock (a start holds it across its spawn): the
    /// check made again once the lock is held refuses it, for the close, the move, the edit and the link, and nothing is written.
    #[test]
    fn a_desktop_key_removed_while_a_write_waits_for_the_start_lock_is_refused_and_writes_nothing() {
        use crate::host_proto::proof::{new_nonce, DesktopKey};
        let r = rig("key-removed");
        let repo = repo(&r.d, "r");
        let i = made(&r, ItemCreate { status: Some(ItemStatus::Todo), repo: Some(repo), ..new_item("A") });
        let i = move_to(&r, &i, ItemTarget::Doing);
        let t = task(&r, "t", "p");
        // a second Desktop is accepted, then the first one is removed
        let other_dir = folder("key-removed-other");
        let other = DesktopKey::ensure(&other_dir, "local").unwrap();
        let nonce = new_nonce().unwrap();
        let proof = DesktopProve { public_key: other.public(), signature: other.sign(&nonce), label: "other".into() };
        assert_eq!(crate::host::desktops::prove(&r.d, &nonce, &proof), Ok(false), "it waits");
        crate::host::desktops::accept(&r.d, &other.public()).unwrap();
        let first = DesktopKey::ensure(&r.d, "local").unwrap().public();
        let first_by = ItemDecider::from_proven_key(&first);
        assert!(r.t.item_check(&first_by, true).is_ok(), "accepted: the first check passes");
        crate::host::desktops::remove(&r.d, &first).unwrap();
        // the first check of a command has passed already; what is left is the check under the lock
        assert_eq!(code(r.t.item_written(&i.id, &first_by, true, true, || r.t.store.item_status_write(&i.id, i.status, i.rev, ItemStatus::Done, "item.moved", first_by.by(), first_by.id(), None, &crate::host::audit::Signer::test()).map_err(from_store))), ErrorCode::Forbidden);
        assert_eq!(code(r.t.under_start_lock(&first_by, false, || Ok(()))), ErrorCode::Forbidden);
        for refused in [
            code(r.t.item_close_by(&i.id, &first_by, i.status, i.rev, None)),
            code(r.t.item_move_by(&ItemMove { id: i.id.clone(), to: ItemTarget::Review, shown_status: i.status, shown_rev: i.rev }, &first_by)),
            code(r.t.item_edit(&ItemEdit { id: i.id.clone(), title: Some("x".into()), ..Default::default() }, &first_by)),
            code(r.t.item_link(&ItemLink { item: i.id.clone(), task: t.id.clone() }, &first_by)),
        ] {
            assert_eq!(refused, ErrorCode::Forbidden);
        }
        let second = ItemDecider::from_proven_key(&other.public());
        assert_eq!(r.t.item_get(&i.id, &second).unwrap(), i, "nothing was written");
        assert_eq!(r.t.store.item_of_task(&t.id).unwrap(), None);
        assert_eq!(r.t.item_close_by(&i.id, &second, i.status, i.rev, None).unwrap().status, ItemStatus::Done, "the Desktop that stays still closes");
        let _ = std::fs::remove_dir_all(&other_dir);
        let _ = std::fs::remove_dir_all(&r.d);
    }

    #[test]
    fn a_list_filters_by_status_and_parent_pages_by_before_and_holds_its_limit_and_cuts_the_texts() {
        let r = rig("list");
        let list = |a: ItemList| r.t.item_list(&a, &r.by).unwrap();
        let ids = |v: &[WorkItem]| v.iter().map(|i| i.id.clone()).collect::<Vec<_>>();
        let parent = made(&r, ItemCreate { description: "D".into(), criteria: "C".into(), ..new_item("p0") });
        let mut made_ids = vec![parent.id.clone()];
        for n in 1..5 {
            let status = if n % 2 == 0 { Some(ItemStatus::Todo) } else { None };
            let parent = (n >= 3).then(|| parent.id.clone());
            made_ids.push(made(&r, ItemCreate { status, parent, description: "D".into(), criteria: "C".into(), ..new_item(&format!("p{n}")) }).id);
            std::thread::sleep(Duration::from_millis(2));
        }
        let all = list(ItemList::default());
        assert_eq!(all.len(), 5);
        assert!(all.iter().all(|i| i.description.is_empty() && i.criteria.is_empty()), "a list cuts the description and the criteria");
        assert_eq!(r.t.item_get(&parent.id, &r.by).unwrap().description, "D", "item.get has them");
        // a page of two, then the next after the last id, to the end, each Việc once
        let first = list(ItemList { limit: Some(2), ..Default::default() });
        let second = list(ItemList { limit: Some(2), before: first.last().map(|i| i.id.clone()), ..Default::default() });
        let third = list(ItemList { limit: Some(2), before: second.last().map(|i| i.id.clone()), ..Default::default() });
        assert_eq!((first.len(), second.len(), third.len()), (2, 2, 1));
        let mut paged: Vec<String> = [first, second, third].iter().flat_map(|p| ids(p)).collect();
        assert_eq!(paged, ids(&all), "the pages put together are the list, newest change first");
        paged.sort();
        paged.dedup();
        assert_eq!(paged.len(), 5);
        assert_eq!(code(r.t.item_list(&ItemList { before: Some("wi-ghost0000000".into()), ..Default::default() }, &r.by)), ErrorCode::InvalidArgs);
        // the filters
        assert_eq!(list(ItemList { status: Some(ItemStatus::Todo), ..Default::default() }).len(), 2);
        assert_eq!(list(ItemList { status: Some(ItemStatus::Backlog), ..Default::default() }).len(), 3);
        assert_eq!(list(ItemList { status: Some(ItemStatus::Done), ..Default::default() }).len(), 0);
        let kids = list(ItemList { parent: Some(parent.id.clone()), ..Default::default() });
        assert_eq!(kids.len(), 2);
        assert!(kids.iter().all(|i| i.parent.as_deref() == Some(parent.id.as_str())));
        assert_eq!(list(ItemList { parent: Some(parent.id.clone()), status: Some(ItemStatus::Todo), ..Default::default() }).len(), 1, "both filters");
        // the limit: 0 is 1, 999 is 200, none is 50
        assert_eq!(list(ItemList { limit: Some(0), ..Default::default() }).len(), 1);
        assert_eq!(list(ItemList { limit: Some(999), ..Default::default() }).len(), 5);
        for n in 0..60 {
            made(&r, new_item(&format!("more{n}")));
        }
        assert_eq!(list(ItemList::default()).len(), 50, "50 when none is given");
        assert_eq!(list(ItemList { limit: Some(999), ..Default::default() }).len(), 65);
        for n in 0..140 {
            made(&r, new_item(&format!("most{n}")));
        }
        assert_eq!(list(ItemList { limit: Some(999), ..Default::default() }).len(), 200, "at most 200");
        let _ = std::fs::remove_dir_all(&r.d);
    }

    #[test]
    fn a_page_that_would_pass_the_frame_is_cut_and_says_where_to_go_on() {
        let r = rig("page-cut");
        let big = ItemCreate { labels: vec!["l".repeat(LABEL_MAX); LABELS_MAX], ..new_item("big") };
        for _ in 0..6 {
            made(&r, big.clone());
        }
        let all = r.t.item_page(&ItemList::default(), &r.by).unwrap();
        assert_eq!((all.0.len(), all.1), (6, None), "a small page is whole");
        let one = serde_json::to_vec(&all.0[0]).unwrap().len();
        let (kept, cut) = cut_page(all.0.clone(), one * 2 + one / 2);
        assert_eq!((kept.len(), cut), (2, true), "rows are added until the next would pass the budget");
        let (kept, cut) = cut_page(all.0.clone(), 1);
        assert_eq!((kept.len(), cut), (1, true), "one row at least, so a page always moves on");
        let next = kept.last().map(|i| i.id.clone());
        let more = r.t.item_page(&ItemList { before: next, ..Default::default() }, &r.by).unwrap();
        assert_eq!(more.0.len(), 5);
        let _ = std::fs::remove_dir_all(&r.d);
    }

    /// A page is counted as the array is written, commas and brackets included: rows whose sizes add up to just under the budget, but whose
    /// array is over it, are cut. (The old sum of the sizes alone kept them all.)
    #[test]
    fn a_page_counts_its_commas_and_brackets_and_not_only_the_sizes_of_its_rows() {
        let rows: Vec<String> = vec!["x".repeat(98); 10]; // each is 100 bytes as JSON
        let max = 1000 + 2; // the sizes sum to exactly 1000; the array is 1000 + 9 + 2 bytes
        let wire = serde_json::to_vec(&rows).unwrap().len();
        assert!(wire > max - 1 && 10 * 100 < max, "the fixture: sum of sizes under the budget, array over it ({wire})");
        let (kept, cut) = cut_page(rows.clone(), max);
        assert!(cut && kept.len() < 10, "the page is cut: {}", kept.len());
        assert!(serde_json::to_vec(&kept).unwrap().len() <= max, "and what is kept fits");
        let (kept, cut) = cut_page(vec!["y".repeat(5000)], 10);
        assert_eq!((kept.len(), cut), (1, false), "one row alone passes, however big");
    }

    #[test]
    fn labels_that_do_not_read_are_kept_by_an_edit_of_another_field() {
        let r = rig("labels-raw");
        let i = made(&r, ItemCreate { labels: vec!["a".into()], ..new_item("L") });
        rusqlite::Connection::open(crate::host::store::db_path(&r.d)).unwrap().execute("UPDATE work_items SET labels = 'not json' WHERE id = ?1", [&i.id]).unwrap();
        assert_eq!(r.t.item_edit(&ItemEdit { id: i.id.clone(), title: Some("T".into()), ..Default::default() }, &r.by).unwrap().labels, Vec::<String>::new());
        let raw: String = rusqlite::Connection::open(crate::host::store::db_path(&r.d)).unwrap().query_row("SELECT labels FROM work_items WHERE id = ?1", [&i.id], |x| x.get(0)).unwrap();
        assert_eq!(raw, "not json", "the edit did not write the labels back as []");
        r.t.item_edit(&ItemEdit { id: i.id.clone(), labels: Some(vec!["b".into()]), ..Default::default() }, &r.by).unwrap();
        assert_eq!(r.t.item_get(&i.id, &r.by).unwrap().labels, ["b"], "an edit that sets them writes them");
        let _ = std::fs::remove_dir_all(&r.d);
    }

    #[test]
    fn a_viec_may_have_no_repo_and_setting_one_raises_no_revision() {
        let r = rig("repo-a");
        for status in [None, Some(ItemStatus::Todo)] {
            let i = made(&r, ItemCreate { status, ..new_item("no repo") });
            assert_eq!(i.repo, None);
            let repo = repo(&r.d, "r");
            let set = r.t.item_edit(&ItemEdit { id: i.id.clone(), repo: Some(repo.clone()), ..Default::default() }, &r.by).unwrap();
            assert_eq!((set.repo.as_deref(), set.rev, set.status), (Some(repo.as_str()), i.rev, i.status), "no status revision");
            let cleared = r.t.item_edit(&ItemEdit { id: i.id.clone(), clear: vec!["repo".into()], ..Default::default() }, &r.by).unwrap();
            assert_eq!((cleared.repo, cleared.rev), (None, i.rev));
        }
        let _ = std::fs::remove_dir_all(&r.d);
    }

    #[test]
    fn a_worktree_path_stores_the_main_worktree_and_a_non_git_path_is_refused() {
        let r = rig("repo-b");
        let main = std::fs::canonicalize(&r.d).unwrap().join("main");
        std::fs::create_dir_all(main.join(".git").join("worktrees").join("linked")).unwrap();
        std::fs::write(main.join(".git").join("config"), "[remote \"origin\"]\n\turl = https://h/o/r\n").unwrap();
        std::fs::write(main.join(".git").join("worktrees").join("linked").join("commondir"), "../..\n").unwrap();
        let linked = main.parent().unwrap().join("linked");
        std::fs::create_dir_all(&linked).unwrap();
        // git's back-reference: the folder of the worktree names its `.git` file (IKE-303)
        std::fs::write(main.join(".git").join("worktrees").join("linked").join("gitdir"), format!("{}\n", linked.join(".git").display())).unwrap();
        std::fs::write(linked.join(".git"), format!("gitdir: {}\n", main.join(".git").join("worktrees").join("linked").display())).unwrap();
        let want = crate::host::repoid::main_worktree(&main).unwrap();
        let a = made(&r, ItemCreate { repo: Some(main.to_string_lossy().into()), ..new_item("A") });
        let b = made(&r, ItemCreate { repo: Some(linked.to_string_lossy().into()), ..new_item("B") });
        assert_eq!((a.repo.as_deref(), b.repo.as_deref()), (Some(want.as_str()), Some(want.as_str())), "two worktrees, one path");
        assert!(a.repo_id.is_some() && a.repo_id == b.repo_id, "the repo id is the label of the one repo");
        let before = items(&r);
        let plain = r.d.join("plain");
        std::fs::create_dir_all(&plain).unwrap();
        assert_eq!(code(r.t.item_create(&ItemCreate { repo: Some(plain.to_string_lossy().into()), ..new_item("C") }, &r.by)), ErrorCode::InvalidArgs);
        assert_eq!(code(r.t.item_edit(&ItemEdit { id: a.id.clone(), repo: Some(plain.to_string_lossy().into()), ..Default::default() }, &r.by)), ErrorCode::InvalidArgs);
        assert_eq!((items(&r), r.t.item_get(&a.id, &r.by).unwrap().repo.as_deref()), (before, Some(want.as_str())), "nothing was written");
        let _ = std::fs::remove_dir_all(&r.d);
    }

    #[test]
    fn a_repo_id_gives_no_right() {
        let r = rig("repo-c");
        let (x, y) = (repo(&r.d, "x"), repo(&r.d, "y"));
        for p in [&x, &y] {
            std::fs::write(Path::new(p).join(".git").join("config"), "[remote \"origin\"]\n\turl = https://h/o/same\n").unwrap();
        }
        let a = made(&r, ItemCreate { status: Some(ItemStatus::Todo), repo: Some(x.clone()), ..new_item("A") });
        let b = made(&r, ItemCreate { status: Some(ItemStatus::Todo), repo: Some(y.clone()), ..new_item("B") });
        assert!(a.repo_id.is_some() && a.repo_id == b.repo_id, "two folders of one origin have one repo id");
        assert_eq!((a.repo.as_deref(), b.repo.as_deref()), (Some(x.as_str()), Some(y.as_str())), "each keeps its own path");
        let (ta, tb) = (task(&r, "ta", HANG), task(&r, "tb", HANG));
        r.t.item_link(&ItemLink { item: a.id.clone(), task: ta.id.clone() }, &r.by).unwrap();
        r.t.item_link(&ItemLink { item: b.id.clone(), task: tb.id.clone() }, &r.by).unwrap();
        // A loses its folder: the id it shares with B gives it nothing, while B, with its own folder, still starts
        let a = r.t.item_edit(&ItemEdit { id: a.id.clone(), clear: vec!["repo".into()], ..Default::default() }, &r.by).unwrap();
        assert_eq!(a.repo_id, None, "the label follows the folder");
        let start = |t: &Task| r.t.start(&ExecutionStart { task: t.id.clone(), runtime: Some("fake".into()), ..Default::default() });
        assert_eq!(start(&ta).unwrap_err().code, ErrorCode::InvalidArgs, "no folder, no start, whatever the repo id of another Việc");
        assert_eq!(r.t.get(&ta.id).unwrap().executions.len(), 0);
        let run = start(&tb).unwrap();
        wait_for("the run to go", || r.t.get(&tb.id).unwrap().executions[0].observed == ExecutionObserved::Running);
        r.t.cancel_execution(&run.id).unwrap();
        wait_for("the run to end", || r.t.get(&tb.id).unwrap().executions[0].observed == ExecutionObserved::Exited);
        assert_eq!(r.t.item_get(&b.id, &r.by).unwrap().repo.as_deref(), Some(y.as_str()), "B's folder is as it was");
        // no command takes a repo id: it is not a field of any of them
        for j in [json!({ "title": "x", "type": "task", "repoId": "r" }), json!({ "id": "x", "repoId": "r" })] {
            assert!(serde_json::from_value::<ItemCreate>(j.clone()).is_err() && serde_json::from_value::<ItemEdit>(j).is_err());
        }
        assert!(serde_json::from_value::<ItemList>(json!({ "repoId": "r" })).is_err());
        assert!(serde_json::from_value::<ItemLink>(json!({ "item": "a", "task": "b", "repoId": "r" })).is_err());
        let _ = std::fs::remove_dir_all(&r.d);
    }

    #[test]
    fn a_link_to_a_viec_with_no_repo_is_refused() {
        let r = rig("repo-d");
        let i = made(&r, ItemCreate { status: Some(ItemStatus::Todo), ..new_item("no repo") });
        let t = task(&r, "t", "p");
        let e = r.t.item_link(&ItemLink { item: i.id.clone(), task: t.id.clone() }, &r.by).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs);
        assert!(e.message.contains("repo"), "{}", e.message);
        assert_eq!(r.t.store.item_of_task(&t.id).unwrap(), None);
        let _ = std::fs::remove_dir_all(&r.d);
    }

    #[test]
    fn a_start_is_refused_after_the_repo_was_cleared_and_a_going_run_goes_on() {
        let r = rig("repo-e");
        let repo = repo(&r.d, "r");
        let i = made(&r, ItemCreate { status: Some(ItemStatus::Todo), repo: Some(repo), ..new_item("A") });
        let t = task(&r, "t", HANG);
        r.t.item_link(&ItemLink { item: i.id.clone(), task: t.id.clone() }, &r.by).unwrap();
        let run = r.t.start(&ExecutionStart { task: t.id.clone(), runtime: Some("fake".into()), ..Default::default() }).unwrap();
        wait_for("the run to go", || r.t.get(&t.id).unwrap().executions[0].observed == ExecutionObserved::Running);
        r.t.item_edit(&ItemEdit { id: i.id.clone(), clear: vec!["repo".into()], ..Default::default() }, &r.by).unwrap();
        assert_eq!(r.t.get(&t.id).unwrap().executions[0].observed, ExecutionObserved::Running, "a run that is going goes on (G0)");
        r.t.cancel_execution(&run.id).unwrap();
        wait_for("the run to end", || r.t.get(&t.id).unwrap().executions[0].observed == ExecutionObserved::Exited);
        let e = r.t.start(&ExecutionStart { task: t.id.clone(), runtime: Some("fake".into()), ..Default::default() }).unwrap_err();
        assert!(e.code == ErrorCode::InvalidArgs && e.message.contains("repo"), "{e:?}");
        assert_eq!(r.t.get(&t.id).unwrap().executions.len(), 1, "no run was made");
        let _ = std::fs::remove_dir_all(&r.d);
    }

    #[test]
    fn after_the_repo_is_set_the_link_and_the_start_work() {
        let r = rig("repo-f");
        let i = made(&r, ItemCreate { status: Some(ItemStatus::Todo), ..new_item("A") });
        let t = task(&r, "t", HANG);
        let link = ItemLink { item: i.id.clone(), task: t.id.clone() };
        assert_eq!(code(r.t.item_link(&link, &r.by)), ErrorCode::InvalidArgs);
        let repo = repo(&r.d, "r");
        r.t.item_edit(&ItemEdit { id: i.id.clone(), repo: Some(repo), ..Default::default() }, &r.by).unwrap();
        r.t.item_link(&link, &r.by).unwrap();
        let run = r.t.start(&ExecutionStart { task: t.id.clone(), runtime: Some("fake".into()), ..Default::default() }).unwrap();
        wait_for("the run to go", || r.t.get(&t.id).unwrap().executions[0].observed == ExecutionObserved::Running);
        r.t.cancel_execution(&run.id).unwrap();
        wait_for("the run to end", || r.t.get(&t.id).unwrap().executions[0].observed == ExecutionObserved::Exited);
        let _ = std::fs::remove_dir_all(&r.d);
    }

    // ---- the scans (AC13 d and AC27): the source of the crate, read as text ----

    /// Every `.rs` file of the crate with its path under `src/`, but the files of tests.
    fn sources() -> Vec<(String, String)> {
        fn walk(dir: &Path, root: &Path, out: &mut Vec<(String, String)>) {
            for e in std::fs::read_dir(dir).unwrap().flatten() {
                let p = e.path();
                if p.is_dir() {
                    walk(&p, root, out);
                    continue;
                }
                let name = p.file_name().unwrap().to_string_lossy().into_owned();
                if !name.ends_with(".rs") || name == "tests.rs" || name.ends_with("_tests.rs") {
                    continue;
                }
                let rel = p.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
                out.push((rel, std::fs::read_to_string(&p).unwrap()));
            }
        }
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut out = vec![];
        walk(&root, &root, &mut out);
        out
    }

    /// The source with the inside of every comment, string and char literal blanked (line breaks kept), so a brace in one is not counted.
    fn masked(src: &str) -> String {
        let c: Vec<char> = src.chars().collect();
        let blank = |ch: char| if ch == '\n' { '\n' } else { ' ' };
        let (mut out, mut i) = (String::with_capacity(src.len()), 0);
        while i < c.len() {
            if c[i] == '/' && c.get(i + 1) == Some(&'/') {
                while i < c.len() && c[i] != '\n' {
                    out.push(' ');
                    i += 1;
                }
                continue;
            }
            if c[i] == 'r' && (i == 0 || !(c[i - 1].is_alphanumeric() || c[i - 1] == '_')) {
                let hashes = c[i + 1..].iter().take_while(|x| **x == '#').count();
                if c.get(i + 1 + hashes) == Some(&'"') {
                    // r#"..."#: to the closing quote followed by as many hashes
                    let close: Vec<char> = std::iter::once('"').chain(std::iter::repeat_n('#', hashes)).collect();
                    out.extend(std::iter::repeat_n(' ', hashes + 2));
                    i += hashes + 2;
                    while i < c.len() && !c[i..].starts_with(&close) {
                        out.push(blank(c[i]));
                        i += 1;
                    }
                    let end = (i + close.len()).min(c.len());
                    out.extend(std::iter::repeat_n(' ', end - i));
                    i = end;
                    continue;
                }
            }
            if c[i] == '"' {
                out.push(' ');
                i += 1;
                while i < c.len() && c[i] != '"' {
                    if c[i] == '\\' {
                        out.push(' ');
                        i += 1;
                    }
                    if i < c.len() {
                        out.push(blank(c[i]));
                        i += 1;
                    }
                }
                if i < c.len() {
                    out.push(' ');
                    i += 1;
                }
                continue;
            }
            if c[i] == '\'' {
                // a char literal ('x' or an escape); a lifetime is left as it is
                let end = if c.get(i + 1) == Some(&'\\') { c[i + 2..].iter().take(12).position(|x| *x == '\'').map(|p| i + 3 + p) } else if c.get(i + 2) == Some(&'\'') { Some(i + 3) } else { None };
                if let Some(end) = end {
                    out.extend(std::iter::repeat_n(' ', end - i));
                    i = end;
                    continue;
                }
            }
            out.push(c[i]);
            i += 1;
        }
        out
    }

    /// The text of a file without its test items: every item under `#[cfg(test)]` is removed (a `mod tests { ... }` by brace count, a `mod x;`
    /// or a `use` by its `;`), never the rest of the file at the first one (that would drop real code), and without comment lines.
    fn without_tests(src: &str) -> String {
        let lines: Vec<&str> = src.lines().collect();
        let mask = masked(src);
        let code: Vec<&str> = mask.lines().collect();
        let (mut out, mut i) = (String::new(), 0);
        while i < lines.len() {
            if lines[i].trim_start().starts_with("#[cfg(test)]") || lines[i].trim_start().starts_with("#[cfg(all(test") {
                let mut j = i + 1;
                while j < lines.len() && (lines[j].trim_start().starts_with("#[") || lines[j].trim_start().starts_with("//")) {
                    j += 1;
                }
                let (mut depth, mut opened) = (0i32, false);
                while j < lines.len() {
                    let mut ended = false;
                    for ch in code[j].chars() {
                        match ch {
                            '{' => (depth, opened) = (depth + 1, true),
                            '}' => depth -= 1,
                            ';' if !opened => ended = true,
                            _ => {}
                        }
                    }
                    j += 1;
                    if ended || (opened && depth <= 0) {
                        break;
                    }
                }
                i = j;
                continue;
            }
            if !lines[i].trim_start().starts_with("//") {
                out.push_str(lines[i]);
                out.push('\n');
            }
            i += 1;
        }
        out
    }

    fn prod_sources() -> Vec<(String, String)> {
        sources()
            .into_iter()
            .map(|(p, s)| {
                let cut = without_tests(&s);
                assert!(!cut.contains("#[test]") && !cut.contains("mod tests"), "{p}: a test is left after the cut");
                (p, cut)
            })
            .collect()
    }

    /// The files that hold `pat` as a call (a definition `fn name(` is not one) and how often.
    fn calls(files: &[(String, String)], name: &str) -> Vec<(String, usize)> {
        let pat = format!("{name}(");
        files
            .iter()
            .filter_map(|(p, s)| {
                let n = s.matches(&pat).count() - s.matches(&format!("fn {pat}")).count();
                (n > 0).then(|| (p.clone(), n))
            })
            .collect()
    }

    #[test]
    fn the_status_of_a_viec_is_written_only_where_g4_and_g5_allow() {
        let files = prod_sources();
        assert!(files.iter().any(|(p, s)| p == "host/tasks/items.rs" && s.contains("pub fn item_close_by")), "the cut kept the real code");
        let sorted = |mut v: Vec<(String, usize)>| {
            v.sort();
            v
        };
        let at = |names: [&str; 1]| names.map(|n| (n.to_string(), 1)).to_vec();
        assert_eq!(sorted(calls(&files, "item_close_by")), [("host/server.rs".to_string(), 1), ("host/tasks/phone_web.rs".to_string(), 1)], "the close has two callers outside tests: the item.close arm and the phone page's close");
        assert_eq!(calls(&files, "item_status_write"), [("host/tasks/items.rs".to_string(), 2)], "the status write has two callers, the close and the move");
        assert_eq!(calls(&files, "ItemDecider::from_proven_key"), [("host/server.rs".to_string(), 1)], "one place makes the Desktop's decider");
        // the phone's decider is made in one place, from the row its token proved (the id, never the name), and its close is reached once, after
        // the PIN block
        assert_eq!(calls(&files, "ItemDecider::phone"), at(["host/tasks/phone_web.rs"]), "one place makes a phone's decider");
        assert_eq!(calls(&files, "phone_web_close"), at(["host/tasks/phone_web.rs"]));
        let web = &files.iter().find(|(p, _)| p == "host/tasks/phone_web.rs").unwrap().1;
        assert!(web.contains("ItemDecider::phone(&device.id)"), "the id of the device the token proved, not its name");
        let decide = web.split("fn phone_web_decide").nth(1).unwrap().split("\n    fn ").next().unwrap();
        let (pin, close) = (decide.rfind("phone_web_pin_wrong(").unwrap(), decide.find("phone_web_close(").unwrap());
        assert!(pin < close && decide.matches("phone_web_close(").count() == 1, "the close is reached once, after the PIN block");
        assert_eq!(calls(&files, "wfrun_start_item"), [("host/server.rs".to_string(), 1)], "the start that links has one caller outside tests: the wfrun.start arm");
        let items = &files.iter().find(|(p, _)| p == "host/tasks/items.rs").unwrap().1;
        let close = items.split("pub fn item_close_by").nth(1).unwrap().split("pub fn item_move_by").next().unwrap();
        let rest = items.replace(close, "");
        let named_done = |s: &str| s.lines().filter(|l| l.contains("item_status_write(") && !l.contains("fn item_status_write(") && l.contains("ItemStatus::Done")).count();
        assert_eq!((named_done(close), named_done(&rest)), (1, 0), "only the close passes Xong to the status write");
        assert!(close.contains("item_status_write("), "and that call is in the close");
        // a write of a Việc is in the Việc's store file, its table is made by step 28 only
        for pat in ["INSERT INTO work_items", "UPDATE work_items", "DELETE FROM work_items", "SET work_item_id"] {
            let at: Vec<&str> = files.iter().filter(|(_, s)| s.contains(pat)).map(|(p, _)| p.as_str()).collect();
            // V1 has no delete of a Việc: the pattern is held for the day one exists
            assert_eq!(at, if pat.starts_with("DELETE") { vec![] } else { vec!["host/store/items.rs"] }, "{pat}");
        }
        let made: Vec<&str> = files.iter().filter(|(_, s)| s.contains("CREATE TABLE work_items")).map(|(p, _)| p.as_str()).collect();
        assert_eq!(made, ["host/store.rs"]);
        assert_eq!(files.iter().find(|(p, _)| p == "host/store.rs").unwrap().1.matches("CREATE TABLE work_items").count(), 1);
    }

    #[test]
    fn no_module_that_builds_a_prompt_reads_a_viec() {
        let words = ["WorkItem", "item_get(", "item_list(", "work_items", ".criteria"];
        let mut checked = 0;
        for (p, s) in prod_sources() {
            if !(p == "host/steprun.rs" || p.starts_with("host/runtime/") || ["host/tasks/engine.rs", "host/tasks/orchestrator.rs", "host/tasks/subtask.rs", "host/tasks.rs"].contains(&p.as_str())) {
                continue;
            }
            checked += 1;
            for w in words {
                assert!(!s.contains(w), "{p} reads a Việc: {w}");
            }
        }
        assert!(checked >= 6, "the files of the prompts were found ({checked})");
        // what they may do: ask the one start check, which answers a code and a fixed message
        assert!(prod_sources().iter().any(|(p, s)| p == "host/tasks/engine.rs" && s.contains("item_start_refusal(")));
    }

    #[test]
    fn the_phone_reads_viec_only_through_its_own_read() {
        let files = prod_sources();
        let only_web = |name: &str| assert_eq!(calls(&files, name), [("host/tasks/phone_web.rs".to_string(), 1)], "{name}");
        only_web("phone_items");
        only_web("phone_going");
        assert!(!calls(&files, "item_board").iter().any(|(p, _)| p == "host/tasks/phone_web.rs"), "the Desktop's board is not the phone's read");
        // the shared statement has callers in the store only
        assert!(!calls(&files, "phone_going_in").iter().any(|(p, _)| p != "host/store/item_view.rs"));
    }

    /// V1-8 (12.9, AC18): the one reader of a Việc's stored status row that starts work is the column rule's trigger. It has one caller, the move
    /// (never the close, which a phone also reaches); it and the fire name the Desktop; and the compare that decides at the insert reads only a row
    /// the Desktop decided.
    #[test]
    fn the_column_trigger_has_one_caller_the_move_and_reads_only_the_desktops_row() {
        let files = prod_sources();
        assert_eq!(calls(&files, "column_trigger"), [("host/tasks/items.rs".to_string(), 1)], "one caller");
        let items = &files.iter().find(|(p, _)| p == "host/tasks/items.rs").unwrap().1;
        let close = items.split("pub fn item_close_by").nth(1).unwrap().split("pub fn item_move_by").next().unwrap();
        let mv = items.split("pub fn item_move_by").nth(1).unwrap().split("pub fn item_block").next().unwrap();
        assert!(!close.contains("column_trigger("), "a close never reaches the trigger");
        assert!(mv.contains("column_trigger("), "the move does");
        let rules = &files.iter().find(|(p, _)| p == "host/tasks/column_rules.rs").unwrap().1;
        for name in ["pub(super) fn column_trigger", "pub(super) fn column_rule_fire"] {
            let body = rules.split(name).nth(1).unwrap_or_else(|| panic!("no {name}")).split("\n    }\n").next().unwrap();
            assert!(body.contains("CLIENT_DESKTOP"), "{name} names the Desktop");
        }
        let store = &files.iter().find(|(p, _)| p == "host/store/column_rules.rs").unwrap().1;
        let compare = store.split("fn rule_expect_in").nth(1).unwrap().split("\n}\n").next().unwrap();
        assert!(compare.contains("decided_by = 'desktop'"), "the insert's compare reads only a row the Desktop decided");
    }

    #[test]
    fn the_phone_chat_and_the_rules_read_no_viec() {
        let files = prod_sources();
        let find = |p: &str| files.iter().find(|(f, _)| f == p).unwrap_or_else(|| panic!("{p} was not found")).1.clone();
        let chat = ["WorkItem", "item_get(", "item_list(", "item_board(", "item_close_by(", "work_items", ".criteria", "ItemStatus::", "item.moved"];
        for f in ["host/tasks/phone.rs", "host/tasks/phone_ops.rs", "host/tasks/phone_gateway.rs"] {
            let text = find(f);
            for w in chat {
                assert!(!text.contains(w), "{f} reads a Việc: {w}");
            }
        }
        // V1-8 edits this on purpose, with the test that a phone's close starts no rule
        for f in ["host/tasks/monitors.rs", "host/tasks/reactions.rs"] {
            let text = find(f);
            for w in ["ItemStatus::", "item.moved", "WorkItem"] {
                assert!(!text.contains(w), "{f} reads a Việc: {w}");
            }
        }
    }
}

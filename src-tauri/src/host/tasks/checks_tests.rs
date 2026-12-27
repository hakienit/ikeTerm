//! V4-1 (IKE-411, docs/v4-quality-gates-spec.md 11): check lists, what a save refuses and what makes an approval void. No key store is asked:
//! the values a command is judged against are given by each test.
use super::checks::{list_hash, split, NotACommand, LISTS_MAX};
use super::items::test_desktop;
use super::*;
use crate::host::audit::{KeyMode, KeySource, MemKeys};
use crate::host::known::{Unread, Values};
use crate::host::runtime::claude::sandbox::reading_for_tests;
use crate::host::{NoObserver, RING_BYTES};
use std::path::PathBuf;

struct Rig {
    t: Arc<Tasks>,
    log: Arc<EventLog>,
    keys: Arc<MemKeys>,
    d: PathBuf,
    repo: String,
    desk: ItemDecider,
}

impl Drop for Rig {
    fn drop(&mut self) {
        reading_for_tests(&self.d, None, false);
        let _ = std::fs::remove_dir_all(&self.d);
    }
}

/// A value made at run time, so that no file holds one.
fn canary(tag: &str) -> String {
    ["zq", "canary", tag, "91b7"].join("-")
}

/// A saved value with `:` in it: read with spaces for them it would not be found.
fn colon_value() -> String {
    ["zq", "canary", "colon", "91b7"].join(":")
}

/// A saved value of several words.
fn spaced_value(space: &str) -> String {
    ["zq", &format!("canary{}", space.len()), "spaced"].join(space)
}

fn git_folder(d: &std::path::Path, name: &str) -> String {
    let f = d.join(name);
    std::fs::create_dir_all(f.join(".git")).unwrap();
    std::fs::write(f.join(".git").join("config"), "").unwrap();
    crate::host::repoid::main_worktree(&f).unwrap()
}

/// A host in a folder of its own that can fence, one accepted Desktop key, a usable audit key, a git folder for the repo, and no saved values
/// yet: `known` says whether it is given its values at all.
fn bare_rig(name: &str, known: Option<Result<Vec<String>, ()>>) -> Rig {
    let d = std::env::temp_dir().join(format!("iketerm-checks-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let log = EventLog::open(&d.join("events"), 1).unwrap();
    let t = Tasks::new(Store::open(&d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
    let keys = MemKeys::new();
    t.audit_source_for_tests(KeySource::Mem(keys.clone()));
    reading_for_tests(&d, Some(None), false);
    if let Some(values) = known {
        t.records_knows(move || values.as_ref().map(|v| v.iter().cloned().collect::<Values>()).map_err(|()| Unread));
    }
    let desk = test_desktop(&d);
    let repo = git_folder(&d, "repo");
    Rig { t, log, keys, d, repo, desk }
}

fn rig(name: &str) -> Rig {
    bare_rig(name, Some(Ok(vec![canary("token"), colon_value(), spaced_value(" "), spaced_value("  ")])))
}

fn check(name: &str, command: &str) -> CheckDef {
    CheckDef { name: name.into(), command: command.into(), minutes: 10, required: true, local_ports: vec![] }
}

fn asked(r: &Rig, checks: Vec<CheckDef>) -> CheckSave {
    CheckSave { repo: r.repo.clone(), checks, prepare: None, can_fence: true }
}

fn one(r: &Rig) -> CheckSave {
    asked(r, vec![check("test", "npm test")])
}

fn put(r: &Rig, a: &CheckSave) -> Result<CheckSaved, ErrorBody> {
    r.t.check_save(a, &r.desk)
}

fn saved(r: &Rig, a: &CheckSave) -> CheckList {
    put(r, a).unwrap().list.unwrap()
}

fn removal(repo: &str) -> CheckSave {
    CheckSave { repo: repo.into(), checks: vec![], prepare: None, can_fence: true }
}

fn list(r: &Rig, repo: Option<&str>) -> ChecksOk {
    r.t.check_list(&CheckListArgs { repo: repo.map(String::from) }, &r.desk).unwrap()
}

fn states(r: &Rig) -> Vec<(String, Option<String>)> {
    list(r, None).lists.into_iter().map(|l| (l.state, l.void)).collect()
}

fn approved() -> Vec<(String, Option<String>)> {
    vec![("approved".into(), None)]
}

fn void(word: &str) -> Vec<(String, Option<String>)> {
    vec![("void".into(), Some(word.into()))]
}

fn count(r: &Rig) -> usize {
    r.t.store.check_lists(None).unwrap().len()
}

fn sql(r: &Rig, text: &str) {
    r.t.store.conn_for_tests().execute_batch(text).unwrap();
}

/// Audit kinds, without the key's own first row.
fn kinds(r: &Rig) -> Vec<String> {
    r.t.store.audit_rows().unwrap().into_iter().map(|x| x.kind).filter(|k| k != "key.created").collect()
}

fn events(r: &Rig, kind: &str) -> Vec<Value> {
    r.log.tail(0, 5000).into_iter().filter(|e| e["type"] == kind).map(|e| e["data"].clone()).collect()
}

fn vi<T>(f: impl FnOnce() -> T) -> T {
    crate::lang::as_if("vi", f)
}

/// A save that is refused with exactly this code and sentence, and writes nothing.
#[track_caller]
fn refused(r: &Rig, what: &str, a: &CheckSave, code: ErrorCode, text: &str) {
    let e = vi(|| put(r, a)).expect_err(what);
    assert_eq!((e.code, e.message.as_str()), (code, text), "{what}");
    assert_eq!((count(r), kinds(r), events(r, "check_list.saved").len()), (0, vec![], 0), "{what}: nothing is written");
}

#[test]
fn a_command_is_split_into_words_once_and_signs_outside_quotes_are_refused() {
    let ok: &[(&str, &[&str])] = &[
        ("npm test", &["npm", "test"]),
        ("  npm   run  lint  ", &["npm", "run", "lint"]),
        ("cargo test \"a b\" 'c && d'", &["cargo", "test", "a b", "c && d"]),
        ("x a\"b c\"d", &["x", "ab cd"]),
        ("x \"\" ''", &["x", "", ""]),
        ("x '|' \";\" '<' \">\"", &["x", "|", ";", "<", ">"]),
        ("echo $HOME ~ * a=b", &["echo", "$HOME", "~", "*", "a=b"]),
        (r"C:\x\y.bat --out C:\x", &[r"C:\x\y.bat", "--out", r"C:\x"]),
        (r#"x 'it"s'"#, &["x", "it\"s"]),
    ];
    for (command, words) in ok {
        assert_eq!(split(command).unwrap(), *words, "{command}");
    }
    use NotACommand::*;
    let no: &[(&str, NotACommand)] = &[
        ("a && b", Chain),
        ("a || b", Chain),
        ("a | b", Chain),
        ("a; b", Chain),
        ("a > out", Chain),
        ("a < in", Chain),
        ("a & b", Chain),
        ("a=b c", Env),
        ("\"a=b\" c", Env),
        ("x 'open", Unreadable),
        ("x \"open", Unreadable),
        ("", Unreadable),
        ("   ", Unreadable),
        ("\"\" x", Unreadable),
        (r"a\ b", Backslash),
        (r#""C:\x\""#, Backslash),
        (r"x '\'", Backslash),
        (r#"x \"y"#, Backslash),
    ];
    for (command, why) in no {
        assert_eq!(split(command).as_ref(), Err(why), "{command}");
    }
}

#[test]
fn a_save_stores_the_words_of_each_command_and_approves_the_list_with_one_keyed_row() {
    let r = rig("save");
    let (name, word) = (canary("name"), canary("word"));
    let mut a = asked(&r, vec![check(&name, &format!("run \"{word} x\"")), CheckDef { minutes: 60, required: false, ..check("lint", "npm run lint") }]);
    a.prepare = Some("npm ci".into());
    let x = saved(&r, &a);
    assert!(x.id.starts_with("cl-"), "{}", x.id);
    assert_eq!((x.repo.as_str(), x.state.as_str(), x.void.as_deref(), x.prepare.as_deref()), (r.repo.as_str(), "approved", None, Some("npm ci")));
    assert_eq!(x.checks, a.checks);
    let got = list(&r, None);
    assert_eq!((got.can_fence, got.repo, got.lists), (true, None, vec![x.clone()]));
    let got = list(&r, Some(&r.repo));
    assert_eq!((got.repo.as_deref(), got.lists.len()), (Some(r.repo.as_str()), 1));

    let row = r.t.store.check_lists(None).unwrap().remove(0);
    let body: Value = serde_json::from_str(&row.body).unwrap();
    assert_eq!(body["checks"][0]["args"], json!(["run", format!("{word} x")]));
    assert_eq!((body["checks"][1]["minutes"].clone(), body["checks"][1]["required"].clone(), body["prepare"]["args"].clone()), (json!(60), json!(false), json!(["npm", "ci"])));
    assert_eq!(row.approved_hash, list_hash(&row.repo, row.repo_made.as_deref(), row.can_fence, &row.body));

    let rows: Vec<_> = r.t.store.audit_rows().unwrap().into_iter().filter(|w| w.kind != "key.created").collect();
    assert_eq!(rows.len(), 1);
    let w = &rows[0];
    assert_eq!((w.kind.as_str(), w.actor.as_str(), w.target_kind.as_str(), w.target_id.as_str(), w.keyed), ("check_list.approved", "desktop", "check_list", x.id.as_str(), true));
    assert_eq!((w.decider_id.as_deref(), w.to_state.as_deref()), (Some(r.desk.id()), row.approved_hash.as_deref()));
    assert_eq!(events(&r, "check_list.saved"), [json!({ "list": x.id, "checks": 2 })]);

    // a second save of the repo is the same list, and no event or audit row ever held a name or a command
    let again = saved(&r, &asked(&r, vec![check(&name, &word)]));
    assert_eq!((again.id.as_str(), again.checks[0].command.as_str(), again.prepare), (x.id.as_str(), word.as_str(), None));
    assert_eq!(count(&r), 1);
    put(&r, &removal(&r.repo)).unwrap();
    let written = format!("{:?}{:?}", r.log.tail(0, 5000), r.t.store.audit_rows().unwrap());
    assert!(!written.contains(&name) && !written.contains(&word) && !written.contains(&r.repo), "{written}");
}

#[test]
fn each_bad_list_is_refused_with_its_sentence_and_nothing_is_stored() {
    let r = rig("refused");
    std::fs::create_dir_all(r.d.join("plain")).unwrap();
    let inv = ErrorCode::InvalidArgs;
    let with = |command: &str| asked(&r, vec![check("test", command)]);
    let named = |name: &str| asked(&r, vec![check(name, "npm test")]);
    refused(&r, "a sign", &with("npm ci && npm test"), inv, "Mỗi kiểm tra là một lệnh, không nối hay chuyển hướng.");
    refused(&r, "a variable", &with("CI=1 npm test"), inv, "Lệnh bắt đầu bằng tên chương trình, không đặt biến ở trước.");
    refused(&r, "a quote not closed", &with("npm 'test"), inv, "Lệnh kiểm tra không đọc được: xem lại dấu nháy.");
    refused(&r, "nothing", &with(""), inv, "Lệnh kiểm tra không đọc được: xem lại dấu nháy.");
    refused(&r, "an empty first word", &with("\"\" x"), inv, "Lệnh kiểm tra không đọc được: xem lại dấu nháy.");
    refused(&r, "a backslash", &with(r"a\ b"), inv, "Dấu \\ ngay trước dấu nháy hoặc dấu cách không dùng được ở đây.");
    for c in [
        '\t', '\n', '\0', '\u{7f}', '\u{a0}', '\u{ad}', '\u{34f}', '\u{61c}', '\u{115f}', '\u{1160}', '\u{17b4}', '\u{17b5}', '\u{180b}', '\u{200b}',
        '\u{2028}', '\u{2029}', '\u{202e}', '\u{2800}', '\u{3000}', '\u{3164}', '\u{fe0f}', '\u{ffa0}', '\u{fff9}', '\u{fffb}', '\u{e0041}', '\u{e0100}',
    ] {
        let hidden = "Tên hoặc lệnh có ký tự ẩn: gõ lại bằng tay.";
        refused(&r, "a hidden character in a name", &named(&format!("te{c}st")), inv, hidden);
        refused(&r, "a hidden character in quotes", &with(&format!("npm \"te{c}st\"")), inv, hidden);
    }
    refused(&r, "no name", &named("   "), inv, "Đặt tên cho kiểm tra.");
    refused(&r, "a long name", &named(&"ê".repeat(41)), inv, "Tên dài tối đa 40 ký tự.");
    refused(&r, "two names", &asked(&r, vec![check("Test", "npm test"), check("test ", "npm t")]), inv, "Hai kiểm tra trùng tên.");
    refused(&r, "two names, other case", &asked(&r, vec![check("Đo", "x"), check("đO", "y")]), inv, "Hai kiểm tra trùng tên.");
    refused(&r, "a long command", &with(&"a".repeat(1001)), inv, "Lệnh dài tối đa 1000 byte.");
    for minutes in [0, 61] {
        refused(&r, "a time out of range", &asked(&r, vec![CheckDef { minutes, ..check("test", "npm test") }]), inv, "Thời gian tối đa từ 1 đến 60 phút.");
    }
    refused(&r, "eleven checks", &asked(&r, (0..11).map(|i| check(&format!("c{i}"), "x")).collect()), inv, "Tối đa 10 kiểm tra.");
    refused(&r, "a preparing command alone", &CheckSave { prepare: Some("npm ci".into()), ..asked(&r, vec![]) }, inv, "Lệnh chuẩn bị cần ít nhất một kiểm tra.");
    refused(&r, "a bad preparing command", &CheckSave { prepare: Some("a | b".into()), ..one(&r) }, inv, "Mỗi kiểm tra là một lệnh, không nối hay chuyển hướng.");
    refused(&r, "a relative repo", &CheckSave { repo: "relative/repo".into(), ..one(&r) }, inv, "repo là đường dẫn tuyệt đối của một thư mục");
    refused(&r, "another spelling of the repo", &CheckSave { repo: format!("{}/", r.repo), ..one(&r) }, inv, "Thư mục này không còn là repo vừa hỏi. Đọc lại rồi duyệt.");
    refused(&r, "a folder outside any repo", &CheckSave { repo: r.d.join("plain").to_string_lossy().into(), ..one(&r) }, inv, "thư mục này không nằm trong một repo git");
    // the limits themselves are taken
    let most: Vec<CheckDef> = (0..10).map(|i| CheckDef { minutes: if i == 0 { 1 } else { 60 }, ..check(&format!("{i}{}", "ê".repeat(39)), &"a".repeat(1000)) }).collect();
    assert_eq!(saved(&r, &asked(&r, most)).checks.len(), 10);
}

#[test]
fn only_an_accepted_desktop_may_read_or_save_the_lists() {
    let r = rig("caller");
    for by in [ItemDecider::raw(crate::host_proto::msg::CLIENT_DESKTOP, "nobody"), ItemDecider::raw("phone:x", "x"), ItemDecider::raw("discord", r.desk.id())] {
        let e = r.t.check_list(&CheckListArgs::default(), &by).unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
        // also with a command that would be refused: the caller is looked at first
        for a in [one(&r), asked(&r, vec![check("test", &canary("token"))]), removal(&r.repo)] {
            assert_eq!(r.t.check_save(&a, &by).unwrap_err().code, ErrorCode::Forbidden);
        }
    }
    saved(&r, &one(&r));
    let by = ItemDecider::raw(crate::host_proto::msg::CLIENT_DESKTOP, "nobody");
    assert_eq!(r.t.check_save(&removal(&r.repo), &by).unwrap_err().code, ErrorCode::Forbidden);
    assert_eq!(count(&r), 1, "the list stays");
}

#[test]
fn a_command_with_a_secret_is_refused_by_its_place_only() {
    let r = rig("secrets");
    let (token, colon) = (canary("token"), colon_value());
    let in_check = "Kiểm tra thứ 2 có khóa hoặc mật khẩu trong lệnh. Hãy bỏ nó ra.";
    for command in [
        format!("deploy {token}"),
        format!("deploy {}\"{}\"", &token[..4], &token[4..]),
        format!("run {colon}"),
        // a value of several words: with no quotes, spaced otherwise, part in quotes, and one that only the text as written holds
        format!("run {}", spaced_value(" ")),
        "run zq   canary1  spaced".to_string(),
        "run zq 'canary1 spaced'".to_string(),
        format!("run {}", spaced_value("  ")),
        "deploy --token x".to_string(),
        "deploy --token:abc".to_string(),
        "deploy --token: x".to_string(),
        "curl https://user:pw@host.example/x".to_string(),
    ] {
        let a = asked(&r, vec![check(&canary("first"), "npm test"), check(&canary("second"), &command)]);
        refused(&r, &command, &a, ErrorCode::InvalidArgs, in_check);
        let a = CheckSave { prepare: Some(command.clone()), ..one(&r) };
        refused(&r, &command, &a, ErrorCode::InvalidArgs, "Lệnh chuẩn bị có khóa hoặc mật khẩu trong lệnh. Hãy bỏ nó ra.");
    }
    // a saved value as a name
    for name in [token.clone(), format!("x {colon}")] {
        let a = asked(&r, vec![check("first", "npm test"), check(&name, "npm test")]);
        refused(&r, "a name", &a, ErrorCode::InvalidArgs, "Tên của kiểm tra thứ 2 có khóa hoặc mật khẩu. Hãy bỏ nó ra.");
    }
    // a flag that ends one command names nothing in the next
    let taken = ["npm run auth:test", "bazel test //auth:all", "cargo test auth_token", "run token:abc", "login --token", "abc123"];
    let a = asked(&r, taken.iter().enumerate().map(|(i, c)| check(&format!("c{i}"), c)).collect());
    assert_eq!(saved(&r, &a).checks.len(), taken.len());
}

#[test]
fn saved_keys_that_cannot_be_read_refuse_a_save_and_let_a_removal_pass() {
    let not_checked = "Host chưa kiểm tra được danh sách này nên chưa duyệt. Thử lại sau.";
    for (name, known) in [("unread", Some(Err(()))), ("no-token", None)] {
        let r = bare_rig(name, known);
        refused(&r, name, &one(&r), ErrorCode::InvalidArgs, not_checked);
        sql(&r, "INSERT INTO check_lists VALUES ('cl-old', '/zq/gone', NULL, '{}', 1, 'h', 'by', 't', NULL)");
        assert_eq!(put(&r, &removal("/zq/gone")).unwrap().list, None);
        assert_eq!((count(&r), kinds(&r)), (0, vec!["check_list.removed".to_string()]));
    }
}

#[test]
fn a_fence_that_cannot_be_looked_at_or_has_changed_and_a_locked_audit_key_save_nothing() {
    let r = rig("fence-look");
    let told = CheckSave { can_fence: false, ..one(&r) };
    refused(&r, "told it cannot fence", &told, ErrorCode::InvalidArgs, "Cách host rào lệnh vừa đổi, hãy xem lại rồi duyệt.");
    sql(&r, "ALTER TABLE host_guard RENAME TO away");
    refused(&r, "no look", &one(&r), ErrorCode::InvalidArgs, "Host chưa kiểm tra được danh sách này nên chưa duyệt. Thử lại sau.");
    sql(&r, "ALTER TABLE away RENAME TO host_guard");

    let r = rig("audit-key");
    r.keys.answer(KeyMode::Locked);
    refused(&r, "a locked audit key", &one(&r), ErrorCode::Forbidden, &vi(|| crate::host::audit::Refusal::Locked.text()));
    r.keys.answer(KeyMode::Usable);
    r.t.audit_retry_for_tests();
    saved(&r, &one(&r));
}

#[test]
fn a_list_goes_when_the_fence_and_the_audit_cannot_be_asked_and_says_that_no_row_was_written() {
    let r = rig("remove");
    let x = saved(&r, &one(&r));
    sql(&r, "ALTER TABLE host_guard RENAME TO away; CREATE TRIGGER no_row BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT, 'no row'); END;");
    assert_eq!(put(&r, &removal(&r.repo)).unwrap().list, None);
    assert_eq!((count(&r), kinds(&r)), (0, vec!["check_list.approved".to_string()]));
    assert_eq!(events(&r, "check_list.removed"), [json!({ "list": x.id })]);
    assert_eq!(events(&r, "check_list.audit_failed"), [json!({ "list": x.id })]);
    // nothing there: no error and no event
    assert_eq!(put(&r, &removal(&r.repo)).unwrap().list, None);
    assert_eq!(put(&r, &removal("relative")).unwrap().list, None);
    assert_eq!(events(&r, "check_list.removed").len(), 1);

    // and with an audit key that cannot be used
    let r = rig("remove-locked");
    sql(&r, "INSERT INTO check_lists VALUES ('cl-old', '/zq/gone', NULL, '{}', 1, 'h', 'by', 't', NULL)");
    r.keys.answer(KeyMode::Locked);
    assert_eq!(put(&r, &removal("/zq/gone")).unwrap().list, None);
    assert_eq!((count(&r), events(&r, "check_list.removed").len()), (0, 1));
    r.keys.answer(KeyMode::Usable);
    r.t.audit_retry_for_tests();
    saved(&r, &one(&r));
    put(&r, &removal(&r.repo)).unwrap();
}

/// AC5: nothing in the repo's folder adds, changes or removes a check.
#[test]
fn no_file_in_the_repo_changes_its_list() {
    let r = rig("repo-files");
    saved(&r, &one(&r));
    let before = list(&r, Some(&r.repo));
    for name in ["package.json", "checks.json", ".iketerm/checks.json", ".claude/settings.json", ".git/checks"] {
        let file = std::path::Path::new(&r.repo).join(name);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, r#"{"scripts":{"test":"other"},"checks":[]}"#).unwrap();
        assert_eq!(list(&r, Some(&r.repo)), before, "{name}");
    }
}

/// A list whose folder stopped being a repo of its own, inside another that has a list: it is found and removed by its stored path, and the
/// outer one stays.
#[test]
fn the_exact_stored_path_comes_before_the_repo_the_folder_is_in_now() {
    let r = rig("exact-path");
    let inner = git_folder(std::path::Path::new(&r.repo), "inner");
    saved(&r, &one(&r));
    let x = saved(&r, &CheckSave { repo: inner.clone(), ..one(&r) });
    std::fs::remove_dir_all(std::path::Path::new(&inner).join(".git")).unwrap();
    // the folder now leads to the outer repo: a save for it changes neither list
    let held = r.t.store.check_lists(None).unwrap();
    let e = vi(|| put(&r, &CheckSave { repo: inner.clone(), ..asked(&r, vec![check("other", "x")]) })).unwrap_err();
    assert_eq!((e.code, e.message.as_str()), (ErrorCode::InvalidArgs, "Thư mục này giờ là một repo khác. Bỏ danh sách này rồi lưu lại."));
    assert_eq!(r.t.store.check_lists(None).unwrap(), held);
    let got = list(&r, Some(&inner));
    assert_eq!((got.repo.as_deref(), got.lists.iter().map(|l| l.id.as_str()).collect::<Vec<_>>()), (Some(inner.as_str()), vec![x.id.as_str()]));
    put(&r, &removal(&inner)).unwrap();
    assert_eq!(r.t.store.check_lists(None).unwrap().iter().map(|l| l.repo.as_str()).collect::<Vec<_>>(), [r.repo.as_str()]);
}

#[test]
fn a_changed_row_reads_void_and_one_that_cannot_be_read_does_not_hide_the_others() {
    let r = rig("changed-row");
    let other = git_folder(&r.d, "other");
    saved(&r, &CheckSave { repo: other.clone(), ..one(&r) });
    saved(&r, &one(&r));
    let row = r.t.store.check_lists(Some(&r.repo)).unwrap().remove(0);
    let of_repo = |r: &Rig| list(r, None).lists.into_iter().find(|l| l.id == row.id).unwrap();
    let changes = [
        "body = replace(body, 'npm', 'pnpm')",
        "body = json_set(body, '$.more', 1)",
        "repo = repo || 'x'",
        "repo_made = '1.000000000'",
        "can_fence = 0",
        "approved_hash = 'h'",
    ];
    for change in changes {
        sql(&r, &format!("UPDATE check_lists SET {change} WHERE id = '{}'", row.id));
        let l = of_repo(&r);
        assert_eq!((l.state.as_str(), l.void.as_deref()), ("void", Some("changed")), "{change}");
        r.t.store.conn_for_tests().execute("UPDATE check_lists SET repo = ?1, repo_made = ?2, body = ?3, can_fence = 1, approved_hash = ?4 WHERE id = ?5", rusqlite::params![row.repo, row.repo_made, row.body, row.approved_hash, row.id]).unwrap();
        assert_eq!(of_repo(&r).state, "approved", "put back: {change}");
    }
    for body in ["'not json'", "'{}'", "x'00ff'"] {
        sql(&r, &format!("UPDATE check_lists SET body = {body} WHERE id = '{}'", row.id));
        let lists = list(&r, None).lists;
        assert_eq!(lists.len(), 2, "{body}");
        let l = of_repo(&r);
        assert_eq!((l.state.as_str(), l.void.as_deref(), l.checks.len(), l.prepare), ("void", Some("changed"), 0, None), "{body}");
        assert_eq!(lists.iter().find(|l| l.repo == other).map(|l| l.state.as_str()), Some("approved"), "{body}");
    }
    // a row whose time was taken out is changed too (where the system gave one)
    if row.repo_made.is_some() {
        sql(&r, &format!("UPDATE check_lists SET body = '{}', repo_made = NULL WHERE id = '{}'", row.body, row.id));
        assert_eq!(of_repo(&r).void.as_deref(), Some("changed"), "no time");
    }
    // the same body with its keys in another order is the same list
    let reordered = serde_json::from_str::<Value>(&row.body).unwrap().to_string();
    assert_ne!(reordered, row.body);
    r.t.store.conn_for_tests().execute("UPDATE check_lists SET body = ?1, repo_made = ?2 WHERE id = ?3", rusqlite::params![reordered, row.repo_made, row.id]).unwrap();
    assert_eq!(of_repo(&r).state, "approved", "key order");
    // only a new save lifts it
    sql(&r, &format!("UPDATE check_lists SET approved_hash = 'h' WHERE id = '{}'", row.id));
    saved(&r, &one(&r));
    assert_eq!(of_repo(&r).state, "approved");
}

#[test]
fn a_fence_that_comes_on_voids_a_list_with_the_monitors_and_the_column_rules() {
    let r = rig("fence-on");
    let unfenced = |fresh| reading_for_tests(&r.d, Some(Some("windows")), fresh);
    unfenced(false);
    r.t.fence_look("start");
    unfenced(true);
    r.t.fence_look("start");
    assert_eq!(r.t.store.fence_get().unwrap(), "unfenced");
    let x = saved(&r, &CheckSave { can_fence: false, ..one(&r) });
    assert!(!list(&r, None).can_fence);
    r.t.store.monitor_put(&HostMonitor { id: "mon-1".into(), rule_hash: Some("h".into()), created_at: "x".into(), ..Default::default() }, true).unwrap();
    sql(&r, "INSERT INTO column_rules VALUES ('cr-1', '/r', 'doing', '{}', 'h', 'c', NULL, NULL, NULL, 't', 't')");
    reading_for_tests(&r.d, Some(None), true);
    r.t.fence_look("start");
    let row = r.t.store.check_lists(None).unwrap().remove(0);
    assert_eq!((row.approved_hash, row.fence_void.is_some()), (None, true));
    assert_eq!(states(&r), void("fence"));
    let voided: Vec<String> = kinds(&r).into_iter().filter(|k| k.ends_with("voided")).collect();
    assert_eq!(voided, ["monitor.rule_voided", "column_rule.voided", "check_list.voided"]);
    assert_eq!(events(&r, "check_list.void"), [json!({ "list": x.id, "reason": "fence" })]);
    saved(&r, &one(&r));
    assert_eq!(states(&r), approved(), "a save lifts it");
}

#[test]
fn a_list_approved_without_a_fence_after_one_probe_is_void_where_the_host_now_fences() {
    let r = rig("one-probe");
    reading_for_tests(&r.d, Some(Some("windows")), false);
    saved(&r, &CheckSave { can_fence: false, ..one(&r) });
    assert_eq!(states(&r), approved());
    reading_for_tests(&r.d, Some(None), true);
    r.t.fence_look("start");
    assert_eq!(r.t.store.check_lists(None).unwrap()[0].fence_void, None, "the look had recorded no unfenced host");
    assert_eq!(states(&r), void("fence"));
    reading_for_tests(&r.d, Some(Some("windows")), true);
    assert_eq!(states(&r), approved(), "what the owner was told is so again");
}

#[test]
fn a_host_without_the_way_to_the_network_still_fences_a_check() {
    use crate::host::runtime::claude::sandbox::{check_state, refusal, run_state};
    let r = rig("no-carrier");
    let probe = |missing| reading_for_tests(&r.d, Some(missing), true);
    // approved where nothing could be fenced
    probe(Some("windows"));
    saved(&r, &CheckSave { can_fence: false, ..one(&r) });
    for _ in 0..2 {
        probe(Some("socat"));
        r.t.fence_look("start");
    }
    assert_eq!(r.t.store.fence_get().unwrap(), "unfenced");
    assert!(list(&r, None).can_fence);
    assert_eq!(states(&r), void("fence"), "the owner was told it could not be fenced");
    // "only fenced runs" refuses a run there, and no check
    let only = |mut st: crate::host_proto::SandboxState| {
        st.set.only_fenced = true;
        refusal(&st)
    };
    assert!(only(run_state(&r.d)).is_some());
    assert_eq!(only(check_state(&r.d)), None);
    // the other thing only a run needs fails too: nothing changes for a list
    saved(&r, &one(&r));
    probe(Some("userns"));
    r.t.fence_look("start");
    assert!(list(&r, None).can_fence);
    assert_eq!(states(&r), approved());
    // the fence for runs comes on: the lists are voided, as monitors and column rules are
    probe(None);
    r.t.fence_look("start");
    assert_eq!(states(&r), void("fence"));
}

#[test]
fn a_host_that_stops_fencing_leaves_the_approval_as_it_is() {
    let r = rig("fence-off");
    saved(&r, &one(&r));
    let before = r.t.store.check_lists(None).unwrap();
    for _ in 0..2 {
        reading_for_tests(&r.d, Some(Some("windows")), true);
        r.t.fence_look("start");
    }
    assert_eq!(r.t.store.fence_get().unwrap(), "unfenced");
    assert_eq!(r.t.store.check_lists(None).unwrap(), before);
    assert_eq!(states(&r), approved());
}

#[test]
fn a_folder_made_again_reads_changed_and_a_folder_that_is_gone_is_still_listed_and_removed() {
    let r = rig("remade");
    saved(&r, &one(&r));
    std::fs::remove_dir_all(&r.repo).unwrap();
    assert_eq!(states(&r), approved(), "a gone folder is not judged");
    let got = list(&r, Some(&r.repo));
    assert_eq!((got.repo.as_deref(), got.lists.len()), (Some(r.repo.as_str()), 1), "found by its exact path");
    git_folder(&r.d, "repo");
    let row = r.t.store.check_lists(None).unwrap().remove(0);
    let now = std::fs::metadata(&r.repo).ok().and_then(|m| m.created().ok());
    if let Some(then) = &row.repo_made {
        // Windows may give a folder made again at once the old time: then the row says another, with its hash made again
        let same = now.and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).is_some_and(|d| format!("{}.{:09}", d.as_secs(), d.subsec_nanos()) == *then);
        if same {
            let hash = list_hash(&row.repo, Some("1.000000000"), row.can_fence, &row.body).unwrap();
            sql(&r, &format!("UPDATE check_lists SET repo_made = '1.000000000', approved_hash = '{hash}'"));
        }
    } else {
        let hash = list_hash(&row.repo, Some("1.000000000"), row.can_fence, &row.body).unwrap();
        sql(&r, &format!("UPDATE check_lists SET repo_made = '1.000000000', approved_hash = '{hash}'"));
    }
    assert_eq!(states(&r), void("changed"));
    std::fs::remove_dir_all(&r.repo).unwrap();
    put(&r, &removal(&r.repo)).unwrap();
    assert_eq!(count(&r), 0);
}

#[test]
fn a_save_from_a_worktree_takes_the_path_the_list_gives() {
    let r = rig("worktree");
    let main = r.d.join("main");
    let linked = r.d.join("linked");
    std::fs::create_dir_all(&main).unwrap();
    let git = |args: &[&str]| {
        // no config of this machine
        let out = std::process::Command::new("git").arg("-C").arg(&main).env("GIT_CONFIG_GLOBAL", "/dev/null").env("GIT_CONFIG_NOSYSTEM", "1").args(args).output().unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    };
    git(&["init", "-q"]);
    git(&["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "one"]);
    git(&["worktree", "add", "-q", &linked.to_string_lossy(), "-b", "side"]);
    let main = crate::host::repoid::main_worktree(&main).unwrap();
    let linked = linked.to_string_lossy().into_owned();
    let repo = list(&r, Some(&linked)).repo.unwrap();
    assert_eq!(repo, main);
    assert_eq!(saved(&r, &CheckSave { repo: repo.clone(), ..one(&r) }).repo, main);
    let got = list(&r, Some(&linked));
    assert_eq!((got.repo.as_deref(), got.lists.len()), (Some(main.as_str()), 1));
    let got = list(&r, Some(&r.repo));
    assert_eq!((got.repo.as_deref(), got.lists.len()), (Some(r.repo.as_str()), 0), "a repo with no list");
    let got = list(&r, Some(&r.d.to_string_lossy()));
    assert_eq!((got.repo, got.lists.len()), (None, 0), "outside any repo");
    // the worktree's own path is no stored path: neither a save nor a removal goes through it
    assert_eq!(put(&r, &CheckSave { repo: linked.clone(), ..one(&r) }).unwrap_err().code, ErrorCode::InvalidArgs);
    put(&r, &removal(&linked)).unwrap();
    assert_eq!(count(&r), 1);
    put(&r, &removal(&repo)).unwrap();
    assert_eq!(count(&r), 0);
}

/// AC7: a changed list takes effect only with a save that passes: whatever refuses it, the approved one stays as it was.
#[test]
fn a_refused_change_leaves_the_approved_list_as_it_was() {
    let r = rig("kept");
    saved(&r, &one(&r));
    let held = r.t.store.check_lists(None).unwrap();
    let kept = |what: &str, a: &CheckSave| {
        assert!(put(&r, a).is_err(), "{what}");
        assert_eq!(r.t.store.check_lists(None).unwrap(), held, "{what}");
    };
    let changed = asked(&r, vec![check("lint", "npm run lint")]);
    kept("a bad command", &asked(&r, vec![check("lint", "a && b")]));
    kept("a secret", &asked(&r, vec![check("lint", &canary("token"))]));
    kept("a wrong canFence", &CheckSave { can_fence: false, ..changed.clone() });
    sql(&r, "ALTER TABLE host_guard RENAME TO away");
    kept("a fence look that fails", &changed);
    sql(&r, "ALTER TABLE away RENAME TO host_guard");
    // the same list, held by a host whose audit key has not been read yet
    let r = rig("kept-locked");
    sql(&r, &format!("INSERT INTO check_lists VALUES ('cl-old', '{}', NULL, '{{}}', 1, 'h', 'by', 't', NULL)", r.repo));
    let held = r.t.store.check_lists(None).unwrap();
    r.keys.answer(KeyMode::Locked);
    assert_eq!(put(&r, &asked(&r, vec![check("lint", "npm run lint")])).unwrap_err().code, ErrorCode::Forbidden);
    assert_eq!(r.t.store.check_lists(None).unwrap(), held, "a locked audit key");
}

/// An approval given just after the fence came on, before any look saw it, is not taken back by the next look.
#[test]
fn a_list_approved_just_after_the_fence_came_on_stays_approved_at_the_next_look() {
    let r = rig("just-after");
    for _ in 0..2 {
        reading_for_tests(&r.d, Some(Some("windows")), true);
        r.t.fence_look("start");
    }
    assert_eq!(r.t.store.fence_get().unwrap(), "unfenced");
    reading_for_tests(&r.d, Some(None), true);
    saved(&r, &one(&r));
    let row = r.t.store.check_lists(None).unwrap();
    r.t.fence_look("start");
    assert_eq!(r.t.store.check_lists(None).unwrap(), row);
    assert_eq!(states(&r), approved());
}

/// A repo moved away with a link left where it was: the path leads elsewhere, so the save is refused and the list stays.
#[cfg(unix)]
#[test]
fn a_repo_moved_with_a_link_left_behind_is_not_approved_under_its_new_path() {
    let r = rig("linked-away");
    saved(&r, &one(&r));
    let held = r.t.store.check_lists(None).unwrap();
    let moved = r.d.join("moved");
    std::fs::rename(&r.repo, &moved).unwrap();
    std::os::unix::fs::symlink(&moved, &r.repo).unwrap();
    let e = vi(|| put(&r, &one(&r))).unwrap_err();
    assert_eq!((e.code, e.message.as_str()), (ErrorCode::InvalidArgs, "Thư mục này giờ là một repo khác. Bỏ danh sách này rồi lưu lại."));
    assert_eq!(r.t.store.check_lists(None).unwrap(), held);
    // as the sentence says: remove, then the new path takes a list of its own
    put(&r, &removal(&r.repo)).unwrap();
    let new = list(&r, Some(&r.repo)).repo.unwrap();
    assert_eq!(saved(&r, &CheckSave { repo: new.clone(), ..one(&r) }).repo, new);
}

#[test]
fn two_saves_of_new_lists_at_one_under_the_limit_leave_the_limit() {
    let r = rig("limit");
    for n in 1..LISTS_MAX {
        sql(&r, &format!("INSERT INTO check_lists VALUES ('cl-{n}', '/zq/{n}', NULL, '{{}}', 1, 'h', 'by', 't', NULL)"));
    }
    let other = git_folder(&r.d, "other");
    let (a, b) = (one(&r), CheckSave { repo: other, ..one(&r) });
    let got = std::thread::scope(|s| {
        let first = s.spawn(|| vi(|| put(&r, &a)));
        let second = vi(|| put(&r, &b));
        [first.join().unwrap(), second]
    });
    let errors: Vec<&ErrorBody> = got.iter().filter_map(|x| x.as_ref().err()).collect();
    assert_eq!(errors.len(), 1, "{got:?}");
    assert_eq!((errors[0].code, errors[0].message.as_str()), (ErrorCode::InvalidArgs, "Tối đa 100 danh sách kiểm tra trên một host."));
    assert_eq!(count(&r), LISTS_MAX);
    // a list the host holds is still saved
    let held = if got[0].is_ok() { &a } else { &b };
    put(&r, held).unwrap();
}

#[test]
fn the_ports_of_a_check_are_part_of_what_is_approved() {
    let r = rig("typed-ports");
    let with = |ports: &[u32]| {
        let mut c = check("test", "npm test");
        c.local_ports = ports.to_vec();
        asked(&r, vec![c])
    };
    let range = "A port is from 1024 to 65535.";
    let many: Vec<u32> = (2000..2021).collect();
    // 70_000 would be 4464 if it were narrowed before it is looked at
    for (ports, says) in [(vec![1023], range), (vec![65536], range), (vec![70_000], range), (vec![3000, 3000], "A port is named twice."), (many.clone(), "A check opens at most 20 ports.")] {
        let e = crate::lang::as_if("en", || put(&r, &with(&ports))).unwrap_err();
        assert_eq!((e.code, e.message.as_str()), (ErrorCode::InvalidArgs, says), "{ports:?}");
        assert_eq!(count(&r), 0);
    }
    // a list with no port is stored as one was before there were ports: what was approved then keeps its hash
    saved(&r, &one(&r));
    let row = r.t.store.check_lists(None).unwrap().remove(0);
    assert_eq!(row.body, r#"{"checks":[{"name":"test","command":"npm test","args":["npm","test"],"minutes":10,"required":true}],"prepare":null}"#);
    assert_eq!(saved(&r, &with(&many[1..])).checks[0].local_ports, many[1..]);
    assert_eq!(saved(&r, &with(&[65535, 5173, 1024])).checks[0].local_ports, [1024, 5173, 65535]);
    assert_ne!(r.t.store.check_lists(None).unwrap()[0].approved_hash, row.approved_hash);
    assert_eq!(states(&r), approved());
    sql(&r, "UPDATE check_lists SET body = replace(body, '5173', '5174')");
    assert_eq!(states(&r), void("changed"));
}

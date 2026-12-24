//! IKE-276. Every test here runs on the stand-in (`fake.rs`): none reaches `/usr/bin/security`, the login keychain or any Claude item. The
//! one test of the real keychain is `#[ignore]` and run by hand, on a name of its own.
use super::fake::{Fake, Mode};
use super::security::{self, Call, Op};
use super::store::{account, scope, Runner, Store, MAX_TOKEN};
use super::*;
use std::sync::Arc;
use std::time::Duration;

const BOUND: Duration = Duration::from_millis(150);
const KC: &str = "/Users/x/Library/Keychains/login.keychain-db";

struct Rig {
    store: Store,
    fake: Arc<Fake>,
    dir: std::path::PathBuf,
}

/// A store on macOS's route, its stand-in, and a data folder.
fn rig(tag: &str) -> Rig {
    let fake = Fake::new(tag);
    let dir = fake.dir.join("data");
    std::fs::create_dir_all(&dir).unwrap();
    Rig { store: Store::with(Runner::Fake(fake.clone()), true, false, BOUND), fake, dir }
}

impl Rig {
    /// Another process's view of the same key store and the same data folder.
    fn other(&self) -> Store {
        Store::with(Runner::Fake(self.fake.clone()), true, false, BOUND)
    }
    fn file(&self, pairs: &[(&str, &str)]) {
        let m: BTreeMap<&str, &str> = pairs.iter().copied().collect();
        std::fs::write(self.dir.join(FILE), serde_json::to_vec(&m).unwrap()).unwrap();
    }
    fn acct(&self, name: &str) -> String {
        account(&self.dir, name)
    }
    /// What the stand-in holds under the new service, as the token it decodes to.
    fn kept(&self, name: &str) -> Option<String> {
        self.fake.item(STORE_SERVICE, &self.acct(name)).and_then(|h| security::unhex(&h))
    }
}

fn text(c: &Call) -> String {
    match c {
        Call::Line(l) => l.clone(),
        Call::Argv(a) => a.join(" "),
    }
}

#[test]
fn the_builder_makes_the_exact_text_and_refuses_what_could_name_another_item() {
    let acct = "0123456789abcdef-linear:api";
    assert_eq!(text(&security::line(Op::Add, "ikeTerm-token", acct, Some("6162"), KC).unwrap()), format!("add-generic-password -U -s ikeTerm-token -a {acct} -w 6162 \"{KC}\""));
    assert_eq!(text(&security::line(Op::Find, "ikeTerm-token", acct, None, KC).unwrap()), format!("find-generic-password -s ikeTerm-token -a {acct} -w {KC}"));
    assert_eq!(text(&security::line(Op::Delete, "ikeTerm-token", acct, None, KC).unwrap()), format!("delete-generic-password -s ikeTerm-token -a {acct} {KC}"));
    // the release before: one exact service, on argv, find and delete only
    assert_eq!(text(&security::line(Op::Find, "ikeTerm monitor", "jira:a.b", None, KC).unwrap()), format!("find-generic-password -s ikeTerm monitor -a jira:a.b -w {KC}"));
    assert_eq!(text(&security::line(Op::Delete, "ikeTerm monitor", "jira:a.b", None, KC).unwrap()), format!("delete-generic-password -s ikeTerm monitor -a jira:a.b {KC}"));
    assert_eq!(text(&security::line(Op::Find, "ikeTerm monitor", "jira:corp.com/jira site", None, KC).unwrap()), format!("find-generic-password -s ikeTerm monitor -a jira:corp.com/jira site -w {KC}"), "the legacy account is on argv, which nothing splits");
    assert!(security::line(Op::Find, "ikeTerm monitor", "a\nb", None, KC).is_err() && security::line(Op::Find, "ikeTerm monitor", "-w", None, KC).is_err());
    assert!(security::line(Op::Find, "ikeTerm-token", "jira:corp.com/jira", None, KC).is_err(), "a new account is always the digest form");
    assert!(security::line(Op::Add, "ikeTerm monitor", acct, Some("61"), KC).is_err(), "the legacy service is never written");
    // S10: a missing or empty -s / -a would match the first item of the keychain, so none is ever built
    for (s, a) in [("", acct), ("ikeTerm-token", ""), ("", ""), ("ikeTerm token", acct), ("ikeTerm-token\"", acct), ("ikeTerm-token", "a b"), ("ikeTerm-token", "a\nb"), ("ikeTerm-token", "-w"), ("Claude Code-credentials", acct), ("Claude Code-credentials-1a2b3c4d", acct), ("ikeTerm monitor ", acct)] {
        for op in [Op::Find, Op::Delete] {
            assert!(security::line(op, s, a, None, KC).is_err(), "{s:?} {a:?}");
        }
        assert!(security::line(Op::Add, s, a, Some("61"), KC).is_err(), "{s:?} {a:?}");
    }
    for h in [None, Some(""), Some("6"), Some("6G"), Some("AB"), Some("61 -A"), Some("61\n")] {
        assert!(security::line(Op::Add, "ikeTerm-token", acct, h, KC).is_err(), "{h:?}");
    }
    assert!(security::line(Op::Find, "ikeTerm-token", acct, Some("61"), KC).is_err(), "a value goes with an add only");
    for kc in ["", "/a\"b", "/a\\b", "/a\nb", "/a\rb"] {
        assert!(security::line(Op::Find, "ikeTerm-token", acct, None, kc).is_err(), "{kc:?}");
        assert!(security::line(Op::Add, "ikeTerm-token", acct, Some("61"), kc).is_err(), "{kc:?}");
    }
}

#[test]
fn no_value_is_on_a_command_line_and_the_only_program_is_the_absolute_path() {
    let value = "CANARY-änother 日本 -A -T x";
    let hex = security::hex(value.as_bytes());
    assert_eq!(security::unhex(&hex).as_deref(), Some(value), "hex keeps a space, a dash and non-ASCII");
    let add = security::line(Op::Add, STORE_SERVICE, "0123456789abcdef-x", Some(&hex), KC).unwrap();
    let (program, args, stdin) = security::invocation(&add);
    assert_eq!((program, args.as_slice()), ("/usr/bin/security", ["-i".to_string()].as_slice()));
    assert!(stdin.as_deref().is_some_and(|s| s.contains(&hex) && s.ends_with('\n') && !s.contains(value) && s.lines().count() == 1));
    assert!(!format!("{add:?}").contains(&hex), "the line has no Debug text of its own");
    for op in [Op::Find, Op::Delete] {
        let (program, args, stdin) = security::invocation(&security::line(op, STORE_SERVICE, "0123456789abcdef-x", None, KC).unwrap());
        assert_eq!((program, stdin), ("/usr/bin/security", None));
        assert!(args.iter().all(|a| !a.contains(&hex)));
    }
    assert_eq!(security::BOUND, Duration::from_secs(5), "every call has the hard bound");
    assert_eq!(security::unhex("6"), None);
    assert_eq!(security::unhex("zz"), None);
    assert_eq!(security::unhex("ff"), None, "not UTF-8");
}

#[test]
fn a_name_that_cannot_be_kept_is_refused_before_any_call() {
    let r = rig("names");
    for name in ["a\nb", "", &"x".repeat(1025), "tab\there"] {
        assert!(r.store.set(&r.dir, name, "v").is_err(), "{name:?}");
        assert_eq!(r.store.get(&r.dir, name), Ok(None), "{name:?}");
    }
    assert!(r.store.set(&r.dir, "ok:name", "").is_err(), "an empty token is not saved");
    assert_eq!(r.fake.count(), 0, "no call was made");
    assert!(!r.dir.join(FILE).exists());
}

/// IKE-276 major C: the account is made from a digest of the name, so any name a Settings panel can send is kept, and nothing of the name
/// reaches a `security` line.
#[test]
fn any_name_is_kept_under_an_account_of_fixed_length_made_from_a_digest() {
    let r = rig("digest");
    let names = ["jira:corp.com/jira", "sentry:o.example.com:8443/x", "jira:site \"quoted\" and spaces", "jira:ünïcödé.日本.example.com", &format!("jira:{}", "a".repeat(295)), "Claude Code-credentials", "linear:api"];
    for n in names {
        r.store.set(&r.dir, n, &format!("tok-{n}")).unwrap();
    }
    r.store.advance(Duration::from_secs(31));
    for n in names {
        assert_eq!(r.store.get(&r.dir, n), Ok(Some(format!("tok-{n}"))), "{n}");
        let a = account(&r.dir, n);
        assert_eq!(a.len(), 16 + 1 + 32, "fixed length: {a}");
        assert!(a.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') && a.starts_with(&format!("{}-", scope(&r.dir))));
    }
    assert_eq!(r.fake.items().len(), names.len(), "one item each, no collision");
    assert_eq!(account(&r.dir, "linear:api").len(), 49);
    for c in r.fake.calls() {
        assert!(!c.bad && c.service == STORE_SERVICE && names.iter().all(|n| !c.account.contains(n)), "{c:?}");
    }
    r.store.delete(&r.dir, names[0]).unwrap();
    assert_eq!(r.fake.items().len(), names.len() - 1);
    // the item of the release before has the plain name, on argv: it moves
    r.fake.put(super::SERVICE, "jira:corp.com/old site", "LEG");
    assert_eq!(r.store.get(&r.dir, "jira:corp.com/old site"), Ok(Some("LEG".into())));
    assert_eq!(r.kept("jira:corp.com/old site").as_deref(), Some("LEG"));
}

/// Major A: `security -i` cuts a line at about 4095 bytes and runs each piece as its own command; the first piece, an add with no keychain,
/// would go to the DEFAULT keychain. So no line of 4000 bytes or more is made, and nothing is written for it.
#[test]
fn a_token_whose_line_would_be_cut_by_the_tool_is_refused_and_the_largest_one_is_kept() {
    let acct = account(Path::new("/tmp/x"), "linear:api");
    let line = |hex_len: usize| security::line(Op::Add, STORE_SERVICE, &acct, Some(&"6".repeat(hex_len)), KC);
    let fixed = "add-generic-password -U -s ikeTerm-token -a  -w  \"\"".len() + acct.len() + KC.len();
    let most = security::LINE_MAX - 1 - fixed;
    let most = most - most % 2;
    assert!(line(most).is_ok(), "the longest even hex that fits");
    assert!(matches!(line(most), Ok(Call::Line(l)) if l.len() < security::LINE_MAX));
    assert!(line(most + 2).is_err() && line(5000).is_err() && line(8192 * 2).is_err());
    assert!(most / 2 >= MAX_TOKEN, "the cap of the store ({MAX_TOKEN} bytes) fits with a normal path: {}", most / 2);
    // through the store, on the stand-in that applies the same limit
    let r = rig("big");
    let big = "T".repeat(MAX_TOKEN);
    r.store.set(&r.dir, "linear:api", &big).unwrap();
    assert_eq!(r.kept("linear:api").as_deref(), Some(big.as_str()));
    r.store.advance(Duration::from_secs(31));
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(Some(big)));
    let before = r.fake.count();
    let e = r.store.set(&r.dir, "jira:x.y", &"T".repeat(2048)).unwrap_err();
    assert!(e.msg.contains("1800"), "{}", e.msg);
    assert!(r.store.set(&r.dir, "jira:x.y", &"T".repeat(MAX_TOKEN + 1)).is_err());
    assert_eq!(r.fake.count(), before, "nothing was sent, so nothing partial was written");
    assert!(r.kept("jira:x.y").is_none() && r.fake.calls().iter().all(|c| !c.bad));
    // the stand-in itself refuses a long line, as the real tool would cut it
    let long = Call::Line(format!("add-generic-password -U -s ikeTerm-token -a {acct} -w {} \"{}\"", "6".repeat(4000), r.fake.login.display()));
    assert_eq!(r.fake.run(&long, BOUND).unwrap().0, 2);
    assert!(r.fake.calls().last().unwrap().bad && r.kept("jira:x.y").is_none());
    // a file entry too big for the store stays in the file and is read from it
    let r = rig("bigfile");
    r.file(&[("linear:api", &"T".repeat(3000))]);
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(Some("T".repeat(3000))));
    assert!(r.dir.join(FILE).exists() && r.fake.items().is_empty());
    // an empty value, a name the store refuses and a value too long: kept in the file, none of them pending, and no call was made for them
    let r = rig("unmovable");
    r.file(&[("linear:api", ""), ("jira:a\tb", "v"), ("sentry:big.example.net", &"T".repeat(MAX_TOKEN + 1)), ("discord:bot", "D")]);
    assert_eq!(r.store.state(&r.dir).pending, 0, "only what can move would count, and it moved");
    assert_eq!(r.kept("discord:bot").as_deref(), Some("D"));
    assert_eq!(all(&r.dir).unwrap().len(), 3, "the three that cannot move stay");
    assert!(r.fake.calls().iter().all(|c| c.account == account(&r.dir, "discord:bot") || c.account == account(&r.dir, "store-probe")), "{:?}", r.fake.calls());
    r.store.retry();
    assert_eq!(r.store.state(&r.dir).pending, 0);
    assert!(super::store::movable("a", "b") && !super::store::movable("a", "") && !super::store::movable("", "b") && !super::store::movable("a", &"T".repeat(MAX_TOKEN + 1)));
}

/// Settings polls leave a "not saved" in the host's 30 seconds; the app saves the token; the bot or a monitor that starts then reads the
/// store afresh and sees the new value at once, while polling keeps the memory.
#[test]
fn a_fresh_read_sees_a_token_the_other_process_saved_behind_the_cached_none() {
    let r = rig("forget");
    let (host, app) = (r.other(), &r.store);
    assert_eq!(host.get(&r.dir, "discord:bot"), Ok(None), "a poll of Settings: cached none");
    app.set(&r.dir, "discord:bot", "first").unwrap();
    assert_eq!(host.get(&r.dir, "discord:bot"), Ok(None), "polling keeps the 30 seconds");
    host.forget(&r.dir, "discord:bot");
    assert_eq!(host.get(&r.dir, "discord:bot"), Ok(Some("first".into())), "the bot starts with the new token at once");
    app.set(&r.dir, "discord:bot", "second").unwrap();
    assert_eq!(host.get(&r.dir, "discord:bot"), Ok(Some("first".into())));
    host.forget(&r.dir, "discord:bot");
    assert_eq!(host.get(&r.dir, "discord:bot"), Ok(Some("second".into())), "a replaced token starts the bot with the new one");
    let n = r.fake.count();
    host.forget(&r.dir, "other:name");
    assert_eq!(host.get(&r.dir, "discord:bot"), Ok(Some("second".into())), "forgetting one name leaves the others cached");
    assert_eq!(r.fake.count(), n);
}

/// One store serves two folders in a test run (production has one): a file that changes in B must not empty what was remembered for A.
#[test]
fn a_file_changing_in_one_folder_does_not_empty_the_answers_remembered_for_another() {
    let r = rig("two-dirs");
    let b = r.fake.dir.join("data-b");
    std::fs::create_dir_all(&b).unwrap();
    assert_eq!(r.store.get(&r.dir, "discord:bot"), Ok(None));
    let calls = r.fake.count();
    std::fs::write(b.join(FILE), br#"{"discord:bot":"x"}"#).unwrap();
    assert!(r.store.get(&b, "discord:bot").is_ok());
    let after = r.fake.count();
    assert_eq!(r.store.get(&r.dir, "discord:bot"), Ok(None));
    assert_eq!(r.fake.count(), after, "A answers from its own cache, no store call (before B: {calls})");
}

/// One folder, one scope: a folder that cannot be made or resolved is its real parent plus its name, not the path as written.
#[test]
fn a_folder_that_cannot_be_resolved_has_the_scope_of_its_real_parent_and_name() {
    let r = rig("scope-parent");
    let p = r.dir.join("p");
    std::fs::create_dir_all(&p).unwrap();
    std::fs::write(p.join("f"), "x").unwrap();
    let link = r.dir.join("l");
    std::os::unix::fs::symlink(&p, &link).unwrap();
    // `p/f/x` cannot be made (its parent is a file) and cannot be resolved
    let (a, b) = (p.join("f/x"), link.join("f/x"));
    assert!(std::fs::canonicalize(&a).is_err());
    assert_eq!(scope(&a), scope(&b), "the same folder through a link has one scope");
    assert_ne!(scope(&a), scope(&p.join("f/y")));
    assert_eq!(scope(&p), scope(&link));
    assert_eq!(scope(&link.join("later")), scope(&p.join("later")), "a folder not made yet has the scope it has once it is made");
}

#[test]
fn a_file_of_tokens_moves_into_the_store_read_back_equal_and_the_file_goes() {
    let r = rig("move");
    let all5 = [("linear:api", "L1"), ("jira:a.example.net", "J ä"), ("sentry:b.example.net", "S3"), ("discord:bot", "D4"), ("webhook:7f", "W5")];
    r.file(&all5);
    std::fs::write(r.dir.join(FILE_TMP), "{partial").unwrap();
    let note = r.store.start(&r.dir).unwrap();
    assert!(!r.dir.join(FILE).exists() && !r.dir.join(FILE_TMP).exists(), "both files are gone");
    assert!(r.dir.join(FILE_LOCK).exists(), "the lock stays");
    for (n, v) in all5 {
        assert_eq!(r.kept(n).as_deref(), Some(v), "{n}");
        assert_eq!(r.store.get(&r.dir, n), Ok(Some(v.to_string())));
    }
    assert!(note.contains('5') && all5.iter().all(|(n, v)| !note.contains(n) && !note.contains(v)), "counts only: {note}");
    assert_eq!(r.store.state(&r.dir), crate::host_proto::msg::SecretStoreState { kind: "keychain".into(), reason: None, in_file: false, pending: 0 });
}

#[test]
fn a_read_back_that_differs_keeps_the_file_entry_removes_the_item_and_reads_from_the_file() {
    let r = rig("wrong");
    r.file(&[("linear:api", "L1"), ("discord:bot", "D4")]);
    r.fake.mode(Mode::WrongValue);
    let note = r.store.start(&r.dir).unwrap();
    assert_eq!(all(&r.dir).unwrap().len(), 2, "nothing left the file");
    assert!(r.fake.items().is_empty(), "the items just written were removed");
    assert!(note.contains('2'), "{note}");
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(Some("L1".into())), "still read from the file");
    assert!(r.store.set(&r.dir, "jira:x.y", "v").is_err());
    assert!(r.fake.items().is_empty());
    // the next start tries again
    r.fake.mode(Mode::Normal);
    r.store.retry();
    r.store.start(&r.dir);
    assert!(!r.dir.join(FILE).exists() && r.kept("discord:bot").as_deref() == Some("D4"));
}

#[test]
fn a_stop_after_the_store_write_or_during_the_file_rewrite_ends_with_one_copy() {
    // stop after the write, before the file entry went: the same value in both
    let r = rig("stop1");
    r.file(&[("linear:api", "L1"), ("discord:bot", "D4")]);
    r.fake.put(STORE_SERVICE, &r.acct("linear:api"), &security::hex(b"L1"));
    let before = r.fake.count();
    r.store.start(&r.dir);
    assert_eq!(r.kept("linear:api").as_deref(), Some("L1"));
    assert!(!r.dir.join(FILE).exists());
    assert!(r.fake.calls()[before..].iter().filter(|c| c.op == "add-generic-password").count() == 1, "the equal one was not written again, only the other");
    // a stop during the rewrite: a half-written temporary file next to a whole file
    let r = rig("stop2");
    r.file(&[("linear:api", "L1"), ("odd\tname", "X")]);
    std::fs::write(r.dir.join(FILE_TMP), "{\"linear:a").unwrap();
    r.store.start(&r.dir);
    assert_eq!(all(&r.dir).unwrap().into_iter().collect::<Vec<_>>(), [("odd\tname".to_string(), "X".to_string())], "whole after, never partial");
    assert!(!r.dir.join(FILE_TMP).exists());
    assert_eq!(r.kept("linear:api").as_deref(), Some("L1"));
}

#[test]
fn both_copies_with_different_values_keep_the_files_and_equal_ones_write_nothing() {
    let r = rig("differ");
    r.fake.put(STORE_SERVICE, &r.acct("linear:api"), &security::hex(b"OLD-in-store"));
    r.file(&[("linear:api", "NEW-in-file")]);
    let note = r.store.start(&r.dir).unwrap();
    assert_eq!(r.kept("linear:api").as_deref(), Some("NEW-in-file"), "the file's value wins");
    assert!(!r.dir.join(FILE).exists());
    assert!(note.contains("1") && !note.contains("NEW") && !note.contains("OLD"), "counts only: {note}");
    // equal: the entry goes, the store is not written
    let r = rig("equal");
    r.fake.put(STORE_SERVICE, &r.acct("linear:api"), &security::hex(b"same"));
    r.file(&[("linear:api", "same")]);
    r.store.start(&r.dir);
    assert!(!r.dir.join(FILE).exists() && r.fake.calls().iter().all(|c| c.op != "add-generic-password"));
}

#[test]
fn a_file_written_again_after_a_migration_is_moved_by_the_next_get_with_no_restart() {
    let r = rig("again");
    r.file(&[("linear:api", "L1")]);
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(Some("L1".into())));
    assert!(!r.dir.join(FILE).exists());
    // a host of the release before writes the file again, inside the 30 seconds
    r.file(&[("linear:api", "L2"), ("discord:bot", "D2")]);
    assert_eq!(r.store.get(&r.dir, "discord:bot"), Ok(Some("D2".into())));
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(Some("L2".into())), "the cached L1 is not used over a file that is there");
    assert!(!r.dir.join(FILE).exists());
}

#[test]
fn a_damaged_file_stays_byte_for_byte_and_the_state_says_it_cannot_be_read() {
    let r = rig("damaged");
    std::fs::write(r.dir.join(FILE), "{broken").unwrap();
    assert_eq!(r.store.start(&r.dir), None);
    let st = r.store.state(&r.dir);
    assert_eq!((st.kind.as_str(), st.reason.as_deref()), ("file", Some("unreadable")));
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(None));
    assert_eq!(std::fs::read_to_string(r.dir.join(FILE)).unwrap(), "{broken");
    assert!(r.store.set(&r.dir, "linear:api", "v").is_ok(), "a save goes to the store, which does not need the file");
    assert_eq!(std::fs::read_to_string(r.dir.join(FILE)).unwrap(), "{broken", "and the file is not written over");
    assert!(!r.dir.join(FILE_TMP).exists());
}

#[test]
fn an_item_of_the_release_before_moves_with_a_read_back_and_a_release_build_deletes_it() {
    for release in [false, true] {
        let r = rig("legacy");
        let store = Store::with(Runner::Fake(r.fake.clone()), true, release, BOUND);
        r.fake.put(super::SERVICE, "jira:a.example.net", "legacy-secret");
        assert_eq!(store.get(&r.dir, "jira:a.example.net"), Ok(Some("legacy-secret".into())));
        assert_eq!(r.kept("jira:a.example.net").as_deref(), Some("legacy-secret"), "copied with the same value");
        assert_eq!(r.fake.item(super::SERVICE, "jira:a.example.net").is_some(), !release, "a debug build leaves it, a release build deletes it");
        // asked once per name per process: a second miss does not look again
        let n = r.fake.count();
        assert_eq!(store.get(&r.dir, "jira:a.example.net"), Ok(Some("legacy-secret".into())));
        assert_eq!(r.fake.count(), n);
    }
}

#[test]
fn after_a_migration_nothing_is_under_the_old_service_and_the_new_name_cannot_be_the_old_one() {
    let r = rig("old-host");
    assert_ne!(STORE_SERVICE, super::SERVICE);
    assert!(!STORE_SERVICE.contains(' ') && !STORE_SERVICE.contains('"'));
    let store = Store::with(Runner::Fake(r.fake.clone()), true, true, BOUND);
    r.fake.put(super::SERVICE, "linear:api", "L");
    r.file(&[("discord:bot", "D")]);
    store.start(&r.dir);
    assert_eq!(store.get(&r.dir, "linear:api"), Ok(Some("L".into())));
    assert!(r.fake.items().keys().all(|(s, _)| s == STORE_SERVICE), "no item under `ikeTerm monitor`, so a release before finds nothing");
    assert!(!r.dir.join(FILE).exists(), "and has no file to read or to write again");
}

#[test]
fn each_data_folder_has_its_own_items_and_one_folder_has_one_scope_however_it_is_written() {
    let r = rig("scope");
    let (a, b) = (r.dir.join("a"), r.dir.join("b"));
    std::fs::create_dir_all(&a).unwrap();
    std::fs::create_dir_all(&b).unwrap();
    r.store.set(&a, "linear:api", "A").unwrap();
    assert_eq!(r.store.get(&b, "linear:api"), Ok(None), "not found under B");
    r.store.set(&b, "linear:api", "B").unwrap();
    r.store.delete(&b, "linear:api").unwrap();
    r.store.retry();
    assert_eq!((r.store.get(&a, "linear:api"), r.store.get(&b, "linear:api")), (Ok(Some("A".into())), Ok(None)), "delete under B left A's");
    let slash = std::path::PathBuf::from(format!("{}/", a.display()));
    let link = r.dir.join("link");
    std::os::unix::fs::symlink(&a, &link).unwrap();
    assert_eq!((scope(&a), scope(&slash), scope(&link)), (scope(&a), scope(&a), scope(&a)));
    assert_ne!(scope(&a), scope(&b));
    assert_eq!(scope(&a).len(), 16);
    assert!(scope(&a).bytes().all(|c| c.is_ascii_hexdigit()));
    assert_eq!(r.store.get(&link, "linear:api"), Ok(Some("A".into())), "the app and the host agree");
}

#[test]
fn the_app_and_the_host_migrating_at_once_leave_each_token_once_with_no_file_and_no_error() {
    let r = rig("threads");
    let pairs: Vec<(String, String)> = (0..6).map(|i| (format!("webhook:t{i}"), format!("v{i}"))).collect();
    r.file(&pairs.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect::<Vec<_>>());
    let stores = [r.other(), r.other(), r.other()];
    std::thread::scope(|s| {
        for st in &stores {
            let dir = &r.dir;
            s.spawn(move || assert!(st.get(dir, "webhook:t0").is_ok()));
        }
    });
    assert!(!r.dir.join(FILE).exists());
    for (n, v) in &pairs {
        assert_eq!(r.kept(n).as_deref(), Some(v.as_str()));
    }
    assert_eq!(r.fake.items().len(), 6, "each token once");
}

/// Run by the next test as a second process: it migrates the shared folder and ends.
#[test]
fn a_child_process_of_the_two_process_test() {
    let Some(base) = std::env::var_os("IKT_FAKE_CHILD") else { return };
    let base = std::path::PathBuf::from(base);
    let store = Store::with(Runner::Fake(Fake::at(base.clone())), true, false, BOUND);
    assert!(store.get(&base.join("data"), "webhook:t0").is_ok());
}

fn child_of(r: &Rig) -> std::process::Child {
    std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "keychain::tests::a_child_process_of_the_two_process_test", "--test-threads=1"])
        .env("IKT_FAKE_CHILD", &r.fake.dir)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .expect("the child starts")
}

#[test]
fn two_processes_on_the_lock_move_every_token_once() {
    let pairs: Vec<(String, String)> = (0..8).map(|i| (format!("webhook:t{i}"), format!("v{i}"))).collect();
    let all8 = |r: &Rig| r.file(&pairs.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect::<Vec<_>>());
    // the child starts while this process holds `secrets.lock`: it waits, the file stays whole and the store empty; once the lock goes,
    // only the child moves the tokens, which shows it ran the migration (a filter that matched nothing would leave the file)
    let r = rig("procs");
    all8(&r);
    let mut child = None;
    locked(&r.dir, || {
        let mut c = child_of(&r);
        std::thread::sleep(Duration::from_millis(700));
        assert!(c.try_wait().unwrap().is_none(), "the child waits for the lock");
        assert_eq!((all(&r.dir).unwrap().len(), r.fake.items().len()), (8, 0), "whole file, empty store, while the lock is held");
        child = Some(c);
    })
    .unwrap();
    assert!(child.unwrap().wait().unwrap().success(), "the child saw no error");
    assert!(!r.dir.join(FILE).exists());
    for (n, v) in &pairs {
        assert_eq!(r.kept(n).as_deref(), Some(v.as_str()));
    }
    // both at once: each token once, no file, no error
    let r = rig("procs2");
    all8(&r);
    let mut c = child_of(&r);
    assert!(r.store.get(&r.dir, "webhook:t1").is_ok());
    assert!(c.wait().unwrap().success());
    assert!(!r.dir.join(FILE).exists());
    assert_eq!(r.fake.items().len(), 8, "each token once");
}

#[test]
fn a_change_made_by_the_other_process_shows_within_thirty_seconds_and_not_before() {
    let r = rig("other");
    let (host, app) = (r.other(), &r.store);
    assert_eq!(host.get(&r.dir, "discord:bot"), Ok(None), "the host looked first");
    app.set(&r.dir, "discord:bot", "first").unwrap();
    assert_eq!(app.get(&r.dir, "discord:bot"), Ok(Some("first".into())), "a change a process makes shows in it at once");
    assert_eq!(host.get(&r.dir, "discord:bot"), Ok(None), "the host still holds what it saw");
    host.advance(Duration::from_secs(31));
    assert_eq!(host.get(&r.dir, "discord:bot"), Ok(Some("first".into())), "found within 30 seconds, no restart");
    app.set(&r.dir, "discord:bot", "second").unwrap();
    host.advance(Duration::from_secs(31));
    assert_eq!(host.get(&r.dir, "discord:bot"), Ok(Some("second".into())), "the new value");
    app.delete(&r.dir, "discord:bot").unwrap();
    assert_eq!(app.get(&r.dir, "discord:bot"), Ok(None));
    host.advance(Duration::from_secs(31));
    assert_eq!(host.get(&r.dir, "discord:bot"), Ok(None), "no longer used");
}

#[test]
fn a_hundred_polls_make_one_store_call_and_an_unavailable_store_is_not_asked_again_until_retry() {
    let r = rig("polls");
    r.fake.put(STORE_SERVICE, &r.acct("linear:api"), &security::hex(b"L"));
    for _ in 0..100 {
        assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(Some("L".into())));
        assert_eq!(r.store.get(&r.dir, "webhook:none"), Ok(None));
    }
    assert_eq!(r.fake.calls().iter().filter(|c| c.account == r.acct("linear:api")).count(), 1, "at most one call per token");
    // the legacy lookup of the missing one is the only other call, once
    assert_eq!(r.fake.calls().iter().filter(|c| c.account == r.acct("webhook:none") || c.account == "webhook:none").count(), 2);
    // after 30 seconds it asks again, once
    r.store.advance(Duration::from_secs(31));
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(Some("L".into())));
    assert_eq!(r.fake.calls().iter().filter(|c| c.account == r.acct("linear:api")).count(), 2);
    // locked: the first call marks it, no further call follows
    r.fake.mode(Mode::Locked);
    r.store.advance(Duration::from_secs(31));
    let e = r.store.get(&r.dir, "linear:api").unwrap_err();
    assert_eq!(e.cause, Cause::Unavailable);
    let n = r.fake.count();
    for _ in 0..50 {
        let (g, s, d) = (r.store.get(&r.dir, "linear:api"), r.store.set(&r.dir, "linear:api", "x"), r.store.delete(&r.dir, "linear:api"));
        assert!(g.is_err() && s.is_err() && d.is_err(), "{g:?} {s:?} {d:?}");
        assert_eq!(r.store.state(&r.dir).kind, "unavailable");
    }
    assert_eq!(r.fake.count(), n, "no call after unavailable");
    // "Thử lại": the store is asked again, once
    r.fake.mode(Mode::Normal);
    r.store.retry();
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(Some("L".into())));
    assert!(r.fake.count() > n);
}

#[test]
fn retry_moves_what_was_left_in_the_file_when_the_store_was_locked() {
    let r = rig("retry");
    r.file(&[("linear:api", "L1")]);
    r.fake.mode(Mode::Locked);
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(Some("L1".into())), "a token not yet moved is read from the file");
    let st = r.store.state(&r.dir);
    assert_eq!((st.kind.as_str(), st.reason.as_deref(), st.pending), ("unavailable", Some("locked"), 1));
    assert!(all(&r.dir).is_ok(), "the file entry stays while the migration cannot write");
    assert!(r.fake.items().is_empty());
    r.fake.mode(Mode::Normal);
    r.store.retry();
    let st = r.store.state(&r.dir);
    assert_eq!((st.kind.as_str(), st.pending), ("keychain", 0));
    assert_eq!(r.kept("linear:api").as_deref(), Some("L1"));
    assert!(!r.dir.join(FILE).exists());
}

#[test]
fn a_locked_store_answers_unavailable_not_missing_and_writes_no_file() {
    let r = rig("locked");
    r.fake.put(STORE_SERVICE, &r.acct("linear:api"), &security::hex(b"L"));
    r.fake.mode(Mode::Locked);
    let e = r.store.get(&r.dir, "linear:api").unwrap_err();
    assert_eq!(e.cause, Cause::Unavailable);
    assert!(e.msg.to_lowercase().contains("lock") || e.msg.contains("khóa"));
    assert_eq!(r.fake.calls().len(), 1, "one call, then none");
    assert_eq!(r.store.set(&r.dir, "jira:x.y", "v").unwrap_err().cause, Cause::Unavailable);
    assert!(!r.dir.join(FILE).exists(), "nothing was copied to a file");
}

#[test]
fn a_call_that_does_not_end_is_cut_at_the_bound_and_makes_the_store_unavailable() {
    let r = rig("hang");
    r.fake.mode(Mode::Hang);
    let t = std::time::Instant::now();
    let e = r.store.get(&r.dir, "linear:api").unwrap_err();
    assert_eq!(e.cause, Cause::Unavailable);
    assert!(t.elapsed() >= BOUND && t.elapsed() < Duration::from_secs(4));
    assert!(r.store.get(&r.dir, "linear:api").is_err());
    assert_eq!(r.fake.count(), 1, "no second call, so no second dialog");
}

#[test]
fn a_host_with_no_store_refuses_a_save_until_its_owner_switches_it_to_a_file() {
    let r = rig("absent");
    r.fake.mode(Mode::Absent);
    let e = r.store.set(&r.dir, "linear:api", "L").unwrap_err();
    assert_eq!((e.cause, e.msg.clone()), (Cause::Absent, absent_text()));
    assert!(!r.dir.join(FILE).exists(), "no secrets.json appears");
    let st = r.store.state(&r.dir);
    assert_eq!((st.kind.as_str(), st.in_file), ("absent", false));
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(None));
    // the switch: accepted when the store is absent
    r.store.set_in_file(&r.dir, true).unwrap();
    assert!(r.dir.join(FILE_MODE).exists());
    r.store.set(&r.dir, "linear:api", "L").unwrap();
    assert_eq!(all(&r.dir).unwrap().get("linear:api").map(String::as_str), Some("L"));
    let st = r.store.state(&r.dir);
    assert_eq!((st.kind.as_str(), st.reason.as_deref(), st.in_file), ("file", Some("switch"), true));
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(Some("L".into())));
    // off is always allowed and moves nothing
    r.store.set_in_file(&r.dir, false).unwrap();
    assert!(!r.dir.join(FILE_MODE).exists() && r.dir.join(FILE).exists());
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(Some("L".into())), "still read from the file");
    r.store.set_in_file(&r.dir, false).unwrap();
}

#[test]
fn no_login_keychain_file_is_no_key_store_and_makes_no_call() {
    let r = rig("nofile");
    std::fs::remove_file(&r.fake.login).unwrap();
    assert_eq!(r.store.set(&r.dir, "linear:api", "L").unwrap_err().cause, Cause::Absent);
    assert_eq!(r.store.state(&r.dir).kind, "absent");
    assert_eq!(r.fake.count(), 0);
}

#[test]
fn the_switch_is_refused_where_the_store_works_and_accepted_where_it_is_locked() {
    let r = rig("switch");
    let e = r.store.set_in_file(&r.dir, true).unwrap_err();
    assert_eq!(e.cause, Cause::Other);
    assert!(!r.dir.join(FILE_MODE).exists(), "a working store is not switched to plaintext");
    r.fake.mode(Mode::Locked);
    r.store.set_in_file(&r.dir, true).unwrap();
    assert!(r.dir.join(FILE_MODE).exists());
    let (st, n) = (r.store.state(&r.dir), r.fake.count());
    assert_eq!((st.kind.as_str(), st.in_file), ("file", true));
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(None));
    assert_eq!(r.fake.count(), n, "with the switch on the store is not read");
    // a Linux or Windows-like host: no switch
    let linux = Store::with(Runner::Fake(r.fake.clone()), false, false, BOUND);
    assert!(linux.set_in_file(&r.dir, true).is_err());
    assert!(r.dir.join(FILE_MODE).exists(), "that refusal changed nothing");
}

#[test]
fn an_existing_file_and_no_store_is_read_as_it_is_and_nothing_is_deleted() {
    let r = rig("legacy-file");
    r.file(&[("discord:bot", "D"), ("linear:api", "L")]);
    r.fake.mode(Mode::Absent);
    assert_eq!(r.store.get(&r.dir, "discord:bot"), Ok(Some("D".into())), "the bot still logs in");
    let st = r.store.state(&r.dir);
    assert_eq!((st.kind.as_str(), st.reason.as_deref(), st.pending), ("file", Some("legacy"), 2));
    assert_eq!(all(&r.dir).unwrap().len(), 2);
    assert_eq!(r.store.set(&r.dir, "jira:x.y", "v").unwrap_err().cause, Cause::Absent, "a new token still needs the switch");
}

#[test]
fn a_host_that_has_no_file_and_no_request_makes_no_call() {
    let r = rig("lazy");
    assert_eq!(r.store.start(&r.dir), None);
    assert_eq!(r.fake.count(), 0, "the stand-in's counter is zero");
    assert!(r.fake.calls().is_empty(), "and its log has no line");
    // a request asks: one probe
    assert_eq!(r.store.state(&r.dir).kind, "keychain");
    assert_eq!(r.fake.count(), 1);
    // the Linux route never asks
    let linux = Store::with(Runner::Fake(r.fake.clone()), false, false, BOUND);
    assert_eq!(linux.start(&r.dir), None);
    assert_eq!(linux.state(&r.dir).kind, "file");
    assert_eq!(r.fake.count(), 1);
}

#[test]
fn every_call_names_the_new_service_or_the_legacy_one_in_full_and_none_lists_a_keychain() {
    let r = rig("calls");
    let store = Store::with(Runner::Fake(r.fake.clone()), true, true, BOUND);
    r.fake.put(super::SERVICE, "jira:a.example.net", "LEG");
    r.file(&[("linear:api", "CANARY-1"), ("discord:bot", "CANARY-2")]);
    store.start(&r.dir);
    store.set(&r.dir, "sentry:b.example.net", "CANARY-3").unwrap();
    store.set(&r.dir, "sentry:b.example.net", "CANARY-4").unwrap();
    store.get(&r.dir, "jira:a.example.net").unwrap();
    store.get(&r.dir, "webhook:none").unwrap();
    store.state(&r.dir);
    store.delete(&r.dir, "sentry:b.example.net").unwrap();
    let calls = r.fake.calls();
    assert!(calls.len() > 10);
    let want = scope(&r.dir);
    for c in &calls {
        assert!(!c.bad, "{c:?}");
        assert!(["find-generic-password", "add-generic-password", "delete-generic-password"].contains(&c.op.as_str()), "{c:?}");
        assert_eq!(c.keychain, r.fake.login.to_string_lossy(), "the login keychain is pinned on every call");
        assert!(!c.service.starts_with("Claude Code-credentials"), "{c:?}");
        let new = c.service == STORE_SERVICE && c.account.starts_with(&format!("{want}-"));
        let legacy = c.service == super::SERVICE && c.op != "add-generic-password" && security::name_ok(&c.account);
        assert!(new || legacy, "{c:?}");
        assert_eq!(c.value_on_stdin, c.op == "add-generic-password", "only an add sends a value, by stdin: {c:?}");
    }
    // AC24: nothing of a value in the record
    let record = format!("{calls:?}");
    for v in ["CANARY-1", "CANARY-2", "CANARY-3", "CANARY-4", "LEG"] {
        assert!(!record.contains(v) && !record.contains(&security::hex(v.as_bytes())), "{v}");
    }
}

#[test]
fn a_value_with_non_ascii_and_a_space_is_saved_and_read_back_equal_on_both_routes() {
    let r = rig("utf8");
    let v = "änother 日本 token -A";
    r.store.set(&r.dir, "linear:api", v).unwrap();
    assert_eq!(r.kept("linear:api").as_deref(), Some(v));
    r.store.advance(Duration::from_secs(31));
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(Some(v.to_string())));
    let file = Store::with(Runner::Fake(r.fake.clone()), false, false, BOUND);
    file.set(&r.dir, "jira:x.y", v).unwrap();
    assert_eq!(file.get(&r.dir, "jira:x.y"), Ok(Some(v.to_string())));
}

#[test]
fn a_stored_value_that_is_not_hex_is_an_error_and_not_a_token() {
    let r = rig("junk");
    r.fake.put(STORE_SERVICE, &r.acct("linear:api"), "not hex!");
    let e = r.store.get(&r.dir, "linear:api").unwrap_err();
    assert!(!e.msg.contains("not hex"), "the stored text is not echoed");
}

#[test]
fn a_save_removes_that_names_file_entry_and_a_delete_removes_it_too() {
    let r = rig("own");
    r.file(&[("odd\tname", "X"), ("jira:a.b", "old"), ("linear:api", "old")]);
    r.store.delete(&r.dir, "odd\tname").unwrap();
    assert!(!all(&r.dir).unwrap().contains_key("odd\tname"), "a name the store refuses is removed from the file only");
    r.fake.mode(Mode::Locked);
    r.store.delete(&r.dir, "jira:a.b").unwrap_err();
    assert!(!all(&r.dir).unwrap().contains_key("jira:a.b"), "the user asked it gone, also when the store is down");
    r.store.retry();
    r.fake.mode(Mode::Normal);
    r.store.set(&r.dir, "linear:api", "new").unwrap();
    assert!(!r.dir.join(FILE).exists());
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(Some("new".into())));
}

#[test]
fn on_linux_the_file_is_kept_as_before_with_mode_600_and_no_switch_and_no_call() {
    use std::os::unix::fs::PermissionsExt;
    let fake = Fake::new("linux");
    let d = fake.dir.join("data");
    let s = Store::with(Runner::Fake(fake.clone()), false, false, BOUND);
    assert_eq!(s.get(&d, "t"), Ok(None));
    s.set(&d, "t", "s3cret").unwrap();
    s.set(&d, "other", "x").unwrap();
    assert_eq!(s.get(&d, "t"), Ok(Some("s3cret".into())));
    assert_eq!(std::fs::metadata(d.join(FILE)).unwrap().permissions().mode() & 0o777, 0o600);
    assert!(!d.join(FILE_TMP).exists());
    let st = s.state(&d);
    assert_eq!((st.kind.as_str(), st.reason.as_deref(), st.in_file), ("file", Some("linux"), false));
    s.delete(&d, "t").unwrap();
    assert_eq!((s.get(&d, "t"), s.get(&d, "other")), (Ok(None), Ok(Some("x".into()))));
    assert!(s.set_in_file(&d, true).is_err());
    std::fs::write(d.join(FILE), "{broken").unwrap();
    assert!(s.set(&d, "x", "y").is_err() && s.delete(&d, "t1").is_err());
    assert_eq!(std::fs::read_to_string(d.join(FILE)).unwrap(), "{broken");
    assert_eq!(s.state(&d).reason.as_deref(), Some("unreadable"));
    assert_eq!(fake.count(), 0, "Linux asks no key store");
}

#[test]
fn writers_at_once_lose_nothing_on_the_file_route() {
    let d = std::env::temp_dir().join(format!("ikkc-many-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    let threads: Vec<_> = (0..8).map(|i| { let d = d.clone(); std::thread::spawn(move || change(&d, |m| drop(m.insert(format!("t{i}"), "v".into()))).unwrap()) }).collect();
    threads.into_iter().for_each(|t| t.join().unwrap());
    assert_eq!(all(&d).unwrap().len(), 8);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn an_entry_that_cannot_move_is_not_tried_again_until_the_file_changes_or_retry() {
    let r = rig("stuck");
    r.file(&[("linear:api", "L1")]);
    r.fake.mode(Mode::WrongValue);
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(Some("L1".into())));
    let adds = |r: &Rig| r.fake.calls().iter().filter(|c| c.op == "add-generic-password").count();
    assert_eq!(adds(&r), 1, "one pass: add, read back, delete");
    for _ in 0..5 {
        r.store.advance(Duration::from_secs(31));
        assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(Some("L1".into())));
    }
    assert_eq!(adds(&r), 1, "a poll does not write the same entry again");
    // the file changes: tried again
    r.fake.mode(Mode::Normal);
    r.file(&[("linear:api", "L1"), ("discord:bot", "D")]);
    assert_eq!(r.store.get(&r.dir, "discord:bot"), Ok(Some("D".into())));
    assert!(!r.dir.join(FILE).exists());
    // or "Thử lại"
    let r = rig("stuck2");
    r.file(&[("linear:api", "L1")]);
    r.fake.mode(Mode::WrongValue);
    r.store.start(&r.dir);
    r.fake.mode(Mode::Normal);
    r.store.start(&r.dir);
    assert!(r.dir.join(FILE).exists(), "not tried again by itself");
    r.store.retry();
    r.store.start(&r.dir);
    assert!(!r.dir.join(FILE).exists());
}

/// Major D: a token that stays in the file, a name that is nowhere, a stuck file and a store that answers rc 37 make at most one call per
/// token inside the 30 seconds, however many polls and webhook requests come.
#[test]
fn a_hundred_polls_with_a_stuck_file_or_no_store_make_at_most_one_call_per_token() {
    let polls = |r: &Rig, names: &[&str]| {
        for n in names {
            r.store.get(&r.dir, n).unwrap();
        }
        let after_first = r.fake.count();
        for _ in 0..100 {
            for n in names {
                assert!(r.store.get(&r.dir, n).is_ok());
            }
        }
        assert_eq!(r.fake.count(), after_first, "100 more polls made no call");
        after_first
    };
    // a stuck file: the read-back differs, the entry stays in the file
    let r = rig("poll-stuck");
    r.file(&[("linear:api", "L1")]);
    r.fake.mode(Mode::WrongValue);
    let n = polls(&r, &["linear:api", "webhook:none"]);
    assert!(n <= 4 + 2 + 2, "one pass (find, add, read back, delete), and at most a find and a legacy find per token: {n}");
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(Some("L1".into())));
    // a store that answers rc 37 with a legacy file
    let r = rig("poll-absent");
    r.file(&[("discord:bot", "D")]);
    r.fake.mode(Mode::Absent);
    let n = polls(&r, &["discord:bot", "webhook:none"]);
    assert!(n <= 2 + 2 + 2, "{n}");
    assert_eq!(r.store.get(&r.dir, "discord:bot"), Ok(Some("D".into())));
    // 30 seconds later the store is asked again, once per token
    r.store.advance(Duration::from_secs(31));
    let before = r.fake.count();
    for _ in 0..100 {
        r.store.get(&r.dir, "discord:bot").unwrap();
    }
    assert!(r.fake.count() - before <= 3, "{}", r.fake.count() - before);
    // a file written by someone else is looked at at once, inside the 30 seconds
    r.file(&[("discord:bot", "D"), ("linear:api", "NEW")]);
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(Some("NEW".into())));
}

/// AC5: a move made by `get` leaves a note of counts for the host's log, and none when nothing moved.
#[test]
fn a_move_made_by_a_get_leaves_a_note_with_counts_and_no_name_or_value() {
    let r = rig("note");
    assert_eq!(r.store.take_note(), None);
    r.file(&[("linear:api", "CANARY-V"), ("jira:a.example.net", "CANARY-W")]);
    r.store.get(&r.dir, "linear:api").unwrap();
    let note = r.store.take_note().expect("two tokens moved");
    assert!(note.contains('2') && !note.contains("CANARY") && !note.contains("linear") && !note.contains("jira"), "{note}");
    assert_eq!(r.store.take_note(), None, "taken once");
}

/// An entry of the file that no key store call can name (a control character) stays in the file, is read from it, and counts as pending.
#[test]
fn a_file_name_the_store_cannot_name_stays_in_the_file_and_is_read_from_it() {
    let r = rig("oddfile");
    r.file(&[("jira:odd\tname", "OLD"), ("linear:api", "L")]);
    assert_eq!(r.store.get(&r.dir, "jira:odd\tname"), Ok(Some("OLD".into())));
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(Some("L".into())));
    assert_eq!(all(&r.dir).unwrap().keys().collect::<Vec<_>>(), ["jira:odd\tname"]);
    // it can never move, so it is not "waiting to move": "Thử lại" could not succeed. The state is the plain key store, the entry is still read
    let st = r.store.state(&r.dir);
    assert_eq!((st.kind.as_str(), st.pending), ("keychain", 0));
    r.store.retry();
    assert_eq!(r.store.get(&r.dir, "jira:odd\tname"), Ok(Some("OLD".into())));
}

/// A store found working by the switch's own probe is not `unavailable` any more.
#[test]
fn the_switch_probe_that_finds_the_store_working_clears_the_unavailable_mark() {
    let r = rig("clear");
    r.fake.mode(Mode::Locked);
    assert_eq!(r.store.get(&r.dir, "linear:api").unwrap_err().cause, Cause::Unavailable);
    r.fake.mode(Mode::Normal);
    assert!(r.store.set_in_file(&r.dir, true).is_err(), "it works: no switch");
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(None), "and the mark is gone, with no retry");
}

/// The one real spawn, run on `/bin/sh`: a big output, the exit code, the kill at the bound, and a tool that cannot start.
#[test]
fn the_real_runner_reads_a_large_output_keeps_the_exit_code_and_kills_at_the_bound() {
    use std::process::Command;
    let sh = |script: &str| {
        let mut c = Command::new("/bin/sh");
        c.args(["-c", script]);
        c
    };
    // 40 KB: more than a pipe holds, as 16 KiB of hex for an 8192 character token nearly is
    let (code, out) = security::run_command(sh("head -c 40000 /dev/zero | tr '\\0' a"), None, true, Duration::from_secs(5)).unwrap();
    assert_eq!((code, out.len()), (0, 40000));
    assert_eq!(security::run_command(sh("exit 44"), None, true, Duration::from_secs(5)), Ok((44, String::new())));
    assert_eq!(security::run_command(sh("cat"), Some("abc\n".into()), true, Duration::from_secs(5)), Ok((0, "abc\n".into())), "the stdin is closed, so cat ends");
    assert_eq!(security::run_command(sh("echo out; exit 0"), None, false, Duration::from_secs(5)), Ok((0, String::new())), "no stdout asked, none read");
    let t = std::time::Instant::now();
    assert_eq!(security::run_command(sh("exec sleep 30"), None, true, Duration::from_millis(300)), Err(security::Timeout));
    assert!(t.elapsed() < Duration::from_secs(3), "killed at the bound");
    assert_eq!(security::run_command(Command::new("/nonexistent/security"), None, true, Duration::from_secs(1)), Ok((37, String::new())), "no tool is no key store");
}

/// The public functions, on this OS's own route and the stand-in: the shape every caller sees.
#[test]
fn the_public_functions_save_read_replace_and_delete_through_the_stand_in() {
    let d = std::env::temp_dir().join(format!("ikkc-pub-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    let name = format!("test:{}", std::process::id());
    assert_eq!(get(&d, &name), Ok(None));
    set(&d, &name, "s3cret").unwrap();
    assert_eq!(get(&d, &name), Ok(Some("s3cret".to_string())));
    set_typed(&d, &name, "änother").unwrap();
    assert_eq!(get(&d, &name), Ok(Some("änother".to_string())));
    delete(&d, &name).unwrap();
    assert_eq!(get(&d, &name), Ok(None));
    assert!(set(&d, "bad\tname", "v").is_err() || !cfg!(target_os = "macos"));
    retry();
    let _ = std::fs::remove_dir_all(&d);
}

/// By hand, on the login keychain, with a name of its own: `cargo test --lib keychain::tests::real -- --ignored --test-threads=1`. The
/// EM schedules it (phase QA); it adds, replaces, moves from a file, reads the legacy item of the release before and deletes by exact service
/// and account. It never lists a keychain and never names a Claude item; `list-keychains` and `default-keychain` are compared before and after.
#[cfg(target_os = "macos")]
#[test]
#[ignore = "uses the real login keychain: run by hand, once"]
fn real_login_keychain_round_trip_migration_and_legacy_on_a_test_name() {
    let tool = |args: &[&str]| std::process::Command::new(security::PROGRAM).args(args).output().map(|o| String::from_utf8_lossy(&o.stdout).to_string()).unwrap_or_default();
    let before = (tool(&["list-keychains"]), tool(&["default-keychain"]));
    let d = std::env::temp_dir().join(format!("ikkc-real-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    let name = format!("test:ikt-real-{}", std::process::id());
    let store = Store::with(Runner::Real, true, false, security::BOUND);
    let canary = format!("CANARY-{}-änother", std::process::id());
    store.set(&d, &name, &canary).unwrap();
    assert_eq!(store.get(&d, &name), Ok(Some(canary.clone())));
    store.set(&d, &name, "replaced").unwrap();
    store.retry();
    assert_eq!(store.get(&d, &name), Ok(Some("replaced".into())));
    store.delete(&d, &name).unwrap();
    store.retry();
    assert_eq!(store.get(&d, &name), Ok(None));
    // a file moves in
    std::fs::write(d.join(FILE), serde_json::to_vec(&BTreeMap::from([(name.clone(), canary.clone())])).unwrap()).unwrap();
    store.start(&d);
    assert!(!d.join(FILE).exists());
    store.retry();
    assert_eq!(store.get(&d, &name), Ok(Some(canary)));
    store.delete(&d, &name).unwrap();
    // the item of the release before, made as it was (a test name, a canary), moves with a read-back and a release build deletes it
    let legacy = format!("test:ikt-legacy-{}", std::process::id());
    let login = std::path::PathBuf::from(std::env::var_os("HOME").unwrap()).join("Library/Keychains/login.keychain-db");
    let made = std::process::Command::new(security::PROGRAM).args(["add-generic-password", "-U", "-s", super::SERVICE, "-a", &legacy, "-w", "LEGACY-CANARY"]).arg(&login).status().unwrap();
    assert!(made.success());
    let release = Store::with(Runner::Real, true, true, security::BOUND);
    assert_eq!(release.get(&d, &legacy), Ok(Some("LEGACY-CANARY".into())));
    let gone = std::process::Command::new(security::PROGRAM).args(["find-generic-password", "-s", super::SERVICE, "-a", &legacy]).arg(&login).output().unwrap();
    assert_eq!(gone.status.code(), Some(44), "a release build deleted the legacy item");
    release.retry();
    assert_eq!(release.get(&d, &legacy), Ok(Some("LEGACY-CANARY".into())), "and the copy is in the store");
    release.delete(&d, &legacy).unwrap();
    assert_eq!(before, (tool(&["list-keychains"]), tool(&["default-keychain"])), "no keychain was added or made the default");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn the_reserved_name_is_refused_by_get_set_and_delete_in_any_case_and_never_reaches_the_store() {
    let d = std::env::temp_dir().join(format!("ikkc-reserved-{}", std::process::id()));
    for name in ["audit:0123456789abcdef", " Audit:x ", "AUDIT:"] {
        assert!(reserved(name), "{name}");
        assert!(get(&d, name).is_err() && set(&d, name, "v").is_err() && delete(&d, name).is_err(), "{name}");
        assert_eq!(set_typed(&d, name, "v").unwrap_err().cause, Cause::Other, "{name}");
    }
    assert!(!reserved("audits:x") && !reserved("jira:audit:x") && !reserved("aud"));
    assert!(!d.exists(), "nothing was written");
}

#[cfg(target_os = "macos")]
#[test]
fn the_chain_key_is_read_and_written_straight_in_the_key_store_with_no_file_and_no_move() {
    let r = rig("chain");
    let name = "audit:0123456789abcdef";
    assert_eq!(r.store.chain_get(&r.dir, name), Ok(None), "exit 44 is no key yet");
    r.store.chain_set(&r.dir, name, "ab".repeat(32).as_str()).unwrap();
    assert_eq!(r.kept(name).as_deref(), Some("ab".repeat(32).as_str()));
    assert_eq!(r.other().chain_get(&r.dir, name).unwrap().as_deref(), Some("ab".repeat(32).as_str()));
    assert!(!r.dir.join(FILE).exists(), "never a file");
    assert!(!super::store::movable(name, "v"), "migrate never moves it");
}

#[cfg(target_os = "macos")]
#[test]
fn a_chain_key_call_on_a_locked_exit_37_or_silent_store_is_unavailable_and_on_no_keychain_is_absent_with_no_call() {
    let r = rig("chain-locked");
    let name = "audit:0123456789abcdef";
    // a read-back that differs from what was saved is an error: the audit relies on `chain_set` for the compare
    r.fake.mode(Mode::WrongValue);
    assert!(r.store.chain_set(&r.dir, name, "ab").is_err(), "a value that did not come back is not saved");
    r.fake.mode(Mode::Normal);
    r.fake.mode(Mode::Locked);
    assert_eq!(r.store.chain_get(&r.dir, name).unwrap_err().cause, Cause::Unavailable);
    assert_eq!(r.store.chain_set(&r.dir, name, "ab").unwrap_err().cause, Cause::Unavailable);
    assert!(r.fake.item(STORE_SERVICE, &r.acct(name)).is_none());
    // exit 37 is what a token read takes for "no key store" (a remote Mac over SSH): for the chain key it is unavailable, never absent, so a host that cannot ask refuses
    r.fake.mode(Mode::Absent);
    assert_eq!(r.store.chain_get(&r.dir, name).unwrap_err().cause, Cause::Unavailable, "exit 37");
    assert_eq!(r.store.chain_set(&r.dir, name, "ab").unwrap_err().cause, Cause::Unavailable, "exit 37");
    // the bound ends a call that does not answer: unavailable too
    r.fake.mode(Mode::Hang);
    assert_eq!(r.store.chain_get(&r.dir, name).unwrap_err().cause, Cause::Unavailable, "no answer");
    r.fake.mode(Mode::Locked);
    let n = rig("chain-none");
    std::fs::remove_file(&n.fake.login).unwrap();
    assert_eq!(n.store.chain_get(&n.dir, name).unwrap_err().cause, Cause::Absent);
    assert_eq!(n.store.chain_set(&n.dir, name, "ab").unwrap_err().cause, Cause::Absent);
    assert_eq!(n.fake.count(), 0);
}

// V3-6 (IKE-386), 4F.9 D4: the reads of a run's record.

#[test]
fn a_record_read_asks_past_the_cache_moves_nothing_and_looks_at_no_other_item() {
    let r = rig("peek-plain");
    let put = |v: &str| r.fake.put(STORE_SERVICE, &r.acct("linear:api"), &security::hex(v.as_bytes()));
    put("old");
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(Some("old".to_string())));
    put("new");
    assert_eq!(r.store.get(&r.dir, "linear:api"), Ok(Some("old".to_string())), "the 30 seconds");
    assert_eq!(r.store.read(&r.dir, "linear:api"), Ok(Some("new".to_string())));
    // a file that waits to be moved stays where it is, and no legacy item is looked for
    r.file(&[("jira:a.b", "in the file")]);
    let before = r.fake.count();
    assert_eq!(r.store.read(&r.dir, "jira:a.b"), Ok(None), "the file's values are taken apart, all of them at once");
    assert!(r.dir.join(FILE).exists());
    let made: Vec<(String, String)> = r.fake.calls()[before..].iter().map(|c| (c.op.clone(), c.service.clone())).collect();
    assert_eq!(made, [STORE_SERVICE, SERVICE].map(|s| ("find-generic-password".to_string(), s.to_string())), "the item of the release before too");
}

#[test]
fn a_record_read_finds_the_item_of_the_release_before_and_moves_nothing() {
    let r = rig("peek-legacy");
    r.fake.put(SERVICE, "linear:api", "old-release");
    let items = r.fake.items();
    assert_eq!(r.store.read(&r.dir, "linear:api"), Ok(Some("old-release".to_string())));
    assert_eq!(r.fake.items(), items, "nothing moved, nothing deleted");
    // names as `config.json` may hold them: the old service takes them on argv, and one it refuses has no item, which is not unread
    for name in ["jira: a.example/x y \" ", "jira:việt.example", "-x"] {
        assert_eq!(r.store.read(&r.dir, name), Ok(None), "{name:?}");
    }
    assert!(r.fake.calls().iter().all(|c| c.op == "find-generic-password"));
    // locked between the two calls: the second is not made, and the reading is not an empty one
    r.fake.lock_after(1);
    let before = r.fake.count();
    assert_eq!(r.store.read(&r.dir, "linear:api").map_err(|e| e.cause), Err(Cause::Unavailable));
    assert_eq!(r.fake.count(), before + 1);
}

#[test]
fn an_item_of_the_release_before_that_cannot_be_read_is_unread_and_marks_nothing() {
    let r = rig("peek-legacy-locked");
    r.fake.refuse(Some(SERVICE));
    assert_eq!(r.store.read(&r.dir, "linear:api").map_err(|e| e.cause), Err(Cause::Unavailable));
    r.fake.refuse(None);
    let calls = r.fake.count();
    assert_eq!(r.store.get(&r.dir, "jira:a.b"), Ok(None));
    assert!(r.fake.count() > calls, "a monitor's get still asks");
}

#[cfg(unix)]
#[test]
fn a_record_read_of_a_file_route_reads_a_plain_file_only() {
    let r = rig("peek-file");
    let linux = Store::with(Runner::Fake(r.fake.clone()), false, false, BOUND);
    r.file(&[("jira:a.b", "t")]);
    assert_eq!(linux.read(&r.dir, "jira:a.b"), Ok(Some("t".to_string())));
    std::fs::rename(r.dir.join(FILE), r.dir.join("elsewhere")).unwrap();
    std::os::unix::fs::symlink(r.dir.join("elsewhere"), r.dir.join(FILE)).unwrap();
    assert!(linux.read(&r.dir, "jira:a.b").is_err());
}

#[cfg(target_os = "macos")]
#[test]
fn with_the_switch_on_an_audit_key_that_cannot_be_asked_is_none_and_one_that_can_is_read() {
    let r = rig("peek-switch");
    r.store.chain_set(&r.dir, "audit:x", "6b").unwrap();
    std::fs::write(r.dir.join(FILE_MODE), "file\n").unwrap();
    assert_eq!(r.store.chain_peek(&r.dir, "audit:x"), Ok(Some("6b".to_string())), "quiet: asked");
    let calls = r.fake.count();
    r.fake.lock_after(0);
    assert_eq!(r.store.chain_peek(&r.dir, "audit:x"), Ok(None), "not quiet");
    assert_eq!(r.fake.count(), calls);
    r.fake.lock_after(usize::MAX - calls);
    r.fake.mode(Mode::Locked);
    assert!(r.store.chain_get(&r.dir, "audit:x").is_err(), "sets the mark");
    let calls = r.fake.count();
    assert_eq!(r.store.chain_peek(&r.dir, "audit:x"), Ok(None), "marked");
    assert_eq!(r.fake.count(), calls);
    std::fs::remove_file(r.dir.join(FILE_MODE)).unwrap();
    assert!(r.store.chain_peek(&r.dir, "audit:x").is_err(), "with the switch off, as before");
    std::fs::write(r.dir.join(FILE_MODE), "file\n").unwrap();
    std::fs::remove_file(&r.fake.login).unwrap();
    assert_eq!(r.store.chain_peek(&r.dir, "audit:x"), Ok(None), "no login keychain");
}

#[cfg(target_os = "macos")]
#[test]
fn a_new_audit_key_touches_the_marker() {
    let r = rig("chain-stamp");
    // the process-wide stand-in: whether it takes the key is not what is looked at
    let _ = chain_key_set(&r.dir, "audit:x", "6b");
    assert!(r.dir.join(STAMP).is_file());
}

#[test]
fn a_record_read_marks_nothing_so_a_decision_and_a_monitor_still_ask() {
    for mode in [Mode::Hang, Mode::Locked] {
        let r = rig("peek-nomark");
        r.fake.mode(mode);
        assert_eq!(r.store.read(&r.dir, "linear:api").map_err(|e| e.cause), Err(Cause::Unavailable), "{mode:?}");
        #[cfg(target_os = "macos")]
        assert!(r.store.chain_peek(&r.dir, "audit:x").is_err());
        r.fake.mode(Mode::Normal);
        r.fake.put(STORE_SERVICE, &r.acct("jira:a.b"), &security::hex(b"t"));
        let calls = r.fake.count();
        assert_eq!(r.store.get(&r.dir, "jira:a.b"), Ok(Some("t".to_string())), "{mode:?}");
        assert_eq!(r.fake.count(), calls + 1, "the monitor's get asked");
        #[cfg(target_os = "macos")]
        {
            assert_eq!(r.store.chain_get(&r.dir, "audit:x"), Ok(None), "and so did a decision");
            assert_eq!(r.fake.count(), calls + 2);
        }
    }
}

/// R5b (a): `security` ended well and nothing of its output was heard. That is not an empty value, and the token would go unmatched.
#[test]
fn an_answer_with_no_bytes_is_unread_to_a_records_read_and_never_an_empty_value() {
    let r = rig("peek-nobytes");
    r.fake.put(STORE_SERVICE, &r.acct("linear:api"), &security::hex(b"t"));
    #[cfg(target_os = "macos")]
    r.store.chain_set(&r.dir, "audit:x", "6b").unwrap();
    r.fake.mode(Mode::NoBytes);
    assert_eq!(r.store.read(&r.dir, "linear:api").map_err(|e| e.cause), Err(Cause::Unavailable));
    #[cfg(target_os = "macos")]
    assert_eq!(r.store.chain_peek(&r.dir, "audit:x").map_err(|e| e.cause), Err(Cause::Unavailable));
    // the item of the release before is read by the same rule
    let old = rig("peek-nobytes-old");
    old.fake.put(SERVICE, "linear:api", "old-release");
    old.fake.mode(Mode::NoBytes);
    assert_eq!(old.store.read(&old.dir, "linear:api").map_err(|e| e.cause), Err(Cause::Unavailable));
    // an item saved empty prints its line end, so it is read, and nothing was marked
    r.fake.mode(Mode::Normal);
    r.fake.put(STORE_SERVICE, &r.acct("jira:a.b"), "");
    assert_eq!(r.store.read(&r.dir, "jira:a.b"), Ok(Some(String::new())));
    assert_eq!(r.store.read(&r.dir, "linear:api"), Ok(Some("t".to_string())));
}

#[test]
fn a_record_read_obeys_a_mark_that_is_there() {
    let r = rig("peek-obeys");
    r.fake.mode(Mode::Locked);
    assert!(r.store.get(&r.dir, "linear:api").is_err());
    r.fake.mode(Mode::Normal);
    let calls = r.fake.count();
    assert_eq!(r.store.read(&r.dir, "linear:api").map_err(|e| e.cause), Err(Cause::Unavailable));
    #[cfg(target_os = "macos")]
    assert!(r.store.chain_peek(&r.dir, "audit:x").is_err());
    assert_eq!(r.fake.count(), calls, "no call");
}

#[test]
fn a_store_that_locks_after_the_third_call_of_a_reading_gets_no_fourth() {
    let r = rig("peek-third");
    r.fake.lock_after(3);
    let read = |name: &str| r.store.read(&r.dir, name);
    let names: Vec<String> = (0..6).map(|i| format!("jira:{i}")).collect();
    let got = crate::host::known::gather_with(&r.dir, &[], &names, Some(&read), &|| Ok(None));
    assert!(got.is_err());
    assert_eq!(r.fake.count(), 3);
    #[cfg(target_os = "macos")]
    assert!(r.store.chain_peek(&r.dir, "audit:x").is_err());
    assert_eq!(r.fake.count(), 3, "the audit key is not asked for either");
}

// K1. No test opens or asks the login keychain, and none makes or locks one: the answers are a pure map, and the real call is made on a
// path where there is no keychain.

#[test]
fn only_an_opened_keychain_that_says_it_is_unlocked_may_be_asked() {
    // open, status call, bits: unlocked 1, readable 2, writable 4
    assert!(security::quiet_answer(0, 0, 1) && security::quiet_answer(0, 0, 7));
    for (open, status, bits) in [(0, 0, 0), (0, 0, 6), (0, -25294, 7), (-25294, 0, 7), (0, -25308, 1), (1, 0, 1)] {
        assert!(!security::quiet_answer(open, status, bits), "{open} {status} {bits}");
    }
}

#[cfg(target_os = "macos")]
#[test]
fn a_keychain_that_is_not_there_is_no_clear_answer_and_is_not_made() {
    let dir = std::env::temp_dir().join(format!("ikpeek-quiet-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let gone = dir.join("not-there.keychain-db");
    assert!(!security::quiet_real(gone.to_str().unwrap()));
    assert!(!gone.exists());
    let _ = std::fs::remove_dir_all(&dir);
}

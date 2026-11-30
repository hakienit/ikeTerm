//! ikeTerm's git commands against a real remote: the private QA sandbox repo (docs/qa-real-plan.html, step 2).
//! Ignored, and a no-op without QA_SANDBOX (the clone URL). Run one at a time:
//! `QA_SANDBOX=https://github.com/hakienit/iketerm-qa-sandbox.git cargo test real_git_sandbox -- --ignored --nocapture`
//! It works on branches and a tag named `qa/<seconds>` and deletes them on the remote at the end.

use std::fs;
use std::process::Command;

use super::*;

fn run(dir: &std::path::Path, args: &[&str]) {
    let ok = Command::new("git").current_dir(dir).args(args).status().unwrap().success();
    assert!(ok, "git {args:?}");
}

#[test]
#[ignore]
fn real_git_sandbox_round_trip() {
    let Ok(url) = std::env::var("QA_SANDBOX") else { return };
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs();
    let dir = std::env::temp_dir().join(format!("iketerm-qa-{stamp}"));
    run(&std::env::temp_dir(), &["clone", "-q", &url, dir.to_str().unwrap()]);
    let p = dir.to_str().unwrap().to_owned();
    run(&dir, &["config", "user.name", "ikeTerm QA"]);
    run(&dir, &["config", "user.email", "qa@iketerm.invalid"]);
    let a = format!("qa/{stamp}-a");
    let b = format!("qa/{stamp}-b");
    let tag = format!("qa-{stamp}");
    let step = |name: &str| eprintln!("ok  {name}");

    // a branch from main, a commit, a first push that publishes it
    git_branch_create(p.clone(), a.clone(), "main".into(), true).unwrap();
    fs::write(dir.join("NOTES.md"), "first line\n").unwrap();
    git_stage(p.clone(), vec!["NOTES.md".into()]).unwrap();
    git_commit(p.clone(), "qa: add notes".into()).unwrap();
    git_push(p.clone()).unwrap();
    git_fetch(p.clone()).unwrap();
    let br = git_branches(p.clone()).unwrap();
    assert_eq!((br.current.as_deref(), br.upstream.as_deref(), br.ahead), (Some(a.as_str()), Some(format!("origin/{a}").as_str()), Some(0)));
    step("branch, commit, push, fetch");

    // a stash found by its hash, applied back
    fs::write(dir.join("NOTES.md"), "first line\nstashed line\n").unwrap();
    git_stash_push(p.clone(), Some("qa stash".into()), false, false).unwrap();
    let st = git_stash_list(p.clone()).unwrap();
    assert_eq!(st[0].message, "qa stash");
    git_stash_apply(p.clone(), 0, true, Some(st[0].hash.clone())).unwrap();
    assert!(fs::read_to_string(dir.join("NOTES.md")).unwrap().contains("stashed line"));
    git_discard(p.clone(), "NOTES.md".into(), false).unwrap();
    step("stash push, pop by hash, discard");

    // a second branch changes the same line: merging it stops on a conflict, settled with ours
    git_branch_create(p.clone(), b.clone(), "main".into(), true).unwrap();
    fs::write(dir.join("NOTES.md"), "their line\n").unwrap();
    git_stage(p.clone(), vec!["NOTES.md".into()]).unwrap();
    git_commit(p.clone(), "qa: their notes".into()).unwrap();
    git_push(p.clone()).unwrap();
    git_switch(p.clone(), a.clone()).unwrap();
    assert!(git_merge(p.clone(), b.clone()).is_err(), "the merge should stop on the conflict");
    assert!(git_branches(p.clone()).unwrap().merging);
    git_resolve(p.clone(), "NOTES.md".into(), "ours".into()).unwrap();
    git_merge_continue(p.clone()).unwrap();
    assert_eq!(fs::read_to_string(dir.join("NOTES.md")).unwrap(), "first line\n");
    git_push(p.clone()).unwrap();
    step("conflict, resolve ours, merge continue, push");

    // a tag on the remote, then gone
    let head = git(&p, &["rev-parse", "HEAD"]).unwrap().trim().to_owned();
    git_tag_create(p.clone(), tag.clone(), head, Some("qa tag".into())).unwrap();
    git_tag_push(p.clone(), tag.clone()).unwrap();
    git_tag_delete(p.clone(), tag.clone(), true).unwrap();
    step("tag create, push, delete on remote");

    // clean the remote
    git_delete_remote_branch(p.clone(), format!("origin/{b}")).unwrap();
    git_switch(p.clone(), "main".into()).unwrap();
    git_delete_remote_branch(p.clone(), format!("origin/{a}")).unwrap();
    git_fetch(p.clone()).unwrap();
    assert!(git_remote_branches(p.clone()).unwrap().iter().all(|r| !r.contains(&stamp.to_string())));
    step("remote branches deleted");
    fs::remove_dir_all(&dir).unwrap();
}

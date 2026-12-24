//! ikeTerm's git commands against a real remote: the private QA sandbox repo (docs/qa-real-plan.html, step 2).
//! Ignored, and a no-op without QA_SANDBOX (the clone URL). Run one at a time:
//! `QA_SANDBOX=https://github.com/hakienit/iketerm-qa-sandbox.git cargo test real_git_sandbox -- --ignored --nocapture`
//! It works on branches and a tag named `qa/<seconds>` and deletes them on the remote at the end.

use std::fs;
use std::process::Command;

use super::guard::Who;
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
    fetch(&p, Who::Press).unwrap();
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
    fetch(&p, Who::Press).unwrap();
    assert!(git_remote_branches(p.clone()).unwrap().iter().all(|r| !r.contains(&stamp.to_string())));
    step("remote branches deleted");
    fs::remove_dir_all(&dir).unwrap();
}

/// IKE-199 against the real remote and the real `gh` (docs/qa-p8.html): a folder on `main` with work not committed is reviewed, then its
/// pull request is made on a new branch; asked again, the open one is given back. The pull request is closed and its branch deleted at the end.
/// `QA_SANDBOX=https://github.com/hakienit/iketerm-qa-sandbox.git cargo test real_review_pr -- --ignored --nocapture`
#[test]
#[ignore]
fn real_review_pr_sandbox() {
    let Ok(url) = std::env::var("QA_SANDBOX") else { return };
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs();
    let dir = std::env::temp_dir().join(format!("iketerm-qa-pr-{stamp}"));
    run(&std::env::temp_dir(), &["clone", "-q", &url, dir.to_str().unwrap()]);
    run(&dir, &["config", "user.name", "ikeTerm QA"]);
    run(&dir, &["config", "user.email", "qa@iketerm.invalid"]);
    let p = dir.to_str().unwrap().to_owned();
    fs::write(dir.join(format!("qa-{stamp}.md")), "a file the review shows as new\n").unwrap();
    let readme = fs::read_to_string(dir.join("README.md")).unwrap();
    fs::write(dir.join("README.md"), format!("{readme}\nQA {stamp}\n")).unwrap();

    let data = std::env::temp_dir().join(format!("iketerm-qa-pr-data-{stamp}"));
    fs::create_dir_all(&data).unwrap();
    let r = review::read(&data, &p, None).unwrap();
    assert_eq!((r.branch.as_deref(), r.base.as_deref(), r.on_base, r.forge.as_deref()), (Some("main"), Some("origin/main"), true, Some("github")));
    assert_eq!(r.files.len(), 2, "{:?}", r.files.iter().map(|f| &f.path).collect::<Vec<_>>());
    assert!(r.files.iter().all(|f| f.uncommitted && !f.committed));
    eprintln!("ok  review of main with two files not committed");

    let branch = format!("qa/{stamp}-pr");
    let shown = r.remote.clone().unwrap_or_default();
    let ask = |stamp, head| review::PrAsk { stamp, head, base: "origin/main", branch: Some(&branch), title: "QA: review and PR from ikeTerm", body: "Made by the P8 QA test; closed at its end.", committed: None, pushed: None, remote: Some(&shown) };
    // a stamp of another review is refused before anything is done
    assert!(review::create_pr(&data, &p, &ask("stale", None)).is_err());
    assert_eq!(git(&p, &["symbolic-ref", "--short", "HEAD"]).unwrap().trim(), "main");
    let done = review::create_pr(&data, &p, &ask(&r.stamp, Some(&r.head))).unwrap();
    let (made, link) = (done.branch, done.url);
    assert_eq!(made, branch);
    assert!(link.contains("/pull/"), "{link}");
    eprintln!("ok  pull request {link}");

    // asked again on the branch, nothing left to commit: the open one is given back, no second one is made
    let again = review::read(&data, &p, Some("origin/main")).unwrap();
    assert_eq!((again.branch.as_deref(), again.on_base, again.ahead), (Some(branch.as_str()), false, 1));
    assert!(again.files.iter().all(|f| f.committed && !f.uncommitted));
    let mut asked = ask(&again.stamp, Some(&again.head));
    asked.branch = None;
    assert_eq!(review::create_pr(&data, &p, &asked).unwrap().url, link);
    eprintln!("ok  asked again, the same pull request");

    let closed = Command::new("gh").current_dir(&dir).args(["pr", "close", &link, "--delete-branch"]).status().unwrap().success();
    assert!(closed, "gh pr close");
    eprintln!("ok  closed and its branch deleted");
    fs::remove_dir_all(&dir).unwrap();
}

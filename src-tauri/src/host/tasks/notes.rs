//! Notes kept for a repo (P9 C4b; Linear IKE-242): the user adds, edits and deletes them on the Desktop; an agent proposes them at the end
//! of a run and the user approves each one; every headless run in the repo reads them after its prompt. The log holds ids, never a note.
use super::*;
use crate::host::repoid::{self, path_ok};
use crate::host::store::{Owner, AGENT_PREFIX};
use crate::host::subtasks;
use std::path::{Component, Path};

/// The notes one run gets at most, whole notes, the newest change first.
pub(super) const NOTES_BYTES: usize = 8 * 1024;
/// Note proposals of one Task that may wait at once.
const PENDING_MAX: usize = 10;

/// The repo a folder is in, as notes are kept by: its main worktree (a linked worktree's runs read the repo's notes), read from the `.git`
/// entries without running git, whose pointers could name another machine (IKE-374). A repo whose pointer is not followed
/// (`--separate-git-dir`, a `.git` that is a link) is the nearest folder with a `.git`; outside a repo it is the folder itself.
pub(super) fn repo_of(cwd: &str) -> String {
    // first: a look for `.git` on a network path reaches the server too, so its text is kept as it is
    if !path_ok(cwd) {
        return cwd.to_string();
    }
    // `\\?\C:\x` and `C:\x` are one folder, so one key (`path_ok` lets no other `\\?\` form through, and off Windows none at all)
    repoid::repo_key(cwd).or_else(|| repoid::dot_git_top(cwd)).unwrap_or_else(|| repoid::strip_verbatim(cwd))
}

/// The text of a note: what the user or the agent wrote, without control or format characters, 1 to 1000 characters.
fn note_text(text: &str) -> Result<String, ErrorBody> {
    // a note is one line: a line break is a space, and no line of it can pass for the host's own
    let t = subtasks::plain_text(&text.replace(['\r', '\n', '\t'], " "));
    if t.is_empty() || t.chars().count() > subtasks::NOTE_CHARS {
        return Err(err(ErrorCode::InvalidArgs, format!("a note is 1 to {} characters", subtasks::NOTE_CHARS)));
    }
    Ok(t)
}

/// A repo key: an absolute folder on this machine without `..`, not the root of a disk. Only the text is looked at, so nothing is read and a
/// mapped drive passes (IKE-374).
fn repo_key(repo: &str) -> Result<(), ErrorBody> {
    let p = Path::new(repo);
    if !path_ok(repo) || p.components().any(|c| matches!(c, Component::ParentDir)) || p.parent().is_none() {
        let why = crate::lang::tr("repo là một thư mục tuyệt đối trên máy này (không phải đường dẫn mạng), không phải gốc ổ đĩa", "a repo is an absolute folder on this machine (not a network path), and not the root of a disk");
        return Err(err(ErrorCode::InvalidArgs, why));
    }
    Ok(())
}

/// The notes a run gets, newest change first, whole notes up to `NOTES_BYTES`.
pub(super) fn joined(notes: &[RepoNote]) -> Option<String> {
    let mut out = String::new();
    for n in notes {
        let line = format!("- {}\n", n.text);
        if out.len() + line.len() > NOTES_BYTES {
            break;
        }
        out.push_str(&line);
    }
    (!out.is_empty()).then(|| out.trim_end().to_string())
}

impl Tasks {
    /// What a headless run in `cwd` reads: the notes of its repo.
    pub(super) fn notes_for(&self, cwd: &str) -> Option<String> {
        joined(&self.store.notes(Some(&repo_of(cwd))).ok()?)
    }

    /// The repos that keep notes, and the notes of the folder given, read as runs in it read them: a linked worktree's notes are its
    /// repo's. Only one repo's texts come at once: a list is one frame.
    pub fn note_list(&self, a: &NoteList, client: &str) -> Result<NotesOk, ErrorBody> {
        self.desktop_only(client)?;
        let repos = self.store.note_repos().map_err(from_store)?;
        let notes = match &a.repo {
            // a key that keeps notes is read as it is: one kept before `repo_of` came to name another folder for it (IKE-374) stays in reach
            Some(r) => self.store.notes(Some(&if repos.contains(r) { r.clone() } else { repo_of(r) })).map_err(from_store)?,
            None => vec![],
        };
        Ok(NotesOk { notes, repos })
    }

    pub fn note_add(&self, a: &NoteAdd, client: &str) -> Result<RepoNote, ErrorBody> {
        self.desktop_only(client)?;
        repo_key(&a.repo)?;
        let note = self.store.note_add(&repo_of(&a.repo), &note_text(&a.text)?, CLIENT_DESKTOP).map_err(from_store)?;
        let _ = self.log.append(None, "note.added", json!({ "note": note.id, "repo": note.repo, "source": note.source }));
        Ok(note)
    }

    pub fn note_update(&self, a: &NoteUpdate, client: &str) -> Result<RepoNote, ErrorBody> {
        self.desktop_only(client)?;
        if !self.store.note_update(&a.id, &note_text(&a.text)?).map_err(from_store)? {
            return Err(err(ErrorCode::NotFound, format!("no note {}", a.id)));
        }
        let note = self.store.note_get(&a.id).map_err(from_store)?.ok_or_else(|| err(ErrorCode::NotFound, format!("no note {}", a.id)))?;
        let _ = self.log.append(None, "note.updated", json!({ "note": note.id, "repo": note.repo }));
        Ok(note)
    }

    pub fn note_delete(&self, id: &str, client: &str) -> Result<(), ErrorBody> {
        self.desktop_only(client)?;
        let note = self.store.note_get(id).map_err(from_store)?.ok_or_else(|| err(ErrorCode::NotFound, format!("no note {id}")))?;
        self.store.note_delete(id).map_err(from_store)?;
        let _ = self.log.append(None, "note.deleted", json!({ "note": note.id, "repo": note.repo }));
        Ok(())
    }

    /// Files the notes a run proposed for the repo of `cwd`, each once: not one the repo has, nor one that waits already.
    pub(super) fn file_notes(&self, e: &Execution, task: &Task, cwd: &str, items: &[Value]) {
        let (kept, mut dropped) = subtasks::read_notes(items);
        let repo = repo_of(cwd);
        // no approval accepts a note of such a folder (a network one): none waits for it, each is counted as dropped
        let refused = repo_key(&repo).is_err();
        let have: Vec<String> = self.store.notes(Some(&repo)).unwrap_or_default().into_iter().map(|n| n.text).collect();
        let waiting: Vec<(String, String)> = self
            .store
            .api_requests(Some("pending"))
            .unwrap_or_default()
            .into_iter()
            .filter(|r| r.kind == "note")
            .map(|r| (r.body["repo"].as_str().unwrap_or_default().to_string(), r.body["text"].as_str().unwrap_or_default().to_string()))
            .collect();
        let owner_id = format!("{AGENT_PREFIX}{}", task.id);
        let name: String = task.title.chars().take(100).collect();
        let owner = Owner { id: &owner_id, name: &name };
        let mut made = 0;
        for text in kept {
            if refused || have.contains(&text) || waiting.iter().any(|(r, t)| *r == repo && *t == text) {
                dropped += 1;
                continue;
            }
            let body = json!({ "text": text, "repo": repo, "task": task.id, "execution": e.id, "run": task.run.as_ref().map(|l| &l.run) });
            match self.store.phone_proposal_add(&owner, "note", &body, None, PENDING_MAX) {
                Ok(Some(_)) => made += 1,
                _ => dropped += 1,
            }
        }
        let _ = self.log.append(None, "note.proposed", json!({ "execution": e.id, "task": task.id, "made": made, "dropped": dropped }));
    }

    /// The Desktop approves a note an agent proposed: the repo keeps it, under the agent of its Task. A full repo refuses it, and it waits.
    pub(super) fn note_approve(&self, r: &ApiRequest) -> Result<String, ErrorBody> {
        let field = |k: &str| r.body.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
        let repo = field("repo");
        repo_key(&repo)?;
        let source = format!("{AGENT_PREFIX}{}", field("task"));
        let note = self.store.note_add(&repo, &note_text(&field("text"))?, &source).map_err(from_store)?;
        let _ = self.log.append(None, "note.added", json!({ "note": note.id, "repo": note.repo, "source": note.source }));
        Ok(note.id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(text: &str) -> RepoNote {
        RepoNote { id: "n".into(), repo: "/r".into(), text: text.into(), source: "desktop".into(), created_at: String::new(), updated_at: String::new() }
    }

    use crate::host::eventlog::EventLog;
    use crate::host::runtime::{AdapterCaps, RuntimeAdapter};
    use crate::host::store::Store;
    use crate::host::{NoObserver, RING_BYTES};

    /// An adapter that keeps what it was asked and answers with its prompt.
    struct Echo(Arc<Mutex<Vec<RunRequest>>>);
    struct Done;
    impl RunHandle for Done {
        fn cancel(&self) {}
    }
    impl RuntimeAdapter for Echo {
        fn kind(&self) -> &'static str {
            "fake"
        }
        fn caps(&self) -> AdapterCaps {
            AdapterCaps { modes: vec![RunMode::Headless], resume: false, structured_usage: false, permission_rules: true, transcript: false }
        }
        fn start(&self, req: RunRequest, sink: Arc<dyn RunSink>) -> Result<Arc<dyn RunHandle>, RuntimeError> {
            let answer = req.prompt.clone();
            self.0.lock().unwrap().push(req);
            sink.event(RunEvent::Started { runtime_session: None, version: None });
            sink.event(RunEvent::Finished { outcome: Outcome::Succeeded, result: Some(answer), exit_code: Some(0) });
            Ok(Arc::new(Done))
        }
    }

    fn rig(name: &str) -> (Arc<Tasks>, Arc<Mutex<Vec<RunRequest>>>, std::path::PathBuf) {
        let d = std::env::temp_dir().join(format!("iketerm-notes-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        for sub in ["app", "application"] {
            std::fs::create_dir_all(d.join(sub)).unwrap();
        }
        let seen = Arc::new(Mutex::new(Vec::new()));
        let mut registry = Registry::new();
        registry.register(Arc::new(Echo(seen.clone())));
        let t = Tasks::with_registry(Store::open(&d).unwrap(), EventLog::open(&d.join("events"), 1).unwrap(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)), registry);
        (t, seen, d)
    }

    /// Runs `prompt` in `cwd` and waits for its end.
    fn run(t: &Tasks, cwd: &std::path::Path, prompt: &str) -> Task {
        let task = t.create(&NewTask { title: "Work".into(), prompt: prompt.into(), cwd: cwd.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
        t.start(&ExecutionStart { task: task.id.clone(), runtime: Some("fake".into()), ..Default::default() }).unwrap();
        let end = Instant::now() + Duration::from_secs(60);
        while t.get(&task.id).unwrap().executions[0].observed != ExecutionObserved::Exited {
            assert!(Instant::now() < end, "the run did not end");
            std::thread::sleep(Duration::from_millis(10));
        }
        task
    }

    #[test]
    fn a_run_reads_the_notes_of_its_repo_only_and_a_note_waiting_for_approval_reaches_none() {
        let (t, seen, d) = rig("read");
        let app = d.join("app").to_string_lossy().into_owned();
        t.note_add(&NoteAdd { repo: app.clone(), text: "Use pnpm, not npm".into() }, CLIENT_DESKTOP).unwrap();
        assert_eq!(t.note_add(&NoteAdd { repo: app.clone(), text: "x".into() }, "phone").unwrap_err().code, ErrorCode::Forbidden);
        // an agent proposes one: it waits, and no run reads it before it is approved
        let proposing = run(&t, &d.join("app"), "ok\n```iketerm-notes\n[\"Tests need --workers=1\", \"Use pnpm, not npm\"]\n```");
        assert_eq!(t.get(&proposing.id).unwrap().executions[0].result.as_deref(), Some("ok"), "the block is not part of the answer kept");
        let waiting: Vec<ApiRequest> = t.store.api_requests(Some("pending")).unwrap();
        assert_eq!(waiting.len(), 1, "the note the repo has is not proposed again");
        assert_eq!((waiting[0].kind.as_str(), waiting[0].body["repo"].as_str()), ("note", Some(app.as_str())));
        run(&t, &d.join("app"), "again");
        run(&t, &d.join("application"), "next door");
        let sent = seen.lock().unwrap().clone();
        assert_eq!(sent[1].notes.as_deref(), Some("- Use pnpm, not npm"));
        assert_eq!(sent[2].notes, None, "a folder next to the repo is another repo");
        // the phone never decides it; the Desktop approves it, and the next run reads it
        assert!(t.phone_decide_request(&waiting[0], true, "phone-web:dev-1", None).is_err());
        let done = t.api_request_approve(&ApiRequestApprove { id: waiting[0].id.clone(), run: None }, CLIENT_DESKTOP).unwrap();
        let listed = t.note_list(&NoteList { repo: Some(app.clone()) }, CLIENT_DESKTOP).unwrap();
        assert_eq!(listed.repos, vec![app.clone()]);
        let kept = listed.notes;
        assert_eq!((kept[0].id.as_str(), kept[0].text.as_str()), (done.result.as_deref().unwrap(), "Tests need --workers=1"));
        assert!(kept[0].source.starts_with("agent:"));
        run(&t, &d.join("app"), "third");
        assert_eq!(seen.lock().unwrap()[3].notes.as_deref(), Some("- Tests need --workers=1\n- Use pnpm, not npm"));
        // edited and deleted from the Desktop
        t.note_update(&NoteUpdate { id: kept[1].id.clone(), text: "Use pnpm".into() }, CLIENT_DESKTOP).unwrap();
        t.note_delete(&kept[0].id, CLIENT_DESKTOP).unwrap();
        assert_eq!(t.notes_for(&app).as_deref(), Some("- Use pnpm"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_repo_keeps_fifty_notes_and_an_approval_past_them_waits_again() {
        let (t, _, d) = rig("full");
        let app = d.join("app").to_string_lossy().into_owned();
        for i in 0..crate::host::store::NOTES_MAX {
            t.note_add(&NoteAdd { repo: app.clone(), text: format!("note {i}") }, CLIENT_DESKTOP).unwrap();
        }
        assert_eq!(t.note_add(&NoteAdd { repo: app.clone(), text: "one more".into() }, CLIENT_DESKTOP).unwrap_err().code, ErrorCode::InvalidArgs);
        run(&t, &d.join("app"), "ok\n```iketerm-notes\n[\"from the agent\"]\n```");
        let r = t.store.api_requests(Some("pending")).unwrap().remove(0);
        assert_eq!(t.api_request_approve(&ApiRequestApprove { id: r.id.clone(), run: None }, CLIENT_DESKTOP).unwrap_err().code, ErrorCode::InvalidArgs);
        assert_eq!(t.store.api_request(&r.id).unwrap().unwrap().state, "pending");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_linked_worktree_and_a_folder_inside_read_the_notes_of_their_repo() {
        let d = std::env::temp_dir().join(format!("iketerm-notes-git-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let main = d.join("main");
        std::fs::create_dir_all(main.join("src")).unwrap();
        let git = |dir: &std::path::Path, args: &[&str]| {
            let out = std::process::Command::new("git").arg("-C").arg(dir).args(args).output().unwrap();
            assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        };
        git(&main, &["init", "-q"]);
        git(&main, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "one"]);
        git(&main, &["worktree", "add", "-q", &d.join("linked").to_string_lossy(), "-b", "side"]);
        let key = repo_of(&main.to_string_lossy());
        assert!(!key.starts_with(r"\\?\"), "the key is the folder as the user knows it: {key}");
        assert_eq!(key, std::fs::canonicalize(&main).unwrap().to_string_lossy().trim_start_matches(r"\\?\"));
        assert_eq!(repo_of(&d.join("linked").to_string_lossy()), key);
        assert_eq!(repo_of(&main.join("src").to_string_lossy()), key);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// IKE-374: a network path is refused by its text and nothing is looked at under it; a mapped drive is still a repo.
    #[test]
    fn a_network_path_is_no_repo_of_a_note_and_git_is_not_run_on_it() {
        let (t, _, d) = rig("net");
        for net in ["//srv/share/r", r"\\srv\share\r", r"\\?\UNC\srv\share\r"] {
            assert!(repo_key(net).is_err(), "{net}");
            assert_eq!(t.note_add(&NoteAdd { repo: net.into(), text: "x".into() }, CLIENT_DESKTOP).unwrap_err().code, ErrorCode::InvalidArgs, "{net}");
            assert_eq!(repo_of(net), net);
        }
        assert_eq!(repo_key(r"Z:\repo").is_ok(), cfg!(windows));
        // on Unix `//tmp/x` is a local folder, so a repo typed so shows whether git ran: with the guard the text stays as typed
        if cfg!(unix) {
            std::fs::create_dir_all(d.join("app/src")).unwrap();
            let out = std::process::Command::new("git").arg("-C").arg(d.join("app")).args(["init", "-q"]).output().unwrap();
            assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
            let typed = format!("/{}", d.join("app/src").display());
            assert_eq!((repo_of(&typed), repoid::dot_git_top(&typed)), (typed.clone(), None));
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    /// IKE-374: what a network folder has already stays in reach, and an agent's run there leaves no proposal that no approval could accept.
    #[test]
    fn a_note_of_a_network_folder_is_listed_edited_and_deleted_and_no_new_one_is_proposed() {
        let (t, _, d) = rig("net-kept");
        let net = "//srv/share/r";
        let kept = t.store.note_add(net, "from before", CLIENT_DESKTOP).unwrap();
        let listed = t.note_list(&NoteList { repo: Some(net.into()) }, CLIENT_DESKTOP).unwrap();
        assert_eq!((listed.notes[0].id.as_str(), listed.repos), (kept.id.as_str(), vec![net.to_string()]));
        assert_eq!(t.note_update(&NoteUpdate { id: kept.id.clone(), text: "edited".into() }, CLIENT_DESKTOP).unwrap().text, "edited");
        t.note_delete(&kept.id, CLIENT_DESKTOP).unwrap();
        let task = run(&t, &d.join("app"), "ok");
        let e = t.get(&task.id).unwrap().executions.remove(0);
        t.file_notes(&e, &task, net, &[json!("from a share")]);
        assert!(t.store.api_requests(Some("pending")).unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    /// IKE-374: the key comes from the `.git` entries alone. Behind a pointer that is not followed (another machine) the folder that holds it is
    /// the key, and a `--separate-git-dir` repo keeps the key it had, its top folder.
    #[test]
    fn a_pointer_that_is_not_followed_leaves_the_folder_that_holds_it_as_the_key() {
        let d = std::env::temp_dir().join(format!("iketerm-notes-ptr-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let main = d.join("main");
        for f in ["main", "net/sub", "sep/sub"] {
            std::fs::create_dir_all(d.join(f)).unwrap();
        }
        let git = |dir: &std::path::Path, args: &[&str]| {
            let out = std::process::Command::new("git").arg("-C").arg(dir).args(args).output().unwrap();
            assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        };
        let text = |p: &std::path::Path| p.to_string_lossy().into_owned();
        // a folder as the host stores it
        let key = |p: &std::path::Path| text(&std::fs::canonicalize(p).unwrap()).trim_start_matches(r"\\?\").to_string();
        git(&main, &["init", "-q"]);
        git(&main, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "one"]);
        git(&main, &["worktree", "add", "-q", &text(&d.join("linked")), "-b", "side"]);
        // a linked worktree whose pointer spells the real git folder as a network path: on Unix git opens it and would answer `main`
        // (removed first: Windows does not write over a hidden file)
        std::fs::remove_file(d.join("linked/.git")).unwrap();
        std::fs::write(d.join("linked/.git"), format!("gitdir: //{}\n", text(&main.join(".git/worktrees/linked")).trim_start_matches('/'))).unwrap();
        assert_eq!(repo_of(&text(&d.join("linked"))), key(&d.join("linked")));
        // a `.git` file that names another machine
        for named in ["//srv/share/x", r"\\srv\share\x"] {
            std::fs::write(d.join("net/.git"), format!("gitdir: {named}\n")).unwrap();
            assert_eq!(repo_of(&text(&d.join("net/sub"))), key(&d.join("net")), "{named}");
        }
        // git writes no back pointer for `--separate-git-dir`: the top folder, however a folder inside is spelled
        git(&d.join("sep"), &["init", "-q", "--separate-git-dir", &text(&d.join("sep-store.git"))]);
        assert_eq!(repo_of(&format!("{}/sub/../sub", text(&d.join("sep")))), key(&d.join("sep")));
        // a `.git` that is a link is found as an entry and not followed: this one leads nowhere, so a look through it would walk past
        #[cfg(unix)]
        {
            std::fs::create_dir_all(d.join("dangling/sub")).unwrap();
            std::os::unix::fs::symlink("/no/such/store", d.join("dangling/.git")).unwrap();
            assert_eq!(repo_of(&text(&d.join("dangling/sub"))), key(&d.join("dangling")));
        }
        // the verbatim spelling of a drive is the same folder, so the same key
        assert_eq!(repoid::strip_verbatim(r"\\?\C:\x"), r"C:\x");
        assert_eq!(repo_of(r"\\?\C:\no-such-folder"), if cfg!(windows) { r"C:\no-such-folder" } else { r"\\?\C:\no-such-folder" });
        let _ = std::fs::remove_dir_all(&d);
    }

    /// IKE-374: a key that keeps notes is listed by itself, also where a stray empty `.git` above it makes `repo_of` name the parent.
    #[test]
    fn a_key_that_keeps_notes_is_listed_as_it_is_and_any_other_folder_by_its_repo() {
        let (t, _, d) = rig("stray");
        std::fs::create_dir_all(d.join(".git")).unwrap();
        let app = d.join("app").to_string_lossy().into_owned();
        let parent = repo_of(&app);
        assert_ne!(parent, app);
        t.store.note_add(&app, "its own", CLIENT_DESKTOP).unwrap();
        t.store.note_add(&parent, "the parent's", CLIENT_DESKTOP).unwrap();
        let listed = |repo: String| t.note_list(&NoteList { repo: Some(repo) }, CLIENT_DESKTOP).unwrap().notes.into_iter().map(|n| n.text).collect::<Vec<_>>();
        assert_eq!(listed(app), ["its own"]);
        assert_eq!(listed(d.join("application").to_string_lossy().into_owned()), ["the parent's"]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_run_gets_whole_notes_newest_first_up_to_eight_kilobytes() {
        assert_eq!(joined(&[]), None);
        assert_eq!(joined(&[note("a"), note("b")]).as_deref(), Some("- a\n- b"));
        let big = "é".repeat(1000);
        let many: Vec<RepoNote> = (0..10).map(|_| note(&big)).collect();
        let got = joined(&many).unwrap();
        assert!(got.len() <= NOTES_BYTES && got.matches("- ").count() == 4, "{} bytes", got.len());
    }

    #[test]
    fn a_repo_is_an_absolute_folder_and_never_a_disks_root() {
        assert!(repo_key(&crate::host::grant::abs("/r/app")).is_ok());
        for bad in ["relative", "/r/../etc"] {
            assert!(repo_key(bad).is_err(), "{bad}");
        }
        assert!(repo_key(if cfg!(windows) { "C:\\" } else { "/" }).is_err());
        assert!(note_text("  ").is_err() && note_text(&"x".repeat(1001)).is_err());
        assert_eq!(note_text("use \u{202e}pnpm\n").unwrap(), "use pnpm");
    }
}

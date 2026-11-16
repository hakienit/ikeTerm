use std::collections::{BTreeMap, HashMap};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use crate::lang::tr;

/// Token counts only. No prompt or code text is ever read into these types or stored.
#[derive(Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Tokens {
    turns: u64,
    input: u64,
    output: u64,
    cache_create: u64,
    cache_read: u64,
}

impl Tokens {
    fn add(&mut self, other: &Tokens) {
        self.turns += other.turns;
        self.input += other.input;
        self.output += other.output;
        self.cache_create += other.cache_create;
        self.cache_read += other.cache_read;
    }
}

#[derive(Default, Serialize, Deserialize)]
struct Session {
    cwd: String,
    branch: Option<String>,
    /// First and last timestamp seen, ISO 8601 UTC.
    first: String,
    last: String,
    /// Tokens by `"<UTC hour>|<model>"`, hour as `2026-10-14T08`. Hours let the UI cut "today" at local midnight.
    // ponytail: whole-hour buckets are exact only for timezones on a whole-hour offset.
    buckets: BTreeMap<String, Tokens>,
}

/// How far a transcript has been read. `last_msg_id` drops the repeats described at `add_line`.
#[derive(Default, Serialize, Deserialize)]
struct Cursor {
    offset: u64,
    last_msg_id: Option<String>,
}

#[derive(Default, Serialize, Deserialize)]
struct Db {
    files: HashMap<String, Cursor>,
    sessions: HashMap<String, Session>,
}

/// In-memory copy of `~/.iketerm/usage.json`, loaded on first use.
#[derive(Default)]
pub struct UsageState(Mutex<Option<Db>>);

// Only the fields we need. Claude Code's transcript format is internal, so everything is optional.
#[derive(Deserialize)]
struct Line {
    #[serde(rename = "type")]
    kind: String,
    timestamp: Option<String>,
    cwd: Option<String>,
    #[serde(rename = "gitBranch")]
    git_branch: Option<String>,
    message: Option<Message>,
}

#[derive(Deserialize)]
struct Message {
    id: Option<String>,
    model: Option<String>,
    usage: Option<Usage>,
}

#[derive(Deserialize)]
struct Usage {
    input_tokens: Option<u64>,
    output_tokens: Option<u64>,
    cache_creation_input_tokens: Option<u64>,
    cache_read_input_tokens: Option<u64>,
}

/// Adds one transcript line. Only `assistant` lines with usage count.
/// Claude Code writes one line per content block of a reply, each repeating the same
/// `message.id` and usage, so a line whose id equals the previous counted id is skipped.
fn add_line(sessions: &mut HashMap<String, Session>, sid: &str, last_id: &mut Option<String>, line: &[u8]) {
    let Ok(text) = std::str::from_utf8(line) else { return };
    if !text.contains("\"type\":\"assistant\"") {
        return;
    }
    let Ok(l) = serde_json::from_str::<Line>(text) else { return };
    let (Some(msg), Some(ts)) = (l.message, l.timestamp) else { return };
    let (Some(usage), Some(model)) = (msg.usage, msg.model) else { return };
    if l.kind != "assistant" || model == "<synthetic>" || !ts.is_char_boundary(13) || ts.len() < 13 {
        return;
    }
    if msg.id.is_some() && msg.id == *last_id {
        return;
    }
    *last_id = msg.id;

    let s = sessions.entry(sid.to_owned()).or_default();
    if let Some(cwd) = l.cwd {
        s.cwd = cwd;
    }
    if let Some(branch) = l.git_branch.filter(|b| !b.is_empty()) {
        s.branch = Some(branch);
    }
    if s.first.is_empty() || ts < s.first {
        s.first = ts.clone();
    }
    if ts > s.last {
        s.last = ts.clone();
    }
    s.buckets.entry(format!("{}|{model}", &ts[..13])).or_default().add(&Tokens {
        turns: 1,
        input: usage.input_tokens.unwrap_or(0),
        output: usage.output_tokens.unwrap_or(0),
        cache_create: usage.cache_creation_input_tokens.unwrap_or(0),
        cache_read: usage.cache_read_input_tokens.unwrap_or(0),
    });
}

/// Reads the bytes of one transcript past its saved offset. Returns whether anything was consumed.
/// A last line without a newline is still being written, so it waits for the next call.
fn ingest(db: &mut Db, path: &Path) -> Result<bool, String> {
    let sid = path.file_stem().and_then(|s| s.to_str()).ok_or_else(|| tr("tên file lạ", "unexpected file name"))?;
    let len = fs::metadata(path).map_err(|e| e.to_string())?.len();
    let cursor = db.files.entry(path.to_string_lossy().into_owned()).or_default();
    if len < cursor.offset {
        // The file was replaced. Its old numbers cannot be trusted, so count it again from the start.
        *cursor = Cursor::default();
        db.sessions.remove(sid);
    }
    if len == cursor.offset {
        return Ok(false);
    }
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    file.seek(SeekFrom::Start(cursor.offset)).map_err(|e| e.to_string())?;
    let mut buf = Vec::new();
    file.read_to_end(&mut buf).map_err(|e| e.to_string())?;
    let Some(end) = buf.iter().rposition(|&b| b == b'\n') else { return Ok(false) };
    for line in buf[..end].split(|&b| b == b'\n') {
        add_line(&mut db.sessions, sid, &mut cursor.last_msg_id, line);
    }
    cursor.offset += end as u64 + 1;
    Ok(true)
}

/// Ingests every `<projects>/<project>/<session>.jsonl`. Sub-agent transcripts sit in deeper
/// folders and are not read. Returns whether anything changed.
// ponytail: sub-agent usage is not counted. Walk `<session>/subagents/` if it matters.
fn scan(db: &mut Db, projects: &Path) -> bool {
    let Ok(dirs) = fs::read_dir(projects) else { return false };
    let mut changed = false;
    for dir in dirs.flatten().filter(|d| d.path().is_dir()) {
        let Ok(files) = fs::read_dir(dir.path()) else { continue };
        for file in files.flatten() {
            let path = file.path();
            if path.extension().is_some_and(|e| e == "jsonl") {
                match ingest(db, &path) {
                    Ok(c) => changed |= c,
                    Err(e) => eprintln!("usage: {}: {e}", path.display()),
                }
            }
        }
    }
    changed
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageRow {
    session_id: String,
    cwd: String,
    branch: Option<String>,
    model: String,
    started: String,
    last: String,
    #[serde(flatten)]
    tokens: Tokens,
}

/// One row per session and model, counting only buckets from hour `since` (`2026-10-14T08`) on.
fn rows(db: &Db, since: &str) -> Vec<UsageRow> {
    let mut out = Vec::new();
    for (sid, s) in &db.sessions {
        let mut by_model: BTreeMap<&str, Tokens> = BTreeMap::new();
        for (key, tokens) in &s.buckets {
            if let Some((_, model)) = key.split_once('|').filter(|(hour, _)| *hour >= since) {
                by_model.entry(model).or_default().add(tokens);
            }
        }
        out.extend(by_model.into_iter().map(|(model, tokens)| UsageRow {
            session_id: sid.clone(),
            cwd: s.cwd.clone(),
            branch: s.branch.clone(),
            model: model.to_owned(),
            started: s.first.clone(),
            last: s.last.clone(),
            tokens,
        }));
    }
    out
}

fn load(path: &Path) -> Db {
    // A missing or corrupt file only means the transcripts are read again from the start.
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

/// Writes through a temp file, so a crash never leaves half a file. The file is `600`.
fn save(path: &Path, db: &Db) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let text = serde_json::to_string(db).map_err(|e| e.to_string())?;
    options
        .open(&tmp)
        .and_then(|mut f| f.write_all(text.as_bytes()))
        .map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// Reads new transcript lines, then returns token totals from hour `since` on.
#[tauri::command(async)]
pub fn usage_query(app: AppHandle, state: State<UsageState>, since: String) -> Result<Vec<UsageRow>, String> {
    let file = crate::state::data_dir(&app)?.join("usage.json");
    let all = crate::accounts::projects_dirs(&app)?;
    let mut guard = state.0.lock().unwrap();
    let db = guard.get_or_insert_with(|| load(&file));
    // Every account, then one save: `|` so each folder is scanned even after an earlier one changed.
    if all.iter().fold(false, |changed, projects| scan(db, projects) | changed) {
        if let Some(dir) = file.parent() {
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        save(&file, db)?;
    }
    Ok(rows(db, &since))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Times the first and the next scan of the real `~/.claude/projects`. Run: `cargo test real_projects_scan -- --ignored --nocapture`
    #[test]
    #[ignore = "reads the real ~/.claude/projects"]
    fn real_projects_scan_time() {
        let home = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")).unwrap();
        let projects = Path::new(&home).join(".claude/projects");
        let mut db = Db::default();
        let t = std::time::Instant::now();
        scan(&mut db, &projects);
        let first = t.elapsed();
        let t = std::time::Instant::now();
        scan(&mut db, &projects);
        println!("first scan {first:?}, next scan {:?}", t.elapsed());
    }

    fn line(id: &str, ts: &str, model: &str, i: u64, o: u64, cc: u64, cr: u64) -> String {
        format!(
            r#"{{"type":"assistant","timestamp":"{ts}","cwd":"/w/a","gitBranch":"feat","message":{{"id":"{id}","model":"{model}","usage":{{"input_tokens":{i},"output_tokens":{o},"cache_creation_input_tokens":{cc},"cache_read_input_tokens":{cr}}}}}}}"#
        )
    }

    fn total(db: &Db, since: &str) -> (u64, u64, u64, u64, u64) {
        rows(db, since).iter().fold((0, 0, 0, 0, 0), |a, r| {
            let t = &r.tokens;
            (a.0 + t.turns, a.1 + t.input, a.2 + t.output, a.3 + t.cache_create, a.4 + t.cache_read)
        })
    }

    #[test]
    fn counts_each_reply_once_and_skips_noise() {
        let dir = std::env::temp_dir().join(format!("iketerm-usage-{}", std::process::id()));
        let project = dir.join("proj");
        fs::create_dir_all(&project).unwrap();
        let path = project.join("sess-1.jsonl");
        let a = line("m1", "2026-10-14T08:01:00.000Z", "claude-haiku-5-5", 4, 100, 10, 20);
        let b = line("m2", "2026-10-14T09:30:00.000Z", "claude-haiku-5-5", 1, 50, 0, 30);
        let text = format!(
            "{a}\n{a}\n{a}\n{{broken json\n{{\"type\":\"user\",\"message\":\"\\\"type\\\":\\\"assistant\\\"\"}}\n{}\n{b}\n",
            line("m0", "2026-10-14T08:02:00.000Z", "<synthetic>", 9, 9, 9, 9)
        );
        fs::write(&path, &text).unwrap();

        let mut db = Db::default();
        assert!(scan(&mut db, &dir));
        assert_eq!(total(&db, ""), (2, 5, 150, 10, 50), "m1 once, m2 once, synthetic and noise skipped");
        assert_eq!(total(&db, "2026-10-14T09"), (1, 1, 50, 0, 30), "window cuts by hour");
        let r = &rows(&db, "")[0];
        assert_eq!((r.cwd.as_str(), r.branch.as_deref(), r.model.as_str()), ("/w/a", Some("feat"), "claude-haiku-5-5"));

        assert!(!scan(&mut db, &dir), "second scan reads nothing");
        assert_eq!(total(&db, ""), (2, 5, 150, 10, 50), "no double count");

        // The same reply continues past the earlier read, and a new reply follows, with a half-written last line.
        let c = line("m3", "2026-10-15T01:00:00.000Z", "claude-opus-5-5", 2, 7, 0, 0);
        let mut f = fs::OpenOptions::new().append(true).open(&path).unwrap();
        write!(f, "{b}\n{c}\n{}", &c[..20]).unwrap();
        assert!(scan(&mut db, &dir));
        assert_eq!(total(&db, ""), (3, 7, 157, 10, 50), "repeat of m2 skipped, m3 added, partial line waits");
        writeln!(f, "{}", &c[20..]).unwrap();
        assert!(scan(&mut db, &dir));
        assert_eq!(total(&db, "").0, 3, "completed line repeats m3, so it is not counted twice");

        // Persisted state survives a reload and still does not double count.
        let saved = dir.join("usage.json");
        save(&saved, &db).unwrap();
        let mut db = load(&saved);
        assert!(!scan(&mut db, &dir));
        assert_eq!(total(&db, ""), (3, 7, 157, 10, 50));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&saved).unwrap().permissions().mode() & 0o777, 0o600);
        }

        // A shorter file is a different file: count it from the start.
        fs::write(&path, format!("{a}\n")).unwrap();
        assert!(scan(&mut db, &dir));
        assert_eq!(total(&db, ""), (1, 4, 100, 10, 20));
        fs::remove_dir_all(&dir).unwrap();
    }

    /// Prints totals per model for one real transcript, to compare with a hand count.
    /// `IKETERM_TRANSCRIPT=<file> cargo test real_transcript_totals -- --ignored --nocapture`
    #[test]
    #[ignore = "needs IKETERM_TRANSCRIPT"]
    fn real_transcript_totals() {
        let path = std::path::PathBuf::from(std::env::var("IKETERM_TRANSCRIPT").unwrap());
        let mut db = Db::default();
        ingest(&mut db, &path).unwrap();
        for r in rows(&db, "") {
            let t = r.tokens;
            println!("{} turns={} in={} out={} cc={} cr={}", r.model, t.turns, t.input, t.output, t.cache_create, t.cache_read);
        }
    }
}

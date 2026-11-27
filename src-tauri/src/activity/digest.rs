//! A session's digest for the session cards: model, context used, and the last turns, read from the end of its
//! transcript and kept while the file is unchanged.

use std::collections::HashMap;
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::AppHandle;

use crate::agents::find_transcript;

/// What a session card shows about a session: model, context used, and the last turns of the conversation.
#[derive(Serialize, Debug, PartialEq, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SessionDigest {
    pub model: Option<String>,
    /// `effortLevel` from ~/.claude/settings.json. ponytail: global, so a session that changed its effort shows the default.
    pub effort: Option<String>,
    /// Input plus cache tokens of the last reply: what the model saw, so how full the context is.
    pub context_used: Option<u64>,
    pub started: Option<u64>,
    pub last_activity: Option<u64>,
    pub messages: Vec<DigestMessage>,
    /// The executions (GDD v0.3 §5.1): one per prompt the user sent, newest last, from the transcript's tail.
    pub runs: Vec<Run>,
}

/// One execution: a prompt and the agent's work until the next prompt. Read from the transcript, never stored, so
/// it always agrees with the runtime (GDD v0.3 §17.2). `id` is the prompt line's uuid; a resend is a new run.
#[derive(Serialize, Debug, PartialEq, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub id: String,
    pub prompt: String,
    /// ISO 8601 times of the prompt and of the last reply in the run.
    pub started: String,
    pub last: String,
    pub output_tokens: u64,
    /// Input tokens including cache reads and writes: what the model read over the run.
    pub input_tokens: u64,
    pub tools: u64,
    /// Ids of the Agent tool calls in the run: a subagent's `toolUseId` names the run that started it.
    pub agent_calls: Vec<String>,
    /// The prompt carries a `<monitor-event>` block: an ikeTerm monitor sent it, not the user.
    pub monitor: bool,
    /// SendMessage calls the agent made in the run: to whom, and the start of what it said.
    pub sent: Vec<SentMessage>,
    /// The last reply counted, so a reply split over several lines counts once.
    #[serde(skip)]
    last_reply: Option<String>,
}

#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct SentMessage {
    pub to: String,
    pub text: String,
}

#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct DigestMessage {
    /// "user", "agent" or "tool".
    pub role: &'static str,
    pub text: String,
    /// Pictures the user attached, as `data:` URLs. Only small ones are kept, a few per message.
    pub images: Vec<String>,
    /// When the line was written (the transcript's ISO time), when it says.
    pub at: Option<String>,
}

/// Biggest picture kept (base64 length) and most pictures kept per message: a digest is polled, so it stays small.
const MAX_IMAGE_B64: usize = 200_000;
const MAX_IMAGES: usize = 3;

/// A picture block (`{"type":"image","source":{"type":"base64",...}}`) as a data URL, when it is small and a known type.
fn image_url(block: &serde_json::Value) -> Option<String> {
    let src = &block["source"];
    let (media, data) = (src["media_type"].as_str()?, src["data"].as_str()?);
    (src["type"] == "base64" && data.len() <= MAX_IMAGE_B64 && matches!(media, "image/png" | "image/jpeg" | "image/gif" | "image/webp")).then(|| format!("data:{media};base64,{data}"))
}

/// Turns kept per digest, and bytes read from the end of the transcript to find them.
pub(super) const DIGEST_TURNS: usize = 40;
/// Executions kept per digest: the card lists the latest.
pub(super) const DIGEST_RUNS: usize = 12;
pub(super) const DIGEST_BYTES: u64 = 512 << 10;

/// A tool call as one short line, like the terminal shows it: `Bash(npm test)`.
pub(super) fn tool_line(block: &serde_json::Value) -> String {
    let name = block["name"].as_str().unwrap_or("tool");
    let input = &block["input"];
    let arg = ["description", "command", "file_path", "pattern", "url", "prompt"].iter().find_map(|k| input[k].as_str()).unwrap_or("");
    let arg: String = arg.lines().next().unwrap_or("").chars().take(80).collect();
    if arg.is_empty() { name.to_string() } else { format!("{name}({arg})") }
}

/// Parses transcript lines into a digest. Lines that do not parse are skipped.
pub(super) fn digest(lines: &str) -> SessionDigest {
    let mut d = SessionDigest::default();
    for line in lines.lines() {
        let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else { continue };
        let kind = v["type"].as_str().unwrap_or("");
        if kind != "user" && kind != "assistant" {
            continue;
        }
        let msg = &v["message"];
        // Claude Code writes the effort of each turn on its lines (`perTurnEffort`, older builds `effort`).
        if let Some(e) = v["perTurnEffort"].as_str().or_else(|| v["effort"].as_str()) {
            d.effort = Some(e.to_string());
        }
        // Claude Code's own notes (a pasted picture's source path, a command's caveat) are marked isMeta: the user did
        // not type them, so they are neither a message nor a new prompt.
        if v["isMeta"] == true {
            continue;
        }
        if kind == "assistant" {
            if let Some(m) = msg["model"].as_str() {
                d.model = Some(m.to_string());
            }
            let u = &msg["usage"];
            if u.is_object() {
                let n = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"].iter().filter_map(|k| u[k].as_u64()).sum::<u64>();
                d.context_used = Some(n);
            }
        }
        // a run starts at a prompt (text the user typed, not a tool result) and gathers the replies after it
        let prompt = match &msg["content"] {
            serde_json::Value::String(t) if kind == "user" => Some(t.clone()),
            serde_json::Value::Array(b) if kind == "user" && !b.iter().any(|x| x["type"] == "tool_result") => {
                Some(b.iter().filter_map(|x| x["text"].as_str()).collect::<Vec<_>>().join(" "))
            }
            _ => None,
        };
        let at = v["timestamp"].as_str().unwrap_or("").to_string();
        if let Some(p) = prompt.filter(|p| !p.trim().is_empty() && !p.starts_with('<')) {
            d.runs.push(Run {
                id: v["uuid"].as_str().unwrap_or("").to_string(),
                monitor: p.contains("<monitor-event>"),
                prompt: p.chars().take(160).collect(),
                started: at.clone(),
                last: at.clone(),
                ..Run::default()
            });
        } else if kind == "assistant" {
            if let Some(r) = d.runs.last_mut() {
                let u = &msg["usage"];
                // Claude Code writes one line per content block of a reply, each with the reply's usage: count a reply once
                let mid = msg["id"].as_str().unwrap_or("");
                if r.last_reply.as_deref() != Some(mid) {
                    r.last_reply = Some(mid.to_string());
                    r.output_tokens += u["output_tokens"].as_u64().unwrap_or(0);
                    r.input_tokens += ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"].iter().filter_map(|k| u[k].as_u64()).sum::<u64>();
                }
                for b in msg["content"].as_array().into_iter().flatten().filter(|x| x["type"] == "tool_use") {
                    r.tools += 1;
                    match b["name"].as_str() {
                        Some("Agent" | "Task") => r.agent_calls.extend(b["id"].as_str().map(String::from)),
                        Some("SendMessage") => r.sent.push(SentMessage {
                            to: b["input"]["to"].as_str().unwrap_or("").to_string(),
                            text: ["message", "summary"].iter().find_map(|k| b["input"][k].as_str()).unwrap_or("").chars().take(200).collect(),
                        }),
                        _ => {}
                    }
                }
                if !at.is_empty() {
                    r.last = at;
                }
            }
        }
        push_messages(&mut d.messages, &v);
    }
    d.messages.retain(|m| (!m.text.trim().is_empty() || !m.images.is_empty()) && !m.text.starts_with('<'));
    let skip = d.messages.len().saturating_sub(DIGEST_TURNS);
    d.messages.drain(..skip);
    // replies before the first prompt read belong to a run whose prompt fell before the tail: they are left out
    let skip = d.runs.len().saturating_sub(DIGEST_RUNS);
    d.runs.drain(..skip);
    d
}

/// The chat messages of one transcript line: the user's text with its pictures, the agent's text, each tool call.
fn push_messages(out: &mut Vec<DigestMessage>, v: &serde_json::Value) {
    let kind = v["type"].as_str().unwrap_or("");
    if (kind != "user" && kind != "assistant") || v["isMeta"] == true {
        return;
    }
    let stamp = v["timestamp"].as_str().map(String::from);
    match &v["message"]["content"] {
        serde_json::Value::String(t) if kind == "user" => out.push(DigestMessage { role: "user", text: t.clone(), images: vec![], at: stamp.clone() }),
        serde_json::Value::Array(blocks) => {
            // the pictures of a user line ride with its text, as one message
            let images: Vec<String> = if kind == "user" { blocks.iter().filter(|b| b["type"] == "image").filter_map(image_url).take(MAX_IMAGES).collect() } else { vec![] };
            let mut images = Some(images);
            for b in blocks {
                match b["type"].as_str() {
                    Some("text") => out.push(DigestMessage { role: if kind == "user" { "user" } else { "agent" }, text: b["text"].as_str().unwrap_or("").to_string(), images: images.take().unwrap_or_default(), at: stamp.clone() }),
                    Some("tool_use") => out.push(DigestMessage { role: "tool", text: tool_line(b), images: vec![], at: stamp.clone() }),
                    _ => {}
                }
            }
            // pictures with no text next to them still show
            if let Some(images) = images.filter(|i| !i.is_empty()) {
                out.push(DigestMessage { role: "user", text: String::new(), images, at: stamp });
            }
        }
        _ => {}
    }
}

/// Every chat message of a transcript, oldest first, the way the digest keeps them.
pub(super) fn messages_of(lines: &str) -> Vec<DigestMessage> {
    let mut out = Vec::new();
    for line in lines.lines() {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(line) {
            push_messages(&mut out, &v);
        }
    }
    out.retain(|m| (!m.text.trim().is_empty() || !m.images.is_empty()) && !m.text.starts_with('<'));
    out
}

/// Up to `limit` messages just before the last `skip`, and whether older ones are left.
pub(super) fn page_before(all: Vec<DigestMessage>, skip: usize, limit: usize) -> (Vec<DigestMessage>, bool) {
    let end = all.len().saturating_sub(skip);
    let start = end.saturating_sub(limit);
    (all.into_iter().skip(start).take(end - start).collect(), start > 0)
}

/// Largest transcript read whole for its older messages.
const MAX_FULL_TRANSCRIPT: u64 = 64 << 20;

#[derive(serde::Serialize)]
pub struct OlderMessages {
    pub messages: Vec<DigestMessage>,
    pub more: bool,
}

/// Messages older than the last `skip` of a session, `limit` at most: the chat loads them as the user scrolls back.
/// The whole transcript is read, so this runs only on request, not on the 10 s poll.
#[tauri::command(async)]
pub fn session_messages(app: AppHandle, session_id: String, skip: usize, limit: usize) -> Result<OlderMessages, String> {
    let Some(path) = find_transcript(&crate::accounts::all_project_dirs(&app)?, &session_id) else { return Ok(OlderMessages { messages: vec![], more: false }) };
    if fs::metadata(&path).map_err(|e| e.to_string())?.len() > MAX_FULL_TRANSCRIPT {
        return Err(crate::lang::tr("Phiên quá dài để đọc hết.", "The session is too long to read whole."));
    }
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    let (messages, more) = page_before(messages_of(&String::from_utf8_lossy(&bytes)), skip, limit.min(20_000));
    Ok(OlderMessages { messages, more })
}

/// Digest of a session's transcript, read from its last 512 KB. None when the transcript is missing.
/// The effort in a settings.json: the model's own entry first, then the top-level `effortLevel`.
pub(super) fn setting_effort(settings: &serde_json::Value, model: Option<&str>) -> Option<String> {
    let per_model = model.and_then(|m| settings["modelSettings"][m.trim_end_matches("[1m]")]["effortLevel"].as_str());
    per_model.or_else(|| settings["effortLevel"].as_str()).map(String::from)
}

/// The last digest of each transcript, with the size and modified time it was read at. The app asks every 10 s for each
/// session on screen; an unchanged transcript is not read again.
pub(super) type Digests = HashMap<PathBuf, (u64, Option<u128>, SessionDigest)>;
pub(super) static DIGESTS: std::sync::Mutex<Option<Digests>> = std::sync::Mutex::new(None);

/// The digest of the transcript at `path`, read again only when its size or modified time changed.
pub(super) fn transcript_digest(path: &Path) -> Result<(SessionDigest, fs::Metadata), String> {
    let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    let stamp = (meta.len(), meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_nanos()));
    if let Some((_, _, d)) = DIGESTS.lock().unwrap().get_or_insert_with(HashMap::new).get(path).filter(|(len, at, _)| (*len, *at) == stamp) {
        return Ok((d.clone(), meta));
    }
    file.seek(SeekFrom::Start(meta.len().saturating_sub(DIGEST_BYTES))).map_err(|e| e.to_string())?;
    let mut buf = vec![];
    file.read_to_end(&mut buf).map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&buf);
    // The read may start mid-line; the first line is then cut, so it is dropped.
    let text = if meta.len() > DIGEST_BYTES { text.split_once('\n').map_or("", |x| x.1) } else { &text };
    let d = digest(text);
    DIGESTS.lock().unwrap().get_or_insert_with(HashMap::new).insert(path.to_path_buf(), (stamp.0, stamp.1, d.clone()));
    Ok((d, meta))
}

#[tauri::command(async)]
pub fn session_digest(app: AppHandle, session_id: String) -> Result<Option<SessionDigest>, String> {
    let Some(path) = find_transcript(&crate::accounts::all_project_dirs(&app)?, &session_id) else { return Ok(None) };
    let (mut d, meta) = transcript_digest(&path)?;
    // `<config dir>/projects/<project>/<id>.jsonl`: the effort setting is in that account's settings.json.
    let claude = path.ancestors().nth(3).unwrap_or(Path::new(""));
    // Without a per-turn value, the account's setting: per model (`modelSettings.<model>.effortLevel`), then the global one.
    if d.effort.is_none() {
        d.effort = fs::read_to_string(claude.join("settings.json")).ok().and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok()).and_then(|v| setting_effort(&v, d.model.as_deref()));
    }
    let ms = |t: std::io::Result<std::time::SystemTime>| t.ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64);
    d.started = ms(meta.created());
    d.last_activity = ms(meta.modified());
    Ok(Some(d))
}

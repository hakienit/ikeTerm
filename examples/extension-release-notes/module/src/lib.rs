//! The module of the sample extension (docs/p6-extensions-spec.md sections 8 and 9). Build it with:
//!
//! ```sh
//! cargo build --release --target wasm32-unknown-unknown --manifest-path examples/extension-release-notes/module/Cargo.toml
//! cp examples/extension-release-notes/module/target/wasm32-unknown-unknown/release/release_notes.wasm examples/extension-release-notes/
//! ```
//!
//! No dependencies: the host speaks JSON, and the few fields read here are found by name.

#[link(wasm_import_module = "iketerm")]
unsafe extern "C" {
    fn call(ptr: *const u8, len: usize) -> i64;
}

/// Memory the host writes into: an event, or the answer to a call. Never freed; an instance lives for one event.
#[unsafe(no_mangle)]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len);
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

fn text_at(ptr: *const u8, len: usize) -> String {
    // SAFETY: the host gave this memory, of this length, from `alloc`
    String::from_utf8_lossy(unsafe { std::slice::from_raw_parts(ptr, len) }).into_owned()
}

fn host(request: &str) -> String {
    // SAFETY: `call` reads `request` and answers in memory it took from `alloc`
    let r = unsafe { call(request.as_ptr(), request.len()) };
    text_at((r >> 32) as usize as *const u8, (r & 0xffff_ffff) as usize)
}

/// The text of `"name":"…"` in `json`, or "".
fn field<'a>(json: &'a str, name: &str) -> &'a str {
    let key = format!("\"{name}\":\"");
    json.find(&key).map(|i| &json[i + key.len()..]).and_then(|rest| rest.find('"').map(|j| &rest[..j])).unwrap_or("")
}

/// Each run's start and end are logged.
#[unsafe(no_mangle)]
pub extern "C" fn react(ptr: *const u8, len: usize) {
    let event = text_at(ptr, len);
    host(&format!(r#"{{"op":"log","text":"release notes saw {} of {}"}}"#, field(&event, "kind"), field(&event, "run")));
}

/// The panel: in a run of its own workflow, a button writes RELEASE-NOTES.md in the run's folder.
#[unsafe(no_mangle)]
pub extern "C" fn render(ptr: *const u8, len: usize) -> i64 {
    let ask = text_at(ptr, len);
    let in_run = !field(&ask, "run").is_empty();
    let content = if field(&ask, "action") == "write" {
        let answer = host(r##"{"op":"write","path":"RELEASE-NOTES.md","text":"# Release notes\n\nDrafted by the sample extension.\n"}"##);
        if answer.contains("\"ok\"") {
            r#"{"type":"text","text":"RELEASE-NOTES.md is written."}"#.to_string()
        } else {
            format!(r#"{{"type":"text","tone":"warning","text":"Not written: {}"}}"#, field(&answer, "error"))
        }
    } else if in_run {
        r#"[{"type":"text","text":"Write the notes file in this run's folder."},{"type":"button","label":"Write RELEASE-NOTES.md","action":"write"}]"#.to_string()
    } else {
        r#"{"type":"text","tone":"muted","text":"Open a run of Release notes to write its notes file."}"#.to_string()
    };
    let out = content.into_bytes().leak();
    ((out.as_ptr() as i64) << 32) | out.len() as i64
}

//! A control port for "ikeTerm Dev" only, so a test driver can read and click the app without the user's mouse, keyboard or screen.
//! It starts only in a debug build whose identifier ends in `.dev`; the release app never opens it. It listens on 127.0.0.1, and a request
//! needs the random token in `<data dir>/bridge.json` (mode 0600). One request per line: `{"token":…,"js":…}`. The script runs inside the
//! main webview as the body of an async function (`return` its answer); the reply is one line: `{"ok":bool,"value":string}`.
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, mpsc};
use std::time::Duration;
use tauri::{AppHandle, Manager, State};

#[derive(Default)]
pub struct BridgeState {
    pending: Mutex<HashMap<u64, mpsc::Sender<Value>>>,
}

static NEXT: AtomicU64 = AtomicU64::new(1);

/// The page calls this with the answer of a script the port sent it.
#[tauri::command]
pub fn bridge_result(state: State<BridgeState>, id: u64, ok: bool, value: String) {
    if let Some(tx) = state.pending.lock().unwrap().remove(&id) {
        let _ = tx.send(json!({ "ok": ok, "value": value }));
    }
}

fn wrap(id: u64, js: &str) -> String {
    format!(
        r#"(async () => {{
  let ok = true, v;
  try {{ v = await (async () => {{ {js}
  }})(); }} catch (e) {{ ok = false; v = String((e && e.stack) || e); }}
  let s; try {{ s = typeof v === "string" ? v : JSON.stringify(v === undefined ? null : v); }} catch (e) {{ s = String(v); }}
  window.__TAURI_INTERNALS__.invoke("bridge_result", {{ id: {id}, ok, value: s }});
}})();"#
    )
}

fn token() -> Option<String> {
    use std::io::Read;
    let mut b = [0u8; 16];
    std::fs::File::open("/dev/urandom").ok()?.read_exact(&mut b).ok()?;
    Some(b.iter().map(|x| format!("{x:02x}")).collect())
}

fn serve(app: &AppHandle, token: &str, stream: TcpStream) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut line = String::new();
    if BufReader::new(&stream).read_line(&mut line).is_err() {
        return;
    }
    let req: Value = serde_json::from_str(&line).unwrap_or(Value::Null);
    let reply = if req["token"].as_str() != Some(token) {
        json!({ "ok": false, "value": "bad token" })
    } else {
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        app.state::<BridgeState>().pending.lock().unwrap().insert(id, tx);
        let sent = app.get_webview_window("main").map(|w| w.eval(wrap(id, req["js"].as_str().unwrap_or("")))).is_some_and(|r| r.is_ok());
        if !sent {
            app.state::<BridgeState>().pending.lock().unwrap().remove(&id);
            json!({ "ok": false, "value": "no main webview" })
        } else {
            rx.recv_timeout(Duration::from_secs(20)).unwrap_or_else(|_| {
                app.state::<BridgeState>().pending.lock().unwrap().remove(&id);
                json!({ "ok": false, "value": "timeout: the page gave no answer in 20 s" })
            })
        }
    };
    let _ = (&stream).write_all(format!("{reply}\n").as_bytes());
}

/// Opens the port and writes where it is. Does nothing outside the Dev build.
pub fn start(app: &AppHandle) {
    if !(cfg!(debug_assertions) && crate::accounts::is_dev_app(app)) {
        return;
    }
    let (Some(token), Ok(dir)) = (token(), crate::state::data_dir(app)) else { return };
    let Ok(listener) = TcpListener::bind("127.0.0.1:0") else { return };
    let Ok(addr) = listener.local_addr() else { return };
    let info = json!({ "port": addr.port(), "token": token }).to_string();
    let path = dir.join("bridge.json");
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        let _ = std::fs::remove_file(&path);
        let Ok(mut f) = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&path) else { return };
        if f.write_all(info.as_bytes()).is_err() {
            return;
        }
    }
    #[cfg(not(unix))]
    {
        let _ = std::fs::write(&path, info);
    }
    let app = app.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let (app, token) = (app.clone(), token.clone());
            std::thread::spawn(move || serve(&app, &token, stream));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_script_runs_as_a_function_body_and_answers_through_the_command() {
        let s = wrap(7, "return 1 + 1;");
        assert!(s.contains("return 1 + 1;") && s.contains("id: 7") && s.contains("bridge_result"));
    }
}

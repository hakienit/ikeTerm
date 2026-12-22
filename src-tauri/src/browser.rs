//! The Browser panel: one native child webview per browser tab, laid over a box the React panel
//! reserves; only the active tab shows. It loads any http(s) or file page, including ones that refuse
//! to sit in an iframe. Pages in it get no plugin command: the capability names only the `main` webview. The app's own commands have no
//! such list, Tauri allows them to any webview on the app's own URL, so a tab never goes there (`own_url.rs`).

use crate::lang::tr;
use crate::own_url::{app_url, may_go};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, WebviewBuilder, WebviewUrl};

const PREFIX: &str = "browser-";

/// What the user typed, as a URL the panel may load. A bare host gets `http://` when it is local and
/// `https://` otherwise; an absolute path (or `~/…`) becomes a `file:` URL. Only http, https and file
/// pass: no `javascript:`, `data:` or app URLs. `app_url` is `own_url::app_url`.
pub fn normalize(input: &str, app_url: Option<&Url>) -> Result<Url, String> {
    let s = input.trim();
    if s.is_empty() {
        return Err("empty URL".into());
    }
    if let Some(rest) = s.strip_prefix("~/") {
        // Windows has USERPROFILE, not always HOME.
        let home = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")).map_err(|_| "no home folder".to_string())?;
        return Url::from_file_path(std::path::Path::new(&home).join(rest)).map_err(|_| format!("{s}: not a file path"));
    }
    // A Windows path, C:\dir\file or C:/dir/file: without this it would read as the host "c" of an https address.
    let b = s.as_bytes();
    if b.len() > 2 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/') {
        return Url::from_file_path(s).map_err(|_| format!("{s}: not a file path"));
    }
    if s.starts_with('/') {
        return Url::from_file_path(s).map_err(|_| format!("{s}: not a file path"));
    }
    let with_scheme = if s.contains("://") {
        s.to_string()
    } else {
        let host = s.split(['/', ':']).next().unwrap_or("");
        let local = host == "localhost" || host == "127.0.0.1" || host == "0.0.0.0" || host.ends_with(".localhost") || host.ends_with(".local");
        format!("{}://{s}", if local { "http" } else { "https" })
    };
    let url = Url::parse(&with_scheme).map_err(|e| format!("{s}: {e}"))?;
    match url.scheme() {
        "http" | "https" if !may_go(PREFIX, &url, cfg!(windows), app_url) => {
            Err(tr(format!("{s}: đây là địa chỉ của chính ikeTerm, tab trình duyệt không mở được"), format!("{s}: this is ikeTerm's own address, a browser tab cannot open it")))
        }
        "http" | "https" | "file" => Ok(url),
        other => Err(format!("{other}: only http, https and file open in the browser panel")),
    }
}

/// Written while a browser page exists, removed when the last one closes or the app exits cleanly. One left behind at
/// launch means the app died with a page open: the page that was created last is the suspect.
const MARKER: &str = "browser-live.json";

fn write_marker(dir: &std::path::Path, id: &str, url: &str) {
    let _ = std::fs::create_dir_all(dir);
    let _ = std::fs::write(dir.join(MARKER), serde_json::json!({ "id": id, "url": url }).to_string());
}

pub fn clear_marker(dir: &std::path::Path) {
    let _ = std::fs::remove_file(dir.join(MARKER));
}

/// The (tab id, URL) of a marker left by the last run, removing it.
fn take_marker(dir: &std::path::Path) -> Option<(String, String)> {
    let text = std::fs::read_to_string(dir.join(MARKER)).ok()?;
    clear_marker(dir);
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    Some((v.get("id")?.as_str()?.to_string(), v.get("url")?.as_str()?.to_string()))
}

static LAST_CRASH: std::sync::OnceLock<Option<(String, String)>> = std::sync::OnceLock::new();

/// The browser page that was open when the app last died (tab id and URL), or None after a clean exit. The panel asks
/// before it opens any page, and closes the one named here instead of loading it again. Answers the same all run long.
#[tauri::command]
pub fn browser_last_crash(app: AppHandle) -> Option<(String, String)> {
    LAST_CRASH.get_or_init(|| crate::state::data_dir(&app).ok().and_then(|d| take_marker(&d))).clone()
}

/// Called when the app exits: a clean exit leaves no marker.
pub fn clear_marker_on_exit(app: &AppHandle) {
    if let Ok(dir) = crate::state::data_dir(app) {
        clear_marker(&dir);
    }
}

/// Runs in every page of a browser tab: a click on a link that targets a new window goes to the same tab.
const OPEN_IN_TAB: &str = r#"document.addEventListener("click", (e) => {
  const a = e.target instanceof Element ? e.target.closest("a[target]") : null;
  if (a && !e.defaultPrevented && /^_(blank|new)$/i.test(a.target) && /^(https?|file):/.test(a.href)) { e.preventDefault(); location.href = a.href; }
}, true);"#;

/// Webview label of a browser tab. Ids come from the panel and must be letters, digits, `-` or `_`.
fn label(id: &str) -> Result<String, String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(format!("bad browser tab id {id}"));
    }
    Ok(format!("{PREFIX}{id}"))
}

fn tab(app: &AppHandle, id: &str) -> Result<Option<tauri::Webview>, String> {
    Ok(app.get_webview(&label(id)?))
}

fn place(w: &tauri::Webview, x: f64, y: f64, width: f64, height: f64) -> Result<(), String> {
    w.set_position(LogicalPosition::new(x, y)).map_err(|e| e.to_string())?;
    w.set_size(LogicalSize::new(width.max(1.0), height.max(1.0))).map_err(|e| e.to_string())
}

/// Hides every browser tab except `keep`.
fn hide_others(app: &AppHandle, keep: Option<&str>) {
    for (l, w) in app.webviews() {
        if l.starts_with(PREFIX) && Some(l.as_str()) != keep {
            let _ = w.hide();
        }
    }
}

/// Shows tab `id` at the given box (CSS pixels of the main window) and hides the others.
/// The first call for a tab creates its webview with `url`; later calls keep the page it shows.
///
/// `async` here and on `browser_navigate`, `browser_bounds`, `browser_hide` and `browser_close`: a webview made from a synchronous
/// command deadlocks on Windows, and off the main thread all five post to it alike. They run on a pool of threads, so the order holds only
/// because the panel sends each after the answer of the one before (`queued` in BrowserPanel.tsx).
#[tauri::command(async)]
pub fn browser_show(app: AppHandle, id: String, url: String, x: f64, y: f64, width: f64, height: f64) -> Result<(), String> {
    let l = label(&id)?;
    hide_others(&app, Some(&l));
    if let Some(w) = app.get_webview(&l) {
        place(&w, x, y, width, height)?;
        return w.show().map_err(|e| e.to_string());
    }
    let own = app_url(app.config());
    let url = normalize(&url, own.as_ref())?;
    let (tab_id_for_marker, url_for_marker) = (id.clone(), url.clone());
    let window = app.get_window("main").ok_or("no main window")?;
    let titles = app.clone();
    let popups = app.clone();
    let tab_id = id.clone();
    let nav_label = l.clone();
    let builder = WebviewBuilder::new(&l, WebviewUrl::External(url))
        // here and not only in the plugin, which misses a webview that is not registered yet
        .on_navigation(move |to| may_go(&nav_label, to, cfg!(windows), own.as_ref()))
        // WKWebView on macOS never calls the new-window handler for a clicked `<a target=_blank>` (checked in the real app, 2026-12-01), so the click itself stays in the tab.
        .initialization_script(OPEN_IN_TAB)
        .on_document_title_changed(move |_, title| {
            let _ = titles.emit("browser-title", (&tab_id, title));
        })
        // `target=_blank` and window.open stay in the tab instead of opening bare windows.
        .on_new_window(move |to, _| {
            if matches!(to.scheme(), "http" | "https" | "file")
                && let Some(w) = popups.get_webview(&format!("{PREFIX}{id}")) {
                    let _ = w.navigate(to);
                }
            NewWindowResponse::Deny
        });
    #[cfg(windows)]
    let builder = match crate::webview2_args() {
        Some(args) => builder.additional_browser_args(&args),
        None => builder,
    };
    // Marked before the page loads: if loading it kills the app, the next launch knows which page it was.
    if let Ok(dir) = crate::state::data_dir(&app) {
        write_marker(&dir, &tab_id_for_marker, url_for_marker.as_str());
    }
    match window.add_child(builder, LogicalPosition::new(x, y), LogicalSize::new(width.max(1.0), height.max(1.0))) {
        // a second call for the same tab got here while the first was creating it: that page is the tab's
        Ok(_) | Err(tauri::Error::WebviewLabelAlreadyExists(_)) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/// Loads what the user typed in tab `id` and returns it as a URL. The page it already shows reloads.
/// A tab without a webview yet only gets the URL checked: `browser_show` creates it.
#[tauri::command(async)]
pub fn browser_navigate(app: AppHandle, id: String, url: String) -> Result<String, String> {
    let url = normalize(&url, app_url(app.config()).as_ref())?;
    if let Some(w) = tab(&app, &id)? {
        if w.url().map(|u| u == url).unwrap_or(false) {
            w.reload()
        } else {
            w.navigate(url.clone())
        }
        .map_err(|e| e.to_string())?;
    }
    Ok(url.to_string())
}

/// The URL tab `id` shows now. It follows `history.pushState`, which fires no page load, so the panel polls it.
#[tauri::command]
pub fn browser_url(app: AppHandle, id: String) -> Result<Option<String>, String> {
    Ok(tab(&app, &id)?.and_then(|w| w.url().ok()).map(|u| u.to_string()))
}

/// Follows the panel when it moves or resizes.
#[tauri::command(async)]
pub fn browser_bounds(app: AppHandle, id: String, x: f64, y: f64, width: f64, height: f64) -> Result<(), String> {
    match tab(&app, &id)? {
        Some(w) => place(&w, x, y, width, height),
        None => Ok(()),
    }
}

/// Hides every tab but keeps their pages, so reopening the panel is instant.
#[tauri::command(async)]
pub fn browser_hide(app: AppHandle) {
    hide_others(&app, None);
}

/// Closes tab `id` and frees its page.
#[tauri::command(async)]
pub fn browser_close(app: AppHandle, id: String) -> Result<(), String> {
    let closed = match tab(&app, &id)? {
        Some(w) => w.close().map_err(|e| e.to_string()),
        None => Ok(()),
    };
    if !app.webviews().keys().any(|l| l.starts_with(PREFIX) && *l != format!("{PREFIX}{id}")) {
        clear_marker_on_exit(&app);
    }
    closed
}

/// `back`, `forward`, `reload` or `devtools`.
#[tauri::command]
pub fn browser_go(app: AppHandle, id: String, action: String) -> Result<(), String> {
    let Some(w) = tab(&app, &id)? else { return Ok(()) };
    match action.as_str() {
        "back" => w.eval("history.back()"),
        "forward" => w.eval("history.forward()"),
        "reload" => w.reload(),
        "devtools" => {
            w.open_devtools();
            Ok(())
        }
        other => return Err(format!("unknown action {other}")),
    }
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use tauri::Url;

    fn normalize(input: &str) -> Result<Url, String> {
        super::normalize(input, None)
    }

    #[test]
    fn adds_a_scheme() {
        assert_eq!(normalize("localhost:5173").unwrap().as_str(), "http://localhost:5173/");
        assert_eq!(normalize("127.0.0.1:3000/a").unwrap().as_str(), "http://127.0.0.1:3000/a");
        assert_eq!(normalize("app.localhost").unwrap().as_str(), "http://app.localhost/");
        assert_eq!(normalize(" example.com ").unwrap().as_str(), "https://example.com/");
        assert_eq!(normalize("http://example.com/x").unwrap().as_str(), "http://example.com/x");
    }

    #[test]
    fn opens_local_files() {
        #[cfg(unix)]
        {
            assert_eq!(normalize("file:///Users/a/docs/x.html").unwrap().as_str(), "file:///Users/a/docs/x.html");
            assert_eq!(normalize("/Users/a/docs/my map.html").unwrap().as_str(), "file:///Users/a/docs/my%20map.html");
            assert!(normalize("~/x.html").unwrap().as_str().ends_with("/x.html"));
            // a Windows path is a path, never the host "c" of an https address
            assert!(normalize("C:\\Users\\a\\x.html").is_err());
        }
        #[cfg(not(unix))]
        {
            assert_eq!(normalize("file:///C:/Users/a/docs/x.html").unwrap().as_str(), "file:///C:/Users/a/docs/x.html");
            assert_eq!(normalize("C:\\Users\\a\\docs\\my map.html").unwrap().as_str(), "file:///C:/Users/a/docs/my%20map.html");
            assert!(normalize("~/x.html").unwrap().as_str().contains("/x.html"));
        }
    }

    #[test]
    fn a_marker_left_behind_means_the_last_run_died_with_a_browser_page_open() {
        let dir = std::env::temp_dir().join(format!("iketerm-browser-marker-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(super::take_marker(&dir), None, "a clean start has no marker");
        super::write_marker(&dir, "t1", "http://localhost:5199/");
        super::write_marker(&dir, "t2", "https://example.com/a?b=1");
        assert_eq!(super::take_marker(&dir), Some(("t2".to_string(), "https://example.com/a?b=1".to_string())), "the page created last");
        assert_eq!(super::take_marker(&dir), None, "taking it removes it");
        super::write_marker(&dir, "t3", "http://x/");
        super::clear_marker(&dir);
        assert_eq!(super::take_marker(&dir), None, "a clean exit removes it");
        std::fs::write(dir.join(super::MARKER), "not json").unwrap();
        assert_eq!(super::take_marker(&dir), None, "a damaged marker is ignored");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn tab_ids_are_plain() {
        assert_eq!(super::label("a1-b_2").unwrap(), "browser-a1-b_2");
        assert!(super::label("").is_err());
        assert!(super::label("../main").is_err());
    }

    #[test]
    fn refuses_the_apps_own_address() {
        let dev = Url::parse("http://localhost:1420").unwrap();
        assert!(super::normalize("localhost:1420", Some(&dev)).is_err());
        assert!(super::normalize("http://localhost:1420/index.html", Some(&dev)).is_err());
        assert!(super::normalize("localhost:5173", Some(&dev)).is_ok());
        assert_eq!(normalize("tauri.localhost").is_err(), cfg!(windows));
    }

    #[test]
    fn refuses_other_schemes() {
        assert!(normalize("data:text/html,hi").is_err());
        assert!(normalize("").is_err());
        assert!(normalize("tauri://localhost").is_err());
        assert!(normalize("javascript://x%0aalert(1)").is_err());
    }
}

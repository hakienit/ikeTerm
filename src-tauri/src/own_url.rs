//! Which URLs are ikeTerm's own, and which webview may go where (IKE-345). Tauri allows the app's own commands (no command list in an
//! AppManifest) to whatever page is on such a URL, in any webview, and sends `main`'s events to whatever page `main` shows. So `main`
//! never leaves the app's URL, and no other webview ever goes there.
//!
//! On Windows wry asks this rule about a page's top frame only. A frame there is held by `frame-ancestors 'self'` in the CSP of
//! `tauri.conf.json`, not by this rule: an outside page cannot frame an app page. The dev server of `tauri dev` sends no such header.

use tauri::utils::config::FrontendDist;
use tauri::{Manager, Runtime, Url, plugin::TauriPlugin};

/// Custom protocols the app or a plugin registers (`register_uri_scheme_protocol`), which Tauri counts as local: none today. A new one
/// goes here. (`tauri`, `ipc` and `asset` are Tauri's own and not in that list.)
const PROTOCOLS: &[&str] = &[];

/// The URL `main` loads when it is not the embedded pages: the dev server under `tauri dev`. A `tauri build`, `--debug` too, is not dev.
pub fn app_url(config: &tauri::Config) -> Option<Url> {
    match &config.build.frontend_dist {
        _ if tauri::is_dev() => config.build.dev_url.clone(),
        Some(FrontendDist::Url(url)) => Some(url.clone()),
        _ => None,
    }
}

/// Mirrors Tauri's `Webview::is_local_url` (tauri 2.12.3, `webview/mod.rs`): check it again when Tauri is updated. Like it, the embedded
/// pages ignore port and user name. Unlike it, the host's case is ignored too: refusing more is the safe side.
fn is_own(url: &Url, windows: bool, app_url: Option<&Url>, protocols: &[&str]) -> bool {
    let host = url.domain().unwrap_or("").to_ascii_lowercase();
    let embedded = if windows {
        // custom protocols are `http(s)://<name>.localhost` here
        matches!(url.scheme(), "http" | "https") && host.strip_suffix(".localhost").is_some_and(|name| name == "tauri" || protocols.contains(&name))
    } else {
        (url.scheme() == "tauri" && host == "localhost") || protocols.contains(&url.scheme())
    };
    embedded || app_url.is_some_and(|app| app.make_relative(url).is_some())
}

/// Whether the webview `label` may go to `to`. `windows` is `cfg!(windows)`, an argument so that every system tests all three.
pub fn may_go(label: &str, to: &Url, windows: bool, app_url: Option<&Url>) -> bool {
    let own = is_own(to, windows, app_url, PROTOCOLS);
    if label != "main" {
        // a blob page has the origin written inside its URL
        let own_blob = to.scheme() == "blob" && Url::parse(to.path()).is_ok_and(|inner| is_own(&inner, windows, app_url, PROTOCOLS));
        return !own && !own_blob;
    }
    // on macOS and Linux this is asked for iframes too: the HTML preview is a `srcdoc` one
    own || (to.scheme() == "about" && matches!(to.path(), "blank" | "srcdoc"))
}

/// The rule as a plugin: `main` comes from `tauri.conf.json` and has no builder to carry it. Tauri skips plugin hooks until a webview is
/// registered, so a webview made in code takes `may_go` on its builder as well.
pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("own-url")
        .on_navigation(|webview, to| may_go(webview.label(), to, cfg!(windows), app_url(webview.config()).as_ref()))
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(u: &str) -> Url {
        Url::parse(u).unwrap()
    }

    const MAC_LINUX: bool = false;
    const WINDOWS: bool = true;

    #[test]
    fn the_apps_own_urls_on_each_system() {
        let dev = url("http://localhost:1420");
        // (url, own on macOS and Linux, own on Windows), in a build that serves its embedded pages
        for (u, unix, windows) in [
            ("tauri://localhost", true, false),
            ("tauri://localhost/index.html#a", true, false),
            ("tauri://LOCALHOST/", true, false),
            ("tauri://u@localhost:9/x", true, false),
            ("http://tauri.localhost/", false, true),
            ("https://tauri.localhost/index.html", false, true),
            ("http://TAURI.LocalHost/", false, true),
            ("http://tauri.localhost:8080/", false, true),
            ("http://evil@tauri.localhost/", false, true),
            ("http://tauri.localhost.evil.com/", false, false),
            ("http://evil-tauri.localhost/", false, false),
            ("http://a.tauri.localhost/", false, false),
            ("http://tauri.localhost@evil.com/", false, false),
            ("tauri://localhost.evil.com/", false, false),
            ("tauri://evil/", false, false),
            ("ftp://tauri.localhost/", false, false),
            ("http://localhost:1420/", false, false),
            ("http://localhost/", false, false),
            ("https://example.com/", false, false),
            ("file:///etc/passwd", false, false),
            ("about:srcdoc", false, false),
            ("data:text/html,x", false, false),
        ] {
            assert_eq!(is_own(&url(u), MAC_LINUX, None, PROTOCOLS), unix, "{u} on macOS and Linux");
            assert_eq!(is_own(&url(u), WINDOWS, None, PROTOCOLS), windows, "{u} on Windows");
        }
        for windows in [MAC_LINUX, WINDOWS] {
            assert!(is_own(&url("http://localhost:1420/src/main.tsx"), windows, Some(&dev), PROTOCOLS));
            assert!(is_own(&url("http://u@LOCALHOST:1420/"), windows, Some(&dev), PROTOCOLS));
            for other in ["http://localhost:1421/", "https://localhost:1420/", "http://127.0.0.1:1420/", "http://localhost.evil.com:1420/"] {
                assert!(!is_own(&url(other), windows, Some(&dev), PROTOCOLS), "{other}");
            }
        }
    }

    #[test]
    fn a_registered_protocol_is_the_apps_own() {
        assert!(is_own(&url("app-files://x/y"), MAC_LINUX, None, &["app-files"]));
        assert!(is_own(&url("http://app-files.localhost/y"), WINDOWS, None, &["app-files"]));
        assert!(!is_own(&url("http://app-files.localhost/y"), MAC_LINUX, None, &["app-files"]));
        assert!(!is_own(&url("http://app-files.localhost.evil.com/"), WINDOWS, None, &["app-files"]));
    }

    #[test]
    fn a_blob_of_the_app_is_refused_outside_main() {
        // (url, another webview may go on macOS and Linux, on Windows)
        for (u, unix, windows) in [
            ("blob:tauri://localhost/1", false, true),
            ("blob:http://tauri.localhost/1", true, false),
            ("blob:https://tauri.localhost/1", true, false),
            ("blob:http://localhost:1420/1", true, true),
            ("blob:http://tauri.localhost.evil.com/1", true, true),
            ("blob:https://example.com/1", true, true),
            ("blob:null/1", true, true),
        ] {
            assert_eq!(may_go("browser-1", &url(u), MAC_LINUX, None), unix, "{u} on macOS and Linux");
            assert_eq!(may_go("browser-1", &url(u), WINDOWS, None), windows, "{u} on Windows");
            assert!(!may_go("main", &url(u), MAC_LINUX, None) && !may_go("main", &url(u), WINDOWS, None), "{u} in main");
        }
        let dev = url("http://localhost:1420");
        for windows in [MAC_LINUX, WINDOWS] {
            assert!(!may_go("browser-1", &url("blob:http://localhost:1420/1"), windows, Some(&dev)), "the dev server's blob");
        }
    }

    /// What holds frames on Windows; no other config file may replace it.
    #[test]
    fn an_outside_page_cannot_frame_the_app() {
        assert!(include_str!("../tauri.conf.json").contains("frame-ancestors 'self';"));
        for other in [include_str!("../tauri.dev.conf.json"), include_str!("../tauri.macos.conf.json"), include_str!("../tauri.e2e.conf.json")] {
            assert!(!other.contains("\"security\""));
        }
    }

    #[test]
    fn main_stays_on_the_app_and_nothing_else_goes_there() {
        let dev = url("http://localhost:1420");
        // what `main` loads first: the embedded pages (`protocol::origin` in Tauri spells them `http://tauri.localhost` on Windows), or the dev server
        for (windows, app_url, first) in
            [(MAC_LINUX, None, "tauri://localhost"), (WINDOWS, None, "http://tauri.localhost/"), (MAC_LINUX, Some(&dev), "http://localhost:1420/"), (WINDOWS, Some(&dev), "http://localhost:1420/")]
        {
            assert!(may_go("main", &url(first), windows, app_url), "{first}");
            assert!(!may_go("browser-1", &url(first), windows, app_url), "{first}");
        }
        for windows in [MAC_LINUX, WINDOWS] {
            for frame in ["about:blank", "about:srcdoc", "about:srcdoc#part"] {
                assert!(may_go("main", &url(frame), windows, None), "{frame}");
            }
            for away in ["https://example.com/", "http://localhost:5173/", "file:///tmp/a.html", "data:text/html,x", "blob:https://example.com/1", "about:config", "javascript:1"] {
                assert!(!may_go("main", &url(away), windows, None), "{away}");
            }
            // an outside page and its own frames are left alone
            for outside in ["https://example.com/", "data:text/html,x", "blob:https://example.com/1", "about:blank", "about:srcdoc", "myapp://open", "file:///tmp/a.html"] {
                assert!(may_go("browser-1", &url(outside), windows, None), "{outside}");
            }
        }
    }
}

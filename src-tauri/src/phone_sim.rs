//! The phone simulator (IKE-291): the phone page this machine's host serves, shown in a phone frame the React side draws, with an iPhone or
//! Android browser's user agent. It is the page itself, unchanged: the page's security headers stay as they are (it refuses frames, so it
//! is a native child webview laid over the frame, as the Browser panel does). A pairing and a decision made here are the page's: the
//! person types the code the app shows, and an approval is the phone's (`phone:<device id>`), so a host that cannot fence a run refuses it as
//! it refuses a real phone. The webview gets no plugin command (the capability names only the `main` webview) and no app command: Tauri
//! allows those to any webview on the app's own URL, where this one never goes. It keeps nothing on disk (a private session: each
//! opening is a new device to pair, revoked from Settings like any other), and only ever loads `http://127.0.0.1:<port>/`.
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Url, WebviewBuilder, WebviewUrl};

const PREFIX: &str = "phone-sim-";

struct Device {
    platform: &'static str,
    user_agent: &'static str,
}

/// An iPhone 15 and a Pixel 8: the user agents their browsers send. The size is the frame's, drawn by the React side.
const DEVICES: [Device; 2] = [
    Device {
        platform: "ios",
        user_agent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
    },
    Device {
        platform: "android",
        user_agent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
    },
];

fn device(platform: &str) -> Result<&'static Device, String> {
    DEVICES.iter().find(|d| d.platform == platform).ok_or_else(|| format!("no simulated device {platform}: ios or android"))
}

fn label(d: &Device) -> String {
    format!("{PREFIX}{}", d.platform)
}

/// The page of this machine's host: loopback only, by construction. The caller names the port, never the address.
fn page(port: u16) -> Result<Url, String> {
    if port == 0 {
        return Err("the phone page is not listening".into());
    }
    Url::parse(&format!("http://127.0.0.1:{port}/")).map_err(|e| e.to_string())
}

/// Whether the webview may go to `to`: only the phone page of this machine, never a link a reply or a page carries. The host serves
/// nothing else there, and the webview wears a phone's user agent.
fn allowed(to: &Url, port: u16) -> bool {
    to.scheme() == "http" && to.host_str() == Some("127.0.0.1") && to.port() == Some(port)
}

/// Shows the simulator of `platform` (`ios` or `android`) on the phone page at `port`, in the box `x, y, width, height` (CSS pixels of the
/// main window), at `zoom` (the box is the device's size times it), and hides the other one. The first call creates the webview.
/// `async`: a webview made from a synchronous command can deadlock on Windows.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub fn phone_sim_show(app: AppHandle, platform: String, port: u16, x: f64, y: f64, width: f64, height: f64, zoom: f64) -> Result<(), String> {
    let d = device(&platform)?;
    let url = page(port)?;
    let zoom = if zoom.is_finite() { zoom.clamp(0.25, 1.0) } else { 1.0 };
    for other in DEVICES.iter().filter(|o| o.platform != d.platform) {
        if let Some(w) = app.get_webview(&label(other)) {
            let _ = w.hide();
        }
    }
    if let Some(w) = app.get_webview(&label(d)) {
        w.set_position(LogicalPosition::new(x, y)).map_err(|e| e.to_string())?;
        w.set_size(LogicalSize::new(width.max(1.0), height.max(1.0))).map_err(|e| e.to_string())?;
        w.set_zoom(zoom).map_err(|e| e.to_string())?;
        return w.show().map_err(|e| e.to_string());
    }
    let window = app.get_window("main").ok_or("no main window")?;
    let builder = WebviewBuilder::new(label(d), WebviewUrl::External(url)).user_agent(d.user_agent).incognito(true).on_navigation(move |to| allowed(to, port));
    // every webview of the app gets the same WebView2 arguments (see `webview2_args`)
    #[cfg(windows)]
    let builder = match crate::webview2_args() {
        Some(args) => builder.additional_browser_args(&args),
        None => builder,
    };
    let w = window.add_child(builder, LogicalPosition::new(x, y), LogicalSize::new(width.max(1.0), height.max(1.0))).map_err(|e| e.to_string())?;
    w.set_zoom(zoom).map_err(|e| e.to_string())
}

/// Hides both simulators (a dialog or menu of the app is open: a native webview would cover it).
#[tauri::command]
pub fn phone_sim_hide(app: AppHandle) {
    for d in &DEVICES {
        if let Some(w) = app.get_webview(&label(d)) {
            let _ = w.hide();
        }
    }
}

/// Closes both simulators: what they held (a pairing) goes with them.
#[tauri::command]
pub fn phone_sim_close(app: AppHandle) {
    for d in &DEVICES {
        if let Some(w) = app.get_webview(&label(d)) {
            let _ = w.close();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_two_devices_open_and_only_the_loopback_page() {
        assert!(device("android").unwrap().user_agent.contains("Android"));
        assert!(device("ios").unwrap().user_agent.contains("iPhone"));
        assert!(device("windows").is_err() && device("").is_err());
        assert_eq!(page(7788).unwrap().as_str(), "http://127.0.0.1:7788/");
        assert!(page(0).is_err());
        assert_ne!(label(device("ios").unwrap()), label(device("android").unwrap()));
        let url = |u: &str| Url::parse(u).unwrap();
        assert!(allowed(&url("http://127.0.0.1:7788/app.js"), 7788));
        for no in ["http://127.0.0.1:7789/", "https://127.0.0.1:7788/", "http://localhost:7788/", "http://127.0.0.1.evil.example:7788/", "https://example.com/", "file:///etc/passwd"] {
            assert!(!allowed(&url(no), 7788), "{no}");
        }
    }
}

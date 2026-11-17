//! YouTube's embed answers "Error 153" when the page sends no Referer. The app page is tauri://localhost, and WebKit
//! sends no Referer from that scheme. So the Office music player loads this page from http://127.0.0.1 instead, and
//! this page embeds the player, which then gets an http Referer.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::OnceLock;

/// The embed URL comes in the hash. Player events go to the app page; the app page's messages go to the player.
const PAGE: &str = r#"<!doctype html><meta charset="utf-8"><meta name="referrer" content="strict-origin-when-cross-origin">
<style>html,body,iframe{margin:0;width:100%;height:100%;border:0;background:#000;overflow:hidden}</style><body><script>
const src = decodeURIComponent(location.hash.slice(1));
if (/^https:\/\/www\.youtube-nocookie\.com\/embed\//.test(src)) {
  const f = document.createElement("iframe");
  f.src = src;
  f.allow = "autoplay; encrypted-media; picture-in-picture";
  f.allowFullscreen = true;
  f.referrerPolicy = "strict-origin-when-cross-origin";
  f.onload = () => f.contentWindow.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), "*");
  addEventListener("message", (e) => {
    if (e.source === parent) f.contentWindow.postMessage(e.data, "*");
    else if (e.source === f.contentWindow) parent.postMessage(e.data, "*");
  });
  document.body.append(f);
}
</script>"#;

static ORIGIN: OnceLock<Result<String, String>> = OnceLock::new();

fn start() -> Result<String, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    std::thread::spawn(move || {
        // ponytail: one request at a time; the page is tiny and loads once per song.
        for mut stream in listener.incoming().flatten() {
            let mut buf = [0u8; 4096];
            let _ = stream.read(&mut buf);
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
                PAGE.len()
            );
            let _ = stream.write_all(head.as_bytes()).and_then(|_| stream.write_all(PAGE.as_bytes()));
        }
    });
    Ok(format!("http://127.0.0.1:{port}"))
}

/// Origin of the player page, started on the first call.
#[tauri::command]
pub fn player_origin() -> Result<String, String> {
    ORIGIN.get_or_init(start).clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serves_the_player_page() {
        let origin = player_origin().unwrap();
        let mut s = std::net::TcpStream::connect(origin.trim_start_matches("http://")).unwrap();
        s.write_all(b"GET /yt HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
        let mut out = String::new();
        s.read_to_string(&mut out).unwrap();
        assert!(out.starts_with("HTTP/1.1 200 OK"));
        assert!(out.contains("youtube-nocookie"));
        assert_eq!(player_origin().unwrap(), origin, "one server for the app");
    }
}

//! What Settings › Integrations › Phone tells about Tailscale (Phase 7, D3; docs/p7-phone-web-spec.md section 12): whether it is here and
//! signed in, this machine's `*.ts.net` name, and whether `tailscale serve` points at the phone page's port. Read only: the app never runs
//! `tailscale serve` itself. Only these few fields leave this file; the status lists every machine and user of the tailnet.
//!
//! The JSON is read as Tailscale's source writes it (`ipnstate.Status`, `ipn.ServeConfig`); no machine here had Tailscale to check it on. So
//! what cannot be read is `None` ("unknown"), never a "no".
use crate::monitor::run_capped;
use serde::Serialize;
use serde_json::Value;
use std::process::Command;
use std::time::Duration;

const WAIT: Duration = Duration::from_secs(5);

#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TailscaleInfo {
    /// The `tailscale` command was found and ran.
    installed: bool,
    /// Running and signed in; `None`: its answer could not be read.
    running: Option<bool>,
    /// This machine's name in the tailnet, `mac.tail1234.ts.net`, without the final dot.
    name: Option<String>,
    /// `tailscale serve` forwards to the page's port; `None`: not known.
    serves: Option<bool>,
    /// The public port (443, 8443 or 10000) at which Funnel puts this machine's `port` on the Internet; `None`: none, or not known. Funnel
    /// on for another port (the webhooks' 8443) is not this port's.
    funnel_to: Option<u16>,
}

/// Where the command may be: the login shell's PATH first, then where the apps install it.
fn candidates() -> Vec<String> {
    let mut l = vec!["tailscale".to_string()];
    if cfg!(target_os = "macos") {
        l.push("/Applications/Tailscale.app/Contents/MacOS/Tailscale".into());
    }
    if cfg!(windows) {
        l.push(r"C:\Program Files\Tailscale\tailscale.exe".into());
    }
    l
}

/// `Some(stdout)` when the command ran and ended well; the error when no candidate could be started.
fn run(program: &str, args: &[&str]) -> Result<Option<String>, String> {
    let mut cmd = Command::new(crate::platform::program(program));
    cmd.args(args);
    if let Some(path) = crate::pty::login_path() {
        cmd.env("PATH", path);
    }
    crate::platform::hide_window(&mut cmd);
    let out = run_capped(cmd, None, WAIT)?;
    Ok((out.code == Some(0)).then_some(out.stdout))
}

/// `Running` and the name, from `tailscale status --json`.
fn read_status(json: &str) -> (Option<bool>, Option<String>) {
    let Ok(v) = serde_json::from_str::<Value>(json) else { return (None, None) };
    let running = v["BackendState"].as_str().map(|s| s == "Running");
    let name = v["Self"]["DNSName"].as_str().map(|n| n.trim_end_matches('.').to_ascii_lowercase()).filter(|n| !n.is_empty());
    (running, name)
}

/// Every value under a key named `key`, at any depth: where Tailscale nests a configuration (a serve in the foreground, a service) is not
/// known here, so the whole answer is looked through.
fn find<'a>(v: &'a Value, key: &str, out: &mut Vec<&'a Value>) {
    match v {
        Value::Object(m) => {
            for (k, x) in m {
                if k == key {
                    out.push(x);
                }
                find(x, key, out);
            }
        }
        Value::Array(a) => a.iter().for_each(|x| find(x, key, out)),
        _ => {}
    }
}

/// Whether one of `proxies` goes to this machine's `port` (exactly: 4782 is not 47822).
fn to_port(proxies: &[&Value], port: u16) -> bool {
    let ours = [format!("127.0.0.1:{port}"), format!("localhost:{port}")];
    proxies.iter().filter_map(|p| p.as_str()).any(|p| ours.iter().any(|o| o == p.strip_prefix("http://").unwrap_or(p).trim_end_matches('/')))
}

/// Whether a handler proxies to this machine's `port`, from `tailscale serve status --json`. An empty answer is no configuration.
fn read_serve(json: &str, port: u16) -> Option<bool> {
    let json = if json.trim().is_empty() { "{}" } else { json };
    let v = serde_json::from_str::<Value>(json).ok()?;
    let mut proxies = vec![];
    find(&v, "Proxy", &mut proxies);
    Some(to_port(&proxies, port))
}

/// The public port at which Funnel serves a handler that proxies to `port`: a `Web` entry `name:443` whose handler proxies there, and
/// `AllowFunnel` true for the same `name:443`.
fn read_funnel(json: &str, port: u16) -> Option<u16> {
    let v = serde_json::from_str::<Value>(json).ok()?;
    let (mut webs, mut funnels) = (vec![], vec![]);
    find(&v, "Web", &mut webs);
    find(&v, "AllowFunnel", &mut funnels);
    let open = |at: &str| funnels.iter().any(|f| f[at].as_bool() == Some(true));
    webs.iter().filter_map(|w| w.as_object()).flatten().find_map(|(at, cfg)| {
        let mut proxies = vec![];
        find(cfg, "Proxy", &mut proxies);
        (to_port(&proxies, port) && open(at)).then(|| at.rsplit(':').next()?.parse().ok()).flatten()
    })
}

#[tauri::command(async)]
pub fn tailscale_status(port: u16) -> TailscaleInfo {
    for program in candidates() {
        // `--peers=false`: this machine only, not the whole tailnet
        let Ok(mut status) = run(&program, &["status", "--json", "--peers=false"]) else { continue };
        // a Tailscale that does not know the flag: once more without it (the answer then lists the peers, and is only read here)
        if status.is_none() {
            status = run(&program, &["status", "--json"]).ok().flatten();
        }
        let (running, name) = status.as_deref().map(read_status).unwrap_or((None, None));
        let serve = if running == Some(true) { run(&program, &["serve", "status", "--json"]).ok().flatten() } else { None };
        let serves = serve.as_deref().and_then(|s| read_serve(s, port));
        let funnel_to = serve.as_deref().and_then(|s| read_funnel(s, port));
        return TailscaleInfo { installed: true, running, name, serves, funnel_to };
    }
    TailscaleInfo::default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_status_gives_running_and_the_name_and_nothing_it_cannot_read() {
        let s = r#"{"BackendState":"Running","Self":{"DNSName":"Mac.tail1234.ts.net.","HostName":"mac"},"User":{"1":{"LoginName":"me@x"}}}"#;
        assert_eq!(read_status(s), (Some(true), Some("mac.tail1234.ts.net".into())));
        assert_eq!(read_status(r#"{"BackendState":"NeedsLogin","Self":{"DNSName":""}}"#), (Some(false), None));
        assert_eq!(read_status("{\"BackendState\": \"Run"), (None, None), "cut short: unknown, not stopped");
        assert_eq!(read_status("{}"), (None, None));
    }

    #[test]
    fn serve_points_at_the_port_only_when_a_handler_proxies_to_exactly_it() {
        let cfg = |proxy: &str| format!(r#"{{"TCP":{{"443":{{"HTTPS":true}}}},"Web":{{"mac.tail1.ts.net:443":{{"Handlers":{{"/":{{"Proxy":"{proxy}"}}}}}}}}}}"#);
        assert_eq!(read_serve(&cfg("http://127.0.0.1:47822"), 47822), Some(true));
        assert_eq!(read_serve(&cfg("http://localhost:47822/"), 47822), Some(true));
        assert_eq!(read_serve(&cfg("http://127.0.0.1:4782"), 47822), Some(false), "4782 is not 47822");
        assert_eq!(read_serve(&cfg("http://127.0.0.1:478220"), 47822), Some(false));
        assert_eq!(read_serve(&cfg("http://127.0.0.1:3000"), 47822), Some(false));
        assert_eq!(read_serve("", 47822), Some(false), "no configuration");
        assert_eq!(read_serve("not json", 47822), None, "unreadable: unknown");
        let funnel = r#"{"Web":{"m:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:47822"}}}},"AllowFunnel":{"m:443":true}}"#;
        assert_eq!((read_serve(funnel, 47822), read_funnel(funnel, 47822)), (Some(true), Some(443)));
        // nested deeper than the top `Web` (a serve in the foreground keeps its own): still found
        let nested = r#"{"Foreground":{"abc":{"Web":{"m:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:47822"}}}}}}}"#;
        assert_eq!((read_serve(nested, 47822), read_funnel(nested, 47822)), (Some(true), None));
    }

    #[test]
    fn funnel_to_is_the_public_port_only_when_funnel_is_on_for_the_entry_that_proxies_to_the_port() {
        let cfg = |to: u16, allow: &str| {
            format!(r#"{{"Web":{{"m.ts.net:443":{{"Handlers":{{"/":{{"Proxy":"http://127.0.0.1:47822"}}}}}},"m.ts.net:8443":{{"Handlers":{{"/":{{"Proxy":"http://127.0.0.1:{to}"}}}}}}}},"AllowFunnel":{{{allow}}}}}"#)
        };
        assert_eq!(read_funnel(&cfg(47824, r#""m.ts.net:8443":true"#), 47824), Some(8443));
        assert_eq!(read_funnel(&cfg(47824, r#""m.ts.net:443":true"#), 47824), None, "Funnel on for the phone page, not for this port");
        assert_eq!(read_funnel(&cfg(47824, ""), 47824), None, "served in the tailnet only");
        assert_eq!(read_funnel(&cfg(4782, r#""m.ts.net:8443":true"#), 47824), None);
        assert_eq!(read_funnel("", 47824), None);
    }
}

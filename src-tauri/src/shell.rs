//! Where each Shell tab is and what it runs, so the tab can be named after it, and what each tab costs in CPU and memory.
//! Reads the process table with `ps` and `lsof`, one or two calls for all tabs. macOS and Linux only.
use std::collections::{HashMap, HashSet};
use std::process::Command;

use serde::Serialize;
use tauri::{AppHandle, Manager};

#[derive(Serialize, Debug, PartialEq, Default)]
pub struct ShellInfo {
    /// Folder of the shell now, `~` for the home folder.
    pub cwd: Option<String>,
    /// Command in the foreground, short. None while the shell waits at its prompt.
    pub command: Option<String>,
}

struct Proc<'a> {
    pid: u32,
    pgid: u32,
    tpgid: i64,
    args: &'a str,
}

/// Parses `ps -Ao pid=,pgid=,tpgid=,args=`. Lines that do not fit are skipped.
fn parse_ps(text: &str) -> Vec<Proc<'_>> {
    text.lines()
        .filter_map(|line| {
            // Columns are padded with runs of spaces, so peel one token at a time.
            let mut rest = line.trim_start();
            let mut next = || {
                let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
                let (token, tail) = rest.split_at(end);
                rest = tail.trim_start();
                token
            };
            let (pid, pgid, tpgid) = (next().parse().ok()?, next().parse().ok()?, next().parse().ok()?);
            Some(Proc { pid, pgid, tpgid, args: rest.trim() })
        })
        .collect()
}

/// `/usr/bin/vim -p /a/b.txt` becomes `vim -p b.txt`: program and paths cut to their last part, at most 3 words, 28 characters.
fn short(args: &str) -> String {
    let words: Vec<String> = args
        .split_whitespace()
        .take(3)
        .enumerate()
        // A leading dash on the program marks a login shell (`-zsh`). On other words it is a flag and stays.
        .map(|(i, w)| {
            let w = if i == 0 { w.trim_start_matches('-') } else { w };
            if w.contains('/') { w.rsplit('/').next().unwrap_or(w).to_string() } else { w.to_string() }
        })
        .collect();
    let text = words.join(" ");
    if text.chars().count() > 28 { format!("{}…", text.chars().take(27).collect::<String>()) } else { text }
}

/// The foreground command of the shell `pid`: the leader of the terminal's foreground process group, unless that is the shell itself.
fn foreground(procs: &[Proc], pid: u32) -> Option<String> {
    let shell = procs.iter().find(|p| p.pid == pid)?;
    if shell.tpgid <= 0 || shell.tpgid as u32 == shell.pgid {
        return None;
    }
    let group = shell.tpgid as u32;
    let leader = procs.iter().find(|p| p.pid == group).or_else(|| procs.iter().find(|p| p.pgid == group))?;
    Some(short(leader.args)).filter(|s| !s.is_empty())
}

/// Parses `lsof -Fpn`: `p<pid>` then `n<path>`.
fn parse_lsof(text: &str) -> HashMap<u32, String> {
    let mut out = HashMap::new();
    let mut pid = None;
    for line in text.lines() {
        if let Some(p) = line.strip_prefix('p') {
            pid = p.parse().ok();
        } else if let (Some(path), Some(pid)) = (line.strip_prefix('n'), pid) {
            out.insert(pid, path.to_string());
        }
    }
    out
}

pub(crate) fn run(program: &str, args: &[&str]) -> String {
    Command::new(program).args(args).output().map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default()
}

#[tauri::command(async)]
pub fn shell_info(app: AppHandle, pids: Vec<u32>) -> HashMap<u32, ShellInfo> {
    if pids.is_empty() || cfg!(windows) {
        return HashMap::new();
    }
    let home = app.path().home_dir().ok().map(|h| h.to_string_lossy().into_owned());
    let list = pids.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
    let ps = run("ps", &["-Ao", "pid=,pgid=,tpgid=,args="]);
    let procs = parse_ps(&ps);
    let cwds = parse_lsof(&run("lsof", &["-a", "-d", "cwd", "-Fpn", "-p", &list]));
    pids.into_iter()
        .map(|pid| {
            let cwd = cwds.get(&pid).map(|c| if home.as_deref() == Some(c.as_str()) { "~".to_string() } else { c.clone() });
            (pid, ShellInfo { cwd, command: foreground(&procs, pid) })
        })
        .collect()
}

#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct TabUsage {
    /// Percent of one core, as `ps` reports it, so a busy tab can pass 100.
    pub cpu: f32,
    pub rss_kb: u64,
}

/// Parses `ps -Ao pid=,ppid=,%cpu=,rss=` into `(pid, ppid, cpu, rss_kb)`. Lines that do not fit are skipped.
fn parse_usage(text: &str) -> Vec<(u32, u32, f32, u64)> {
    text.lines()
        .filter_map(|line| {
            let mut t = line.split_whitespace();
            Some((t.next()?.parse().ok()?, t.next()?.parse().ok()?, t.next()?.parse().ok()?, t.next()?.parse().ok()?))
        })
        .collect()
}

/// `root` and every process below it, added up. A reused pid could make a loop, so each is counted once.
fn tree_usage(rows: &[(u32, u32, f32, u64)], root: u32) -> TabUsage {
    let mut sum = TabUsage::default();
    let mut seen = HashSet::from([root]);
    let mut queue = vec![root];
    while let Some(pid) = queue.pop() {
        for &(p, ppid, cpu, rss) in rows {
            if p == pid {
                sum.cpu += cpu;
                sum.rss_kb += rss;
            }
            if ppid == pid && seen.insert(p) {
                queue.push(p);
            }
        }
    }
    sum
}

/// CPU and memory of each tab's process tree, by the tab's pid. A pid that is gone is left out.
/// ponytail: macOS and Linux only; Windows would need its own process walk (see `platform::descendants`).
#[tauri::command(async)]
pub fn tab_usage(pids: Vec<u32>) -> HashMap<u32, TabUsage> {
    if pids.is_empty() || cfg!(windows) {
        return HashMap::new();
    }
    let rows = parse_usage(&run("ps", &["-Ao", "pid=,ppid=,%cpu=,rss="]));
    pids.into_iter().filter(|p| rows.iter().any(|r| r.0 == *p)).map(|p| (p, tree_usage(&rows, p))).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const PS: &str = "  100   100   200 -zsh\n  200   200   200 npm run dev\n  201   200   200 node /a/b/vite.js\n  300   300   300 -zsh\n  400   400   -1 /usr/sbin/cron\n";

    #[test]
    fn idle_shell_has_no_command_and_busy_shell_names_the_group_leader() {
        let procs = parse_ps(PS);
        assert_eq!(foreground(&procs, 300), None);
        assert_eq!(foreground(&procs, 100).as_deref(), Some("npm run dev"));
        assert_eq!(foreground(&procs, 400), None);
        assert_eq!(foreground(&procs, 999), None);
    }

    #[test]
    fn short_keeps_program_and_last_path_part() {
        assert_eq!(short("/usr/bin/vim -p /a/b/notes.txt"), "vim -p notes.txt");
        assert_eq!(short("-zsh"), "zsh");
        assert_eq!(short("node /a/b/vite.js dev --port 1 --host"), "node vite.js dev");
        assert!(short("averyveryveryverylongprogramname with args").chars().count() <= 28);
    }

    #[test]
    fn lsof_output_maps_pid_to_cwd() {
        let map = parse_lsof("p100\nfcwd\nn/Users/me/proj\np300\nfcwd\nn/tmp\n");
        assert_eq!(map.get(&100).map(String::as_str), Some("/Users/me/proj"));
        assert_eq!(map.get(&300).map(String::as_str), Some("/tmp"));
    }

    #[test]
    fn tab_usage_adds_up_the_whole_process_tree() {
        let rows = parse_usage("  100     1   1.5  1000\n  200   100  50.0  2000\n  201   200   0.5   500\n  300     1  99.0  9000\n bad line\n");
        assert_eq!(rows.len(), 4);
        assert_eq!(tree_usage(&rows, 100), TabUsage { cpu: 52.0, rss_kb: 3500 });
        assert_eq!(tree_usage(&rows, 300), TabUsage { cpu: 99.0, rss_kb: 9000 });
        assert_eq!(tree_usage(&rows, 999), TabUsage::default());
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemMemory {
    total_bytes: u64,
    /// What macOS's memory_pressure calls free: memory apps can get without swapping hard.
    free_percent: u8,
}

/// "System-wide memory free percentage: 71%" as 71.
fn free_percent(text: &str) -> Option<u8> {
    text.lines().find_map(|l| l.strip_prefix("System-wide memory free percentage:")?.trim().trim_end_matches('%').parse().ok())
}

/// Physical memory and how much of it is free. None elsewhere than macOS. ponytail: Windows needs GlobalMemoryStatusEx.
#[tauri::command(async)]
pub fn system_memory() -> Option<SystemMemory> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let total_bytes = run("sysctl", &["-n", "hw.memsize"]).trim().parse().ok()?;
    Some(SystemMemory { total_bytes, free_percent: free_percent(&run("memory_pressure", &["-Q"]))? })
}

#[cfg(test)]
mod memory_tests {
    #[test]
    fn reads_the_free_percentage() {
        assert_eq!(super::free_percent("The system has 17179869184 (1048576 pages with a page size of 16384).\nSystem-wide memory free percentage: 71%\n"), Some(71));
        assert_eq!(super::free_percent("nothing"), None);
    }
}

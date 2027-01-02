// Without `gui` this crate is the host only (`iketerm-host`): what only the app calls is then dead code, and stays for the app.
#![cfg_attr(not(feature = "gui"), allow(dead_code))]

mod accounts;
#[cfg(feature = "gui")]
mod activity;
mod adapter_hook;
mod agents;
#[cfg(feature = "gui")]
mod browser;
#[cfg(feature = "gui")]
mod phone_sim;
#[cfg(feature = "gui")]
mod bot;
#[cfg(feature = "gui")]
mod claude;
#[cfg(feature = "gui")]
mod claude_admin;
#[cfg(feature = "gui")]
mod config;
#[cfg(feature = "gui")]
mod bridge;
// Used from the host (W2 and later); until then nothing calls it outside its tests.
// The host and its protocol are used by the `--host` process and, from W5, the Desktop; `pub` so the process tests can reach them.
pub mod host;
pub mod host_proto;
#[cfg(feature = "gui")]
pub mod pty_host;
#[cfg(feature = "gui")]
mod dock;
mod git;
mod keychain;
mod lang;
#[cfg(feature = "gui")]
mod jobs;
#[cfg(feature = "gui")]
mod library;
#[cfg(feature = "gui")]
mod monitor;
#[cfg(feature = "gui")]
mod tailscale;
#[cfg(feature = "gui")]
mod open;
#[cfg(feature = "gui")]
mod own_url;
#[cfg(feature = "gui")]
mod device_import;
mod fetch;
mod platform;
#[cfg(feature = "gui")]
mod primary;
pub mod pty;
#[cfg(feature = "gui")]
mod quota;
#[cfg(feature = "gui")]
mod extensions;
#[cfg(feature = "gui")]
mod remote_hosts;
#[cfg(feature = "gui")]
mod shell;
#[cfg(feature = "gui")]
mod state;
#[cfg(feature = "gui")]
mod usage;

#[cfg(feature = "gui")]
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
#[cfg(feature = "gui")]
use tauri::Emitter;

/// A host started from inside a run (a `dev:relaunch` in an agent's terminal) has the run's hook variables: it forgets them at once, so
/// no terminal it opens carries a credential or the folder of another host (IKE-277). Called first, before the host starts any thread.
fn forget_hook_env() {
    for name in [host::runtime::claude::interactive::HOOK_CREDENTIAL_ENV, host::runtime::claude::interactive::HOST_DIR_ENV] {
        // SAFETY: the process has not started a thread of its own yet (`main` calls this before anything else runs).
        unsafe { std::env::remove_var(name) };
    }
}

/// The data folder of an `iketerm-host` call: `--data-dir`, else `~/.iketerm` (`HOME`, then `USERPROFILE`). `run` and `stop-automatic` both take it from
/// here, so the stop without `--data-dir` reaches the host that `run` without it started (V1-7 AC7).
pub(crate) fn host_data_dir(args: &[String], home: Option<std::ffi::OsString>, userprofile: Option<std::ffi::OsString>) -> Option<std::path::PathBuf> {
    args.iter().position(|a| a == "--data-dir").and_then(|i| args.get(i + 1)).map(std::path::PathBuf::from).or_else(|| home.or(userprofile).map(|h| std::path::PathBuf::from(h).join(".iketerm")))
}

/// What `iketerm-host` does (no GUI): `run [--data-dir <dir>] ...` is the host in this process, as `iketerm --host` is; `proxy` joins stdio to
/// the host of this machine (started when none runs); `version` prints the version. Its exit code. The data folder is `--data-dir`, else `~/.iketerm`.
pub fn host_cli(args: Vec<String>) -> i32 {
    let dir = || host_data_dir(&args, std::env::var_os("HOME"), std::env::var_os("USERPROFILE"));
    match args.first().map(String::as_str) {
        // the process a followed run is held by (Linux): before anything else is read
        Some(host::runtime::claude::REAP_RUN) => host::runtime::claude::reap_run(args.get(1).map(String::as_str)),
        // `--host` too: `ensure_host` starts any binary as `<exe> --host --data-dir <dir>`
        Some("run" | "--host") => {
            let mut rest = args[1..].to_vec();
            if !rest.iter().any(|a| a == "--data-dir") {
                let Some(d) = dir() else {
                    eprintln!("host: no --data-dir and no home folder");
                    return 2;
                };
                rest.extend(["--data-dir".into(), d.to_string_lossy().into_owned()]);
            }
            // `iketerm-host` is a host for other machines too: it never opens the local API
            forget_hook_env();
            host::run_cli(&rest, false)
        }
        Some("proxy") => match (dir(), std::env::current_exe()) {
            (Some(d), Ok(exe)) => host::proxy::run(&d, &exe),
            _ => {
                eprintln!("proxy: no --data-dir and no home folder");
                2
            }
        },
        // V1-7: stops what the host starts by itself; never starts a host. The folder is the one `run` uses.
        Some("stop-automatic") => match host::stop_cli::folder(&args[1..], dir(), &mut std::io::stderr()) {
            Ok(d) => host::stop_cli::run(&d, host::stop_cli::Entry::Headless),
            Err(code) => code,
        },
        Some(host::tasks::voice::FLAG) => host::tasks::voice::decode_cli(args.get(1).map(String::as_str), args.get(2).map(String::as_str)),
        Some("version") => {
            println!("{}", env!("CARGO_PKG_VERSION"));
            0
        }
        _ => {
            eprintln!("usage: iketerm-host run [--data-dir <dir>] [--resident] | proxy [--data-dir <dir>] | stop-automatic [--data-dir <dir>] | version");
            2
        }
    }
}

/// ikeTerm's binary run as a hook by a Claude tab (see `primary`), or as a command line (`--host`, `stop-automatic`): its exit code, or None to
/// start the app.
#[cfg(feature = "gui")]
pub fn cli() -> Option<i32> {
    cli_with(&std::env::args().collect::<Vec<String>>())
}

/// `cli` over the given arguments (the program's name first), so a test can ask what the app does with a command line.
#[cfg(feature = "gui")]
pub(crate) fn cli_with(args: &[String]) -> Option<i32> {
    // the process a followed run is held by (Linux): before anything else is read
    if args.get(1).map(String::as_str) == Some(host::runtime::claude::REAP_RUN) {
        return Some(host::runtime::claude::reap_run(args.get(2).map(String::as_str)));
    }
    if args.get(1).map(String::as_str) == Some("--host") {
        forget_hook_env();
        return Some(host::run_cli(&args[2..], true));
    }
    if args.get(1).map(String::as_str) == Some("stop-automatic") {
        // V1-7: the exit code and one line, before any window; the folder is the one the app gives its own host (`.iketerm-dev` in a debug build)
        let env = |k: &str| std::env::var_os(k);
        let default = host::stop_cli::app_folder(env("HOME"), env("USERPROFILE"), cfg!(windows), cfg!(debug_assertions));
        // Windows: attached to the console first, so that a usage line prints there too
        #[cfg(windows)]
        if let Some(mut console) = console_of_parent()
            && let Ok(mut same) = console.try_clone()
        {
            return Some(match host::stop_cli::folder(&args[2..], default, &mut same) {
                Ok(dir) => host::stop_cli::run_with(&dir, host::stop_cli::Entry::App, &mut console, &mut same),
                Err(code) => code,
            });
        }
        return Some(match host::stop_cli::folder(&args[2..], default, &mut std::io::stderr()) {
            Ok(dir) => host::stop_cli::run(&dir, host::stop_cli::Entry::App),
            Err(code) => code,
        });
    }
    if args.get(1).map(String::as_str) == Some(host::tasks::voice::FLAG) {
        return Some(host::tasks::voice::decode_cli(args.get(2).map(String::as_str), args.get(3).map(String::as_str)));
    }
    if args.get(1).map(String::as_str) == Some(adapter_hook::FLAG) {
        return Some(adapter_hook::run(args.get(2).map(String::as_str), args.get(3).map(String::as_str)));
    }
    (args.get(1).map(String::as_str) == Some(primary::FLAG)).then(|| primary::hook(args.get(2).map(String::as_str), args.get(3).map(String::as_str)))
}

/// The Windows release build is a GUI program with no console of its own (`main.rs`): the command line attaches to the console that started it
/// so its line prints there. `Some` is that console's output, when the process has no usable standard output of its own (not redirected to a
/// file or a pipe); `None` leaves the line to the standard streams. With no parent console the exit code is the only answer; `start /wait iketerm
/// stop-automatic` gives it in `cmd`. Not run on a real Windows machine yet (V1-9, AC32).
#[cfg(all(feature = "gui", windows))]
fn console_of_parent() -> Option<std::fs::File> {
    use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
    use windows_sys::Win32::System::Console::{AttachConsole, GetStdHandle, ATTACH_PARENT_PROCESS, STD_OUTPUT_HANDLE};
    // SAFETY: both calls take constants; a failed attach (no parent console) only means there is none to print to.
    let own = unsafe {
        AttachConsole(ATTACH_PARENT_PROCESS);
        GetStdHandle(STD_OUTPUT_HANDLE)
    };
    if !own.is_null() && own != INVALID_HANDLE_VALUE {
        return None;
    }
    std::fs::OpenOptions::new().write(true).open("CONOUT$").ok()
}

/// The browser arguments of WebView2 when WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS is set: WebView2 drops the variable
/// once the app passes its own arguments (wry always does), and msedgedriver asks for remote debugging through it.
/// wry's defaults are kept. Every webview gets the same string: WebView2 refuses differing arguments on one data folder.
#[cfg(all(feature = "gui", windows))]
pub(crate) fn webview2_args() -> Option<String> {
    let extra = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").ok().filter(|a| !a.trim().is_empty())?;
    Some(format!("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required {extra}"))
}

#[cfg(feature = "gui")]
fn context() -> tauri::Context<tauri::Wry> {
    #[allow(unused_mut)]
    let mut ctx = tauri::generate_context!();
    #[cfg(windows)]
    if let Some(args) = webview2_args() {
        for w in &mut ctx.config_mut().app.windows {
            w.additional_browser_args = Some(args.clone());
        }
    }
    ctx
}

#[cfg(feature = "gui")]
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    git::guard::start_app();
    // Release builds abort on panic and are stripped: keep the panic message and its source line.
    if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
        let log = std::path::Path::new(&home).join(if cfg!(debug_assertions) { ".iketerm-dev" } else { ".iketerm" }).join("panic.log");
        let prev = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            use std::io::Write;
            let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            let thread = std::thread::current().name().unwrap_or("?").to_string();
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&log) {
                let _ = writeln!(f, "[{secs}] thread {thread}: {info}");
            }
            prev(info);
        }));
    }
    let builder = tauri::Builder::default();
    // The control port of the macOS real-app e2e (docs/p1-agent-ops-spec.md, IKE-124): only a build made with `--features webdriver`.
    #[cfg(feature = "webdriver")]
    let builder = builder.plugin(tauri_plugin_webdriver::init());
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(own_url::plugin())
        .manage(pty_host::HostLink::default())
        .manage(bridge::BridgeState::default())
        .manage(claude::AskState::default())
        .manage(usage::UsageState::default())
        .manage(quota::QuotaCache::default())
        .setup(|app| {
            // The macOS e2e build runs without taking the screen or the focus: no Dock icon, never the active app (its window is off screen).
            #[cfg(all(feature = "webdriver", target_os = "macos"))]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            // Replaces the default menu, whose Close Window item would take Cmd+W from the tabs.
            let handle = app.handle();
            // Settings and Reload go to the page as a `menu` event; their keys are the page's own shortcuts.
            let app_menu = Submenu::with_items(
                handle,
                "ikeTerm",
                true,
                &[
                    &PredefinedMenuItem::about(handle, None, None)?,
                    &PredefinedMenuItem::separator(handle)?,
                    &MenuItem::with_id(handle, "settings", "Settings…", true, Some("CmdOrCtrl+,"))?,
                    &MenuItem::with_id(handle, "reload", "Reload", true, Some("CmdOrCtrl+R"))?,
                    &PredefinedMenuItem::separator(handle)?,
                    &PredefinedMenuItem::services(handle, None)?,
                    &PredefinedMenuItem::separator(handle)?,
                    &PredefinedMenuItem::hide(handle, None)?,
                    &PredefinedMenuItem::hide_others(handle, None)?,
                    &PredefinedMenuItem::show_all(handle, None)?,
                    &PredefinedMenuItem::separator(handle)?,
                    // Not the predefined item: that one ends the process without asking anything.
                    &MenuItem::with_id(handle, "quit", "Quit ikeTerm", true, Some("CmdOrCtrl+Q"))?,
                ],
            )?;
            let window_menu = Submenu::with_items(
                handle,
                "Window",
                true,
                &[
                    &PredefinedMenuItem::minimize(handle, None)?,
                    &PredefinedMenuItem::maximize(handle, None)?,
                    &PredefinedMenuItem::fullscreen(handle, None)?,
                ],
            )?;
            // macOS fires the webview's paste event only through an Edit > Paste item. Without it Cmd+V does nothing.
            let edit_menu = Submenu::with_items(handle, "Edit", true, &[&PredefinedMenuItem::paste(handle, None)?])?;
            handle.set_menu(Menu::with_items(handle, &[&app_menu, &edit_menu, &window_menu])?)?;
            app.on_menu_event(|app, e| {
                if e.id().0 == "quit" {
                    return pty_host::request_quit(app);
                }
                let _ = app.emit("menu", e.id().0.clone());
            });
            // Resolve PATH in the background so the first tab does not wait for the login shell.
            std::thread::spawn(pty::login_path);
            // Old pasted pictures go at start, not only at the next paste (IKE-343, S12).
            {
                let app = handle.clone();
                std::thread::spawn(move || {
                    let _ = state::clean_paste_dir(&app);
                });
            }
            bridge::start(handle);
            // Every terminal runs in the ikeTerm host. Starting it may take a moment, so it is done off this thread; the first terminal command
            // waits for it.
            {
                let app = handle.clone();
                std::thread::spawn(move || {
                    let (Ok(dir), Ok(exe)) = (state::data_dir(&app), std::env::current_exe()) else {
                        return tauri::Manager::state::<pty_host::HostLink>(&app).set_down("no data folder or executable".into());
                    };
                    let emit: std::sync::Arc<dyn pty_host::Emit> = std::sync::Arc::new(app.clone());
                    pty_host::init(&tauri::Manager::state::<pty_host::HostLink>(&app), &dir, &exe, emit);
                    // Registered at login: written again, so it names this executable after the app was updated or moved.
                    if config::host_autostart(&app) {
                        let _ = host::autostart::enable(&exe, &dir);
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(pty_host::in_line(tauri::generate_handler![
            bridge::bridge_result,
            open::open_apps,
            open::existing_paths,
            open::open_with,
            open::resolve_path,
            open::preview_read,
            open::preview_bytes,
            open::preview_stat,
            primary::primary_sync,
            agents::session_trash,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            pty_host::host_status,
            pty_host::host_connect,
            pty_host::host_disconnect,
            pty_host::pty_attach,
            pty_host::pty_detach,
            pty_host::pty_seen,
            pty_host::quit_app,
            pty_host::quit_request,
            pty_host::host_recover,
            pty_host::task_create,
            pty_host::task_get,
            pty_host::task_list,
            pty_host::task_cancel,
            pty_host::gate_list,
            pty_host::gate_decide,
            pty_host::gate_push_edit,
            pty_host::gate_push_retry,
            pty_host::plan_propose,
            pty_host::plan_get,
            pty_host::plan_list,
            pty_host::plan_decide,
            pty_host::plan_cancel,
            pty_host::role_save,
            pty_host::role_list,
            pty_host::role_delete,
            pty_host::workflow_save,
            pty_host::workflow_nodes,
            pty_host::workflow_get,
            pty_host::workflow_list,
            pty_host::wfrun_delete,
            pty_host::workflow_delete,
            pty_host::workflow_export,
            pty_host::workflow_import,
            pty_host::extension_install,
            pty_host::extension_list,
            pty_host::extension_remove,
            pty_host::extension_panel,
            pty_host::api_token_create,
            pty_host::api_token_list,
            pty_host::phone_status,
            pty_host::phone_pair,
            pty_host::phone_enable,
            pty_host::phone_profile_get,
            pty_host::phone_profile_set,
            pty_host::phone_revoke,
            pty_host::desktop_status,
            pty_host::desktop_key_change,
            pty_host::events_page,
            pty_host::host_item_create,
            pty_host::host_item_get,
            pty_host::host_item_list,
            pty_host::host_item_edit,
            pty_host::host_bot_cancel,
            pty_host::host_item_move,
            pty_host::host_item_close,
            pty_host::host_item_block,
            pty_host::host_item_link,
            pty_host::host_item_unlink,
            pty_host::host_item_board,
            pty_host::host_item_detail,
            pty_host::host_item_events,
            pty_host::host_column_rule_list,
            pty_host::host_column_rule_save,
            pty_host::host_column_rule_approve,
            pty_host::host_column_rule_disable,
            pty_host::host_column_rule_delete,
            pty_host::host_agent_activity,
            pty_host::host_check_list,
            pty_host::host_check_save,
            pty_host::host_check_run,
            pty_host::host_check_stop,
            pty_host::host_check_results,
            pty_host::host_check_get,
            pty_host::host_check_unmet,
            pty_host::host_workflow_look,
            pty_host::host_workflow_put,
            pty_host::host_place_list,
            pty_host::host_place_limit,
            pty_host::host_place_cancel,
            pty_host::host_wfrun_nodes,
            pty_host::host_wfrun_node_text,
            pty_host::host_wfrun_compare,
            pty_host::host_transcript_get,
            pty_host::host_transcript_keep,
            pty_host::host_agent_def_list,
            pty_host::host_agent_def_save,
            pty_host::host_agent_def_move,
            pty_host::host_team_list,
            pty_host::host_team_save,
            pty_host::host_team_delete,
            pty_host::host_department_list,
            pty_host::host_department_save,
            pty_host::host_department_delete,
            pty_host::host_workflow_use_list,
            pty_host::host_workflow_use_save,
            pty_host::host_workflow_use_delete,
            pty_host::repo_main_worktree,
            pty_host::repo_id_of_folder,
            pty_host::host_audit_list,
            pty_host::host_audit_verify,
            pty_host::sandbox_get,
            pty_host::sandbox_set,
            pty_host::automatic_get,
            pty_host::automatic_stop,
            pty_host::automatic_rearm,
            pty_host::secret_store,
            pty_host::phone_web_status,
            pty_host::phone_web_enable,
            pty_host::phone_web_pair,
            pty_host::phone_web_set,
            pty_host::phone_web_unlock,
            pty_host::phone_web_revoke,
            pty_host::api_token_revoke,
            pty_host::api_request_list,
            pty_host::api_request_get,
            pty_host::api_request_approve,
            pty_host::api_request_reject,
            pty_host::hosts_connected,
            pty_host::host_monitor_list,
            pty_host::host_monitor_save,
            pty_host::host_monitor_delete,
            pty_host::host_monitor_run,
            pty_host::host_monitor_test,
            pty_host::host_monitor_rule_approve,
            pty_host::host_monitor_webhook_secret,
            pty_host::host_review_read,
            pty_host::host_review_diff,
            pty_host::host_review_pr_create,
            pty_host::host_monitor_secret_push,
            extensions::extension_read,
            extensions::extension_clone,
            extensions::extension_plugins,
            pty_host::framework_import,
            pty_host::wfrun_start,
            pty_host::wfrun_get,
            pty_host::wfrun_list,
            pty_host::wfrun_cancel,
            pty_host::wfrun_resume,
            pty_host::eval_stats,
            pty_host::host_load,
            pty_host::note_list,
            pty_host::note_add,
            pty_host::note_update,
            pty_host::note_delete,
            pty_host::wfrun_stage_done,
            pty_host::execution_start,
            pty_host::execution_run,
            pty_host::runtime_list,
            pty_host::execution_cancel,
            config::load_config,
            config::save_config,
            state::recent_repos,
            state::add_recent_repo,
            state::remove_recent_repo,
            state::load_session,
            state::save_session,
        state::save_clipboard_image,
            state::save_picture,
            git::repo_root,
            git::worktree_list,
            git::worktree_add,
            git::branch_rename,
            git::worktree_check,
            git::worktree_remove,
            git::worktree_apply,
            git::worktree_status,
            git::worktree_changes,
            git::git_refresh,
            git::file_diff,
            git::file_read,
            git::worktree_files,
            git::worktree_diffstat,
            git::worktree_run_check,
            git::repo_scripts,
            accounts::claude_accounts,
            library::library_list,
            library::gates_load,
            library::gates_save,
            library::framework_load,
            library::framework_save,
            library::framework_set_aside,
            library::framework_export,
            library::framework_import_read,
            jobs::runs_dir,
            jobs::assign_load,
            jobs::assign_save,
            library::skills_dir,
            library::skill_body,
            library::skill_import,
            jobs::job_write_script,
            jobs::jobs_load,
            jobs::jobs_save,
            accounts::account_add,
            remote_hosts::remote_hosts,
            remote_hosts::remote_host_save,
            remote_hosts::remote_host_delete,
            remote_hosts::remote_host_probe,
            quota::account_quotas,
            agents::agent_status,
            lang::set_lang,
            agents::keep_awake,
            dock::set_dock_icon,
            agents::session_search,
            agents::past_sessions_in,
            git::worktree_disk,
            git::git_stage,
            git::git_unstage,
            git::git_discard,
            git::git_commit,
            git::git_push,
            git::git_branches,
            git::git_switch,
            git::git_merge,
            git::git_merge_abort,
            git::git_fetch,
            git::git_remote_branches,
            git::branch_sync,
            git::git_pull,
            git::git_branch_create,
            git::git_branch_unmerged,
            git::git_branch_delete,
            git::git_resolve,
            git::git_merge_continue,
            git::git_write_resolved,
            git::git_log,
            git::git_commit_detail,
            git::git_commit_diff,
            git::git_revert,
            git::git_blame,
            git::git_compare,
            git::git_compare_diff,
            git::git_rebase_commits,
            git::git_rebase,
            git::git_rebase_continue,
            git::git_rebase_skip,
            git::git_rebase_abort,
            git::git_checkout_remote,
            git::git_delete_remote_branch,
            git::git_push_force,
            git::git_tags,
            git::git_tag_create,
            git::git_tag_push,
            git::git_tag_delete,
            git::git_stash_list,
            git::git_stash_push,
            git::git_stash_files,
            git::git_stash_diff,
            git::git_stash_apply,
            git::git_stash_drop,
            git::git_stage_hunk,
            shell::shell_info,
            shell::system_memory,
            shell::tab_usage,
            usage::usage_query,
            activity::session_activity,
            activity::listening_ports,
            browser::browser_show,
            phone_sim::phone_sim_show,
            phone_sim::phone_sim_hide,
            phone_sim::phone_sim_close,
            browser::browser_navigate,
            browser::browser_url,
            browser::browser_bounds,
            browser::browser_hide,
            browser::browser_close,
            browser::browser_last_crash,
            browser::browser_go,
            activity::background_sessions,
            activity::session_digest,
            activity::session_messages,
            activity::task_stop,
            activity::background_session_stop,
            claude::ask_claude,
            bot::bot_ask,
            bot::bot_state,
            claude::cancel_claude,
            claude::claude_version,
            claude_admin::claude_admin,
            claude_admin::claude_mcp_user_names,
            monitor::monitor_exec,
            tailscale::tailscale_status,
            device_import::device_profiles,
            device_import::device_import,
            monitor::secret_set,
            monitor::secret_exists,
            monitor::secret_delete,
            monitor::tool_status,
            monitor::monitors_load,
            monitor::monitors_save,
        ]))
        .build(context())
        .expect("error while building ikeTerm")
        .run(|app, event| {
            match event {
                // The last window closing (Windows, Linux): the same question as ⌘Q. `app.exit` carries a code and passes.
                tauri::RunEvent::ExitRequested { api, code: None, .. } => {
                    api.prevent_exit();
                    pty_host::request_quit(app);
                }
                tauri::RunEvent::Exit => {
                    pty_host::on_exit(&tauri::Manager::state::<pty_host::HostLink>(app), &config::quit_action(app));
                    browser::clear_marker_on_exit(app);
                }
                _ => {}
            }
        });
}

#[cfg(test)]
mod dependency_tests {
    /// RUSTSEC-2026-0650: `serde_json` stays at a version that refuses this.
    #[test]
    fn a_raw_value_inside_another_is_refused() {
        const RAW: &str = "$serde_json::private::RawValue";
        let one = serde_json::json!({ RAW: "1" }).to_string();
        let two = serde_json::json!({ RAW: one }).to_string();
        assert!(serde_json::from_str::<serde_json::Value>(&one).is_ok());
        assert!(serde_json::from_str::<serde_json::Value>(&two).is_err());
    }
}

#[cfg(test)]
mod reap_word_tests {
    use super::*;

    #[test]
    fn both_command_lines_take_the_word_and_refuse_it_from_anyone() {
        let word = host::runtime::claude::REAP_RUN.to_string();
        assert_eq!(host_cli(vec![word.clone(), "999999".into()]), 2);
        #[cfg(feature = "gui")]
        for rest in [vec![], vec!["x".to_string()], vec!["999999".to_string()]] {
            let args = [vec!["ikeTerm".to_string(), word.clone()], rest].concat();
            assert_eq!(cli_with(&args), Some(2), "the app starts no window for it");
        }
    }
}

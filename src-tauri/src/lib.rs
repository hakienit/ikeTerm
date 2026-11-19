mod accounts;
mod activity;
mod agents;
mod browser;
mod claude;
mod config;
mod dock;
mod git;
mod lang;
mod monitor;
mod device_import;
mod platform;
mod player;
mod pty;
mod quota;
mod shell;
mod state;
mod usage;

use pty::PtyState;
use tauri::menu::{Menu, PredefinedMenuItem, Submenu};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(PtyState::default())
        .manage(claude::AskState::default())
        .manage(usage::UsageState::default())
        .manage(quota::QuotaCache::default())
        .setup(|app| {
            // Replaces the default menu, whose Close Window item would take Cmd+W from the tabs.
            let handle = app.handle();
            let app_menu = Submenu::with_items(
                handle,
                "ikeTerm",
                true,
                &[&PredefinedMenuItem::quit(handle, None)?],
            )?;
            // macOS fires the webview's paste event only through an Edit > Paste item. Without it Cmd+V does nothing.
            let edit_menu = Submenu::with_items(handle, "Edit", true, &[&PredefinedMenuItem::paste(handle, None)?])?;
            handle.set_menu(Menu::with_items(handle, &[&app_menu, &edit_menu])?)?;
            // Resolve PATH in the background so the first tab does not wait for the login shell.
            std::thread::spawn(pty::login_path);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            player::player_origin,
            agents::session_trash,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            config::load_config,
            config::save_config,
            state::recent_repos,
            state::add_recent_repo,
            state::remove_recent_repo,
            state::load_session,
            state::save_session,
        state::save_clipboard_image,
            git::repo_root,
            git::worktree_list,
            git::worktree_add,
            git::branch_rename,
            git::worktree_check,
            git::worktree_remove,
            git::worktree_apply,
            git::worktree_status,
            git::worktree_changes,
            git::file_diff,
            git::file_read,
            git::worktree_files,
            git::worktree_diffstat,
            git::worktree_run_check,
            git::repo_scripts,
            accounts::claude_accounts,
            accounts::account_add,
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
            git::git_pull,
            git::git_stage_hunk,
            shell::shell_info,
            shell::system_memory,
            shell::tab_usage,
            usage::usage_query,
            activity::session_activity,
            activity::listening_ports,
            browser::browser_show,
            browser::browser_navigate,
            browser::browser_url,
            browser::browser_bounds,
            browser::browser_hide,
            browser::browser_close,
            browser::browser_go,
            activity::background_sessions,
            activity::session_digest,
            activity::task_stop,
            activity::background_session_stop,
            claude::ask_claude,
            claude::cancel_claude,
            claude::claude_version,
            monitor::monitor_exec,
            device_import::device_profiles,
            device_import::device_import,
            monitor::secret_set,
            monitor::secret_exists,
            monitor::secret_delete,
            monitor::tool_status,
            monitor::monitors_load,
            monitor::monitors_save,
        ])
        .run(tauri::generate_context!())
        .expect("error while running ikeTerm");
}

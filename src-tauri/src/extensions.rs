//! Reading an extension on this machine (Phase 6, G1; docs/p6-extensions-spec.md section 6.1): its manifest and the workflow bundles it
//! names, from a folder or a shallow git clone. Nothing is installed here: the page shows the permissions, and the user's approval sends
//! `extension.install` to a host. A path in the manifest never reads outside the extension's folder.
use crate::fetch::{run_capped, MAX_OUTPUT};
use crate::git::hardened;
use crate::host::workflow::validate_manifest;
use crate::host_proto::{ExtManifest, WorkflowBundle};
use crate::lang::tr;
use serde::Serialize;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use tauri::AppHandle;

const MANIFEST: &str = "iketerm-extension.json";
const FILE_MAX: u64 = 1024 * 1024;
/// The time one git step of an install from a URL may take, the person's sign-in included.
const CLONE_SECS: u64 = 300;

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ExtPackage {
    pub manifest: ExtManifest,
    pub bundles: Vec<WorkflowBundle>,
    /// The reactions module (G3), base64, as `extension.install` takes it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub module: Option<String>,
}

fn read_small(path: &Path) -> Result<String, String> {
    let size = std::fs::metadata(path).map_err(|e| format!("{}: {e}", path.display()))?.len();
    if size > FILE_MAX {
        return Err(format!("{} is bigger than 1 MiB", path.display()));
    }
    let text = std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
    not_a_pointer(path, text.as_bytes())?;
    Ok(text)
}

/// No filter runs on a clone, so a file kept in Git LFS arrives as its pointer: said here, not installed as the file.
fn not_a_pointer(path: &Path, content: &[u8]) -> Result<(), String> {
    if !crate::git::lfs::is_pointer(content, content.len() as u64) {
        return Ok(());
    }
    let name = path.file_name().unwrap_or(path.as_os_str()).to_string_lossy();
    Err(tr(format!("{name} được lưu bằng Git LFS; ikeTerm không tải file LFS"), format!("{name} is kept in Git LFS; ikeTerm does not download LFS files")))
}

/// A path the manifest names, inside `root` (already canonical) once links are followed.
fn inside(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let p = Path::new(rel);
    if rel.is_empty() || !p.components().all(|c| matches!(c, Component::Normal(_))) {
        return Err(format!("{rel} is not a path inside the extension"));
    }
    let full = root.join(p).canonicalize().map_err(|e| format!("{rel}: {e}"))?;
    if !full.starts_with(root) {
        return Err(format!("{rel} leads outside the extension"));
    }
    Ok(full)
}

pub fn read(dir: &Path) -> Result<ExtPackage, String> {
    let root = dir.canonicalize().map_err(|e| format!("{}: {e}", dir.display()))?;
    // the manifest stays inside the folder too
    let manifest: ExtManifest = serde_json::from_str(&read_small(&inside(&root, MANIFEST)?)?).map_err(|e| format!("{MANIFEST}: {e}"))?;
    validate_manifest(&manifest)?;
    let bundles = manifest
        .contributes
        .workflows
        .iter()
        .map(|rel| serde_json::from_str::<WorkflowBundle>(&read_small(&inside(&root, rel)?)?).map_err(|e| format!("{rel}: {e}")))
        .collect::<Result<Vec<_>, _>>()?;
    let module = match &manifest.contributes.reactions {
        None => None,
        Some(r) => {
            let path = inside(&root, &r.module)?;
            let size = std::fs::metadata(&path).map_err(|e| format!("{}: {e}", r.module))?.len();
            if size > crate::host::workflow::MODULE_MAX as u64 {
                return Err(format!("{} is bigger than {} KiB", r.module, crate::host::workflow::MODULE_MAX / 1024));
            }
            let bytes = std::fs::read(&path).map_err(|e| format!("{}: {e}", r.module))?;
            not_a_pointer(&path, &bytes)?;
            Some(base64::Engine::encode(&base64::engine::general_purpose::STANDARD, bytes))
        }
    };
    Ok(ExtPackage { manifest, bundles, module })
}

/// A git URL that is a remote and never an option to git.
fn git_url(url: &str) -> bool {
    (url.starts_with("https://") || url.starts_with("ssh://") || url.starts_with("git@"))
        && url.len() <= 500
        && !url.chars().any(|c| c.is_whitespace() || c.is_control())
        && crate::host::workflow::source_without_secret(url)
}

#[tauri::command(async)]
pub fn extension_read(path: String) -> Result<ExtPackage, String> {
    read(Path::new(&path))
}

/// git for the person who pressed Install: from the cleaned `PATH`, without what steers git (their askpass, ssh and credential helper
/// stay), and with no terminal to ask at.
fn own_git() -> Result<Command, String> {
    let mut cmd = hardened::own_program("git")?;
    for (name, _) in std::env::vars_os() {
        if hardened::steers_the_app(&name.to_string_lossy()) {
            cmd.env_remove(&name);
        }
    }
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    Ok(cmd)
}

/// The clone alone, with `settings` before the command's name: it writes no file of the repository.
fn clone_command(url: &str, to: &Path, settings: &[&str]) -> Result<Command, String> {
    let mut cmd = own_git()?;
    cmd.args(settings).args(["clone", "--quiet", "--depth", "1", "--no-checkout", "--", url]).arg(to);
    Ok(cmd)
}

/// The last commit of `url` in the new folder `to`, under the settings of the app's other git (`git::hardened`): no hook, no filter, no
/// submodule, https and ssh only, and a time limit for each step. `data`: the app's data folder. `extra`: what a test adds to the clone.
fn fetch_into(data: &Path, url: &str, to: &Path, extra: &[&str]) -> Result<(), String> {
    // git runs in an empty folder of the app's own, so that no repository's config around the app is read
    let empty = hardened::hooks_dir(data)?;
    let hooks = format!("core.hooksPath={}", hardened::no_hooks_file(data)?.display());
    let fixed = hardened::fixed(&hooks);
    let limit = Duration::from_secs(CLONE_SECS);
    let run = |mut cmd: Command| {
        cmd.current_dir(&empty);
        let out = run_capped(cmd, None, limit)?;
        if out.code.is_none() {
            let minutes = CLONE_SECS / 60;
            return Err(tr(
                format!("git clone chưa xong sau {minutes} phút nên đã dừng. Bạn tự clone repo này rồi chọn thư mục của nó."),
                format!("git clone was not done after {minutes} minutes and was stopped. Clone the repo yourself, then choose its folder."),
            ));
        }
        // both steps are the clone to the person who pressed Install
        hardened::ok_within("git clone", out, MAX_OUTPUT)
    };
    run(clone_command(url, to, &[fixed.as_slice(), extra].concat())?)?;

    // the files come in a second step, so that a filter the new repository's own settings name is seen and switched off too
    let there = |args: &[&str], env: &[(String, String)]| -> Result<Command, String> {
        let mut cmd = own_git()?;
        cmd.current_dir(&empty).arg("-C").arg(to).args(&fixed).args(args).envs(env.iter().map(|(k, v)| (k, v)));
        Ok(cmd)
    };
    let off = hardened::filters_off(|probe| run_capped(there(&["config", "--list", "--name-only", "-z"], probe)?, None, limit))?;
    run(there(&["reset", "--quiet", "--hard"], &off)?)?;
    Ok(())
}

/// Clones `url` (depth 1, no prompt for a password) into a new folder under the data folder, reads the extension there, and deletes the
/// clone: what is installed is what the page showed, sent to the host.
#[tauri::command(async)]
pub fn extension_clone(app: AppHandle, url: String) -> Result<ExtPackage, String> {
    if !crate::host::workflow::source_without_secret(&url) {
        return Err("the URL holds a password or token: use one without it (git asks your credential helper)".into());
    }
    if !git_url(&url) {
        return Err("a git URL starts with https://, ssh:// or git@".into());
    }
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    let data = crate::state::data_dir(&app)?;
    let to = data.join("extensions-src").join(format!("x{nanos:x}"));
    std::fs::create_dir_all(to.parent().unwrap_or(&to)).map_err(|e| e.to_string())?;
    let read = fetch_into(&data, &url, &to, &[]).and_then(|()| read(&to));
    let _ = std::fs::remove_dir_all(&to);
    read
}

/// A Claude Code plugin of the active account that is an extension too (it has `iketerm-extension.json`).
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExtPlugin {
    pub id: String,
    pub version: String,
    pub path: String,
}

/// The installed plugins (`plugins/installed_plugins.json` of a Claude config folder) that carry an extension manifest.
pub fn plugins_in(claude_dir: &Path) -> Vec<ExtPlugin> {
    let Ok(text) = read_small(&claude_dir.join("plugins").join("installed_plugins.json")) else { return vec![] };
    let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) else { return vec![] };
    let mut out = vec![];
    for (id, installs) in v["plugins"].as_object().into_iter().flatten() {
        for i in installs.as_array().into_iter().flatten() {
            let Some(path) = i["installPath"].as_str() else { continue };
            if Path::new(path).join(MANIFEST).is_file() {
                out.push(ExtPlugin { id: id.clone(), version: i["version"].as_str().unwrap_or("").to_string(), path: path.to_string() });
            }
        }
    }
    out
}

#[tauri::command(async)]
pub fn extension_plugins(app: AppHandle) -> Result<Vec<ExtPlugin>, String> {
    Ok(plugins_in(&crate::activity::active_claude_dir(&app)?.0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_extension_folder_is_read_and_paths_stay_inside_it() {
        let d = std::env::temp_dir().join(format!("iketerm-ext-read-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("ext/workflows")).unwrap();
        let manifest = |path: &str| {
            format!(r#"{{"schema":1,"id":"acme.x","name":"X","version":"1.0.0","contributes":{{"workflows":["{path}"]}},"permissions":{{"level":"read"}}}}"#)
        };
        let bundle = r#"{"version":2,"workflow":{"id":"wf-1","name":"Ship","stages":[]},"roles":[]}"#;
        std::fs::write(d.join("ext/workflows/a.json"), bundle).unwrap();
        std::fs::write(d.join("outside.json"), bundle).unwrap();
        std::fs::write(d.join("ext").join(MANIFEST), manifest("workflows/a.json")).unwrap();
        let p = read(&d.join("ext")).unwrap();
        assert_eq!((p.manifest.id.as_str(), p.bundles.len(), p.bundles[0].workflow.name.as_str()), ("acme.x", 1, "Ship"));
        for bad in ["../outside.json", "/etc/hosts", "workflows/../../outside.json"] {
            std::fs::write(d.join("ext").join(MANIFEST), manifest(bad)).unwrap();
            assert!(read(&d.join("ext")).is_err(), "{bad} should be refused");
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(d.join("outside.json"), d.join("ext/workflows/link.json")).unwrap();
            std::fs::write(d.join("ext").join(MANIFEST), manifest("workflows/link.json")).unwrap();
            assert!(read(&d.join("ext")).unwrap_err().contains("outside"), "a link out of the folder is refused");
        }
        // the reactions module is read too, base64, and stays inside the folder as well
        let reacting = |module: &str| {
            format!(r#"{{"schema":1,"id":"acme.x","name":"X","version":"1.0.0","contributes":{{"reactions":{{"module":"{module}","on":["wfrun.done"]}}}},"permissions":{{"level":"read"}}}}"#)
        };
        std::fs::write(d.join("ext/r.wasm"), b"\0asm").unwrap();
        std::fs::write(d.join("ext").join(MANIFEST), reacting("r.wasm")).unwrap();
        assert_eq!(read(&d.join("ext")).unwrap().module.as_deref(), Some("AGFzbQ=="));
        std::fs::write(d.join("ext").join(MANIFEST), reacting("../outside.json")).unwrap();
        assert!(read(&d.join("ext")).is_err());
        assert!(!git_url("-uhttps://x") && !git_url("file:///etc") && !git_url("https://a b") && git_url("https://github.com/acme/x.git"));
        assert!(!git_url("https://u:token@github.com/acme/x.git"), "a token is never kept as the source");
        // the installed plugins that are extensions too
        let claude = d.join("claude");
        std::fs::create_dir_all(claude.join("plugins")).unwrap();
        let other = d.join("plain-plugin");
        std::fs::create_dir_all(&other).unwrap();
        let installed = serde_json::json!({ "version": 2, "plugins": {
            "acme@market": [{ "scope": "user", "installPath": d.join("ext").to_string_lossy(), "version": "1.0.0" }],
            "plain@market": [{ "scope": "user", "installPath": other.to_string_lossy(), "version": "2.0.0" }],
        }});
        std::fs::write(claude.join("plugins/installed_plugins.json"), installed.to_string()).unwrap();
        assert_eq!(plugins_in(&claude), vec![ExtPlugin { id: "acme@market".into(), version: "1.0.0".into(), path: d.join("ext").to_string_lossy().into() }]);
        assert!(plugins_in(&d.join("nowhere")).is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn a_clone_is_started_from_the_cleaned_path() {
        let bin = std::env::temp_dir().join(format!("iketerm-own-ext-{}", std::process::id()));
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::write(bin.join("git"), "").unwrap();
        std::fs::set_permissions(bin.join("git"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        let login = format!(".:tools:{}:/usr/bin", bin.display());
        let cmd = crate::pty::test_login::with(login, || super::clone_command("https://example.com/x.git", std::path::Path::new("x"), &[])).unwrap();
        assert_eq!(cmd.get_program(), bin.join("git"));
        let path = cmd.get_envs().find(|(name, _)| *name == "PATH").and_then(|(_, value)| value).unwrap();
        assert_eq!(path.to_string_lossy(), format!("{}:/usr/bin", bin.display()));
        std::fs::remove_dir_all(&bin).unwrap();
        // none there: an error, and nothing else is started in its place
        let none = crate::pty::test_login::with("/no/such/folder".into(), || super::clone_command("https://example.com/x.git", std::path::Path::new("x"), &[]));
        assert!(none.is_err());
    }

    /// A repository on this machine for the tests, and the settings that make `AT` lead to it.
    struct Source {
        root: PathBuf,
        url: String,
    }

    const AT: &str = "https://example.invalid/acme/x.git";

    /// Runs git as the maker of a fixture: none of the machine's own settings.
    fn git(dir: &Path, args: &[&str]) {
        let out = std::process::Command::new("git")
            .current_dir(dir)
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .args(["-c", "user.name=t", "-c", "user.email=t@t.invalid", "-c", "commit.gpgsign=false", "-c", "protocol.file.allow=always"])
            .args(args)
            .output()
            .unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    }

    /// A path as git and its shell read it on every system.
    fn slashed(p: &Path) -> String {
        p.to_string_lossy().replace('\\', "/")
    }

    fn file_url(p: &Path) -> String {
        format!("file:///{}", slashed(p).trim_start_matches('/'))
    }

    /// `files` committed in a new repository `name` under `root`.
    fn repository(root: &Path, name: &str, files: &[(&str, &str)]) -> PathBuf {
        let at = root.join(name);
        std::fs::create_dir_all(&at).unwrap();
        git(&at, &["init", "-q"]);
        for (file, text) in files {
            std::fs::create_dir_all(at.join(file).parent().unwrap()).unwrap();
            std::fs::write(at.join(file), text).unwrap();
        }
        git(&at, &["add", "-A"]);
        git(&at, &["commit", "-q", "-m", "first"]);
        at
    }

    fn source(name: &str, files: &[(&str, &str)]) -> Source {
        let root = std::env::temp_dir().join(format!("iketerm-ext-clone-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let url = file_url(&repository(&root, "src", files));
        Source { root, url }
    }

    fn manifest_of(contributes: &str) -> String {
        format!(r#"{{"schema":1,"id":"acme.x","name":"X","version":"1.0.0","contributes":{{{contributes}}},"permissions":{{"level":"read"}}}}"#)
    }

    #[test]
    fn a_clone_runs_no_hook_or_filter_and_takes_no_submodule() {
        let bundle = r#"{"version":2,"workflow":{"id":"wf-1","name":"Ship","stages":[]},"roles":[]}"#;
        let s = source("programs", &[(MANIFEST, &manifest_of(r#""workflows":["a.json"]"#)), ("a.json", bundle), (".gitattributes", "*.json filter=mark\n")]);
        let other = repository(&s.root, "other", &[("inner.txt", "inner")]);
        git(&s.root.join("src"), &["submodule", "add", "-q", &file_url(&other), "lib"]);
        git(&s.root.join("src"), &["commit", "-q", "-m", "second"]);
        // what a machine's template may give a new repository, each part leaving a mark
        let (hooked, filtered) = (s.root.join("hooked"), s.root.join("filtered"));
        let template = s.root.join("template");
        std::fs::create_dir_all(template.join("hooks")).unwrap();
        // one for a checkout, one for a written index, one for a changed ref
        for name in ["post-checkout", "post-index-change", "reference-transaction"] {
            let hook = template.join("hooks").join(name);
            std::fs::write(&hook, format!("#!/bin/sh\n: > '{}'\n", slashed(&hooked))).unwrap();
            #[cfg(unix)]
            std::fs::set_permissions(&hook, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        }
        std::fs::write(template.join("config"), format!("[filter \"mark\"]\n\tclean = cat\n\tsmudge = \": > '{}'; cat\"\n\trequired = true\n", slashed(&filtered))).unwrap();

        let to = s.root.join("to");
        let with_template = format!("init.templateDir={}", slashed(&template));
        let lead = format!("url.{}.insteadOf={AT}", s.url);
        fetch_into(&s.root.join("data"), AT, &to, &["-c", &with_template, "-c", &lead, "-c", "protocol.file.allow=always"]).unwrap();

        assert_eq!(read(&to).unwrap().bundles[0].workflow.name, "Ship");
        assert!(!hooked.exists() && !filtered.exists(), "hook ran: {}, filter ran: {}", hooked.exists(), filtered.exists());
        assert!(!to.join("lib/inner.txt").exists(), "a submodule was taken");
        // the control: the marks can be made in this folder
        std::fs::remove_file(to.join("a.json")).unwrap();
        git(&to, &["checkout", "-q", "--", "a.json"]);
        git(&to, &["checkout", "-q", "-f"]);
        assert!(hooked.exists() && filtered.exists(), "hook ran: {}, filter ran: {}", hooked.exists(), filtered.exists());
        let _ = std::fs::remove_dir_all(&s.root);
    }

    #[test]
    fn a_clone_the_settings_refuse_says_why() {
        let s = source("refused", &[(MANIFEST, &manifest_of(""))]);
        let lead = format!("url.{}.insteadOf={AT}", s.url);
        let said = fetch_into(&s.root.join("data"), AT, &s.root.join("to"), &["-c", &lead]).unwrap_err();
        assert!(said.contains("'file'"), "{said}");
        assert!(!s.root.join("to").exists());
        let _ = std::fs::remove_dir_all(&s.root);
    }

    #[cfg(unix)]
    #[test]
    fn a_manifest_that_is_a_link_out_of_the_folder_is_refused() {
        let d = std::env::temp_dir().join(format!("iketerm-ext-manifest-link-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("ext")).unwrap();
        std::fs::write(d.join("real.json"), manifest_of("")).unwrap();
        std::os::unix::fs::symlink(d.join("real.json"), d.join("ext").join(MANIFEST)).unwrap();
        let said = read(&d.join("ext")).unwrap_err();
        assert!(said.contains("outside"), "{said}");
        // the same manifest as a file of the folder is read
        std::fs::remove_file(d.join("ext").join(MANIFEST)).unwrap();
        std::fs::rename(d.join("real.json"), d.join("ext").join(MANIFEST)).unwrap();
        assert!(read(&d.join("ext")).is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_file_kept_in_git_lfs_is_named_and_not_read_as_the_file() {
        let pointer = format!("version https://git-lfs.github.com/spec/v1\noid sha256:{}\nsize 12\n", "a".repeat(64));
        let reacting = manifest_of(r#""reactions":{"module":"r.wasm","on":["wfrun.done"]}"#);
        let s = source("lfs", &[(MANIFEST, &reacting), ("r.wasm", &pointer)]);
        let said = read(&s.root.join("src")).unwrap_err();
        assert!(said.contains("r.wasm") && said.contains("LFS"), "{said}");
        std::fs::write(s.root.join("src").join(MANIFEST), &pointer).unwrap();
        let said = read(&s.root.join("src")).unwrap_err();
        assert!(said.contains(MANIFEST) && said.contains("LFS"), "{said}");
        let _ = std::fs::remove_dir_all(&s.root);
    }

    #[test]
    fn a_clone_keeps_the_persons_own_sign_in() {
        let cmd = own_git().unwrap();
        let envs: Vec<_> = cmd.get_envs().collect();
        assert!(envs.iter().any(|(k, v)| *k == "GIT_TERMINAL_PROMPT" && v.is_some_and(|v| v == "0")), "{envs:?}");
        for kept in ["GIT_ASKPASS", "SSH_ASKPASS", "SSH_ASKPASS_REQUIRE", "GCM_INTERACTIVE", "GIT_SSH", "GIT_SSH_COMMAND", "SSH_AUTH_SOCK"] {
            assert!(envs.iter().all(|(k, _)| *k != kept), "{kept} is changed");
        }
        let settings = hardened::fixed("core.hooksPath=x");
        assert!(!settings.iter().any(|s| s.starts_with("core.sshCommand") || s.starts_with("credential.")), "{settings:?}");
    }
}

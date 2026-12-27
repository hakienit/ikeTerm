//! Reading an extension on this machine (Phase 6, G1; docs/p6-extensions-spec.md section 6.1): its manifest and the workflow bundles it
//! names, from a folder or a shallow git clone. Nothing is installed here: the page shows the permissions, and the user's approval sends
//! `extension.install` to a host. A path in the manifest never reads outside the extension's folder.
use crate::host::workflow::validate_manifest;
use crate::host_proto::{ExtManifest, WorkflowBundle};
use serde::Serialize;
use std::path::{Component, Path, PathBuf};
use tauri::AppHandle;

const MANIFEST: &str = "iketerm-extension.json";
const FILE_MAX: u64 = 1024 * 1024;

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
    std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))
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
    let manifest: ExtManifest = serde_json::from_str(&read_small(&root.join(MANIFEST))?).map_err(|e| format!("{MANIFEST}: {e}"))?;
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

fn clone_command(url: &str, to: &Path) -> Result<std::process::Command, String> {
    let mut cmd = crate::git::hardened::own_program("git")?;
    cmd.args(["clone", "--depth", "1", "--", url]).arg(to).env("GIT_TERMINAL_PROMPT", "0").stdin(std::process::Stdio::null());
    Ok(cmd)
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
    let to = crate::state::data_dir(&app)?.join("extensions-src").join(format!("x{nanos:x}"));
    std::fs::create_dir_all(to.parent().unwrap_or(&to)).map_err(|e| e.to_string())?;
    let mut cmd = clone_command(&url, &to)?;
    // ponytail: no timeout on the clone; a hung remote holds this command until git gives up
    let out = cmd.output().map_err(|e| format!("git: {e}"));
    let read = out.and_then(|o| {
        if o.status.success() {
            read(&to)
        } else {
            Err(String::from_utf8_lossy(&o.stderr).lines().last().unwrap_or("git clone failed").to_string())
        }
    });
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
        let cmd = crate::pty::test_login::with(login, || super::clone_command("https://example.com/x.git", std::path::Path::new("x"))).unwrap();
        assert_eq!(cmd.get_program(), bin.join("git"));
        let path = cmd.get_envs().find(|(name, _)| *name == "PATH").and_then(|(_, value)| value).unwrap();
        assert_eq!(path.to_string_lossy(), format!("{}:/usr/bin", bin.display()));
        std::fs::remove_dir_all(&bin).unwrap();
        // none there: an error, and nothing else is started in its place
        let none = crate::pty::test_login::with("/no/such/folder".into(), || super::clone_command("https://example.com/x.git", std::path::Path::new("x")));
        assert!(none.is_err());
    }
}

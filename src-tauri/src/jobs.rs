//! Jobs of ikeTerm's own workflows. A stage's Workflow script is written under ikeTerm's data folder
//! (`runs/<job>/stage-<n>.js`), never into a repo, and the prompt names its path so the user can read it before sending.
//! The jobs themselves are kept as the page wrote them.

use std::fs;
use std::path::{Path, PathBuf};

use tauri::AppHandle;

use crate::state::{data_dir, write_atomic};

/// A job id is made of lowercase letters and digits only: it becomes a folder name.
fn valid_job(id: &str) -> bool {
    !id.is_empty() && id.len() <= 32 && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
}

fn script_path(runs: &Path, job: &str, stage: u32) -> Result<PathBuf, String> {
    if !valid_job(job) || !(1..=99).contains(&stage) {
        return Err(crate::lang::tr("Job hoặc giai đoạn không hợp lệ.", "Invalid job or stage."));
    }
    Ok(runs.join(job).join(format!("stage-{stage}.js")))
}

/// Writes the script of one stage and returns its absolute path. A stage run again overwrites its file.
fn write_script(runs: &Path, job: &str, stage: u32, source: &str) -> Result<String, String> {
    let path = script_path(runs, job, stage)?;
    fs::create_dir_all(path.parent().ok_or("no folder")?).map_err(|e| e.to_string())?;
    write_atomic(&path, source)?;
    Ok(path.display().to_string())
}

/// Where scripts go: the `runs` folder of ikeTerm's data. The page shows the exact path in the prompt it will send.
#[tauri::command(async)]
pub fn runs_dir(app: AppHandle) -> Result<String, String> {
    Ok(data_dir(&app)?.join("runs").display().to_string())
}

#[tauri::command(async)]
pub fn job_write_script(app: AppHandle, job: String, stage: u32, source: String) -> Result<String, String> {
    write_script(&data_dir(&app)?.join("runs"), &job, stage, &source)
}

#[tauri::command(async)]
pub fn jobs_load(app: AppHandle) -> Result<Option<String>, String> {
    Ok(fs::read_to_string(data_dir(&app)?.join("jobs.json")).ok())
}

// Sync on purpose, like monitors_save: writes keep their order.
#[tauri::command]
pub fn jobs_save(app: AppHandle, json: String) -> Result<(), String> {
    write_atomic(&data_dir(&app)?.join("jobs.json"), &json)
}

/// Tickets given to agents (what was given, and the workflow last chosen for each repo), as the page wrote them. Kept in
/// ikeTerm's data folder, never in a repo.
#[tauri::command(async)]
pub fn assign_load(app: AppHandle) -> Result<Option<String>, String> {
    Ok(fs::read_to_string(data_dir(&app)?.join("assignments.json")).ok())
}

#[tauri::command]
pub fn assign_save(app: AppHandle, json: String) -> Result<(), String> {
    write_atomic(&data_dir(&app)?.join("assignments.json"), &json)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("iketerm-jobs-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_stage_script_is_written_under_the_runs_folder_and_a_rerun_replaces_it() {
        let runs = temp("write");
        let path = write_script(&runs, "a1b2c3", 2, "first").unwrap();
        assert_eq!(PathBuf::from(&path), runs.join("a1b2c3").join("stage-2.js"));
        assert_eq!(fs::read_to_string(&path).unwrap(), "first");
        write_script(&runs, "a1b2c3", 2, "second").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "second");
        // another stage and another job do not touch it
        write_script(&runs, "a1b2c3", 3, "x").unwrap();
        write_script(&runs, "zz9", 2, "y").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "second");
        let _ = fs::remove_dir_all(&runs);
    }

    #[test]
    fn a_job_id_or_stage_that_could_leave_the_runs_folder_is_refused() {
        let runs = temp("refuse");
        for bad in ["", "../x", "a/b", "A1", "a b", "a.b", "x".repeat(33).as_str()] {
            assert!(write_script(&runs, bad, 1, "x").is_err(), "{bad:?}");
        }
        assert!(write_script(&runs, "ok", 0, "x").is_err());
        assert!(write_script(&runs, "ok", 100, "x").is_err());
        assert!(fs::read_dir(&runs).unwrap().next().is_none(), "nothing was written");
        let _ = fs::remove_dir_all(&runs);
    }
}

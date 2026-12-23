//! The language of the texts this process makes: in the app, what the page says; in a host, what its Desktop last said
//! (docs/host-language-spec.md).
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

/// Where a host keeps the language its Desktop said, and the name it is written under first.
pub const FILE: &str = "host.lang";
pub const FILE_TMP: &str = "host.lang.tmp";

static ENGLISH: AtomicBool = AtomicBool::new(false);

#[cfg(test)]
thread_local!(static AS_IF: std::cell::Cell<Option<bool>> = const { std::cell::Cell::new(None) });

/// Runs `f` with the texts made on this thread in `lang`. No test sets the process's language: the others read it at the same time.
#[cfg(test)]
pub fn as_if<T>(lang: &str, f: impl FnOnce() -> T) -> T {
    struct Back(Option<bool>);
    impl Drop for Back {
        fn drop(&mut self) {
            AS_IF.set(self.0);
        }
    }
    let _back = Back(AS_IF.replace(Some(lang == "en")));
    f()
}

/// `lang`, when it is a language the app has.
pub fn known(lang: &str) -> Option<&'static str> {
    match lang {
        "vi" => Some("vi"),
        "en" => Some("en"),
        _ => None,
    }
}

fn english(lang: &str) -> bool {
    lang == "en"
}

/// The language kept in `dir`: a regular file that holds exactly one. A link is not followed and a pipe is not waited on.
pub fn read(dir: &Path) -> Option<&'static str> {
    use std::io::Read;
    let path = dir.join(FILE);
    if !std::fs::symlink_metadata(&path).ok()?.is_file() {
        return None;
    }
    let mut o = std::fs::OpenOptions::new();
    o.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.custom_flags(libc::O_NONBLOCK | libc::O_NOFOLLOW);
    }
    let mut text = String::new();
    // no more than a language and its newline, and one byte that says there is more
    o.open(&path).ok()?.take(4).read_to_string(&mut text).ok()?;
    known(text.strip_suffix('\n').unwrap_or(&text))
}

/// Makes the language kept in `dir` this process's. None kept: nothing changes, and a host starts in Vietnamese.
pub fn load(dir: &Path) {
    if let Some(lang) = read(dir) {
        ENGLISH.store(english(lang), Ordering::Relaxed);
    }
}

/// Writes `lang` into `dir`, unless it says it already: a new file and a rename, so a link at either name is never written through.
/// ponytail: on Windows the file takes the access rights of the data folder, as `host.uid` does; no `0600` there.
pub fn write(dir: &Path, lang: &'static str) -> Result<(), String> {
    use std::io::Write;
    if read(dir) == Some(lang) {
        return Ok(());
    }
    let tmp = dir.join(FILE_TMP);
    let _ = std::fs::remove_file(&tmp);
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    o.open(&tmp)
        .and_then(|mut f| {
            f.write_all(format!("{lang}\n").as_bytes())?;
            f.sync_all()
        })
        .and_then(|()| std::fs::rename(&tmp, dir.join(FILE)))
        .map_err(|e| tr(format!("Không ghi được ngôn ngữ của host: {e}"), format!("The host could not save its language: {e}")))
}

/// Writes it, then speaks it; one at a time, so the file and the process say the same. Only `language.set` calls this: it sets the
/// language of the whole process.
pub fn keep(dir: &Path, lang: &'static str) -> Result<(), String> {
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    write(dir, lang)?;
    ENGLISH.store(english(lang), Ordering::Relaxed);
    Ok(())
}

/// The UI sends its language at startup and on every change, so error messages match it: here and on each host.
#[cfg(feature = "gui")]
#[tauri::command]
pub fn set_lang(lang: String, link: tauri::State<crate::pty_host::HostLink>) {
    ENGLISH.store(english(&lang), Ordering::Relaxed);
    link.set_language(&lang);
}

/// The Vietnamese text, or the English one when the UI language is English.
pub fn tr(vi: impl Into<String>, en: impl Into<String>) -> String {
    #[cfg(test)]
    if let Some(en_here) = AS_IF.get() {
        return if en_here { en.into() } else { vi.into() };
    }
    if ENGLISH.load(Ordering::Relaxed) { en.into() } else { vi.into() }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("ikt-lang-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn a_folder_gives_back_the_language_written_to_it_and_nothing_else_is_one() {
        let d = dir("read");
        assert_eq!(read(&d), None, "no file");
        for lang in ["en", "vi", "en"] {
            write(&d, lang).unwrap();
            assert_eq!((read(&d), std::fs::read_to_string(d.join(FILE)).unwrap()), (Some(lang), format!("{lang}\n")));
        }
        assert!(!d.join(FILE_TMP).exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(d.join(FILE)).unwrap().permissions().mode() & 0o777, 0o600);
        }
        for other in ["", "\n", "ja\n", "EN\n", " en\n", "en\n\n", "english\n", "en; rm -rf ~\n"] {
            std::fs::write(d.join(FILE), other).unwrap();
            assert_eq!(read(&d), None, "{other:?}");
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_language_that_cannot_be_written_is_an_error_in_the_apps_language() {
        let d = dir("unwritable");
        std::fs::create_dir(d.join(FILE)).unwrap();
        assert_eq!(read(&d), None, "a folder is no language");
        for (lang, says) in [("vi", "Không ghi được ngôn ngữ của host"), ("en", "The host could not save its language")] {
            let why = as_if(lang, || write(&d, "en")).unwrap_err();
            assert!(why.starts_with(says), "{why}");
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    // a link needs a privilege on Windows; `read` and `write` look at the name the same way there
    #[cfg(unix)]
    #[test]
    fn a_link_at_either_name_is_neither_read_nor_written_through() {
        let d = dir("link");
        let other = d.join("other");
        std::fs::write(&other, "en\n").unwrap();
        std::os::unix::fs::symlink(&other, d.join(FILE)).unwrap();
        std::os::unix::fs::symlink(&other, d.join(FILE_TMP)).unwrap();
        assert_eq!(read(&d), None, "a link was followed");
        write(&d, "vi").unwrap();
        assert_eq!(std::fs::read_to_string(&other).unwrap(), "en\n", "written through a link");
        assert_eq!(read(&d), Some("vi"));
        assert!(std::fs::symlink_metadata(d.join(FILE)).unwrap().is_file());
        let _ = std::fs::remove_dir_all(&d);
    }
}

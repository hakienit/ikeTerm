//! The modes of the host's data: 0600 for files and 0700 for folders, set where each is made or opened, existing ones too. A mode that
//! cannot be set stops nothing and is said once. Unix only: on Windows the data folder takes the access rights of the user's profile.

use std::fs::{File, OpenOptions};
use std::io::{self, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

static SAID: AtomicBool = AtomicBool::new(false);

/// True where this call is the one that said it. To stderr, which is `host.log` for a host started by the app.
fn say_once(said: &AtomicBool, done: io::Result<()>) -> bool {
    let Err(e) = done else { return false };
    let first = !said.swap(true, Ordering::Relaxed);
    if first {
        eprintln!("host: the access mode of a data file or folder could not be set: {e}");
    }
    first
}

/// Leaves an open file the owner's bits only.
fn narrow(file: &File) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = file.metadata()?.permissions().mode();
        if mode & 0o077 != 0 {
            file.set_permissions(std::fs::Permissions::from_mode(mode & 0o600))?;
        }
    }
    #[cfg(not(unix))]
    let _ = file;
    Ok(())
}

/// Leaves a folder the owner's bits only; a bit the owner does not have is not given.
pub(crate) fn narrow_dir(folder: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(folder)?.permissions().mode();
        if mode & 0o077 != 0 {
            std::fs::set_permissions(folder, std::fs::Permissions::from_mode(mode & 0o700))?;
        }
    }
    #[cfg(not(unix))]
    let _ = folder;
    Ok(())
}

/// `narrow_dir` where the folder is used whether or not it worked.
pub(crate) fn dir(folder: &Path) {
    say_once(&SAID, narrow_dir(folder));
}

/// `options.open(path)` for a file of the host's data: made 0600, and narrowed where it is there already.
pub(crate) fn open(options: &mut OpenOptions, path: &Path) -> io::Result<File> {
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(options, 0o600);
    let file = options.open(path)?;
    say_once(&SAID, narrow(&file));
    Ok(file)
}

/// `std::fs::write` for a file of the host's data.
pub(crate) fn write(path: &Path, bytes: impl AsRef<[u8]>) -> io::Result<()> {
    open(OpenOptions::new().write(true).create(true).truncate(true), path)?.write_all(bytes.as_ref())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_mode_that_cannot_be_set_is_said_once_and_stops_nothing() {
        let said = AtomicBool::new(false);
        let failed = || Err(io::Error::from(io::ErrorKind::PermissionDenied));
        assert_eq!((say_once(&said, Ok(())), say_once(&said, failed()), say_once(&said, failed())), (false, true, false));
        // returns, with nothing to set
        dir(&std::env::temp_dir().join("iketerm-owner-only-not-there"));
    }

    #[cfg(unix)]
    #[test]
    fn new_and_existing_data_end_with_the_owners_mode() {
        use std::os::unix::fs::PermissionsExt;
        let d = std::env::temp_dir().join(format!("iketerm-owner-only-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let set = |p: &Path, m: u32| std::fs::set_permissions(p, std::fs::Permissions::from_mode(m)).unwrap();
        let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        let (old, new) = (d.join("old"), d.join("new"));
        std::fs::write(&old, "kept").unwrap();
        set(&old, 0o644);
        set(&d, 0o755);
        dir(&d);
        open(OpenOptions::new().read(true), &old).unwrap();
        write(&new, "x").unwrap();
        assert_eq!((mode(&d), mode(&old), mode(&new)), (0o700, 0o600, 0o600));
        assert_eq!(std::fs::read_to_string(&old).unwrap(), "kept");
        set(&old, 0o400);
        open(OpenOptions::new().read(true), &old).unwrap();
        assert_eq!(mode(&old), 0o400, "nothing is given back to the owner");
        let _ = std::fs::remove_dir_all(&d);
    }
}

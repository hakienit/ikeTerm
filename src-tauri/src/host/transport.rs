//! Where the host listens and how a client reaches it: a Unix domain socket in the data folder on macOS and Linux (mode 0600), a named
//! pipe on Windows. Both through `interprocess`, so the rest of the host sees one `Listener` and one `Stream`.
use interprocess::local_socket::{prelude::*, ListenerNonblockingMode, ListenerOptions, Stream};
#[cfg(unix)]
use interprocess::local_socket::GenericFilePath;
#[cfg(windows)]
use interprocess::local_socket::GenericNamespaced;
use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

pub use interprocess::local_socket::Listener;

/// The longest path a Unix socket can have (macOS 104 with the final zero, Linux 108).
#[cfg(unix)]
const MAX_SOCKET_PATH: usize = 100;

pub fn socket_path(dir: &Path) -> PathBuf {
    dir.join("host.sock")
}

/// The Windows pipe of a data folder: the folder's path, hashed, so Dev and release (two folders) never share one.
pub fn pipe_name(dir: &Path) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325; // FNV-1a
    for b in dir.to_string_lossy().to_lowercase().bytes() {
        h = (h ^ b as u64).wrapping_mul(0x0100_0000_01b3);
    }
    format!("iketerm-host-{h:016x}")
}

#[cfg(unix)]
fn name(dir: &Path) -> io::Result<interprocess::local_socket::Name<'static>> {
    let path = socket_path(dir);
    if path.as_os_str().len() > MAX_SOCKET_PATH {
        return Err(io::Error::other(format!("the socket path is too long for a Unix socket: {}", path.display())));
    }
    path.to_fs_name::<GenericFilePath>().map(|n| n.into_owned())
}

#[cfg(windows)]
fn name(dir: &Path) -> io::Result<interprocess::local_socket::Name<'static>> {
    pipe_name(dir).to_ns_name::<GenericNamespaced>().map(|n| n.into_owned())
}

/// Starts listening. The accept is non-blocking: the host polls it, so it can also watch for the time to stop. A socket file left by a
/// host that died is removed first; the caller holds the host lock, so no live host owns it.
pub fn listen(dir: &Path) -> io::Result<Listener> {
    #[cfg(unix)]
    {
        let _ = std::fs::remove_file(socket_path(dir));
    }
    let listener = ListenerOptions::new().name(name(dir)?).create_sync()?;
    // Only the user. (`interprocess` can set the mode while binding, but macOS refuses fchmod on a socket, so it is set on the path
    // right after; the token in host.json is the other lock.)
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(socket_path(dir), std::fs::Permissions::from_mode(0o600))?;
    }
    listener.set_nonblocking(ListenerNonblockingMode::Accept)?;
    Ok(listener)
}

pub fn connect(dir: &Path) -> io::Result<Stream> {
    Stream::connect(name(dir)?)
}

/// `connect` that gives up after `within`. On Windows a pipe whose instances are all taken makes a connect wait for ever, and
/// `interprocess` takes no limit for a local socket there.
pub fn connect_within(dir: &Path, within: Duration) -> io::Result<Stream> {
    let name = name(dir)?;
    // never zero: a free host is connected even when the caller's time is just up
    bounded(within.max(Duration::from_millis(100)), move || Stream::connect(name))
}

/// Runs `call` on a thread of its own, left behind when `within` is up (what it makes later is dropped).
fn bounded<T: Send + 'static>(within: Duration, call: impl FnOnce() -> io::Result<T> + Send + 'static) -> io::Result<T> {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || tx.send(call()));
    rx.recv_timeout(within).unwrap_or_else(|_| Err(io::ErrorKind::TimedOut.into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pipe_name_is_stable_per_folder_and_differs_between_folders() {
        let (a, b) = (Path::new("/Users/x/.iketerm"), Path::new("/Users/x/.iketerm-dev"));
        assert_eq!(pipe_name(a), pipe_name(a));
        assert_ne!(pipe_name(a), pipe_name(b));
        assert_eq!(pipe_name(Path::new("C:\\Users\\X\\.iketerm")), pipe_name(Path::new("c:\\users\\x\\.iketerm")), "case does not matter on Windows");
        assert!(pipe_name(a).starts_with("iketerm-host-") && pipe_name(a).len() == 13 + 16);
    }

    #[test]
    fn a_connect_that_never_returns_is_given_up() {
        let (hold, held) = std::sync::mpsc::channel::<()>();
        let stuck = bounded(Duration::from_millis(50), move || Ok(held.recv()));
        assert_eq!(stuck.map(drop).unwrap_err().kind(), io::ErrorKind::TimedOut);
        assert_eq!(bounded(Duration::from_secs(5), || Ok(1)).unwrap(), 1);
        drop(hold);
    }

    #[cfg(unix)]
    #[test]
    fn a_path_too_long_for_a_unix_socket_is_an_error_not_a_crash() {
        let long = PathBuf::from("/tmp").join("x".repeat(120));
        assert!(listen(&long).is_err());
    }
}

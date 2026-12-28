//! `iketerm-host proxy` (Phase 5, docs/p5-remote-host-spec.md 4.1): stdin and stdout of this process become a connection to the host of this
//! machine. `ssh user@machine iketerm-host proxy` gives a Desktop that connection.
//!
//! The token never leaves the machine: the Desktop sends its `hello` with no token, and the proxy puts the token of `host.json` in it before the
//! host sees it. Everything after the `hello` is copied as bytes. Whoever can run this command is the user of this machine, which is
//! exactly who may read `host.json`.
use super::{client, transport};
use crate::host_proto::auth::read_host_info;
use crate::host_proto::*;
use std::io::{Read, Write};
use std::path::Path;

/// Runs until either side closes. The exit code: 0 when the Desktop ended the connection, 1 when the host could not be reached.
pub fn run(dir: &Path, exe: &Path) -> i32 {
    match serve(dir, exe) {
        Ok(()) => 0,
        Err(e) => {
            eprintln!("proxy: {e}");
            1
        }
    }
}

fn serve(dir: &Path, exe: &Path) -> Result<(), String> {
    // A host is started when none runs: the connection made here only proves one answers.
    client::ensure_host(dir, exe).map_err(|e| format!("no host: {e:?}"))?;
    let stream = std::sync::Arc::new(transport::connect_within(dir, std::time::Duration::from_secs(15)).map_err(|e| e.to_string())?);

    let mut stdin = std::io::stdin().lock();
    let Some(Frame::Req(mut hello)) = read_frame(&mut stdin).map_err(|e| format!("{e:?}"))? else {
        return Err("the first frame is not a hello".into());
    };
    // read after the dial and the Desktop's hello: a host that took another's place meanwhile has written its own token
    let token = read_host_info(dir).ok_or("no host.json")?.token;
    match &mut hello.cmd {
        Command::Hello(h) => h.token = token,
        _ => return Err("the first frame is not a hello".into()),
    }
    write_frame(&mut &*stream, &Frame::Req(hello)).map_err(|e| format!("{e:?}"))?;

    // Host to Desktop on a thread; the first side to end ends the process (the other is blocked in a read that nothing else will end).
    let from_host = stream.clone();
    std::thread::spawn(move || {
        let (mut out, mut buf) = (std::io::stdout().lock(), [0u8; 16 * 1024]);
        while let Ok(n) = (&*from_host).read(&mut buf) {
            if n == 0 || out.write_all(&buf[..n]).and_then(|_| out.flush()).is_err() {
                break;
            }
        }
        std::process::exit(0);
    });
    std::io::copy(&mut stdin, &mut &*stream).map_err(|e| e.to_string())?;
    Ok(())
}

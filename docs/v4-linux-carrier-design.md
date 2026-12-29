# V4-2 on Linux: the way from a fenced check to its proxy (R4b)

Tickets: IKE-412, IKE-434. Written 2026-12-27 by the architect; checked against `main` on 2026-12-28 (R7, R9, R11 and R12 are in). What is said of `bwrap`, `socat`, Nix and the kernel was from knowledge when it was written, and each such point has a measurement in section 8. Built since: L-A and L-S (2026-12-29); what was measured is said where it stands.

This completes `docs/v4-quality-gates-spec.md` 10.2 ("The way to the proxy on Linux"), which security read on 2026-12-27. It does not replace it. Where it differs, section 2 says so, and those points need a new read.

## 1. In short

- The proxy listens on a unix socket in the check's own temporary folder. That folder is already mounted in the fence.
- Inside the fence a fixed shell text starts `socat`, which carries `127.0.0.1:47821` to the socket. The command starts only after the proxy itself has answered through that port.
- The proxy does not change. It still judges every request, outside the fence.
- No usable `socat`: the check runs **fenced, with no network**, and reads "Không có mạng". No path leads from a missing `socat` to an unfenced check.
- `/nix` is no longer mounted whole (IKE-434). This blocks `checks.run` on Linux.
- A program in the fence makes sockets of four families only: unix, IPv4, IPv6 and netlink.
- **Four steps:** L-A the mounts, L-S the filter of socket families, L-B the carrier with Linux still off, L-ON the switch. Only L-ON waits for the trials on Linux.

### What exists already, and what does not

| On `main` | Where |
| --------- | ----- |
| The proxy on a unix socket, its rules and limits; one test of the socket runs on macOS too | `host/command_proxy.rs` (`Way::Socket`), `command_proxy_tests.rs` |
| "Can this host fence a check", without counting `socat` or `userns`; the first probe mounts `/proc` | `sandbox.rs` (`check_state`, `linux_missing`) |
| An error of the way out leaves the check fenced, sets no proxy variable, and gives `no_network` | `command_run.rs` (`run_with`), store, wire |
| "Không có mạng" with the sentence about `socat` | `ChecksPart.tsx`, `src/lib/checks.ts` |
| The wait for the start mark is under the time limit and "Dừng" | `command_run.rs` (`supervise`) |
| **One switch for "this host runs checks"** | `host/mod.rs` (`runs_checks()`), read by `hello` and by `checks_off()` in `tasks/check_runs.rs` |
| `os` in `hello`, the Linux sentence, the network line of the question | `server.rs`, `pty_host.rs`, `src/lib/checks.ts` (`noRunWords`, `networkLine`) |

| Not built | Where |
| --------- | ----- |
| `reach_proxy` refuses every `Way::Socket` | `command_fence.rs` |
| The runner returns early on every system but macOS | `command_run.rs` (`proxy`) |
| `runs_checks()` is false on Linux | `host/mod.rs` |
| All of `/nix` is mounted | `command_fence.rs` (`SYSTEM`) |
| No filter of system calls. The one a run has comes from the helper of Claude Code's sandbox, not from our crate; `libc` is enough, no new crate | `command_fence.rs`; `Cargo.toml` |
| `HASH_VERSION` is 2 on every system | `tasks/checks.rs` |
| Any trial of the check's fence on Linux: the records name macOS only, and CI's Linux step tests the fence of **runs** | `HANDOFF.md`, `.github/workflows/ci.yml` |

## 2. Decisions

| | Decision | Against 10.2 |
| - | -------- | ------------ |
| **L1** | `socat` inside the fence, started by a fixed text around the start mark | the same |
| **L2** | The socket stays in the check's temporary folder | the same; the alternative is weighed below |
| **L3** | Of Nix, only `/nix/store` and `/nix/var/nix/profiles` are mounted | **new** (IKE-434) |
| **L4** | `socat` is found while the fence is built, and counts only when its real path lies in a **read-only** mount | **narrower**: 10.2 asks only that the fence shows it |
| **L5** | No carrier when the folder that holds the temporary folder is itself mounted from the host | **new** |
| **L6** | The text sets no shell variable; the client that asks for the `403` also has `-T 5` | **new detail** |
| **L7** | The carrier is on `main` first with Linux off; one later commit turns Linux on, with the version of the approval hash | changed 2026-12-28: was one commit |
| **L8** | `/usr/local/var` is not shown, as `/var` is not | **new** (security, 2026-12-28) |
| **L9** | On WSL `fence()` refuses until what a check can start there is measured; from L-ON on such a host does not offer checks at all (L12) | **new** (security, 2026-12-28) |
| **L10** | With no carrier the proxy is not started at all | **new** (security, 2026-12-28): today the socket is made before `reach_proxy` can refuse |
| **L11** | `bwrap` gets a filter of system calls: four families of sockets, and nothing without the filter | **new** (security, 2026-12-28): task L-S |
| **L12** | `runs_checks()` stays, as a question about the host. It is false for good where `fence()` always refuses | **new** (security and the EM, 2026-12-28) |

Security read L1 to L7 on 2026-12-28: GO, with the conditions that are written into sections 5, 8 and 10. L11: GO, with the conditions of L-S (section 10).

**Weighed and dropped 2026-12-28: covering single sockets inside the read-only mounts** by a look at `/proc/net/unix` (was L-A2). Security: the cap does not need it. It would also be fragile: one file is seen under two names (`/lib` and `/usr/lib`), a socket that goes away before the start stops the check, and sockets made later are missed. Instead, 10.2 states the limit, and M9 listed the sockets under the mounted folders of the trial machine: there were none (2026-12-29). Had one been able to start work, its folder would be hidden by name, as `/usr/local/var` is.

**L1, the options.** (a) `socat`: chosen. A host that fences runs needs it already. (b) A helper of ours: no install, but the host's own program must then be mounted into the fence. (c) The host enters the check's network and opens the port: it must join the check's user and network namespaces, which is far more code at a security boundary. (d) `--share-net`: never, every address is then open.

**L2, the options.**

| | Option | For | Against |
| - | ------ | --- | ------- |
| **a** | **In the check's temporary folder, which it writes** | no new mount; the folder is new, `0700` and removed after | the check can delete the socket or put another file there |
| b | In a second folder, mounted read only | the check cannot remove the socket | one more mount and one more folder to clean, and it guards nothing else |

Chosen: (a). A check that removes the socket loses its own network and nothing more. On `Drop` the host removes the name `proxy.sock` only, and `remove_file` does not follow a link.

**L3, the options (IKE-434).** A unix socket with a path is found by its file, so it crosses `--unshare-net`. In a multi-user Nix, `/nix/var/nix` holds the socket of the Nix daemon, which works outside the fence.

| | Option | Verdict |
| - | ------ | ------- |
| **a** | **Mount `/nix/store` and `/nix/var/nix/profiles` only** | **Chosen.** Programs and libraries live in the store. The profiles are links into it, and `PATH` goes through them. What is not named is not there, as for `/run` |
| b | Mount `/nix` and cover the daemon's folder | No: a list of what to hide must follow every Nix version |
| c | Mount no Nix folder | Safe, but a tool installed with Nix then never runs in a check |
| d | Leave it as it is | No: a check could start work outside its fence |

**L7, the options.**

| | Option | For | Against |
| - | ------ | --- | ------- |
| a | Carrier and cap in one commit | no state in between | everything waits for a Linux machine, beside work that changes the same files |
| **b** | **The carrier first, with Linux off; then the switch** | CI measures the real carrier early; the last step is a few lines | code on `main` that no Linux owner uses yet |

Chosen: (b). It is safe because the runner has one caller, the worker (`check_go`), and the worker starts nothing while `checks_off()` is true.

**L11, the options.** A check needs four families of sockets, so it is given these and no other.

| | Option | Verdict |
| - | ------ | ------- |
| **a** | **Our own short filter, given to `bwrap` by `--seccomp <descriptor>`** | **Chosen.** `bwrap` puts it on last, so its own start is not touched. About 20 instructions, the same for both processors but for six numbers |
| b | The host puts the filter on itself, before `bwrap` starts | one descriptor less, but `bwrap` then starts under it, and with "no new privileges" already set |
| c | A crate that builds filters | a new dependency for 20 fixed instructions |
| d | No filter, and checks stay off on some kinds of machines | too many Linux hosts would have no checks |

## 3. What the fence shows

Of the mounts, only the two Nix rows and `/usr/local/var` change. `bwrap` gets one new flag, `--seccomp 4` (L-S).

| Path | In the fence |
| ---- | ------------ |
| `/usr`, `/bin`, `/sbin`, `/lib*`, `/etc`, `/opt` | read only |
| `/usr/local/var` | empty and read only, when it is there |
| `/nix/store`, `/nix/var/nix/profiles` | read only, when there (was: all of `/nix`) |
| `/run`, `/var`, the rest of `/nix`, other homes, `/snap` | not there |
| `/tmp` | a new empty one, so temporary folders of others are not seen |
| `/proc`, `/dev` | the fence's own |
| home | not there, but for the toolchain list (read only) and the package caches |
| the check's folder | written; `.git`, `.claude` and `.mcp.json` shut |
| the check's temporary folder, with `proxy.sock` in it | written |
| its Go cache | written |

10.2 states the limit for sockets in a folder the check may read, and it stays. A folder the owner adds to read under "Sandbox" is mounted as asked.

## 4. The socket, and who can connect

- **Path:** `<temp>/iketerm-check-<16 hex>/proxy.sock`, as a real path. The proxy refuses a path of 108 bytes or more: the check then has no network.
- **Permissions:** the folder is made new with mode `0700`. That is what guards the socket, so its own mode does not matter and is not set.
- **Life:** made before the fence starts, removed when the proxy is dropped after the check. Dropping cuts the open connections too.

| Who | Can connect? | What it gets |
| --- | ------------ | ------------ |
| The check, through the port or directly | yes | the listed domains, by the proxy's rules |
| Another local user | no: `0700` on the folder | nothing |
| `root` | yes | nothing it does not have |
| Another program of the same user, outside a fence | yes, while the check runs | the listed domains; it has the whole network anyway |
| **A fenced run** of the same user | it sees `/tmp`, and `0700` does not stop the same user. Whether it can connect depends on Claude Code's own sandbox, which is expected to refuse unix sockets on Linux (from knowledge) | the domains of the list in Cài đặt, which it has already |
| Another check of the same host | no: one runs at a time, and its `/tmp` is its own | nothing |
| A check of a second host of the same user (ikeTerm beside ikeTerm Dev) | not as a rule. **Yes when the first host's `TMPDIR` lies in the folder the second one checks**, or in another folder it shows | the first host's listed domains, while its check runs |
| A process left by the check | the process namespace ends all of them on Linux; the socket is gone and its connections are cut | nothing |
| Anyone on the port `47821` | only from inside: the check's network is its own | |

**L5.** The temporary folder follows the host's `TMPDIR`. If that lies in a mounted folder (`/opt/tmp`, say), a check could see the temporary folder of another host's check and use its proxy, with another list of domains. So when the parent of the temporary folder is mounted from the host, itself or in a folder above it, there is no carrier and the check has no network. The usual parent, `/tmp`, is the fence's own empty one and does not count: it is a fixed argument of `bwrap` and not in the list of mounts, so it reads "not mounted from the host".

L5 looks at the host's own fence. It cannot know what another host's fence shows, so the last row above is a **known limit**, named in 10.2. Covering the parent folder was weighed: it is more code, and it does not close that row either, since the other host builds that fence.

**L10.** With no carrier there is nobody to use the proxy, so none is started and no socket is made.

## 5. The text

A constant beside `MARK` in `command_fence.rs`. `"$1"` is the real path of the temporary folder, `"$2"` the real path of `socat`, `"$3"` the port. The rest is the start mark's own command line, unchanged.

```sh
(cd "$1" && { "$2" -t 300 "TCP4-LISTEN:$3,bind=127.0.0.1,fork" UNIX-CONNECT:proxy.sock </dev/null >/dev/null 2>&1 3>&- & }) &&
case "$(printf 'CONNECT 127.0.0.1:443 HTTP/1.1\r\n\r\n' | "$2" -t 5 -T 5 - "TCP4:127.0.0.1:$3,retry=50,interval=0.1" 2>/dev/null 3>&-)" in
"HTTP/1.1 403 "*) shift 3 && exec "$@" ;;
*) exit 1 ;;
esac
```

| Rule | How the text keeps it |
| ---- | --------------------- |
| A folder name is never part of a `socat` address | it is used for `cd` only; the address is the constant `proxy.sock` |
| The program's folder does not change | the `cd` is in a subshell |
| `socat` holds neither the output nor the start mark | its three streams go to `/dev/null`, and `3>&-` |
| `socat` is no child of the program | the subshell ends, and the first process of the fence takes it over |
| An answer that comes late is not cut | `-t 300`, as long as the proxy waits |
| It goes on only when **the proxy** answered | the proxy refuses an address written as numbers with `403`, before any lookup; a `socat` with nobody behind it gives no answer |
| It does not wait long | 50 tries 0.1 s apart, then 5 s without data; outside, the check's time limit and "Dừng" |
| Nothing of it is left in the program's environment | no variable is set, only positional parameters: assigning to a name the owner exports would change its value |

The port is `47821`, or the next number that is not typed. At most 20 ports are typed, so there is always one.

### The contract in Rust

```rust
#[derive(Debug, Default)]
pub struct Fence {
    pub program: PathBuf,
    pub args: Vec<OsString>,
    pub absent: Vec<PathBuf>,
    /// Linux: the filter of system calls `bwrap` reads at descriptor 4 (L-S).
    pub filter: Option<Vec<u8>>,
    /// Linux: the real path of `socat` and of the check's temporary folder, when a way to the proxy can be made. `None`: there is none.
    pub carrier: Option<(PathBuf, PathBuf)>,
}
// unchanged signature
pub fn reach_proxy(&mut self, way: &Way, typed: &[u16]) -> Result<u16, String>;
/// Whether a proxy would be of use: macOS always, Linux with a `carrier`.
pub fn has_way(&self) -> bool;

// pure, private, on every system
/// What is seen at `path`: the last mount of it or of a folder above it.
fn seen(mounts: &[(PathBuf, Mount)], path: &Path) -> Option<Mount>;
/// L4 and L5. `socat` and `tmp` are real paths already.
fn carried(mounts: &[(PathBuf, Mount)], socat: &Path, tmp: &Path) -> bool;
/// `47821`, or the next that is not typed.
fn carrier_port(typed: &[u16]) -> u16;
/// L9: `release` is `/proc/sys/kernel/osrelease`, `marks` whether `/run/WSL` or `/proc/sys/fs/binfmt_misc/WSLInterop` is there.
fn wsl(release: &str, marks: bool) -> bool;
```

- `seen` is the look the loop of `bwrap` makes today (`done.iter().rev().find(…)`), taken out and used by it. `bwrap` hands its mounts on to `fence()` by a private inner function; its own signature stays, so its tests do.
- `carried` is true when `seen(socat)` is `Mount::Read` and `seen(parent of tmp)` is `None` or `Mount::Hidden`. `Mount::Shut` does not count for `socat`: it is a name inside a folder the check writes.
- `fence()` sets `carrier` in its Linux branch. It looks for `socat` as it looks for `bwrap` (`find_program` on `clean_path`) and takes the real path. Anything that fails is `None`, **never an error of `fence()`**: no `?` on this look.
- `reach_proxy`, for `Way::Socket(path)`: with a `carrier`, and `path` equal to `<temporary folder>/proxy.sock`, it appends `/bin/sh -c CARRY sh <folder> <socat> <port>` to `args`, which end in `--`, and gives the port. Otherwise it is an error and `args` are as they were. **This arm asks the `carrier`, never the system**, so a Mac tests it. `Way::Port` stays as it is.
- `command()` does not change: it appends the start mark and the program. So the `bwrap` arguments with and without a carrier differ only after `--`.
- `command_run::proxy` is split. `way_out(check, fence, run, tmp)` has its body and the same lines for both unix systems; it first asks `fence.has_way()` and, with none, is an error before any proxy is started (L10). `proxy` keeps its `target_os = "macos"` return and then calls `way_out`. **That return is one of three locks that stay until L-ON**; the others are the refusal of `check.run` and the early return of the worker. The tests call `way_out`.

## 6. How the proxy keeps its rules

`socat` moves bytes and decides nothing. The domain reaches the proxy as text in `CONNECT name:443`, as on macOS. So these hold without a change: only `CONNECT`, only port 443, no address written as numbers, only listed names, one lookup, only addresses of the internet, 64 connections, 8 KiB for a request, 2 GiB for a check.

- Lookups are made by the host. The fence has no DNS.
- The first question of the text uses one connection, for a moment, and looks nothing up.
- What a listed domain accepts, and what a program says inside the encrypted connection, is not judged. This is the same on macOS and for a run.

## 7. When something is missing or different

| Case | The check | Shown |
| ---- | --------- | ----- |
| `bwrap` missing or not starting | not fenced: Q3 (a) of the spec and 12.2 decide, as on Windows | "Không rào" |
| `socat` not on the host | fenced, no network | "Không có mạng" and how to install it |
| `socat` outside what the fence shows, or where a check writes | fenced, no network | the same |
| `TMPDIR` in a mounted folder (L5) | fenced, no network | the same |
| The proxy does not start, or its path is too long | fenced, no network | the same |
| `socat` is there and no `403` comes (broken, hangs, a library is missing) | does not run | "Không chạy", reason `fence` |
| `socat` or the socket goes away while the check runs | goes on; its new connections fail | the tool's own message |
| `socat` installed later | the next check has the network; the host looks for it at each start of a check | nothing |

A broken `socat` stops the check and a missing one does not. That is 10.2's rule: once the text has begun, the only sign the host has is the start mark, and no mark means nothing ran.

**Systems.**

- **NixOS.** The real path of `socat` is in the store, so the carrier works. The checks mostly will not: `PATH` there goes through `/run/current-system`, which the fence does not show. Known limit, accepted 2026-12-28 (10.2 of the spec).
- **Nix on another Linux.** Works through `/nix/var/nix/profiles/default`. A profile in home is not shown, as today.
- **Homebrew on Linux, Snap.** `/home/linuxbrew` and `/snap` are not mounted: a `socat` from there does not count.
- **Flatpak, containers.** Where a host runs in a sandbox that does not let `bwrap` start, the probe says so and nothing is fenced. The probe decides; there is no case for it in the code.
- **Ubuntu 24.04 as installed: no check can be fenced** (measured by the EM on the trial machine, 2026-12-28: Ubuntu 24.04.5 arm64, `bwrap` 0.9.0). The system limits user namespaces (`kernel.apparmor_restrict_unprivileged_userns` is 1) and has no profile for `bwrap`, so `bwrap --ro-bind / / --unshare-net true` ends with "loopback: Failed RTM_NEWADDR: Operation not permitted".
  - **The host says so before a check is queued; no code changes for it.** The first probe of `linux_missing` starts `bwrap` with `--unshare-all`, which includes the network, and it fails in the same way (measured 2026-12-28, exit 1). The reason is then `bubblewrap`, not `userns`. `check_state` leaves out only `socat` and `userns`, so `canFence` is false.
  - **A check there is as on Windows:** the question says that the machine cannot fence, a pressed check runs "Không rào", and one that nobody pressed goes by 12.2 of the spec.
  - **What the owner reads is not enough today.** The card of checks gives no reason, and the sentence under "Sandbox" says to install `bubblewrap`, which is there. Task L-W, below.
  - **With the `bwrap` profile loaded** (measured 2026-12-28 with the exact first probe): `bwrap` starts, while the system's limit stays on. So checks are fenced. Runs still are not: they need a second user namespace inside, which is then refused (`userns`; measured with `unshare`, not with the sandbox of a run). This is the case `check_state` was made for.
  - **After the profile is loaded** the host sees it within a minute. A list approved while the machine could not fence reads void, `fence`, and is approved once more.
- **An old `bwrap`.** The probe does not use every flag of the fence (`--ro-bind-try`, `--bind-try`, `--remount-ro`). One that lacks a flag passes the probe, and then every check there reads "Không chạy". This fails closed. The probe stays as it is, because runs read it too.
- **WSL.** The host runs no checks at all: it lists no `checks.run`, the page shows the Linux sentence without a run button, "Xong" is not held for checks (P14, Q8), and a stage with checks is refused. `fence()` refuses too (L9), as a second lock. It ends when WSL is measured. A release note names it.
- **A processor with no filter** (not x86_64 or arm64): the same as WSL, for good.
- **A 32-bit program** in a check is ended by the system at its first call (L-S). Known limit, named in 10.2.

## 8. Tests, and where each can run

**The rule for this repository** (2026-12-28). Public: the unit tests, and the `carrier_` tests that judge an **expected refusal**, in folders with neutral names. Private, with the files of the trials: the canaries of trial 1, trial 3, and every probe that only records. Of those, only "passed" or "failed" is written here.

### On every system, with no `bwrap` and no `socat` (public, in `cargo test`)

CI installs both tools after `cargo test`, so the default tests must not need them. In `command_fence_tests.rs`:

| Part | Test | Runs on |
| ---- | ---- | ------- |
| Mounts (L-A) | they hold `/nix/store` and `/nix/var/nix/profiles`, and neither `/nix` nor `/nix/var`. In a tree the test makes: `usr` is read only and `usr/local/var` in it is an empty folder; without that folder there is no argument for it | all three |
| `wsl` (L-A) | the two names of its kernel, another kernel with a mark, and a plain one | all three |
| The filter (L-S) | a table: processor, call number and family give the answer, read by a small interpreter in the test | all three |
| The two descriptors (L-S) | with a stand-in for `bwrap`: the bytes arrive whole at 4 and end, the mark still goes to 3 | macOS and Linux |
| `seen`, `carried` | `socat` counts under `/usr` and in the store; not under `/snap`, under a hidden folder, in a folder the check writes, or at a shut name. A temporary folder in `/opt` gives no carrier; one in `/tmp` does | all three |
| `carrier_port` | `47821`; `47822` when `47821` is typed; 20 typed in a row | all three |
| `reach_proxy` | with a carrier: `args` are the same up to `--`, then the text with its three arguments. With none, with a socket in another folder, or with another name in the right folder: an error, and `args` as they were | all three |
| The text, under `/bin/sh` with a stand-in for `socat` | see below | macOS and Linux |

The Linux branch of `fence()` (find `socat`, take its real path) is the only part a Mac compiles and does not run: a link that leads out of a shown folder is tested there on Linux, with the test's own `PATH` seam.

The text with stand-ins. Two shells read it this way: macOS's `sh` and Ubuntu's `dash`.

- One that answers `403`: the mark comes, and the program has its own folder, arguments, input, descriptors, signal handling, umask and environment (also with exported names such as `c` and `p`).
- One that ends at once, one that answers `200`, one that says nothing and ends, one that writes to descriptor 3: no mark, and the program does not run.
- One that hangs: no mark while it hangs. In `command_run_tests.rs` it ends by the time limit with `NoFence`, and by "Dừng" with `Stopped`.
- The stand-in is written by a child process (`cp`, or a shell), not by the test itself. Linux refuses to start a file that another test's child still holds open for writing.

### On the Ubuntu runner of CI, with the real `bwrap` and `socat` (public)

The step "The run fence on Linux (IKE-230)" installs `bubblewrap`, `socat` and `ripgrep`. It runs two tests, both of the fence of **runs**, first on the stock runner and then with user namespaces opened. L-S added two of the check's fence (`fence_linux_…`, section 10): **both passed 2026-12-29 in all three states below** (Ubuntu 26.04, x86_64, `bwrap` 0.11.1, commit fa9d1f00). L-B adds five, all `#[ignore]`, compiled on every unix system: three in `command_carrier_tests.rs`, two in `command_run_tests.rs`. Without a working `bwrap` a test prints that it is skipped; with `IKT_FENCE_MUST=1` that is a failure. A refusal counts only when its control, the same request outside the fence, worked.

| Test (`carrier_…`) | Claim |
| ------------------ | ----- |
| `carrier_takes_a_listed_domain_and_refuses_the_rest` | through the port and directly on the socket: a listed domain passes (the proxy's lookup and dial are stand-ins, so no internet is needed); an unlisted one, port 80, an IP address and a plain `GET` are refused |
| `carrier_opens_nothing_on_the_machine` | from inside, refused: a listener on the machine's `127.0.0.1`, one on its own network address, an abstract socket, and a socket in a folder that is not mounted (`/var/tmp/ikt-other-…`). Each is a listener of the test, so no internet is needed |
| `carrier_missing_leaves_the_fence_and_no_network` | no `socat` on the `PATH`: the check ends with its own exit code, fenced, `no_network`, none of the eight variables, and no socket was made in its temporary folder |
| `carrier_starts_clean_and_ends_whole` | a folder name with a space, a comma, a colon and a quote; an answer that comes 2 s after the client closed its sending side; a program that waits for all its children ends; afterwards no `socat` is left and nothing of the check still runs |
| `carrier_is_used_by_the_runner` | through the runner (`run_with` and `way_out`) with the real fence, proxy and `socat`: the command sends `CONNECT 127.0.0.1:443` to the address in `HTTPS_PROXY` and reads `403`; it ends with its own exit code, fenced, `no_network` false |

This shows that the carrier works and that the expected refusals hold. **It does not replace trial 1.**

### On a Linux machine of ours, before L-ON

**All rows passed on 2026-12-29** (Ubuntu 24.04.5 arm64), Nix aside. M10 was run in the Linux app itself. CI runs the public tests on x86_64 and, on request, on arm64.

**M1 to M6, M8 and M9 run on L-B as soon as the machine is there**: the tests call the runner by `way_out` and need no cap, so they do not wait for R10. M7 and M10 run on the commit of L-ON, built there and not pushed, and with it the five `carrier_` tests and M5 once more, this time with a real host that is killed. Security's nine measurements are M1 to M9; **M9 goes first**, since its answers can change the mounts. Each refusal has a control that works outside the fence; a control that does not work means NOT MEASURED, which is a failure.

| | What | File |
| - | ---- | ---- |
| **M0** | **Done 2026-12-29:** the first probe fails in state A and passes in state B, and the commands are in L-W. The same after a restart of the machine, an ordinary one and a hard one: passed 2026-12-29 | by hand |
| **M1** | The `403` round trip and a listed domain, with `/bin/sh` as `dash` and as `bash` | public tests, `/bin/sh` changed on the machine |
| **M2** | The same with Ubuntu's AppArmor restriction on: that is state B, so M1 there answers it | public tests |
| **M3** | Refused: a path socket outside the mounts, an abstract socket, the machine's `127.0.0.1`, a direct IP address, an unlisted domain by the port and by the socket | public tests |
| **M4** | No `403`: no start mark, and the program does not run | public tests, and once with the real fence |
| **M5** | Nothing is left after a normal end, "Dừng", the time limit and a killed host; the folder is no longer written | private |
| **M6** | Without `socat`: fenced, `no_network`, none of the eight variables | public test |
| **M7** | An approval of version 2 reads void, `network` | unit test of L-ON, and once in the app |
| **M8** | By hand: the canaries of trial 1 with two checks at once (AC51), trial 2 (AC52), trial 3 (AC53, AC22) | private; trial 3 needs the internet and the PM's yes (IKE-433) |
| **M9** | **Passed 2026-12-29** (Ubuntu 24.04.5 arm64), Nix not measured: there is none on that machine. The families of sockets once more with the filter, also from a nested user namespace; a list of every socket with a path under the mounted folders; who can write in `profiles/per-user` of Nix | private |
| **M10** | The app: a check with `socat`, then without it ("Không có mạng"); an old list is approved again; "Xong" holds until its required checks pass | by hand |

- **The machine has two states.** **A**, as installed: the limit is on and there is no profile. **B**: the limit is on and the profile is loaded. M0 runs in A and then in B; M1 to M9 run in B, since nothing is fenced in A. M10 runs in both: in A the card names the limit and a pressed check reads "Không rào"; then B, a new approval, and the rest of M10. The third state, with the limit off, is CI's. The machine goes into it for one row only, the nested user namespace of M9: the limit off **and** the profile unloaded, since each of them refuses such a namespace by itself. After it both are put back, and the first probe is run again before anything else in state B.
- **M9.** Each refused family has a control outside the fence that works. If a socket under a mounted folder can start work, that folder is hidden by name (L8) before the cap, and M1 to M8 are run again.
- M10 needs the Linux app: "Xong" and the card are read there, not from a Mac.
- CI has a real kernel and the real tools, so it already runs the public part. The private files stay away from it because its log is public.
- One machine is one distribution. NixOS, WSL and an old `bwrap` stay unmeasured, and section 7 says what is expected. The Nix half of M9 needs a multi-user Nix on the machine and was not measured; security accepts the limit stated in 10.2 instead (2026-12-29). M9 is run again when the filter or the mounts change.

## 9. The rule for `hello`

`checks.run` means "this host can run checks and give results". It says nothing about the fence or the network.

| System | `checks.run` | Fence | Network of a check |
| ------ | ------------ | ----- | ------------------ |
| macOS | yes | `sandbox-exec` | the proxy, on a port |
| Linux | from L-ON on | `bwrap`; without it "Không rào" | the proxy, through `socat`; without it "Không có mạng" |
| Linux under WSL, or on a processor with no filter | **no** | `fence()` refuses | none |
| Windows | yes, as today | none: "Không rào" | the machine's own |

- It does not depend on `socat` or `bwrap`. A cap read once at `hello` would not follow an install.
- **One switch, and it stays (L12).** `runs_checks()` in `host/mod.rs` decides the cap, whether `check.run` is taken, whether work that ended asks for checks, whether the worker starts anything, and whether "Xong" is held (P14). R10 asks it too, by `checks_off()`: a workflow with checks in a stage is refused at its start, at its resume and in the stage. L-ON changes what it asks: no longer the system, but `command_fence::never()`, the same function `fence()` refuses by. So the cap and the fence cannot disagree.
- **Only lasting reasons count:** WSL, a processor with no filter, and a kernel name that cannot be read. A `bwrap` that is missing or blocked is not one: the owner can change it while the host runs, and a check there is "Không rào".
- **The cap never comes before the way.** The network line of the question (10.7, AC63) reads `canFence` and `canRun`. While Linux is off it says "không có mạng", and nothing runs there, so it is not wrong. A missing `socat` does not change the line: it says what the approval allows.
- **The version of the hash goes up with the cap, not before.** A list approved at version 3 while the question still said "không có mạng" would gain the domains without a word. So L-B leaves `HASH_VERSION` alone.
- **Never off again after a release.** With the cap off and version 3 kept, the same fault would come back. If Linux must be turned off later, the version goes up once more when it comes back. **The same holds for WSL:** a list approved there reads "không có mạng" at version 3, so the version goes up when WSL is opened.
- `os` in `hello` is on `main`. The Linux sentence stays in the app, for a Linux host older than L-ON and for one that never runs checks.

**What a Linux owner notices at L-ON.** Every list approved before reads void, `network`, and is approved once more. "Xong" is held from then on: a Việc whose list has a required check does not close without a passed check or "Đóng dù chưa đạt", and from the phone not at all, until the list is approved again and its checks pass.

## 10. Tasks

| Task | Owner | Files | Covers | Tier | Security | After |
| ---- | ----- | ----- | ------ | ---- | -------- | ----- |
| **L-A** The mounts (IKE-434), WSL | rust | `src-tauri/src/host/command_fence.rs`, `command_fence_tests.rs` | IKE-434 | critical, small | **yes** (L3, L8, L9) | nothing |
| **L-S** The filter of socket families, and the lasting reasons to refuse | rust, the same engineer | `src-tauri/src/host/command_filter.rs` (new), `mod.rs` (its one line), `command_fence.rs`, `command_fence_tests.rs`, `command_run.rs`, `command_run_tests.rs` | L11, half of L12 | critical | **yes, before the first run of its two `fence_linux_` tests** | L-A |
| **L-B** The carrier, Linux still off | rust, the same engineer | `src-tauri/src/host/command_fence.rs`, `command_fence_tests.rs`, `command_run.rs`, `command_run_tests.rs`, `command_proxy.rs`, `command_carrier_tests.rs` (new) | AC11 (the domains) | critical | **yes** (L4 to L6, the text and its tests **before their first run**) | L-S |
| **L-CI** The Linux step | EM | `.github/workflows/ci.yml` | the real-Linux half of L-S and L-B | mechanical | read with L-S and L-B | goes in with L-S (2 tests), again with L-B (7) |
| **L-M** M1 to M10 on a Linux machine | rust (M1 to M9), qa or the PM (M10) | none in the repository | AC22, AC51, AC52, AC53 on Linux | critical | reads the tests before, the report after | L-B, a machine (Q4); M7 and M10 also L-ON, written |
| **L-ON** The switch | rust | the table below | 10.7, AC54, AC63, P14 on Linux | critical | **yes** | to write it: L-B, R10 on `main`; to push it: L-M, Q8 |
| **L-W** The words for a Linux that does not let `bwrap` start | frontend; one line for rust | `src/components/SandboxGuard.tsx`, `src/components/settings/ChecksCard.tsx`, `src/lib/checks.ts`, `src/lib/checks.check.ts`, `src/lib/en.ts`; rust: `src-tauri/src/host/tasks/phone_ops.rs` | AC3 on Linux | standard | no | Q7 and the PM's word on the sentences; in the same release as L-ON |
| **L-D** Docs | EM | `docs/v4-quality-gates-spec.md` (10.2: L3 to L6, L11 and "not built"; 10.10, R4b in steps; AC22, AC54; AC45 and 14.1 by Q8; the release conditions), `PLAN.md` section 6 (L3, L7, L11, L12), `HANDOFF.md`, this file | | mechanical | no | L-A, then L-ON |

**Beside other work.** L-A, L-S and L-B touch only `host/command_*.rs` and one line of `host/mod.rs`. R10 changes none of these, so they can run now, one after the other, in a worktree of their own. L-ON changes files of R10, so it comes after all three commits of R10.

Both sentences of 10.7 follow the cap, so L-W is the only frontend task. No task for the real-app test either: `e2e-real/` has no spec for checks today, and the Linux leg of `real-app-e2e.yml` installs neither `bubblewrap` nor `socat`. Both belong to the Linux leg of the QA round.

**L-A.** The words of the commit, the tests and the comments say what is mounted, not what could be reached.

- In `SYSTEM`, `/nix` becomes `/nix/store` and `/nix/var/nix/profiles` (11 entries).
- `/usr/local/var` is hidden by the code that hides a path of `deny_read` today: it is added to that list before `ready()`, which also takes its real path. A folder the owner adds to read inside it is still shown.
- The system folders and this one go into a private inner function of `bwrap` as arguments, so a test can give a tree of its own. The public signature stays.
- `fence()` in its Linux branch: when `wsl(…)` is true, or the kernel's name cannot be read, an error before anything is built. The error text is neutral: "this system is not supported yet".

Checks: `cargo test --manifest-path src-tauri/Cargo.toml --lib command_fence`, both clippy lines of `CLAUDE.md`, and the cross clippy for Linux.

**L-S. Why a task of its own and not a part of L-B:** the code is small (about 100 lines without its tests), but it changes how every fenced check starts, on both unix systems, and security reads it apart. L-B then rests on it, so the carrier is tried under the filter from the first day.

The filter is one program for both processors; only six numbers differ. It is a pure function that gives bytes, so it needs no crate and every system tests it. In this order:

| Call | Answer |
| ---- | ------ |
| of another processor than the host's, 32-bit ones too | the process is ended |
| a number with the bit `0x40000000` | `ENOSYS` |
| `io_uring` (425, 426, 427): a ring makes a socket without `socket()` | `ENOSYS` |
| `add_key`, `request_key`, `keyctl` | `ENOSYS`, as if the kernel had none |
| `socket`, `socketpair`: the low 32 bits of the family are unix, IPv4, IPv6 or netlink | allowed, any protocol |
| `socket`, `socketpair` of any other family | `EAFNOSUPPORT` |
| any other | allowed |

- **The way to `bwrap`.** `bwrap()` always writes `--seccomp 4`. `spawn` writes the filter into a pipe and closes the writing end before the start, since `bwrap` reads to the end. `session` first copies the mark's and the filter's descriptors to numbers from 5 up, then to 3 and 4: one of the two may already have the other's number.
- **Never a start without it.** `bwrap` told to read descriptor 4 does not start when nothing is there, or nothing in it. A processor with no numbers in the table gets no fence.
- **The lasting reasons.** `never()` in `command_fence.rs` answers once per host process: WSL (`wsl` of L-A), a kernel name that cannot be read, a processor with no filter; none on macOS and Windows. In L-S `fence()` asks it. `runs_checks()` asks it from L-ON on.
- **Two tests with the real `bwrap`,** `#[ignore]`, with controls outside the fence: `fence_linux_makes_four_families_of_sockets` and `fence_linux_starts_nothing_without_its_filter`. They run on x86_64 in CI and on arm64 on our machine **before the push**: that `bwrap` takes the filter with the profile loaded is not measured yet.

Checks: `--lib command_`, both clippy lines, the cross clippy for Linux.

**L-B.** Section 5, and:

- `way_out` beside `command_run::proxy`, which keeps its macOS return (section 5); the comments that say "not built yet" in `command_fence.rs`, `command_run.rs` and `command_proxy.rs` say "not used on Linux yet";
- only `Mount::Read` counts for `socat`, never `Mount::Shut`;
- `command_carrier_tests.rs` is declared in `command_proxy.rs`, since only that module's children can give the proxy a stand-in lookup and dial;
- it does **not** touch `host/mod.rs`, `server.rs`, `host/tests.rs` or `tasks/`. The exact lists of caps in `host/tests.rs` stay as they are and show that Linux is still off;
- Checks: `--lib command_`, both clippy lines, the cross clippy for Linux, then the Linux leg of CI.

**L-CI.** In the step "The run fence on Linux (IKE-230)", whose name and comment then say "run and check":

- After the install: `sudo mkdir -p /nix/store /nix/var/nix/profiles`, so that the two mounts are really made.
- The command is `cargo test --manifest-path src-tauri/Cargo.toml --lib -- --ignored --nocapture fence_linux_ carrier_` (with L-S only the first name matches). It runs three times:

  | State of the runner | `IKT_FENCE_MUST` |
  | ------------------- | ---------------- |
  | as it comes | no |
  | AppArmor's restriction on **and** the `bwrap` profile loaded | `1` |
  | user namespaces opened, as today | `1` |

- The first state was expected to be state A of L-M, with the tests skipped. **Measured 2026-12-29, it is not:** the runner is Ubuntu 26.04, whose package `apparmor` already brings the `bwrap` profile, so `bwrap` starts and the tests run. It is state B in all but name. **On arm64** (`fence-arm64.yml`, 2026-12-29, commit 18504b2c): Ubuntu 24.04 is state A as installed, the tests are skipped there, and 7 of 7 pass in the other two; Ubuntu 26.04 passes 7 of 7 in all three. State A is then only seen on the trial machine (24.04); the word `IKT_FENCE_MUST` stays off there, because the runner's image may change.
- **For the second state,** before the lines that open user namespaces: `kernel.apparmor_restrict_unprivileged_userns` must read 1. Then the profile is loaded; the step takes it from the package `apparmor-profiles` only when it is not there yet (24.04). If one fails, the step fails: a green step would say more than was tried. The line that unloads the profile later stays as it is, since the file is the same.
- **How many ran:** a filter that matches nothing is green. Each run writes to a file, and the step then looks for the line `test result: ok. 2 passed`, from L-B on `7 passed`. One more test means a new number here, on purpose. A pipe into `tee` hides a failure in this shell, so the look at that line is what decides.

**L-ON.** One commit:

| File | On `main` today | Becomes |
| ---- | --------------- | ------- |
| `host/mod.rs` | `runs_checks()` is `!cfg!(target_os = "linux")` | is `command_fence::never().is_none()`; its comment says which hosts run none. **Its own unit test, of the real function:** `runs_checks_follows_the_lasting_reasons`, true on macOS, Windows and a plain Linux of x86_64 or arm64 |
| `host/command_run.rs`, `proxy` | returns early on every system but macOS | is `way_out` |
| `tasks/checks.rs`, `HASH_VERSION` | `2` | `if cfg!(target_os = "linux") { 3 } else { 2 }`, visible to the tests beside it |
| `tasks/checks.rs`, `void_of` | `hash(1).as_ref() == Some(approved)` | `(1..HASH_VERSION).any(\|v\| hash(v).as_ref() == Some(approved))` |
| `tasks/check_runs_tests.rs`, `a_list_approved_before_checks_ran_is_void_until_approved_again` | version 1 | each version in `1..HASH_VERSION`; on Linux that includes 2 |
| `host/tests.rs`, the two exact lists of caps | leave `checks.run` out on Linux | one list for all three systems (these tests do not run on WSL) |

**What stays, for good:** `checks_off()` with its test flag and all its uses, those of R10 at the start, at the resume and in the stage too; the branch of P14 in `items.rs`; `wf::checks_not_run`; the tests named `a_host_that_runs_no_checks_…`; the push of the cap by `runs_checks()` in `server.rs`. Only comments that say "Linux until R4b" change. Checks: `--lib runs_checks`, `--lib a_list_approved_before`, `--lib checks`, the two tests of the caps by name, both clippy lines, then CI on all three systems.

**Before L-ON is pushed**, all of these:

1. the seven tests of L-S and L-B are green in CI in both states with `IKT_FENCE_MUST=1`, and on the arm64 machine, where `--lib command_filter` has also compared the call numbers of that processor (x86_64 done in CI for L-S; on arm64 the filter was tried by hand 2026-12-29 and answered as expected, the Rust tests have not run). On arm64 they run before M1 to M9, since those rest on the filter;
2. M1 to M6, M8 and M9 passed on L-B, M7 and M10 on the commit of L-ON, and security has read the report;
3. nothing in `command_filter.rs`, `command_fence.rs`, `command_proxy.rs` or the start of `command_run.rs` changed since, or M1 to M8 are run again;
4. all three commits of R10 are on `main`;
5. no socket of M9's list can start work, or its folder is hidden (done 2026-12-29: the list is empty);
6. the PM has answered Q8.

If a refusal of M3 or a canary of M8 is open, L-ON does not go in; 10.3 says what follows.

**L-W.** No new reason on the wire: an older Desktop would read an unknown one as "this system has no sandbox". `bubblewrap` already means "not there, or does not start", and the words now say both. Our text recommends **the profile for `bwrap`**, never turning off the system's limit: the limit is for every program of the machine.

- `SandboxGuard.tsx`, reason `bubblewrap`: "Máy này thiếu bubblewrap, hoặc hệ thống không cho nó chạy. Nếu chưa có, cài bằng: sudo apt install bubblewrap socat. Nếu đã có, thường là do AppArmor (Ubuntu 24.04 trở lên): nạp profile bwrap-userns-restrict bằng: {command}. Không cần tắt giới hạn của cả máy. Host dò lại sau một phút."
- `{command}`, as measured on Ubuntu 24.04.5 (2026-12-28): `sudo apt install apparmor-profiles && sudo cp /usr/share/apparmor/extra-profiles/bwrap-userns-restrict /etc/apparmor.d/ && sudo apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict`. That it holds after a restart is measured before this goes in, and so is what else the package `apparmor-profiles` puts on the machine: it brings profiles for other programs too (from knowledge). **On Ubuntu 26.04 these commands are wrong:** the profile is already in `/etc/apparmor.d/`, and that package no longer has the file (the `cp` would fail). The words must fit both, or name no command where `bwrap` already starts.
- **The two sentences about runs (this one and `userns`) are texts of the PM's.** They go to the PM together (Q7), before they are built.
- `checks.ts`, `noRunWords("linux")`: from L-ON on most Linux hosts run checks, so it names the machine: "Kiểm tra có hàng rào chưa chạy được trên máy Linux này ở bản này." / "Fenced checks do not run on this Linux machine in this version yet." It is right for an older host too. AC54, 10.7 and the sentence table of 15.3 in the spec change with it.
- `ChecksCard.tsx`, the warning that the machine cannot fence: with `os` `linux` one more sentence, "Trên Linux, bubblewrap có thể chưa được cài hoặc đang bị AppArmor chặn. Cách mở: Cài đặt › Agent, mục Sandbox." A pure function in `checks.ts` by `os`, with its check. It stands on the card and in the question.
- `phone_ops.rs`, reason `bubblewrap`: "máy thiếu bubblewrap hoặc AppArmor chặn nó".
- The sentence for `userns` changes with the answer to Q7 (2026-12-29). Where the host runs no checks, it leaves out that checks are fenced.

**L-D, the words for 10.2** (the EM writes them in; "What it does not protect"):

Written into the spec 2026-12-29:

- *On both systems, a socket in the check's own folder can be reached, whoever listens on it.*
- Instead of "On Linux, a socket in a folder the check may read can be reached": *On Linux, a check can reach a socket that another program keeps in a folder the check may read. If that program runs commands, the check can start work outside its fence.*
- Instead of "On Linux, `--unshare-net` may not cover every type of socket. This is not measured", once the tests of L-S have passed: *On Linux, a program in a check makes sockets of four families only: unix, IPv4, IPv6 and netlink. `io_uring` and the kernel's key store answer as if they were not there. A 32-bit program does not run in a check.*
- *On Linux, when the temporary folder of a second ikeTerm host lies in the folder that is checked, or in another folder the fence shows, the check can use the proxy of that host's check while it runs: the domains listed there.*
- *On WSL, and on a processor other than x86_64 and arm64, no check runs: the host does not offer them.*
- In the table of the ways: `socat` counts only in a read-only mount (L4); with no carrier no proxy is started (L10); `/usr/local/var` and all of `/nix` but the store and the profiles are not shown.

## 11. For the PM

**Q1. Accepted by the EM 2026-12-28: `socat` is installed by hand.** The check says "Không có mạng" and names it. Later, the `.deb` and `.rpm` packages can also recommend `bubblewrap` and `socat`.

**Q2. Answered 2026-12-28** (10.7, AC63): the question of "Lưu và duyệt" shows one of two network lines.

**Q3. Answered 2026-12-28** (10.2): NixOS is a known limit.

**Q4. Answered 2026-12-28: yes.** The machine is ready: a virtual machine, Ubuntu 24.04.5 arm64, kernel 6.8, `bwrap` 0.9.0, `socat` 1.8.0.0, `/bin/sh` is `dash`, and no folder of the Mac is mounted. The Desktop can use it as a remote host for M10.

**Q5. Accepted by the EM 2026-12-28: "Xong" at L-ON is held as section 9 says**, and the release note names it.

**Q6. Decided by the EM 2026-12-28: option (a), L12.** `runs_checks()` stays and asks about the host. The option not taken: remove it, refuse in `fence()` only, and hold "Xong" there. Every close on WSL would then need "Đóng dù chưa đạt", and the phone could never close: P14 was decided against exactly that.

**Q8. Open, for the PM (the EM asks): P14 now has no end on some hosts.** The PM said yes to "a host that runs no checks does not hold 'Xong'" while it meant "Linux, until R4b". After L-ON it means WSL and other processors, with no date. **PM, 2026-12-28: (a) for WSL.** Other processors follow the same reason and the same code (EM); the PM is told.

- **(a) It stays so there (recommended).** Nobody can run a check on such a host, so a hold could only be overridden. The page says beside the list that checks do not run on this machine, and a workflow with checks in a stage is refused, never passed.
- (b) "Xong" is held there and closes only with "Đóng dù chưa đạt". The owner is told each time, and the phone never closes such a Việc.

Proposed words, if (a):

- **14.1**, instead of its first paragraph: *A host that runs no checks does not hold "Xong" for them. That is Linux under WSL, and Linux on a processor other than x86_64 and arm64; until R4b it was every Linux host. `check.unmet` answers the empty list, and `item.close` closes as it did before checks. The host still lists `item.close_unmet`, and no `item.closed_unmet` row is written. Why: no check can run there, so a phone could never close such a Việc, and the Desktop would have to override every time. It has no end date: for WSL it ends when a check's fence has been measured there. A `bwrap` that is missing or blocked does not make such a host: its checks run "Không rào" and hold "Xong". This empty answer is not a pass for a stage (13.5): a workflow with checks in a stage is refused there, `checks_not_run`, at its start, at its resume and in the stage.*
- **AC45**, its P14 line: *On a host that runs no checks (Linux under WSL, or on a processor other than x86_64 and arm64; 14.1) "Xong" is not refused for checks, for as long as the host runs none; `check.unmet` answers `[]` and the close goes through, with no `item.closed_unmet` row.* AC47's line stays as it is.

**Q7. Answered by the PM, 2026-12-29: (a). The sentence for runs (`userns`) says the opposite.** Today it tells the owner to turn the system's limit off and to unload the `bwrap` profile (IKE-230). An owner who loaded the profile for checks reads it next, since runs are still not fenced.

- **(a) Say what is so, and offer no command (recommended):** "Kiểm tra đã có hàng rào. Lần chạy tác tử thì chưa: AppArmor của máy chặn user namespace lồng mà sandbox của Claude Code cần." The way we know turns the limit off for the whole machine, so it moves to the documentation, with its price. It changes a text of the PM's.
- (b) Keep today's sentence, with its price added.
- (c) First look on the trial machine for a narrower profile that fences runs too. It can follow (a), as a ticket of its own; nothing here waits for it.

## 12. For `security-reviewer`

L1 to L7 were read on 2026-12-28: GO with conditions. L11 the same day: GO with conditions. Still to read: the code of L-A; L-S before the first run of its two real tests; L-B with L-CI before the first run; L-ON; the private tests before their run and the report after.

1. The text of section 5: every argument in quotes, no folder in an address, descriptor 3 closed for both uses of `socat`, no variable set.
2. No start mark without the proxy's own `403`.
3. An error of the way out never changes `fenced`, and never becomes a start without the fence. An error of `fence()` never becomes "no network". The two are told apart by the call, never by the text.
4. L3: the two Nix folders, and whether anything that listens can lie under them (M9).
5. L4 and L5 give no network, start no proxy, and are never an error that stops the check.
6. The proxy's rules hold directly on the socket, not only through the port.
7. The proxy is dropped before the temporary folder is removed, and before the check counts as over.
8. L-B with Linux off: the three locks are in place (the refusal of `check.run`, the early return of the worker, the return in `command_run::proxy`), and only tests call `way_out` past the third.
9. L-ON: the version of the hash and the cap are in one commit, and no list of a lower version reads approved.
10. L-S: the order of the filter's answers, the two descriptors, and that every way to lose the filter ends with no start mark. The three key calls answer `ENOSYS`; security asked for "refused" and named no answer.
11. L-ON: `fence()` and `runs_checks()` ask one function.
12. This file and its words: see the note at its top. No released version has checks (the EM, 2026-12-28: 0.0.20 is of 2026-12-15, the first commit of checks of 2026-12-25).

## 13. Risks and what is left out

| Risk | Control |
| ---- | ------- |
| The check's fence itself fails on Linux, where it was never tried | the `carrier_` tests in CI from L-B on, M3 and M8 before L-ON; until then no Linux host runs a check |
| WSL under a kernel of the owner's own, with none of the marks | not seen by `wsl`; accepted until WSL is measured |
| A tool of an owner needs a call the filter refuses (a 32-bit program, `io_uring` with no other way) | the tool's own message; 10.2 names it. Most programs fall back when `io_uring` answers `ENOSYS` (from knowledge) |
| A kernel or an old `bwrap` without filters | `bwrap` does not start: "Không chạy" |
| A `socat` that behaves otherwise than described | the `carrier_` tests; without the `403` nothing runs |
| "Không chạy" does not say that `socat` is broken | accepted: the host cannot tell which part did not start |
| "Không có mạng" tells the owner to install `socat` also when the cause is another one (L4, L5, a proxy that does not start) | accepted: rare, and the row holds only "no network". The host's log has a fixed line without the cause |
| `bwrap` ends before all processes inside are gone (the kernel ends them just after) | `carrier_starts_clean_and_ends_whole` and M5; if either fails, the runner must wait for them before the folder is measured |
| The code of L-B changes between the trial and L-ON | condition 3 of L-ON |
| The real-Linux tests do not run on a Mac | almost all of it is pure or runs under `/bin/sh` on a Mac; the rest is compiled there |

Left out: IPv6 inside the fence (the variables name `127.0.0.1`); a program that ignores the proxy variables; a second carrier for hosts without `socat`; any change of the fence for runs; a fence on Windows.

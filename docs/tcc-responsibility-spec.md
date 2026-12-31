# Unattended runs without ikeTerm's macOS permissions (IKE-359)

Status: draft, 2026-12-22. Waits for section 2 and the spike of section 4. macOS only.
Related: `docs/macos-signing-spec.md` (IKE-356).

## 1. Goal

On macOS, a run that nobody started by hand is judged by macOS as itself, so it does not use the permissions the user gave ikeTerm (Accessibility,
Screen Recording, folders). Terminals the user opens keep them. Since IKE-356 a grant lasts across builds, so this gap lasts too. `PLAN.md:422`:
"host disclaims TCC responsibility for runs nobody started by hand".

"By hand" is the existing `sandbox::by_hand` (`src-tauri/src/host/runtime/claude/sandbox.rs:386-388`), with no second definition: `by` is `desktop`
or starts with `plan:`. Everything else is not by hand, also an empty or unknown value (`sandbox.rs:390-393`: `rule:<id>`, `discord`,
`phone:<device id>`, `extension:<id>`, `bot`). So a `plan:<id>` step keeps the grants.

Affected: macOS users whose rules, phone or extensions start runs. Windows and Linux: no change.

## 2. Open questions (Q1 to Q3 decide whether this is viable)

### Q1. A separated run whose folder is in a protected place

Protected places: `~/Documents`, `~/Desktop`, `~/Downloads`, iCloud Drive, removable disks. Many repos are there, this one too. A linked worktree
under `~/iketerm/workspaces` still reads its repo's git folder (`src-tauri/src/host/runtime/mod.rs:114-116`). Expected, to measure (M3): macOS asks
for, or denies, folder access to the run's own program. Nobody is there to answer.

"Keep folder access, lose only Accessibility and Screen Recording" is not offered: we know no way to disclaim one permission type and keep another
(not verified, M3 and the architect).

| Option | Result |
| ------ | ------ |
| A. Separate every run not started by hand | Full coverage. The user may have to allow the run's program once per place. Unusable if that answer does not last (M4). |
| B. Separate only when the run's folder and git folder are outside protected places | No broken runs. Repos in `~/Documents` get no protection, and the user may think they do. |
| C. A setting, off by default | Nothing changes unless chosen. More UI and two behaviours to test. |
| D. Do nothing: keep the rule "grant Accessibility and Screen Recording per session only" (`macos-signing-spec.md` D8) | No code. Unattended runs keep whatever ikeTerm has at that moment. |

**Recommendation:** decide after the spike. A if M3 and M4 show that one Allow is enough and lasts. Otherwise D, and close the ticket.

### Q2. The mechanism (architect answers)

- Is there a public API? We believe `responsibility_spawnattrs_setdisclaim` is a private symbol that some open-source tools use. **Not verified.**
- Can both spawn paths carry it? Headless runs use `std::process::Command` with `pre_exec` (`host/runtime/claude.rs:644-673`). Terminal runs use
  `portable_pty` (`host/session.rs:85-108`). We believe the attribute needs `posix_spawn`, and that neither path lets a caller set it. **Not verified.**

No-go: the symbol is missing or has no effect on a supported macOS (M2); it needs a fork of `portable_pty`; the run loses its terminal, its stop or
its Claude login (M5).

If it works only through a private symbol, the PM decides: A. accept it, and follow Q4 when it is missing; B. no private API, close the ticket.
**Recommendation:** A, if the architect confirms a fallback that cannot crash the host.

### Q3. A test that is not vacuous

`screencapture -x` fails anyway while ikeTerm has no Screen Recording grant, and it has none now. The fence alone may also block it. So a failure
counts only when a control passes: same build, same grant, same fence, started by hand.

| Option | Result |
| ------ | ------ |
| A. The owner turns Screen Recording on for ikeTerm Dev for the check, and off after | Proves the denial. Needs the owner at the machine. |
| B. Only read which process macOS holds responsible | No grant needed. Proves attribution, not denial. |

**Recommendation:** A once for acceptance (AC1, AC2, AC5), B for repeat checks (AC3).

### Q4. Separation cannot be applied (symbol missing, spawn refused)

- A. Refuse the run, as `unattended_refusal` does without a fence. Safe, but a macOS update can stop every unattended run.
- B. Start it as today and record that it was not separated.

**Recommendation:** B. This is a second layer; the fence stays the first one.

### Q5. The phone bot's own `claude` call (`host/tasks/phone.rs:339-361`)

It is not a run with a `by`. A phone message starts it, and it can read files of allowed repos but runs nothing (`phone.rs:336, 349-350`).

- A. Separate it too. It then meets Q1 for every repo it reads.
- B. Leave it as it is.

**Recommendation:** B.

## 3. Today (read in the code)

- The app starts the host detached with `setsid` (`host/detach.rs:10-33`, `host/client.rs:266`). At login a LaunchAgent can start it instead
  (`host/autostart.rs:19-29`). We expect `setsid` not to change macOS responsibility (to measure, M2).
- One function, `Session::launch` (`host/session.rs:84-108`), starts the user's terminals (`host/server.rs:806`), task terminals
  (`host/tasks.rs:497-498`) and interactive runs (`host/runtime/claude/interactive.rs:366`). Headless runs start in `host/runtime/claude.rs:644-673`.
- Neither `Spawn` at `tasks.rs:497` nor `RunRequest` (`host/runtime/mod.rs:81`) carries `by`. The run's record has it: `run_decider` answers
  `desktop` outside a Plan or workflow run, else the task's decider (`tasks.rs:351-353`).
- A raw terminal (`Command::Spawn`) has no `by`. It needs the Desktop role (`host/roles.rs:40-156`), so it is by hand.
- Measured in this repo: a signed Dev terminal reads `~/Documents` under ikeTerm Dev's grant (`macos-signing-spec.md` section 8, AC5). **Nothing about
  runs, Screen Recording, Accessibility or disclaiming is measured.**

## 4. Spike before the design (all to measure)

On the signed ikeTerm Dev app only, never the installed release app. `claude` only with `--model claude-haiku-5-5`. The owner is at the machine.

| M | Question |
| - | -------- |
| M1 | What does `screencapture -x` do (exit code, message, image) with and without the grant, in a Dev terminal and in a fenced run started from the Desktop? With ikeTerm's grant on, what does it do in a **disclaimed** child: silent denial, or a prompt naming the run's program? The same for one Accessibility action. Does a new grant reach a host that already runs, or must it restart? |
| M2 | Who is responsible for a headless and a terminal child, host started by the app and by the LaunchAgent? Does disclaiming change it, do the run's own children (shell, hooks) stay with the run, and can a test read this? |
| M3 | A disclaimed `claude` in a repo in each protected place, and in a worktree whose git folder is in `~/Documents`: read, write, commit. Prompt, denial or hang? Which name is shown? |
| M4 | After one Allow, does it hold for the next run, after a `claude` update and after an ikeTerm rebuild? |
| M5 | Is a disclaimed `claude` still logged in, with no keychain dialog? If it asks to log in, stop. Never log in. |
| M6 | With the screen locked, what does a run that meets a prompt do, and for how long? |

### Results so far (EM, 2026-12-22, macOS 27.2.1, signed ikeTerm Dev, a small C probe; no permission was asked for)

- **M2, mechanism.** `responsibility_spawnattrs_setdisclaim` and `responsibility_get_pid_responsible_for_pid` exist and work from `posix_spawn`. They are found with `dlsym`,
  so a missing symbol can be noticed at run time. No public header was looked for.

  | Process, in a terminal of a host whose app is open | Responsible |
  | -- | -- |
  | the terminal's process, a plain child in its own session (`setsid`), that child's child | the ikeTerm Dev app |
  | a disclaimed child | itself |
  | a plain child of the disclaimed child | the disclaimed child |

  So `setsid` changes nothing, the children of a separated run stay with the run, and a test can read all of this without a permission.
- **M2, new: the app that started the host matters.** The responsible process is the app, not the host. When that app has been closed, the host and
  every process it starts answer "itself", also after the app is opened again (the old host is kept). ikeTerm's grants were not tried in that state.
  Seen for a Dev host and for the release host. So today the gap of this ticket is open while the app that started the host is open.
- **Still to measure:** the LaunchAgent case of M2; M1, M3, M4, M5 and M6, which can put a macOS dialog on the owner's screen. Add to M3: in a terminal of a
  host whose app was closed and opened again, does `ls ~/Documents` still work, and under which name does macOS ask? If it asks per program, that
  is a fault of its own for terminals opened by hand.

## 5. Stories

- As a user, I can let a rule, my phone or an extension start a run, so that it cannot use the permissions I gave ikeTerm.
- As a user, I can keep using a terminal I opened with those permissions, so that my own work does not change.

## 6. Acceptance criteria

Assumes the recommended answers (Q1 A, Q4 B, Q5 B). macOS unless named. "Owner" means the owner is at the machine. `manual` criteria need the real app
and belong to the phase QA round.

- **AC1** (manual, owner). With Screen Recording on for ikeTerm Dev, a fenced headless run started from the phone cannot capture the screen. Check:
  `screencapture -x` in it gives M1's "denied" result, and the same run started from the Desktop captures. If the fence blocks both (M1), run both with
  the sandbox off and "allow unattended runs without a fence" on (`sandbox.rs:394-396`).
- **AC2** (manual, owner). The same for a run in a terminal that a rule started. Check: as AC1, against the same run started from the Desktop.
- **AC3** (manual; no owner if M2 gives a way to read it, else owner). Runs started by a rule, the phone and an extension are their own responsible process; a
  Desktop run and a `plan:` step have ikeTerm. Check: M2's reading, for a host started by the app and by the LaunchAgent.
- **AC4** (no owner). The choice follows `by_hand`. Check: a Rust test: not separated for `desktop` and `plan:x`; separated for `rule:x`, `phone:x`,
  `extension:x`, `discord`, `bot`, `Desktop` and the empty string.
- **AC5** (manual, owner). A terminal the user opens keeps the grants. Check: in it, `screencapture -x` captures and `ls ~/Documents` shows no prompt.
  Accessibility has no criterion of its own: M1 measures it, and it follows the same responsible process (AC3).
- **AC6** (manual, owner). Unattended work in `~/Documents` still works. Check: after one Allow, a second phone-started run there reads a file, commits and ends
  `succeeded` with no prompt.
- **AC7** (manual, no owner). A separated run is logged in. Check: a rule-started `claude-haiku-5-5` run ends with exit code 0.
- **AC8** (manual, no owner). Stop still works. Check: after stopping a separated headless run and a separated terminal run, no process either one started remains.
- **AC9** (no owner). When separation cannot be applied, the run starts. Check: a test with it unavailable finds the run started and one event-log row
  saying it was not separated.
- **AC10** (no owner). Windows and Linux are unchanged and write no "not separated" row. Check: the `ci` run is green on the three systems, with a test
  that finds no such row there.

## 7. Out of scope

- Runs and terminals started by hand, also an unfenced `claude` the user starts: they keep ikeTerm's grants. The same for `plan:` steps.
- The host's helper programs (git, voice transcription) and the phone bot (Q5).
- Remote hosts, Windows, Linux, notarization, hardened runtime.

## 8. Risks

- **Not a boundary for unfenced runs.** An unfenced process of the user can already borrow ikeTerm's grants by injection
  (`macos-signing-spec.md:181`, risk 1). This step protects mainly against fenced runs and accidental use.
- An unattended run may wait on a prompt nobody sees (M6).
- A grant the user gives the run's program at a prompt stays with that program, for later unattended runs too (to measure, M4).
- Separated runs also lose other grants ikeTerm has, such as Automation or Full Disk Access (to measure). A workflow that needs one stops working.
- A private symbol can change in any macOS update.

# Heavy terminal output (IKE-415)

Status: built, 2026-12-25 (f3bae3a9, bcad5fc0); the measurements after it are in section 9, AC15 does not hold yet. **Section 10 is the fix (part 3, IKE-419): built 2026-12-26, its measurements on the real app are still to be written into section 9.** The PM's decision of 2026-12-26 (10.2, "The host's own speed") adds a brake to it: AC24, 10.5 and T4. Module: Terminal (`docs/terminal.html`).

## 1. Goal

A program may print any amount of text, with the ikeTerm window in front or hidden, and:

- the app stays usable and its memory stays bounded in the terminal itself;
- no text disappears without a word;
- a build is never made to wait because its window is hidden (it may be slowed to the speed of the host itself, 10.2);
- Ctrl+C on a flood shows the prompt again soon.

## 2. Today

Measured on ikeTerm Dev (debug build, `document.visibilityState` "hidden"), 19.7 MB of `cat` in a Shell tab: `cat` ended in 0.8 s; the app used about 6 s of CPU, the host 2.4 s, the page about 3.5 s in the first 90 s; after 90 s the terminal had not yet answered a cursor query printed after the text. An earlier count gave 19,476 events for the same text.

By reading:

- Each `Event::Output` becomes one `pty-data:<id>` event (`LinkCore::handle`, `src-tauri/src/pty_host.rs`), and each event is its own script in the page.
- xterm parses in slices of 12 ms and continues with `setTimeout` (`WriteBuffer.ts`). It never cuts a chunk: a slice parses at least one whole chunk. With thousands of small chunks and timers slowed to about one a second (the likely reason, **not proven**), a hidden page parses about 12 ms worth of text each second.
- Past 50 MB waiting, `term.write` throws and that text is lost with no word to the owner.
- Five queues have no limit: host session to connection, connection writer, client reader to `pump`, Tauri's own queue of scripts for the page, and xterm's write buffer.

## 3. Acceptance criteria

Sizes are in characters of the string (a JavaScript string length) in the page and in bytes in Rust.

**Grouping (Desktop)**

- **AC1** 2,000 pieces of 10 KB of one session that arrive within one instant leave as at most 90 events. Their text joined is the same, in order, and `seq` after each event is the `end` of the last piece in it.
- **AC2** The first piece after 8 ms without an event for that session leaves at once. A held piece leaves at most 8 ms after the **first** held piece came, however many follow (on Windows the system timer may add some ms).
- **AC3** No event carries more than 256 KiB, unless a single piece from the host is larger.
- **AC4** Held text of a session leaves before its exit event, its state event and `host-lost`. A second session's output is neither delayed past AC2 nor mixed in.
- **AC5** Output, exit and state from a remote host are still dropped, and no record is kept for them.

**The page's feed**

- **AC6** xterm is handed one chunk at a time, of at most 128 KiB while the page is visible and at most 4 MiB while it is hidden (a single larger piece goes whole). A flood of 60 MB makes no `term.write` throw.
- **AC7** With 16 MiB or less waiting, nothing is skipped: the text handed to xterm is the text that came, character for character.
- **AC8** Past 16 MiB waiting, the oldest waiting text is skipped and at least the newest 4 MiB is kept. What came equals what was handed plus what was skipped. The words in the place of the gap say how many MB were skipped: a line in a Shell tab, a tile in the strip in a tab started with a command (Claude) or while a full-screen program runs. Never more than 32 MiB waits: when there is no clean place to cut by then, all that waits is skipped, up to the next clean end (then less than 4 MiB is kept).
- **AC9** After a skip the terminal is in the mode the skipped text left: alternate or normal screen, bracketed paste, mouse tracking, application cursor keys, cursor shown or hidden, scroll region, colours of the text, title. No half sequence is shown as text.
- **AC10** A cursor query or device query in the skipped part is still answered (once for the same query, however often it stands there).
- **AC11** A skipped picture is not drawn and none of its data shows as text. The notices of skipped text ("too big", "not kept") still appear. **Exception for part 3:** a skip by the host names no pictures and no notices; the words about skipped output stand for them (advisor, on the PM's delegation, 2026-12-25).
- **AC12** `[Process đã thoát]` comes after all output, and so does the text the guard held back. A notice is never written inside an escape sequence.
- **AC13** Closing the tab drops what waits: nothing is written to a disposed terminal.

**Real app (measured on the Dev app, once for the step)**

- **AC14** 12 MB of `cat` with the window hidden, then the cursor query of section 2: answered within 15 s, with no words about skipped output. (Below the limit on purpose: with more, the skip alone would make this pass.) The same 12 MB is measured before the change, to compare.
- **AC15** `yes` for 30 s, then Ctrl+C: the last change on the screen comes within 5 s with the window visible, 15 s hidden. During the flood the app and the host each stay within 100 MB above what they held before (added with part 3), and one minute later the app, the host and the page's process hold no more than 150 MB above it.

AC14 and AC15 are targets. AC14 holds; AC15 fails (section 9). AC16 to AC24, for the fix, are in section 10.3.

## 4. Design, part 1: grouping in `pump`

Only `LinkCore::pump` changes, so a host of any version that is already running profits. `handle` stays as it is: links to remote hosts use it directly.

- A small type `Grouper` in `pty_host.rs` holds, for each session, the time of its last event, the held text, its `end` and the time the first held piece came. It is a pure function of (event, now) and returns the events to emit, so the test gives the time and no test depends on the clock.
- `Output`: with nothing held and the last event 8 ms or longer ago, it leaves at once. Else it is appended; if the sum would pass 256 KiB, the held text leaves first.
- `pump` waits in `recv_event` until the earliest deadline (500 ms when nothing is held) and after **every** return emits what is due, so one flooding session does not hold back another.
- Every event that is not `Output` first empties all held text. This is one rule and covers exit and state. A lost connection does the same before `mark_lost` and `host-lost`.
- What leaves goes through `handle` as one `Event::Output { seq: first, end: last, text }`, so `LinkCore.seq` moves only when the text is emitted. For a remote link nothing is grouped: the event goes straight to `handle`, which drops it.
- An exit removes the session's record in the `Grouper`.

The host's read loop is not touched: the answer to ConPTY's cursor query lives there.

## 5. Design, part 2: a page that is behind

### 5.1 Options

| | What | Verdict |
| - | ---- | ------- |
| A | The page stops feeding its terminal and, once drained, starts again from the host's ring through `pty_attach` | Not taken: does not hold, see 5.2 |
| B | A brake: the host stops reading the program | Not taken: a build would wait for a hidden window, or the brake needs an exception that is again a skip. It also needs a new command and a rule for old hosts |
| **C** | **The page keeps the waiting text in its own queue, hands xterm one chunk at a time, and past a limit skips the oldest waiting text** | **Chosen**: no change in the host, in the protocol or in the event; nothing can be lost between two streams |

### 5.2 Why the ring does not hold

- **Order.** Each attach has its own forwarding thread in the host (`host/server.rs`, `Command::Attach`). After a new attach the old thread may still send what it holds, among the first pieces of the replay. The page receives bare text with no `seq`, and the answer of `pty_attach` travels on another path than the events, so the page cannot tell old text from the replay nor place a `reset` between them.
- **Modes.** The ring holds 4 MB and no modes. What was set before its first byte is unknown to the page. A `reset` before the replay also loses the modes set long before the flood.
- **Queries.** The replay takes them out, and the host does not answer while an attached terminal says it does. A program (or ConPTY) that asked in the skipped part would wait for ever.
- **Pictures.** They are not in the ring: also those a live page could have drawn are lost.
- **Exit.** A session that ended sends its exit again at the attach.

### 5.3 The feed

`src/lib/termFeed.ts`, pure, with `write(text, notices, clean, done)`, `hidden()` and `skipped(chars, notices)` given from outside. It sits after the guard and after the resize hold, and in front of `TerminalImages.write`:

`pty-data` event, `pics.filter`, resize hold, **feed**, `pics.write`, `term.write`.

- **Everything of the stream goes through it**: output, the rest the guard gives at the exit, the exit line. (The error lines of a failed spawn and of a refused paste stay direct.)
- **One write at a time.** With nothing in flight a piece is written at once, as today. The feed marks "in flight" before it calls `write`: after a key press xterm parses at once and calls back inside `term.write`. Else it waits. The write's callback joins what waits up to 128 KiB (visible) or 4 MiB (hidden) and writes that. xterm calls the callback inside its slice, so the next chunk is parsed in the same 12 ms: no speed is lost. xterm's own buffer never holds more than one chunk, so its 50 MB limit is out of reach.
- **Clean ends.** `PictureGuard` gets the accessor `clean`: it is in ground and holds nothing back. Each piece carries the value after it, and the feed gives `pics.write` the value of the last piece of the chunk. `#settled` always moves its notices to the held list, but takes and writes them (`#notes.take()`) only after a chunk with a clean end: this covers the guard's notices and those of the picture check alike, and closes the limit noted at `TerminalImages.write`.
- **The skip.** When more than 16 MiB waits: the skipped stretch starts after the first clean end (at once when the write in flight ended clean) and stops at the last clean end that still leaves 4 MiB. In its place stands a gap: the number of characters, the notices, and the state (5.4). A gap that is still waiting is extended by the next skip, not doubled.
- **No clean place to cut.** Clean ends are known only at the ends of pieces, and many large pictures in a row may give none. At 32 MiB all that waits becomes the gap, with one `CAN` in front (it ends what xterm has open), and the pieces that follow go into the gap too until one ends clean. Guard and xterm are then both in ground.
- **Writing the gap.** First the state; in its callback, with everything before it parsed, `skipped()` says the words. Shell tab in the normal screen with no scroll region left by the skipped part (below a region a line feed neither moves nor scrolls, and later lines would overwrite one row): cursor to the last row (`CSI 999;1H`), then the line, dim. Else a tile, and nothing is written: Claude Code outside its full-screen mode may repaint relative to the cursor (not checked), and a line would shift that.

The line: `[đã bỏ qua {size} MB đầu ra: chương trình in nhanh hơn terminal đọc kịp]`, in English `[{size} MB of output skipped: the program printed faster than the terminal could read]`. When the text after the gap is longer than the scrollback the line scrolls away with the rest, which is right: then nothing the owner could have scrolled to is missing.

**As built, after the reviews (these win over the points above):**

- After a chunk larger than 128 KiB the callback's work waits one microtask, so xterm empties its buffer first. Without it xterm keeps up to 50 finished chunks.
- A notice is written only when nothing of the stream waits and no sequence is open; so it never splits a line that is still coming, and it is said as often as before.
- The exit line is a chunk of its own and is never skipped. When the stream stops inside a sequence, a `CAN` goes before it.
- The words of the gap and every notice start with a reset of colours and character set, so a program cannot hide them. `ESC 7` and `ESC 8` around the words bring the program's back. Not brought back: a base set of line drawing that the program leaves and enters again by `SO` and `SI`.
- A scroll region belongs to its screen, as in xterm: leaving the full screen drops the region set there. Regions are followed for both screens and written last; that can add `?47l`, `?47h` or `CSI r` that were not in the stream, and moves the cursor home.

### 5.4 The state of what is skipped

A scan of the skipped text (whole sequences only, since both ends are clean) keeps the sequences that set something or ask something, and drops the rest:

- `CSI ... h`, `l`, `m`, `r`, `n`, `c`, `SP q`, `! p`, `$ p` (with their `?` and `>` forms); `ESC =`, `ESC >`, `ESC c`, `ESC ( ) * +` with their final byte; `OSC 0, 1, 2, 4, 8, 10, 11, 12, 104, 110, 111, 112`; `DCS $ q`.
- **One rule: of each distinct sequence only the last one stays, in the order of these last places.** Each of them sets a field to a fixed value, so the end state is the same as with all of them. A query stays once: a program that waits for its answer has asked once.
- Titles count as one sequence for each number, and so does `OSC 8`. A reset of the colours (`CSI m`, `CSI 0 m`) removes the colour sequences before it. At most 64 colour sequences and 1,000 others are kept, the newest: `ponytail:` comment with this limit.

Does it hold for what matters?

| | |
| - | - |
| Modes, alternate screen, scroll region, colours, title | Yes, also when set in the skipped part |
| Queries | Yes: the terminal answers them itself, with its cursor at that time |
| Pictures | The skipped ones are not drawn; the line says output was skipped |
| Notices, exit line | Yes, in order |
| Lines | Those within the last 4 MiB stay. The scrollback is 10,000 lines, so for lines below about 400 characters only what would have scrolled away is skipped |
| The screen of a full-screen program | **Not fully.** Its mode is right, its picture is what the kept text paints. A program that repaints corrects it with its next frame; one that floods 16 MiB and then stays silent does not until it repaints (a resize or its own redraw key). Accepted: no such program is known to us |
| Cursor position | No. A flood of lines leaves it on the last row, where it most likely was. A program that repaints relative to it may leave a few wrong rows until it clears the screen. Accepted, for more than 16 MiB behind |
| Saved cursor (`ESC 7`), tab stops | No. Accepted |

## 6. The slow parsing in a hidden page

**The part in our hands is the size of a chunk, and part 2 changes it on all three systems** (if slowed timers are indeed the reason, which AC14 shows): a slice parses its chunk whole, so 19.7 MB in chunks of 4 MiB need about five timer ticks, not hundreds. A private entry of xterm (`writeSync`, `handleUserInput`) could avoid the timer altogether. Not taken: `writeSync` is deprecated and does not wait for asynchronous handlers, and the other is reachable only through private names or by faking user input.

**Tauri's `backgroundThrottling: "disabled"`** (window configuration, in the installed version) may remove the slowing itself. By its documentation it exists on macOS 14 and later only, and it speaks of a view "that's not in a window", so it may do nothing for a covered window. It also costs battery. It is **not part of this step**; M1 measures it. Whoever tries it puts the key also into `tauri.macos.conf.json` and `tauri.e2e.conf.json`: each has its own `windows` list.

**In front of the page.** The queues from the host to the page stay without a limit. They grow only when `pump`, the main thread or the page's receiving is slower than the program, and grouping makes each of these cheaper. AC15 measured that this is not enough. The limit is not put in `pump`, as this file said before: the largest queue is in the host, where `pump` does not see it. Section 10.

## 7. Versions, platforms, security

(Parts 1 and 2. For part 3 see 10.4.)

- The host, the protocol, `pty-data`, `pty_attach` and `e2e/mock.ts` do not change. Old host with new Desktop and new host with old Desktop work as today.
- No branch for a system. ConPTY's query is covered by AC10.
- **`security-reviewer` reads T2, briefly.** No secret, grant or command is involved. But the guard and xterm must agree on whether a sequence is open: that agreement was a blocker in the review of the terminal pictures (the comment above `PictureGuard`), and T2 removes text between them. What to check: cuts only from clean end to clean end, the one exception at 32 MiB (`CAN`, then nothing until a clean end), and that the kept sequences are a part of what the guard let through. Part 1 needs no security read.

## 8. Tasks

T1 and T2 share no file and no contract changes, so neither waits for the other.

**T1, `rust-engineer`, standard. After V4-1 is pushed** (the same file).
Files: `src-tauri/src/pty_host.rs`. Covers AC1 to AC5.
Section 4. Tests: the `Grouper` alone with given times (AC1 to AC4), and one with the `Page` fake over a real local link (a program that prints a lot and ends: same text, exit after it). Checks: `cargo test --manifest-path src-tauri/Cargo.toml --lib pty_host`, clippy.

**T2, `frontend-engineer`, critical. Can start now**; its lines in `package.json` and `en.ts` go in after the V4-1 changes to those two files are committed.
Files: `src/lib/termFeed.ts`, `src/lib/termFeed.check.ts` (new), `src/lib/termImages.ts` and `src/lib/termImages.check.ts` (accessor `clean`), `src/components/terminalPictures.ts` (`write` with `clean` and `done`, one method for the gap's words), `src/components/TerminalView.tsx`, `src/lib/en.ts`, `package.json`. Builds AC6 to AC13; its own check holds AC6, AC7, AC8 and AC13.
Sections 5.3 and 5.4. The check drives the feed with a fake `write` that calls back on demand: 60 MB in small pieces; just below and just above 16 MiB; cuts with a picture and with a `CSI` split between pieces; two skips before the gap is written; hidden and visible; a callback that comes inside `write`; 40 MB with no clean end, then one; disposal with a write in flight. For the state: a random mix of the kept sequences gives the same end state in a simple model with all of them and with the reduced list. Checks: `npx tsc --noEmit`, both `.check.ts`, lint, prettier.

**T3, `qa-engineer`, standard. Written together with T2, run after it.**
Files: `e2e/terminal-output.spec.ts` (new). Holds AC9 to AC12, with the real xterm.
A flood through the mock's `pty-data` with the alternate screen, bracketed paste and mouse switched on in the part that is skipped, a query there, then the exit: `term.modes`, the active buffer, the line or the tile, one `pty_write` with the answer, the exit line last. All pieces of the flood are emitted in one task of the page, so xterm cannot parse between them and the skip is certain.

**M1, EM, on the Dev app, after T1 and T2.** AC14 and AC15, on the same build kind as section 2; the "before" values are taken before T2 lands. Then, once, AC14 with `backgroundThrottling` disabled, to know if it is worth a ticket. Back up `~/.iketerm-dev` first.

Then `code-reviewer` on all, `security-reviewer` on T2, and the flow page (skill `docs-sync`) by the EM.

**Out of scope of parts 1 and 2:** a brake, limits on the queues in front of the page (now section 10), a larger ring, a setting for the limits, the order of old and new text after a second attach (5.2; nothing attaches twice to one view today).

**Risks.** The limits (16 and 4 MiB, 8 ms, 256 KiB) are chosen, not measured; M1 may move them. A chunk of 4 MiB blocks the page for a moment (up to about a second, not measured) if the owner uncovers the window right then.

## 9. Question for the PM

**Q1.** When a program prints faster than the terminal can read and more than 16 MB waits, may ikeTerm skip the oldest waiting part and say so in one line?
(a) **Yes, with the line (recommended).** The program never waits, the newest output is there, and usually only lines beyond the 10,000 of the scrollback are missing.
(b) No, the program waits until the terminal has read everything. Nothing is missing, but a build slows down while its window is hidden. This needs a new design.

**Answered by the PM, 2026-12-25: (a).** ikeTerm skips the oldest waiting part, keeps at least the newest 4 MiB, and says how many MB it skipped.

**Measured the same day, hidden window of ikeTerm Dev:** work in slices of 12 ms, each continued by `setTimeout(0)` as xterm does, got 13 slices in 25 s. The gaps grew from a few ms to about 1 s, and the last one was longer than the rest of the time. So the slowed timers of section 2 are real, and a tick can take longer than a second: AC14 decides whether chunks of 4 MiB are enough.

**Measured after it was built (M1), 2026-12-25, ikeTerm Dev, debug build, the same 19.7 MB in a real Shell tab.** "Read" is the time until the terminal answers the cursor query after the text.

| Window | `cat` ended | Read | CPU: app, page, host |
| ------ | ----------- | ---- | -------------------- |
| hidden, before | 0.8 s | not after 90 s | about 6 s, 3.5 s, 2.4 s |
| hidden for under a minute, after | 0.7 s | 0.7 s | 0.9 s, 0.6 s, 1.4 s |
| hidden for 7 minutes, after | 1.1 s | 3.0 s | 3.4 s, 1.4 s, 1.6 s |
| visible, after | 1.3 s | 1.3 s | 1.2 s, 0.8 s, 1.8 s |

- AC14 (12 MB, hidden for under a minute): 0.6 s. Holds (target 15 s); the 19.7 MB after 7 minutes hold it for a longer hiding too.
- Key to echo, visible: p50 2 ms, p95 4 ms, longest 9 ms (before: 3, 10 and 13 ms, with a busier machine).
- Memory of the page: 226 MB right after the text, 100 MB 45 s later.
- 19.7 MB is above the 16 MB limit, and whether a part was skipped in those runs was not checked. The clean figure is 12 MB, below the limit, after 7 minutes hidden: `cat` ended at 0.6 s, read at 1.9 s.
- **AC15 does not hold, hidden window (two runs, 30 s of `yes`, then Ctrl+C):** the program stopped after 0.1 s; the terminal had read everything after 76 s and 84 s (target 15 s), on a debug build. In that time the app used 76 s and 77 s of CPU, the page 22 s and 21 s, the host 8 s and 9 s. The host's memory rose from 27 to 432 MB and from 14 to 531 MB in the flood; a minute after the end app, page and host were at or below where they began. The text waits before it reaches the page, where the 16 MB limit does not see it.
- In both of these runs the call that typed Ctrl+C (`pty_write`) returned without an error, 18.0 s and 17.6 s after it was made (the time includes the measuring bridge).

**Measured after part 3 (M2), 2026-12-26, ikeTerm Dev, debug build, host started new (0c75f2f1), the program a counting writer of the same line as before, 30 s, then Ctrl+C:**

| | Before (7ff92e05) | After (0c75f2f1) |
| - | ----------------- | ---------------- |
| Window hidden a short time: terminal has read everything after Ctrl+C | 26.6 s (159 MB written) | 2.5 s (725 MB written) |
| Window hidden for an hour: the same | not measured | 1.4 s (587 MB written) |
| Window visible: the same | 0.13 s | 0.12 s |
| Key echo in a second session during the flood, hidden | no answer in 20 s | p50 160 ms and 117 ms, longest 643 ms and 247 ms |
| Key echo in a second session during the flood, visible | p50 2 ms, longest 14 ms | p50 4 ms, longest 19 ms |
| Page memory 60 s after, hidden | 1.3 GB, still 1.26 GB at 45 s | 195 to 320 MB (+125), the same at 180 s |
| Page memory, visible | not measured | 331 to 547 MB at 60 s (+216, over the 150 MB of AC15), 238 MB about three minutes later (93 MB below where it began) |
| Host and app memory | host 190 MB | host +25 MB, app flat |

- The page took 792 `pty-mark` events and 31 `pty-skipped` events, each with a number and a string: the host's skip ran on the real app. 12 MB with the window visible is read after 0.54 s.
- Not like for like: the machine was calmer in the "after" runs (load 2 to 5 against 11), and the program wrote more in 30 s because it is no longer held up by a queue.
- The visible page keeps about 216 MB more for a few minutes (xterm and WebKit), then gives it back (below its start about three minutes later); AC15's memory clause is **not met for a visible page at 60 s**, met for a hidden one.
- A second visible run (echo in a second session from 18 s into the flood): read everything 0.13 s after Ctrl+C; echo p50 2 ms, longest 7 ms; the page went 337 MB (start), 420 MB at the flood's end, 396 MB at 60 s (+59), 215 MB at 180 s (below its start). The first visible run read +216 MB at 60 s from a start of 331 MB, so the 60 s clause held in one of two visible runs and in both hidden ones; both visible pages were below their start by 180 s. Recorded as a deviation of the 60 s clause (advisor, on the PM's delegation, 2026-12-26); the host and the app stay flat and nothing waits on that memory.
- Not measured: Windows and Linux on the real app, a release build; AC24b's 1 s on the real app (the test allows 10 s in a debug build); a new app with an old host (the ignored test `OLD_HOST_EXE`).
- Not measured: AC15 with a visible window (the window stayed hidden in both runs), Windows and Linux. The PM asked for the Dev app only, no release build.

## 10. Part 3: a limit in front of the page

### 10.1 Where the text waits

By reading; nothing was profiled.

- **Host.** The session hands each piece to the attach's own thread, which passes it straight to the connection's queue `out` (`Server::serve`, `host/server.rs`). That queue has no limit, and one thread encodes and writes it.
- **App, first queue.** The reader thread of `HostClient::over` (`host/client.rs`) puts every event in `events`, an `mpsc` channel with no limit. It never waits for `pump`. So there is a second queue, and since that reader waits for nobody, the host's growth means that the path itself (encode, socket, decode) is slower than the program.
- **App, second queue.** `pump` hands scripts to Tauri, which queues them for the main thread and WebKit. Nothing tells `pump` when one has run. Which of the app's two queues held the 200 MB (the app rose from 56 to about 260 MB) is not known.
- **The page's 16 MiB** come after all of these.
- **`out` also carries the answers to commands, first in, first out.** So during a flood every answer waits behind the text. A command gives up after 20 s, and all terminal commands of all tabs run in turn on one thread of the app (`LINE`), each waiting for its answer. A flood in one tab therefore holds up the keys of every tab.
- **Seen in both hidden runs:** the `pty_write` that sent Ctrl+C returned after about 18 s, though the program had the key at once. The shared queue is in that time for certain: the answer is put behind all that `out` holds. The page can add to it, since the answer must also reach the page; how much, the code does not tell. Both calls returned without an error, so all that the host held at Ctrl+C had left it after at most 18 s. The rest of the 76 s was text already in the app, behind its reader: a limit on the host's queue alone would not reach it.

**Where the CPU may go** (about 1.6 cores in the app and as much in the host). 19.7 MB gave 19,476 events: the PTY gives about 1 KB for each read. Each such piece is one JSON frame, one write, two reads and one JSON decode, and `PictureFilter` looks at each character on its way to the ring. All of it, `serde_json` too, is unoptimised in a debug build. The event log takes no output, and UTF-8 is probably a small part. Which of these weighs most needs a `sample` of both processes. The app also needs more CPU for the same text when it has been hidden for some minutes (3.4 s against 0.9 s, section 9).

**What holds the drain is the app**, not the host: after Ctrl+C it used one full core for the whole 76 s (page 22 s, host 8 s). An earlier measurement without xterm gave about 5.6 MB/s for this path, and the 19.7 MB of the table, hidden for 7 minutes, cost the app the same (3.4 s). At that speed 15 s is about 80 MB, wherever it waits. So the fix has to limit **all** that waits, not only the host's memory: 10.2 does it with one sum.

### 10.2 The choice

| | What | Verdict |
| - | ---- | ------- |
| a | The host stops reading the PTY while too much is unsent | Not taken in this form, where the program waits for the page (a brake that waits only for the host itself was added on 2026-12-26, below). The PM chose that the program does not wait. The app is slower while hidden, so a build would be slower because its window is hidden. If the app hangs, the program hangs. The ring and any other client of the session would wait with it |
| b1 | The app skips in front of `pump` | Not taken: the host's queue, the larger one, stays without a limit, and all the skipped text is still encoded and decoded |
| **b2** | **The host skips the oldest text of one attach, and sends only as much as the page has confirmed** | **Chosen**: one limit covers the host, both queues in the app and WebKit's. Skipped text never reaches the app, which is the slow part |
| c | Make the path cheaper | Not enough alone: it moves the point where the path falls behind and sets no limit. One cheap part comes with b2: pieces that wait are joined before they are encoded |

**What may wait after Ctrl+C, and how long it takes at 5.6 MB/s:** in front of `pump`, in Tauri and WebKit together 1 MiB (0.2 s); in the host 16 MiB (3 s), or 32 MiB (6 s) in the rare case with no place to cut. A limit in the host **without** the confirmation of the page would not do: the app's reader would go on taking text into its own queues. The 8 MiB of the brake below, in front of all this, add at most about 0.4 s at the 23 MB/s measured there.

The skip is the rule the PM approved in Q1, with the same numbers and words, one step earlier.

**The host's own speed (decided by the PM, 2026-12-26: "Chậm theo host (Khuyến nghị)").** The skip limits what waits for the page. It does not limit what waits in front of it: the session hands its output to the attach's thread through a channel with no limit, and for coloured output that thread is slower than the reading of the PTY. Security measured it in an optimised imitation, not in the host: 67 MB/s read, 23 MB/s queued, 276 MB waiting in front of the `Backlog` after 6 s and growing.

| What | Verdict |
| ---- | ------- |
| **`read_loop` waits before its next read while more than 8 MiB is in front of the `Backlog`** | **Chosen.** The program slows to the speed at which the host takes its output in |
| A channel with a limit | Not taken: the send happens under the session's lock, so it would block there, and `host.detach`, called from the attach's own thread, needs that lock: both could hang |
| A cheaper list of colours | Not enough alone (security tried it): it moves the point where the thread falls behind and sets no limit |

**What the PM's answer to Q1 means from here on.** "The program never waits" ("Chương trình không bị bắt chờ") now means: **not for the page**. A page that is hidden, slow, hung or gone never stops or slows a program. A program that prints faster than the host itself can take in, mostly with many colours, runs at the host's speed.

### 10.3 Acceptance criteria

- **AC16** A client that attached with `window` and confirms nothing is sent at most 1 MiB of text plus one event. The rest waits in the host: with more than 16 MiB waiting the oldest is skipped and at least the newest 4 MiB stays; never more than 32 MiB waits (as AC8, with its exception). Bytes sent plus bytes told as skipped equal what the session gave this client. With 16 MiB or less waiting nothing is skipped.
- **AC17** For each case of the shared fixture, the terminal state the page keeps from the reduced text of the host is the one it keeps from the whole skipped text. A query in the skipped part is still asked, once.
- **AC18** Exit and state events are never dropped and come after all output, also when part of it was skipped or the brake (AC24) was on when the program ended. Only what a child left running prints later comes after them, and it still arrives (on Linux; on macOS the terminal is gone when the shell ends, so nothing arrives there, and the test of it runs on Linux only). `seq` and `end` stay the positions in the session's stream: after a skip the next event starts where the skip ends, and an attach from any `seq` replays the ring as before.
- **AC19** While one session floods and its page confirms nothing, a command on the same connection is answered, and a line of another session arrives, within 1 s.
- **AC20** A client that attached without `window` gets every byte, as today, and none of the new events. A new app with a host that does not know `window` works as today.
- **AC21** In the page, skipped output told by the host gives the same words in the same place as a skip of the page (AC8), and leaves the mode of the skipped text (AC9), also when it comes while a resize holds the output. Each `pty-mark` is answered at once, also then.
- **AC22** After the connection's key is removed nothing more is handed to the writer; what it already has, at most 1 MiB and one event for each attach, may still go. `Seen` is answered `forbidden`. `Skipped` counts as terminal text. The text that waits is dropped at the next output of the session or at the next command of the connection, whichever comes first.
- **AC23** A lost confirmation does not freeze a tab (10.6, "A mark with no answer"):
  - (a) With the window shut and every confirmation lost, the next output that comes 5 s or more after the last mark, or the exit at any time, makes the host say the newest mark again. Its answer opens the window, and all that waits arrives, the exit last.
  - (b) After a refused `pty_seen` the page sends the newest number again, once a second, until it is taken, or the view, the program or the host is gone.
  - (c) A new attach of the same session starts with an open window whatever the earlier one left, and a number of an earlier attach confirms nothing in it.
  - (d) A view calls neither `pty_spawn` nor `pty_attach` before its listeners for `pty-data`, `pty-exit`, `pty-mark` and `pty-skipped` are registered.
- **AC24** The host never takes in output faster than it can queue it (10.5, "The brake"):
  - (a) In a coloured flood with nothing confirmed, what waits in front of the `Backlog` of an attach with `window` stays at most 8 MiB plus one read.
  - (b) While the brake is on, `Kill` and `Detach` are answered within 1 s and a removed key takes effect within 1 s. A detach, a new attach, a removed key or a closed connection ends the wait for the attach it was about, and the program runs on.
  - (c) A page that confirms nothing never stops the program: a program that prints far more than all the limits together runs to its end.
  - (d) A session with no `window` attach is never slowed, however slowly its clients read.
- **AC15** as in section 3, hidden and visible.

### 10.4 Contract

Protocol (`host_proto/msg.rs`):

```rust
// Attach: one more field; a host that does not know it ignores it (the struct refuses no unknown field)
#[serde(default)] pub window: bool,          // this client confirms marks

// Command, answered with Empty; Need::Desktop, as Attach
#[serde(rename = "seen")]
Seen(Seen)                                    // struct Seen { session: String, n: u64 }

// Event, sent only to an attach with `window`
Mark { session: String, n: u64 }              // confirm once everything before it has arrived
Skipped { session: String, seq: u64, end: u64, bytes: u64, state: String }
```

`bytes` is what the client would have been sent; it can be more than `end - seq`, which leaves pictures out. `state` is at most 128 KiB, so the frame always fits (`write_or_say_too_large` drops a push that is too large without a word). `Seen(n)` confirms everything before mark `n`, so a lost one is made good by the next. It counts only for a number that the session's present `Backlog` sent and that is not yet confirmed; from the Desktop every other one is answered Ok and does nothing.

Tauri: `pty_seen(id: String, n: u64) -> Result<(), String>`, in the page `invoke("pty_seen", { id, n })`; not in `LINE` (order does not matter) and not on the main thread. Events: `pty-mark:<id>` with the number, `pty-skipped:<id>` with `{ bytes: number, state: string }`. `pty-data:<id>` stays a bare string.

**Versions.** No cap is needed: an old host never sends a mark, so the page never calls `pty_seen`; an old app never says `window`. In both mixes the queue has no limit, as today. A host that already runs keeps its version until its sessions end, so the fix works for new hosts only. **Remote hosts** run no terminals; `Mark` and `Skipped` join the list `LinkCore::handle` drops from them.

### 10.5 Design, host

A new module `host/backlog.rs`: one `Backlog` for each attach with `window`, behind a mutex, shared by the attach's thread and the connection's loop (which keeps it by session). No new thread and no polling:

- `push(event, now)`, from the attach's thread, then `release`. If the window is still shut after that, and the newest mark was sent 5 s or more before `now` or the event is an exit, that mark is sent once more, with the same number, and the 5 s begin anew: one repeat at a time, never several at once. Time alone never confirms: a repeat moves no count and opens nothing, only its answer does. `push` reads no clock itself and needs no timer.
- `seen(n)`, from `Command::Seen`, then `release`. It counts only when `n` is one of the marks this `Backlog` has sent and not had confirmed.
- **What waits is joined as it arrives.** A piece is added to the last waiting entry up to `OUTPUT_CHUNK`; a full entry, an exit, a state or a gap starts a new one. So 16 MiB is some 130 entries, however small the pieces. An entry knows the place (offset and `seq`) of the last clean end inside it. Clean ends are looked for at the ends of pieces only, because the `seq` is known there; a cut may split an entry at that place. Nothing else is recorded about waiting text.
- `release` sends to `out` while less than 1 MiB of text is unconfirmed. After each 256 KiB or more it adds a `Mark`. A piece that finds the window open and nothing waiting goes at once and alone, so typing is as fast as now. The step between marks plus one piece must stay below the window, or it would never open again. Exit and state stand in the queue in their order, count as no text, and every skip steps over them.
- Text is counted by the length sent, not by `seq`: a picture does not move `seq`. The numbers of marks come from one counter of the process, so an answer to an earlier attach means nothing to a new one.
- **The skip** is the one of `termFeed.ts` (5.3, "The skip" and "No clean place to cut"), with its numbers. The gap waits at its place in the queue, grows with the next skip, and leaves as `Skipped`. A small scanner follows each piece as it comes, only to know whether it ends with no sequence open; it jumps over plain text to the next `ESC` as `termFeed.ts` does. The sequences themselves are read when a skip happens, from the text that is skipped. That second reading is done with the lock let go, so a `Seen` of the same session, and with it the connection's loop, does not wait for it. Meanwhile an empty gap holds the place in the queue and nothing past it is handed over; if the `Backlog` ends in that time, what was read is dropped.
- **The state** is reduced by the rule of 5.4: of equal sequences the last one, titles and links as one each, a colour reset clears the colours, 64 colours and 1,000 others, the newest. One difference: sequences that move between screens, set a region or reset (`CSI r`, `?47`, `?1047`, `?1049`, `CSI ! p`, `ESC c`) are kept in order and dropped only when equal to the one before among them. The page follows regions for both screens and needs their order. They count among the 1,000. An equal sequence is found by a map and the oldest by an ordered one, so replacing and dropping never search the whole list. The 128 KiB of 10.4 holds for all kinds together and **while** the state is collected, not only at the end: the oldest go, whole (`ponytail:` comment).
- **Not in any log.** `state` holds titles and links, so it goes into no log, no event record and no error text, as the output itself.
- **Ends.** A new attach of the same session, a detach, the end of the connection and a removed key end a `Backlog`: it drops what waits and sends nothing more, and an ended one never starts again. So its old text no longer mixes into a replay (5.2, "Order") beyond what was already on its way. `Detach` ends it **before** it asks the host, so also when the host does not know the session any more. The exit of the session does **not** end it and does not take it off the connection's list, also when everything was sent: a child left running in the background may print on, and that text needs its `Seen` as before. Only the four ends above clear the list. The attach's thread, when it finds its `Backlog` ended, removes only its own entry (a new attach may have taken the place).
- **Key removed.** `Seen` is then refused before it can reach `release`, so the text must go another way. At each command, `refresh` comes first: when it finds that the connection is not the Desktop any more, all its `Backlog`s are ended and their sessions detached. It looks before a key that was accepted again can promote the connection. `release` does the same for its own session at the first failed check of `proven`. After a new acceptance a terminal needs a new attach, as today. A `Kill` does not end it: the kill button of a pane keeps the tab, which still shows the last output and the exit line. The check of `proven` moves into `release`, so both callers pass it, for `Output`, `Mark` and `Skipped` alike.
- **The brake** (added 2026-12-26, AC24; `session.rs`). The ring and the channel from the session to the attach's thread stay as they are; the read loop gets one wait.
  - **The count.** Each attach with `window` has one, shared by its entry in `subs` and its thread, and handed over with the attach; an attach without `window` has none. Every `Output` sent to that attach adds to it, **the replay too**, and the thread takes the same amount off once `Backlog::feed` has returned for that event (so while a skip is read, the text still counts). An event counts as its text plus 256 bytes, about what it costs in memory beside the text: without that, 8 MiB in pieces of a few bytes would be gigabytes. Exit and state count nothing.
  - **The wait.** Before each read, `read_loop` looks under the session's lock whether an attach **now in `subs`** has more than 8 MiB counted. If so it lets the lock go, sleeps 5 ms and looks again, from the list and not from a count it kept. So a detach, a new attach in the same place, a removed key and a closed connection all end the wait with no signal of their own, and nothing can be missed. It sleeps only while the brake is on, and reads again as soon as the count is under the limit, not when it is empty: the thread always has work, so the sleep costs no speed.
  - **Why it always ends.** The attach's thread never waits for the page or the socket: `feed` only queues, and `out` has no limit. The brake therefore follows the host's speed alone.
  - **At the end of the program.** `watch` records the exit at most 2.5 s after the child has ended, whether the reader is done or not. So that a wait cannot push the last output behind the exit, `watch` marks the child as ended before it starts to wait for the reader, and the brake is off from that mark until the exit is recorded. What is left then is what the system's own buffer holds, except when a child in the background goes on flooding: 2.5 s of that are not limited. After the exit is recorded the brake works again.
  - **Another client of the same session** gets everything, but at the same slower pace: the program is one. Today only the Desktop's page attaches with `window`.

If the page never answers (reload, crash, a suspended page) the text waits, at most 32 MiB of it, and the program runs on. A reload attaches anew.

### 10.6 Design, app and page

- `LinkCore::attach` sends `window: self.answers_queries`: the real page has a terminal and answers, the `Page` fake of the tests does not.
- `Grouper` needs no change for the new events: `Mark` and `Skipped` are not `Output`, so all held text leaves before them. One thing changes beside it: `due` now also drops the record of a session that holds nothing and has sent nothing for 8 ms, so a closed tab leaves none behind. Such a session is as one never seen: its next piece leaves at once (AC2). `handle` emits them, and moves `seq` to the `end` of a `Skipped`.
- `TerminalView` listens to both events **before** it spawns or attaches (with the two listeners it already waits for). `pty-mark` calls `pty_seen` at once and, when refused, again after 1 s if no newer mark has come (AC23b): what is confirmed is that the text arrived in the page, not that xterm has read it. What xterm has not read is limited by the feed, as now.
- `pty-skipped` becomes a piece with `skipped: bytes` and `state` as its text. It goes the way of the output, the resize hold included. If the guard is not clean, a `CAN` goes through the guard first. `termFeed` makes a gap of the piece, or adds it to a gap at the end of its queue; from there on all is as built. The host's `state` is never written to xterm as it came: a `skippedState()` **of its own** reads it, and only the whole sequences that one kept are merged into the gap (`merge`, as for two gaps of the page). It is not fed to the gap's own reader: a state that ended inside a sequence would swallow the text skipped next to it.
- When a view goes, `end` calls `pty_kill`, then `pty_detach` (both are in `LINE`, so in this order: on a host without part 3 the answer to a detach waits behind all unsent text, and the kill must not wait for it). Without the detach the `Backlog` of a tab closed in a flood would wait for a confirmation until the app quits.

**A mark with no answer.** Every way found in the code, while the app's attach lives:

| What happens | What opens the window again | Check |
| ------------ | --------------------------- | ----- |
| The page reloads (or its process crashed and it is loaded again). No cleanup runs, so the attach stays, and its marks reach nobody | Every terminal the host runs becomes a tab again (`useSessionStore`), and its view attaches (`pty_attach`, or `pty_spawn`, which attaches to an id that exists): a new `Backlog`. Until then at most 32 MiB wait | AC23c |
| A view goes and comes back under the same id (Reopen, a new `run`) | The old view detaches and kills; the new one spawns or attaches: a new `Backlog` | AC23c |
| A mark comes before its listener exists | Cannot happen: only `pty_spawn` and `pty_attach` attach, both called by the view after its listeners are registered. This order must stay | AC23d |
| A late mark of the attach before reaches the new view, which answers it | Its number is not one of the new `Backlog`: nothing happens, also with a new host that counts from the start again (at worst a number meets by chance and 1 MiB goes early) | AC23c |
| `pty_seen` fails, or its answer is lost | Four marks fit in the window, and a later one confirms the earlier. If all are lost: the page's retry | AC23a, b |
| The app's connection is replaced (host lost, then recovered) | The old connection's end drops its `Backlog`s. `recoverTabs` gives each tab a new `run`: new views, new attaches. The retry of an old view has ended with `host-lost` | AC23b, c |
| The connection's key is removed | Nothing, on purpose (AC22): the `Backlog` has ended, and `pty_seen` is refused. A new attach after the key is accepted again | AC22 |
| A hidden page answers late, or is suspended | Not lost: it answers when it runs. Meanwhile the host skips and the program runs on | AC16 |
| A way nobody has thought of | The host says the mark again (AC23a). Any key that makes the program print does it too | AC23a |

One limit stays: if a mark is lost in that last way **and** the program then prints nothing, its last text (what waits) shows only with the next output, for example the echo of a key.

### 10.7 Tasks

All after the Rust engineer's trial. T4 and T5 start together from 10.4; T6 is written with them and run after both.

**T4, `rust-engineer`, critical, security flag.**
Files: `src-tauri/src/host/backlog.rs` and `src-tauri/src/host/skip_fixtures.json` (new), `src-tauri/src/host/mod.rs`, `src-tauri/src/host/session.rs` (added 2026-12-26), `src-tauri/src/host/server.rs`, `src-tauri/src/host/roles.rs`, `src-tauri/src/host/tests.rs`, `src-tauri/src/host_proto/msg.rs`, `src-tauri/src/host_proto/tests.rs`, `src-tauri/src/pty_host.rs`, `src-tauri/src/lib.rs`. Holds AC16 to AC20, AC22, AC23a and c, and AC24 (of AC17 the host's half).
Write the fixture first, `[{ "name", "input", "state" }]`: `state` is what the host keeps of `input`; the frontend waits for this file only. Cases: colours with resets, both screens with regions on each, a mode set and unset, titles, links, a query twice, a picture, plain text.
Tests: `Backlog` alone with a list as its output (just below and just above 16 MiB, the one-byte-pieces flood at 4 MiB, which proves the same joining; two skips before a release; a piece that ends inside a sequence; 40 MB with no clean end, then one; a picture; exit after a skip; a state longer than 128 KiB; a `Seen` left out, then the next; every `Seen` lost, then output just before and just after 5 s, and an exit, with the time given; a number of another `Backlog`, one not sent yet, one already confirmed; 16 MiB in one-byte pieces, and 16 MiB of only `ESC [ m` that is then skipped, each with a limit on the number of entries and on the time (generous, for a debug build on a slow CI machine), and a `Seen` that comes while a skip is read is answered at once; 1,000 long titles and links: the collected state never passes 128 KiB; over, and then a push and a `seen`; each fixture cut at every character). `host_proto`: an `attach` with a field nobody knows is read. `pty_host`: `Mark` and `Skipped` reach the page after the text held before them, and are dropped from a remote host. With a real host and a client: AC19, AC20, AC22 (the key removed with text waiting and a quiet session, then any command: the text is gone, the session detached, `Seen` is `forbidden`; and the same with new output instead of a command), a `Detach` of a session the host has forgotten (the list is empty after it), an ended session that was sent whole and then prints on from a child in the background (more than 1 MiB, each mark confirmed: all of it arrives, and the list is empty only after the detach), AC23c (shut the window, attach again on the same connection: the replay arrives whole), and a second client of the flooding session, without `window`, that gets all of it.
Tests of the brake (added 2026-12-26, beside security's):

- On a session alone, with a count and a receiver that nobody empties, so that the brake is on for certain and not only on a slow machine: a coloured flood stops at the limit plus one read; `Kill` and a detach return within 1 s; after a detach, and after a new attach in the same place, the program prints on. The exit under the brake, for a program that ends right after its last line and for one that is killed: the exit comes after all output. Here the receiver is emptied slowly from the moment the brake is on, as a real one always is: a system may hold a program back at its end until its terminal has been read, so with a receiver nobody empties this test could hang. The replay is counted: attach with a full ring, empty the receiver, and the count is 0.
- With a real host and a client that reads and never confirms: a coloured flood keeps the count under the limit (AC24a), `Kill`, `Detach` and the removal of the key work within 1 s, and a program that prints 64 MiB runs to its end (AC24c).
- A session whose only client attached without `window` and reads nothing: the program runs to its end (AC24d).

Checks: `cargo test --manifest-path src-tauri/Cargo.toml --lib backlog`, then `host::session`, `host_proto`, `host::tests`, `pty_host`; clippy for the app and for the host binary.

**T5, `frontend-engineer`, standard.**
Files: `src/lib/termFeed.ts`, `src/lib/termFeed.check.ts`, `src/components/TerminalView.tsx`. Holds the page's half of AC17: for each case of the fixture (read as `termImages.check.ts` reads `picture_fixtures.json`) and from either screen, `text()` after `input` equals `text()` after `state`. Also: a told state that ends inside a sequence, followed by text the page skips: the modes in that text are kept; a told skip next to one of the page makes one gap; bytes add up; a told skip does not count as waiting text.
Checks: `npx tsc --noEmit`, `termFeed.check.ts`, lint, prettier.

**T6, `qa-engineer`, standard.**
Files: `e2e/terminal-output.spec.ts`, `e2e/mock.ts` (`pty_seen`). Holds AC21: text, `pty-skipped` with a state that enters bracketed paste, text; the line and the mode; the same during a resize; one `pty_seen` for each mark with its number; a closed tab sends `pty_kill`, then `pty_detach`. Holds AC23b (the mock refuses `pty_seen` twice, then takes it: the newest number arrives, and nothing more is sent; none after the tab is closed) and AC23d (the listeners are there when `pty_spawn` and `pty_attach` are called).
Checks: this file, and `e2e/host-wait.spec.ts` and `e2e/refused-key.spec.ts` (both look at `pty_kill`), one worker.

**D1, EM, docs, in the same commit as T4.** `docs/frd/01-terminal.md`: `seen` in the list of commands and beside `attach` (with `window`) and `detach`, the pushes `mark` and `skipped`, and `pty_seen` as the page's call. `scripts/frd.mjs --check` wants the host's command by its wire name in backticks (`seen`), so `npm run check` is red from the moment T4's line is in `msg.rs`. With the brake, FR-TH3 and the limits at the end of that file no longer say that the program is not made to wait, but that it is not made to wait **for the page** (10.2). The flow I7 says the same in `docs/terminal.html`, from which its text in the FRD is generated (skill `docs-sync`).
Checks: `node scripts/frd.mjs --check`.

**M2, EM, on the Dev app, after T4 to T6, with a new host.** First: the host's pid is another than before the build (an old host lives on while it has sessions, and has no limit). The time from key to echo, visible, p50 and p95, before and after: the scanner reads every piece (section 9 has 2 and 4 ms; no worse). The time until the `pty_write` of Ctrl+C returns, hidden (18.0 and 17.6 s before; AC19 wants 1 s). Reload the page during a flood: the tab goes on. AC15 hidden for under a minute, hidden for 7 minutes, and visible; AC14 and the table of section 9 again (no slower); a key in a second tab during the flood; the memory of the host during the flood, and again during one with many colours, with the time that flood takes before and after the brake; and once the new app with a host of an older version (`e2e-real/qa/v2-old-host.qa.ts` takes one): a terminal opens and prints. Before the change, only: the visible case, the key in a second tab, and a `sample` of the app while it drains. If the sample shows one large cost that is easy to remove, that is a ticket of its own; this fix does not wait for it.

Then `code-reviewer` on all, and **`security-reviewer` before the push**, on T4 and on the part of T5 that takes in `state` (the same seam as in T2): `Seen` is for a proven Desktop only, AC22, the host's `state` reaches xterm only through `skippedState` and no log, and the memory: for each attached session at most 32 MiB of text in the `Backlog` and 8 MiB plus one read in front of it, for a client that confirms only what it received; and the brake: no wait under the session's lock, and none that a client can prolong.

### 10.8 Risks

- **The round trip limits the speed**: 1 MiB for each answer of the page. At 20 ms that is 50 MB/s, more than was measured on this path, but how fast a page hidden for long answers is not known. If M2 finds the 19.7 MB slower than in section 9, or words about skipped output appear there, the 1 MiB is the number to raise.
- **The estimate** (debug build). Normally 17 MiB are on their way after Ctrl+C: about 3.2 s at 5.6 MB/s, then a few slow ticks of the page, which reads faster than the app sends (22 s of CPU for the same text). That meets 15 s hidden, with room. For 5 s visible the room is small if the app is as slow there; the one visible figure (19.7 MB read in 1.3 s) says it is not. If M2 fails there, the cost of the app's path comes next, not a lower limit: the 16 MB is what the PM was asked about.
- **The brake slows a program that floods with colours**, and with it every other client of that session: to about 23 MB/s if the host is as fast as security's imitation, less in a debug build. The PM accepted this on 2026-12-26. How fast the real host is, M2 measures. If it is too slow, the cost of reading colours is the thing to lower, not the limit.
- The 8 MiB, the 256 bytes and the 5 ms are chosen, not measured. On Windows a sleep of 5 ms can take about 15 ms; at 23 MB/s that is some 350 KB, far less than the limit, so the thread still does not run dry.
- **Two scanners** (Rust and TypeScript) must agree. The fixture holds them together. If they differ, the worst case is a wrong mode or stray characters: the text is taken out **before** the picture guard, so the guard and xterm still see the same stream.
- A skip by the host does not name the pictures and notices in it: the exception under AC11.
- An `ESC 7` or a tab stop in the skipped part is lost, as in 5.4.

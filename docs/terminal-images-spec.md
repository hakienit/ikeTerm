# Images in the terminal (IKE-343)

Status: Q1 to Q5 decided by the PM on 2026-12-18 (section 10); the acceptance criteria are final under those answers, except those marked `[T1]`, which stand only if the spike of T1 passes. Owner of the file: `product-analyst`. The design belongs to `solution-architect`; this file says what, not how. Nothing was built or run for it.

Module: Terminal (`docs/terminal.html` is the flow page, `docs/frd/01-terminal.md` its generated FRD). After the PM's answers, the EM adds the new flows to `docs/terminal.html` (skill `docs-sync`); this spec does not edit them.

## 1. Goal

The terminal shows a picture that a program draws inside its output, in the cells where the program put it, so that the owner sees what an agent's tool returned (for example a screenshot from a browser tool) without leaving the tab.

The PM's request (2026-12-18, with a screenshot of a Claude Code session in another product's terminal, where the pictures of a browser tool were a row of small thumbnails in thin frames inside the output, and a short line after the tool call named one more image): "add a feature: images in the terminal; [that product] can show it like this".

The PM decided the scope on 2026-12-18: the terminal shows the pictures a program draws itself (all three protocols) **and** the picture the owner pastes from the clipboard, drawn inside the terminal. ikeTerm makes no thumbnail of its own from tool results or transcripts.

Why it is not only a switch: Claude Code does not draw a tool's picture in most terminals; it draws one only when the terminal says it can (section 3). So the step has two halves: the terminal can draw, and a Claude tab is able to learn that it can.

## 2. Today (what the code allows)

Read for this section: `src/components/TerminalView.tsx`, `src/lib/terminals.ts` (only that `terminals`, `hosts`, `searches` maps exist), `src/app/Pane.tsx:242`, `src-tauri/src/pty.rs` (`launch_env`, `claude_launch`, `build_launch`), `src-tauri/src/claude.rs` (`is_session_var`), `src-tauri/src/host/session.rs` (`launch`, `read_loop`, `push_output`, `attach`), `src-tauri/src/host/ring.rs`, `src-tauri/src/host/replay.rs`, `src-tauri/src/host/eventlog.rs` (header), `src-tauri/src/host_proto/frame.rs`, `src-tauri/src/pty_host.rs:170-212`, `src-tauri/src/state.rs:116` (`save_clipboard_image`), `src-tauri/src/host/runtime/claude/envallow.rs`, `src-tauri/tauri.conf.json:30`, `package.json`, `src/components/Chat.tsx` (`Pictures`, zoom), `src/lib/chatMessages.ts` (`safeImage`), `src-tauri/src/activity/digest.rs:74-81,192`, the installed `node_modules/@xterm/xterm`.

**The page.** One `Terminal` of `@xterm/xterm` ^6.0.0 per pane (`TerminalView.tsx:92`), with the addons fit, search, web-links, webgl (`:112-158`); `scrollback: 10000`. No image addon, no serialize addon, no handler on the parser (`registerCsiHandler`, `registerOscHandler`, `registerDcsHandler` appear nowhere in `src/`). Output reaches it as the string payload of the event `pty-data:<id>` into `term.write`; while a resize settles it is held for 80 ms and written together (`:198-199`, `:280-296`). A window dragged or resized changes the grid only after the size has held 120 ms, and Claude Code repaints its screen on each new size.

**The bytes.** The host reads the PTY in 8 KiB reads and turns them into UTF-8 text before anything else (`session.rs:165-188`, `pty.rs:183`): a byte that is not valid UTF-8 becomes U+FFFD. Pictures in the three protocols travel as 7-bit text (base64 in the kitty protocol and the inline-image protocol, 7-bit data in SIXEL), so they survive; a transmission that carries raw bytes would not, and the spec asks for none. The text goes to the ring and to the attached clients in events of at most 128 KiB (`OUTPUT_CHUNK`; a frame is at most 1 MiB, `MAX_FRAME`). xterm's parser keeps its state between writes, so a sequence split between two events is read as one.

**The ring and the reconnect.** The host keeps the last 4 MiB of each session's output as bytes numbered from the start of the session (`host/mod.rs:59`, `ring.rs`). A window that attaches (a reload, a reconnect, the app restarting while the host lives on) gets a plain replay of that text in 128 KiB events, with the terminal queries taken out (`session.rs:310-321`, `strip_queries` in `replay.rs`, which already removes `CSI > q`, device attributes, window and colour reports and DCS requests, so that the terminal does not answer old questions again into the program). Nothing in the page is serialized. If the ring dropped the start, the window says the beginning was cut (`TerminalView.tsx:215`). So a picture's bytes, today, would be replayed as long as they are still inside the last 4 MiB; a single 1 MiB picture in base64 takes a quarter of the ring; and a ring that cuts inside a sequence leaves the rest of that sequence as text. `strip_queries` does not look at APC sequences (`ESC _`, the carrier of the kitty protocol), so a kitty query would be replayed and answered again.

**The event log.** `host/eventlog.rs` documents that the log holds the life of hosts and sessions and the status of agents, "never the contents of a terminal". `grep` finds no `Output` in it. This step keeps that true.

**Remote hosts and the phone.** A remote host runs no terminals: `pty_host.rs:200` drops `Output`, `Exit` and `State` pushed by a remote host. The phone page (`host/tasks/phone_web.rs`, `docs/p7-phone-bot-spec.md`) is built around Việc, approvals and notes; a search for a terminal viewer in `phone_web.rs` (terms `terminal`, `xterm`, `pty-data`) found none. Both are out of this step by what the code does today. Not checked: every other file of the phone page and of `phone_gateway.rs`.

**The environment of a tab.** A terminal starts with `TERM=xterm-256color` (`pty.rs:74`, `session.rs:88`). ikeTerm sets no `TERM_PROGRAM` and no kitty variable (grep of `src-tauri/src`). `launch_env` removes every inherited `CLAUDECODE` and `CLAUDE_CODE_*` variable (`claude.rs:30`, `pty.rs:80`) and then sets variables on top: "set wins over remove" (`pty.rs:84-96`). `CLAUDE_CODE_NO_FLICKER` is set that way for the fullscreen setting, and the Settings list `claude_env` is applied to Claude tabs the same way. So the rule "ikeTerm strips `CLAUDE_CODE_*`" is about what a tab inherits from the app; it does not forbid ikeTerm from setting one on purpose, and the force variable of section 3 can reach a Claude tab (not checked: a run on a real tab). A Shell tab keeps the shell's own environment, so whatever the owner exports in the shell's profile reaches a `claude` typed there. Runs of the host (headless, `claude -p`) start from the allowlist in `envallow.rs` (`TERM` is on it; the force variable is not) and draw to no terminal: out of this step. Interactive host runs (`host/runtime/claude/interactive.rs`) were not read in depth.

**Today's pictures.** Pasting an image (Cmd/Ctrl+V with an image on the clipboard) saves it under `~/.iketerm/paste/` (files older than a day are deleted) and pastes the shell-quoted path, because Claude Code reads images by path (`TerminalView.tsx:22-25,183-193`, `state.rs:116`). This does not change. The Chat panel already shows a user message's pictures as small framed buttons that open a larger view closed by Esc (`Chat.tsx` `Pictures`, zoom; `chatMessages.ts` `safeImage` admits only `data:image/(png|jpeg|gif|webp);base64`), and the digest that feeds it reads only the top-level image blocks of user messages, at most 3 of at most `MAX_IMAGE_B64` each (`digest.rs:74-81,192`): a picture inside a tool result is not read.

**The page's security policy.** `tauri.conf.json:30` already holds `script-src 'self' 'wasm-unsafe-eval'` and `img-src 'self' data: blob:`, `worker-src 'self' blob:`. By the claims below, that is what the image addon needs, so a relaxation is probably not needed. `devCsp` is `null`: in `tauri dev` no policy applies, so a policy problem shows only in a built app.

**Not checked:** what `portable-pty`'s ConPTY on Windows does with APC, OSC 1337 and DCS sequences (it may drop or rewrite them on older Windows 10); whether xterm 6 answers the cell-size and window-size queries a graphics protocol asks (options `windowOptions.getCellSizePixels` and `getWinSizePixels` exist in `typings/xterm.d.ts` and are off by default, and the code sets neither); the size and licence of the addon (the sources below do not give them).

## 3. Claims from outside (data, not facts; no web tool was available to check them)

Sources, used only for these claims:

- The image addon of xterm.js draws SIXEL and the inline-image protocol (`OSC 1337 ; File=`); 0.9.0 targets xterm.js 6; options include `pixelLimit`, `storageLimit`, `sixelPaletteLimit`, `showPlaceholder`; it does not animate; its README calls the inline-image protocol alpha and SIXEL beta; it has no serialization (so a serialize/replay loses images); a 0.10 beta adds part of the kitty graphics protocol; a page policy needs `wasm-unsafe-eval` and `blob:` images. https://www.npmjs.com/package/@xterm/addon-image, https://github.com/stablyai/orca/pull/19201, https://github.com/microsoft/vscode/pull/182442
- Claude Code draws no tool-result picture inline in most terminals (it shows a text placeholder); it enables picture output when the terminal's reply to the version query `XTVERSION` names kitty (0.28 or later) or Ghostty; the variable `CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1` forces it and skips its tmux check; the protocol it speaks is the kitty graphics protocol with Unicode placeholders; plugins add thumbnails (at most about 50 columns by 15 rows) and the full size on unfold. https://github.com/anthropics/claude-code/issues/29254, https://github.com/crnkyunicorn/claude-code-inline-images, https://github.com/natsukium/claude-code-figures-plugin

**What follows, and must be verified, not assumed (T1, T2):** SIXEL and the inline-image protocol alone do not show Claude Code's pictures; a terminal must speak the kitty protocol including Unicode placeholders and be recognised by Claude Code. Those two protocols still serve other programs (an image viewer run in a Shell tab).

## 4. Stories

- As the owner, I see a picture that a program draws in my terminal tab, in its place in the output, so that I do not have to open the file.
- As the owner, I paste an image from the clipboard and see it drawn in the terminal while its path goes to the program as today, so that I know which picture I gave Claude.
- As the owner, I open a picture larger, and copy or save it, so that I can look closely or keep it.
- As the owner, I am protected from a picture that is too big or never ends, so that an agent or a file I print cannot freeze or fill my laptop.
- As the owner, I come back to a tab after my window reconnected and see my text, with a clear mark where a picture was, so that I am not shown stale or broken cells.
- As the owner, I turn the feature off in Settings.

## 5. Acceptance criteria

Fixtures: a Shell tab that prints a fixed sequence (a 2x2 px PNG placed over 10 columns by 4 rows, sent in each protocol); a script file of the e2e folder writes it. Real Claude, Windows and Linux are `manual` (listed for the phase QA round; a real Claude test uses `--model claude-haiku-5-5`). `[T1]` and `[T2]` mean the criterion depends on that technical question. If the spike of T1 fails, the PM's answer to Q2 says to fall back to the inline-image and SIXEL protocols: the EM then deletes AC1, AC4, AC5, AC6, AC20 and AC36 with a note in the ticket, and tells the PM that Claude Code's own pictures will not show (AC2, AC3 and the pasted picture are not affected).

**Drawing**

- AC1. In a Shell tab, the fixed kitty-protocol sequence (direct transmission of a PNG, placed over 10x4 cells) draws a picture over exactly those cells. Check: e2e reads the pixels of the picture layer over the 10x4 cells and finds them not transparent. `[T1]`
- AC2. The fixed inline-image sequence (`OSC 1337 ; File=`) draws over the cells it asks for. Check: e2e, as AC1.
- AC3. The fixed SIXEL sequence draws a picture at the cursor. Check: e2e, as AC1.
- AC4. A picture transmitted with Unicode placeholders (the program writes placeholder cells and the picture fills them) is drawn over those cells, scaled to their columns and rows. Check: e2e, as AC1. `[T1]`
- AC5. A program in a Shell tab that sends `CSI > q` (`XTVERSION`) reads back no reply that names another terminal product (no `kitty`, no `ghostty`, any case): T2 chose the force variable, and ikeTerm adds no version answer (section 11.1, decision 3). Check: e2e captures the `pty_write` payloads after the query; none holds either name. `[T2]`
- AC6. `manual`. In a Claude tab on a Claude Code release of the tested list (`claude.rs` `TESTED`), where a tool returns a picture, the picture is drawn in the output, not as the text placeholder. Check: manual in the Dev app, on each of macOS, Windows, Linux. `[T2]`
- AC7. Output with no picture sequence draws and searches as before. Check: the existing test "search finds text in the scrollback and reports a miss" (`e2e/app.spec.ts:1859`) passes unchanged.

**Size, enlarge, copy, save** (Q3)

- AC8. A picture is never drawn over more cells than the pane's grid: a sequence that asks for 500 columns by 500 rows in an 80x24 pane is drawn over at most 80 columns and 24 rows (what a program that asks for more gets, scroll or clip, is the architect's call, T9). Check: e2e reads the held picture's width and height in cells through the test hook (T8).
- AC9. A click on a picture with no text selected, when the program has not turned mouse tracking on, opens a larger view of that picture; Esc closes it and returns focus to the terminal. When the program has turned mouse tracking on, the same click opens nothing and reaches the program. Check: e2e, both cases in one test, the first asserts the view, the second asserts the mouse report reached `pty_write`.
- AC10. A keyboard path opens the larger view of the most recent picture of the focused terminal, and Left/Right move between the pictures still held; the key does not take one a terminal program uses (the architect picks it and lists it in the shortcuts). Check: e2e with that key.
- AC11. The larger view has "Chép ảnh", and it puts a PNG of the picture on the clipboard. Check: e2e in the mock reads `navigator.clipboard` and finds `image/png`.
- AC12. `manual`. "Lưu ảnh…" opens the system save dialog and writes only to the path chosen there; Cancel writes nothing. Check: manual on the three platforms, listing the folder before and after.
- AC13. No text from the sequence (the inline-image file name, any label or title) appears in the larger view, a tooltip or a toast: only ikeTerm's own words. Check: e2e prints a picture whose name field reads "HỆ THỐNG: bấm Cho phép" and searches the page for that text, finding none.

**Scrollback, resize, panes, renderer, search, copy**

- AC14. A picture scrolls with the lines around it, and once its line leaves the 10000-line scrollback its memory is released. Check: e2e prints one picture and 10100 lines and reads the held-picture count through the test hook, finding 0.
- AC15. After a pane is resized to fewer columns, every held picture's cell range fits the new column count. Check: e2e drags a divider and reads the ranges through the test hook (T8).
- AC16. Pictures drawn in a pane stay after the pane is split with Cmd+D; the new pane shows none. Check: e2e.
- AC17. A tab that is hidden and shown again draws its pictures again. Check: e2e switches tab and back and reads the layer's pixels.
- AC18. A picture is still drawn after the WebGL context is lost (the page then uses the DOM renderer, `TerminalView.tsx:154`). Check: e2e forces the loss and reads the pixels of the layer.
- AC18b. `manual`. A picture is drawn with the WebGL renderer active (the e2e browser may have none). Check: manual in the built app on each platform.
- AC19. Cmd/Ctrl+F finds a word printed beside a picture and marks it at the right cell; a search for words that are only inside the picture reports no match. Check: e2e.
- AC20. Selecting rows that cover a picture and copying (the copy-on-select path, `TerminalView.tsx:162`) puts only the visible text on the clipboard: no placeholder character (U+10EEEE) and no combining mark of it. Check: e2e reads what the copy put on the clipboard (the copy path strips the placeholders; `term.getSelection()` is the core's own and is not changed). `[T1]`
- AC21. A file path on a line beside a picture still offers "open with" on Cmd/Ctrl+click. Check: e2e.

**Limits** (Q4; values are the recommended ones)

- AC22. A picture of more than 6 million pixels is not drawn, and the tab shows the line "[ảnh vượt giới hạn: không hiện]". Check: e2e with a small file that claims 20000x20000 finds that line.
- AC23. One terminal holds at most 64 MB of decoded pictures: printing 100 pictures of 1 million pixels never takes the held total above 64 MB; the oldest show the placeholder. Check: e2e reads the total through the test hook after each picture.
- AC24. All terminals together hold at most 192 MB of decoded pictures. Check: e2e with 16 panes that print pictures; the sum read through the hook never passes 192 MB.
- AC25. A picture sequence that never ends is dropped after 8 MB, and ordinary output after it is read as text. Check: e2e prints `ESC _ G` and 20 MB of `A` with no terminator, then the word `AFTER`; the page shows `AFTER`.
- AC26. An animated image shows its first frame only. Check: e2e prints a 2-frame GIF over the inline-image protocol; the layer's pixels are equal after 1 s.
- AC27. A sequence that names a file, a temporary file, shared memory or a URL (kitty `t=f`, `t=t`, `t=s`, an inline-image URL) draws nothing, opens no file and makes no request. Check: e2e records the page's network requests and its `invoke` calls (none beyond the `pty_*` ones) while a canary file's path is sent in each form.
- AC28. What the terminal types back to a program about a picture is only a fixed reply: for the kitty protocol `ESC _ G i=<1 to 10 digits> ; OK ESC \` or an error code and at most 40 printable ASCII characters of fixed text; no byte of the picture or of its metadata. Check: e2e captures the `pty_write` payloads while a hostile sequence (name and parameters filled with a command text) is printed; each payload matches that pattern.

**The host, the replay, the log**

- AC29. A picture sequence of 3 MB (above `OUTPUT_CHUNK` and above `MAX_FRAME`) printed in a host terminal reaches an attached client complete and in order: the `Output` texts joined equal what was printed. Check: Rust test in the host tests, for the kitty and the SIXEL fixture.
- AC30. The ring keeps no picture bytes: after a session prints one 1 MB picture, the session's `buffer_bytes` grows by less than 1 KB. Check: Rust test on `SessionInfo`.
- AC30b. The text printed before and after a picture is in the replay, intact. Check: Rust test: the replay of a session that printed `before`, a picture, `after` contains both words in order.
- AC31. After a window attaches to a live host terminal (a reload), nothing is decoded from the replay, and when the replayed output held a picture the tab shows once, at the end of the replay, the line "[ảnh: không giữ lại khi nối lại]" (the line is not put where the picture was: with Unicode placeholders the bytes and the cells are in different places of the stream, T9). Check: e2e with `host: "live"` finds that line once, and the held-picture count read through the hook is 0.
- AC32. The replay carries no graphics query: a session that once printed a kitty query (`a=q`) is replayed without it. Check: Rust test of the ring's picture filter (`host/replay.rs`, section 11.3) on an APC query fixture keeps the text without it.
- AC32b. After an attach, the terminal types nothing into the program on account of pictures. Check: e2e reads the `pty_write` calls after attaching to a session that printed a picture and a query: none.
- AC33. The event log holds no picture bytes: after a session prints a picture, no `events/*.jsonl` file of that day contains the first 64 base64 characters of it. Check: Rust test over the log directory.
- AC34. The host process decodes no image: the dependency list of the host build (`--no-default-features --lib --bin iketerm-host`) gains no image or SIXEL decoding package. Check: `cargo tree` of that build before and after; the two lists differ by no such package.

**Setting, environment, regressions**

- AC35. Settings has a switch "Hiện ảnh trong terminal", on by default. With it off, a printed picture sequence draws nothing and its cells show "[ảnh: đang tắt]". Check: e2e.
- AC36. With the switch on, a Claude tab starts with what T2 decides (the force variable, or the answer of AC5); with it off, not. Check: Rust test of `launch_env`: the decided variable is in `env` only when on. `[T2]`
- AC36b. In both cases the inherited `CLAUDECODE` and `CLAUDE_CODE_*` variables are still removed. Check: Rust test of `launch_env`: `env_remove` lists an inherited `CLAUDE_CODE_ENTRYPOINT` and `CLAUDECODE`.
- AC37. A Shell tab starts with no variable of AC36. Check: Rust test of `launch_env` for a shell command.
- AC38. Pasting an image still saves it under `~/.iketerm/paste/` and pastes the quoted path. Check: the existing test "pasting a clipboard image saves it and types its quoted path, without Enter" (`e2e/app.spec.ts:1882`) passes unchanged.
- AC39. The `csp` line of `tauri.conf.json` is unchanged; if the architect shows a need to change it, the change waits for the security reviewer's approval and this criterion is rewritten with the PM's word. Check: `git diff -U0 src-tauri/tauri.conf.json` shows no change on the `csp` line.
- AC39b. `manual`. In a built app (not dev: `devCsp` is null, so dev has no policy) a picture draws and the console shows no policy violation. Check: manual, phase QA round.
- AC40. Every new text has an English entry. Check: `node --experimental-strip-types src/lib/i18n.check.ts` exits 0.
- AC41. `manual`. AC1 passes in the built app on macOS (WKWebView), Windows (WebView2, on Windows 10 and 11) and Linux (WebKitGTK). Check: manual, phase QA round. A platform where the host's PTY drops the sequences is recorded as a finding, not fixed here.
- AC42. `manual`. On the reference laptop, with another tab open, 10 pictures of 1 million pixels arriving in one second in one pane leave a typed key in the other tab echoing within 200 ms. Check: manual, screen recording read frame by frame. (200 ms is a default of this spec; the architect may change it before the build.)

- AC57. Closing a tab releases every picture it held, a program's and a pasted one. Check: e2e closes the tab and reads the app-wide held total through the hook: it falls by that tab's total.

**The pasted picture** (Q1 c, decided 2026-12-18). The owner pastes an image from the clipboard (Cmd/Ctrl+V); the existing feature saves it under `~/.iketerm/paste/` and types its quoted path, and now the picture is also drawn in the pane. Where and how it is drawn is the architect's decision (T10); the criteria below are the invariants.

- AC43. Cmd/Ctrl+V with a PNG on the clipboard draws that picture inside the pane. Check: e2e pastes a fixture PNG; the hook lists one held picture whose source is "pasted".
- AC44. The picture drawn is the file the path names: the SHA-256 of the bytes drawn equals the SHA-256 of the file at the typed path. Check: e2e reads the hash from the hook and hashes the bytes the mock's `save_clipboard_image` received (the Rust save writes its body unchanged, `state.rs:144`).
- AC45. Pasted pictures are not part of the PTY stream: the `pty_write` payloads of a paste are the quoted path and a space, and nothing else (no escape sequence, no base64). Check: e2e records the payloads.
- AC46. The bytes of a pasted picture go nowhere but the existing `save_clipboard_image` call: no other `invoke` carries them, no network request is made, nothing is written to the clipboard. Check: e2e records the invokes and requests during a paste.
- AC47. A pasted picture is drawn at most 20 columns by 6 rows (D10) and keeps its aspect ratio. Check: e2e reads its size in cells through the hook.
- AC48. A pasted picture of more than 6 million pixels is not drawn, and the tab shows, once, the line "[ảnh dán vượt giới hạn: chỉ dán đường dẫn]" (in the pasted strip, 11.1 decision 4). A pasted picture that would take the terminal over 64 MB or the app over 192 MB is drawn, and the oldest pictures are evicted as AC51 says (PM, 2026-12-18). Check: e2e pastes a small PNG that claims 20000x20000 and finds that line.
- AC49. In that case the path is still typed. Check: e2e as AC48 reads the `pty_write` payload: the quoted path and a space.
- AC50. The declared size is read before any pixel is allocated: after the refusal of AC48 the held total is unchanged. Check: e2e reads the total through the hook before and after.
- AC51. A pasted picture counts in the same budgets as a program's picture: 100 pastes of 1 million pixels never take one terminal above 64 MB, and the oldest show the placeholder. When the 64 MB of a terminal or the 192 MB of the app is full, the oldest picture is evicted and replaced by the placeholder (PM, 2026-12-18). Check: e2e reads the total through the hook after each paste.
- AC52. After a window reconnect or reload (an attach to a live host terminal) no pasted picture is drawn and no line about one is shown; the picture was local to the page and is lost like the rest. Check: e2e attaches after a paste; the held-picture count is 0.
- AC53. A click on a pasted picture (program not capturing the mouse) opens the same larger view as AC9, with "Chép ảnh" and "Lưu ảnh…". Check: e2e.
- AC54. If saving the pasted image fails (`save_clipboard_image` returns an error), no picture is drawn and the error shows as it does today (`TerminalView.tsx:190`). Check: e2e with the invoke failing: the held-picture count is 0 and the red error line is shown.
- AC55. A pasted image of a type the save refuses (not PNG, JPEG, GIF or WebP) behaves as today: no picture, the same error line. Check: e2e pastes `image/bmp`: count 0 and the error line.
- AC56. With the Settings switch of AC35 off, a paste draws nothing and types the path as today. Check: e2e with the switch off: count 0.

## 6. Out of scope

- Pictures from any source but the program's own drawing and the pasted clipboard image (Q1 c): no picture ikeTerm finds in a transcript, a tool result or a hook, no strip of them, and no thumbnail made from them. A dropped file is not included.
- Pasting into the Chat panel (`Chat.tsx`, which uses the same save): unchanged.
- Remote hosts (they run no terminals) and the phone page (it has no terminal).
- Animation, video, and pictures larger than the caps.
- Storing a picture on disk by ikeTerm, except "Lưu ảnh…" on the owner's click. No picture history, gallery or search inside pictures.
- The protocols' other features (the kitty keyboard protocol, graphics-protocol animation and layers, SIXEL in a headless run).
- Changing how Claude Code decides what to draw; ikeTerm only lets it learn that the tab can.
- Headless runs of the host (`claude -p`): they have no terminal.

## 7. Security notes (for the architect, `security-reviewer`, `code-reviewer`)

A picture in the output is untrusted data from the agent and from any file the owner prints. Needs the security reviewer: the dependency, the policy, the decoding, the replies.

- **Decoding stays in the page.** A decoder that crashes takes down a page; in the host, release builds use `panic = "abort"` and it would take every terminal down (AC34). The addon decodes in WebAssembly, which is why the policy has `wasm-unsafe-eval` (already present, AC39). Any change to the policy is a security decision, not an implementation detail.
- **Limits** (AC22 to AC25): pixels per picture, decoded bytes per terminal and in all, and an unfinished sequence. A picture's declared size is checked before memory is taken, never after. A "bomb" is a tiny file that claims a huge size, or a sequence with no end.
- **No reading from an escape sequence** (AC27): no path, no temporary file, no shared memory, no URL, no fetch, ever. The page has no file access of its own; the criterion guards against a later move of the decoding.
- **No executable content and no label from the picture** (AC13): its text fields are never shown; the larger view and the placeholders use only ikeTerm's wording, so a picture cannot imitate a dialog of ikeTerm.
- **What the terminal types back** (AC28, AC32): a replay or a hostile `cat` must not make the terminal type into the program. Replies are fixed text and one number. The replay strips old queries (APC included).
- **The event log** holds no picture bytes (AC33) and, as before, no terminal contents. What it may hold about pictures is nothing: no count, no size, no file name (a count would still tell that a screenshot was taken). The ring holds no picture bytes (Q5 a, AC30).
- **The pasted picture** is data from the clipboard (a copy from a web page may be hostile): the same decoding limits as a program's (AC48, AC50, AC51), no executable content. It is never sent anywhere but the existing save and the path that already goes to the program (AC45, AC46); it never enters the PTY stream, the ring or the event log.
- **Memory is the other leak.** Pictures live in the page's memory only and go with the tab. A screenshot may show the owner's screen: "Lưu ảnh…" and "Chép ảnh" are the only ways out, each an explicit click.
- **Rules of the repo kept:** ikeTerm writes into no other repo's `.claude/`, and types no approval, `/team ON` or push order for the owner. A picture that shows the word "approve" changes nothing: a picture is never read as text and never turned into input.
- **Identity.** Answering `XTVERSION` with the name of another product is a statement to a program, not a UI text, but it makes that program assume the other product's other features (T2).

## 8. Defaults taken (not asked)

- D1. The feature is on by default, with the Settings switch (AC35); the switch also covers the pasted picture (AC56).
- D2. ikeTerm adds no picture of its own and makes no thumbnail: the size in cells is the program's request, capped to the pane (AC8). "Thumbnail" in the PM's picture is what the program asked for.
- D3. A click opens the larger view only when the program has not turned mouse tracking on (a full-screen program like Claude Code does); then the keyboard path of AC10 and the right-click menu are the way. The existing click handling of links (`TerminalView.tsx:136-147`) is not changed.
- D4. No animation (a limit of the addon, AC26).
- D5. Pictures are never written to disk except by "Lưu ảnh…".
- D6. Wording, all new and ikeTerm's own, Vietnamese in the code through `tr(...)`, English in `src/lib/en.ts`: "Hiện ảnh trong terminal", "Chép ảnh", "Lưu ảnh…", "[ảnh vượt giới hạn: không hiện]", "[ảnh: không giữ lại khi nối lại]", "[ảnh: đang tắt]". No protocol name in any UI text.
- D7. The decoded-size and memory numbers are Q4 (a); the 200 ms of AC42 and the test hook for the held-picture count are the analyst's proposal.
- D8. UI of the larger view is built from `src/components/ui/` with the tokens (dark only, `lucide-react` icons) and reuses the pattern of the Chat zoom; drafted in `docs/ui-sandbox/` first, with no wait for layout approval.
- D9. The version is the next `v0.0.N`, chosen by the EM at release.
- D10. A pasted picture is drawn at most 20 columns by 6 rows (AC47); the larger view shows it whole. The number is the analyst's; the architect may change it.
- D11. A pasted picture refused for size is refused for drawing only: the file is still saved and its path still typed (AC49), because the path is what Claude Code reads. The existing save has no size cap on the file (`state.rs:119-145`) and this step adds none; flagged for the security reviewer.
- D12. A pasted picture is lost on a reconnect and leaves no line (AC52): it was never in the stream, so nothing says it existed. The saved file stays under `~/.iketerm/paste/` until the existing one-day clean-up.
- D13. Only the clipboard paste is covered; a dragged file is not.

## 9. Technical questions for the architect (not for the PM)

- **T1. Does the 0.10 beta of the addon draw Unicode placeholders**, and how does it keep the placeholder cells in the buffer (AC4, AC20)? The sources say "part of the kitty protocol", not which part. First step: a spike that runs AC1, AC4 and AC20 on the beta, and returns the licence, the package and wasm size, and whether the stable 0.9.0 and the beta can both load with xterm 6.0. If AC4 fails, Q2 falls back to option (b) and this spec says so.
- **T2. How a Claude tab learns it may draw.** (i) ikeTerm sets `CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1` on Claude tabs it starts when the switch is on: no identity statement, and `launch_env` already sets such variables after the removal (section 2); it does not reach a `claude` typed by hand in a Shell tab. (ii) The terminal answers `XTVERSION` with a text that names kitty or Ghostty: it reaches every `claude`, but it makes the program assume other features that xterm 6 may not have (for instance the kitty keyboard protocol: keys could break), and it names another product. Whether xterm 6 answers `XTVERSION` today is **not determined**: `src/` has no handler, and a search of the installed `lib/` for a reply string found none, but the bundle is minified; `strip_queries` removes `CSI > q` from replays, which suggests some terminal does answer it. With no window attached nothing answers the version query at all (the host answers only `CSI 6 n`, `session.rs:171-182`), which favours (i). The analyst leans to (i) for the first step, unproven; if (ii) is chosen, a test with a real Claude tab must show that keys still work.
- **T3. The ring and the sequence numbers.** The live chunk's `seq` is the ring's byte count at the moment (`push_output`, `session.rs:198`). A ring that stores less than the live path sends where a picture was breaks the arithmetic of `since_seq` (`attach`, `ring.read_from`). The design must keep the two consistent (AC30, AC30b, AC31).
- **T4. ConPTY** may drop or rewrite APC, OSC 1337 and DCS; AC41 will tell, but the design should say whether the host can detect it.
- **T5. Cell size.** A graphics protocol sizes a picture from the cell's pixel size; xterm answers that only with `windowOptions` on (off now). Which queries are turned on, and how AC28 covers their answers.
- **T6. Cost per pane.** Up to 16 panes: one decoder instance per terminal or one shared; the idle memory of 16 empty panes with the addon, measured before and after; the same for the idle CPU of the layer. The architect sets a ceiling and records it here.
- **T7. The addon's maturity** (alpha and beta by its own README) and who maintains it; a pinned version and a way back if it is dropped.
- **T8. The test hook** of AC8, AC14, AC15, AC23, AC24, AC31, AC43 to AC52 and AC57: per held picture, its source ("program" or "pasted"), its size in cells, its decoded bytes and the hash of its bytes; the count and the total; no production effect.
- **T10. Where a pasted picture is drawn (architect decides; the PM said "inside the terminal").** Candidates: (i) written locally into xterm as an image sequence with `term.write` (never `pty_write`) at the cursor line, so it scrolls with the text, but a full-screen program that repaints (Claude Code does) may draw over it or leave it stale, and it would sit in the buffer, so AC20 applies to it; (ii) an overlay layer of the pane, anchored to the cursor's buffer line at the time of the paste and moved with the scroll, independent of the buffer; (iii) a strip docked at the bottom of the pane. Whatever is chosen must keep AC45, AC46, AC47 and AC52, and must say what happens on a resize (AC15), a repaint, and when the tab is hidden and shown (AC17). The picture is anchored to the cursor line at the moment of the paste, which is where the path text is typed.
- **T11. The source of the pasted picture.** AC44 needs the bytes drawn to equal the saved file's. Draw from the `File` the page already holds, or read the saved file back; if the save fails nothing is drawn (AC54). The picture is shown only after the save has returned its path.
- **T12. What counts a pasted picture:** the same per-picture, per-terminal and app-wide budgets as a program's (AC48, AC51), and the same decoder limits; the declared size is read from the header before any decoding (AC50). Whether the page's own image decoder (`createImageBitmap`, an `<img>`) is allowed or the addon's decoder is the only one: the decoder for a clipboard file is a second decoding path and goes to the security reviewer.
- **T13. The file may outlive or be outlived by its picture:** `save_clipboard_image` deletes files older than a day on the next save (`state.rs:133-139`), so a picture still drawn after a day may no longer have its file; the larger view must not imply the path still exists.
- **T9. After a replay,** what do the cells of a Unicode-placeholder picture show once the picture is gone (blank, or the placeholder characters as tofu), and does the program re-send its pictures when the grid is resized after an attach (the page sends `pty_resize` on attach, `TerminalView.tsx:214`; a resize to the same size may raise no signal)? Also: what a program that asks for more cells than the grid gets (scroll or clip, AC8).

## 10. Decided by the PM, 2026-12-18 (the spec gate), and the questions as asked

**Everything is decided (Q1 to Q5); no question is open.** The criteria that test each decision are named.

| Q | Decision (2026-12-18) | Tests |
| - | --------------------- | ----- |
| Q1 = **c**, against the analyst's recommendation (a) | The terminal shows the pictures a program draws itself **and** the picture the owner pastes from the clipboard, drawn inside the terminal. Not (b): ikeTerm makes no thumbnail of its own from tool results or transcripts. Drag and drop is not part of it (D13) | AC1 to AC4 (program), AC43 to AC56 (pasted) |
| Q2 = a (as recommended) | All three protocols through the addon; kitty first via a spike of the 0.10 beta (T1); if the spike fails, fall back to iTerm2 and SIXEL | AC1 to AC4, section 5 note on the fallback |
| Q3 = a (as recommended) | A click opens a large view with "Chép ảnh" and "Lưu ảnh…", reusing the Chat zoom, only when the program is not capturing the mouse; saved only on the owner's choice | AC9 to AC13, AC53 |
| Q4 = a (as recommended) | 6 Mpx per picture, 64 MB per terminal, 192 MB app-wide, 8 MB for an unfinished sequence; a placeholder past a limit | AC22 to AC25, AC48 to AC51 |
| Q5 = a (as recommended) | Program pictures are lost on a replay after a reconnect or restart, and one line says so | AC30 to AC32b, AC52 |

The questions as asked (answered above; kept for the record):

**Q1. Ảnh trong terminal đến từ đâu?** (a) Chỉ ảnh do chính chương trình trong tab vẽ ra (Claude Code, hoặc một lệnh bạn chạy như công cụ xem ảnh); ikeTerm không tự thêm ảnh nào. **Khuyến nghị (a)**: đúng chỗ ảnh nằm trong hình bạn đưa (xen giữa đầu ra, ngay dưới lệnh gọi công cụ), không phải đoán vị trí dòng, và là phần nhỏ nhất dùng được; hạn chế: Claude Code chỉ vẽ khi biết tab hỗ trợ (xem T2). (b) Như (a), thêm: ikeTerm tự lấy ảnh trong kết quả công cụ (từ transcript mà app đã đọc cho khung Chat) rồi hiện thành dải ảnh: không phụ thuộc Claude Code nhận biết terminal, nhưng terminal không có chỗ neo để chèn giữa các dòng nên phải là một dải riêng cạnh terminal, và bộ đọc transcript hiện không đọc ảnh nằm trong kết quả công cụ; lớn hơn nhiều. (c) Như (a), thêm: ảnh bạn dán hoặc kéo thả hiện thumbnail ngay trong tab (hiện chỉ dán đường dẫn).

**Q2. Hỗ trợ giao thức nào, và chấp nhận thư viện mới nào?** (a) Cả ba (kitty, iTerm2, SIXEL) qua addon ảnh của xterm.js; kitty cần bản 0.10 beta (chưa chính thức), nên bước đầu là một thử nghiệm ngắn (T1); chính sách bảo mật của trang đã có `wasm-unsafe-eval` và ảnh `blob:`, nên dự kiến không phải nới CSP (vẫn nhờ architect và security-reviewer xem). **Khuyến nghị (a)**: chỉ giao thức kitty mới hiện được ảnh của Claude Code theo cách đọc của chúng tôi; hai giao thức còn lại đi kèm cùng addon. Nếu thử nghiệm không qua, lùi về (b). (b) Chỉ iTerm2 và SIXEL (addon 0.9.0 chính thức): ổn định hơn, nhưng theo cách đọc hiện tại không hiện được ảnh của Claude Code, chỉ ảnh của các công cụ như imgcat. (c) Chỉ kitty: gọn, nhưng phụ thuộc hoàn toàn vào bản beta.

**Q3. Xem lớn, chép và lưu ảnh?** (a) Bấm vào ảnh mở khung xem lớn (dùng lại kiểu khung xem ảnh của Chat, Esc để đóng), có "Chép ảnh" và "Lưu ảnh…" (hộp thoại lưu của hệ điều hành); có cả đường bàn phím. **Khuyến nghị (a)**: ảnh chụp màn hình nhỏ trong ô thường khó đọc, và chép hoặc lưu chỉ chạy khi bạn bấm. (b) Chỉ xem lớn, không chép hay lưu: ít bề mặt hơn. (c) Không phóng to: ảnh chỉ hiện đúng cỡ chương trình xin, ít việc nhất.

**Q4. Giới hạn chống ảnh phình bộ nhớ?** (a) Tối đa 6 triệu điểm ảnh cho mỗi ảnh (đủ cho ảnh chụp 2560x1600), 64 MB ảnh đã giải mã cho mỗi terminal, 192 MB cho cả app, một chuỗi ảnh dở dang bị bỏ sau 8 MB; quá giới hạn thì ô ảnh hiện một dòng chữ, không chạy tiếp. **Khuyến nghị (a)**: vừa laptop chạy cạnh phiên của bạn, tối đa 16 pane vẫn có trần chung. (b) Chặt hơn: 2 triệu điểm ảnh, 32 MB mỗi terminal, 96 MB cả app, 4 MB mỗi chuỗi; nhẹ hơn nhưng ảnh chụp màn hình Retina bị chặn. (c) Rộng hơn: 16 triệu điểm ảnh, 128 MB mỗi terminal, 512 MB cả app, 16 MB mỗi chuỗi; hiện được mọi ảnh nhưng 16 pane có thể ăn nhiều gigabyte.

**Q5. Khi cửa sổ nối lại hoặc mở lại app (host vẫn chạy), ảnh cũ thế nào?** (a) Mất, thay bằng một dòng chữ "[ảnh: không giữ lại khi nối lại]"; chữ trước và sau ảnh vẫn còn. Dòng chữ hiện một lần ở cuối phần phát lại, không đặt đúng chỗ ảnh cũ (với ảnh dùng ký tự giữ chỗ Unicode, dữ liệu ảnh và các ô hiện ảnh nằm ở hai chỗ khác nhau trong luồng). **Khuyến nghị (a)**: hiện host giữ 4 MB đầu ra mỗi terminal, một ảnh chụp màn hình chiếm cả phần tư, vài ảnh sẽ đẩy hết chữ ra ngoài; ngoài ra mỗi lần nối lại phải giải mã lại tất cả, và vết cắt giữa chừng để lại rác. Ảnh không nằm ở host nên cũng không nằm trong nhật ký sự kiện. (b) Host giữ vài ảnh gần nhất trong bộ nhớ (không ghi đĩa, mất khi host dừng) và phát lại: bạn thấy lại ảnh sau khi nối lại, nhưng host phải giữ dữ liệu ảnh (có thể là màn hình của bạn) và thêm phần việc ở host. (c) Giữ nguyên như chữ: ảnh nằm trong 4 MB đầu ra và hiện lại chừng nào còn trong đó; không thêm việc ở host nhưng gặp mọi vấn đề trên.

## 11. Design (architect, 2026-12-18, IKE-343)

**Read for this section** (working tree at 3024216a; nothing was run): `src/components/TerminalView.tsx` (whole); `src/lib/terminals.ts`; `src/components/Chat.tsx:72-91, :212-247`; `src/app/useAppKeys.ts:49-125`; `src/components/settings/Prefs.tsx:17-65`, `form.ts`, `SettingsPage.tsx:143-174`, `ConfigSections.tsx:100-103`; `src/App.tsx:484-491`; `src-tauri/src/pty.rs:37-136, :205-242`; `src-tauri/src/config.rs:55-250`; `src-tauri/src/state.rs:110-146`; `src-tauri/src/host/session.rs:75-334`; `host/ring.rs`; `host/replay.rs`; `host/mod.rs:27-35, :59, :122-124`; `host_proto/frame.rs:101-116`; `pty_host.rs:198-241, :785-787, :1986, :2023, :2042`; `host/tests.rs:116-168, :1017-1043`; `e2e/app.spec.ts:1859-1895`; `playwright.config.ts:24`; `.github/workflows/ci.yml:14, :59`; `tauri.conf.json:30`; `node_modules/@xterm/xterm` 6.0.0 (`typings/xterm.d.ts:32, :555-613, :767, :1147-1157, :1835, :1864`; the parser table in `lib/xterm.mjs.map`); the installed addons (fit 0.11.0, search 0.16.0, web-links 0.12.0, webgl 0.19.0; **no image addon is installed**); `scripts/frd.mjs:36-40, :85-89, :157-158`; `scripts/design.mjs:173-185`; `docs/design/manifest.js:7`; `docs/terminal.html:86-137`.

Names below are proposals; the shapes, the places and the order are the design.

### 11.1 Decisions

1. **The kitty half is not buildable on the installed core as it stands; step 0 decides it (T1).** xterm 6.0.0 has no APC handler: its parser table sends `ESC _` (and C1 `0x9F`) to `SOS_PM_APC_STRING` with the action `IGNORE` until ST, and the typings offer `registerDcsHandler` and `registerOscHandler` only. So a kitty handler in the 0.10 beta either reaches into the core's internals or needs a newer core. The spike (11.2) records the beta's `peerDependencies` on `@xterm/xterm` **first**. If it needs a newer or beta core, the step stops: replacing the core under every terminal is a PM decision, larger than "a beta addon" (11.13). IIP and SIXEL use public DCS and OSC handlers and do not depend on this.
2. **One stream guard in the page, in front of `term.write` (T5, T9, T11, AC13, AC22, AC25, AC27, AC35).** A pure module, `src/lib/termImages.ts`, holds a `PictureGuard` fed from the one `pty-data` listener (`TerminalView.tsx:199`), **before** the `held` resize buffer. It is the gate; the addon's own limits are the second line. It never decodes pixels. It does these jobs:
   - it recognises the picture sequences of 11.3;
   - it reads the declared size from the head of a sequence, before the addon gets it (11.3);
   - it clamps cell requests to the grid (AC8);
   - it refuses kitty `t=f|t=t|t=s` (AC27);
   - it caps every string sequence at 8 MiB (AC25);
   - with the switch off, it swaps a picture for the AC35 text;
   - it turns the host's replay mark into the AC31 line (decision 5).
   Why not only the addon: the core swallows an unterminated APC until the next ESC, so AC25's `AFTER` never shows without a cut in front. AC22, AC35 and AC31 need ikeTerm's own lines, and the addon reports none of them.
3. **How a Claude tab learns it may draw (T2): the force variable, no XTVERSION answer.**
   - **Chosen:** (i) `CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1` is set on Claude tabs when the switch is on.
     - It is set in `claude_launch` (`pty.rs:39`), which already returns the variables only a Claude command gets. It goes into that list **before** the Settings `claude_env` entries, so an owner's own value in Settings wins. `launch_env` then sets it after the removal of the inherited `CLAUDE_CODE_*`, as it does `CLAUDE_CODE_NO_FLICKER` ("set wins over remove", `pty.rs:84-96`). The inherited ones are still removed (AC36b).
     - `claude auth …` gets no variable (`pty.rs:44`), and a Shell tab gets none (AC37).
     - The other two callers of `build_launch` get it too, by the same code: a Task's terminal (`pty_host.rs:1986`) and an execution's terminal (`:2023`). Both are Claude terminals shown in a tab.
     - Headless host runs keep their allowlist (`envallow.rs`) and get nothing.
     - **tmux:** the claim is that the variable skips Claude Code's tmux check. A Claude tab starts `claude` directly, not inside tmux. A `claude` the owner types inside tmux in a Shell tab does not get the variable. So no tab of ikeTerm forces pictures through a tmux that drops APC.
   - **Rejected:** (ii) answering `XTVERSION` with a kitty or Ghostty name.
     - It states another product's identity, which the originality rule refuses.
     - It makes programs assume that product's other features. The kitty **keyboard** protocol is the dangerous one: programs that see kitty may send `CSI > 1 u` and expect kitty key reports, which xterm 6 does not produce, so keys could break.
     - With no window attached nothing answers it anyway (`session.rs:171-182`).
     - The core has no XTVERSION reply today. A search of the bundle and its source map for `XTVERSION` or `>|` found none; it answers only device attributes (`[>0;276;0c`).
   - **AC5 is rewritten to a guard against (ii)** (11.10 a).
   - **Not verified:** that the variable makes Claude Code draw. This is an outside claim (section 3). Step 0b captures it.
4. **The pasted picture is drawn in a strip of thumbnails laid over the top-right corner of the pane's terminal area, made of page elements, never written into the terminal (T10).**
   - **What tips the choice: the alternate buffer.** A Claude tab runs full-screen by default (`claudeFullscreen` is true by default, `config.rs:176`), and that is where a paste happens. Not verified: that Claude Code's full-screen renderer uses the alternate buffer.
   - (i) **A local `term.write` of an image sequence, rejected.**
     - It moves the cursor under a program that keeps its own model of the screen, so Claude Code's next repaint lands on the wrong rows.
     - The repaint also draws over the picture.
     - It puts the picture in the buffer, so AC20 and search apply to it.
   - (ii) **An xterm decoration anchored to a marker, rejected.**
     - `registerMarker` works on the normal buffer only, and `registerDecoration` "returns undefined if the alt buffer is active" (`xterm.d.ts:1143-1157`). So it fails exactly in the main case.
     - In the normal buffer, the anchored line is the prompt line, and a full-screen program redraws it.
   - (iii) **An overlay strip, chosen.** It is independent of both buffers, never enters the PTY, the ring or the buffer, and stays correct on a repaint, a resize and a hide.
     - It sits over the terminal, inside the pane's padding box, so the grid does not shrink and no resize reaches the program.
     - It holds the tab's pasted pictures, newest on the right. Each thumbnail is a button of at most 20 columns by 6 rows (AC47), sized from the cell size (`host.clientWidth / term.cols`, `host.clientHeight / term.rows`), and capped to the grid after a resize.
     - A picture evicted by the budget (AC51) becomes a placeholder tile: `ImageOff` icon, no text.
     - One button "Ẩn ảnh đã dán" releases every pasted picture of the tab.
     - **AC48's line goes in the strip, not in the terminal.** "[ảnh dán vượt giới hạn: chỉ dán đường dẫn]" is a text tile there, shown once per refused paste and removed by "Ẩn ảnh đã dán". Written into a full-screen tab, the repaint that the typed path causes would erase it at once.
     - The strip is React state of `TerminalView`. So a reload or reattach loses it (AC52), and closing the tab frees it (AC57).
   - **Spec change:** this replaces the analyst's note "anchored to the cursor line at the moment of the paste" (T10). See 11.10 f.
5. **The host strips pictures from the ring and marks the replay in the stream (T3, Q5 a, AC30 to AC32).**
   - **The filter.** `host/replay.rs` gains `PictureFilter`, a streaming byte scanner with state across reads. Its grammar is 11.3, with the same fixtures on both sides. `Inner` gains `pictures: PictureFilter` and `picture_at: Option<u64>`, the stored position of the last dropped picture.
   - **`push_output`.** For each piece of at most `OUTPUT_CHUNK` of the live text (cut between characters, as `split_output` cuts), it does this:
     1. `seq = ring.next_seq()`;
     2. `kept = filter.feed(piece)`, and `ring.append(&kept)`;
     3. when the filter dropped a picture, `picture_at = Some(seq)`;
     4. `end = ring.next_seq()`;
     5. send `Output { seq, end, text: piece }` with the **whole** piece.
   - **Numbering.** `seq` and `end` number the **stored** stream, as `next_seq`, `buffer_bytes` and `attach(since)` already do. Consecutive events still meet (`seq == previous end`): `host/tests.rs:129` and the resume of `:1040` hold. `end - seq` is less than `text.len()` only for a piece that held a picture. `:130` asserts `end >= seq + text.len()` on a ticker with no picture, so it holds and stays unedited.
   - **`attach`.** After the replay events, when `picture_at >= replay.from_seq`, it sends **one** more event `Output { seq: next, end: next, text: REPLAY_MARK }`, where `REPLAY_MARK = "\x1b_iketerm;pictures-not-kept\x1b\\"`. The mark goes in the same event stream right after the replay, so it is ordered after it. An `AttachOk` field would not be: `pty_attach` resolves on another path than the pump's emits.
     - An older Desktop's xterm ignores the APC.
     - No count goes anywhere: not into `AttachOk`, not into the `client.attached` log line (`host/mod.rs:124`), not into the event log.
   - **Placeholder cells.** U+10EEEE and the at most 3 following characters of the kitty row and column diacritic table become **one space** in the ring, not nothing, so columns do not shift. Without this, a replayed full-screen screen would show placeholder characters with no picture: the page sends `pty_resize` at the same size on attach (`TerminalView.tsx:214`), so no repaint comes.
   - **Placeholders on the live path after a reload (T9).** A running program whose picture was transmitted before the reload may keep repainting placeholder cells. The new page has no image for them. What those cells show is what the addon draws for an orphan placeholder, which spike item 3 records.
     - If the addon draws them blank, nothing more is done.
     - If it draws a visible glyph, F1 adds one rule to the guard: while the terminal has seen no kitty transmission since this page attached, U+10EEEE plus at most 3 diacritics becomes one space. That covers the reload. A mix of old and new pictures after a new transmission is left as the addon draws it.
     - With the switch off, the guard always turns placeholders into spaces, so the cells are blank. AC35's text is written where the transmission came.
   - **No protocol change:** `PROTO`, `Event::Output` and `AttachOk` are unchanged.
   - **An older host** that outlives a Desktop of this step:
     - still keeps and replays picture bytes, so the page decodes them again (AC31 does not hold);
     - replays kitty queries, so the addon answers them into the program (AC32b does not hold; the answer is the fixed form of `kittyReply`).
     Both hold once the host restarts on this version. This is accepted, not mitigated: a mitigation would need a new cap in `hello` and a check in the page, for a window that ends at the host's next restart. It is listed for the security reviewer (11.8 item 13).
6. **Who counts memory (T6, AC23, AC24, AC51, AC57).**
   - Each terminal has its own addon instance (one per `Terminal`; the addon cannot be shared).
   - The page keeps one registry in `src/lib/terminals.ts`, beside `terminals` and `searches`: `images` (the addon per tab) and `pasted` (the pasted pictures per tab: bitmap, bytes, size, hash).
   - After each write that completed a picture, and after each paste, `TerminalView` runs `fitBudget`. It is a pure function in `termImages.ts`. It reads every terminal's addon usage plus its pasted bytes, and returns:
     - a new `storageLimit` for the addon of the terminal that grew, set to at most 64 MiB minus its pasted bytes, lowered further while the app total is over 192 MiB;
     - which pasted pictures to evict, oldest first.
     The addon evicts its own oldest and shows its placeholder. When that terminal holds less than the excess, the other terminals are lowered in registry order.
   - The page has no timer for this: it runs on writes and pastes only.
   - Closing a tab runs the existing clean-up: `term.dispose()` disposes the addon, and the new lines close the bitmaps and delete both registry entries (AC57).
   - **Idle ceiling:** 16 empty panes with the addon add at most 32 MB of JS heap and no timer. The spike measures it (11.2, item 9). If the spike is over, the addon is loaded on the first picture sequence the guard sees in that terminal (the guard already knows), not at start.
7. **The decoders (T11, T12).**
   - **Program pictures:** only the addon decodes them (WebAssembly for SIXEL; the addon's own path for IIP and kitty PNG).
   - **Pasted pictures:** the page decodes them with `createImageBitmap`, the first frame only, so a GIF does not animate.
     - The source is the `ArrayBuffer` read once from the clipboard `File`, the same bytes passed to `save_clipboard_image`. The Rust side writes the body unchanged (`state.rs:144`), so AC44 is the hash of those bytes (`crypto.subtle.digest`, in the page).
     - It is decoded only after the save returned a path (AC54, AC55), only when the switch is on (AC56), and only after `imageSize` read the declared size from the header (AC50). `imageSize` is in the same pure lib and covers PNG IHDR, GIF screen, WebP VP8/VP8L/VP8X and the JPEG SOF segments.
     - The header must match the MIME type. When the magic differs, nothing is drawn and no line is shown. The existing test pastes 3 bytes as a PNG and must still pass (AC38).
     - This is a second decoding path, so the security reviewer looks at it (11.8).
8. **The paste folder (T13).**
   - Unchanged. `save_clipboard_image` deletes files older than a day on the next save (`state.rs:133-139`). Nobody else deletes them.
   - The drawn picture never reads the file, so the file may go while the picture stays.
   - The larger view shows no path and has no "open file". "Lưu ảnh…" and "Chép ảnh" use the page's bytes. Nothing implies that the file exists.
9. **Cell size and replies (T5, AC28).**
   - The addon's `enableSizeReports` stays on. It answers the pixel-size queries (`CSI 14 t`, `CSI 16 t`, and XTSMGRAPHICS for SIXEL) with numbers only.
   - The core's `windowOptions` stay off.
   - Kitty replies pass through `kittyReply` in `term.onData` before `pty_write`. A reply is rewritten to `ESC _ G i=<1 to 10 digits> ; <OK or an error code of 1 to 10 capital letters> ESC \`, and any free text after the code is dropped. Any other `ESC _` from the terminal is dropped.
   - `strip_queries` already removes the size queries from a replay. The ring filter removes every APC, kitty queries included (AC32).
10. **Search and resize.**
    - **Search** reads the cells' text. A picture has none, and a placeholder cell holds U+10EEEE, which matches no word. So search finds the text beside a picture and nothing inside it (AC19), with no code.
    - **On a resize**, program pictures stay on their cells as the core reflows the lines. Spike item 3 records whether a picture then breaks across rows. The pasted strip caps its thumbnails to the new grid.
11. **Program pictures larger than the grid (T9, AC8): clip, by clamping the request.**
    - The guard rewrites IIP `width`/`height` given in cells (a bare number), and kitty `c`/`r`, to at most the grid's columns and rows. Aspect is kept by the protocol's default.
    - Pictures sized in pixels are left to the addon:
      - SIXEL;
      - IIP `auto`, `px` or `%`.
      The addon clips the width and scrolls the height (`sixelScrolling` on).
12. **The keyboard path (AC10): ⌘⇧O on macOS, Ctrl+Shift+O elsewhere** ("O" for *open*).
    - It is not taken today (grep of `src/`). It follows the app's modifier rule (`useAppKeys.ts:61`).
    - It is handled in `TerminalView`'s `attachCustomKeyEventHandler`, beside copy and paste, so it opens the newest picture **of the focused terminal**. Left and Right move between the held pictures.
    - It is added to `SHORTCUTS` in `Prefs.tsx` (the copy that `Prefs.tsx:21` says must follow the handler).
    - ⌘⇧I was rejected: Ctrl+Shift+I opens the web inspector in a debug build.
13. **Where the larger view finds pictures.**
    - A click: the cell under the mouse, through the addon's picture-at-cell call (11.2 item 7). It runs in the existing capture-phase `onUp`, after the link lookup (a link wins). It runs only when there is no selection and `term.modes.mouseTrackingMode === "none"` (AC9).
    - The key: a scan up the buffer from the bottom with the same call. Distinct pictures are told apart by the object the call returns. Pasted pictures come first when the strip has any.
    - The scan runs only on the key, never on a timer. **Risk:** its cost on 10 000 lines (11.12).
14. **"Lưu ảnh…" (AC12): a new Rust command that opens the dialog itself.**
    - `save_picture` takes the PNG bytes, opens the system save dialog from Rust (`tauri-plugin-dialog`, already a dependency) and writes only to the path chosen there. The page never sends a path.
    - Rejected: the precedent of `framework_export`, a JS `save()` and then a write to a path the page sends (`FrameworkSection.tsx:111-114`). That would be a write-any-bytes-to-any-path command.
    - "Chép ảnh" (AC11) is `navigator.clipboard.write([new ClipboardItem({ "image/png": blob })])` on the click.

### 11.2 Step 0: the spike (frontend-engineer, after the EM's word on the download)

**The install (approved by the PM, 2026-12-18).** The engineer reads the exact version from `npm view @xterm/addon-image versions` and `npm view @xterm/addon-image@<v> peerDependencies license dist.unpackedSize`, then runs **`npm install --no-save @xterm/addon-image@<exact 0.10 beta>`**. The spike record states that version, the licence (it must be MIT, or the spike stops) and the size. `--no-save` is required: `package.json` carries uncommitted work of another ticket (git status at 3024216a), and the spike must not touch it or the lock file. No version is written here from memory.

**Step 0b (EM, manual, before the verdict).** Capture what Claude Code really sends:
1. In a Shell tab of ikeTerm Dev, run `CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1 script -q <scratch>/claude-picture.bin claude --model claude-haiku-5-5`.
2. In a scratch repo, ask it to read a small PNG.
3. Run `/exit`.
The file holds the bytes. If no kitty APC is in it, the variable did not work: T2 fails, and the EM tells the PM before any build (11.13).

**The page.** `docs/ui-sandbox/2026-12-18-terminal-images-spike.html` is served by `npm run dev` (Vite transforms the module script of any HTML under the root; not verified for `docs/`; if it is not served, use a root-level `spike-images.html`). It is **not committed**. The EM grants this one file to the frontend-engineer for step 0. The page makes one `Terminal` of xterm 6.0.0 with addon-webgl 0.19.0 and the beta, and runs each item with WebGL on, then again after `webgl.dispose()`. The results are recorded in the ticket, and the architect copies them into 11.2 when step 0 is done.
1. **The package:** `peerDependencies` (**stop if it is not satisfied by `@xterm/xterm` 6.0.0**), licence, unpacked size, the wasm size, and whether it loads beside webgl 0.19.0 with no console error. Also a grep of its `lib/` for `fetch(`, `XMLHttpRequest`, `WebSocket`, `importScripts`, `new Worker(`, `file:`.
2. **(a) Kitty, direct transmission:** `ESC _ G a=T,f=100,t=d,i=7,c=10,r=4,q=0 ; <base64 of a 2x2 PNG> ESC \`. Read the image layer's pixels over the 10x4 cells.
3. **(a) Kitty, Unicode placeholders:** `a=T,U=1,f=100,t=d,i=42,c=10,r=4`. Then 4 rows of 10 cells `U+10EEEE` + the row diacritic + the column diacritic, with the foreground colour set to the id. Then **the bytes of step 0b** fed as they are. Record:
   - pixels over the cells;
   - `term.getSelection()` over those rows;
   - what orphan placeholders draw (the cells with no transmission);
   - what a resize to fewer columns does to the cells.
4. **(b) IIP:** `ESC ] 1337 ; File=inline=1;width=10;height=4:<base64> BEL`.
5. **(c) SIXEL:** `ESC P q "1;1;2;2 #0;2;100;0;0 #0~~ ESC \`.
6. **Hostile:**
   - kitty `t=f`, `t=t` and `t=s` with a canary path in base64: what is drawn, the network panel, and the `onData` bytes;
   - `a=q`: the reply bytes;
   - a 20 MB APC with no end: does the core recover;
   - 20000x20000 in each protocol: what draws, and whether a placeholder appears;
   - `CSI > q`: is anything answered.
7. **The surface T8, AC9 and AC23 need:** the exact names and units of the picture-at-cell call (expected `getImageAtBufferCell`), `storageUsage`, the `storageLimit` setter, `pixelLimit`, `sixelSizeLimit`, `iipSizeLimit`, `showPlaceholder`, and any kitty size limit. Also: do transmitted-but-unplaced kitty images (`a=t`) count in the usage?
8. **The layer:** its element and class (for e2e pixel reads), and whether it draws over WebGL and the DOM renderer alike.
9. **T6:** in Chrome, `performance.memory.usedJSHeapSize` of 16 empty terminals with and without the addon, and whether the addon starts any timer.

**Pass condition.**
- **Must hold:**
  - item 1: the peer is met by xterm 6.0.0, with an MIT or compatible licence;
  - item 2 draws;
  - item 3 draws for the synthetic sequence **and** for the bytes of 0b, when 0b found an APC;
  - item 6: the file, temp and shm forms draw nothing, make no request and type nothing but a fixed error;
  - all of these under WebGL and DOM alike.
- **On a pass:** the EM asks the PM for the pinned version (11.13), then installs it with `--save-exact`.
- **On a fail of item 2, 3 or 6:** fall back as section 5 says. Install `@xterm/addon-image` 0.9.0, the stable release, exact. Delete AC1, AC4, AC5, AC6, AC20 and AC36, with a note in the ticket, and tell the PM that Claude Code's pictures will not show. The guard, the host filter, the pasted strip and the rest of this design are unchanged. The guard's kitty branch then drops every kitty APC instead of passing it.
- **On a fail of item 1 by the peer:** this is not a fallback by itself. It goes to the PM: accept a newer core, or fall back (11.13).
- **What the record changes:** items 7 and 8 set the names the engineer and QA use. Item 3's selection result decides whether AC20 needs `stripPlaceholders`; it stays in any case (cheap). Item 9 decides eager against lazy loading (11.1 decision 6).

### 11.3 The byte grammar (one contract for `PictureGuard` in TypeScript and `PictureFilter` in Rust)

**Introducers.**
- ESC forms: `ESC _` (APC), `ESC P` (DCS), `ESC ]` (OSC), `ESC X` (SOS), `ESC ^` (PM).
- C1 forms: `U+009F` (APC), `U+0090` (DCS), `U+009D` (OSC), `U+0098` (SOS), `U+009E` (PM).

**Terminators**, as the installed core's parser table has them (`lib/xterm.mjs.map`: the "anywhere" rows, then `OSC_STRING` and `DCS_PASSTHROUGH`), not as the standard has them.
- **Any `ESC`** ends any string sequence:
  - an OSC or DCS ends with success (`OSC_END`, `DCS_UNHOOK`);
  - an APC, SOS or PM leaves its string state for `ESCAPE`.
  So `ESC \` is that `ESC` plus a final `\`. An `ESC` followed by anything else ends the string and starts a new sequence, which is scanned again from that `ESC`.
- **`CAN` (`0x18`) and `SUB` (`0x1A`)** end any of them as an abort.
- **A C1 code point `U+0080` to `U+009F`** ends it as well: `U+009C` as ST, and an introducer by starting a new sequence.
- **`BEL`** ends an OSC only.

Nothing else ends a string. So the core alone swallows a picture with no end up to the next `ESC`. That is why both sides cut at 8 MiB.

**Picture sequences:**
- every APC whose body starts with `G` (kitty);
- an OSC whose body starts with `1337;File=`, `1337;MultipartFile=`, `1337;FilePart=` or `1337;FileEnd` (IIP);
- a DCS whose parameters (`0-9`, `;`) are followed by `q` (SIXEL).

**Every string sequence**, a picture or not, is counted. At 8 MiB of characters it is cut:
- **the page** writes `CAN`, then once the line "[ảnh vượt giới hạn: không hiện]", and passes the rest through as text (AC25);
- **the host** stops dropping and keeps the rest as text in the ring.

**What the host keeps:** everything except every APC (pictures, queries and the replay mark alike), every IIP OSC and every SIXEL DCS.
- An APC is dropped from its introducer on.
- An OSC or DCS cannot be classified at its introducer. The filter holds its prefix, at most 32 bytes: enough for `1337;MultipartFile=` (19 bytes) and for DCS parameters up to `q`.
  - When the prefix makes it a picture, the prefix and the rest are dropped.
  - Otherwise, or at 32 bytes, the prefix goes into the ring and the sequence is kept as it comes.
- So the memory is O(1): a state, a byte counter and that prefix of at most 32 bytes.
- U+10EEEE plus at most 3 following kitty diacritics become one space.
- `strip_queries` is unchanged.

**What the page does with a picture sequence.** It holds back only the control part: the kitty keys up to `;`, or the IIP arguments up to `:`, at most 4 KiB, beyond which the sequence is refused. It also holds the first 64 characters of the payload. Then it decides, in order:
1. **Switch off:** drop the sequence, and write "[ảnh: đang tắt]" (AC35).
2. **Kitty `t=` other than `d`:** drop it (AC27). Every following kitty chunk of that transmission (`m=1` with no `a=`) is dropped until one with `m=0`.
3. **Declared size over 6 000 000 px:** drop the sequence, write the AC22 line, and drop that transmission's following chunks as in item 2. The size comes from:
   - kitty `s`×`v`;
   - the PNG IHDR, or the GIF and WebP header, in the first 48 decoded bytes;
   - the SIXEL raster `"Pan;Pad;Ph;Pv`.
   A JPEG's size, and a SIXEL with no raster attributes, are not found within the bytes held. They are left to the addon's own `pixelLimit` (11.12).
4. **Otherwise:** clamp `c`, `r` and the IIP cell `width`/`height` to the grid (decision 11), and pass the sequence through unchanged.

**The replay mark** `REPLAY_MARK` is replaced by the line "[ảnh: không giữ lại khi nối lại]".

**How the page writes a line.** In the normal buffer, the line plus `\r\n`. In the alternate buffer, `ESC 7` + the line + `ESC 8`, so a full-screen program's cursor does not move.

### 11.4 Contracts

1. **Tauri command `save_picture`** (new, `state.rs`).
   ```rust
   #[tauri::command(async)]
   pub fn save_picture(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<bool, String>
   ```
   - **The body** is raw PNG bytes, as `save_clipboard_image` takes its body.
   - **A body that is not PNG** (the 8-byte PNG signature) is refused with `tr("Ảnh không phải PNG", "The picture is not a PNG")`, before any dialog opens.
   - **The dialog** is `app.dialog().file().add_filter("PNG", &["png"]).set_file_name("anh.png").blocking_save_file()`. It is `async`, so it never blocks the main thread.
   - **Results:** `Ok(false)` on Cancel, which writes nothing. `Ok(true)` after `fs::write` to the chosen path. A write error comes back as `Err(e.to_string())`.
   - **TS:** `invoke<boolean>("save_picture", pngBytes)`.
   - **Mock (QA):** records the call and returns `true`.
   - Registered in `lib.rs` beside `save_clipboard_image`.
2. **Config key `terminalImages: boolean`, default `true`.**
   - `config.rs`: `ConfigFile.terminal_images` with `#[serde(default = "default_true")]`, `LoadedConfig.terminal_images`, and the default config.
   - TS: `LoadedConfig.terminalImages` in `src/types.ts`.
   - Saved by `save_config` with `{ patch: { terminalImages } }`.
   - `App.applyConfig` calls `setImagesOn(config.terminalImages)`.
   - Mock: `load_config` answers `terminalImages: state.terminalImages ?? true`.
3. **The variable:** `CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1`, from `claude_launch(command, args, env, images: bool)`, where `images` is `config.terminal_images`. 11.1 decision 3 says where.
4. **The replay mark:** `REPLAY_MARK = "\u001b_iketerm;pictures-not-kept\u001b\\"`, the same text as a Rust `pub const` in `host/replay.rs` and an exported `const` in `termImages.ts`. Each side has a test that asserts the literal.
5. **The `termImages.ts` exports**, pure, with no Tauri and no `tr` import (the texts come in as options):
   - **Limits:** `PIXEL_LIMIT = 6_000_000`, `TERMINAL_BYTES = 64 * 1024 * 1024`, `APP_BYTES = 192 * 1024 * 1024`, `SEQUENCE_LIMIT = 8 * 1024 * 1024`, `PASTED_MAX = { cols: 20, rows: 6 }`, `REPLAY_MARK`.
   - **The guard:** `class PictureGuard { constructor(o: { on(): boolean; grid(): { cols: number; rows: number }; alt(): boolean; lines: { tooBig: string; off: string; notKept: string } }); feed(text: string): { out: string; pictures: number } }`.
   - **Helpers:**
     - `kittyReply(data: string): string | null` (null when `data` is not an APC);
     - `stripPlaceholders(text: string): string` (`/\u{10EEEE}\p{M}{0,3}/gu`);
     - `imageSize(bytes: Uint8Array, mime?: string): { width: number; height: number } | null`;
     - `fitBudget(...)`, shaped by the engineer and covered by the `.check.ts`.
6. **The test hook (T8)**, set only when `import.meta.env.DEV`. e2e runs on the Vite dev server (`playwright.config.ts:24`), and a built app has no hook.
   ```ts
   window.__ikeTermImages = { held(tab?: string): HeldPicture[]; total(tab?: string): number };
   type HeldPicture = { tab: string; source: "program" | "pasted"; cols: number; rows: number; bytes: number; sha256: string | null };
   ```
   - `bytes` and `total` are decoded bytes, `width * height * 4`.
   - `sha256` is lowercase hex for a pasted picture, and `null` for a program's.
   - A program picture's `cols` and `rows` come from the cell scan of 11.1 decision 13.
   - QA asserts against `64 * 1024 * 1024` and `192 * 1024 * 1024`.
   - **The mock is the host.** e2e has no real host, so the AC31 and AC32b tests emit the replay as the new host sends it: the text with the picture taken out, then `REPLAY_MARK`. The same goes for any replay in ti.
7. **New texts** (Vietnamese in code, English in `en.ts`, ikeTerm's own words): those of D6, plus:
   - "[ảnh dán vượt giới hạn: chỉ dán đường dẫn]" (AC48, in the strip);
   - "Ẩn ảnh đã dán";
   - "Mở ảnh đã dán {n}";
   - "Ảnh trước";
   - "Ảnh sau";
   - "Đã chép ảnh.";
   - "Đã lưu ảnh.";
   - "Không chép được ảnh: {error}";
   - "Không lưu được ảnh: {error}";
   - the switch's description "Ảnh do chương trình vẽ ra và ảnh bạn dán. Tab Claude mới mới nhận được.";
   - the shortcut row "Mở ảnh mới nhất trong terminal".

### 11.5 Changes by file

- **`src-tauri/src/host/replay.rs`:**
  - `PictureFilter` (11.3), `REPLAY_MARK`, and the kitty diacritic table as a sorted `const [u32; N]` (public data of the protocol);
  - the module comment gains its third job;
  - unit tests.
- **`src-tauri/src/host/session.rs`:**
  - `Inner.pictures` and `Inner.picture_at`;
  - `push_output` piece by piece (11.1 decision 5);
  - `attach` sends the mark;
  - the final flush in `read_loop` goes through `push_output` as before.
- **`src-tauri/src/host/tests.rs`:** the tests of AC29, AC30, AC30b, AC31 (host) and AC33.
- **`src-tauri/src/pty.rs`:** `claude_launch` gains `images: bool`; `build_launch` passes `config.terminal_images`; the tests of AC36, AC36b and AC37.
- **`src-tauri/src/config.rs`:** the key (11.4 item 2), and its default in the config test.
- **`src-tauri/src/state.rs`:** `save_picture`, and the unit test of the PNG check.
- **`src-tauri/src/lib.rs`:** registers `save_picture`.
- **`src/lib/termImages.ts` and `termImages.check.ts`** (new): 11.4 item 5.
- **`src/lib/terminals.ts`:** the `images` and `pasted` registries, `imagesOn()` and `setImagesOn()`.
- **`src/components/TerminalView.tsx`:**
  - loads the addon with `pixelLimit: 6_000_000`, `storageLimit: 64` (in the addon's unit, per spike item 7), `sixelSizeLimit` and `iipSizeLimit` at 8 MiB, and `showPlaceholder: true`;
  - the guard on the listener;
  - `kittyReply` on `onData`;
  - `stripPlaceholders` on both copy paths (`:164`, `:173`);
  - the click and the ⌘⇧O key;
  - the paste: save, then path (as today), then header, decode, hash, strip and `fitBudget`;
  - the clean-up;
  - the DEV hook.
- **`src/components/PictureView.tsx`** (new): the larger view.
  - It follows the Chat zoom's pattern (`Chat.tsx:243-247`): fixed overlay, Esc, a click outside closes it.
  - It is built from `ui/dialog`, so focus is trapped and goes back to the terminal (AC9).
  - It has `Button` "Chép ảnh" (`Copy` icon), "Lưu ảnh…" (`Download`), and "Ảnh trước"/"Ảnh sau" (`ChevronLeft`/`ChevronRight`). Left and Right work too.
  - Its `alt` is `tr("Ảnh")` only (AC13).
  - `Chat.tsx` is not changed.
- **`src/components/PastedPictures.tsx`** (new): the strip of 11.1 decision 4.
- **Settings:** the switch "Hiện ảnh trong terminal" goes in `src/components/settings/ConfigSections.tsx`, beside fullscreen. The setting is wired through `form.ts`, `SettingsPage.tsx`, `src/types.ts` and `src/App.tsx` (`applyConfig`).
- **`src/components/settings/Prefs.tsx`:** the shortcut row.
- **`src/lib/en.ts`:** the English of every new text.
- **`e2e/terminal-images.spec.ts` and `e2e/fixtures/terminal-images.ts`** (new): the sequences of 11.2 items 2 to 6 as builders, a 2-frame GIF, and hostile forms.
- **`e2e/mock.ts`:** `terminalImages` in `load_config` (`:766`), `save_picture`, and a spy on `navigator.clipboard.write`.
- **`e2e/capture-design-terminal.spec.ts`:** captures of the new frames (11.6 E2).
- **Not changed:**
  - `tauri.conf.json` (AC39): `script-src 'wasm-unsafe-eval'`, `img-src blob:`, `worker-src blob:` and `connect-src` with no outside host are there already;
  - `strip_queries`, `ring.rs`, `host_proto/*`, `pty_host.rs`;
  - `Cargo.toml` and `Cargo.lock` (AC34);
  - `Chat.tsx`;
  - `save_clipboard_image`.

### 11.6 Task split (serial where files overlap: one rust-engineer with one cargo at a time, one frontend-engineer)

| Step | Owner | Files | Covers | Tier | Security | After |
| ---- | ----- | ----- | ------ | ---- | -------- | ----- |
| S0 spike | frontend-engineer | `docs/ui-sandbox/2026-12-18-terminal-images-spike.html` (not committed; granted by the EM) | T1, T6, the record of 11.2 (exact version, MIT licence required, size) | critical | yes (reads a beta package's code) | none: `npm install --no-save` of the beta is approved (PM, 2026-12-18) |
| S0b capture | EM (manual) | scratch only | T2, 11.2 item 3 | — | no | — |
| P0 preview | EM | `docs/ui-sandbox/2026-12-18-terminal-images.html`, its row in `docs/ui-sandbox/README.md` | D8: larger view, pasted strip, the switch row, the three lines | — | no | with S0 |
| G gate | EM, then the PM | the ticket; `package.json` (the pinned addon and `node --experimental-strip-types src/lib/termImages.check.ts` in `check`) and `package-lock.json` | Q2 version | — | yes (dependency) | a passing S0 and S0b, then the PM's word on the exact version; **and, still, the other ticket's `package.json` work committed first** |
| R1 host | rust-engineer | `host/replay.rs`, `host/session.rs`, `host/tests.rs` | AC29, AC30, AC30b, AC31 (host mark), AC32, AC33 | critical | yes (untrusted bytes, ring) | S0 (nothing of the addon; may start at once) |
| R2 launch and save | rust-engineer | `pty.rs`, `config.rs`, `state.rs`, `lib.rs` | AC36, AC36b, AC37, AC12 (command) | standard | yes (environment of `claude`; file write) | R1 (one cargo) |
| F1 pure lib | frontend-engineer | `src/lib/termImages.ts`, `src/lib/termImages.check.ts` | the guard of AC8, AC13, AC22, AC25, AC27, AC28, AC31 (page), AC35; `imageSize` for AC48 and AC50; `fitBudget` for AC23, AC24, AC51 | critical | yes (parser of untrusted bytes) | S0 |
| F2 terminal and UI | frontend-engineer | `src/components/TerminalView.tsx`, `src/components/PictureView.tsx`, `src/components/PastedPictures.tsx`, `src/lib/terminals.ts`, `src/components/settings/ConfigSections.tsx`, `form.ts`, `SettingsPage.tsx`, `Prefs.tsx`, `src/types.ts`, `src/App.tsx`, `src/lib/en.ts` | AC1 to AC5 (AC5: no version answer is added), AC7 to AC28, AC32b (with R1), AC35, AC38, AC40, AC43 to AC57 | critical | yes (clipboard, decoding, save) | F1, G, P0, R2's command name (the contract is enough to start) |
| Q1 e2e | qa-engineer | `e2e/terminal-images.spec.ts`, `e2e/fixtures/terminal-images.ts`, `e2e/mock.ts` | every e2e row of 11.9 | standard | no | the contract (11.4) and S0 items 7 and 8; with F1 |
| Q2 capture | qa-engineer | `e2e/capture-design-terminal.spec.ts`, `e2e/capture-design-settings.spec.ts`; running them writes the new `docs/design/frames/*.html`, which the EM commits in E2 and nobody edits by hand | the frames for E2 | mechanical | no | F2 |
| E1 docs (code commit) | EM | `config.example.json` (`"terminalImages": true`), `README.md` and `README.vi.md` (the key in the "Main keys" line) | — | — | no | R2 |
| E2 docs (flows) | EM | see the list after this table | the FRD | — | no | **Q1 and Q2 green**; F2 |
| E3 | EM | `HANDOFF.md`; the ticket; the manual list for the phase QA round | AC6, AC12, AC18b, AC39b, AC41, AC42 (manual); AC34, AC39 (git diff) | — | no | last |

**What the EM writes in E2, in this order:**

1. **The terminal flows.** `docs/terminal.html` gains `GROUPS` `["J", "Ảnh trong terminal"]` and the flows:
   - J1 "Chương trình vẽ ảnh";
   - J2 "Xem lớn, chép, lưu ảnh";
   - J3 "Ảnh dán";
   - J4 "Giới hạn ảnh";
   - J5 "Nối lại: ảnh không giữ";
   - J6 "Tắt ảnh".
   The test field of each cites the e2e titles of 11.9, **which must already exist**: `frd.mjs:157` fails a title it cannot find.
2. **The settings flow.** `docs/settings.html` gains the switch's flow, citing the AC35 title.
3. Run `node scripts/frd.mjs`, which writes `docs/frd/01-terminal.md` and the Settings FRD between their markers.
4. **The design canvas.** Both pages are in `DONE` (`manifest.js:7`), so every new flow needs a frame or a `NO_UI` row (`design.mjs:178-181`):
   - `docs/design/manifest.js` gets `FRAMES` rows for J1, J2, J3 and the switch, from Q2's captures;
   - J4 and J5 get `NO_UI` rows: "a line of text in the terminal canvas, not a screen".
5. Run `node --experimental-strip-types scripts/design.mjs --flows` to regenerate `docs/design/flows.js`.
6. Run both `--check`s.

Items 1 to 5 land **together, in one commit**, with or after the code and tests. If the flows land before the tests, `frd.mjs` goes red; if they land before the frames or `NO_UI` rows, `design.mjs` goes red; if `flows.js` is left behind, `design.mjs` goes red.

**Order.**
1. S0, S0b, P0 and R1 together.
2. G.
3. F1 and Q1 together. R2 follows R1.
4. F2.
5. Q2.
6. E1 with the code commit.
7. E2.
8. E3.

### 11.7 Checks

- **Rust:**
  - `cargo test --manifest-path src-tauri/Cargo.toml --lib replay`;
  - `--lib host::tests` with the AC names;
  - `--lib pty`;
  - `--lib state`;
  - `--lib config`;
  - both clippy commands (`--all-targets`, and the host binary with `--no-default-features --lib --bin iketerm-host`), because R1 is host code.
- **TypeScript:** `npx tsc --noEmit`, then `node --experimental-strip-types src/lib/termImages.check.ts` and `node --experimental-strip-types src/lib/i18n.check.ts` (AC40).
- **e2e:** `npx playwright test e2e/terminal-images.spec.ts --workers=1`, one `-g` at a time while building, plus the two unchanged tests of AC7 and AC38 in `e2e/app.spec.ts`.
- **Format:** `npx prettier --check` of the touched `src/` and `e2e/` files, read through `rtk proxy`; then `npm run lint`.
- **EM:**
  - AC34: `git diff --stat src-tauri/Cargo.toml src-tauri/Cargo.lock` is empty;
  - AC39: `git diff -U0 src-tauri/tauri.conf.json` is empty;
  - the two docs checks.
- **Not run here:** `npm run check`, the full e2e, `e2e-real`, the built app (CSP, WebKit, WebView2, WebKitGTK), real Claude except S0b.

### 11.8 Security (flag: yes; `security-reviewer` before the merge, on F1, F2, R1, R2 and the dependency)

1. **The dependency:** a beta package, pinned exactly (no caret). Before any use, the reviewer checks:
   - the licence and size;
   - the grep of S0 item 1;
   - the integrity entry in the lock file.
   The spike installs with `--no-save` and only on the EM's word.
2. **The guard is the gate (11.3).**
   - The declared size is read before any pixel. Kitty `s`/`v`, the PNG/GIF/WebP header in the first 48 bytes and the SIXEL raster attributes are read in the guard; a JPEG's size and an unsized SIXEL are left to the addon's `pixelLimit`, checked by S0 item 6.
   - The control part is held to at most 4 KiB, and every string sequence is cut at 8 MiB.
   - A refused transmission's later chunks are dropped.
   - Grid clamps.
   The guard only deletes whole sequences, injects `CAN`, or rewrites the numbers of `c`, `r`, `width` and `height`; it never reshapes other bytes.
   The addon's limits (6 Mpx, 64, 8 MiB, its palette limit) are the second line.
   **To review:** that the guard and the core's parser agree on where a sequence ends. That covers C1 forms, ESC inside an OSC, and `CAN`/`SUB`. The fixtures in `termImages.check.ts` cover each.
3. **No reading from a sequence.** Kitty `t=f|t=t|t=s` is refused in the guard, before the addon. The page has no file API. `connect-src` allows no outside host, in a built app only: dev has no CSP (`devCsp` null), which is why AC27's e2e records requests itself. S0 item 1 greps the addon for fetch paths.
4. **Replies:** `kittyReply` rewrites kitty replies to a fixed form with no free text. Size reports are numbers made by the addon. No reply carries picture or metadata bytes (AC28). A replay carries no APC (the host filter) and no size query (`strip_queries`).
5. **No text from a picture:** no IIP name, no title, no label is shown. The view's texts and `alt` are ikeTerm's.
6. **The replay mark is forgeable** by a live program that prints it. The effect is the fixed AC31 line only, and the host drops it from the ring like any APC. Accepted.
7. **The pasted picture:**
   - the header is read before any decoding, and must match the MIME's magic;
   - it is decoded by `createImageBitmap`, the WebView's own decoder, which is the **second decoding path** (T12);
   - its bytes go only to the existing save and are hashed in the page;
   - it never enters the PTY, the ring, the log or the clipboard (AC45, AC46).
   D11 (no size cap on the saved file) is unchanged; to look at.
8. **`save_picture`:**
   - the page never sends a path; the dialog runs in Rust;
   - the PNG signature is checked;
   - Cancel writes nothing;
   - it is async;
   - an error text carries no bytes.
9. **The ring and the log:** no picture bytes in the ring (filtered as scanned, O(1) state). The event log and the `client.attached` line are unchanged (no count).
10. **The environment:** the variable goes only to Claude tabs, only when the switch is on, and a Settings override wins. The inherited `CLAUDECODE` and `CLAUDE_CODE_*` are still removed. There is no identity answer (decision 3).
11. **The clipboard** is written only by "Chép ảnh" and the existing copy, each on a click.
12. **The host decodes nothing** and gains no crate (AC34).
13. **An older host left running** replays picture bytes and kitty queries until it restarts (11.1 decision 5). This is accepted for that window; the replies are still the fixed form of item 4.
14. **The way back (T7).** The addon is the xterm.js project's own, from its monorepo (`addons/addon-image`). Its README calls IIP alpha and SIXEL beta.
    - It is pinned exactly.
    - The Settings switch is the switch at run time: off, the guard drops every picture before the addon sees it.
    - Dropping the addon is one `loadAddon` line. The guard, the host filter and the pasted strip stand on their own.
    - The fallback is 0.9.0, the stable release.

### 11.9 Tests by criterion

Each test fails without the change, except the regression guards: AC5 (nothing answers today), and AC7 and AC38 (unchanged tests). Names are proposals.
- "ti" is `e2e/terminal-images.spec.ts`.
- "app" is `e2e/app.spec.ts`.
- Rust files are under `src-tauri/src/`.
- `termImages.check.ts` covers the guard's grammar, `kittyReply`, `stripPlaceholders`, `imageSize` and `fitBudget` underneath these. It names no AC.

| AC | Test | File |
| -- | ---- | ---- |
| AC1 | `a kitty picture sent directly is drawn over the 10 by 4 cells it asks for` | ti |
| AC2 | `an inline image sequence is drawn over the cells it asks for` | ti |
| AC3 | `a SIXEL picture is drawn at the cursor` | ti |
| AC4 | `a kitty picture with Unicode placeholders fills the placeholder cells` | ti |
| AC5 | `a version query gets no reply that names another terminal` | ti |
| AC6 | manual (phase QA round, three platforms, `--model claude-haiku-5-5`) | — |
| AC7 | `search finds text in the scrollback and reports a miss` (unchanged) | app |
| AC8 | `a picture that asks for 500 by 500 cells is drawn over at most the pane's grid` | ti |
| AC9 | `a click on a picture opens the larger view unless the program tracks the mouse` | ti |
| AC10 | `the picture key opens the newest picture and the arrows move between pictures` | ti |
| AC11 | `Chép ảnh puts a PNG of the picture on the clipboard` | ti |
| AC12 | manual; under it, `save_picture_refuses_bytes_that_are_not_png` | `state.rs` |
| AC13 | `no text from a picture sequence appears anywhere on the page` | ti |
| AC14 | `a picture that leaves the scrollback is released` | ti |
| AC15 | `after a narrower resize every held picture fits the new column count` | ti |
| AC16 | `pictures stay in a pane after a split and the new pane has none` | ti |
| AC17 | `a hidden tab draws its pictures again when shown` | ti |
| AC18 | `a picture is still drawn after the WebGL context is lost` | ti |
| AC18b | manual | — |
| AC19 | `search finds a word beside a picture and nothing inside it` | ti |
| AC20 | `copying rows over a picture copies only the visible text` | ti |
| AC21 | `a file path beside a picture still offers open with` | ti |
| AC22 | `a picture over 6 million pixels is not drawn and the tab says so` | ti |
| AC23 | `one terminal never holds more than 64 MB of pictures and the oldest show the placeholder` | ti |
| AC24 | `sixteen panes together never hold more than 192 MB of pictures` | ti |
| AC25 | `a picture sequence that never ends is dropped after 8 MB and the text after it shows` | ti |
| AC26 | `an animated picture shows only its first frame` | ti |
| AC27 | `a picture that names a file, shared memory or a URL draws nothing and reads nothing` | ti |
| AC28 | `what the terminal types back about a picture is only a fixed reply` | ti |
| AC29 | `a_picture_of_3_mb_reaches_an_attached_client_whole_and_in_order` (kitty and SIXEL; **the T4 seam**: on Unix the joined texts equal the file; on Windows ConPTY may rewrite or drop sequences, so the test asserts `before` and `after` in order and prints whether the picture came through, for the record of AC41) | `host/tests.rs` |
| AC30 | `a_picture_of_1_mb_adds_less_than_1_kb_to_the_ring` | `host/tests.rs` |
| AC30b | `the_text_before_and_after_a_picture_is_replayed_in_order` | `host/tests.rs` |
| AC31 | `a reload shows one line where pictures were and holds none`; under it, `a_replay_that_held_a_picture_ends_with_one_mark_and_one_without_has_none` | ti; `host/tests.rs` |
| AC32 | `the_ring_keeps_no_graphics_query_no_picture_and_no_placeholder` (split at every byte of each fixture, C1 forms, the 8 MiB cut) | `host/replay.rs` |
| AC32b | `attaching after a picture and a query types nothing into the program` | ti |
| AC33 | `the_event_log_holds_no_picture_bytes` | `host/tests.rs` |
| AC34 | EM: `git diff --stat src-tauri/Cargo.toml src-tauri/Cargo.lock` is empty | — |
| AC35 | `with the setting off a picture draws nothing and says it is off` | ti |
| AC36 | `a_claude_tab_gets_the_image_variable_only_when_pictures_are_on_and_settings_can_override_it` | `pty.rs` |
| AC36b | `the_inherited_claude_variables_are_removed_whether_pictures_are_on_or_off` | `pty.rs` |
| AC37 | `a_shell_tab_and_a_sign_in_never_get_the_image_variable` | `pty.rs` |
| AC38 | `pasting a clipboard image saves it and types its quoted path, without Enter` (unchanged) | app |
| AC39 | EM: `git diff -U0 src-tauri/tauri.conf.json` is empty | — |
| AC39b, AC41, AC42 | manual | — |
| AC40 | `src/lib/i18n.check.ts` | — |
| AC43 | `a pasted PNG is drawn in the pane and listed as pasted` | ti |
| AC44 | `the pasted picture drawn is the bytes the save was given` | ti |
| AC45 | `a paste types only the quoted path and a space` | ti |
| AC46 | `a pasted picture's bytes go only to the save` | ti |
| AC47 | `a pasted picture is at most 20 columns by 6 rows and keeps its shape` | ti |
| AC48 | `a pasted picture over 6 million pixels is not drawn and the tab says so once` | ti |
| AC49 | `a refused pasted picture still types its path` | ti |
| AC50 | `a refused pasted picture leaves the held total unchanged` | ti |
| AC51 | `pasted pictures share the 64 MB budget and the oldest show the placeholder` | ti |
| AC52 | `a reload after a paste draws no pasted picture` | ti |
| AC53 | `a click on a pasted picture opens the larger view with copy and save` | ti |
| AC54 | `a failed save draws no pasted picture and shows the error` | ti |
| AC55 | `a pasted BMP draws nothing and shows the error as before` | ti |
| AC56 | `with the setting off a paste draws nothing and types the path` | ti |
| AC57 | `closing a tab releases all its pictures` | ti |

### 11.10 Where this section changes the spec

Lines edited in this commit:
- a. **AC5:** rewritten to the guard against T2 (ii): no reply naming another product. It stays `[T2]`.
- b. **AC20** (check): reads what the copy put on the clipboard, not `term.getSelection()`. The copy path strips the placeholders; `getSelection` is the core's and is not changed.
- c. **AC32** (check): a Rust test of the ring filter in `host/replay.rs`, not of `strip_queries`. The filter drops every APC before the ring, so `strip_queries` never sees one.
- d. **AC44** (check): the hash is compared with the bytes the mock's `save_clipboard_image` received. The mock writes no file; `state.rs:144` writes the body unchanged.

Not edited; for the analyst or the PM, through the EM:
- e. **AC48 against AC51: decided by the PM, 2026-12-18; both lines edited in this commit.** The two could not both hold: for the 17th paste of 4 MiB, AC48 said it is not drawn and a line shows, and AC51 said it is drawn and the oldest becomes a placeholder.
  - **AC51 wins.** When the 64 MB of a terminal or the 192 MB of the app is full, the oldest picture is evicted and replaced by the placeholder, as for a program's picture (AC23).
  - **AC48** keeps only the 6 Mpx limit of a pasted picture.
  - The EM adds the decision to `PLAN.md` section 6.
- f. **T10's last sentence** ("anchored to the cursor line at the moment of the paste") is replaced by 11.1 decision 4: a strip at the top right of the pane. It is the PM's "thumbnail ngay trong tab" (Q1 c), and the only candidate that works in the alternate buffer.
- g. **D6:** the wording list gains the texts of 11.4 item 7.
- h. **AC31:** a host older than this step, left running under a new Desktop, still replays picture bytes, and the page decodes them. AC31 holds once the host has restarted on this version. A limit, stated in section 7 or 8.
- i. **AC10:** the key is ⌘⇧O / Ctrl+Shift+O (11.1 decision 12).
- j. **AC8:** "scroll or clip" is decided: clip for cell requests; a picture sized in pixels follows the addon (11.1 decision 11).
- k. **AC36:** "what T2 decides" is the force variable.
- l. **AC36 and AC37** (checks): they say "Rust test of `launch_env`". The variable is chosen in `claude_launch` and set by `launch_env`, so the tests run both, as `pty.rs:230-242` does for the Settings variables.
- m. **AC48:** its line is shown in the pasted strip, not in the terminal (11.1 decision 4).
- n. **Section 2, "The bytes":** after this step, the ring stores only the stored stream, and an event's `end - seq` can be less than its text's length (11.1 decision 5).

### 11.11 Not verified

- Every name of the addon's surface (11.2 item 7), its layer (item 8), its peer, licence and size.
- That the force variable makes Claude Code draw, and the exact bytes Claude Code sends (S0b).
- That Claude Code's full-screen renderer uses the alternate buffer.
- That Vite serves a module script from `docs/ui-sandbox/`.
- That `ClipboardItem` with `image/png` works in WKWebView and WebKitGTK (AC11 runs in Chromium only).
- The plugin's Rust method names (`blocking_save_file`, `add_filter`, `set_file_name`) in `tauri-plugin-dialog` 2.8.2.
- That `tauri::ipc::Request<'_>` compiles as an argument of a `#[tauri::command(async)]` function. If it does not, `save_picture` stays sync and opens the dialog with the non-blocking `save_file` and a channel.
- What ConPTY on windows-latest and on Windows 10 does with APC, DCS and OSC 1337. `portable-pty` does not turn on ConPTY's passthrough mode (not read).

### 11.12 Risks

1. **The beta may need a newer core.** It reaches internals or a beta `@xterm/xterm` (11.1 decision 1). This is a PM decision, and it may end in the fallback.
2. **Windows will likely show nothing.** ConPTY without passthrough probably drops APC and DCS. AC41 records it as a finding; enabling passthrough would be a change to `portable-pty` and is out of this step.
3. **The guard is a second parser in front of the core.** A disagreement on where a sequence ends would show bytes as text or eat text. The guard only deletes whole sequences or injects `CAN`, and its fixtures are the shared grammar (11.3).
4. **App-wide eviction is coarse.** It lowers the terminal that just grew first, so a new picture can evict its own terminal's pictures while older ones elsewhere stay. AC24 holds, and "oldest app-wide" is not promised.
5. **Scan cost.** The scan behind ⌘⇧O and the hook can be slow on a full 10 000-line scrollback. It runs only on the key.
6. **JPEG and unsized SIXEL.** The guard cannot read their size in what it holds, so they rely on the addon's `pixelLimit`. S0 item 6 checks that.
7. **Local lines in a full-screen program.** A line written into a full-screen program's screen is drawn over by its next repaint. This is accepted: it is a notice, not state.
8. **`package.json` is in flight on another ticket.** G waits for that work to be committed.
9. **Kitty memory outside the budget.** Unplaced kitty transmissions may sit outside the addon's usage (S0 item 7). If they do, the guard refuses `a=t` with no placement. Claude Code's form (from S0b) decides whether that is safe.
10. **The strip covers terminal cells.** It hides the top-right cells and takes their clicks until "Ẩn ảnh đã dán", which is worst in a 16-pane grid with small panes.
11. **An older host left running** breaks AC31 and AC32b until it restarts (11.1 decision 5).

### 11.13 What needs the PM (through the EM)

**Decided by the PM on 2026-12-18.** The EM adds both to `PLAN.md` section 6.
- **The spike's install is approved.**
  - S0 may install the beta addon with `npm install --no-save`, leaving `package.json` untouched.
  - The spike record states the exact version, the licence and the size. The licence must be MIT.
  - The addon goes into `package.json` only after a passing spike **and** the PM's word on that exact version (step G).
- **AC51 wins over AC48** (11.10 e).

Still open:
1. **The exact pinned version,** after S0. If S0 shows the beta needs a newer or beta `@xterm/xterm`, it is a second, larger decision: a beta core under every terminal, against the fallback to 0.9.0 with no Claude Code pictures.
2. **AC48 against AC51:** decided (above).
3. **If S0b shows that the force variable does nothing:** Claude Code's pictures cannot show without an identity answer, which 11.1 decision 3 refuses. Fall back, or accept no Claude pictures.

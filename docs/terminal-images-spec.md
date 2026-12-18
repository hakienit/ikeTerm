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
- AC5. A program in a Shell tab that sends `CSI > q` (`XTVERSION`) reads back a reply that is a DCS `ESC P > | <text> ESC \`, with `<text>` as T2 decides (this replaces any reply the terminal gives today). Check: e2e; the script prints the reply it read. `[T2]`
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
- AC20. Selecting rows that cover a picture and copying (the copy-on-select path, `TerminalView.tsx:162`) puts only the visible text on the clipboard: no placeholder character (U+10EEEE) and no combining mark of it. Check: e2e reads `term.getSelection()`. `[T1]`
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
- AC32. The replay carries no graphics query: a session that once printed a kitty query (`a=q`) is replayed without it. Check: Rust test of `strip_queries` on an APC query fixture returns the text without it.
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
- AC44. The picture drawn is the file the path names: the SHA-256 of the bytes drawn equals the SHA-256 of the file at the typed path. Check: e2e reads the hash from the hook and hashes the file in the test's data folder.
- AC45. Pasted pictures are not part of the PTY stream: the `pty_write` payloads of a paste are the quoted path and a space, and nothing else (no escape sequence, no base64). Check: e2e records the payloads.
- AC46. The bytes of a pasted picture go nowhere but the existing `save_clipboard_image` call: no other `invoke` carries them, no network request is made, nothing is written to the clipboard. Check: e2e records the invokes and requests during a paste.
- AC47. A pasted picture is drawn at most 20 columns by 6 rows (D10) and keeps its aspect ratio. Check: e2e reads its size in cells through the hook.
- AC48. A pasted picture over a limit (more than 6 million pixels, or that would take the terminal over 64 MB or the app over 192 MB) is not drawn, and the tab shows, once, the line "[ảnh dán vượt giới hạn: chỉ dán đường dẫn]". Check: e2e pastes a small PNG that claims 20000x20000 and finds that line.
- AC49. In that case the path is still typed. Check: e2e as AC48 reads the `pty_write` payload: the quoted path and a space.
- AC50. The declared size is read before any pixel is allocated: after the refusal of AC48 the held total is unchanged. Check: e2e reads the total through the hook before and after.
- AC51. A pasted picture counts in the same budgets as a program's picture: 100 pastes of 1 million pixels never take one terminal above 64 MB, and the oldest show the placeholder. Check: e2e reads the total through the hook after each paste.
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

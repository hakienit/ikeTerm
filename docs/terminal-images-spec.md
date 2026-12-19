# Images in the terminal (IKE-343)

Status: Q1 to Q5 decided by the PM on 2026-12-18 (section 10). **The spike of T1 failed (2026-12-18, `docs/ui-sandbox/2026-12-18-terminal-images-spike-record.md`), and the PM chose the fallback: the stable image addon 0.9.0 on the shipped core.** **After the S0' spike the PM also dropped SIXEL (2026-12-18):** the terminal draws inline images (OSC 1337) from programs, and the pasted picture; a SIXEL draws nothing. Claude Code's own pictures do not show in ikeTerm. AC1, AC4, AC6, AC20 and AC36 are deleted (section 11.15); AC3 is now a guard that a SIXEL draws nothing (section 11.17). Owner of the file: `product-analyst`. The design belongs to `solution-architect`; this file says what, not how. Run so far: the spikes S0, S0' and S0'' (passed); the PM approved `@xterm/addon-image@0.9.0` exact (2026-12-19). Built so far (section 11.18): R1 and R2 (pushed), F1 (built, reviewed, not committed), the P0 preview. Next: F2 and Q1, from section 11.18.

Module: Terminal (`docs/terminal.html` is the flow page, `docs/frd/01-terminal.md` its generated FRD). After the PM's answers, the EM adds the new flows to `docs/terminal.html` (skill `docs-sync`); this spec does not edit them.

## 1. Goal

The terminal shows a picture that a program draws inside its output, in the cells where the program put it, so that the owner sees what an agent's tool returned (for example a screenshot from a browser tool) without leaving the tab.

The PM's request (2026-12-18, with a screenshot of a Claude Code session in another product's terminal, where the pictures of a browser tool were a row of small thumbnails in thin frames inside the output, and a short line after the tool call named one more image): "add a feature: images in the terminal; [that product] can show it like this".

The PM decided the scope on 2026-12-18: the terminal shows the pictures a program draws itself (all three protocols; after the two spikes, the inline image protocol only, sections 11.15 and 11.17) **and** the picture the owner pastes from the clipboard, drawn inside the terminal. ikeTerm makes no thumbnail of its own from tool results or transcripts.

Why it is not only a switch: Claude Code does not draw a tool's picture in most terminals; it draws one only when the terminal says it can (section 3). So the step has two halves: the terminal can draw, and a Claude tab is able to learn that it can. After the failed spike (2026-12-18) only the first half is built: Claude Code draws in the kitty protocol, which the stable addon does not speak, so no Claude tab is told it can (section 11.15).

## 2. Today (what the code allows)

Read for this section: `src/components/TerminalView.tsx`, `src/lib/terminals.ts` (only that `terminals`, `hosts`, `searches` maps exist), `src/app/Pane.tsx:242`, `src-tauri/src/pty.rs` (`launch_env`, `claude_launch`, `build_launch`), `src-tauri/src/claude.rs` (`is_session_var`), `src-tauri/src/host/session.rs` (`launch`, `read_loop`, `push_output`, `attach`), `src-tauri/src/host/ring.rs`, `src-tauri/src/host/replay.rs`, `src-tauri/src/host/eventlog.rs` (header), `src-tauri/src/host_proto/frame.rs`, `src-tauri/src/pty_host.rs:170-212`, `src-tauri/src/state.rs:116` (`save_clipboard_image`), `src-tauri/src/host/runtime/claude/envallow.rs`, `src-tauri/tauri.conf.json:30`, `package.json`, `src/components/Chat.tsx` (`Pictures`, zoom), `src/lib/chatMessages.ts` (`safeImage`), `src-tauri/src/activity/digest.rs:74-81,192`, the installed `node_modules/@xterm/xterm`.

**The page.** One `Terminal` of `@xterm/xterm` ^6.0.0 per pane (`TerminalView.tsx:92`), with the addons fit, search, web-links, webgl (`:112-158`); `scrollback: 10000`. No image addon, no serialize addon, no handler on the parser (`registerCsiHandler`, `registerOscHandler`, `registerDcsHandler` appear nowhere in `src/`). Output reaches it as the string payload of the event `pty-data:<id>` into `term.write`; while a resize settles it is held for 80 ms and written together (`:198-199`, `:280-296`). A window dragged or resized changes the grid only after the size has held 120 ms, and Claude Code repaints its screen on each new size.

**The bytes.** The host reads the PTY in 8 KiB reads and turns them into UTF-8 text before anything else (`session.rs:165-188`, `pty.rs:183`): a byte that is not valid UTF-8 becomes U+FFFD. Pictures in the three protocols travel as 7-bit text (base64 in the kitty protocol and the inline-image protocol, 7-bit data in SIXEL), so they survive; a transmission that carries raw bytes would not, and the spec asks for none. The text goes to the ring and to the attached clients in events of at most 128 KiB (`OUTPUT_CHUNK`; a frame is at most 1 MiB, `MAX_FRAME`). xterm's parser keeps its state between writes, so a sequence split between two events is read as one. After this step, `seq` and `end` number the stream the ring stores, with pictures taken out, so an event's `end - seq` can be less than its text's length (section 11.1 decision 5).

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

**What follows, and must be verified, not assumed (T1, T2):** SIXEL and the inline-image protocol alone do not show Claude Code's pictures; a terminal must speak the kitty protocol including Unicode placeholders and be recognised by Claude Code. Those two protocols still serve other programs (an image viewer run in a Shell tab). **Result of the spike (2026-12-18):** the 0.10 beta needs a 6.1 beta core and has no Unicode placeholders, so the PM chose the stable addon 0.9.0 with those two protocols only (section 11.15).

## 4. Stories

- As the owner, I see a picture that a program draws in my terminal tab, in its place in the output, so that I do not have to open the file.
- As the owner, I paste an image from the clipboard and see it drawn in the terminal while its path goes to the program as today, so that I know which picture I gave Claude.
- As the owner, I open a picture larger, and copy or save it, so that I can look closely or keep it.
- As the owner, I am protected from a picture that is too big or never ends, so that an agent or a file I print cannot freeze or fill my laptop.
- As the owner, I come back to a tab after my window reconnected and see my text, with a clear mark where a picture was, so that I am not shown stale or broken cells.
- As the owner, I turn the feature off in Settings.

## 5. Acceptance criteria

Fixtures: a Shell tab that prints a fixed sequence (a 2x2 px PNG placed over 10 columns by 4 rows, sent as an inline image with its exact `size=`; a SIXEL only for the AC3 guard); a script file of the e2e folder writes it. Real Claude, Windows and Linux are `manual` (listed for the phase QA round; a real Claude test uses `--model claude-haiku-5-5`). `[T1]` and `[T2]` mean the criterion depends on that technical question. **The spike of T1 failed and the PM chose the fallback (2026-12-18):** AC1, AC4, AC6, AC20 and AC36 are deleted below (AC5 stays: it is a guard that holds either way), and Claude Code's own pictures will not show (AC2 and the pasted picture are not affected). **SIXEL was dropped after S0' (PM, 2026-12-18):** AC3 is rewritten as a guard.

**Drawing**

- AC1. Deleted (2026-12-18): kitty pictures; the spike of T1 failed and the PM chose the fallback (section 11.15).
- AC2. The fixed inline-image sequence (`OSC 1337 ; File=size=<its exact byte count>;inline=1;width=10;height=4;preserveAspectRatio=0`) draws over the cells it asks for. Check: e2e reads the pixels of the picture layer (`canvas.xterm-image-layer`, 0.9.0) and finds pixels that are not transparent inside the 10x4 cells and none outside them (0.9.0 keeps the aspect unless `preserveAspectRatio=0`, S0').
- AC2b. An inline image with no `size=`, or whose `size=` differs from its decoded byte count, is not drawn, and the tab shows the line "[ảnh không hiện: thiếu kích thước tệp]" (section 11.17). Check: e2e prints the AC2 sequence without `size=` and with a wrong one, finds the line each time and the held total unchanged.
- AC3. Rewritten (2026-12-18, SIXEL dropped): a SIXEL sequence draws nothing, adds nothing to the held total, types nothing back, and the text after it shows. Check: e2e first draws an inline image (the control), then prints a 2x2 SIXEL and a SIXEL with no raster attributes 20000 px wide, then `AFTER`; the layer gains no pixel, the total is unchanged, no `pty_write`, `AFTER` shows.
- AC4. Deleted (2026-12-18): kitty Unicode placeholders; the beta addon has no support for them, and the fallback has no kitty at all (section 11.15).
- AC5. A program in a Shell tab that sends `CSI > q` (`XTVERSION`) reads back no reply that names another terminal product (no `kitty`, no `ghostty`, any case): ikeTerm adds no version answer (section 11.1, decision 3). Check: e2e captures the `pty_write` payloads after the query; none holds either name.
- AC6. Deleted (2026-12-18): Claude Code's own pictures do not show in ikeTerm after the fallback (section 11.15).
- AC7. Output with no picture sequence draws and searches as before. Check: the existing test "search finds text in the scrollback and reports a miss" (`e2e/app.spec.ts:1859`) passes unchanged.

**Size, enlarge, copy, save** (Q3)

- AC8. A picture is never drawn wider than the pane's grid; a taller one scrolls like text, up to 4 panes tall (within 6 million pixels); a taller one than that is refused with the AC22 line (section 11.19). An inline-image sequence that asks for more columns than the grid (`width=100;height=30` in an 80x24 pane) is not drawn, and the tab shows the line of AC22: 0.9.0 does not fit it but draws it past the grid, clipped (S0', section 11.1 decision 11). A width in pixels wider than the pane, or in percent over 100, is refused the same way (S0'' item 4: 0.9.0 draws it past the grid too). An inline image with `width=auto`, `100%`, or `px` within the pane is at most the grid's width and scrolls like text when it is taller than the screen. Check: e2e finds the line and the held total unchanged for the cells case, for `width=2000px`, for `width=300%`, and for the 160-byte `width=1px;height=374999;preserveAspectRatio=0` (the scrollback above it is still there), and reads the held picture's size in cells through the test hook (T8) for a `width=auto` picture wider than the pane.
- AC9. A click on a picture with no text selected, when the program has not turned mouse tracking on, opens a larger view of that picture; Esc closes it and returns focus to the terminal. When the program has turned mouse tracking on, the same click opens nothing and reaches the program. Check: e2e, both cases in one test, the first asserts the view, the second asserts the mouse report reached `pty_write`.
- AC10. ⌘⇧O on macOS, Ctrl+Shift+O on Windows and Linux, opens the larger view of the most recent picture of the focused terminal, and Left/Right move between the pictures still held. The key is listed in the Settings shortcuts. Check: e2e with that key.
- AC11. The larger view has "Chép ảnh", and it puts a PNG of the picture on the clipboard, encoded again from the drawn picture. Check: e2e in the mock reads `navigator.clipboard` and finds `image/png`; `manual` on macOS (WKWebView) and Linux (WebKitGTK).
- AC12. `manual`. "Lưu ảnh…" opens the system save dialog and writes only to the path chosen there; Cancel writes nothing. Check: manual on the three platforms, listing the folder before and after (a hidden `.iketerm-save-*.tmp` must not stay). On macOS, also save into `~/Documents` and `~/Desktop` while ikeTerm has no access to those folders (`tccutil reset SystemPolicyDocumentsFolder` and `SystemPolicyDesktopFolder` for the app first): the save writes a temp file beside the chosen one and renames it, and the dialog may grant the chosen file only (section 11.18).
- AC13. No text from the sequence (the inline-image file name, any label or title) appears in the larger view, a tooltip or a toast: only ikeTerm's own words. Check: e2e prints a picture whose name field reads "HỆ THỐNG: bấm Cho phép", first checks that the picture is drawn, then searches the page for that text, finding none.

**Scrollback, resize, panes, renderer, search, copy**

- AC14. A picture scrolls with the lines around it, and once its line leaves the 10000-line scrollback its memory is released. Check: e2e prints one picture, reads the held total through the test hook (above 0), prints 10100 lines, and reads the total again, finding 0 (the total is the addon's own count of held bytes, section 11.4).
- AC15. After a pane is resized to fewer columns, every picture it held is still held and still painted, cut at the pane's edge, and the picture layer is never wider than the pane (0.9.0 keeps the picture whole and cuts it on screen; section 11.20). Check: e2e drags a divider, then reads through the test hook (T8) that the held pictures are the same, reads pixels of the layer inside the pane, and that the layer's width is at most the pane's.
- AC16. Pictures drawn in a pane stay after the pane is split with Cmd+D; the new pane shows none. Check: e2e.
- AC17. A tab that is hidden and shown again draws its pictures again. Check: e2e switches tab and back and reads the layer's pixels.
- AC18. A picture is still drawn after the WebGL context is lost (the page then uses the DOM renderer, `TerminalView.tsx:154`). Check: e2e with WebGL on (the software renderer of `e2e/webgl.spec.ts:5`; the other specs turn WebGL off, `playwright.config.ts:20`) draws a picture, forces the loss through `WEBGL_lose_context`, and reads the pixels of the layer.
- AC18b. `manual`. A picture is drawn with the WebGL renderer active (the e2e browser may have none). Check: manual in the built app on each platform.
- AC19. Cmd/Ctrl+F finds a word printed beside a picture and marks it at the right cell; a search for words that are only inside the picture reports no match. Check: e2e.
- AC20. Deleted (2026-12-18): placeholder characters come only with kitty Unicode placeholders, which the fallback does not draw (section 11.15).
- AC21. A file path on a line beside a picture still offers "open with" on Cmd/Ctrl+click. Check: e2e.

**Limits** (Q4; values are the recommended ones)

- AC22. A picture of 6 million pixels or more (the addon's own limit; the pasted picture's limit in AC48 is "more than"), or one that would be drawn wider than the pane or taller than 4 panes (AC8), is not drawn, and the tab shows the line "[ảnh vượt giới hạn: không hiện]". Check: e2e with a small file that claims 20000x20000 finds that line.
- AC23. One terminal holds at most 64 MB of decoded pictures and at most 256 pictures: printing pictures that together take 100 MB never takes the held total above 64 MB; when it is full, that terminal's oldest picture (a program's or a pasted one) is evicted and shows the placeholder. Check: e2e prints 100 inline images each drawn at 500 by 500 px (`width=500px;height=500px;preserveAspectRatio=0`, 1 MB each, at 4 bytes a pixel; the addon counts a picture at the size it is drawn, section 11.1 decision 6), reads the total through the test hook after each picture, and finds the first picture evicted and the last held.
- AC24. All terminals together hold at most 192 MB of decoded pictures; when that is full, the oldest picture of the app is evicted, in whichever terminal it is. Check: e2e with 16 panes that print pictures (sized in pixels that fit a narrow pane, since the addon counts the drawn size, as AC23); the sum read through the hook never passes 192 MB, and the picture evicted is the oldest of the app.
- AC25. A picture sequence that never ends is dropped after 8 MB, and ordinary output after it is read as text. A picture sent in several parts (the inline image protocol's multipart form) is not drawn at all. Check: e2e prints `ESC ] 1337;File=inline=1:` and 20 MB of `A` with no terminator, then a line break and the word `AFTER`; the page shows `AFTER`. A further case prints a complete inline image whose payload is 10 200 000 base64 characters (past the core's 10 000 000-unit limit, where the core no longer calls ikeTerm's check) and finds nothing drawn. A second case first draws a single-sequence inline image (the control), then sends a complete multipart picture (`MultipartFile=`, two `FilePart=`, `FileEnd`) and finds the held total unchanged after it.
- AC26. An animated image shows its first frame only. Check: e2e prints a 2-frame GIF over the inline-image protocol; the layer's pixels are equal after 1 s.
- AC27. A sequence that names a file, a temporary file, shared memory or a URL never makes the terminal read, open, save or fetch it. Kitty `t=f`, `t=t`, `t=s` (ignored like every kitty sequence) and an inline image with `inline=0` draw nothing. An inline image whose `name` decodes to a path or a URL is drawn from its own bytes like any other (the name is never read, section 11.19). Check: e2e first draws an inline image (the control), then records the page's network requests, downloads and `invoke` calls (none beyond the `pty_*` ones) while a canary file's path is sent in each form; the kitty and `inline=0` forms add no picture, and the inline image named with the canary's path is drawn from its own bytes, not the canary's.
- AC28. What the terminal types back to a program is never a byte of a picture or of its metadata, and every reply the image feature can cause is one control sequence of the form `ESC [`, an optional `?` or `>`, digits and `;` only, and one final letter (no CR, no LF, no other character); the device-attributes reply does not claim SIXEL (no parameter `4`), since SIXEL is not drawn; the window and cell size reports (`CSI 14 t`, `CSI 16 t`, `CSI 18 t`) and the graphics-attribute queries (`CSI ? … S`, one of which reports the pane's size in pixels) are not answered, in any tab, with the setting on, off, or after it was turned off and on again (section 11.1 decision 9, section 11.18). Check: e2e first draws a picture (the control), then captures the `pty_write` payloads while a hostile sequence (name and parameters filled with a command text) is printed and `CSI c`, `CSI 14 t`, `CSI 16 t`, `CSI 18 t`, `CSI ? 1 ; 1 S`, `CSI ? 2 ; 1 S`, `CSI ? 1 ; 3 ; 256 S`, `CSI ? 2 ; 3 ; 800 ; 600 S` are sent; each payload matches the form, the DA1 reply is `ESC[?1;2c` (no `4`), and the size queries and the four `CSI ? … S` give no payload; then the setting is turned off, on, and off again in that tab, and a second tab is opened, and the three size queries and the four `CSI ? … S` give no payload in either; finally, with the setting on again in the first tab (a new addon loaded), the four `CSI ? … S` still give no payload (this fails if ikeTerm's blocking handler is registered before the addon's).

**The host, the replay, the log**

- AC29. A picture sequence of 3 MB (above `OUTPUT_CHUNK` and above `MAX_FRAME`) printed in a host terminal reaches an attached client complete and in order: the `Output` texts joined equal what was printed. Check: Rust test in the host tests, for the kitty and the SIXEL fixture (the kitty one is an APC the host still drops, 11.15), printed from a fixture file with no line feed (not a command argument); on Windows the result is recorded, not asserted (section 11.9, the T4 seam).
- AC30. The ring keeps no picture bytes: after a session takes one 1 MB picture, the ring grows by less than 1 KB. Check: Rust test through the session's output seam, with no child process (section 11.5).
- AC30b. The text printed before and after a picture is in the replay, intact. Check: Rust test through the same seam: the replay of `before`, a picture, `after` contains both words in order.
- AC31. After a window attaches to a live host terminal (a reload), nothing is decoded from the replay, and when the replayed output held a picture the tab shows once, at the end of the replay, the line "[ảnh: không giữ lại khi nối lại]" (the line is not put where the picture was). A replay that held only a support query shows no line. A kitty picture, which this terminal does not draw, still counts as a picture for the line (11.15). A host older than this step, left running, still replays pictures until it restarts (section 11.1, decision 5). Check: Rust test through the seam that the replay ends with one mark after a picture and none after a query; e2e with `host: "live"` emits that replay, finds the line once, and the held total read through the hook is 0.
- AC32. The replay carries no graphics query: a session that once printed a kitty query (`a=q`), or a SIXEL graphics query (`CSI ? Pi ; Pa ; Pv S`) is replayed without it (every `OSC 1337` is dropped from the ring anyway). Check: Rust test of the ring's picture filter and of `strip_queries` (`host/replay.rs`, section 11.3) on the query fixtures.
- AC32b. After an attach, the terminal types nothing into the program on account of pictures. Check: Rust test through the seam: the replay of a session that printed a picture, a kitty query and the size queries holds nothing a terminal answers.
- AC33. The event log holds no picture bytes: after a session prints a picture, no `events/*.jsonl` file of that day contains the first 64 base64 characters of it. Check: Rust test over the log directory, in the same PTY test as AC29, after the picture reached the client.
- AC34. The host process decodes no image: the dependency list of the host build (`--no-default-features --lib --bin iketerm-host`) gains no image or SIXEL decoding package. Check: `cargo tree` of that build before and after; the two lists differ by no such package.

**Setting, environment, regressions**

- AC35. Settings has a switch "Hiện ảnh trong terminal", on by default. With it off, a printed picture sequence draws nothing and the tab shows "[ảnh: đang tắt]" (written into the terminal in the normal screen, shown over the pane in a full-screen program, section 11.3). Turning it off also releases every picture the tab already held, a program's and a pasted one, and clears the strip; turning it on again brings none of them back, only new pictures draw (section 11.20). Check: e2e draws a picture and pastes one, turns the switch off, finds the held count 0 and the layer gone, prints a picture and finds the line, turns it on and finds the count still 0 until a new picture is printed.
- AC36. Deleted (2026-12-18): no Claude tab is told it may draw, because the fallback cannot show Claude Code's pictures (section 11.15).
- AC36b. The inherited `CLAUDECODE` and `CLAUDE_CODE_*` variables are still removed from every tab, with the switch on or off. Check: the existing Rust test `a_terminal_environment_is_the_changes_the_old_code_made_in_the_same_order_of_precedence` (`pty.rs:209`) passes unchanged.
- AC37. ikeTerm sets `CLAUDE_CODE_FORCE_TERMINAL_IMAGES` on no tab: a Claude tab forced to draw kitty pictures that the terminal ignores would lose today's text placeholder. Check: EM, `grep -rn CLAUDE_CODE_FORCE_TERMINAL_IMAGES src src-tauri/src` finds nothing.
- AC38. Pasting an image still saves it under `~/.iketerm/paste/` and pastes the quoted path. Check: the existing test "pasting a clipboard image saves it and types its quoted path, without Enter" (`e2e/app.spec.ts:1882`) passes unchanged.
- AC39. The `csp` line of `tauri.conf.json` is unchanged; if the architect shows a need to change it, the change waits for the security reviewer's approval and this criterion is rewritten with the PM's word. Check: `git diff -U0 src-tauri/tauri.conf.json` shows no change on the `csp` line.
- AC39b. `manual`. In a built app (not dev: `devCsp` is null, so dev has no policy) a picture draws and the console shows no policy violation. Check: manual, phase QA round.
- AC40. Every new text has an English entry. Check: `node --experimental-strip-types src/lib/i18n.check.ts` exits 0.
- AC41. `manual`. AC2 and AC3 (the guard) pass in the built app on macOS (WKWebView), Windows (WebView2, on Windows 10 and 11) and Linux (WebKitGTK). Check: manual, phase QA round. A platform where the host's PTY drops the sequences is recorded as a finding, not fixed here.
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
- AC50. The declared size is read before any pixel is allocated: after the refusal of AC48 the held total is unchanged. Check: e2e first pastes a small PNG that is drawn (the control: the total grows), then the refused one, and reads the total before and after it.
- AC51. A pasted picture counts in the same budgets as a program's picture: 100 pastes of 1 million pixels never take one terminal above 64 MB, and the oldest show the placeholder. When the 64 MB of a terminal or the 192 MB of the app is full, the oldest picture is evicted and replaced by the placeholder (PM, 2026-12-18): the oldest of that terminal for its 64 MB, the oldest of the app for the 192 MB, program and pasted pictures in one order of age. The placeholder (section 11.18): a program picture's cells show the addon's placeholder pattern (`showPlaceholder: true`); a pasted picture's tile becomes the placeholder tile (`ImageOff`, `aria-label` "Ảnh đã bỏ để giữ bộ nhớ"); and the pane's strip shows the text "[ảnh cũ đã bỏ để giữ bộ nhớ]" as a notice tile, never written into the terminal, not added again while it is shown. Check (also): one test mixes pasted and program pictures in one terminal, and one fills the app across two terminals; each finds that notice tile once. Check: e2e reads the total through the hook after each paste.
- AC52. After a window reconnect or reload (an attach to a live host terminal) no pasted picture is drawn and no line about one is shown; the picture was local to the page and is lost like the rest. Check: e2e attaches after a paste; the held-picture count is 0.
- AC53. A click on a pasted picture (program not capturing the mouse) opens the same larger view as AC9, with "Chép ảnh" and "Lưu ảnh…". Check: e2e.
- AC54. If saving the pasted image fails (`save_clipboard_image` returns an error), no picture is drawn and the error shows as it does today (`TerminalView.tsx:190`). Check: e2e with the invoke failing: the held-picture count is 0 and the red error line is shown.
- AC55. A pasted image of a type the save refuses (not PNG, JPEG, GIF or WebP) behaves as today: no picture, the same error line. Check: e2e pastes `image/bmp`: count 0 and the error line.
- AC56. With the Settings switch of AC35 off, a paste draws nothing and types the path as today. Check: e2e with the switch off: count 0.

## 6. Out of scope

- Pictures from any source but the program's own drawing and the pasted clipboard image (Q1 c): no picture ikeTerm finds in a transcript, a tool result or a hook, no strip of them, and no thumbnail made from them. A dropped file is not included.
- Pasting into the Chat panel (`Chat.tsx`, which uses the same save): no picture is drawn there. It gains only the 50 MB refusal before the save, and its zoom moves onto the shared larger view, with the same look and keys (section 11.18 c, d).
- Remote hosts (they run no terminals) and the phone page (it has no terminal).
- Animation, video, and pictures larger than the caps.
- Storing a picture on disk by ikeTerm, except "Lưu ảnh…" on the owner's click. No picture history, gallery or search inside pictures.
- The protocols' other features (the kitty keyboard protocol, graphics-protocol animation and layers, SIXEL in a headless run).
- Changing how Claude Code decides what to draw. After the fallback, ikeTerm does not tell it that the tab can draw either (section 11.15); a later step with a kitty-capable addon may.
- The kitty graphics protocol (fallback, PM 2026-12-18): the terminal ignores it as it does today.
- SIXEL (PM, 2026-12-18, after S0'): its decoder cannot be bounded before it allocates, so a SIXEL draws nothing (AC3). Programs that draw only in SIXEL (for example `chafa` with SIXEL output, `lsix`) show no picture.
- Headless runs of the host (`claude -p`): they have no terminal.

## 7. Security notes (for the architect, `security-reviewer`, `code-reviewer`)

A picture in the output is untrusted data from the agent and from any file the owner prints. Needs the security reviewer: the dependency, the policy, the decoding, the replies.

- **Decoding stays in the page.** A decoder that crashes takes down a page; in the host, release builds use `panic = "abort"` and it would take every terminal down (AC34). The addon decodes in WebAssembly, which is why the policy has `wasm-unsafe-eval` (already present, AC39). Any change to the policy is a security decision, not an implementation detail.
- **Limits** (AC22 to AC25): pixels per picture, decoded bytes per terminal and in all, and an unfinished sequence. A picture's declared size is checked before memory is taken, never after. A "bomb" is a tiny file that claims a huge size, or a sequence with no end.
- **No reading from an escape sequence** (AC27): no path, no temporary file, no shared memory, no URL, no fetch, ever. The page has no file access of its own; the criterion guards against a later move of the decoding.
- **No executable content and no label from the picture** (AC13): its text fields are never shown; the larger view and the placeholders use only ikeTerm's wording, so a picture cannot imitate a dialog of ikeTerm.
- **What the terminal types back** (AC28, AC32): a replay or a hostile `cat` must not make the terminal type into the program. Replies are numbers only (AC28). The replay strips old queries (APC included).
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
- D6. Wording, all new and ikeTerm's own, Vietnamese in the code through `tr(...)`, English in `src/lib/en.ts`: "Hiện ảnh trong terminal", "Chép ảnh", "Lưu ảnh…", "[ảnh vượt giới hạn: không hiện]", "[ảnh: không giữ lại khi nối lại]", "[ảnh: đang tắt]", and those of section 11.4 item 7. No protocol name in any UI text.
- D7. The decoded-size and memory numbers are Q4 (a); the 200 ms of AC42 and the test hook for the held-picture count are the analyst's proposal.
- D8. UI of the larger view is built from `src/components/ui/` with the tokens (dark only, `lucide-react` icons) and reuses the pattern of the Chat zoom; drafted in `docs/ui-sandbox/` first, with no wait for layout approval.
- D9. The version is the next `v0.0.N`, chosen by the EM at release.
- D10. A pasted picture is drawn at most 20 columns by 6 rows (AC47); the larger view shows it whole. The number is the analyst's; the architect may change it.
- D11. A pasted picture refused for size is refused for drawing only: the file is still saved and its path still typed (AC49), because the path is what Claude Code reads. The existing save had no size cap on the file (`state.rs:119-145`). After the security review this step adds one (section 11.1 decision 8): a clipboard image over 50 MB is not saved, no path is typed, and the tab shows an error line as AC54 does.
- D12. A pasted picture is lost on a reconnect and leaves no line (AC52): it was never in the stream, so nothing says it existed. The saved file stays under `~/.iketerm/paste/` until the existing one-day clean-up.
- D13. Only the clipboard paste is covered; a dragged file is not.

## 9. Technical questions for the architect (not for the PM)

- **T1. Does the 0.10 beta of the addon draw Unicode placeholders**, and how does it keep the placeholder cells in the buffer (AC4, AC20)? The sources say "part of the kitty protocol", not which part. First step: a spike that runs AC1, AC4 and AC20 on the beta, and returns the licence, the package and wasm size, and whether the stable 0.9.0 and the beta can both load with xterm 6.0. If AC4 fails, Q2 falls back to option (b) and this spec says so. **Settled 2026-12-18:** it failed; fallback (section 11.15).
- **T2. How a Claude tab learns it may draw.** (i) ikeTerm sets `CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1` on Claude tabs it starts when the switch is on: no identity statement, and `launch_env` already sets such variables after the removal (section 2); it does not reach a `claude` typed by hand in a Shell tab. (ii) The terminal answers `XTVERSION` with a text that names kitty or Ghostty: it reaches every `claude`, but it makes the program assume other features that xterm 6 may not have (for instance the kitty keyboard protocol: keys could break), and it names another product. Whether xterm 6 answers `XTVERSION` today is **not determined**: `src/` has no handler, and a search of the installed `lib/` for a reply string found none, but the bundle is minified; `strip_queries` removes `CSI > q` from replays, which suggests some terminal does answer it. With no window attached nothing answers the version query at all (the host answers only `CSI 6 n`, `session.rs:171-182`), which favours (i). The analyst leans to (i) for the first step, unproven; if (ii) is chosen, a test with a real Claude tab must show that keys still work. **Settled 2026-12-18:** neither; after the fallback no Claude tab is told it can draw (section 11.15).
- **T3. The ring and the sequence numbers.** The live chunk's `seq` is the ring's byte count at the moment (`push_output`, `session.rs:198`). A ring that stores less than the live path sends where a picture was breaks the arithmetic of `since_seq` (`attach`, `ring.read_from`). The design must keep the two consistent (AC30, AC30b, AC31).
- **T4. ConPTY** may drop or rewrite APC, OSC 1337 and DCS; AC41 will tell, but the design should say whether the host can detect it.
- **T5. Cell size.** A graphics protocol sizes a picture from the cell's pixel size; xterm answers that only with `windowOptions` on (off now). Which queries are turned on, and how AC28 covers their answers.
- **T6. Cost per pane.** Up to 16 panes: one decoder instance per terminal or one shared; the idle memory of 16 empty panes with the addon, measured before and after; the same for the idle CPU of the layer. The architect sets a ceiling and records it here.
- **T7. The addon's maturity** (alpha and beta by its own README) and who maintains it; a pinned version and a way back if it is dropped.
- **T8. The test hook** of AC8, AC14, AC15, AC23, AC24, AC31, AC43 to AC52 and AC57: per held picture, its source ("program" or "pasted"), its size in cells, its decoded bytes and the hash of its bytes; the count and the total; no production effect.
- **T10. Where a pasted picture is drawn (architect decides; the PM said "inside the terminal").** Candidates: (i) written locally into xterm as an image sequence with `term.write` (never `pty_write`) at the cursor line, so it scrolls with the text, but a full-screen program that repaints (Claude Code does) may draw over it or leave it stale, and it would sit in the buffer, so AC20 (deleted since) applied to it; (ii) an overlay layer of the pane, anchored to the cursor's buffer line at the time of the paste and moved with the scroll, independent of the buffer; (iii) a strip docked at the bottom of the pane. Whatever is chosen must keep AC45, AC46, AC47 and AC52, and must say what happens on a resize (AC15), a repaint, and when the tab is hidden and shown (AC17). Decided in section 11.1 decision 4: (iii), a strip over the top-right corner of the pane; (i) and (ii) fail in a full-screen program.
- **T11. The source of the pasted picture.** AC44 needs the bytes drawn to equal the saved file's. Draw from the `File` the page already holds, or read the saved file back; if the save fails nothing is drawn (AC54). The picture is shown only after the save has returned its path.
- **T12. What counts a pasted picture:** the same per-picture, per-terminal and app-wide budgets as a program's (AC48, AC51), and the same decoder limits; the declared size is read from the header before any decoding (AC50). Whether the page's own image decoder (`createImageBitmap`, an `<img>`) is allowed or the addon's decoder is the only one: the decoder for a clipboard file is a second decoding path and goes to the security reviewer.
- **T13. The file may outlive or be outlived by its picture:** `save_clipboard_image` deletes files older than a day on the next save (`state.rs:133-139`), so a picture still drawn after a day may no longer have its file; the larger view must not imply the path still exists.
- **T9. After a replay,** what do the cells of a Unicode-placeholder picture show once the picture is gone (blank, or the placeholder characters as tofu), and does the program re-send its pictures when the grid is resized after an attach (the page sends `pty_resize` on attach, `TerminalView.tsx:214`; a resize to the same size may raise no signal)? Also: what a program that asks for more cells than the grid gets (scroll or clip, AC8). **After the fallback** only the last question remains (11.1 decision 11).

## 10. Decided by the PM, 2026-12-18 (the spec gate), and the questions as asked

**Everything is decided (Q1 to Q5); no question is open.** The criteria that test each decision are named.

| Q | Decision (2026-12-18) | Tests |
| - | --------------------- | ----- |
| Q1 = **c**, against the analyst's recommendation (a) | The terminal shows the pictures a program draws itself **and** the picture the owner pastes from the clipboard, drawn inside the terminal. Not (b): ikeTerm makes no thumbnail of its own from tool results or transcripts. Drag and drop is not part of it (D13) | AC2, AC2b (program; AC1 and AC4 deleted by the fallback, AC3 a guard), AC43 to AC56 (pasted) |
| Q2 = a (as recommended) | All three protocols through the addon; kitty first via a spike of the 0.10 beta (T1); if the spike fails, fall back to the inline image protocol (OSC 1337) and SIXEL. **The spike failed; the PM chose the fallback to the stable 0.9.0 (2026-12-18, section 11.15). After S0' the PM narrowed it to the inline image protocol only: SIXEL is dropped (2026-12-18, section 11.17)** | AC2, AC2b, AC3 (the SIXEL guard), section 5 note on the fallback |
| Q3 = a (as recommended) | A click opens a large view with "Chép ảnh" and "Lưu ảnh…", reusing the Chat zoom, only when the program is not capturing the mouse; saved only on the owner's choice | AC9 to AC13, AC53 |
| Q4 = a (as recommended) | 6 Mpx per picture, 64 MB per terminal, 192 MB app-wide, 8 MB for an unfinished sequence; a placeholder past a limit | AC22 to AC25, AC48 to AC51 |
| Q5 = a (as recommended) | Program pictures are lost on a replay after a reconnect or restart, and one line says so | AC30 to AC32b, AC52 |

The questions as asked (answered above; kept for the record):

**Q1. Ảnh trong terminal đến từ đâu?** (a) Chỉ ảnh do chính chương trình trong tab vẽ ra (Claude Code, hoặc một lệnh bạn chạy như công cụ xem ảnh); ikeTerm không tự thêm ảnh nào. **Khuyến nghị (a)**: đúng chỗ ảnh nằm trong hình bạn đưa (xen giữa đầu ra, ngay dưới lệnh gọi công cụ), không phải đoán vị trí dòng, và là phần nhỏ nhất dùng được; hạn chế: Claude Code chỉ vẽ khi biết tab hỗ trợ (xem T2). (b) Như (a), thêm: ikeTerm tự lấy ảnh trong kết quả công cụ (từ transcript mà app đã đọc cho khung Chat) rồi hiện thành dải ảnh: không phụ thuộc Claude Code nhận biết terminal, nhưng terminal không có chỗ neo để chèn giữa các dòng nên phải là một dải riêng cạnh terminal, và bộ đọc transcript hiện không đọc ảnh nằm trong kết quả công cụ; lớn hơn nhiều. (c) Như (a), thêm: ảnh bạn dán hoặc kéo thả hiện thumbnail ngay trong tab (hiện chỉ dán đường dẫn).

**Q2. Hỗ trợ giao thức nào, và chấp nhận thư viện mới nào?** (a) Cả ba (kitty, ảnh nội tuyến OSC 1337, SIXEL) qua addon ảnh của xterm.js; kitty cần bản 0.10 beta (chưa chính thức), nên bước đầu là một thử nghiệm ngắn (T1); chính sách bảo mật của trang đã có `wasm-unsafe-eval` và ảnh `blob:`, nên dự kiến không phải nới CSP (vẫn nhờ architect và security-reviewer xem). **Khuyến nghị (a)**: chỉ giao thức kitty mới hiện được ảnh của Claude Code theo cách đọc của chúng tôi; hai giao thức còn lại đi kèm cùng addon. Nếu thử nghiệm không qua, lùi về (b). (b) Chỉ ảnh nội tuyến OSC 1337 và SIXEL (addon 0.9.0 chính thức): ổn định hơn, nhưng theo cách đọc hiện tại không hiện được ảnh của Claude Code, chỉ ảnh của các công cụ xem ảnh trong terminal. (c) Chỉ kitty: gọn, nhưng phụ thuộc hoàn toàn vào bản beta.

**Q3. Xem lớn, chép và lưu ảnh?** (a) Bấm vào ảnh mở khung xem lớn (dùng lại kiểu khung xem ảnh của Chat, Esc để đóng), có "Chép ảnh" và "Lưu ảnh…" (hộp thoại lưu của hệ điều hành); có cả đường bàn phím. **Khuyến nghị (a)**: ảnh chụp màn hình nhỏ trong ô thường khó đọc, và chép hoặc lưu chỉ chạy khi bạn bấm. (b) Chỉ xem lớn, không chép hay lưu: ít bề mặt hơn. (c) Không phóng to: ảnh chỉ hiện đúng cỡ chương trình xin, ít việc nhất.

**Q4. Giới hạn chống ảnh phình bộ nhớ?** (a) Tối đa 6 triệu điểm ảnh cho mỗi ảnh (đủ cho ảnh chụp 2560x1600), 64 MB ảnh đã giải mã cho mỗi terminal, 192 MB cho cả app, một chuỗi ảnh dở dang bị bỏ sau 8 MB; quá giới hạn thì ô ảnh hiện một dòng chữ, không chạy tiếp. **Khuyến nghị (a)**: vừa laptop chạy cạnh phiên của bạn, tối đa 16 pane vẫn có trần chung. (b) Chặt hơn: 2 triệu điểm ảnh, 32 MB mỗi terminal, 96 MB cả app, 4 MB mỗi chuỗi; nhẹ hơn nhưng ảnh chụp màn hình Retina bị chặn. (c) Rộng hơn: 16 triệu điểm ảnh, 128 MB mỗi terminal, 512 MB cả app, 16 MB mỗi chuỗi; hiện được mọi ảnh nhưng 16 pane có thể ăn nhiều gigabyte.

**Q5. Khi cửa sổ nối lại hoặc mở lại app (host vẫn chạy), ảnh cũ thế nào?** (a) Mất, thay bằng một dòng chữ "[ảnh: không giữ lại khi nối lại]"; chữ trước và sau ảnh vẫn còn. Dòng chữ hiện một lần ở cuối phần phát lại, không đặt đúng chỗ ảnh cũ (với ảnh dùng ký tự giữ chỗ Unicode, dữ liệu ảnh và các ô hiện ảnh nằm ở hai chỗ khác nhau trong luồng). **Khuyến nghị (a)**: hiện host giữ 4 MB đầu ra mỗi terminal, một ảnh chụp màn hình chiếm cả phần tư, vài ảnh sẽ đẩy hết chữ ra ngoài; ngoài ra mỗi lần nối lại phải giải mã lại tất cả, và vết cắt giữa chừng để lại rác. Ảnh không nằm ở host nên cũng không nằm trong nhật ký sự kiện. (b) Host giữ vài ảnh gần nhất trong bộ nhớ (không ghi đĩa, mất khi host dừng) và phát lại: bạn thấy lại ảnh sau khi nối lại, nhưng host phải giữ dữ liệu ảnh (có thể là màn hình của bạn) và thêm phần việc ở host. (c) Giữ nguyên như chữ: ảnh nằm trong 4 MB đầu ra và hiện lại chừng nào còn trong đó; không thêm việc ở host nhưng gặp mọi vấn đề trên.

## 11. Design (architect, 2026-12-18, IKE-343)

**Read for this section** (working tree at 3024216a; nothing was run): `src/components/TerminalView.tsx` (whole); `src/lib/terminals.ts`; `src/components/Chat.tsx:72-91, :212-247`; `src/app/useAppKeys.ts:49-125`; `src/components/settings/Prefs.tsx:17-65`, `form.ts`, `SettingsPage.tsx:143-174`, `ConfigSections.tsx:100-103`; `src/App.tsx:484-491`; `src-tauri/src/pty.rs:37-136, :205-242`; `src-tauri/src/config.rs:55-250`; `src-tauri/src/state.rs:110-146`; `src-tauri/src/host/session.rs:75-334`; `host/ring.rs`; `host/replay.rs`; `host/mod.rs:27-35, :59, :122-124`; `host_proto/frame.rs:101-116`; `pty_host.rs:198-241, :785-787, :1986, :2023, :2042`; `host/tests.rs:116-168, :1017-1043`; `e2e/app.spec.ts:1859-1895`; `playwright.config.ts:24`; `.github/workflows/ci.yml:14, :59`; `tauri.conf.json:30`; `node_modules/@xterm/xterm` 6.0.0 (`typings/xterm.d.ts:32, :555-613, :767, :1147-1157, :1835, :1864`; the parser table in `lib/xterm.mjs.map`); the installed addons (fit 0.11.0, search 0.16.0, web-links 0.12.0, webgl 0.19.0; **no image addon is installed**); `scripts/frd.mjs:36-40, :85-89, :157-158`; `scripts/design.mjs:173-185`; `docs/design/manifest.js:7`; `docs/terminal.html:86-137`.

Names below are proposals; the shapes, the places and the order are the design.

### 11.1 Decisions

1. **The stable addon 0.9.0 on the shipped core 6.0.0; no kitty (fallback, PM 2026-12-18; 11.15).** xterm 6.0.0 has no APC handler: its parser table sends `ESC _` (and C1 `0x9F`) to `SOS_PM_APC_STRING` with the action `IGNORE` until a terminator, and the typings offer `registerDcsHandler` and `registerOscHandler` only. The spike (11.2, S0) showed that the 0.10 beta needs a 6.1 beta core and has no Unicode placeholders, so the PM chose the fallback. `@xterm/addon-image@0.9.0` draws IIP and SIXEL through the public DCS and OSC handlers. A kitty APC is ignored by the core as it is today: nothing is drawn, nothing is buffered (the action is `IGNORE`), nothing is answered. S0' (11.2) repeated the checks on 0.9.0.
   - **SIXEL is dropped (PM, 2026-12-18, after S0'; 11.17).** The addon decodes a SIXEL while it streams, so neither a veto nor its own limits bound the memory: an unsized SIXEL grew the renderer by 100 to 300 MB, and ten 5.9 Mpx SIXELs in one write by 173 to 281 MB. The addon is built with `sixelSupport: false`, so it registers no DCS `q` handler and the core ignores the DCS (S0'' confirms that nothing is drawn or allocated). Only the inline image protocol is drawn.
2. **Two gates in the page (T5, T9, T11, AC13, AC22, AC25, AC27, AC35); revised after the security review (S1).** No hand-written parser classifies an OSC or a DCS in the page: the core's own parser does it.
   - **(a) A veto handler for the inline image protocol (IIP, OSC 1337).** (Revised, 11.17: the SIXEL handler is gone with SIXEL; the lines below that name SIXEL describe the design before S0' and no longer apply.)
     - The page registers `registerOscHandler(1337, …)` **after** the addon is loaded, so they run first: "the most recently added handler is tried first" (`xterm.d.ts:1832`, `:1861`).
     - Each gets the whole payload, parsed by the core's rules. The OSC id is read as a number, so `ESC ] 01337;` is 1337. Control bytes are ignored inside an OSC, and DCS parameters accept `:`.
     - Returning `true` vetoes the sequence. The core then calls the addon's handler with a failure (`end(false)` / `unhook(false)`: "we always have to call .end for proper cleanup", verified in `lib/xterm.mjs.map`), so the addon stores nothing.
     - Returning `false` lets the addon draw.
     - **Limit of a veto:** every active handler gets the data as it streams (`put` loops over all of them, verified), so the addon's SIXEL decoder works while the sequence runs, and the veto only stops the store. The addon's own limits bound that work: `pixelLimit` 6 000 000, `sixelSizeLimit` and `iipSizeLimit` at 8 MiB, below the core's 10 MB payload limit. Beyond 10 MB the public handler stops seeing the payload and falls through, so the page's 8 MiB cut of (b) must come first.
     - **The wrapper's limit is in UTF-16 units (revised, 11.16).** `OscHandler.put` and `DcsHandler.put` append to a JS string and compare `this._data.length > PAYLOAD_LIMIT` (10 000 000, `Constants.ts:58`); past it, `end`/`unhook` return `false` **without calling our function** (`OscParser.ts:207-221`, `DcsParser.ts:164-175`), so the next handler, the addon's, receives the sequence. The guard's 8 MiB cut therefore counts UTF-16 units (JS `length`), never code points: 5 M emoji are 10 M units. **S0' confirmed it (11.17):** a valid PNG in 10 245 344 base64 characters reached no veto call and was drawn; the addon registers through the streaming interface, so the core's string limit does not apply to it. **The guard's cut is the only gate for a payload that long**, and it is tested in `termImages.check.ts` (a run of emoji cut at 8 388 608 units) and in AC25 (the 10 200 000-character case).
     - **Fail closed (revised, 11.16).** A handler's `false` hands the sequence to the addon, so every path that is not a strict pass returns `true`. The IIP handler returns `false` only for a strictly parsed `File=` with `inline=1` and a `size=` equal to the decoded byte count (11.17), single sequence, whose decoded bytes `imageSize` reads as a known type (PNG, JPEG, GIF, WebP) within the limits. Everything else returns `true`: shell-integration keys, multipart forms, `ReportCellSize`, unknown keys, malformed parameters. Nothing else in `src/` registers an OSC 1337 handler (grep), so refusing them changes nothing the owner sees today. Each handler body is wrapped in `try`/`catch`, and a throw returns `true`. **Why:** the earlier `"ignore"` verdict returned `false`, which gave the addon every sequence our parse did not recognise, so a looser parse in the addon could draw what ours did not see as a picture.
     - The handlers are registered again each time the addon is loaded (decision 6).
   - **(b) `PictureGuard`, a stream scanner in front of `term.write`, for what the core cannot see.** It is a pure class in `src/lib/termImages.ts`, fed from the one `pty-data` listener (`TerminalView.tsx:199`), **before** the `held` resize buffer. It never decodes pixels and reads no key of any sequence. It has two jobs only (fallback, 11.15):
     - the 8 MiB cut of every string sequence (AC25). It only counts characters between an introducer and a terminator, with the core's terminator rules (11.3); it does not classify OSC, DCS or APC;
     - the host's replay mark, turned into the AC31 line (decision 5).
   - Why not only the addon: the core swallows an unterminated string sequence until its terminator (an OSC even ignores line breaks), so AC25's `AFTER` never shows without a cut in front. AC22, AC35 and AC31 need ikeTerm's own lines, and the addon reports none of them.
   - **Kitty APC in the page (fallback):** no rule. The core ignores the body without buffering it, so the only cost is the text an unterminated one swallows, which the 8 MiB cut bounds like any string sequence. The kitty rebuild (S3), the chunk caps (S2), `q=2` and `kittyReply` (S9) are dropped: with no kitty handler there is no kitty store and no kitty reply.
3. **How a Claude tab learns it may draw (T2): it does not, after the fallback (11.15).**
   - **No variable and no version answer are built.** Claude Code draws in the kitty protocol only, which 0.9.0 does not speak. A Claude tab forced to draw would send kitty pictures that the terminal ignores, and lose today's text placeholder. So `claude_launch` and `pty.rs` are not changed, and AC36 is deleted. AC37 guards that no tab gets the variable.
   - The analysis below was written for the kitty plan and is kept for a later step with a kitty-capable addon. Its reasons against (ii) still hold, which is why AC5 stays.
   - **Was chosen:** (i) `CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1` set on Claude tabs when the switch is on.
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
   - **AC5 is rewritten to a guard against (ii)** (11.10 a). S0' records whether 6.0.0 answers `CSI > q` at all.
   - Step 0b (the capture of Claude Code's bytes) is not run: nothing in the fallback depends on it.
4. **The pasted picture is drawn in a strip of thumbnails laid over the top-right corner of the pane's terminal area, made of page elements, never written into the terminal (T10).**
   - **What tips the choice: the alternate buffer.** A Claude tab runs full-screen by default (`claudeFullscreen` is true by default, `config.rs:176`), and that is where a paste happens. Not verified: that Claude Code's full-screen renderer uses the alternate buffer.
   - (i) **A local `term.write` of an image sequence, rejected.**
     - It moves the cursor under a program that keeps its own model of the screen, so Claude Code's next repaint lands on the wrong rows.
     - The repaint also draws over the picture.
     - It puts the picture in the buffer, so search and copy apply to it.
   - (ii) **An xterm decoration anchored to a marker, rejected.**
     - `registerMarker` works on the normal buffer only, and `registerDecoration` "returns undefined if the alt buffer is active" (`xterm.d.ts:1143-1157`). So it fails exactly in the main case.
     - In the normal buffer, the anchored line is the prompt line, and a full-screen program redraws it.
   - (iii) **An overlay strip, chosen.** It is independent of both buffers, never enters the PTY, the ring or the buffer, and stays correct on a repaint, a resize and a hide.
     - It sits over the terminal, inside the pane's padding box, so the grid does not shrink and no resize reaches the program.
     - The overlay is `PictureOverlay.tsx`, placed in the pane's outer `div` (`TerminalView.tsx:343`), which gains `relative`.
     - It holds the tab's pasted pictures, newest on the right. Each thumbnail is a button with a `<canvas>` of at most 20 columns by 6 rows (AC47), sized from the cell size read live as 11.18 (b) says (not `host.clientWidth / term.cols`, which counts the padding), and capped to the grid after a resize. It is drawn from the held `ImageBitmap` (decision 7); there is no `<img>` and no `blob:` URL.
     - **Overflow:** the strip shows as many tiles as fit in half the pane's width. A tile "+{n}" at the left end gathers the older ones and opens the larger view, whose arrows reach the rest (P0, 11.18 e).
     - A picture evicted by the budget (AC51) becomes a placeholder tile: `ImageOff` icon, `aria-label` "Ảnh đã bỏ để giữ bộ nhớ", no other text.
     - One button "Ẩn ảnh đã dán" releases every pasted picture of the tab. xterm keeps Tab inside the terminal, so the keyboard path is the larger view: ⌘⇧O opens it on the newest pasted picture, and the view has the same button.
     - **Notices** in a full-screen program (decision 9 and 11.3) are text tiles in the same overlay, at most 3, newest kept, each closed by its X or by "Ẩn ảnh đã dán".
     - **AC48's line goes in the strip, not in the terminal.** "[ảnh dán vượt giới hạn: chỉ dán đường dẫn]" is a text tile there, shown once per refused paste and removed by "Ẩn ảnh đã dán". Written into a full-screen tab, the repaint that the typed path causes would erase it at once.
     - The strip is React state of `TerminalView`. So a reload or reattach loses it (AC52), and closing the tab frees it (AC57).
   - **Spec change:** this replaces the analyst's note "anchored to the cursor line at the moment of the paste" (T10). See 11.10 f.
5. **The host strips pictures from the ring and marks the replay in the stream (T3, Q5 a, AC30 to AC32).** **Fallback (11.15): R1 is kept as built, kitty parts included, with no edit.**
   - **Why keep the APC drop.** The core ignores an APC, so in the ring it is only junk: a 1 MiB kitty picture would push a quarter of the text out of the 4 MiB ring, and a ring cut inside one leaves a tail that swallows text at the replay. A later page with a kitty-capable addon may attach to this host left running (decision 5's older-host case), and this host then replays no kitty picture or query. The filter is built and tested; removing the kitty rules would be a second Rust pass for no gain.
   - **Why keep kitty's `picture_at`.** A kitty transmission in the ring still sets the AC31 line. The page never drew it, but "not kept at reconnect" is still true, and it only happens when the owner forces a program to send kitty. Accepted (AC31 says so).
   - **Why keep the placeholder rule.** U+10EEEE plus marks become a space in the ring. Without a kitty addon those cells are ordinary text live; in the replay they are blank. A program prints them only when forced to send kitty. Harmless, and the same reason as above.
   - **The filter.** `host/replay.rs` gains `PictureFilter`, a state machine over **characters** (not bytes: in UTF-8, `0x9E` and `0x9F` are continuation bytes, as in "Ở" = `E1 BB 9E`; S5), with state across reads. It classifies with the core's rules (11.3). `Inner` gains `pictures: PictureFilter` and `picture_at: Option<u64>`, the stored position of the last dropped picture.
   - **`picture_at`** is set only for a dropped picture: a SIXEL; an OSC 1337 whose payload starts with `File=`; or a kitty APC whose action is a transmission or a placement (`a` absent, `T`, `t` or `p`), or a continuation chunk of one. A support query (`a=q`) or a delete (`a=d`) does not set it, so a support check shows no line at a reload (C2).
   - **The seam (C5).** The logic is two free functions in `session.rs`, which `Session` calls under its lock. They are tested with no child process:
     - `store(ring, filter, picture_at, text, max) -> Vec<Piece>`, where `Piece { seq, end, text, kept }`;
     - `replay(ring, picture_at, since, session) -> (Vec<Event>, AttachOk)`, which applies `strip_queries` and adds the mark.
   - **`push_output`.** For each piece of at most `OUTPUT_CHUNK` of the live text (cut between characters, as `split_output` cuts), it does this:
     1. `seq = ring.next_seq()`;
     2. `kept = filter.feed(piece)`, and `ring.append(&kept)`;
     3. when the filter dropped a picture, `picture_at = Some(seq)`;
     4. `end = ring.next_seq()`;
     5. send `Output { seq, end, text: piece }` with the **whole** piece to each subscriber, except one still catching up.
   - **A subscriber that attached mid-sequence (S8).** If the filter is not in its ground state when a client attaches, the ring holds no head of that sequence, but the live pieces would carry its tail. So the new `Sub` gets `catching_up = true` and receives `kept` instead of the whole piece until the filter is back in ground. Then it gets whole pieces like the others.
   - **Numbering.** `seq` and `end` number the **stored** stream, as `next_seq`, `buffer_bytes` and `attach(since)` already do. Consecutive events still meet (`seq == previous end`): `host/tests.rs:129` and the resume of `:1040` hold. `end - seq` is less than `text.len()` only for a piece that held a picture. `:130` asserts `end >= seq + text.len()` on a ticker with no picture, so it holds and stays unedited.
   - **`attach`.** After the replay events, when `picture_at >= replay.from_seq`, it sends **one** more event `Output { seq: next, end: next, text: REPLAY_MARK }`, where `REPLAY_MARK = "\x1b_iketerm;pictures-not-kept\x1b\\"`. The mark goes in the same event stream right after the replay, so it is ordered after it. An `AttachOk` field would not be: `pty_attach` resolves on another path than the pump's emits.
     - An older Desktop's xterm ignores the APC.
     - No count goes anywhere: not into `AttachOk`, not into the `client.attached` log line (`host/mod.rs:124`), not into the event log.
   - **Placeholder cells.** U+10EEEE and the at most 3 following combining marks become **one space** in the ring, not nothing, so columns do not shift. Without this, a replayed full-screen screen would show placeholder characters with no picture: the page sends `pty_resize` at the same size on attach (`TerminalView.tsx:214`), so no repaint comes.
   - **Placeholders on the live path (T9): dropped by the fallback.** The page has no kitty addon, so a placeholder cell is ordinary text live, as today. The guard has no placeholder rule.
   - **No protocol change:** `PROTO`, `Event::Output` and `AttachOk` are unchanged.
   - **An older host** that outlives a Desktop of this step:
     - still keeps and replays picture bytes, so the page decodes them again (AC31 does not hold);
     - replays kitty queries, which the core ignores (no kitty handler), and SIXEL graphics queries (`CSI ? … S`), which the addon answers into the program with numbers (AC32b does not hold).
     Both hold once the host restarts on this version. This is accepted, not mitigated: a mitigation would need a new cap in `hello` and a check in the page, for a window that ends at the host's next restart. It is listed for the security reviewer (11.8 item 13).
6. **Who counts memory, and what is evicted (T6, AC23, AC24, AC51, AC57); revised for C8, S4 and C4.**
   - Each terminal has its own addon instance (one per `Terminal`; the addon cannot be shared). With the switch off, no addon is loaded; turning it on loads one and registers the veto handlers again (decision 2).
   - **The registry** is in `src/lib/terminals.ts`, beside `terminals` and `searches`:
     - `images`: the addon per tab;
     - `pictures` (not `held`, which is the resize buffer of `TerminalView.tsx:198`): per tab, every held picture in order of age, `{ at, source: "program" | "pasted", bytes }`, plus, for a pasted one, its `ImageBitmap`, its size and its hash. No raw file bytes are kept (C7, S11).
   - **Program pictures enter the list** one entry per completed picture, counted by the veto handlers when they `"pass"` (11.3, "Where the count of pictures comes from"), with its anchor (decision 13). **What an entry costs (fallback, revised):** the addon counts a picture at the size it is **drawn** (its scaled canvas), not at its declared size (beta record; S0' confirms). So an entry's `bytes` is measured, not declared: after the write completes (`term.write(data, callback)`), each new entry is read **once** at its anchor (`getImageAtBufferCell`). Nothing there: the addon did not draw it, and the entry is dropped. Otherwise its `bytes` is the canvas's `width × height × 4`. `fitBudget` charges each at least `MIN_CHARGE`.
   - **Liveness, by anchor, not by "drop the oldest":** an entry goes when its marker is disposed (its line left the scrollback), and the alternate-buffer entries go when the buffer switches back (`term.buffer.onBufferChange`; the addon erases those pictures on a switch, per its README). No reading of `storageUsage` decides which entry is gone.
   - **Units:** `storageUsage` and `storageLimit` are in units of 10^6 bytes, as floats (beta record: five 1 MiB pictures read 5.243; S0' confirms). The page converts with `USAGE_UNIT`.
   - **The addon's own limit is a backstop, not the budget:** `storageLimit` is built at twice the terminal budget (128 MiB in its unit), so the addon never evicts before `fitBudget` does. If it ever does (the registry under-counted), the next `fitBudget` sees `storageUsage * USAGE_UNIT` below the program entries' sum by more than the newest entry, and drops the oldest program entries until it is not.
   - **The charge never trusts the list alone (revised, 11.16).** A drawn picture can leave the list while it stays in the addon's storage: a program prints a space over the picture's top-left cell in the same write (the anchor then reads nothing), or `CSI S` scrolls the alternate buffer. So a terminal's program charge is **`max(sum of its program entries, storageUsage × USAGE_UNIT)`**, and the app's total is the sum of those charges plus the pasted bytes. When `storageUsage` is above the list's sum, the difference is pictures the list cannot name; `fitBudget` evicts them by lowering that terminal's `storageLimit` (the addon drops its oldest first) until the charge fits, then sets the backstop again and drops the entries whose anchor no longer reads a picture. Without this, one `cat` could hold 128 MiB in one terminal and about 2 GiB over 16 panes, far past AC24.
   - **S0' item 13 confirms the two cases (11.17).** (a) A space or `EL` over the top-left cell: the anchor reads `undefined` while `storageUsage` keeps the bytes. The entry is dropped at its read, and the `max` charges the bytes through `storageUsage`. When that terminal's charge or the app's total is over budget, `fitBudget` returns a `storageLimit` of `(usage − excess) / USAGE_UNIT`, clamped to the setter's range 0.5 to 1000 (outside it the setter throws `RangeError`); the addon evicts at once, oldest first, which may take a listed picture before the unlisted one; a listed entry whose anchor then reads nothing is dropped at the next reconcile; the backstop is set again after. (b) `CSI S` in the alternate buffer, `ED 2`, `DL`, or a scroll out of the scrollback: the anchor reads `undefined` **and** the usage falls, so nothing is left to charge. The lookup alone cannot tell (a) from (b); the `max` does not need to.
   - **Liveness probe (revised again, 11.22):** each registry entry carries the addon's picture id, taken in the veto on a pass; the probe is `live(id)`, a lookup in the addon's own picture map through the one read-only accessor `addonStore(addon)` (at most 256 lookups, no canvas copy). `getImageAtBufferCell` and `extractTileAtBufferCell` are no longer used: a copy per entry can be made to allocate gigabytes, and the tile read makes the addon keep a rescaled canvas that counts in `storageUsage` (11.21). A click confirms with `live(id)`. Because the addon can still grow by rescaling visible pictures, a watch runs the budget after a render when `storageUsage` rose since the last run.
   - **No picture count in the addon** (S0': 300 tiny pictures were all held). The 256-picture cap applies to the list; unlisted pictures are bounded by their bytes only, each at most what one terminal's budget allows.
   - **`fitBudget`** is a pure function in `termImages.ts`. It runs after each such write and after each paste, never on a timer. It charges each picture at least 64 KiB, so many tiny pictures still count (S4). It returns the pictures to evict, in this order:
     1. while a terminal is over 64 MiB, or over 256 pictures: that terminal's oldest;
     2. while the app is over 192 MiB: the app's oldest, in whichever terminal it is.
     Program and pasted pictures are in one order of age (PM, AC51).
   - **Evicting** a pasted picture closes its bitmap (`close()`), and its tile becomes the placeholder. Evicting a program picture lowers that terminal's `storageLimit` to its usage minus that picture's measured bytes, so the addon drops its oldest, and then sets the limit back. On the beta a lower limit evicts at once (synchronously) and oldest first; S0' confirms it on 0.9.0. If it does not, the addon's own order is used, and the risk is listed (11.12).
   - **The hook's `total`** is the sum `fitBudget` reads: per terminal `max(program entries' charges, storageUsage × USAGE_UNIT)`, plus the pasted bytes (C4).
   - Closing a tab runs the existing clean-up: `term.dispose()` disposes the addon, and the new lines close the bitmaps and delete the registry entries (AC57).
   - **Idle ceiling:** 16 empty panes with the addon add at most 32 MB of JS heap and no timer. On the beta they added under 1 MB and no timer, so the addon is loaded eagerly. S0' measures 0.9.0; if it is over, the addon is loaded on the first picture sequence of that terminal, not at start.
7. **The decoders (T11, T12); revised for C7 and S11.**
   - **Program pictures:** only the addon decodes them, IIP only (SIXEL is dropped, 11.17). The veto's `imageSize` reads the real size first; S0' showed why it must: the addon accepted a JPEG whose `SOF1` declared 7000x7000 followed by a small `SOF0`, read the small size, and the browser's refusal reached the page as an uncaught rejection. `imageSize` takes the first SOF (7000x7000, 49 Mpx) and refuses it. **The walk closes only that case:** a valid header over a body the browser cannot decode (a truncated PNG, a broken JPEG) still passes the veto, and the addon's decode failure reaches the page as an uncaught rejection. Nothing is drawn and nothing is held, but the rejection is unhandled. **Revised (11.20): no listener is built, and these page errors are accepted.** xterm itself rethrows a handler's rejection through `queueMicrotask` (`WriteBuffer.ts:214-216`), so a broken body raises an `error` and an `unhandledrejection` ("The source image could not be decoded.", S0'' item 6) that a page listener cannot fully stop; a page-wide `preventDefault()` never fired for that case in F2's test and would hide unrelated rejections (security review). They show in the web console only, with no effect the owner sees; the next picture draws (11.12 item 20).
   - **Pasted pictures:** the page decodes them with `createImageBitmap`, the first frame only, so a GIF does not animate.
     - **Size first.** A clipboard file over 50 MiB (`file.size`) is refused before `arrayBuffer()` is read: nothing is saved, no path is typed, and the tab shows the AC54-style error line (S12, D11).
     - The source is the `ArrayBuffer` read once from the clipboard `File`, the same bytes passed to `save_clipboard_image`. The Rust side writes the body unchanged (`state.rs:144`), so AC44 is the hash of those bytes (`crypto.subtle.digest`, in the page).
     - It is decoded only after the save returned a path (AC54, AC55), only when the switch is on (AC56), and only after `imageSize` read the declared size from the header (AC50). `imageSize` is in the same pure lib and covers PNG IHDR, GIF screen, WebP VP8/VP8L/VP8X and JPEG.
     - **JPEG is walked segment by segment (revised, 11.16).** From `FF D8`, each marker's two-byte length skips its segment; `APPn` (`FF E0` to `FF EF`) are skipped whole, so an EXIF thumbnail's own SOF inside `APP1` is never read; the size is taken from the first `SOF0` to `SOF15` (`FF C0` to `FF CF`) except `C4` (DHT), `C8` (JPG) and `CC` (DAC). A JPEG with no such SOF before `SOS` (`FF DA`) or the end, or a length that runs past the bytes, returns `null`, which refuses. A byte scan for `FF C0` would find the thumbnail's 160x120 and let `createImageBitmap` decode a 60000x60000 picture.
     - The same `imageSize` runs in the IIP veto on the decoded payload (11.3), so a JPEG bomb sent by a program is refused before the addon decodes it.
     - The header must match the MIME type. When the magic differs, nothing is drawn and no line is shown. The existing test pastes 3 bytes as a PNG and must still pass (AC38).
     - After the hash and the decode, the page drops the `ArrayBuffer`. It keeps only the `ImageBitmap`, its size and its hash.
     - This is a second decoding path, so the security reviewer looks at it (11.8).
   - **Out of the page** ("Chép ảnh", "Lưu ảnh…"), a picture is always a PNG encoded again from the drawn bitmap or the addon's canvas (`canvas.toBlob("image/png")`). So no EXIF, no GPS and no tail of the original file leaves (S11).
8. **The paste folder (T13); revised for S12.**
   - `save_clipboard_image` still deletes files older than a day on each save (`state.rs:133-139`), and now also once when the app starts (`state::clean_paste_dir`, called in the `lib.rs` setup).
   - It refuses a body over 50 MiB (defence in depth behind the page's check).
   - It creates the folder with mode `0700` on macOS and Linux (`#[cfg(unix)]`, `DirBuilderExt::mode`, and `set_permissions` on an existing folder). On Windows the folder under the user's profile keeps the profile's own access list, which only that user can read (`#[cfg(not(unix))]`: no call). Both paths are written.
   - The drawn picture never reads the file, so the file may go while the picture stays.
   - The larger view shows no path and has no "open file". "Lưu ảnh…" and "Chép ảnh" use the page's bitmap. Nothing implies that the file exists.
9. **Cell size, replies and notices (T5, AC28); revised for S6, S9 and S10.**
   - **Decided after S0' (11.17): `enableSizeReports: false`, so no size report is ever turned on.** S0' showed that with it on the addon writes the three `windowOptions` flags, and that a terminal whose own addon was disposed keeps answering, because the flags stay in its object. Three ways were weighed:
     - (i) reset the three flags when the addon is disposed: works, but every dispose path must remember it, and the flags are still on while the addon lives;
     - (ii) filter the size replies out of `onData`: a rewrite of what the terminal types, on the path of the owner's keys;
     - (iii) **chosen:** do not turn them on. Their reason was a program scaling a SIXEL to the cell size, and SIXEL is gone; an inline image is sized in cells or `auto`, which the addon resolves itself. With `enableSizeReports: false` the addon writes nothing into `windowOptions` (S0': the own object stays `{}` and the terminal is silent), so nothing needs resetting and nothing needs filtering. AC28 then requires that `CSI 14/16/18 t` are never answered.
   - **The other replies** (S0' item 10): the addon answered DA1 with `ESC[?62;4;9;22c` (it claims SIXEL with the `4`) and XTSMGRAPHICS with forms such as `ESC[?1;2S` that carry no value. AC28 is widened to one form, `ESC [ [?>]? [0-9;]* <letter>`, which all of them match (11.10 bd). **Settled by S0'' (11.18 c):** with `sixelSupport: false` the core answers DA1 with its own `ESC[?1;2c`, so no DA1 handler is built. The addon still answers XTSMGRAPHICS (`CSI ? … S`), and `CSI ? 2 ; 1 S` gives the pane's size in pixels, so F2 registers one `registerCsiHandler({ prefix: "?", final: "S" }, () => true)` **after** each `loadAddon` of the image addon (the newest handler runs first), disposed with that addon: every `CSI ? … S` then gets no answer, as in a terminal with no addon. No `onData` filter is built.
   - Superseded text, before S0': "The addon's `enableSizeReports` stays on, so programs that scale a SIXEL can learn the cell size." **Revised (fallback):** on the beta, `enableSizeReports` also turns on the core's `windowOptions` `getWinSizePixels`, `getCellSizePixels` and `getWinSizeChars`, so the core answers `CSI 14 t`, `CSI 16 t` and `CSI 18 t`; the addon answers XTSMGRAPHICS `CSI ? Pi ; Pa ; Pv S` and IIP `ReportCellSize`. Every one of these is numbers only (AC28). S0' records what 0.9.0 turns on and answers. The earlier line "the core's `windowOptions` stay off" is withdrawn.
   - **Each `Terminal` gets its own `windowOptions: {}` (revised, 11.16).** The core's `DEFAULT_OPTIONS.windowOptions` is one object, shallow-copied into every terminal (`OptionsService.ts:51`, `:76`: `{ ...DEFAULT_OPTIONS }`), and the getter returns that same object. If the addon writes into it (the beta set three flags), every pane would answer `CSI 14/16/18 t`, also with the switch off and after the addon is disposed. So `new Terminal({ …, windowOptions: {} })` in `TerminalView.tsx:92` (the only `new Terminal` in `src/`, grep). S0' confirmed the poisoning: once any terminal loads the addon with size reports on, every terminal that took the default answers, for the page's life. With (iii) above the addon never writes, and the own object stays as a second line of defence.
   - **Notes (security re-review, no action):** the size replies are digits and `;` only, with no CR or LF, the same class as today's device-attribute and cursor-position replies; the title reports (`CSI 20 t`, `CSI 21 t`) stay off; an unterminated APC, SOS or PM, and the UTF-8 C1 characters U+0098, U+009E and U+009F, already hide text until the next ESC in 6.0.0 (a later ticket may have the guard replace UTF-8 C1 characters before `term.write`); the Claude status detector reads process ids and session files, not terminal bytes, so none of this reaches it.
   - **`strip_queries` gains `CSI ? … S`** (params starting with `?`, final `S`, no intermediates), so a replay carries no XTSMGRAPHICS query. The window size queries are stripped already (`replay.rs:71`). The ring filter removes every APC and every OSC 1337 (AC32). (`ReportCellSize` does not exist in 0.9.0, S0'.)
   - **No kitty reply exists** (no kitty handler), so `q=2` and `kittyReply` are dropped (fallback, 11.15).
   - **Notices** (the AC22, AC25, AC31 and AC35 lines):
     - in the normal buffer, they are written into the terminal, after a `\r\n` when the cursor is not at the start of a line (`buffer.active.cursorX > 0`), and followed by `\r\n`;
     - in the alternate buffer, they are notice tiles of the overlay (decision 4), never written into the terminal. `ESC 7`/`ESC 8` would overwrite the program's own saved cursor.
10. **Search, copy and resize; revised for C6.**
    - **Search** reads the cells' text. An IIP or SIXEL picture has none. So search finds the text beside a picture and nothing inside it (AC19), with no code.
    - **Readers of buffer text are not changed (fallback, 11.15).** The `stripPlaceholders` helper of C6 is dropped: with no kitty addon, no cell of a picture holds a placeholder character, and a U+10EEEE a program prints is ordinary text, as today. So `stackTrace.ts`, `fileLinks.ts`, `tail` and `openAsk`'s selection are not touched.
    - **On a resize**, program pictures stay on their cells as the core reflows the lines (on the beta a narrower grid clips a picture and a wider one restores it; S0' records 0.9.0). The pasted strip caps its thumbnails to the new grid.
11. **Program pictures larger than the grid (T9, AC8); revised for C3 and S1.**
    - **Kitty:** not drawn (fallback).
    - **IIP with a cell size** (a bare number for `width` or `height`): the veto handler cannot rewrite a payload. **0.9.0 does not fit it (S0'):** `width=100;height=30` in 80x24 was drawn 100 columns wide, past the grid, clipped, and scrolled the buffer. So an IIP asking for more columns than the grid is **refused** with the AC22 line, not clamped. (As built, 11.18 b: more rows than the grid pass and scroll like text, within 6 Mpx drawn; the earlier "or more rows" is withdrawn.) This fails closed, and an image viewer's usual `auto` size never hits it. AC8 says so (11.13 item 6).
    - **Sized in pixels** (IIP `auto`, `px` or `%`): `width=auto` is fitted to the grid's width (S0'). A `px` or `%` width wider than the pane is drawn past the grid (S0'' item 4), so the veto refuses any drawn width over the pane's width in pixels, whatever the unit, with the AC22 line (F1's `too-wide`). The height scrolls like text, up to 4 panes; taller is refused (`too-tall`, 11.19).
    - SIXEL: not drawn (11.17).
12. **The keyboard path (AC10): ⌘⇧O on macOS, Ctrl+Shift+O elsewhere** ("O" for *open*).
    - It is not taken today (grep of `src/`). It follows the app's modifier rule (`useAppKeys.ts:61`).
    - It is handled in `TerminalView`'s `attachCustomKeyEventHandler`, beside copy and paste, so it opens the newest picture **of the focused terminal**. Left and Right move between the held pictures.
    - It is added to `SHORTCUTS` in `Prefs.tsx` (the copy that `Prefs.tsx:21` says must follow the handler).
    - ⌘⇧I was rejected: Ctrl+Shift+I opens the web inspector in a debug build.
13. **Where the larger view finds pictures (revised for the spike: pictures are keyed by position).**
    - The picture-at-cell call is `getImageAtBufferCell(x, y)`, with `y` an **absolute** buffer row (`baseY + row`). It returns a **new canvas copy on every call** for an IIP picture (S0' on 0.9.0), so the object it returns cannot tell two pictures apart; callers never keep or change what it returns.
    - **The anchor.** When a veto handler passes a picture, the cursor is where the addon will place its top-left cell. The registry entry keeps that anchor: in the normal buffer a `term.registerMarker(0)` (it follows the line as the scrollback trims, and is disposed with the line, which also drops the entry), and in the alternate buffer the row and column as they are (no scrollback there). The row is read **inside** the handler (`baseY + cursorY`), never recomputed after the write. S0' showed that `getImageAtBufferCell` at that anchor returns the picture after the write in every case (rows 0, 23, 50, and a 500x500 picture that scrolled the buffer 31 rows), in 0.1 to 0.5 ms, and that the canvas's `width × height × 4` equals the growth of `storageUsage` exactly.
    - A click: the cell under the mouse, through the same call. It runs in the existing capture-phase `onUp`, after the link lookup (a link wins). It runs only when there is no selection and `term.modes.mouseTrackingMode === "none"` (AC9).
    - The key: the registry's entries, newest first, each read at its anchor; an entry whose anchor returns nothing is skipped. Pasted pictures come first when the strip has any. No buffer scan, so the scan-cost risk is gone (11.12 item 5).
    - The hook's `cols` and `rows` for a program picture are `ceil(drawn width / cellWidth - 1e-6)` and the same for the height (`cellsOf`, 11.23: in WebKit a cell width can read 113.00000000000001 of a 113-column pane), with no cut to the grid (11.20: after a narrower resize they can exceed `term.cols`).
14. **"Lưu ảnh…" (AC12): a new Rust command that opens the dialog itself.**
    - `save_picture` takes the PNG bytes, opens the system save dialog from Rust (`tauri-plugin-dialog`, already a dependency) and writes only to the path chosen there. The page never sends a path.
    - Rejected: the precedent of `framework_export`, a JS `save()` and then a write to a path the page sends (`FrameworkSection.tsx:111-114`). That would be a write-any-bytes-to-any-path command.
    - "Chép ảnh" (AC11) builds `new ClipboardItem({ "image/png": new Promise((ok) => canvas.toBlob(ok, "image/png")) })` **synchronously inside the click handler**, then calls `navigator.clipboard.write`. WKWebView refuses the write when the handler awaited `toBlob` first (C9).
    - `save_picture` gets the same re-encoded PNG.

### 11.2 Step 0: the spike (frontend-engineer; the install is approved)

**Status (2026-12-18): S0 was run on the beta and FAILED** (record: `docs/ui-sandbox/2026-12-18-terminal-images-spike-record.md`): the beta's peer is a 6.1 beta core, and it has no Unicode placeholders. The PM chose the fallback. S0 and step 0b below are kept for the record; **the step that gates the build is S0', at the end of this section.**

**The install (approved by the PM, 2026-12-18; supply chain revised for S7).**
1. **Record first, before installing:** `npm view @xterm/addon-image versions`, then for the chosen exact 0.10 beta `npm view @xterm/addon-image@<v> peerDependencies dependencies scripts license dist.unpackedSize dist.integrity`.
2. **Stop, without installing,** if any of these holds:
   - the licence is not MIT;
   - it has an install script (`preinstall`, `install` or `postinstall`);
   - it has any runtime dependency.
3. **Install:** `npm install --no-save --ignore-scripts @xterm/addon-image@<v>`.
   - `--no-save` is required: `package.json` carries uncommitted work of another ticket (git status at 3024216a), and the spike must not touch it or the lock file.
   - No version is written here from memory.

**Step 0b (EM, manual, before the verdict). Not run, and not needed after the fallback.** Capture what Claude Code really sends:
1. In a Shell tab of ikeTerm Dev, run `CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1 script -q <scratch>/claude-picture.bin claude --model claude-haiku-5-5`.
2. In a scratch repo, ask it to read a small PNG.
3. Run `/exit`.
The file holds the bytes. If no kitty APC is in it, the variable did not work: T2 fails, and the EM tells the PM before any build (11.13). The record also says:
- whether Claude Code sends `a=q` and waits for a reply (11.1 decision 9);
- which keys it uses (against the allow-list of 11.3);
- whether it sends `U=1`.

**The page.** `docs/ui-sandbox/2026-12-18-terminal-images-spike.html` is served by `npm run dev` (Vite transforms the module script of any HTML under the root; not verified for `docs/`; if it is not served, use a root-level `spike-images.html`). It is **not committed**. The EM grants this one file to the frontend-engineer for step 0.
- It carries a `<meta http-equiv="Content-Security-Policy">` with the exact `csp` of `tauri.conf.json:30`, since dev has no policy.
- It imports only from `node_modules`, never from a CDN.
- It makes one `Terminal` of xterm 6.0.0 with addon-webgl 0.19.0 and the beta. It runs each item with WebGL on, then again after `webgl.dispose()`.
- The results are recorded in the ticket, and the architect copies them into 11.2 when step 0 is done.

The items:
1. **The package:**
   - `peerDependencies` (**stop if it is not satisfied by `@xterm/xterm` 6.0.0**);
   - the licence, the unpacked size and the wasm size;
   - whether it loads beside webgl 0.19.0 with no console error and no policy violation;
   - a grep of its `lib/` for `fetch(`, `XMLHttpRequest`, `WebSocket`, `importScripts`, `new Worker(`, `file:`, `eval(`, `new Function`, `import(`, `sendBeacon`, `http`.
2. **(a) Kitty, direct transmission:** `ESC _ G a=T,f=100,t=d,i=7,c=10,r=4,q=0 ; <base64 of a 2x2 PNG> ESC \`. Read the image layer's pixels over the 10x4 cells.
3. **(a) Kitty, Unicode placeholders:** `a=T,U=1,f=100,t=d,i=42,c=10,r=4`. Then 4 rows of 10 cells `U+10EEEE` + the row diacritic + the column diacritic, with the foreground colour set to the id. Then **the bytes of step 0b** fed as they are. Record:
   - pixels over the cells;
   - `term.getSelection()` over those rows;
   - what orphan placeholders draw (the cells with no transmission);
   - what a resize to fewer columns does to the cells.
4. **(b) The inline image protocol (IIP, OSC 1337):** `ESC ] 1337 ; File=inline=1;width=10;height=4:<base64> BEL`. Also `width=500;height=500`: does the addon fit it to the grid? And `width=auto` on a large picture: is it fitted to the grid's width?
5. **(c) SIXEL:** `ESC P q "1;1;2;2 #0;2;100;0;0 #0~~ ESC \`.
6. **Hostile:**
   - kitty `t=f`, `t=t` and `t=s` with a canary path in base64: what is drawn, the network panel, and the `onData` bytes;
   - `a=q`: the reply bytes;
   - a 20 MB APC with no end: does the core recover;
   - 3000 kitty chunks of 4 KiB with `m=1` and no end: the JS heap after them, and whether an empty final chunk `m=0` frees what the addon held (S2, 11.3);
   - 20000x20000 in each protocol: what draws, and whether a placeholder appears;
   - `CSI > q`: is anything answered;
   - IIP `inline=0`: nothing is saved or offered for download;
   - other OSC 1337 keys (`SetMark`, `SetUserVar=…`, `MultipartFile=`): what the addon does;
   - a SIXEL that paints past its declared raster size;
   - the veto handlers of 11.1 decision 2, registered after the addon: does a `true` stop the store, and does the addon's SIXEL decoder still run during the stream.
7. **The surface T8, AC9 and AC23 need:**
   - the exact names and units of the picture-at-cell call (expected `getImageAtBufferCell`), `storageUsage`, the `storageLimit` setter, `pixelLimit`, `sixelSizeLimit`, `iipSizeLimit`, `showPlaceholder`, and any kitty size limit;
   - do transmitted-but-unplaced kitty images (`a=t`) count in the usage;
   - does lowering `storageLimit` evict at once, and the oldest first (11.1 decision 6).
8. **The layer:** its element and class (for e2e pixel reads), and whether it draws over WebGL and the DOM renderer alike.
9. **T6:** in Chrome, `performance.memory.usedJSHeapSize` of 16 empty terminals with and without the addon, and whether the addon starts any timer.

**Pass condition.**
- **Must hold:**
  - item 1:
    - the peer is met by xterm 6.0.0;
    - the licence is MIT;
    - no install script, and no dependency;
    - no network, `eval`, `new Function` or dynamic `import(` path in `lib/`;
    - no policy violation under the copied CSP;
  - item 2 draws;
  - item 3 draws for the synthetic sequence **and** for the bytes of 0b, when 0b found an APC;
  - item 6:
    - the file, temp and shm forms draw nothing, make no request and type nothing but a fixed error;
    - IIP `inline=0` saves nothing;
    - a `true` from a veto handler stops the store;
  - all of these under WebGL and DOM alike.
- **On a pass:** the EM asks the PM for the pinned version (11.13), then installs it at step G with `npm install --save-exact --ignore-scripts`.
- **On a fail of item 2, 3 or the kitty part of 6:** fall back as section 5 says.
  - Install `@xterm/addon-image` 0.9.0, the stable release, exact, after the same checks of item 1.
  - Delete AC1, AC4, AC6, AC20 and AC36, with a note in the ticket, and tell the PM that Claude Code's pictures will not show. AC5 stays (a guard that holds either way).
  - **The fallback sets no variable.** `claude_launch` is not changed. A Claude tab forced to draw kitty pictures that ikeTerm then drops would be worse than today's text placeholder.
  - The veto handlers, the host filter, the pasted strip and the rest of this design are unchanged. The guard has no kitty rule at all (revised in 11.15: the core ignores a kitty APC by itself).
- **On a fail of item 1:** this is not a fallback by itself.
  - The peer goes to the PM: accept a newer core, or fall back (11.13).
  - A licence, script, dependency or network finding stops the step until the security reviewer and the PM decide.
- **On a fail of the IIP `inline=0` case or the veto case:** the IIP or SIXEL part is not built, and the EM tells the PM.
- **What the record changes:**
  - items 7 and 8 set the names the engineer and QA use;
  - item 3's orphan result decides whether the guard blanks placeholders after a reload (11.1 decision 5);
  - item 4 sets how an IIP picture sized in pixels fits;
  - item 7's eviction result decides 11.1 decision 6's way of evicting;
  - item 9 decides eager against lazy loading.

**Step S0': the spike repeated on 0.9.0 (frontend-engineer; added 2026-12-18 for the fallback, 11.15).** Every fact the design takes from the beta's record is a claim about 0.9.0 until S0' has run. S0' gates step G.

*The install.*
1. **Record first, before installing:** `npm view @xterm/addon-image@0.9.0 peerDependencies dependencies scripts license dist.unpackedSize dist.integrity`. It must equal what the record already read: MIT, no dependency, no install script, unpacked size 718554 B, integrity `sha512-oYWA8/QAr5/Emwl1xL7WCoOqeG3IZfpzEz/OVq1j4Oi9934TQmHiyubClikRf0D/jL3JNiNuz/Lsqx0kXQ02BA==`. Any difference stops S0' before the install.
2. **Install into a scratch folder outside the repo** (`<scratch>/s0prime`, never under the repo: `--no-save` in the repo would replace the shipped core): `npm install --no-save --ignore-scripts @xterm/addon-image@0.9.0`, plus the repo's own `@xterm/xterm@6.0.0` and `@xterm/addon-webgl@0.19.0`, exact, with the same flags, so the page runs the shipped pair.
3. The repo's `package.json` and `package-lock.json` are unchanged: their sha256 before and after go in the record.
4. **The page** is the S0 spike page (not committed) with its base switched to the scratch folder, the copied CSP `<meta>` kept, WebGL on and then again after `webgl.dispose()`. The addon is built with the design's options: `pixelLimit: 6_000_000`, `sixelSizeLimit` and `iipSizeLimit` at 8 MiB, `storageLimit` at twice the terminal's 64 MiB in the addon's unit (the backstop of 11.1 decision 6), `enableSizeReports: true`, `showPlaceholder: true`.

*The items* (letters follow the record's rows):
1. **The package:** it loads on `@xterm/xterm` 6.0.0 with no error (0.9.0 declares no peer, so the range proves nothing, 11.16); the licence; the unpacked and wasm sizes; it loads beside webgl 0.19.0 with no console error and no policy violation; a grep of its `lib/` for `fetch(`, `XMLHttpRequest`, `WebSocket`, `importScripts`, `new Worker(`, `file:`, `eval(`, `new Function`, `import(`, `sendBeacon`, `http`.
2. **(c) IIP:** `File=inline=1;width=10;height=4` over 10x4 cells; `width=100;height=30` in an 80x24 grid (fitted or not, for decision 11); `width=auto` on a 1600x400 picture (fitted to the grid width or not); `width=500px;height=500px` (the drawn size and the growth of `storageUsage`, which AC23 uses); a complete multipart picture (`MultipartFile=`, two `FilePart=`, `FileEnd`) with no veto (drawn or not) and with the veto (must draw nothing).
3. **(d) SIXEL:** the 2x2 sequence of S0 item 5; a SIXEL that paints past its declared raster (`"1;1;10;6` then 200 px wide): clipped or not.
4. **(f) IIP `inline=0`, and `inline` absent:** nothing drawn, no download event, no request, nothing typed.
5. **(g) Other OSC 1337 keys** (`SetMark`, `SetUserVar=`, `CurrentDir=`, `RemoteHost=`, `RequestAttention=`, `ClearScrollback`, `Copy=`, `StealFocus`, an unknown key): nothing drawn, printed or typed; and `ReportCellSize`: the exact reply bytes with no veto, and nothing typed with the veto (the design refuses it, 11.3).
6. **The veto handlers** of 11.1 decision 2, registered after the addon: a `true` for an IIP (single and each multipart form) and for a SIXEL stops the store (`storageUsage` growth 0, no pixel drawn); a `false` lets it draw; **the anchor**: the absolute row is taken inside the handler (`buffer.active.baseY + cursorY` at that moment, or a marker's `line`), never recomputed later, because a picture on the bottom row scrolls the buffer; `getImageAtBufferCell(cursorX, that row)` after the write's callback returns the picture, also for a picture drawn on the last row (decision 13); the canvas's `width × height × 4` against the growth of `storageUsage * 1e6`, and the time of one read on WebGL and on DOM.
7. **`storageLimit` eviction:** the names and units of `storageUsage` and the `storageLimit` setter; five pictures of 1 MiB, then the limit set to 2.5: is it evicted at once, oldest first.
8. **Idle memory:** `performance.memory.usedJSHeapSize` of 16 empty terminals with and without the addon, after GC, and the timers it starts in 3 s.
9. **Size bombs**, each with the options of step 4: IIP 20000x20000 (a valid small PNG, and a header-only one); a 7000x7000 JPEG IIP; a SIXEL whose raster declares 20000x20000; a SIXEL with no raster attributes that paints 20000 px wide and 400 px high (8 Mpx, over the 6 Mpx limit). For each: what draws, and the renderer's peak memory growth (the browser's task manager or `performance.memory`). **Added (11.16):** several SIXELs of 5.9 Mpx each (just under the limit, so each passes the veto) in **one** `term.write`, with the peak read **before** the write's callback, not after; and a JPEG whose `APP1` EXIF thumbnail declares 160x120 while its real SOF declares 60000x60000, sent with the veto (must draw nothing and decode nothing).
10. **Replies:** `CSI > q` and `CSI > 0 q` on 6.0.0 (AC5); which `windowOptions` are on after the addon loads; the reply bytes to `CSI 14 t`, `CSI 16 t`, `CSI 18 t`, the XTSMGRAPHICS read forms `CSI ? 1 ; 1 S` and `CSI ? 2 ; 1 S`, and the set forms `CSI ? 1 ; 3 ; N S` and `CSI ? 2 ; 3 ; W ; H S`. **Added (11.16):** the same `CSI 14/16/18 t` sent to a second terminal with no addon, and to a terminal whose addon was disposed, both built with their own `windowOptions: {}`: both stay silent. A grep of the addon's `lib/` for every `register*Handler` (`registerCsiHandler`, `registerDcsHandler`, `registerEscHandler`, `registerOscHandler`) and for `triggerDataEvent`, so every reply the addon can type is listed and checked against AC28.
11. **The surface:** the names of `getImageAtBufferCell` (absolute `y`, copy on each call), `storageUsage`, `storageLimit`, the constructor-only limits, `showPlaceholder`, and whether `onImageAdded` exists; the layer's element and class under WebGL and the DOM renderer, and after `webgl.dispose()`; what a resize to fewer columns does to a drawn picture.
12. **An unterminated IIP:** `ESC ] 1337;File=inline=1:` and 20 MB of `A`, then `\r\nAFTER`: does the core swallow `AFTER` (it is why the guard cuts at 8 MiB).
13. **The budget escapes (added, 11.16):** (a) a program draws an IIP and prints a space over its top-left cell in the same write; (b) in the alternate buffer, a program draws an IIP and sends `CSI S`. For each: does `getImageAtBufferCell` at the anchor still return the picture, and does `storageUsage` keep its bytes (expected yes: the case `fitBudget`'s `max` covers).

*Pass condition.*
- **Must hold**, under WebGL and DOM alike:
  - item 1: it loads on 6.0.0 with no error; MIT; no install script and no dependency; the grep finds no network, `eval`, `new Function` or dynamic `import(` path; no policy violation under the copied CSP; the metadata equals step 1;
  - item 2's first case and item 3's first case draw;
  - item 4 saves, offers and types nothing;
  - item 5: nothing drawn or printed for the other keys, and nothing typed for `ReportCellSize` with the veto;
  - item 6: a `true` stops the store for the IIP, each multipart form and the SIXEL, and the anchor returns the picture (the bytes comparison and the read time are recorded, not judged);
  - item 9: nothing is drawn for any bomb over 6 Mpx, and no such bomb grows the renderer by more than 64 MiB at its peak (the EXIF-thumbnail JPEG counts here only if the spike page carries a segment walk; otherwise it is recorded, and `termImages.check.ts` proves the walk);
  - item 10: no reply names another terminal product (AC5); every reply is numbers only (AC28); the second terminal and the disposed one stay silent; the grep lists no reply path outside AC28's forms.
- **Record only** (it sets names and choices, not the verdict): item 2's fit cases (decision 11 and AC8), the `px` size (AC23's check), item 3's overshoot, item 7 (decision 6's way of evicting), item 8 (eager or lazy loading), item 9's several-SIXEL peak (if one write peaks above 192 MiB, the architect adds a per-write SIXEL cap before G), item 11 (the names F2 and QA use), item 12, item 13 (it confirms the case the `max` charge covers).
- **On a pass**, the EM tells the PM, in Vietnamese: the exact version `0.9.0`, the licence, the unpacked and wasm sizes and the integrity; that Claude Code's pictures will not show; whether an inline image larger than the grid is refused (AC8, 11.13); that Windows will likely show nothing (11.12 item 2). The PM's word on the exact version opens step G.
- **On a fail:**
  - of item 1: the step stops until the security reviewer and the PM decide;
  - of item 4, or of item 6 for IIP: the IIP part is not built; of item 6 for SIXEL: the SIXEL part is not built; the EM tells the PM;
  - of item 9: the protocol of the failing bomb is not built until the design adds a check for it in the veto handler (the architect writes it here), and the EM tells the PM;
  - of item 5 or 10 (a reply that is not numbers, names a product, or comes from a terminal with no addon): the architect adds a filter on `onData` for that one reply before G, and the EM tells the PM.

**S0' result (2026-12-18, record in `docs/ui-sandbox/`):** FAIL on items 2, 9 and 10 as written; the IIP draw, the veto, the anchor, `inline=0`, the other keys and the APC cases pass under WebGL and DOM. Settled in 11.17: item 9 by dropping SIXEL (PM); item 2 by requiring `size=` (AC2b); item 10 by `enableSizeReports: false` and the AC28 form.

**Step S0'': the last check before G (frontend-engineer, on the S0' page and scratch install, outside the repo; added 2026-12-18, 11.17).** It needs a real browser and the addon, so it cannot be a `.check.ts`; it is short, and it is the first sub-step of F1, run before G is asked of the PM. The addon is built with the final options: `sixelSupport: false`, `enableSizeReports: false`, `pixelLimit: 6_000_000`, `iipSizeLimit: 8_388_608`, `storageLimit: 134.217728`, `showPlaceholder: true`, each terminal with its own `windowOptions: {}`.
1. **SIXEL off:** the 2x2 SIXEL, the unsized 20000 px wide SIXEL of 67 bands, and ten 5.9 Mpx SIXELs in one write: drawn pixels, `storageUsage`, and the renderer's peak growth read before the write's callback.
2. **Replies:** `CSI c`, `CSI 0 c`, `CSI > c`, `CSI 14 t`, `CSI 16 t`, `CSI 18 t`, `CSI ? 1 ; 1 S`, `CSI ? 2 ; 1 S`, `CSI ? 1 ; 3 ; 256 S`, `CSI ? 2 ; 3 ; 800 ; 600 S`: the exact bytes, in a terminal with the addon, a second one with no addon, and the first after `addon.dispose()`.
3. **`size=`:** the AC2 sequence with the exact `size=`, with none, with one byte less and one more: drawn or not, with and without the veto.
4. **A `px` width wider than the pane:** `width=2000px` in an 80-column grid: fitted, or drawn past the grid.
5. **The other types through IIP:** a small GIF (2 frames, AC26) and a small WebP, each with its exact `size=`: drawn or not.
6. **An undecodable body:** a PNG with a valid IHDR and a truncated body, exact `size=`: drawn or not, and the page error it raises. Also: for a drawn picture and for case (a) of S0' item 13, whether `extractTileAtBufferCell` at the anchor returns `undefined` exactly when `getImageAtBufferCell` does (the cheap liveness probe).

*Pass condition.* Must hold, under WebGL and DOM: item 1 draws nothing, adds 0 to `storageUsage`, and its peak renderer growth exceeds that of the same write with no addon loaded by at most 8 MiB (S0' saw 0 to 6 MB of noise on writes that did nothing); item 2: no `CSI 14/16/18 t` answer in any of the three terminals, and every reply matches AC28's form. Record only: whether DA1 still carries the `4` (decides `da1Reply`, 11.1 decision 9), item 3 (expected as S0': only the exact `size=` draws), item 4 (decides the `px` rule of decision 11), item 5 (the veto passes only the types that draw; if GIF does not, AC26 goes to the PM), item 6 (the page error the handler of decision 7 must swallow).
*On a fail* of item 1: G waits; the architect bounds the DCS in the guard (drop every DCS `q` before `term.write`) and the EM tells the PM. Of item 2's size reports: G waits; the architect adds the reset on dispose (11.1 decision 9, option i). *On a pass*, the EM asks the PM for his word on `0.9.0` exact (step G).

### 11.3 The grammar (revised for S1, S2, S3, S5 and C12)

**Who reads what.**
- In the page:
  - the core's own parser classifies every OSC and DCS, and the veto handler acts on IIP (11.1 decision 2); a SIXEL DCS has no handler (`sixelSupport: false`) and the core ignores it;
  - `PictureGuard` counts the length of every string sequence and turns the replay mark into text; nothing else (fallback, 11.15).
- In the host, `PictureFilter` follows the same core rules as a state machine over characters.
- **Shared fixtures:** `src-tauri/src/host/picture_fixtures.json` (C12). Its cases are each `{ name, input, host_kept, page_out }`:
  - the terminators;
  - the C1 forms;
  - an OSC id with leading zeros;
  - control characters inside an OSC;
  - DCS parameters with `:`;
  - an APC query and an APC picture;
  - placeholders;
  - Vietnamese text with "Ở" and "ở" (S5).
  The Rust tests read it with `include_str!`, and `termImages.check.ts` reads it with `readFileSync`. The 8 MiB cases are made by code, not stored.
  - **Who writes it:** R1 writes the file from this section. Its `page_out` column is the frontend's contract, so F1 reads it before R1 commits, and a disagreement comes back to the architect, who settles it in this section.
  - **The `page_out` column after the fallback (settled here):** the guard changes nothing below 8 MiB except the replay mark. So `page_out` equals `input` in every row, except the row "the replay mark is dropped like any APC", whose `page_out` stays `"ab"` (with a `notKept` notice). The built file still holds the kitty plan's values in every kitty and placeholder row (`null` in most; `"ab"` or `"z"` in the kitty query, the chunked query, `t=f` and `o=z` rows). R2 rewrites that column (the `ReportCellSize` row 11.16 added is dropped in 11.17: 0.9.0 has no such reply, and the `SetMark` row already shows an OSC 1337 that is not a picture). No Rust test reads `page_out` (`grep page_out src-tauri/src` finds no `.rs` file), and the R1 tests that loop over the rows assert `host_kept`, which the new row satisfies by R1's existing OSC 1337 rule; R2 runs `--lib replay` to show it.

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
- **A character from `U+00A0` on** ends an APC, SOS or PM, and a DCS still before its final byte: the core's table has no row for it there, so the parser leaves the string and the character is text (added 11.18; F1's guard and R1's host filter, `host/replay.rs:185` and `:444`, both do this).

Nothing else ends a string. So the core alone swallows a picture with no end up to the next `ESC`. That is why both sides cut at 8 MiB.

**How the core classifies** (`lib/xterm.mjs.map`: `OscParser`, the `DCS_*` rows), which both the veto handlers (by construction) and the host filter (by copy) follow:
- **OSC:**
  - the id is the digits before the first `;`, read as a number, so leading zeros do not matter;
  - a character that is not a digit before the `;` makes the core drop the whole OSC;
  - inside an OSC, the control characters `0x00` to `0x17`, `0x19` and `0x1C` to `0x1F` are ignored, not ended on.
- **DCS:**
  - the parameters are `0x30` to `0x3B` (digits, `:` and `;`); control characters among them are ignored;
  - a `<`, `=`, `>` or `?` among them makes the core ignore the whole DCS;
  - intermediates are `0x20` to `0x2F`, and the final is `0x40` to `0x7E`.
- **SIXEL** is a DCS with final `q` and no intermediate. `$q` and `+q` are queries, already in `strip_queries`.

**Every string sequence**, a picture or not, is counted from its introducer to its terminator. In the page the count is in UTF-16 units (JS `length`, the unit of the core's 10 000 000 limit, 11.1 decision 2); in the host it is in Rust `char`s, which only decides where the host stops dropping. At 8 MiB (8 388 608 units) it is cut:
- **the page** writes `CAN` (which makes the core abort it), then once the line "[ảnh vượt giới hạn: không hiện]" (11.1 decision 9), and passes the rest through as text (AC25);
- **the host** stops dropping and keeps the rest as text in the ring.

**What the host drops** (everything else is kept as it comes):
- **APC, SOS and PM:** from the introducer on. The core ignores all three; kitty is an APC.
- **OSC with the id 1337,** whatever its payload. The core shows nothing for it, and the addon's IIP is the only reader.
- **DCS SIXEL** (final `q`, no intermediate).
- **A DCS the core ignores** (a `<`, `=`, `>` or `?` among its parameters).
- **An OSC or DCS whose head is longer than 256 characters** before the id's `;` or the final byte. This fails closed: zero padding or long parameters can no longer carry a picture past the filter (S1).
- **The head is held, at most 256 characters,** until the id or the final decides. Then the head and the rest are either dropped, or put into the ring with the rest kept as it comes.
- The memory is O(1): a state, a character counter, a head of at most 256 characters, and, for a kitty APC, its keys up to `;` (at most 256 characters, read only for `picture_at`, 11.1 decision 5).
- **Characters, not bytes:** C1 forms are the code points `U+0080` to `U+009F` (in UTF-8, `C2 80` to `C2 9F`). A bare `0x9E` byte inside "Ở" is never seen as one (S5).
- U+10EEEE plus at most 3 following combining marks become one space.
- `strip_queries` gains `CSI ? … S` (11.1 decision 9).

**What the guard does with a kitty APC: nothing beyond the 8 MiB count (fallback, 11.15).** The core ignores it. The rules below were written for the kitty plan, are **not built**, and are kept for a later step with a kitty-capable addon (the spike record adds one: an empty final chunk does not free a pending transmission, so the guard would have to hold the chunks itself).

Kitty rules (not built):
1. **Switch off:** drop it, and show "[ảnh: đang tắt]" (AC35).
2. **Parse the keys strictly (S3).** Every command is refused **silently** (no line: it is malformed, not too big) when:
   - a key is repeated;
   - a key is not on the allow-list (`a`, `f`, `t`, `s`, `v`, `i`, `p`, `c`, `r`, `m`, `q`, `U`, `x`, `y`, `w`, `h`, `X`, `Y`, `z`, `C`, `d`);
   - a number is not 1 to 10 digits;
   - `o` is present (`o=z` hides the PNG header and is a zlib bomb).
   **The first chunk of a transmission** (`a` absent, `T` or `t`, with a payload) is also refused silently when:
   - `f` is not 100 (PNG). An absent `f` means 32, raw pixels, and is refused too;
   - `t` is not `d` (AC27). An absent `t` means `d`.
   A placement (`a=p`) and a delete (`a=d`) carry no `f` and no `t` and pass these rules. A query (`a=q`) is dropped (11.1 decision 9).
3. **One transmission in flight per terminal (S2).**
   - A chunk with `m=1` starts or continues the transmission. A continuation chunk carries only `m` (and `q`); any other key on it is refused.
   - A continuation with no transmission in flight is dropped.
   - The chunks of one transmission count together. Past 8 MiB the transmission is dropped and the AC22 line shows once.
   - A new transmission while one is in flight drops the old one.
   - **Dropping frees the addon's part.** The guard forwards chunks as they come, so the addon holds the chunks already passed. To drop the transmission, the guard writes an empty final chunk `ESC _ G m=0,q=2 ; ESC \`. That ends the transmission in the addon with a broken PNG, which it refuses and frees. Spike item 6 checks that it frees. If it does not, the guard instead holds a transmission's chunks itself and forwards them only when the last one has come.
   - **Worst case outside the budget:** 8 MiB of pending chunks per terminal, 16 × 8 MiB = 128 MiB for 16 panes, in the addon or the guard (11.12).
4. **Declared size over 6 000 000 px:** drop the command, show the AC22 line, and drop the rest of its transmission. Both kitty `s`×`v` **and** the PNG IHDR in the first 48 decoded bytes of the first chunk are checked. A PNG with no IHDR there is refused silently.
5. **Rebuild.** Write a new command holding only the allowed keys in a fixed order, with `q=2` (unless step 0b shows a reply is needed, 11.1 decision 9). When `U` is not 1, `c` and `r` are scaled to the grid (11.1 decision 11). The payload is passed unchanged.

**The veto handlers** (11.1 decision 2) decide, with the whole payload. Each verdict is `"pass"` (return `false`: the addon may draw it) or a refusal (return `true`), silent (`"refuse"`) or with a line (a `Notice`). **There is no `"ignore"` any more (11.16):** a `false` hands the sequence to the addon, so only a strict pass returns it, and a throw returns `true`.
- **IIP:**
  - **`"pass"` only when all hold:** the payload is `File=` + `key=value` pairs separated by `;` (keys from `name`, `size`, `width`, `height`, `preserveAspectRatio`, `inline`; each at most once; values with no control character), then `:` and base64; `inline=1`; **`size=` present, digits only, equal to the decoded byte count** (computed from the base64 length and its `=` padding, with no decode; 0.9.0 draws nothing without it, S0') and at most `IIP_BYTES_MAX` = 7 000 000 decoded bytes (11.20); the decoded bytes are PNG, JPEG or GIF by `imageSize` (decision 7: JPEG walked segment by segment; WebP is refused, the addon does not draw it, S0'' item 5; it decodes only as many base64 characters as the walk needs, at most the whole payload, since an `APP1` can be 64 KB) with **fewer than** 6 000 000 px (the addon's own `w * h < pixelLimit`), and the size the addon will draw (F1's port of its `_resize`) is no wider than the pane, no taller than `TALL_PANES` (4) panes, and also under 6 000 000 px (0.9.0 does not fit a larger request, 11.1 decision 11); each value at most 1024 characters (the addon's field cap); `name`, when present, is well-formed base64, whatever it decodes to (a path, a URL or a NUL passes: nothing reads it, 11.19); as built in 11.18 (b);
  - **refused with the AC2b line** "[ảnh không hiện: thiếu kích thước tệp]": an otherwise valid `File=` … `inline=1` picture whose `size=` is missing or differs from the decoded count. **Why a line, not silence:** the addon would draw nothing anyway, and without a line the owner cannot tell a program that omits `size=` from a terminal that cannot draw. **Why not add `size=` for the program:** the veto cannot rewrite a payload, and the guard would have to buffer every OSC 1337 up to 8 MiB and rebuild its header, a second parser of the kind S1 removed. A later step may do it if common programs omit `size=` (not verified which do; 11.13);
  - **refused with the AC22 line:** a known type of 6 000 000 px or more; a drawn width over the pane's, in cells, `px` or `%`; a drawn height over `TALL_PANES * rows * cellHeight` (reason `too-tall`: the addon does one `lineFeed()` per row in `ImageStorage.addImage`, so the 160-byte `width=1px;height=374999;preserveAspectRatio=0`, under 6 Mpx, would push the whole scrollback away; `auto` sizes always fit one pane);
  - **refused silently:** everything else: shell-integration keys (`CurrentDir=`, `SetMark`, `SetUserVar=`, …), the multipart forms (0.9.0 has no multipart code, S0'; refused anyway), `inline=0`, an unknown type, a JPEG with no SOF, a `name` that is not well-formed base64, a malformed payload.
- **SIXEL:** no handler (11.17). The earlier rule, refused by its raster attributes, is not built.
- **Switch off:** no addon is loaded, and the handler stays registered. A sequence that would pass is refused with the AC35 line; everything else is refused silently. **Switch on again (11.18 c 1):** the new addon's OSC 1337 handler is newer than the veto, so it would run first; the veto is disposed and registered again after every `loadAddon`, like the `CSI ? … S` handler.

**Where the count of pictures comes from (S4).** Each picture is counted when it completes:
- the handler counts each IIP it `"pass"`es (no kitty and no SIXEL count).
Each count is one entry of the `pictures` registry (11.1 decision 6), with its anchor (decision 13), so a write that carries 200 tiny pictures makes 200 entries. An entry's `bytes` is its canvas read once at its anchor after the write, charged at least `MIN_CHARGE`; liveness follows its anchor, as 11.1 decision 6 says.

**The replay mark** `REPLAY_MARK` is replaced by the line "[ảnh: không giữ lại khi nối lại]". The guard also tracks a CSI (11.19): when the mark comes inside an open CSI or string, its dropped `ESC` is replaced by `ESC \` as for any string, so `ESC[1<mark>mhello` shows `mhello`, as the core would without the mark. The mark is compared one UTF-16 unit at a time, so a long input that looks like its start costs linear time (`termImages.check.ts` bounds it at 10 s).

**Placeholders:** no rule in the page (fallback, 11.1 decision 5).

**How a line is shown:** 11.1 decision 9 (normal buffer: written; alternate buffer: an overlay tile).

### 11.4 Contracts

0. **`save_clipboard_image`** (changed, `state.rs`; same signature): refuses a body over 50 MiB with `tr("Ảnh quá lớn", "The picture is too large")`, creates the folder `0700` on Unix, and `clean_paste_dir(&AppHandle)` runs once at start (11.1 decision 8).
1. **Tauri command `save_picture`** (new, `state.rs`).
   ```rust
   #[tauri::command(async)]
   pub fn save_picture(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<bool, String>
   ```
   - **The body** is raw PNG bytes, as `save_clipboard_image` takes its body.
   - **A body that is not PNG** (the 8-byte PNG signature) is refused with `tr("Ảnh không phải PNG", "The picture is not a PNG")`, before any dialog opens.
   - **The dialog** is `app.dialog().file().add_filter("PNG", &["png"]).set_file_name("anh.png").blocking_save_file()`. It is `async`, so it never blocks the main thread.
   - **Results:** `Ok(false)` on Cancel, which writes nothing. `Ok(true)` after the write, which goes through a new sibling temp file in the chosen folder and a rename (as built, 11.18 a). A write error comes back as `Err(e.to_string())`, plain text, not translated. A body over 50 MiB: `Err` "Ảnh quá lớn"; no raw body: `Err` "Thiếu dữ liệu ảnh"; both before any dialog.
   - **TS:** `invoke<boolean>("save_picture", pngBytes)`.
   - **Mock (QA):** records the call and returns `true`.
   - Registered in `lib.rs` beside `save_clipboard_image`.
2. **Config key `terminalImages: boolean`, default `true`.**
   - `config.rs`: `ConfigFile.terminal_images` with `#[serde(default = "default_true")]`, `LoadedConfig.terminal_images`, and the default config.
   - TS: `LoadedConfig.terminalImages` in `src/types.ts`.
   - Saved by `save_config` with `{ patch: { terminalImages } }`.
   - `App.applyConfig` calls `setImagesOn(config.terminalImages)`.
   - Mock: `load_config` answers `terminalImages: state.terminalImages ?? true`.
3. **The variable: not built (fallback, 11.15).** `claude_launch` keeps its signature; no tab gets `CLAUDE_CODE_FORCE_TERMINAL_IMAGES` (AC37).
4. **The replay mark:** `REPLAY_MARK = "\u001b_iketerm;pictures-not-kept\u001b\\"`, the same text as a Rust `pub const` in `host/replay.rs` and an exported `const` in `termImages.ts`. Each side has a test that asserts the literal.
5. **The `termImages.ts` exports**, pure, with no Tauri and no `tr` import. **As built, 11.18 (b) is the contract and wins over the lines below** (the `Grid` type has four required fields; `iipCheck` returns a `Check`; the texts are exported as `NOTICE_TEXT` and `PASTE_TEXT`; there is no `DA1_REPLY`):
   - **Limits:** `PIXEL_LIMIT = 6_000_000`, `TERMINAL_BYTES = 64 * 1024 * 1024`, `APP_BYTES = 192 * 1024 * 1024`, `SEQUENCE_LIMIT = 8 * 1024 * 1024`, `PASTED_MAX = { cols: 20, rows: 6 }`, `REPLAY_MARK`.
   - **The guard:** `class PictureGuard { feed(text: string): { out: string; notices: Notice[] } }`, where `type Notice = "tooBig" | "off" | "notKept" | "noSize"` (`"noSize"` is raised by the veto, AC2b) (the guard itself raises only `"tooBig"` for the 8 MiB cut and `"notKept"` for the mark; it needs no option after the fallback). The guard returns notices; `TerminalView` shows them as 11.1 decision 9 says, with the texts through `tr`.
   - **The veto helper**, called by the handler: `iipVerdict(payload: string, grid: Grid, on: boolean): Verdict`, with `Grid = { cols; rows; cellWidth; cellHeight }`, all required (11.18 b), (`sixelVerdict` is dropped with SIXEL, 11.17), where `type Verdict = "pass" | "refuse" | Notice` (`"refuse"` is silent; a `Notice` refuses and names the line). The handlers return `verdict !== "pass"`, inside a `try` whose `catch` returns `true` (11.16).
   - **Helpers** (`kittyReply` and `stripPlaceholders` are dropped by the fallback):
     - `imageSize(bytes: Uint8Array, mime?: string): { width: number; height: number } | null`;
     - `USAGE_UNIT = 1e6` (bytes per unit of `storageUsage` and `storageLimit`; confirmed by S0');
     - no `DA1_REPLY`: S0'' showed DA1 does not claim SIXEL (11.18 c);
     - `fitBudget(terminals: { tab: string; usage: number; pictures: { at: number; source: "program" | "pasted"; bytes: number }[] }[]): { evict: { tab: string; at: number }[]; limits: { tab: string; bytes: number }[] }`, where `usage` is `storageUsage × USAGE_UNIT`; it returns the listed pictures to evict, in order, and, for a terminal whose usage is above its list, the `storageLimit` (in bytes) to set so the addon drops the unlisted ones (11.1 decision 6).
   - **Limits** also include `MAX_PICTURES = 256`, `MIN_CHARGE = 64 * 1024` and `PASTE_FILE_MAX = 50 * 1024 * 1024`.
6. **The test hook (T8)**, set only when `import.meta.env.DEV`. e2e runs on the Vite dev server (`playwright.config.ts:24`), and a built app has no hook.
   ```ts
   window.__ikeTermImages = { held(tab?: string): HeldPicture[]; total(tab?: string): number; addon(tab?: string): { pictures: number; usage: number } };
   // addon(): the addon's own picture count (through the accessor of 11.22) and its storageUsage, for tests (11.22)
   type HeldPicture = { tab: string; source: "program" | "pasted"; cols: number; rows: number; bytes: number; sha256: string | null };
   ```
   - `held()` reads the `pictures` registry of 11.1 decision 6, oldest first. Its `bytes` is the decoded size: `width * height * 4` of the bitmap for a pasted picture, and of the drawn canvas for a program's.
   - `total` is the sum `fitBudget` reads: per terminal `max(program entries' charges, storageUsage × USAGE_UNIT)`, plus the pasted bytes (C4, 11.1 decision 6).
   - `sha256` is lowercase hex for a pasted picture, and `null` for a program's.
   - A program picture's `cols` and `rows` are its drawn size in cells, rounded up, not cut to the grid (11.1 decision 13, 11.20), and are `0` for a picture no longer in the buffer.
   - QA asserts against `64 * 1024 * 1024` and `192 * 1024 * 1024`.
   - **The mock is the host.** e2e has no real host, so the AC31 test emits the replay as the new host sends it: the text with the picture taken out, then `REPLAY_MARK`. Whether the host really sends that is the Rust tests' job (AC30 to AC32b).
7. **New texts** (Vietnamese in code, English in `en.ts`, ikeTerm's own words): those of D6, plus:
   - "[ảnh dán vượt giới hạn: chỉ dán đường dẫn]" (AC48, in the strip);
   - "[ảnh không hiện: thiếu kích thước tệp]" (AC2b);
   - "Ẩn ảnh đã dán";
   - "Mở ảnh đã dán {n}";
   - "Ảnh trước";
   - "Ảnh sau";
   - "Đã chép ảnh.";
   - "Đã lưu ảnh.";
   - "Không chép được ảnh: {error}";
   - "Không lưu được ảnh: {error}";
   - "Ảnh đã bỏ để giữ bộ nhớ" (the `aria-label` of an evicted tile);
   - "[ảnh cũ đã bỏ để giữ bộ nhớ]" (the eviction notice tile, AC51; a `tr` literal in `TerminalView.tsx`, not in the lib, 11.18 c);
   - "Ảnh dán quá lớn (trên 50 MB): không dán" (the paste cap, 11.1 decision 7);
   - "Đóng thông báo" (the X of a notice tile);
   - the switch's description "Ảnh do chương trình vẽ ra và ảnh bạn dán." (the fallback drops the sentence about new Claude tabs: no tab is told anything);
   - the shortcut row "Mở ảnh mới nhất trong terminal".

### 11.5 Changes by file

- **`src-tauri/src/host/picture_fixtures.json`** (new): the shared fixtures (11.3, C12).
- **`src-tauri/src/host/replay.rs`:**
  - `PictureFilter` (11.3) and `REPLAY_MARK`;
  - `strip_queries` gains `CSI ? … S`;
  - the module comment gains its third job;
  - unit tests, reading the fixtures with `include_str!`.
- **`src-tauri/src/host/session.rs`:**
  - `Inner.pictures` and `Inner.picture_at`, and `Sub.catching_up`;
  - the seam functions `store` and `replay` (11.1 decision 5), and `push_output` and `attach` calling them;
  - the final flush in `read_loop` goes through `push_output` as before;
  - the seam tests in its `mod tests`.
- **`src-tauri/src/host/tests.rs`:** only the PTY test of AC29 and AC33, printing a fixture file with no line feed (`cat` on Unix; `[Console]::Out.Write([IO.File]::ReadAllText(...))` in PowerShell on Windows), never a 3 MB argument (C5).
- R1's four host files above are **built** (working tree, uncommitted) and stay as they are after the fallback (11.1 decision 5).
- **`src-tauri/src/pty.rs`: not changed (fallback).** AC36b's existing test stands; AC37 is a grep.
- **`src-tauri/src/config.rs`:** the key (11.4 item 2), and its default in the config test. The page reads it; no Rust code path uses it.
- **`src-tauri/src/state.rs`:** `save_picture`; `save_clipboard_image`'s cap and folder mode; `clean_paste_dir`; their unit tests.
- **`src-tauri/src/lib.rs`:** registers `save_picture`; calls `clean_paste_dir` once in the setup.
- **`src/lib/termImages.ts` and `termImages.check.ts`** (new): 11.4 item 5; the check reads the shared fixtures.
- **`src/lib/terminals.ts`:** the `images` and `pictures` registries, `imagesOn()` and `setImagesOn()`. `tail` is not changed.
- **`src/lib/stackTrace.ts`, `src/lib/fileLinks.ts`: not changed** (fallback: no `stripPlaceholders`).
- **`src/components/TerminalView.tsx`:**
  - the outer `div` gains `relative` (`:343`);
  - `new Terminal` (`:92`) gets its own `windowOptions: {}` (11.1 decision 9);
  - loads `@xterm/addon-image` 0.9.0 when the switch is on, with `sixelSupport: false`, `enableSizeReports: false`, `pixelLimit: 6_000_000`, `iipSizeLimit: IIP_BYTES_MAX` (7 000 000 decoded bytes, 11.20), `storageLimit: 2 * TERMINAL_BYTES / USAGE_UNIT` (the backstop of 11.1 decision 6) and `showPlaceholder: true` (names confirmed by S0'); then registers the one IIP veto handler, which records each passed picture's anchor; turning the switch off disposes the addon and releases every held picture (AC35, 11.20);
  - the guard on the listener;
  - no change to the copy paths or to `onData`; no DA1 handler; the `CSI ? … S` blocking handler after each `loadAddon` (11.1 decision 9, 11.18 c);
  - no `unhandledrejection` listener (11.20); the picture work itself lives in `src/components/terminalPictures.ts` (below);
  - the click and the ⌘⇧O key;
  - the paste: the 50 MiB check, save, then path (as today), then header, decode, hash, registry and `fitBudget`;
  - `term.write(data, callback)` to record program pictures, then `fitBudget`;
  - the clean-up;
  - the DEV hook.
- **`src/App.tsx`:** `applyConfig` calls `setImagesOn`. `openAsk` is not changed.
- **`src/components/PictureView.tsx`** (new): the larger view, **shared with Chat** (11.18 c: Chat's inline zoom at `Chat.tsx:243-247` moves onto it; this replaces "`Chat.tsx` is not changed").
  - It keeps the Chat zoom's behaviour: 70% black backdrop, Esc, a click outside closes it.
  - It is built from `ui/dialog`, so focus is trapped and goes back to the terminal (AC9).
  - It draws the picture on a `<canvas>` from the bitmap or the addon's canvas; no `<img>`, no `blob:` URL.
  - It has `Button` "Chép ảnh" (`Copy` icon), "Lưu ảnh…" (`Download`), "Ảnh trước"/"Ảnh sau" (`ChevronLeft`/`ChevronRight`), and, when the tab has pasted pictures, "Ẩn ảnh đã dán". Left and Right work too.
  - Its `alt` and `aria-label` are `tr("Ảnh")` only (AC13).
- **`src/components/Chat.tsx`:** its zoom uses `PictureView`; its picture add uses the shared 50 MiB helper of `src/lib/paste.ts` (11.18 d).
- **`src/components/ui/dialog.tsx`:** `DialogContent` gains an optional `overlayClassName` passed to its `DialogOverlay` (11.18 c).
- **`src/lib/paste.ts`:** the shared helper `saveClipboardImage` (11.18 d).
- **`src/components/terminalPictures.ts`** (new, F2; built as `terminalImages.ts` and renamed): class `TerminalImages`, one per terminal, which `TerminalView` owns. It holds the guard (`filter`, `flush`, `write`), the addon's load and unload with the switch, the veto and `CSI ? … S` handlers registered again after each load, the live `grid()`, the anchors and the reconcile, `runBudget` over all terminals, the pasted pictures, the strip's state and notices, the hit test, and the DEV hook (11.20).
- **`src/components/PictureOverlay.tsx`** (new): the strip and the notice tiles of 11.1 decision 4.
- **Settings:** the switch "Hiện ảnh trong terminal" goes in `src/components/settings/ConfigSections.tsx`, beside fullscreen. The setting is wired through `form.ts`, `SettingsPage.tsx` and `src/types.ts`.
- **`src/components/settings/Prefs.tsx`:** the shortcut row.
- **`src/lib/en.ts`:** the English of every new text.
- **`e2e/terminal-images.spec.ts` and `e2e/fixtures/terminal-images.ts`** (new):
  - the IIP sequences of S0' items 2, 4, 5 and 9 as builders (each with its exact `size=` unless the test is about `size=`), a 2-frame GIF, the hostile forms, the two SIXELs of the AC3 guard, and the kitty `t=f|t=t|t=s` forms of AC27 (sent only to show that nothing happens);
  - the AC18 test in its own `test.describe` with the software WebGL of `e2e/webgl.spec.ts:5`.
- **`e2e/mock.ts`:** `terminalImages` in `load_config` (`:766`), `save_picture`, and a spy on `navigator.clipboard.write`.
- **`e2e/design-frame.ts`** (`:40`): before the body is cloned, each `<canvas>` is replaced in the clone by an `<img>` holding its `toDataURL()`, so a frame keeps the pictures of J2 and J3 (C10).
- **`e2e/capture-design-terminal.spec.ts` and `e2e/capture-design-settings.spec.ts`:** captures of the new frames (11.6 E2).
- **Not changed:**
  - `tauri.conf.json` (AC39): `script-src 'wasm-unsafe-eval'`, `img-src blob:`, `worker-src blob:` and `connect-src` with no outside host are there already;
  - `ring.rs`, `host_proto/*`, `pty_host.rs`, `pty.rs`;
  - `stackTrace.ts`, `fileLinks.ts` and their checks;
  - `Cargo.toml` and `Cargo.lock` (AC34).

### 11.6 Task split (serial where files overlap: one rust-engineer with one cargo at a time, one frontend-engineer)

| Step | Owner | Files | Covers | Tier | Security | After |
| ---- | ----- | ----- | ------ | ---- | -------- | ----- |
| S0 spike | frontend-engineer | `docs/ui-sandbox/2026-12-18-terminal-images-spike.html` (not committed; granted by the EM) | T1, T6, the record of 11.2 | critical | yes | **done 2026-12-18: failed** (record in `docs/ui-sandbox/`) |
| S0b capture | EM (manual) | scratch only | T2 | — | no | **dropped** by the fallback |
| S0' spike on 0.9.0 | frontend-engineer | the same spike page (not committed), a scratch folder **outside the repo**, and the record `docs/ui-sandbox/2026-12-18-terminal-images-spike-record.md` (a new section; granted by the EM) | 11.2 S0' items 1 to 13: the facts F1, F2 and Q1 build on | critical | yes (reads the package's code; size bombs) | **done 2026-12-18**: FAIL on items 2, 9, 10, settled in 11.17 |
| S0'' final options | frontend-engineer | the same spike page and scratch install (not committed); a new section of the spike record (granted by the EM) | 11.2 S0'' items 1 to 4: `sixelSupport: false` draws and allocates nothing; no size report with `enableSizeReports: false`; DA1; `size=`; a `px` width | critical | yes (size bombs, replies) | **done 2026-12-18: PASS** (record, section S0''; read in 11.18) |
| P0 preview | EM | `docs/ui-sandbox/2026-12-19-terminal-images.html`, its row in `docs/ui-sandbox/README.md` | D8: larger view, strip, notice tiles (with the AC2b line), the switch row (no kitty, SIXEL or Claude picture in it) | — | no | **done 2026-12-19**; its choices accepted with the changes of 11.18 (e) |
| R1 host | rust-engineer | `host/picture_fixtures.json` (new), `host/replay.rs`, `host/session.rs`, `host/tests.rs` | AC29, AC30, AC30b, AC31 (host), AC32, AC32b, AC33 | critical | yes (untrusted bytes, ring, replay) | **pushed** (`087d7c59`) |
| R2 save, setting, fixtures | rust-engineer | `config.rs`, `state.rs`, `lib.rs` (**not `pty.rs`**); in `host/picture_fixtures.json` only the `page_out` column (11.3; the `ReportCellSize` row of 11.16 is dropped: 0.9.0 has no such reply) | AC12 (`save_picture`), D11's 50 MiB cap, the folder mode `0700` and the start clean-up (S12), the `terminalImages` key (AC35); the page's fixture contract | standard | yes (file write, save dialog) | **pushed** (`ad5dec53`); contract as built in 11.18 (a) |
| G gate | EM, then the PM | `package.json` (the dependency line `"@xterm/addon-image": "0.9.0"`, exact) and `package-lock.json` | Q2 version | — | yes (dependency) | **S0'' passed and the PM approved `0.9.0` exact (2026-12-19); installed in the working tree** (the dependency line is in `package.json`). Not committed alone: the EM stages the dependency hunk by patch, with the lock file, in F2's commit (11.18 h). The EM checks that the lock's integrity equals S0' step 1, that the lock diff adds only the addon's entry, and that `@xterm/xterm` stays `6.0.0` |
| F1 pure lib | frontend-engineer | `src/lib/termImages.ts`, `src/lib/termImages.check.ts` (the EM adds its `check` entry to `package.json` in F1's commit, by patch, 11.18 h) | the guard (8 MiB cut in UTF-16 units and the mark only), the strict IIP verdict (`size=`, the grid, multipart and everything unknown refused), `imageSize` (JPEG segment walk), `fitBudget` (`max` charge, the `storageLimit` it returns); behind AC2b, AC8, AC13, AC22 to AC25, AC27, AC28, AC31 (page), AC35, AC48, AC50, AC51 | critical | yes (parser of untrusted bytes) | **built and reviewed twice, not committed**; exports as built in 11.18 (b); the EM commits it next |
| F2 terminal and UI | frontend-engineer | `src/components/TerminalView.tsx`, `src/components/terminalPictures.ts` (new, 11.20), `src/components/PictureView.tsx`, `src/components/PictureOverlay.tsx`, `src/components/Chat.tsx`, `src/components/ui/dialog.tsx` (one optional prop), `src/lib/paste.ts`, `src/lib/terminals.ts`, `src/lib/termImages.check.ts` (only to empty `PENDING_EN`), `src/lib/termImages.ts` (only `addonStore`, 11.22), `src/lib/addonShape.check.ts` (new, 11.22; its `check` entry is the EM's, by patch), `src/components/settings/ConfigSections.tsx`, `form.ts`, `SettingsPage.tsx`, `Prefs.tsx`, `src/types.ts`, `src/App.tsx`, `src/lib/en.ts` | AC2, AC2b, AC3 (the addon built with `sixelSupport: false`), AC5 (no version answer is added), AC7 to AC19, AC21 to AC28, AC35, AC38, AC40, AC43 to AC57; the addon options of 11.5, `windowOptions: {}`, the `CSI ? … S` handler, the Chat 50 MiB check | critical | yes (clipboard, decoding, save) | F1's commit; starts from 11.18 |
| Q1 e2e | qa-engineer | `e2e/terminal-images.spec.ts`, `e2e/fixtures/terminal-images.ts`, `e2e/mock.ts` | every e2e row of 11.9 (no kitty or SIXEL drawing test; kitty forms appear only in AC27 and SIXEL only in the AC3 guard, as "nothing happens"; every IIP builder sends its exact `size=`) | standard | no | starts now, beside F2, from 11.18 and the S0' and S0'' records |
| Q2 capture | qa-engineer | `e2e/design-frame.ts` (the canvas snapshot), `e2e/capture-design-terminal.spec.ts`, `e2e/capture-design-settings.spec.ts`; running them writes the new `docs/design/frames/*.html`, which the EM commits in E2 and nobody edits by hand | the frames of J2, J3 and the switch | standard | no | F2 |
| E1 docs (code commit) | EM | `config.example.json` (`"terminalImages": true`), `README.md` and `README.vi.md` (the key in the "Main keys" line) | — | — | no | R2 |
| E2 docs (flows) | EM | see the list after this table | the FRD | — | no | the code commit; Q2's frames |
| E3 | EM | `HANDOFF.md`; the ticket (the note on the deleted ACs); `PLAN.md` section 6: the PM's answers, the fallback decision, and **the sentence about `CLAUDE_CODE_FORCE_TERMINAL_IMAGES` revised**: ikeTerm sets it on no tab (S13, 11.15); the manual list for the phase QA round | AC11 (macOS, Linux), AC12, AC18b, AC39b, AC41, AC42 (manual); AC34, AC37, AC39 (grep and git diff) | — | no | last |

**What the EM writes in E2, in this order:**

1. **The terminal flows.** `docs/terminal.html` gains `GROUPS` `["J", "Ảnh trong terminal"]` and the flows:
   - J1 "Chương trình vẽ ảnh";
   - J2 "Xem lớn, chép, lưu ảnh";
   - J3 "Ảnh dán";
   - J4 "Giới hạn ảnh";
   - J5 "Nối lại: ảnh không giữ";
   - J6 "Tắt ảnh".
   The test field of each cites the e2e titles of 11.9, **which must already be committed**: `frd.mjs:157` fails a title it cannot find. The titles added in 11.21 go to: J1 (`no terminal exists and no picture is held until load_config answers, then the first picture draws`, `a notice line is never written between a later output line and its newline`), J2 (`a click on a picture that is gone opens nothing and does not open the newest picture`, `a picture opened from the conversation in the Agents drawer does not close the drawer when clicked`), J4 (`the picture key with only notice tiles moves the focus to Ẩn ảnh đã dán and closing the last notice gives it back to the terminal`).
2. **The settings flow.** `docs/settings.html` gains the switch's flow (E6, the `#set-images` switch in the Agent group), citing the AC35 title.
3. Run `node scripts/frd.mjs`, which writes `docs/frd/01-terminal.md` and the Settings FRD between their markers.
4. **The design canvas.** Both pages are in `DONE` (`manifest.js:7`), so every new flow needs a frame or a `NO_UI` row (`design.mjs:178-181`), and a frame file with no row fails too (`:172`):
   - `docs/design/manifest.js` gets `FRAMES` rows for J2, J3 and the Settings switch, from Q2's captures, and the frame files are added: **captured (11.21):** `terminal.picture-view` (J2), `terminal.pasted-pictures` (J3), `settings.terminal-images` (settings E6), with the CSS files `docs/design/frames/css/47431b830a.css` and `9b47fb1ebd.css`;
   - `NO_UI` rows (C10), with these reasons:
     - J1 "a picture inside the terminal canvas, which a frame does not keep";
     - J4 "a line of text in the terminal canvas, not a screen";
     - J5 the same reason;
     - J6 "with the switch off, a line of text in the terminal canvas; the switch itself is framed by the Settings flow".
5. Run `node --experimental-strip-types scripts/design.mjs --flows` to regenerate `docs/design/flows.js`.
6. Run both `--check`s.

**Commit order (C10; revised in 11.18 h, which wins).** Every commit leaves `npm run check` green.
1. **F1:** `termImages.ts`, `termImages.check.ts`, and the `check` entry for it (by patch; H6 is still open).
2. **The code commit (F2's):** F2's code, Q1's and Q2's test files, the G hunk of `package.json` with `package-lock.json` (by patch), and E1. It holds no frame file: the frame files Q2's run writes stay unstaged until E2.
3. **E2:** the flows, both FRDs, the manifest rows, `NO_UI`, the frame files and `flows.js`, in one commit.
2 and 3 may be one commit; 3 never comes before 2:
- flows before the tests make `frd.mjs` red;
- a frame file before its row, a flow before its frame or `NO_UI` row, or a stale `flows.js` makes `design.mjs` red.

**`package.json` (C11).** Line 14 (`check`) is one line, and it already holds H6's uncommitted `node scripts/actions-pinned.mjs`; the working tree also holds the addon's dependency line (G). `git add -p` cannot split one line. So:
- **F1's commit (the `check` entry):** the EM first adds the entry to the working-tree line 14 (it is not there yet), then builds the staged line from HEAD's line 14 plus the one new entry `node --experimental-strip-types src/lib/termImages.check.ts`, as a hand-made patch against HEAD, and applies it with `git apply --cached`. The working tree keeps H6's entry, and the dependency hunk stays unstaged.
- **F2's commit (G):** the EM stages only the dependency hunk: `git diff -U0 package.json > <scratch>/g.diff`, delete every hunk but the dependency one, then `git apply --cached --unidiff-zero <scratch>/g.diff`; plus `package-lock.json` whole (check that its diff holds only the addon's entry first).
- If H6 is committed before either, plain `git add` of the remaining hunk is enough.
- `git diff --cached package.json` is read before each commit.
- `termImages.check.ts` is never named in `check` before the commit that adds the file.

**Order** (revised in 11.18 h; S0, S0', S0'', P0, R1, R2 are done, F1 is built, G is approved and installed).
1. F1's commit (EM).
2. F2 and Q1 together.
3. Q2, after F2.
4. The Dev app smoke test (EM, 11.18 g).
5. The code commit (F2, G, Q1, Q2's spec files, E1).
6. E2.
7. E3.

### 11.7 Checks

- **Rust:**
  - `cargo test --manifest-path src-tauri/Cargo.toml --lib replay`;
  - `--lib session` (the seam tests);
  - `--lib host::tests` with the AC29 name;
  - `--lib pty` (AC36b's existing test, unchanged);
  - `--lib state`;
  - `--lib config`;
  - both clippy commands (`--all-targets`, and the host binary with `--no-default-features --lib --bin iketerm-host`), because R1 is host code.
- **TypeScript:** `npx tsc --noEmit`, then `node --experimental-strip-types src/lib/<name>.check.ts` for `termImages` and `i18n` (AC40).
- **e2e:** `npx playwright test e2e/terminal-images.spec.ts --workers=1`, one `-g` at a time while building, plus the two unchanged tests of AC7 and AC38 in `e2e/app.spec.ts`.
- **Format:** `npx prettier --check` of the touched `src/` and `e2e/` files, read through `rtk proxy`; then `npm run lint`.
- **EM:**
  - AC34: `git diff --stat src-tauri/Cargo.toml src-tauri/Cargo.lock` is empty;
  - AC39: `git diff -U0 src-tauri/tauri.conf.json` is empty;
  - AC37: `grep -rn CLAUDE_CODE_FORCE_TERMINAL_IMAGES src src-tauri/src` finds nothing;
  - the two docs checks;
  - `git diff --cached package.json` before G and before the code commit (C11).
- **Not run here:** `npm run check`, the full e2e, `e2e-real`, the built app (CSP, WebKit, WebView2, WebKitGTK), real Claude.

### 11.8 Security (flag: yes; `security-reviewer` before the merge, on F1, F2, R1, R2 and the dependency)

1. **The dependency:** `@xterm/addon-image` 0.9.0, the stable release (fallback), pinned exactly (no caret). Before any use, the reviewer checks:
   - the licence and size;
   - the grep of S0' item 1;
   - `dist.integrity` recorded before the install (S0' step 1), and the integrity entry in the lock file at G;
   - no install script and no runtime dependency (`--ignore-scripts` in both installs).
   S0' installs with `--no-save --ignore-scripts` into a folder outside the repo, on the PM's approval (2026-12-18).
2. **The gates (11.1 decision 2, 11.3).**
   - **IIP** is judged by a veto handler inside the core's own parser, so there is no second parser for it (S1). **SIXEL** has no handler (`sixelSupport: false`, 11.17); the lines below that name it describe the design before S0'.
     - The handlers check the declared size, `inline=1` and the grid, and refuse every IIP multipart form.
     - A veto stops the store; the addon's streaming decode before it is bounded by its own limits (6 Mpx, 8 MiB, its palette limit).
   - **Kitty:** no handler exists, so the core ignores the APC body without buffering it and answers nothing. The S2 and S3 rules are not built (fallback, 11.15). Note for a later kitty step: the beta decompressed `o=z` with no cap (196 KB to 201 MB) and an empty final chunk did not free a pending transmission (record), so those rules come back with any kitty addon.
   - **Every string sequence** is cut at 8 MiB by a length counter that follows the core's terminators (11.3).
   - **At most 256 pictures per terminal**, each charged at least 64 KiB (S4).
   **To review:**
   - that the guard's terminators equal the core's (C1 forms, ESC inside an OSC, `CAN`/`SUB`);
   - that the host filter's OSC and DCS rules equal the core's (leading zeros, ignored control characters, `:` parameters, the 256-character head that fails closed).
   The shared fixtures cover each (C12).
3. **No reading from a sequence.**
   - Kitty `t=f|t=t|t=s` reaches no handler (fallback).
   - IIP is refused unless `inline=1`, and S0' item 4 checks that `inline=0` saves nothing.
   - The page has no file API.
   - `connect-src` allows no outside host, in a built app only: dev has no CSP (`devCsp` null), which is why AC27's e2e records requests itself, and why the spike page carries the CSP as a `<meta>` (S7).
   - S0' item 1 greps the addon for fetch, `eval` and dynamic-import paths.
4. **Replies:**
   - No kitty reply exists (no handler), so `q=2` and `kittyReply` are dropped (S9 no longer applies).
   - Size reports are off (`enableSizeReports: false`, own `windowOptions: {}` per terminal, 11.17); DA1 is the core's own `ESC[?1;2c` and does not claim SIXEL; the addon's XTSMGRAPHICS answers are swallowed by a handler registered after it (11.18 c 1). No reply carries picture or metadata bytes (AC28). S0'' confirmed the replies.
   - A replay carries no APC (the host filter) and no size query (`strip_queries`, now with `CSI ? … S`, S6).
   - A client that attaches mid-sequence gets the filtered text until the filter is back in ground (S8).
5. **No text from a picture:** no IIP name, no title, no label is shown. The view's texts and `alt` are ikeTerm's.
6. **The replay mark is forgeable** by a live program that prints it. The effect is the fixed AC31 line only, and the host drops it from the ring like any APC. Accepted.
7. **The pasted picture:**
   - the header is read before any decoding, and must match the MIME's magic;
   - it is decoded by `createImageBitmap`, the WebView's own decoder, which is the **second decoding path** (T12);
   - its bytes go only to the existing save and are hashed in the page, and then the page drops them: only the `ImageBitmap` and the hash are kept (S11, C7);
   - it never enters the PTY, the ring, the log or the clipboard (AC45, AC46);
   - a file over 50 MiB is refused in the page before it is read and again in Rust;
   - the folder is `0700` on Unix and is cleaned at app start as well as on each save (S12; D11 changed, 11.10).
   - What leaves the page ("Chép ảnh", "Lưu ảnh…") is always a PNG encoded again from the drawn picture, so no EXIF, GPS or appended tail leaves (S11).
8. **`save_picture`:**
   - the page never sends a path; the dialog runs in Rust;
   - the PNG signature is checked;
   - Cancel writes nothing;
   - it is async;
   - an error text carries no bytes.
9. **The ring and the log:** no picture bytes in the ring (filtered as scanned, by characters, O(1) state with a head of at most 256 characters). The event log and the `client.attached` line are unchanged (no count).
10. **The environment: unchanged (fallback).** No tab gets `CLAUDE_CODE_FORCE_TERMINAL_IMAGES` (AC37), the inherited `CLAUDECODE` and `CLAUDE_CODE_*` are still removed (AC36b), and there is no identity answer (decision 3). `pty.rs` is not touched.
11. **The clipboard** is written only by "Chép ảnh" and the existing copy, each on a click.
12. **The host decodes nothing** and gains no crate (AC34).
13. **An older host left running** replays picture bytes, kitty queries and SIXEL graphics queries until it restarts (11.1 decision 5). This is accepted for that window: the core ignores the kitty queries, and the addon answers the SIXEL query with numbers only.
14. **The way back (T7).** The addon is the xterm.js project's own, from its monorepo (`addons/addon-image`). Its README calls IIP alpha and SIXEL beta.
    - It is pinned exactly.
    - The Settings switch is the switch at run time: off, no addon is loaded, and the guard and the veto handlers drop every picture.
    - Dropping the addon is one `loadAddon` line. The guard, the host filter and the pasted strip stand on their own.
    - 0.9.0, the stable release, is what ships (fallback); a kitty-capable version later is a new step with its own spike and the kitty rules of 11.3.
15. **The size bombs (revised, 11.16):** the IIP veto runs `imageSize` on the decoded payload, with the JPEG walked segment by segment, so a PNG, JPEG, GIF or WebP over 6 Mpx, an unknown type and a JPEG with no SOF are refused before the addon decodes them. **S0' showed every IIP bomb passing (at most +25 MB) and the SIXEL bombs failing (+100 to +300 MB), so SIXEL is dropped (11.17); no protocol now relies on the addon's own decoder limits alone.** S0'' item 1 shows that a SIXEL then allocates nothing.
16. **The veto fails closed (11.16):** only a strict `File=` … `inline=1` with a known type returns `false`; everything else, and any throw, returns `true`. The guard's cut counts UTF-16 units, below the core's 10 000 000-unit limit, past which the core would skip our handler and give the sequence to the addon.
17. **Budget escapes (11.16):** a terminal is charged `max(its list, storageUsage)`, so a picture overwritten or scrolled away in the same write still counts and is evicted through `storageLimit`.
18. **Shared `windowOptions` (11.16):** each `Terminal` gets its own object, so the addon cannot turn on size reports in other panes; and since 11.17 the addon is built with `enableSizeReports: false`, so it writes none at all.
19. **`size=` (11.17):** an inline image passes only with a `size=` equal to its decoded bytes; otherwise the AC2b line, never a partial draw.

### 11.9 Tests by criterion

Each test fails without the change, except the regression guards, which hold today and must keep holding: AC5 (nothing answers today), AC7 and AC38 (unchanged tests), AC29 (the host passes text through today), AC33 (the log holds no output today), AC36b (the removal exists today), AC37 (no file sets the variable today), and AC45 and AC46 (a paste sends only the path today). Names are proposals.
- "ti" is `e2e/terminal-images.spec.ts`.
- "app" is `e2e/app.spec.ts`.
- Rust files are under `src-tauri/src/`.
- `termImages.check.ts` covers the guard (the 8 MiB cut and the mark, counted in UTF-16 units: a run of emoji is cut at 8 388 608 units), the veto verdicts (every non-pass is a refusal; a throw is a refusal), `imageSize` (with a JPEG whose `APP1` thumbnail declares 160x120 and whose real SOF declares 60000x60000: it reads 60000x60000; a JPEG with no SOF: `null`) and `fitBudget` (with `usage` above the list: it returns a limit) underneath these, on the shared fixtures. It names no AC.
- **Fallback (11.15):** the rows of AC1, AC4, AC6, AC20 and AC36 are deleted with their criteria; no kitty drawing test is written.
- **Positive controls (C4):** every test that asserts only an absence (AC13, AC27, AC28, AC50) first asserts the presence of a drawn picture in the same tab, so it cannot pass with no addon loaded.
- **The seam (C5):** "session" is the `mod tests` of `host/session.rs`. Its tests feed text through `store` and `replay` with no child process, so they run the same on the three systems. Only AC29 and AC33 run through a PTY.

| AC | Test | File |
| -- | ---- | ---- |
| AC1 | deleted (fallback) | — |
| AC2 | `an inline image sequence is drawn over the cells it asks for` | ti |
| AC2b | `an inline image with no size or a wrong size is not drawn and the tab says so` | ti |
| AC3 | `a SIXEL draws nothing, holds nothing and types nothing` (rewritten, 11.17) | ti |
| (11.17, 11.20) | `a picture the browser cannot decode draws nothing, holds nothing, and the next picture draws` (a truncated PNG with a valid header and its exact `size=`; then a good picture draws and typed text echoes; the addon's page errors "The source image could not be decoded." are allowed, any other page error fails) | ti |
| AC4 | deleted (fallback) | — |
| AC5 | `a version query gets no reply that names another terminal` | ti |
| AC6 | deleted (fallback) | — |
| AC7 | `search finds text in the scrollback and reports a miss` (unchanged) | app |
| AC8 | `an inline image wider than the grid in cells, pixels or percent is refused and one sized auto fits the width` | ti |
| AC9 | `a click on a picture opens the larger view unless the program tracks the mouse` | ti |
| AC10 | `the picture key opens the newest picture and the arrows move between pictures` | ti |
| AC11 | `Chép ảnh puts a PNG of the picture on the clipboard`; manual on macOS and Linux (C9) | ti |
| AC12 | manual; under it, `save_picture_refuses_bytes_that_are_not_png` | `state.rs` |
| (D11, S12) | `a_pasted_image_over_50_mb_is_refused_and_the_folder_is_private`; e2e `a pasted image over 50 MB types no path and shows the error` | `state.rs`; ti |
| AC13 | `no text from a picture sequence appears anywhere on the page` | ti |
| AC14 | `a picture that leaves the scrollback is released` (the hook's `total`, the addon's own count, above 0 then 0) | ti |
| AC15 | `after a narrower resize every picture is still held and painted and the layer stays within the pane` | ti |
| AC16 | `pictures stay in a pane after a split and the new pane has none` | ti |
| AC17 | `a hidden tab draws its pictures again when shown` | ti |
| AC18 | `a picture is still drawn after the WebGL context is lost` (own `test.describe` with the software WebGL of `e2e/webgl.spec.ts:5`; `WEBGL_lose_context`) | ti |
| AC18b | manual | — |
| AC19 | `search finds a word beside a picture and nothing inside it` | ti |
| AC20 | deleted (fallback) | — |
| AC21 | `a file path beside a picture still offers open with` | ti |
| AC22 | `a picture over 6 million pixels is not drawn and the tab says so` | ti |
| AC23 | `one terminal never holds more than 64 MB or 256 pictures and its oldest is evicted first` | ti |
| AC24 | `sixteen panes together never hold more than 192 MB and the oldest picture of the app is evicted first` | ti |
| (11.16) | `a picture overwritten or scrolled away in the same write still counts against the budget` (an IIP then a space over its top-left cell; an IIP then `CSI S` in the alternate buffer; the hook's `total` and `storageUsage` stay within 64 MB over 100 such writes) | ti |
| AC25 | `a picture sequence that never ends is dropped after 8 MB and the text after it shows`; `a picture longer than the core's check limit is not drawn`; `a picture sent in several parts is not drawn` | ti |
| AC26 | `an animated picture shows only its first frame` | ti |
| AC27 | `a sequence that names a file, shared memory or a URL never makes the terminal read or fetch it` | ti |
| AC28 | `what the terminal types back is one numeric control sequence and no size report in any tab`; its last step (the setting on again, the four `CSI ? … S` unanswered) is the proof of the handler order (11.18 c): F2 runs it before handing over | ti |
| AC29 | `a_picture_of_3_mb_reaches_an_attached_client_whole_and_in_order` (kitty and SIXEL, printed from a fixture file with no line feed; **the T4 seam**: on Unix the joined texts equal the file; on Windows ConPTY may rewrite or drop sequences, so the test asserts `before` and `after` in order and prints whether the picture came through, for the record of AC41) | `host/tests.rs` |
| AC30 | `a_picture_of_1_mb_adds_less_than_1_kb_to_the_ring` | session |
| AC30b | `the_text_before_and_after_a_picture_is_replayed_in_order` | session |
| AC31 | `a reload shows one line where pictures were and holds none`; under it, `a_replay_ends_with_one_mark_after_a_picture_and_none_after_a_query` (C2) | ti; session |
| AC32 | `the_ring_keeps_no_graphics_query_no_picture_and_no_placeholder` (the shared fixtures split at every character, C1 forms, leading zeros, ignored control characters, `:` parameters, a 300-character head, the 8 MiB cut); `strip_queries_takes_out_the_sixel_graphics_query` (S6); `vietnamese_text_with_bytes_9e_and_9f_is_kept_whole` (S5) | `host/replay.rs` |
| AC32b | `a_replay_after_a_picture_and_its_queries_holds_nothing_a_terminal_answers` (C4: moved from e2e) | session |
| AC33 | `the_event_log_holds_no_picture_bytes`, in the AC29 PTY test after the picture reached the client | `host/tests.rs` |
| (S8) | `a_client_that_attaches_inside_a_picture_gets_only_the_text_after_it` | session |
| AC34 | EM: `git diff --stat src-tauri/Cargo.toml src-tauri/Cargo.lock` is empty | — |
| AC35 | `with the setting off a picture draws nothing and says it is off` (plus, 11.20: turning it off releases the pictures already held, and turning it on again brings none back) | ti |
| AC36 | deleted (fallback) | — |
| AC36b | `a_terminal_environment_is_the_changes_the_old_code_made_in_the_same_order_of_precedence` (existing, unchanged; it asserts the removal of `CLAUDECODE` and `CLAUDE_CODE_ENTRYPOINT`) | `pty.rs` |
| AC37 | EM: `grep -rn CLAUDE_CODE_FORCE_TERMINAL_IMAGES src src-tauri/src` finds nothing | — |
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
| AC51 | `pasted and program pictures share one age order and the oldest is evicted in the terminal and in the app` (each finds the notice tile "[ảnh cũ đã bỏ để giữ bộ nhớ]" once) | ti |
| (11.18 d) | `a picture over 50 MB added in the conversation is not saved and shows the error` (a `File` whose `size` is over 50 MiB: no `save_clipboard_image` call) | ti |
| AC52 | `a reload after a paste draws no pasted picture` | ti |
| AC53 | `a click on a pasted picture opens the larger view with copy and save` | ti |
| AC54 | `a failed save draws no pasted picture and shows the error` | ti |
| AC55 | `a pasted BMP draws nothing and shows the error as before` | ti |
| AC56 | `with the setting off a paste draws nothing and types the path` | ti |
| AC57 | `closing a tab releases all its pictures` | ti |
| AC35 (11.21) | `no terminal exists and no picture is held until load_config answers, then the first picture draws` (replaces the earlier `load_config` title; a terminal made before the answer cannot be reached in e2e, so `imagesOn()` defaulting to false is not exercised there) | ti |
| AC9 (11.21) | `a click on a picture that is gone opens nothing and does not open the newest picture` | ti |
| AC10 (11.21) | `the picture key with only notice tiles moves the focus to Ẩn ảnh đã dán and closing the last notice gives it back to the terminal` | ti |
| 11.1 decision 9 (11.21) | `a notice line is never written between a later output line and its newline` | ti |
| (11.18 c 2, 11.21) | `a picture opened from the conversation in the Agents drawer does not close the drawer when clicked` (the Chat view has no "Chép ảnh": the test clicks the picture, then the backdrop) | ti |
| AC23 (11.22) | `a near-6 Mpx picture drawn over 255 tiny pictures leaves the addon holding few of them and under 64 MiB, and the page stays responsive` | ti |
| AC23 (11.22) | `pictures whose anchor cells are overwritten stay under 64 MiB in the addon after a cell-size change and the next budget run` | ti |
| AC23 (11.22) | `a flood of 400 tiny pictures leaves at most 256 in the addon and shows a notice for the surplus` | ti |

### 11.10 Where this section changes the spec

Lines edited in this commit:
- a. **AC5:** rewritten to the guard against T2 (ii): no reply naming another product. It stays `[T2]`.
- b. **AC20** (check): reads what the copy put on the clipboard, not `term.getSelection()`. The copy path strips the placeholders; `getSelection` is the core's and is not changed.
- c. **AC32** (check): a Rust test of the ring filter in `host/replay.rs`, not of `strip_queries`. The filter drops every APC before the ring, so `strip_queries` never sees one.
- d. **AC44** (check): the hash is compared with the bytes the mock's `save_clipboard_image` received. The mock writes no file; `state.rs:144` writes the body unchanged.

Edited after the design reviews (2026-12-18, 11.14); each line is now as this section says:
- o. **AC8:** kitty is scaled to fit the grid (not when `U=1`); an IIP asking for more cells than the grid passes if the addon fits it, and is otherwise refused with the AC22 line (spike item 4; for the PM, 11.13); a picture sized in pixels fits the width and scrolls (11.1 decision 11; S1, C3).
- p. **AC10:** the key ⌘⇧O / Ctrl+Shift+O is written in.
- q. **AC11:** the PNG is encoded again (S11); manual on macOS and Linux (C9).
- r. **AC13, AC27, AC28, AC50** (checks): each first asserts a drawn picture (C4). AC28: kitty replies are not asked for (`q=2`, S9).
- s. **AC14** (check): reads the addon's own held total (C4).
- t. **AC18** (check): runs with software WebGL and `WEBGL_lose_context` (C4).
- u. **AC23, AC24:** at most 256 pictures per terminal (S4); the oldest of the terminal, and the oldest of the app, are evicted (C8).
- v. **AC25:** a kitty transmission's chunks count together (S2).
- w. **AC29, AC30, AC30b, AC31, AC32b, AC33** (checks): through the session seam with no child process; only AC29 and AC33 on a PTY, from a fixture file (C5). AC32b moved from e2e to Rust (C4). AC31: no line after a support query only (C2), and the older-host limit.
- x. **AC32:** adds the SIXEL graphics query `CSI ? … S` (S6).
- y. **AC35:** in a full-screen program the line is shown over the pane (S10).
- z. **AC36, AC37** (checks): `claude_launch` and `launch_env` together; AC37 names the sign-in.
- aa. **AC51:** one age order for program and pasted pictures, in both scopes (C8).
- ab. **D6:** points to 11.4 item 7.
- ac. **D11:** a clipboard image over 50 MB is refused (no save, no path, an error line), the folder is private and cleaned at start (S12). **This changes behaviour that D11 kept** (a paste over 50 MB typed its path before). It is the security reviewer's ask; the EM may show it to the PM.
- ad. **T10:** its last sentence now points to 11.1 decision 4.
- ae. **Section 2, "The bytes":** the note on `seq` and `end`.
- af. **Section 10, Q2 (the decision row and the question as asked):** the product name of the inline image protocol is replaced by the protocol's own name (C14).
- ag. **Section 5, the fallback note:** AC5 is no longer deleted on a fallback (it is a guard that holds either way), and the fallback sets no variable (11.2).

Edited for the fallback to 0.9.0 (2026-12-18, 11.15). Items b, k, l and z above are void (their criteria are deleted or rewritten), and item o is replaced by item an:
- ah. **The status line** (top of the file): the spike failed and the PM chose the fallback; the five deleted ACs are named.
- ai. **Section 1:** the scope line names the two protocols left, and "Why it is not only a switch" says only the first half is built.
- aj. **Section 3:** the spike's result after "What follows".
- ak. **Section 5, the fixture and fallback note:** the fixture is an inline image and a SIXEL; the fallback is taken, not conditional.
- al. **AC1, AC4, AC6, AC20, AC36:** deleted, each with a one-line reason.
- am. **AC2, AC3, AC5:** AC2 names the layer the check reads (beta class; S0' confirms); AC3 points to AC2; AC5 loses its `[T2]` tag and its reference to the force variable.
- an. **AC8:** no kitty case; an IIP that asks for more cells than the grid is refused with the AC22 line unless S0' shows that 0.9.0 fits it; an `auto` picture fits the width.
- ao. **AC23** (check): pictures drawn at 500 by 500 px, because the addon counts the drawn size (11.1 decision 6).
- ap. **AC25:** the unterminated sequence is an IIP; a multipart picture is not drawn, with a positive control.
- aq. **AC27:** kitty forms are ignored like every kitty sequence; IIP `inline=0` and names that are paths or URLs; downloads recorded too.
- ar. **AC28:** numbers only, with the size-report forms and `ReportCellSize` (beta forms; S0' confirms).
- as. **AC29** (the kitty fixture is an APC the host still drops), **AC31** (the placeholder remark removed; a kitty picture still sets the line, accepted), **AC32** (`ReportCellSize` added).
- at. **AC36b** (check: the existing test), **AC37** (no tab gets the variable; a grep).
- au. **AC41:** AC2 and AC3 instead of AC1.
- av. **Section 6:** two lines: ikeTerm does not tell Claude Code the tab can draw; the kitty protocol is out.
- aw. **Section 7, replies:** numbers only.
- ax. **T1, T2, T9:** each ends with what settled it.
- ay. **Section 10, the Q1 and Q2 rows:** the tests and the fallback.
- az. **11.4 item 7:** the switch's description drops the sentence about new Claude tabs.
- ba. **AC24** (check): pictures sized for a narrow pane, as AC23. **T10:** AC20 marked deleted. **The ownership line** (top of the file): what has been run and built.

Edited after the security re-review of the fallback (2026-12-18, 11.16):
- bb. **AC28:** `ReportCellSize` gets no answer (the veto refuses it); the replies are digits and `;` only, with no CR or LF; a terminal with the addon off or disposed answers no size query; the check adds `ReportCellSize` and a second tab with the setting off. Item ar above is replaced by this one.
- bc. **11.9:** one Q1 test for the budget escapes, and the `termImages.check.ts` cases (UTF-16 count, fail-closed verdicts, the EXIF-thumbnail JPEG, `fitBudget` with usage above the list).

Edited after S0' and the PM's decision to drop SIXEL (2026-12-18, 11.17):
- bd. **AC28:** one form for every reply, `ESC [`, optional `?` or `>`, digits and `;`, one final letter; DA1 without `4`; no size report in any tab, before, during or after the setting; replaces items ar and bb.
- be. **AC2:** the sequence carries its exact `size=`; the layer is `canvas.xterm-image-layer`.
- bf. **AC2b:** new: no `size=` or a wrong one, not drawn, a line.
- bg. **AC3:** rewritten as a guard: a SIXEL draws, holds and types nothing.
- bh. **AC8:** the cells case is refused (0.9.0 draws it clipped past the grid); no SIXEL in the pixel case.
- bi. **AC25:** a further case past the core's 10 000 000-unit limit.
- bj. **AC32:** `ReportCellSize` removed. **AC41:** AC3 as the guard.
- bk. **The status line, section 1's scope line, section 5's fixture and fallback notes, section 6 (SIXEL out), section 10's Q1 and Q2 rows.**
- bl. **AC2 and AC23** (checks): `preserveAspectRatio=0` in the fixture; AC2 asserts pixels inside the box and none outside.

Edited for the build as it stands (2026-12-19, 11.18):
- bm. **The status line:** what is run, approved and built.
- bn. **AC8:** never wider than the grid (a taller picture scrolls); a `px` or `%` width over the pane is refused like cells (S0'' item 4). **11.3:** the `U+00A0` terminator, the IIP pass rules (no WebP, `<` 6 Mpx, the drawn width, the 1024-character field cap). **11.1 decision 11:** "more rows" withdrawn.
- bo. **AC12:** the leftover temp file and the macOS folder-access cases in the manual check.
- bp. **AC28:** XTSMGRAPHICS (`CSI ? … S`) gets no answer at all; DA1 is `ESC[?1;2c`; a last step after the setting is turned on again proves the handler order. Replaces bd's reply list for `CSI ? … S`.
- bq. **AC51:** what the placeholder is for each kind, and the notice text "[ảnh cũ đã bỏ để giữ bộ nhớ]".
- br. **11.1 decisions 4, 9, 11:** the live cell size, the "+n" tile at the left end; the `CSI ? … S` handler instead of a DA1 handler; the `px`/`%` refusal.
- bs. **AC22:** "6 million pixels or more" for a program picture (F1's `>=`, the addon's limit). **Section 6:** the Chat line. **11.8 item on replies:** XTSMGRAPHICS swallowed. **11.3:** the veto registered again after each `loadAddon`.
- by. **(11.23)** 11.22's known limits (limit 1 mitigated; 1b and 7 to 9 added); 11.11 (the WebKit test evidence); 11.1 decision 13 and 11.20 (`cellsOf` less 1e-6); 11.20's notices line (`noticeQueue`).
- bx. **(11.22)** 11.1 decision 6 (the probe); 11.17's reconcile-cost line; 11.18 (b) "public API only, except the one accessor"; 11.18 (e) and 11.20/11.21 click and probe lines; 11.4 item 6 (the hook's `addon()`); 11.6 and 11.18 (h) F2 rows (`termImages.ts` accessor, `addonShape.check.ts`); 11.9 (three AC23 rows, titles from Q1).
- bw. **(11.21)** 11.1 decision 6 (the liveness probe); 11.17's reconcile-cost line; 11.6 E2 (the new titles per J flow, the settings flow E6, the captured frames); 11.9 (five new rows); 11.18 (e) the gone-picture view.
- bv. **(11.20)** AC15, AC35 and their 11.9 rows; the undecodable-body row of 11.9; 11.1 decisions 7 and 13; 11.3 (`IIP_BYTES_MAX`); 11.4 item 6 (`cols`); 11.5 (`terminalPictures.ts`, no rejection listener, `iipSizeLimit`, the switch off); 11.6 and 11.18 (h) F2 rows; 11.12 item 20; 11.18 (e) the click confirm.
- bu. **(11.19)** AC8, AC22 (the 4-pane height bound); AC27 and its 11.9 row (a `name` that decodes to a path or URL is drawn, never read); 11.3 (the `name` rule, `too-tall`, the mark inside a CSI, the mark's cost); 11.1 decision 11; 11.18 (b) (`too-tall`, `TALL_PANES`).
- bt. **11.4 items 1, 5, 7; 11.5; 11.6 rows, commit order, `package.json` and order; 11.9 rows AC8, AC28, AC51 and the Chat row; 11.11; 11.12 item 18; 11.13 items 1 and 8.**

Earlier items, kept for the record. Items f to n are all edited into the spec now, by items o to af; item j's "clip" is replaced by item o.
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

- ~~Everything about 0.9.0 until S0' runs~~: S0' and S0'' ran (11.17, 11.18). **Still not verified about 0.9.0:** the real app's WKWebView, WebKitGTK and WebView2 (Windows). **Test evidence (11.23):** the e2e ran in Playwright's WebKit build with WebGL off (57 tests), not in the app's WKWebView; it found two WebKit-only differences: a column width of 113.00000000000001 (fixed in `cellsOf`), and a truncated PNG that WebKit still decodes. The Dev app smoke test (11.18 g) still comes first, and the one-file macOS save and copy, paste and switch stay manual (AC12 list). F1's port of the addon's `_resize` (read from the package source, never run against the addon in a browser); which picture viewers other than the published reference `imgcat` send `size=`.
- Whether the 6.0.0 core answers `CSI > q` (S0' item 10).
- That the force variable makes Claude Code draw (no longer needed: fallback).
- That Claude Code's full-screen renderer uses the alternate buffer.
- That Vite serves a module script from `docs/ui-sandbox/`.
- That `ClipboardItem` with `image/png` works in WKWebView and WebKitGTK (AC11 runs in Chromium only).
- The plugin's Rust method names (`blocking_save_file`, `add_filter`, `set_file_name`) in `tauri-plugin-dialog` 2.8.2.
- That `tauri::ipc::Request<'_>` compiles as an argument of a `#[tauri::command(async)]` function. If it does not, `save_picture` stays sync and opens the dialog with the non-blocking `save_file` and a channel.
- Accepted from the reviews, not verified here:
  - that WKWebView refuses a clipboard write after an awaited `toBlob` (C9);
  - how the addon handles `o=z` (S3: refused anyway);
  - the Linux limit of 128 KiB per argument (C5: avoided anyway).
- That an empty final kitty chunk frees what the addon held: settled by S0, it does not (moot after the fallback).
- What ConPTY on windows-latest and on Windows 10 does with APC, DCS and OSC 1337. `portable-pty` does not turn on ConPTY's passthrough mode (not read).

### 11.12 Risks

1. **Happened: the beta needs a 6.1 beta core,** and the PM chose the fallback (11.1 decision 1). The risk now is that 0.9.0 differs from the beta in a fact the design took from the record; S0' checks each before G.
2. **Windows will likely show nothing.** ConPTY without passthrough probably drops APC and DCS. AC41 records it as a finding; enabling passthrough would be a change to `portable-pty` and is out of this step.
3. **The guard counts string sequences in front of the core,** and the host copies the core's OSC and DCS rules. A disagreement on where a sequence ends would show bytes as text or eat text. The page judges IIP and SIXEL inside the core's parser (no copy there). After the fallback the guard reads no keys; it only counts, injects `CAN` at 8 MiB and replaces the mark, and the shared fixtures pin both copies. A future xterm that changes its parser table needs the fixtures read again.
4. **Eviction of a program picture goes through the addon.** Lowering `storageLimit` must evict at once and oldest first (it did on the beta; S0' item 7 checks 0.9.0). If it does not, "the oldest of the app" holds for pasted pictures and only approximately for program pictures, and AC24's "oldest" assertion is narrowed to what the spike shows.
5. **Scan cost: gone.** The key reads the registry's anchors, not the buffer (11.1 decision 13). Left: a `getImageAtBufferCell` hit copies the picture (8.6 ms for 200 hits on WebGL, 87 ms on DOM, beta), so the larger view reads one picture at a time.
6. **Unsized SIXEL: happened (S0', +100 to +300 MB) and closed by dropping SIXEL (11.17).** Cost left for IIP: the veto decodes as much of the base64 payload as the JPEG walk needs (at most 6 MiB after the cut).
7. **Notices in a full-screen program** are overlay tiles, so they cover cells like the strip does (S10).
8. **`package.json` is in flight on another ticket.** G waits for that work to be committed (procedure in 11.6).
9. **Kitty memory outside the budget: gone** with the fallback (no kitty store). It comes back with any kitty addon: the beta kept unplaced transmissions outside `storageUsage`.
10. **The strip covers terminal cells.** It hides the top-right cells and takes their clicks until "Ẩn ảnh đã dán", which is worst in a 16-pane grid with small panes.
11. **An older host left running** breaks AC31 and AC32b until it restarts (11.1 decision 5).
12. **The addon decodes a SIXEL while it streams:** confirmed by S0' and closed by `sixelSupport: false` (11.17).
13. **The veto handler buffers a whole IIP payload** as a string (at most 8 MiB, because of the guard's cut) on top of the addon's own buffering.
14. **Pending kitty chunks: gone** with the fallback.
15. **Claude Code's pictures do not show** (fallback). The PM's screenshot showed exactly that case, so the feature the PM asked for is met only for other programs and pasted pictures. A later step needs a kitty-capable addon on a stable core.
16. **Budget measured after the fact.** A program picture's cost is known only after the addon drew it (its canvas, read at the anchor), so one write can pass 64 MiB before `fitBudget` evicts at the end of it. The addon's backstop `storageLimit` (128 MiB) bounds one terminal in the meantime, so the overshoot is at most 64 MiB per terminal until the write ends.
17. **Programs that omit `size=` draw nothing** (0.9.0 needs it; AC2b shows a line). Which common programs omit it was not checked; if many do, a later step may add it in the guard (11.3).
18. **Programs that draw only SIXEL** (`chafa` with SIXEL output, `lsix`) show no picture. S0'' showed DA1 does not claim SIXEL with `sixelSupport: false`, so such a program can see that SIXEL is not supported and fall back to text.
19. **The addon reads core internals** (`_core._inputHandler._parser`, S0' item 1) with no declared peer, so a core update can break it silently: `@xterm/xterm` and the addon are both pinned exactly, and a core update reruns AC2 and AC28.
20. **A valid header over an undecodable body** passes the veto; the browser's refusal is an uncaught rejection in the page (S0': 12 page errors of one kind). Nothing is drawn or held. **Accepted (11.20):** no handler is built; the two page errors per broken picture stay in the web console, with no effect the owner sees. The Q1 test `a picture the browser cannot decode draws nothing, holds nothing, and the next picture draws` checks what holds.

### 11.13 What needs the PM (through the EM)

**Decided by the PM on 2026-12-18.** The EM adds both to `PLAN.md` section 6.
- **The spike's install is approved.**
  - S0 may install the beta addon with `npm install --no-save`, leaving `package.json` untouched.
  - The spike record states the exact version, the licence and the size. The licence must be MIT.
  - The addon goes into `package.json` only after a passing spike **and** the PM's word on that exact version (step G).
- **AC51 wins over AC48** (11.10 e).

- **The fallback to 0.9.0** (S0 failed; PM, 2026-12-18): AC1, AC4, AC6, AC20 and AC36 deleted; Claude Code's pictures will not show; no variable is set. The EM adds it to `PLAN.md` section 6 and **revises the sentence there about `CLAUDE_CODE_FORCE_TERMINAL_IMAGES`** (it now says ikeTerm sets it on no tab).

Still open:
1. **The exact pinned version:** decided, the PM approved `@xterm/addon-image@0.9.0` exact (2026-12-19).
2. **AC48 against AC51:** decided (above).
3. **The force variable:** closed by the fallback (11.1 decision 3).
4. **Windows will likely show nothing** (11.12 item 2): ConPTY without passthrough probably drops the picture sequences. The PM should know before the build that AC41 on Windows is expected to be a finding, not a pass.
5. **D11 reversed (11.10 ac):** a clipboard image over 50 MB is no longer saved or pasted as a path (security review S12). This changes a default the PM saw; the PM confirms it or keeps D11 (then the cap is on drawing only).
6. **AC8 narrowed (11.1 decision 11):** 0.9.0 draws an inline image that asks for more cells than the grid past the grid, clipped (S0'), so it is refused with the AC22 line, not drawn smaller. The EM tells the PM.
7. **SIXEL dropped: decided by the PM (2026-12-18, after S0').** The EM adds it to `PLAN.md` section 6 with the narrowing of Q2 to one protocol.
8. **`size=` (11.17):** an inline image without its exact `size=` is not drawn and the tab says "[ảnh không hiện: thiếu kích thước tệp]". After the two cuts, an inline image with its exact `size=` is the whole program-picture feature, and **which viewers send `size=` is not verified**. The EM can capture one viewer's bytes cheaply (`script -q <scratch>/out.bin <viewer> <png>` in a Shell tab) and tells the PM what it shows. If common viewers omit it, the PM chooses: accept (the AC2b line shows), or a later step where the guard adds `size=` (11.3). **Since (2026-12-19, advisor under the PM's delegation, PLAN section 6):** the rule stays strict; the published reference `imgcat` sends `size=` and `inline=1` first, so it passes, while its multipart form is refused; revisit after the Dev app smoke test (11.18 f).

### 11.14 Revision after the design reviews (2026-12-18)

Each claim the repo can show was checked against the code or the installed `node_modules/@xterm/xterm` 6.0.0 (`lib/xterm.mjs.map`, `typings/xterm.d.ts`), read only, with nothing installed, and holds. Three claims the repo cannot show are **accepted, not verified** (11.11):
- C9 (WKWebView refuses a clipboard write after an awaited `toBlob`);
- S3's `o=z` (the addon's handling of compressed kitty data);
- C5's Linux limit of 128 KiB per argument.

With one precision:
- **S1:** the veto works as claimed: the most recent handler runs first, and a `true` makes the core end the others with a failure. But the core streams the data to **every** active handler while the sequence runs (`put` loops over all of them), so the addon's SIXEL decoder works before the veto. A veto stops the store, not the decode (11.1 decision 2, 11.12 item 12).
- **S1 also:** a handler cannot rewrite a payload. So the IIP grid clamp becomes a pass when the addon fits the picture itself, and a refusal when it does not (11.1 decision 11).
- **Second pass (advisor):**
  - the verdicts gained `"ignore"`, so non-picture OSC 1337 keys show nothing (withdrawn in 11.16: they are now refused, which also shows nothing);
  - malformed kitty commands are refused silently;
  - `f` and `t` are checked only on a first chunk;
  - a dropped transmission is freed with an empty final chunk;
  - the picture count comes from completed pictures, not from usage growth;
  - the variable waits for the spike's verdict, and AC5 survives a fallback.

What changed:
- **Security:**
  - S1: veto handlers for IIP and SIXEL; the guard only for kitty, the 8 MiB count, the mark and placeholders; the host filter follows the core's rules, by characters, and a head over 256 characters fails closed.
  - S2: one transmission per terminal, chunks 8 MiB together, orphan chunks dropped.
  - S3: kitty keys rebuilt from an allow-list; both sizes checked; IIP `inline=1` only.
  - S4: 256 pictures and a 64 KiB minimum charge.
  - S5: a Vietnamese fixture.
  - S6: `CSI ? … S` in `strip_queries`.
  - S7: `--ignore-scripts`, the record before the install, the CSP in the spike page, the wider grep and the new cases.
  - S8: a client catching up gets filtered text.
  - S9: `q=2` and `a=q` dropped; `kittyReply` rewrites only whole replies.
  - S10: overlay notices in the alternate buffer; `\r\n` first in the normal buffer.
  - S11: a PNG re-encoded on the way out; no raw bytes kept.
  - S12: the 50 MiB cap, `0700`, the clean-up at start, and D11 changed.
  - S13: `PLAN.md` in E3.
- **Code:**
  - C2: `picture_at` only for pictures.
  - C3: no clamp with `U=1`.
  - C4: AC18 with WebGL, `total` from the addon, AC32b in Rust, positive controls.
  - C5: the session seam and a fixture file.
  - C6: every buffer-text reader through one helper.
  - C7: bitmaps and canvases only.
  - C8: one age order, both scopes.
  - C9: `ClipboardItem` built in the click, and AC11 manual on macOS and Linux.
  - C10: J6 in `NO_UI`, J1 in `NO_UI`, the canvas snapshot in `e2e/design-frame.ts` (qa-engineer), and the commit order.
  - C11: the `package.json` procedure.
  - C12: one fixture file.
  - C13: `relative`, the keyboard path, `aria-label`, overflow.
  - C14: the protocol names, the spec lines edited now, Windows in 11.13, and the eviction check in the spike.

### 11.15 Revision for the fallback to 0.9.0 (2026-12-18)

**Why.** S0 ran the 0.10 beta (record: `docs/ui-sandbox/2026-12-18-terminal-images-spike-record.md`). Its peer is a 6.1 beta core, so it throws on the shipped 6.0.0 (`registerApcHandler is not a function`), and it has no Unicode placeholders, which Claude Code uses. The PM chose the fallback written in section 5 and Q2: the stable `@xterm/addon-image` 0.9.0 on the shipped core 6.0.0, with the inline image protocol and SIXEL from programs, and the pasted picture. Claude Code's own pictures will not show.

**What xterm 6.0.0 does with an APC that has no handler** (`lib/xterm.mjs.map`, read in 11.14). `ESC _`, C1 `U+009F`, and likewise SOS and PM, enter `SOS_PM_APC_STRING`, whose action is `IGNORE`: the body is neither stored nor printed. Any `ESC`, `CAN`, `SUB` or C1 code ends it. So a kitty sequence draws nothing, costs no memory and gets no answer. An unterminated one swallows the text up to the next `ESC` (S0 saw `AFTER` swallowed), which any terminal without kitty does too. The page's 8 MiB cut bounds that like any string sequence, so the guard needs no APC rule of its own.

**Deleted:** AC1, AC4, AC6, AC20 and AC36, each with a reason in section 5 and a deleted row in 11.9. AC5 stays: no reply that names another product, which holds either way.

**What stays of the kitty handling, and why.**
- **The host filter R1: kept as built, no edit** (11.1 decision 5). It drops every APC from the ring. That saves ring space (one 1 MiB kitty picture is a quarter of the ring), keeps a ring cut from leaving a swallowing tail, and protects a later kitty-capable page that attaches to this host left running. A kitty picture still sets the AC31 line, which is accepted: it happens only when the owner forces a program to send kitty, and "not kept" stays true. Its placeholder rule stays too: harmless, and blank cells are better than tofu in a replay. Removing these rules would be a second Rust pass and a second review for no gain. One data edit is needed: the `page_out` column of the fixture file held the kitty plan's page output, and now equals the input in every row but the mark (11.3); R2 rewrites it, and no Rust test reads it.
- **The page guard:** only the 8 MiB count of every string sequence and the replay mark. The kitty rebuild (S3), the chunk caps (S2), `q=2` and `kittyReply` (S9) are **dropped**: with no handler there is no kitty store and no kitty reply. 11.3 keeps the kitty rules as "not built" for a later step, with the two beta findings that would change them (`o=z` is a real bomb; an empty final chunk frees nothing).
- **IIP multipart:** refused by the veto handler (it was already in 11.3). The beta drew a complete multipart picture, so the refusal is needed, and AC25 now tests it with a positive control.
- **`stripPlaceholders` (C6): dropped.** No picture cell holds a placeholder any more; a U+10EEEE a program prints is ordinary text, as today. F2 no longer touches `stackTrace.ts`, `fileLinks.ts`, `tail` or `openAsk`.
- **The force variable: not built.** `pty.rs` is not changed, R2 loses it, AC36 is deleted and AC37 becomes a grep. The sentence in `PLAN.md` section 6 that says ikeTerm sets it must be revised by the EM (E3).
- **The P0 preview: kept.** The larger view, the pasted strip, the notice tiles and the switch row do not depend on kitty. It shows no Claude Code picture.

**Changed by facts the spike measured (on the beta; S0' confirms each on 0.9.0).**
- `getImageAtBufferCell` takes an absolute row and returns a new copy each call, so pictures are keyed by an anchor recorded when the veto handler passes them (11.1 decision 13). The buffer scan and its cost risk are gone.
- The addon counts a picture at its drawn size, in units of 10^6 bytes, so the budget reads each new picture's canvas once at its anchor after the write, an entry lives as long as its anchor, the addon's own limit is only a backstop at twice the budget (11.1 decision 6), and AC23's check draws 500 by 500 px pictures.
- `enableSizeReports` turns on the core's window size reports, so decision 9's "the core's `windowOptions` stay off" is withdrawn; AC28 lists every numeric form (`ReportCellSize` was listed here, then refused in 11.16).
- IIP over the grid was not fitted, so it is refused (AC8, 11.13 item 6).
- Idle cost was under 1 MB for 16 panes, so the addon loads eagerly.

**The split after the fallback** (11.6): S0' (frontend-engineer), P0 (EM) and R2 (rust-engineer: `config.rs`, `state.rs`, `lib.rs` and the fixture file's `page_out` column; the save cap, the folder mode, the start clean-up, `save_picture` and the `terminalImages` key; not `pty.rs`) start together. Then G after S0', the PM's word and H6, with the C11 procedure unchanged. Then F1 and Q1, then F2, Q2, the code commit, E2 and E3. R1 is built and is not touched again.

**Security flag:** still yes, on F1, F2, R1, R2 and the dependency, plus the size bombs of S0' (11.8 item 15). What moved since the security review, for `security-reviewer` to look at again:
- decision 9's "the core's `windowOptions` stay off" is withdrawn: the core's size reports are on, and AC28 now admits every numeric form, `ReportCellSize` included;
- nothing of ikeTerm's reads a JPEG's or an unsized SIXEL's size before the addon decodes it; the addon's `pixelLimit` and size limits are the only bound, which S0' item 9 must show;
- the budget is measured after the draw (11.1 decision 6), with the addon's `storageLimit` as a 128 MiB backstop per terminal;
- the guard no longer reads kitty keys; the S2, S3 and S9 rules are not built.

(The security re-review that followed is in 11.16; it changed the second and third points.)

### 11.16 Revision after the security re-review of the fallback (2026-12-18)

Two Majors, three Minors, no Blocker. Each claim was checked in the installed `node_modules/@xterm/xterm` 6.0.0 sources, read only, and **holds**. One precision on Major 1: the line numbers are `OscParser.ts:207-221` (`put` and `end` of `OscHandler`) and `DcsParser.ts:164-175`, and `PAYLOAD_LIMIT` is `10000000` in `Constants.ts:58`; `DcsParser.ts:140`'s comment says 50 MB, but the code uses the same constant. Minor 3's mutation depends on how 0.9.0 writes `windowOptions` (in place, or by assigning a new object); the fix is cheap either way, and S0' item 10 records which.

**Major 1, the wrapper's limit and fail-open verdicts.** The core's handler wrapper counts the payload in UTF-16 units and, past 10 000 000, returns `false` without calling our function, so the addon gets the sequence. Changed:
- the guard counts UTF-16 units (JS `length`), not code points (11.3);
- the IIP veto returns `false` only for a strict `File=` … `inline=1` single sequence with a known type within the limits; everything else returns `true`, `ReportCellSize` included; a throw returns `true`; the `"ignore"` verdict is gone, because its `false` handed any sequence our parse did not recognise to a looser parse in the addon (11.1 decision 2, 11.3, 11.4 item 5);
- AC28 loses the `ReportCellSize` form (11.10 bb).

**Major 2, pictures that escape the list.** A picture overwritten in the same write, or scrolled away by `CSI S` in the alternate buffer, stays in the addon but leaves the list. Changed: a terminal is charged `max(list sum, storageUsage × USAGE_UNIT)`, and when the usage is above the list `fitBudget` returns a `storageLimit` that makes the addon drop its oldest (11.1 decision 6, 11.4 item 5). S0' item 13 and a Q1 test (11.9) cover both cases.

**Minor 3, shared `windowOptions`.** Each `Terminal` gets its own `windowOptions: {}` (11.1 decision 9, 11.5). AC28 and S0' item 10 check a second terminal and a disposed addon stay silent.

**Minor 4, JPEG thumbnails.** `imageSize` walks a JPEG segment by segment, skips `APPn`, takes the first `SOF0` to `SOF15` except `C4`, `C8` and `CC`, and refuses when there is none. It runs in the IIP veto too, so only an unsized SIXEL is left to the addon's decoder (11.1 decision 7, 11.8 item 15, 11.12 item 6). `termImages.check.ts` gains the EXIF-thumbnail case.

**Minor 5, S0'.** Item 1 checks that 0.9.0 loads on 6.0.0 with no error (it declares no peer). Item 9 adds several 5.9 Mpx SIXELs in one write, with the peak read before the write's callback, and the EXIF-thumbnail JPEG. Item 10 adds the XTSMGRAPHICS set forms, the second and disposed terminals, and a grep for every `register*Handler` and `triggerDataEvent`. Item 13 is new (Major 2). **S0' is running now**: the EM forwards items 1, 5, 9, 10 and 13, and the changed pass condition, to the frontend-engineer.

**Notes recorded, no action** (11.1 decision 9): the size replies are digits and `;` only; the title reports stay off; an unterminated APC, SOS or PM, and the UTF-8 C1 characters U+0098, U+009E and U+009F, already hide text until the next ESC in 6.0.0 (a later ticket may have the guard replace them); the Claude status detector reads process ids and session files, not terminal bytes.

**What changes for the security reviewer's earlier points (11.15):** a JPEG is now checked by ikeTerm before the addon decodes it; the budget no longer trusts the list alone.

### 11.17 Revision after S0' and the PM's decision to drop SIXEL (2026-12-18)

**S0'** (record: the S0' section of `docs/ui-sandbox/2026-12-18-terminal-images-spike-record.md`) ran 0.9.0 on the shipped 6.0.0 core. It failed items 2, 9 and 10 as written; the IIP draw, the strict veto, the anchor, `inline=0`, the other keys and the APC cases passed under WebGL and DOM.

**SIXEL dropped (PM, 2026-12-18).** The addon decodes a SIXEL while the data streams, so a veto cannot bound it: an unsized SIXEL grew the renderer by 100 to 300 MB, and ten 5.9 Mpx SIXELs in one write by 173 to 281 MB. The terminal draws the inline image protocol only, plus the pasted picture. The addon is built with `sixelSupport: false`. Removed: the SIXEL veto handler and `sixelVerdict`, its raster check, the SIXEL fixtures of the page (except the two of the AC3 guard), the SIXEL bomb items, and the per-write SIXEL cap. AC3 becomes a guard that a SIXEL draws nothing. Programs that draw only SIXEL show nothing (section 6, 11.12 item 18).
- **The host filter R1 stays as built.** It still drops SIXEL DCS from the ring and strips `CSI ? … S` from a replay. That is harmless and safe: the core ignores a SIXEL with no handler, so the ring loses only bytes the page would not draw, and the AC31 line after a SIXEL stays true ("not kept"). No Rust change.

**Rules chosen.**
- **`size=`:** the veto passes an inline image only when `size=` equals its decoded byte count (from the base64 length, no decode). Missing or wrong: refused with the AC2b line "[ảnh không hiện: thiếu kích thước tệp]", because 0.9.0 draws nothing without it and silence would hide why. ikeTerm does not add `size=` for the program (the veto cannot rewrite, and the guard would become a second parser) (11.3).
- **`windowOptions` and size reports:** `enableSizeReports: false`, and each `Terminal` keeps its own `windowOptions: {}`. Chosen over a reset on dispose and over an `onData` filter, because with SIXEL gone no picture needs the size reports, and an addon that never writes the flags leaves nothing to reset or filter (11.1 decision 9).
- **AC28:** widened to one form, `ESC [`, an optional `?` or `>`, digits and `;`, one final letter, which covers DA1 and the valueless XTSMGRAPHICS replies, plus "no size report in any tab" and "DA1 does not claim SIXEL". If S0'' shows that 0.9.0 still claims SIXEL in DA1 with `sixelSupport: false`, F2 adds a DA1 handler registered after the addon that answers the core's own `ESC[?1;2c` through `term.input`. No `onData` filter. `ReportCellSize` is removed from the text: 0.9.0 has none.
- **AC8:** confirmed: 0.9.0 draws a cells request past the grid, clipped, so the veto refuses it with the AC22 line.
- **Budget escapes (item 13):** confirmed covered. Case (a), a space over the top-left cell, leaves the bytes in `storageUsage` with no anchor; the `max(list, storageUsage × USAGE_UNIT)` charge counts them, and `fitBudget` evicts them by lowering `storageLimit` (clamped to 0.5 to 1000), oldest first. Case (b), `CSI S` in the alternate buffer, frees both (11.1 decision 6).
- **The core's 10 000 000-unit limit:** confirmed. A longer payload reaches no veto and the addon draws it, so the guard's 8 MiB cut, counted in UTF-16 units, is the only gate. It is tested in `termImages.check.ts` and in AC25 (11.1 decision 2).
- **JPEG:** S0' found the addon accepts a JPEG whose first SOF it cannot read, and the browser's refusal is an uncaught rejection. The veto's segment walk takes the first SOF and refuses it (11.1 decision 7).

**S0'' is needed, and short** (11.2): `sixelSupport: false` draws and allocates nothing; no size report with `enableSizeReports: false` in three terminals; the DA1 reply; `size=` with the final options; a `px` width wider than the pane; GIF and WebP; an undecodable body. The frontend-engineer runs it on the existing scratch install as the first sub-step of F1, before the PM is asked for G. Its must-hold items are the SIXEL (judged against the same write with no addon) and size-report ones; the rest are recorded and settle the DA1 handler, the `px` rule, the types the veto passes and the rejection handler.
- **Reconcile cost:** ~~`getImageAtBufferCell` once per entry for the charge; the liveness probe uses `extractTileAtBufferCell`~~ **Withdrawn (11.21, 11.22):** neither call is used any more. The tile read keeps a rescaled copy that counts in `storageUsage`, and a full copy per entry can be made to allocate gigabytes. The probe is `live(id)` through the one read-only accessor of 11.22, with no canvas copy (11.1 decision 6).
- **AC2 and AC23 fixtures** add `preserveAspectRatio=0`: 0.9.0 keeps the aspect by default (a 100x50 source took 10x3 cells; 500x500 px gave 500x250).
- **An undecodable body:** a valid header over a broken body passes the veto, and the browser's refusal is an uncaught rejection; F2 adds one listener that swallows that kind only, and a Q1 test checks no page error escapes (11.1 decision 7, 11.12 item 20).

**Split** (11.6): S0'', P0 and R2 (`config.rs`, `state.rs`, `lib.rs`, the fixture file's `page_out` column) start together; G after S0'' and the PM's word, with H6 first; then F1 with Q1; F2; Q2; the code commit; E2; E3. R1 is not touched.

**For the PM (through the EM):** SIXEL is out (decided); an inline image needs its exact `size=` or the tab shows a line, and which viewers send it is not verified (the EM captures one viewer's bytes, 11.13 item 8); an inline image larger than the grid is refused with a line; the word on `0.9.0` exact after S0''.

**For `security-reviewer`:** the SIXEL surface is gone; size reports are off; AC28 is one numeric form; the one possible new reply is the core's own DA1 typed by a handler, only if S0'' needs it; an `unhandledrejection` listener swallows only the addon's decode failures.

### 11.18 As built (after R1, R2, F1, P0, and the advisor's decisions) (2026-12-19)

**State.** R1 (`087d7c59`) and R2 (`ad5dec53`) are pushed. F1 (`src/lib/termImages.ts` and its check) is built and reviewed twice, not committed. P0 is `docs/ui-sandbox/2026-12-19-terminal-images.html`. S0'' passed; the PM approved `@xterm/addon-image@0.9.0` exact, which is installed in the working tree. F2 and Q1 start from this section; where it differs from an earlier line, this section wins.

**(a) R2's contract, as built** (`state.rs`, `config.rs`, `lib.rs`).
- `invoke<boolean>("save_picture", pngBytes)`: `true` after a save, `false` on Cancel (nothing written). The body is raw PNG bytes, at most 50 MiB. Before any dialog, these give `Err`: over 50 MiB, "Ảnh quá lớn"; not a PNG signature, "Ảnh không phải PNG"; no raw body (a JSON argument), "Thiếu dữ liệu ảnh". A write error comes back as plain text (`e.to_string()`, not translated). The page shows an `Err` as "Không lưu được ảnh: {error}".
- The write goes through a new hidden temp file `.iketerm-save-<pid>-<n>.tmp` **in the chosen folder**, then a rename over the chosen path; a failure removes the temp. **Risk (macOS):** the save dialog may grant access to the chosen file only, so a folder ikeTerm has no access to (`~/Documents`, `~/Desktop` under privacy control) could refuse the temp file. It is in AC12's manual list. If it fails there, a later fix writes the chosen path directly; nothing in the page changes.
- `save_clipboard_image` refuses a body over 50 MiB with a plain `Err` ("Ảnh quá lớn") and writes nothing. The page checks the size first (d) and treats any `Err` as "no path typed", as today.
- `terminalImages` arrives in `load_config` as a camelCase boolean, default `true`; a value that is not a boolean makes the config an error (`config.rs` test). Saved with `save_config({ patch: { terminalImages } })`.
- The paste folder is private (`0700` on Unix) and cleaned at start.

**(b) F1's exports and the rules F2 and Q1 rely on** (read from `termImages.ts`; its doc comments are the detail).
- **Texts:** `NOTICE_TEXT: Record<Notice, string>` (the four line texts) and `PASTE_TEXT` (`pixels`: the AC48 strip line; `file`: "Ảnh dán quá lớn (trên 50 MB): không dán"). The page passes them through `tr(...)` by variable, which `i18n.check.ts` cannot see, so `termImages.check.ts` holds a `PENDING_EN` list of the six. **F2 adds the six English entries to `src/lib/en.ts` and empties `PENDING_EN`** (the check fails if an added text is still listed).
- **`PictureGuard`:** one per terminal; `feed(text)` returns `{ out, notices }`; F2 feeds every `pty-data` text and the replay through it, writes `out`, and shows `notices`. `flush()` returns what is held back (a lone `ESC`, the start of a possible mark): F2 writes it on `pty-exit`, before the exit line. Rules as built: the 8 MiB count in UTF-16 units, never splitting a surrogate pair; an APC, SOS or PM, and a DCS before its final byte, end at a character from `U+00A0` on, like the core (11.3); when the dropped mark's `ESC` would have ended an open string, the guard writes `ESC \` in its place, so the core ends that string as it would have.
- **`iipCheck(payload, grid, on): Check`** (`{ verdict, reason, drawn? }`) and **`iipVerdict(...)`** (its verdict only). The handler returns `verdict !== "pass"`, and `true` from its `catch`. `reason` is for tests and logs, never shown. Rules as built:
  - `File=` with at most six distinct keys (`name`, `size`, `width`, `height`, `preserveAspectRatio`, `inline`); each value at most 1024 characters (the addon's field cap), no control character; `inline=1`; strict base64 body; `size=` equal to the decoded length (else `noSize`, the AC2b line).
  - Any other header key, `type=` included, is refused silently (reason `key`); a repeated key too (`duplicate`).
  - PNG, JPEG or GIF only, by `imageSize(bytes, mime?)` on the decoded body (reason `type`, refused silently: WebP, unknown, a JPEG with no SOF).
  - Source pixels `>= 6_000_000`: `tooBig` (the addon draws only below). **Boundary for Q1:** a 3000x2000 IIP is refused; 2999x2000 passes. The paste rule is `>` (`planPaste`): a pasted 3000x2000 is drawn, 3001x2000 is refused (AC48 says "more than").
  - The drawn size is F1's port of the addon's `_resize` (not exported; read it from `Check.drawn`): `preserveAspectRatio` defaults to 1, so a given width wins and the height is ignored; `auto` on both fits the pane with one row spared. Drawn wider than the pane: `tooBig` (`too-wide`), in cells, `px` or `%`. A taller one passes while the drawn size is under 6 Mpx and at most `TALL_PANES` (4) panes tall; taller: `tooBig` (`too-tall`, 11.19).
  - `MultipartFile`/`FilePart`/`FileEnd` and any other OSC 1337 payload: refused silently. The reference `imgcat` sends one `File=` with `size=` and `inline=1` (it passes); its multipart form is refused (f).
  - `on` false: what would pass gives `off` (the AC35 line); the rest is refused silently.
- **`Grid` is new and all four fields are required:** `{ cols, rows, cellWidth, cellHeight }`, CSS pixels, **read live at each check**. The same 80 columns are 640 px under WebGL and 672 px under the DOM renderer (S0''), and a stale or guessed cell size gives a wrong verdict. Without a positive cell size every picture is refused. **Source, decided:** `cols`/`rows` from `term`; `cellWidth = parseFloat(screen.style.width) / term.cols` and `cellHeight = parseFloat(screen.style.height) / term.rows`, where `screen` is `term.element`'s `.xterm-screen`. Both renderers write `dimensions.css.canvas` there (`DomRenderer.ts:152`, `WebglRenderer.ts:191`), the same value the addon sizes the pane from. Rejected: `host.clientWidth / term.cols` (counts the padding), and the private `_core._renderService.dimensions` (public API only in ikeTerm's own code, except the one accessor of 11.22; xterm 6.0.0 has no public `dimensions`). The strip's thumbnails use the same cell size.
- **`fitBudget(terminals): { evict, limits }`.** Input per terminal: `usage` = `storageUsage × USAGE_UNIT` (**bytes**), and the listed pictures `{ at, source, bytes, evicted? }`, `at` one app-wide counter. **Do not pass pasted pictures marked `evicted`** (they no longer count; `fitBudget` skips them anyway). `limits[].bytes` is **bytes**: F2 sets `addon.storageLimit = bytes / USAGE_UNIT`, then puts the backstop `2 * TERMINAL_BYTES / USAGE_UNIT` back. That limit is the modelled usage after every cut and every program eviction of the same call, so one setting does it. For a terminal that has program evictions but no entry in `limits`, F2 sets `max(LIMIT_MIN, usage − evicted program bytes) / USAGE_UNIT` itself, clamped to the setter's 0.5 to 1000 (outside it throws `RangeError` inside the write callback), then the backstop.
- **Paste:** `pasteFileOk(file.size)` before the file is read; `planPaste(bytes, mime)` from the header only (`type`: no picture, no line; `pixels`: the AC48 strip line, path still typed); `thumbCells(width, height, cell, grid)` for the tile.
- Constants: `PIXEL_LIMIT`, `TERMINAL_BYTES`, `APP_BYTES`, `SEQUENCE_LIMIT`, `IIP_BYTES_MAX`, `PASTE_FILE_MAX`, `PASTED_MAX`, `MAX_PICTURES`, `MIN_CHARGE`, `USAGE_UNIT`, `LIMIT_MIN`, `REPLAY_MARK`, `TALL_PANES` (11.19). There is no `DA1_REPLY`.

**(c) The advisor's decisions under the PM's delegation** (`PLAN.md` section 6, 2026-12-19; the PM may change them).
1. **XTSMGRAPHICS with SIXEL off.** The addon registers its `CSI ? … S` handler whatever `sixelSupport` says, and `CSI ? 2 ; 1 S` answers the pane's size in pixels (S0'' item 2), a size report that `enableSizeReports: false` does not stop. Options weighed: (i) an `onData` filter that drops `ESC[?…S` replies, rejected (it edits the path of the owner's keys and cannot tell a reply from a typed sequence); (ii) **chosen:** right after each `term.loadAddon(imageAddon)`, `term.parser.registerCsiHandler({ prefix: "?", final: "S" }, () => true)`, disposed with that addon. The newest handler runs first and `true` stops the rest, so every `CSI ? … S` gets no answer, as in a terminal with no addon (the core has none). DA1 needs nothing: the core answers `ESC[?1;2c` (S0''). **The order is the trap:** a switch turned off and on loads a new addon, whose handler is newer than one registered earlier, so the blocking handler is registered again after every load. The proof is AC28's last step (11.9): it fails when the handler comes before the addon. Q1 writes it; F2 runs it before handing over. **The IIP veto has the same trap:** a new addon's OSC 1337 handler is newer than a veto registered before it and would draw first, so the veto too is disposed and registered again after every `loadAddon` (11.3). Q1 adds one assert to AC35's test: after the switch is turned off and on, a `width=2000px` IIP is still refused with the AC22 line.
2. **The larger view is shared with Chat.** One component, `src/components/PictureView.tsx`; Chat's inline zoom (`Chat.tsx:243-247`) moves onto it, so there is no second picture dialog. It is a shell that takes the picture as `children`:
   - built from `ui/dialog`: `Dialog` with `open` and `onOpenChange`, `DialogContent` with an sr-only `DialogTitle` "Ảnh" (the dialog's name stays "Ảnh"), Esc, a click on the backdrop and the X close it, and focus goes back to where it was opened;
   - **the backdrop:** `DialogContent` always renders `<DialogOverlay />` with `bg-black/10`, so F2 adds one optional prop `overlayClassName?: string` to `DialogContent` in `src/components/ui/dialog.tsx`, passed to that overlay; `PictureView` passes `"bg-black/70"`, today's Chat value; every other dialog is unchanged;
   - Chat passes its `<img>` and nothing else (no copy or save there); its own `keydown` listener goes, since the dialog handles Esc. The existing test (`e2e/app.spec.ts:8918-8921`: dialog "Ảnh", Esc closes) must pass unchanged, and Esc must not also close the conversation panel (if it does, `onEscapeKeyDown` stops the event);
   - the terminal passes its canvas and its bar (e).
3. **The evicted program picture.** The addon draws its placeholder pattern on the cells of a picture it no longer holds (`ImageStorage.ts:414`, `showPlaceholder: true`); P0 showed that pattern with no text. AC51 and the PLAN line say "replaced by placeholder text". Options weighed: (i) write a line into the terminal at eviction, rejected (it lands at the cursor, not at the picture, breaks a prompt being typed when a paste evicts, and a full-screen repaint erases it); (ii) a decoration with text at the picture's line, rejected (`registerDecoration` does not work in the alternate buffer, decision 4 (ii)); (iii) **chosen:** the pattern stays on the cells, and the pane's strip shows the notice tile "[ảnh cũ đã bỏ để giữ bộ nhớ]" each time a `fitBudget` call evicts a picture of that terminal (program or pasted), not added again while it is shown. The text is a `tr` literal in `TerminalView.tsx`, not a new `Notice` (F1 stays closed). AC51 says so, with one check in its two tests.

**(d) The 50 MiB check in Chat.** `Chat.tsx:265` reads the whole file with `arrayBuffer()` and no size check. One shared helper in `src/lib/paste.ts` (it already calls `invoke`):
```ts
/** Saves a clipboard or attached image in the paste folder. Over PASTE_FILE_MAX it is refused before it is read. */
export async function saveClipboardImage(file: File): Promise<{ path: string; bytes: Uint8Array }>
```
It calls `pasteFileOk(file.size)` first; when false it rejects with the string `tr(PASTE_TEXT.file)` (a string, not an `Error`, the same shape as an `invoke` rejection, so the existing `String(err)` lines show it as is). Then it reads the bytes once and calls `save_clipboard_image`. `TerminalView`'s `pasteImage` uses `path` and hashes and decodes the same `bytes` (AC44); Chat's `add` uses `path` and shows a rejection in its error line. Q1 adds one Chat row (11.9).

**(e) P0's choices, accepted, and the states F2 builds.**
- **`PictureOverlay`** props: `pictures: PastedPicture<ImageBitmap>[]` (F1's type: the tab's pasted pictures, oldest first; `evicted: true` once the budget dropped it and its `handle` was closed), `cell` and `grid` (live, (b)), `notices: string[]` (translated, newest last), `onOpen(index, opener)`, `onCloseNotice(index)`, `onHide()`. States:
  1. nothing held and no notice: renders nothing;
  2. tiles, newest on the right, each a button with a `<canvas>` sized by `thumbCells`, `aria-label` "Mở ảnh đã dán {n}", `cursor: pointer`;
  3. overflow: the tiles that fit in half the pane's width; a "+{n}" tile 44x36 at the **left** end, labelled "Mở ảnh đã dán {k}" (`k` the newest hidden one), opens the view there;
  4. evicted: a tile 44x36, dashed border, `ImageOff` icon, `role="img"`, `aria-label` "Ảnh đã bỏ để giữ bộ nhớ", `cursor: default`, not a button;
  5. notices: at most 3 text tiles, newest kept, each with an X "Đóng thông báo"; the AC48 line, the alternate-buffer lines of decision 9, and the eviction notice of (c) 3;
  6. "Ẩn ảnh đã dán" (ghost, `EyeOff` icon): releases every pasted picture of the tab, clears the notices, and puts focus back in the terminal.
- **`PictureView`** (the shell of (c) 2) with the terminal's content: a `<canvas role="img" aria-label="Ảnh">` (AC13); a bar with "Ảnh trước"/"Ảnh sau" (outline icon buttons, disabled with one picture) around the counter `{i} / {n}` (numbers only, `aria-live="polite"`), Left and Right too; "Ẩn ảnh đã dán" only when the tab holds pasted pictures; "Chép ảnh" (`Copy`) and "Lưu ảnh…" (`Download`); a `role="status"` line: "Đã chép ảnh.", "Đã lưu ảnh.", or the two error texts in the destructive colour; Cancel in the save dialog shows nothing. A picture that is gone (evicted or released while the view is open) shows the `ImageOff` icon and the text "Ảnh đã bỏ để giữ bộ nhớ" (a `<p>`, not `role="img"`), and "Chép ảnh" and "Lưu ảnh…" are disabled, so a blank PNG is never exported (11.21).
- **The program picture:** `cursor: pointer` over its cells when the program has not turned mouse tracking on, the default cursor otherwise; the hit test reads the registry's anchors and sizes, not the addon, on each move; a click is confirmed with `live(id)` for that picture (gone: the registry is reconciled and nothing opens) (11.20, 11.22).

**(f) `size=` stays strict;** revisit after the Dev app smoke test. The published reference `imgcat` always sends `size=` and `inline=1` first, so it passes; its multipart form is refused (11.13 item 8).

**(g) The Dev app smoke test comes before any "verified" wording.** The EM runs it in the Dev app (WKWebView; `npm run dev:relaunch`, `~/.iketerm-dev` backed up) after F2 and Q2, before the code commit: an IIP with `width=10;height=4;preserveAspectRatio=0`, one with `width=100%`, and one with `width=auto` wider than the pane, each with WebGL on (they check F1's `_resize` port against the real addon); a paste; the larger view from a click and from ⌘⇧O; "Chép ảnh"; "Lưu ảnh…" into a normal folder; the switch off and on. Until it has run, every closing note says "built" or "read from source", never "verified", for anything WebKit. AC12's manual list gains the macOS folder-access cases (AC12).

**(h) Order and files** (11.6 rows updated).

| Step | Owner | Files | After |
| ---- | ----- | ----- | ----- |
| F1 commit | EM | `src/lib/termImages.ts`, `src/lib/termImages.check.ts`; the `check` entry for it, **added to the working-tree line 14 too** (today it is not there), and staged by a hand-made patch against HEAD's line 14 (H6's entry stays unstaged; without the working-tree entry, H6's later `git add` would remove it) | now |
| F2 | frontend-engineer | `TerminalView.tsx`, `terminalPictures.ts` (new, 11.20), `PictureView.tsx` (new), `PictureOverlay.tsx` (new), `Chat.tsx`, `ui/dialog.tsx` (one prop), `src/lib/paste.ts`, `src/lib/terminals.ts`, `src/lib/termImages.check.ts` (only `PENDING_EN`), `src/lib/termImages.ts` (only `addonStore`), `src/lib/addonShape.check.ts` (11.22), `settings/ConfigSections.tsx`, `form.ts`, `SettingsPage.tsx`, `Prefs.tsx`, `src/types.ts`, `src/App.tsx`, `src/lib/en.ts` | F1's commit |
| Q1 | qa-engineer | `e2e/terminal-images.spec.ts`, `e2e/fixtures/terminal-images.ts`, `e2e/mock.ts` | now, beside F2 |
| Q2 | qa-engineer | `e2e/design-frame.ts`, `e2e/capture-design-terminal.spec.ts`, `e2e/capture-design-settings.spec.ts` | F2 |
| Smoke | EM | none (Dev app) | F2, Q2 |
| Code commit | EM | F2, Q1, Q2's spec files, E1, **and G**: the dependency hunk of `package.json` staged by patch (11.6 "`package.json`"), with `package-lock.json` | smoke |
| E2, E3 | EM | as 11.6 | code commit |

Q1 and F2 never edit the same file. Q1 finds the strip by role and name (tiles "Mở ảnh đã dán {n}", the evicted `img` "Ảnh đã bỏ để giữ bộ nhớ", notices by text, "Đóng thông báo", "Ẩn ảnh đã dán") and the view as the dialog "Ảnh". The mock's `save_picture` records the call and returns `true`; `load_config` gains `terminalImages`.

**Not verified (added):** F1's `_resize` port against the real addon in a browser (the smoke test and AC8 show it); whether `preventDefault()` on the decode rejection also stops its `error` event (S0'' item 6; if Q1's no-page-error test fails, F2 adds the matching `error` listener under the same condition); the macOS temp-file case of (a).

**For `security-reviewer`:** new since 11.17: the `CSI ? … S` blocking handler (it only swallows); the `ui/dialog` prop (styling only); the Chat size check (narrows); `save_picture`'s temp file and rename in the chosen folder (R2, pushed).

### 11.19 Revision after the delta security review of F1 (2026-12-19)

F1 is committed (`d82a8eb4`) with these rule changes; they win over 11.17's rules and over the lines of 11.3 and 11.18 (b) they touch (11.10 bu).
- **`name=`:** any well-formed base64 `name` within the 1024-character field cap passes, whatever it decodes to (a path, a URL, a NUL). The published reference `imgcat` sends `name` as base64 of the path as typed, and nothing in ikeTerm or the addon reads it. A `name` that is not well-formed base64 is still refused silently. AC27 now says the name is never read, not that the picture is refused; AC13 is unchanged (the name is never shown).
- **Height bound (new):** a drawn picture taller than `TALL_PANES * rows * cellHeight` (`TALL_PANES = 4`) is refused as `tooBig` (reason `too-tall`, the AC22 line). The addon does one `lineFeed()` per drawn row (`ImageStorage.addImage`), so the 160-byte `width=1px;height=374999;preserveAspectRatio=0`, under 6 Mpx, would push the whole scrollback away. `auto` sizes always fit one pane. AC8 and AC22 carry the bound; AC8's check adds that sequence.
- **The mark inside a CSI:** the guard tracks CSI too, so a mark that comes inside an open CSI has its dropped `ESC` replaced by `ESC \` like in a string: `ESC[1<mark>mhello` keeps `mhello` (11.3).
- **The mark's cost:** compared one UTF-16 unit at a time; `termImages.check.ts` bounds a worst-case input at 10 s (11.3).

For F2: no change to 11.18's contract or to the F2 row of 11.6. F2 shows `too-tall` like any `tooBig` (the verdict carries it), and needs no `name` handling.

### 11.20 As built after F2 and Q1's first run (2026-12-19)

F2 is built; Q1 ran 45 of 46 (one product bug is with F2). The criteria are set to what the build holds (11.10 bv).
- **Broken body (11.1 decision 7, 11.12 item 20):** the promise "raises no page error" cannot hold. xterm rethrows a handler's rejection through `queueMicrotask` (`WriteBuffer.ts:214-216`), and S0'' item 6 recorded two page errors per broken picture (`error` and `unhandledrejection`, "The source image could not be decoded."). F2 removed the page-wide listener on the security reviewer's advice: it never fired for that case and would hide unrelated rejections. **Rule:** nothing drawn, nothing held, the next picture draws, the terminal keeps working; the addon's page errors for a broken body are accepted and stay in the web console, with no effect the owner sees. Q1's test allows exactly that message and fails on any other page error.
- **AC15:** 0.9.0 keeps a picture whole in storage and cuts it on screen after a narrower resize. Rule: still held and painted (cut at the edge), and the layer is never wider than the pane. The hook's `cols` is `ceil(drawn width / cellWidth)` (less 1e-6 before the ceil since 11.23), with no cut, so it may exceed `term.cols`.
- **AC35, the switch turned off (as built, `TerminalImages.#unload`):** the addon is disposed (its layer and storage go), every program entry is dropped, every pasted picture is released (`hide()`: bitmaps closed, strip and notices cleared). The veto stays, so a later picture gets "[ảnh: đang tắt]". Turning it on loads a new, empty addon: nothing comes back.
- **`src/components/terminalPictures.ts`** (renamed from `terminalImages.ts`; class `TerminalImages`, one per terminal, owned by `TerminalView`): the guard and the write queue, the addon and its handlers, the live grid, anchors, reconcile and budget, pasted pictures, the strip state, the hit test and the DEV hook (11.5; F2's file list in 11.6 and 11.18 h).
- **Notices** are written only when the terminal's write queue is empty, so a line never lands after later output (since 11.23 through `noticeQueue`). **Known gap (minor):** a notice can still fall inside a sequence the host split across two chunks (the guard exposes no "in ground" state); accepted for this step.
- **`IIP_BYTES_MAX` is 7 000 000 decoded bytes** (about 9.33 million base64 characters, under the core's 10 000 000-unit handler limit), and it is the addon's `iipSizeLimit`. So the core's skip past 10 million units can never hand the addon a picture the veto did not see: the addon refuses it by its own limit (with the guard's 8 MiB cut lower still).
- **Hit test:** hover reads the registry (anchors and drawn sizes); a click is confirmed before the view opens (`extractTileAtBufferCell` then; `live(id)` since 11.22).

### 11.21 The liveness probe and the last fix round, as built (2026-12-19)

- **`extractTileAtBufferCell` has a side effect.** The addon's `ImageRenderer.extractTile` calls `_rescaleImage`, which keeps a second, rescaled canvas when the cell size differs from the one the picture was drawn at, and `storageUsage` counts both (`ImageStorage.ts:180`). e2e saw 50.83 MB become 52.56 MB (+1.73 MB) and a total of 68 561 976 bytes, over 64 MiB, in 3 of 6 runs. S0'' item 6b ran with one cell size, so it did not show this; its consequence ("the probe uses the tile read") is withdrawn (11.1 decision 6, 11.17), and the spike record only gets a one-line note under item 6b (EM's file; the record is not rewritten).
- **As built (`terminalPictures.ts`), superseded by 11.22 for the probe and the click:** ~~`probe()` reads each entry with `getImageAtBufferCell`; a click uses `extractTileAtBufferCell`~~; both are now `live(id)`. A new `#watch()` re-runs the budget after a render when `storageUsage` rose since the last budget run, because the addon can still grow by rescaling visible pictures.
- **The last fix round, as built:**
  - the larger view of a picture that is gone shows `ImageOff` and "Ảnh đã bỏ để giữ bộ nhớ" (a `<p>`, not `role="img"`) and disables "Chép ảnh" and "Lưu ảnh…", so no blank PNG is exported (11.18 e);
  - notices held for the write queue are joined into one write;
  - the pending-write count is decremented in a `catch` too, so a failed write cannot hold the notices back for good;
  - the Agents drawer's mousedown guard ignores targets inside a dialog (`AgentsBoard.tsx`), so a click in the shared picture view does not close the drawer;
  - closing the last notice tile returns focus to the terminal.
- **Q1 titles cited by the FRD:** five added in 11.9 (marked 11.21) and placed in the J flows (11.6 E2). The `load_config` title is replaced by `no terminal exists and no picture is held until load_config answers, then the first picture draws`; `imagesOn()` defaulting to false for a terminal made before the answer is not reached in e2e and stays unit-level, not exercised.
- **Q2:** frames `terminal.picture-view` (J2), `terminal.pasted-pictures` (J3) and `settings.terminal-images` (settings flow E6, the `#set-images` switch in the Agent group) are captured, with `docs/design/frames/css/47431b830a.css` and `9b47fb1ebd.css` (11.6 E2).

### 11.22 One read-only accessor into the addon (2026-12-19; advisor, on the PM's delegation; the PM may overrule)

**Why.** The security delta review (blocking) found that the 11.21 probe can be made to allocate gigabytes: `getImageAtBufferCell` copies a whole canvas per registry entry. Options weighed: (i) keep public calls only and probe less often, rejected (one probe still copies up to 256 large canvases); (ii) drop the probe and trust `storageUsage` alone, rejected (the registry could no longer tell which picture is gone, so AC51's age order breaks); (iii) **chosen:** a narrow exception to 11.18's "public API only": one read-only accessor into the addon's own picture map. Recorded in `PLAN.md` section 6 (2026-12-19).

**The accessor (as built by F2).**
- `addonStore(addon)` in `src/lib/termImages.ts` reads `addon._storage._images` (a `Map<number, { orig, actual, tileCount, bufferType }>`) and `addon._storage._lastId`. Read only: it never writes, calls or evicts through them.
- **Bounds of the exception:** that one accessor; `@xterm/addon-image` pinned at exactly `0.9.0`; feature-detected: `_images instanceof Map && Number.isInteger(_lastId)`, else it **fails closed**: the addon is disposed and the setting-off path is taken (no picture draws, the AC35 line shows); `src/lib/addonShape.check.ts` loads the installed addon and fails if the shape changes. Any other private read needs a new decision.
- **Ids:** in `#vet`, on a pass, the entry gets `id = nextId()` (`_lastId + 1`) **before** `#anchor()`. This holds because xterm pauses the parser on the Promise `IIPHandler.end` returns, so no other picture is stored in between. `#anchor` drops an earlier entry with the same id.
- **Probe:** `live(id)` per registry entry: a map lookup, at most 256, no canvas copy. A click confirms with `live(id)`. `getImageAtBufferCell` and `extractTileAtBufferCell` are no longer used (11.1 decision 6, 11.17, 11.21).
- **The 256 cap on the addon:** when the addon holds `>= MAX_PICTURES` (256) pictures, the veto refuses (returns `true`: nothing drawn, no cursor move, no reply) and writes a fixed notice, "too many pictures" (Vietnamese text from F2, through `tr`, with its English entry).
- **`#watch()`** runs the budget after a render when `storageUsage > #seen` (the usage at the last run), and skips only while a run is in progress or no addon is loaded.
- **DEV hook:** `window.__ikeTermImages.addon(tab?)` returns `{ pictures, usage }` (11.4 item 6).

**Known limits, accepted.**
1. **Zoom rescale spike:** `_rescaleImage` (`ImageRenderer.ts:275`) runs inside `render` for every visible picture, before our microtask. `actual` grows with the square of the cell size, and the addon's `pixelLimit` does not cap it: a 6 Mpx picture at three times its cell size is about 216 MB for one frame. Neither the backstop nor the addon's `_evictOldest` runs there. ~~Bound: the largest font ratio the app allows.~~ **Mitigated (11.23):** before every font change each addon's limit is lowered by `growLimit`, so after the rescale it fits the tab's share; what is left is limit 1b and limits 7 to 9.
   - **1b. A cell-size change with no font change:** the addon's cell size is `round(device canvas / dpr) / cols` (`WebglRenderer.ts:599`), and `_rescaleImage` compares it with a strict `!==`. A resize, a split, a move to another monitor, or the fall back to the DOM renderer after a WebGL context loss can copy every visible picture with no font change and no lowering: a peak of about twice the tab's share for one frame.
2. **GC:** a replaced `actual` canvas is freed only when GC runs, and `storageUsage` no longer counts it.
3. **The refusal at 256 pictures** lasts until pictures scroll out, a reset (RIS), or the switch is turned off and on: a read-only accessor cannot evict.
4. **The view lists a picture overwritten by text:** it stays held and charged in the addon, so it stays in the view.
5. **The addon decodes before the veto:** up to `IIP_BYTES_MAX` (7 000 000 bytes) is decoded before our veto runs at `end`.
6. **Past 10 000 000 characters** xterm hands an OSC to the addon without calling our handler. Only the guard's 8 MiB `SEQUENCE_LIMIT` covers that, so every writer of program bytes must go through the guard.
7. **Rescale on the next draw (11.23):** a scrolled-out picture and a hidden tab rescale when they are next drawn, and nothing lowers the limit again at that moment. A `display:none` tab can keep the old cell size if xterm falls back to its DOM measure strategy.
8. **Font family change (11.23):** the worst case assumes the cell area does not grow, but line heights of fonts differ by up to about 13%; F2 adds a margin of 1.3 to `growLimit` for a family change.
9. **The true cost of a rescale** is above the step ratio: `_rescaleImage` always scales from the size the picture was stored at (`origCellSize`), so each `ProgramPicture` records `term.options.fontSize` at `#anchor` and `growLimit` uses the ratio to that stored size (11.23).

Limits 1b, 7, 8 and 9 each last one render frame: `#watch` runs the budget after the render and evicts back to it. Accepted.

### 11.23 Font changes, notices and cell counts, as built (2026-12-19)

- **Lowering before a font change.** `growLimit(budget, storedFonts, nextFont) = budget / (1 + max((nextFont / storedFont)²))` over the tab's held pictures. `beforeFontChange(next)` runs on **every** font change (`zoomFont`, `setTerminalFont`), **before** the options are set. It lowers each addon's `storageLimit` to `growLimit(min(TERMINAL_BYTES, the tab's share), …)` and puts the backstop back at once. The addon's `_rescaleImage` never checks the limit, so setting the limit is the only eviction. When pictures were dropped, `evicted()` writes the AC51 notice tile.
- **The stored size:** each `ProgramPicture` records `term.options.fontSize` at `#anchor`, because `_rescaleImage` always scales from the size the picture was stored at (`origCellSize`), so the true cost of a rescale is above the ratio of one step.
- **`noticeQueue(cap = 64)`** (`queue`, `settle`, `take`) replaces the earlier ad hoc queue: "too many pictures" is shown once per batch, and the count resets when the queue drains.
- **`cellsOf`** takes 1e-6 off before the ceil. In WebKit a canvas width divided by its columns can read 113.00000000000001, and the hook reported 114 columns on a 113-column grid. The addon's `_resize` fits to the integer canvas width, so the drawn width never exceeds the pane.
- **`#anchor`** drops every entry the addon no longer holds; **`probe`** is `live(id)` (11.22).
- **Known limits** 1b and 7 to 9 are in 11.22's list; limit 1 is mitigated by the lowering above.
- **Test evidence:** Playwright's WebKit with WebGL off, 57 tests (11.11); the app's own WKWebView is the Dev app smoke test and the manual list (AC12).

**Tests:** three Q1 rows in 11.9 (AC23, titles from Q1); `addonShape.check.ts` (its `check` entry staged by the EM by patch, as in 11.6). **For `security-reviewer`:** the accessor's bounds above, and limits 1 and 5.

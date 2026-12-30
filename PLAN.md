# ikeTerm — Plan

Terminal desktop cá nhân, chạy local trên macOS và Windows, tối ưu cho vibecoding với Claude Code CLI, nhiều agent song song trên nhiều git worktree.

- Trạng thái: Phase 0 đến 7 đã code, đã commit và push `main`. Gate B đạt 2026-10-15 (theo bạn báo). Phase 8 hoãn, chỉ chạy `tauri dev`. Nhiều mục chưa kiểm tay trên app thật, danh sách ở `HANDOFF.md`. Kế hoạch cải tiến đợt 2 ở mục 11.
- Cập nhật: 2026-10-16.
- Chế độ: LOCAL_ONLY. Chỉ dùng trên thiết bị của chủ repo. Không publish, không phát hành công khai.

## 1. Mục tiêu

Thay Terminal.app hoặc iTerm cho việc vibecoding với Claude Code. Khác biệt so với terminal thường:

- Chạy `claude` trong tab như terminal bình thường.
- Mỗi task một worktree, mỗi worktree một agent. Thấy trạng thái cả cây cùng lúc.
- Biết mỗi agent đang busy hay idle, đã đổi những file nào, tốn bao nhiêu token.
- Hỏi Claude về một đoạn output đã chọn, không cần copy qua lại.
- Nhẹ. Dùng login Claude có sẵn, không cần API key.

## 2. Trạng thái hiện tại

Đã kiểm chứng (2026-10-14):

- Remote `origin` là `https://github.com/hakienit/ikeTerm.git`. Repo GitHub rỗng, chưa có commit.
- Local: đã `git init`, branch `main`, chưa commit.
- Untracked: `CLAUDE.md`, `LES-AGENT.md`, `PLAN.md`, `package.json`, `package-lock.json`, `node_modules/`. `CLAUDE.md` và `LES-AGENT.md` là file của bạn, chưa sửa.
- `package.json` còn deps Electron: `electron` 44.7.2, `electron-builder` 26.15.3, `node-pty` 1.1.0. Deps xterm đã có: `@xterm/xterm` 6.0.0, `@xterm/addon-fit` 0.11.0.
- `node_modules/electron/dist` chưa có. Electron binary chưa tải.
- Máy: macOS arm64, Node v26.8.1, npm 11.19.0, git 2.54.0, Xcode CLT đã cài. `git worktree` hoạt động.
- `claude` CLI 2.1.299 nằm trong PATH của shell (qua nvm). App mở từ Finder có thể không thấy PATH này. Xem rủi ro.
- Rust chưa cài (`rustc`, `cargo` không có).
- `ANTHROPIC_API_KEY` không set trong shell hiện tại.

Dữ liệu local của Claude Code, đã kiểm tra cấu trúc (chỉ xem key, không đọc nội dung hội thoại):

- `~/.claude/projects/<cwd đã mã hóa>/<sessionId>.jsonl`: transcript. Dòng `assistant` có `message.usage` (`input_tokens`, `output_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`) và `message.model`. Dòng có `cwd`, `gitBranch`, `timestamp`. Kiểm tra trên 1 session của repo này.
- `~/.claude/sessions/<pid>.json`: session đang sống. Có `pid`, `sessionId`, `cwd`, `status` (giá trị đã thấy: `idle`, `busy`), `startedAt`, `updatedAt`. Kiểm tra trên 3 file.
- Trong các key đã thấy, transcript không có số quota còn lại. Không đọc được quota subscription từ các file này.
- Đây là định dạng nội bộ của Claude Code, không có tài liệu đảm bảo ổn định. Xem rủi ro.

Chưa kiểm chứng:

- Gate `claude -p` khi spawn từ app. Build Windows. Số đo size và RAM.
- Hành vi `status` ngoài hai giá trị `idle` và `busy` đã thấy.

## 3. Phạm vi

### 3.1 V1: dùng được ngay

**Terminal**

- Shell mặc định: zsh trên macOS, PowerShell trên Windows.
- Render bằng WebGL (xterm.js).
- Copy và paste theo phím của từng OS (bảng ở mục 4).
- Click link mở trình duyệt.
- Tìm trong scrollback.
- Zoom font.
- Kéo thả file vào tab thì chèn đường dẫn.
- Cmd+V (Ctrl+Shift+V trên Windows) với ảnh trong clipboard thì lưu ảnh vào `~/.iketerm/paste` (xóa file quá 1 ngày) và dán đường dẫn đã quote, không Enter.

**Repo, tab và project**

- Mở folder repo. Danh sách repo gần đây.
- Tab mới, đóng, chuyển bằng phím tắt.
- Preset: "Shell" và "Claude" (chạy `claude`).
- Hỏi xác nhận khi đóng tab Claude đang busy.

**Worktree và agent**

- Tạo task mới: nhập tên task, app chạy `git worktree add` với branch cùng tên (sửa được), rồi mở tab Claude trong worktree đó.
- Path mặc định: `~/iketerm/workspaces/<repo>/<tên task>` (trước 2026-11-16 là `~/.iketerm/worktrees`). Đổi được trong config. Worktree nằm ngoài repo nên không sửa `.gitignore`.
- Mở worktree đã có từ `git worktree list`.
- Xóa worktree: chỉ xóa thư mục, không xóa branch. Nếu có thay đổi chưa commit hoặc commit chưa push thì chặn và yêu cầu xác nhận.
- Lệnh chạy sau khi tạo worktree (ví dụ `npm install`): cấu hình trong config, mặc định trống.
- `maxBusyAgents` (mặc định 3): khi số agent busy vượt ngưỡng thì hiện cảnh báo về quota. Không chặn.

**Cây theo dõi (tracking tree)**

- Sidebar hiển thị: repo → worktree → tab.
- Mỗi worktree hiện: branch, số file đã đổi, ahead/behind so với upstream.
- Mỗi tab Claude hiện: busy, idle, hoặc không có session.
- Dữ liệu cập nhật mỗi 3 giây khi cửa sổ đang hiển thị. Khi app ẩn thì dừng polling.
- Click một node để chuyển tới tab tương ứng.

**Claude**

- Tab Claude dùng login subscription có sẵn.
- Hỏi Claude: chọn text, app chạy `claude -p`, kết quả hiện ở panel. Có nút Copy và Chèn vào tab. Không tự chạy lệnh.
- Khi chạy Claude, bỏ `ANTHROPIC_API_KEY` khỏi env. Có thể tắt trong config.
- Có nút Hủy và timeout cho `claude -p`.

**Usage và session**

- Đọc transcript `.jsonl` theo tăng dần: lưu byte offset từng file, chỉ đọc dòng mới.
- Mỗi session hiện: repo, worktree, branch, model, thời gian bắt đầu và cuối, số lượt, token input, output, cache create, cache read.
- Tổng hợp theo: hôm nay, 7 ngày, từng worktree, từng model.
- Chỉ lưu số liệu trong `~/.iketerm/usage.json`. Không lưu nội dung prompt hay code.
- Hiển thị theo token, không hiển thị tiền. Đây là token đã dùng, không phải số tiền bạn trả khi dùng subscription.
- Không hiển thị quota còn lại. Ghi nhãn rõ trong UI.

**Config và đóng gói**

- `~/.iketerm/config.json`: preset, shell, cỡ font, bỏ API key, `worktreeRoot`, `worktreePostCreate`, `maxBusyAgents`.
- `~/.iketerm/state.json`: repo gần đây, tab đã mở.
- `~/.iketerm/usage.json`: tổng hợp usage và offset từng file. Quyền file `600`.
- App không tự gọi mạng. Chỉ `claude` CLI gọi ra ngoài.

### 3.2 Tương lai (theo ưu tiên)

Gần (sau v1, vài tuần):

1. Khôi phục phiên: tab, worktree, preset khi mở lại app.
2. Thông báo khi agent chuyển từ busy sang idle, khi app ở background.
3. Xem diff: panel `git diff` của worktree, chỉ xem.
4. Hỏi Claude khi lỗi: nhận diện stack trace, hiện nút "Hỏi Claude giải thích".
5. Prompt snippet: lưu prompt hay dùng, chèn vào tab Claude bằng một cú bấm.
6. Gửi một prompt tới nhiều worktree cùng lúc (fan-out).
7. Hỗ trợ merge: hiện conflict, nút mở branch để so sánh. Merge vẫn do bạn làm.

Xa (chỉ làm khi thật sự cần):

8. Chia pane trong tab, ngang hoặc dọc.
9. Task runner cho lệnh như `npm run dev`: xem trạng thái, restart.
10. Đồng bộ config giữa macOS và Windows.
11. Settings UI thay vì sửa JSON.
12. Tìm lịch sử output xuyên tab, lưu log ra file.
13. Biểu đồ usage theo ngày và tuần.
14. Voice input chạy local.

### 3.3 Không làm

- Auto-update, code signing, cloud sync, SSH remote, plugin system.
- Lý do: LOCAL_ONLY và chưa có nhu cầu. Thêm lại khi có lý do cụ thể.
- App không tự push, không tự merge, không tự xóa branch.

## 4. Kiến trúc

```
React (WebView)                              Rust core (Tauri)
  TabBar, TerminalView (xterm, một tab)        pty.rs: portable-pty, một PTY mỗi tab
  RepoTree (sidebar)                           git.rs: worktree list/add/remove, status
  ClaudePanel (Hỏi Claude)                     claude.rs: claude -p
  UsageView                                    agents.rs: đọc ~/.claude/sessions
        ── invoke (lệnh) ──▶                   usage.rs: đọc transcript theo offset
        ◀── event: pty-data:<id>, tree-update, usage-update ──
```

Stack:

- Tauri 2. WebView của hệ thống: WebKit trên macOS, WebView2 trên Windows.
- React 19, TypeScript, Vite.
- xterm.js: `@xterm/xterm`, `@xterm/addon-fit`, `@xterm/addon-webgl`, `@xterm/addon-search`, `@xterm/addon-web-links`.
- Rust: `portable-pty` (ConPTY trên Windows), `serde`, `serde_json`.
- Không dùng file watcher. Polling đủ cho vài agent và ít code hơn.

Cấu trúc repo dự kiến:

```
ikeTerm/
  src/                  React UI
    components/         TabBar, TerminalView, RepoTree, ClaudePanel, UsageView
    lib/                wrapper invoke/event, đọc config
  src-tauri/
    src/
      main.rs
      pty.rs            spawn, write, resize, kill
      git.rs            worktree list/add/remove, status, ahead/behind
      agents.rs         đọc ~/.claude/sessions, map pid và cwd
      usage.rs          đọc transcript theo offset, gom số liệu
      claude.rs         chạy claude -p
    tauri.conf.json
  config.example.json
  PLAN.md
```

Ranh giới:

- Rust không biết gì về UI. React không chạm PTY, git hay file của Claude trực tiếp. Mọi thao tác đi qua command Rust.
- Tab Claude chạy `claude` làm process PTY trực tiếp, không qua shell. Nhờ vậy pid của tab trùng pid trong `~/.claude/sessions`, map chính xác.
- Tab Shell không gắn session.
- Khi `claude` thoát, tab hiện "Claude đã thoát" và nút mở lại. Không tự đóng tab.

Model dữ liệu:

- `Repo`: path, tên.
- `Worktree`: repoPath, path, branch, `source` (`app` hoặc `manual`).
- `AgentTab`: tabId, pid, sessionId, worktreePath, status (`busy`, `idle`, `none`).
- `SessionUsage`: sessionId, cwd, branch, models, startedAt, lastAt, turns, tokens (`input`, `output`, `cacheCreate`, `cacheRead`).

Phím tắt:

| Chức năng | macOS | Windows |
|---|---|---|
| Copy | Cmd+C | Ctrl+Shift+C |
| Paste | Cmd+V | Ctrl+Shift+V |
| Đóng tab | Cmd+W | Ctrl+Shift+W |
| Tìm | Cmd+F | Ctrl+Shift+F |
| Zoom | Cmd +/- | Ctrl +/- |
| Chuyển tab 1–9 | Cmd+1…9 | Ctrl+Shift+1…9 |
| Hỏi Claude về text đã chọn | Cmd+Shift+A | Ctrl+Shift+A |
| Mở nhanh (Quick Launch) | Cmd+T | Ctrl+Shift+T |

Ctrl+C không dùng để copy trên cả hai OS, để shell nhận SIGINT.

## 5. Phase

Mỗi phase có tiêu chí xong và mức kiểm chứng theo LES verification tier (1 đến 5).

### Phase 0: Setup và gate (tier 2, 4)

- [x] Gỡ `electron`, `electron-builder`, `node-pty` khỏi `package.json` (2026-10-14). `npm install` đã gỡ 286 package khỏi `node_modules` và cập nhật lock. Chưa xóa `node_modules/` và `package-lock.json`, chờ xác nhận. **Cần bạn xác nhận** trước khi xóa `node_modules/` và `package-lock.json`. Đây là file untracked của bạn, sinh lại được bằng `npm install`.
- [x] Cài Rust bằng rustup trên macOS (rustc 1.99.0, 2026-10-14). Windows: chưa làm.
- [ ] Windows: cài MSVC Build Tools, kiểm tra WebView2.
- [x] Scaffold Tauri 2 + React 19 + Vite + TypeScript. `npm run build` và `cargo test` pass (2026-10-14, macOS).
- [ ] **Gate A (macOS):** đạt một phần. Lần đầu 2026-10-14 trả `ok`. Các lần đo sau, cùng lệnh `claude -p --model claude-haiku-5-5 "reply ok"` với env sạch, lỗi `400 system.4.type` khoảng 1/3 số lần, có và không có stdin. Xem rủi ro. Windows: chưa làm.
- [x] **Gate B (macOS):** đạt 2026-10-15. Mở `ikeTerm.app` bản release (`src-tauri/target/release/bundle/macos/`) không từ terminal, tạo tab Claude, chạy được. Người dùng báo, tôi chưa tự quan sát.
- Xong khi: `tauri dev` mở cửa sổ React trên cả hai máy, qua cả Gate A và Gate B. Nếu Gate A hoặc B không qua thì Phase 3 và Phase 4 phải thiết kế lại.

### Phase 1: Terminal core (tier 2, 4)

- [x] `pty.rs`: spawn, write, resize, kill. Output stream qua event `pty-data:<id>`.
- [x] `TerminalView`: xterm + FitAddon + WebglAddon. Gửi resize khi đổi kích thước.
- [x] Keymap theo OS (mục 4). Chưa kiểm tay Cmd+C, Cmd+V.
- [x] Một test Rust: spawn `echo`, đọc output, assert chuỗi mong đợi. `cargo test` 2/2 pass (2026-10-14).
- Xong khi: `ls`, `vim`, màu sắc, đổi kích thước, Ctrl+C, dán nhiều dòng đều đúng. Chạy được trên cả hai OS.

### Phase 2: Repo và tab (tier 2, 4)

- [x] Mở folder repo bằng dialog native. Kiểm tra là git repo (`git.rs`, `repo_root`). Chưa kiểm tay.
- [x] Tab state và phím tắt tab. Chưa kiểm tay.
- [x] Preset đọc từ `config.json` (`config.rs`, mẫu ở `config.example.json`). Thiếu file thì dùng preset mặc định.
- [x] Lưu và hiện repo gần đây trong `state.json` (`state.rs`). Chưa kiểm tay sau khi restart.
- Xong khi: mở 5 tab, chuyển và đóng đúng. Danh sách repo gần đây còn sau khi restart app. Chưa kiểm tay (đang chờ bạn test từ Finder).

### Phase 3: Hỏi Claude (tier 3)

- [x] `claude.rs`: chạy `claude -p "<prompt>"`, đưa text chọn qua stdin. Bỏ `ANTHROPIC_API_KEY` khỏi env theo config (`ask.dropApiKey`). Unit test 12/12 pass. Test thật với haiku chưa pass, xem rủi ro.
- [x] Timeout và nút Hủy (kill process). Unit test cho cả hai pass. Chưa kiểm `ps` trên app thật.
- [x] Báo lỗi rõ khi không tìm thấy `claude`, chưa login, hoặc hết quota (`failure_message`, có test). Chưa thử với lỗi thật.
- [x] `ClaudePanel` (`AskPanel`): hiện kết quả, nút Copy, nút Chèn vào tab. Chèn dùng bracketed paste, không kèm Enter. Build pass, chưa kiểm tay.
- Xong khi:
  - Chọn output 50 dòng thì có câu trả lời.
  - Bấm Hủy thì process `claude` biến mất (kiểm tra bằng `ps`).
  - Chèn không tự chạy lệnh.
  - Thiếu `claude` thì hiện thông báo, app không crash.

### Phase 4: Worktree và agent (tier 2, 3)

- [x] `git.rs`: `worktree_list`, `worktree_add`, `worktree_check` (dirty và unpushed), `worktree_remove`. Test Rust: parse `worktree list --porcelain` và vòng đời worktree (dirty bị chặn, branch còn). `cargo test` pass (2026-10-15).
- [x] Nút "Task mới" (`NewTaskDialog`): tạo worktree, chạy `worktreePostCreate` trong tab Setup nếu có, mở tab Claude. Chưa kiểm tay.
- [x] Mở tab trong worktree đã có: bấm tên branch ở sidebar, hoặc `Cmd+J`. Có tab thì chuyển tới, chưa có thì mở tab Claude. Có e2e test.
- [x] Xóa worktree: chặn khi chưa commit hoặc chưa push (hỏi xác nhận), không xóa branch. Chưa kiểm tay.
- [x] Cảnh báo khi số agent busy vượt `maxBusyAgents` (status bar). Chưa kiểm tay.
- Đã sửa (2026-10-15): xóa worktree kill PTY của các tab trong đó trước khi gọi `git worktree remove`, vì Windows khóa thư mục đang là cwd của một process. Có e2e test kiểm thứ tự. Chưa thử trên Windows thật.
- Xong khi:
  - Tạo 3 worktree từ UI: `git worktree list` khớp, mỗi tab Claude có cwd đúng.
  - Xóa worktree có file chưa commit: app chặn. Xóa worktree sạch: thư mục biến mất, branch còn.

### Phase 5: Cây theo dõi (tier 3)

- [x] `pty.rs`: `pty_spawn` trả pid, emit `pty-exit:<id>`. Tab hiện "[Process đã thoát]" và nút "Mở lại", không tự đóng.
- [x] `agents.rs`: `agent_status(pids)` đọc đúng `~/.claude/sessions/<pid>.json` cho pid của tab (không quét thư mục, không chạm file `.key`). Parse tolerant, file lỗi thì `eprintln` rồi bỏ qua. Test fixture pass.
- [x] Map `pid` tab với `pid` session. Tab Claude chạy `claude` trực tiếp làm process PTY. **Chưa kiểm trên app thật** rằng pid của PTY child trùng pid trong session (cần `node` shebang giữ pid qua exec).
- [x] `git_status`: `worktree_status(paths)` dùng `git status --porcelain=v2 --branch`, gọi tuần tự, `--no-optional-locks`. Test parse pass.
- [x] Sidebar: spinner (busy), chấm xám (idle), chấm vàng (status khác, hiện tên gốc), `±file ↑ahead ↓behind` cạnh branch, "N agent đang chạy" ở header.
- [x] Polling 3 giây, dừng khi `document.hidden`, chỉ cho worktree của repo đang chọn.
- [x] Đóng tab Claude đang busy thì hỏi xác nhận.
- [x] Env của tab: bỏ `CLAUDECODE`, `CLAUDE_CODE_*` cho mọi tab, bỏ `ANTHROPIC_API_KEY` cho tab có command khi `ask.dropApiKey`.
- Xong khi (chưa kiểm):
  - 3 agent cùng chạy: badge khớp `status` trong session, lệch không quá khoảng 3 giây.
  - Sửa 2 file trong worktree: số file đổi khớp `git status --porcelain`.
  - Thoát một Claude: badge biến mất, tab hiện "đã thoát".
  - Khi app ẩn, không có lệnh git hay đọc `~/.claude` nào được gọi (kiểm tra bằng log).
- Còn mở: click node worktree để chuyển tab (hiện chỉ click tab). Chưa rõ status "cần bạn" có tồn tại trong session file không; chấm vàng sẽ lộ giá trị lạ khi gặp.

### Phase 6: Usage và session (tier 2, 3)

- [x] `usage.rs`: đọc `~/.claude/projects/<project>/<session>.jsonl` theo offset. Chỉ lấy dòng `type = assistant` có `message.usage`, bỏ model `<synthetic>`, dòng JSON lỗi bỏ qua, dòng cuối chưa có newline đợi lần sau. File ngắn lại thì đếm lại từ đầu.
- [x] **Dedupe theo `message.id`.** Claude Code ghi một dòng cho mỗi content block của một reply, các dòng lặp cùng id và cùng usage. Đo trên 1 session: 420 dòng assistant nhưng 141 id. Cộng thẳng sẽ đếm dư khoảng 3 lần. Các dòng lặp liền nhau (0 trường hợp không liền trên 17 file), nên chỉ lưu `last_msg_id` mỗi file.
- [x] Gom theo session, giờ UTC và model. Cwd và branch lấy từ dòng. Tên session lấy từ tên file.
- [x] `usage.json`: số liệu và offset từng file, ghi qua file tạm rồi rename, quyền `600`. Không lưu nội dung.
- [x] `UsageView` (nút biểu đồ ở thanh trên, `Cmd+Shift+U`): hôm nay, 7 ngày, theo worktree, theo model. Nhãn "token, không phải tiền" và "không có quota". Chỉ đọc transcript khi hộp thoại mở, làm mới mỗi 10 giây.
- [x] Test Rust bằng fixture JSONL: tổng đúng, dòng lặp, dòng nhiễu, chạy lại không đếm trùng, thêm dòng thì tăng, dòng dở, reload `usage.json`, quyền 600, file bị thay.
- [x] Kiểm với session thật (2026-10-15, macOS): `1aaa2a73-…jsonl`, model `claude-haiku-5-5`. Rust và Python cho cùng kết quả: turns=35 in=80 out=88048 cc=155725 cr=3137970.
  - Rust: `IKETERM_TRANSCRIPT=<file> cargo test real_transcript_totals -- --ignored --nocapture`
  - Python: đếm `type=assistant`, bỏ id đã gặp và `<synthetic>`, cộng bốn trường `usage`.
- Chưa kiểm: số trong UI (mới kiểm tầng Rust), session đang chạy tăng sau khi agent trả lời, thời gian quét lần đầu trên toàn bộ `~/.claude/projects` (369 MB).
- Giới hạn đã biết: transcript sub-agent (thư mục con) không được đếm. "Hôm nay" cắt theo giờ nguyên, đúng với múi giờ lệch nguyên giờ.
- Xong khi: số trong UI khớp script ở trên, chạy lại không đổi số, session đang chạy thì số tăng.

### Phase 7: Tiện ích nhỏ (tier 2)

Code xong 2026-10-15, `npm run build`, `cargo test`, `cargo clippy` pass. **Chưa kiểm tay tính năng nào.**

- [x] Zoom font: `Cmd +/-/0` (macOS), `Ctrl +/-/0` (Windows). Một cỡ chung cho mọi tab, lưu trong `localStorage`, giới hạn 8 đến 32.
- [x] Tìm trong scrollback: `Cmd+F` (macOS), `Ctrl+Shift+F` (Windows). Thanh tìm của tab đang chọn. Enter là kết quả sau, Shift+Enter là kết quả trước, Esc đóng. Đổi tab thì thanh đóng.
- [x] Link: **Cmd+click** (macOS) hoặc **Ctrl+click** (Windows) mở trình duyệt, không phải click thường. Lý do: click thường kết thúc một lần chọn text sẽ mở trang ngoài ý muốn, và Hỏi Claude dựa vào chọn text. Chỉ cấp quyền `opener:allow-open-url` và `opener:allow-default-urls` (http, https, mailto, tel).
- [x] Kéo thả file vào cửa sổ thì dán đường dẫn đã quote vào tab đang chọn, thêm một dấu cách, không Enter. Quote: `'…'` trên macOS, `"…"` trên Windows. Check: `node --experimental-strip-types src/lib/shellQuote.check.ts`.
- [x] Đọc `config.json` với giá trị mặc định khi thiếu file (Phase 2).
- Checklist kiểm tay (ghi ngày và kết quả khi chạy):
  - [ ] Zoom: nhấn `Cmd +` vài lần, mọi tab đổi cỡ, `Cmd 0` về 13, mở lại app còn nguyên cỡ.
  - [ ] Tìm: in nhiều dòng, `Cmd+F`, gõ từ có trong scrollback thì chọn đúng, gõ từ không có thì hiện "Không thấy", Esc trả focus về terminal.
  - [ ] Link: in `https://example.com`, Cmd+click mở trình duyệt, click thường thì không mở.
  - [ ] Kéo thả: kéo file có dấu cách trong tên vào tab, đường dẫn hiện đủ trong dấu nháy, lệnh chưa chạy.
- Giới hạn đã biết: mỗi lần thả chèn vào tab đang chọn, kể cả khi thả lên pane khác trong lưới. Tìm kiếm không tô sáng mọi kết quả, chỉ chọn kết quả hiện tại.

### Phase 8: Đóng gói và dùng thật (tier 4, 5)

macOS build xong 2026-10-15 theo yêu cầu "làm tiếp phase mới". Windows chưa làm.

- [x] macOS: `npm run tauri build` ra `.app` (4.85 MiB) và `ikeTerm_0.1.0_aarch64.dmg` (2.41 MiB) trong `src-tauri/target/release/bundle/`. App không ký, nên lần đầu mở bằng chuột phải → Open, hoặc `xattr -cr`.
- [ ] Windows: build `.exe` (NSIS) hoặc `.msi` trên máy Windows. Không build chéo từ macOS.
- [x] Đo (2026-10-15, macOS arm64, `open` bản release, 8 giây sau khi mở, 1 tab Shell): installer `.dmg` 2.41 MiB. RSS: tiến trình app 103 MB, WebKit WebContent 68 MB, GPU 32 MB, Networking 11 MB, tổng khoảng 214 MB (RSS tính trùng bộ nhớ dùng chung). Chưa đo Electron cùng máy để so.
- [ ] Dùng thật ít nhất 1 tuần, có ít nhất 2 worktree chạy song song. Ghi lỗi gặp phải.
- Xong khi: cài được trên cả hai máy, các luồng ở Phase 1 đến 7 chạy được.
- **Phát hành cho máy khác hoặc người khác cần bạn duyệt (R3).** Cài local trên máy của bạn thì không cần.

## 6. Quyết định

Đã chốt:

- Tauri 2 + React 19, thay Electron. Lý do: nhẹ hơn nhiều, React giữ nguyên, xterm dùng lại được.
- Không dùng API key. Claude đi qua login CLI.
- LOCAL_ONLY: chạy trên thiết bị của chủ repo, không publish.
- Build từ đầu. Terax (Apache-2.0) là tham khảo, không fork.
- Shell: zsh trên macOS, PowerShell trên Windows.
- Tab Claude chạy `claude` làm process PTY trực tiếp, để map pid chính xác.
- Worktree nằm ngoài repo, mặc định `~/iketerm/workspaces/<repo>/<tên task>` (trước 2026-11-16 là `~/.iketerm/worktrees`).
- App không tự push, không tự merge, không tự xóa branch.
- Chat của bot (Discord) chỉ hỏi, từ chối và dừng; không bao giờ duyệt. Duyệt đề xuất chỉ bằng PIN trên trang điện thoại hoặc trong app (2026-12-10, IKE-275). Lý do: mã duyệt đến và được gõ trên cùng một kênh, nên ai đọc được chat là duyệt được. Chi tiết: `docs/h3-bot-approval-spec.md`.
- Token của tracker, bot và webhook trên macOS nằm trong login keychain (2026-12-10, IKE-276). Chỉ ghi và đọc bằng `/usr/bin/security` (dịch vụ `ikeTerm-token`), không bao giờ ghi lên dòng lệnh. App không gọi Security framework, vì cách đó bật hộp thoại hệ thống. Quyết định này đảo một phần quyết định 2026-12-07 của PM (IKE-204: token rời keychain sang tệp). Lý do: một tệp đọc được nằm trong thư mục home và trong bản sao lưu. Hàng rào chặn tệp `~/Library/Keychains` (IKE-205, đã đo lại ở mục 6.1 của spec), nên lần chạy có hàng rào không đọc được mục này. Phương án đã cân nhắc và bỏ:
  - Keychain riêng: mật khẩu mở khóa của nó phải nằm ở đâu đó.
  - Mục gắn với app: bản build ký ad-hoc sẽ hỏi lại sau mỗi lần cập nhật.
  
  Máy không có kho khóa, hoặc máy Mac có keychain khóa mà không ai mở được (ví dụ host qua SSH), chỉ giữ token trong tệp khi người dùng bật công tắc của host đó. Công tắc mặc định tắt và có cảnh báo về mức bảo vệ thấp hơn. Tệp `secrets.json` cũ vẫn được đọc, không bị xóa. Windows giữ nguyên. Linux giữ tệp mode 600 cho tới khi phép đo S4 và S5 trên CI đạt. Sau khi keychain bị khóa, hoặc người dùng hủy lời hỏi, app không tự hỏi lại: chỉ hỏi khi bấm "Thử lại" hoặc khởi động lại. Chi tiết: `docs/h4-key-store-spec.md`.
- Kết nối tới host chia vai (2026-12-11, IKE-277). Desktop đã chứng minh khóa làm được mọi lệnh. Hook của một lần chạy tương tác không còn giữ token của host: nó giữ một credential riêng của lần chạy đó, chỉ gửi được `runtime.event` cho chính lần chạy đó, hết hiệu lực khi lần chạy kết thúc hoặc host dừng. Credential đi qua biến môi trường của phiên, không bao giờ nằm trong argv, log, event hay tệp. Kết nối chỉ có token của host thì chỉ đọc: không mở, gõ, đọc hay dừng terminal, không dừng host, không hủy việc, không đọc nhật ký, không `task.get` (rộng hơn ticket, theo quyết định của PM). `PROTO` giữ 1, host mới báo cap `roles`. Host cũ chưa có vai vẫn dùng được, Cài đặt cảnh báo. Hook không bao giờ đọc `host.json` nữa: lần chạy do host cũ mở thì hook im lặng. Desktop mất hoặc hỏng khóa: app nói nguyên nhân và cách tự khôi phục, không có nút đặt lại. Phương án đã cân nhắc và bỏ:
  - Chỉ chặn `spawn`, `shutdown` và quyết định cổng như ticket: gõ vào một terminal có sẵn vẫn chạy được lệnh.
  - Credential trong một tệp mà hàng rào chặn: lần chạy không có hàng rào vẫn đọc được tệp đó, nên không thêm gì so với biến môi trường.
  - Tăng `PROTO`: Desktop mới và host cũ ngừng nói chuyện với nhau ngay ngày cập nhật, trong khi host cũ còn giữ session của người dùng.
  - Nút "Đặt lại khóa Desktop": thêm một cửa vào host, cùng mức tin với "ai nối trước được nhận".
  
  Sự kiện đẩy theo cùng vai với lệnh đọc tương ứng: `task.watch` cắt phần đẩy code của cổng cho kết nối chưa chứng minh. Khóa bị bỏ thì kết nối đang mở mất quyền Desktop ngay ở lệnh sau. Giới hạn: trên chính máy của Desktop, và trên Windows với mọi lần chạy, một tiến trình không có hàng rào đọc được tệp khóa `desktop-keys/local.key` và chứng minh được là Desktop, nên H5 không chặn nó; H5 chặn hook, token bị chép, tiến trình trên host SSH và Desktop đang chờ. Còn lại, cần vé riêng: `hello` vẫn trả `sessions` kèm `argv` và `cwd` cho mọi kết nối có token (mặc định của EM, chưa phải lời PM); chỗ đặt khóa Desktop. Chi tiết: `docs/h5-host-roles-spec.md`.
- Khóa ký bản cập nhật có mật khẩu, action của CI ghim theo commit (2026-12-11, IKE-290, quyết định của PM). Giữ nguyên khóa cũ và mã hóa lại bằng mật khẩu, nên public key trong app không đổi và app đã cài vẫn cập nhật được. Các bản sao khóa chưa có mật khẩu tìm thấy trên máy của chủ repo bị xóa khi xong. Script release đọc mật khẩu từ login keychain bằng `security` (dịch vụ `ikeTerm-updater-key`), cùng quy tắc với H4: không lên dòng lệnh, không in, không ghi log. Hai secret của bản build Windows (khóa và mật khẩu) nằm trong environment `release` của GitHub, chỉ mở cho nhánh `main` và cần chủ repo duyệt mỗi lần chạy. Chủ repo tự tạo environment và nhập giá trị trên trang web GitHub; EM không thấy và không gửi giá trị. Secret khóa cũ ở mức repo bị xóa. Mật khẩu bảo vệ các bản sao khóa nằm yên (bản sao lưu, Time Machine, giá trị secret cũ). Nó không chặn agent: lần chạy không có hàng rào vẫn đọc được mục keychain qua `/usr/bin/security`. Action ghim theo hash được cập nhật bằng tay lúc release, không dùng Dependabot. Audit (`cargo audit`, `npm audit --omit=dev`) chỉ báo trong summary của job, không làm job đỏ (mặc định của EM). Phương án đã cân nhắc và bỏ:
  - **2026-12-23 (PM: "ship H6 luôn đi em"):** code của H6 được commit trước khi chủ repo tạo environment `release`, ngược thứ tự ở `docs/h6-release-integrity-spec.md` mục 8.2. Trong lúc đó không ai chạy `windows-build`, và `release.sh` dừng vì chưa có mật khẩu. `SECURITY_BIN` bị bỏ: `release.sh` không nhận gì thay cho `/usr/bin/security`; test chạy một bản chép có đường dẫn đã thay.
  - Khóa mới, đổi theo hai bản release: app bỏ lỡ bản đầu sẽ không nhận được bản sau.
  - Mật khẩu trong biến môi trường của shell: nằm dạng chữ thường trong tệp profile.
  - Dependabot: mở PR, trong khi chủ repo commit thẳng trên `main`.
  
  Giới hạn: xóa không phải thu hồi. Bản sao ở nơi khác vẫn ký được cho tới khi đổi khóa. Khóa và mật khẩu nằm trong môi trường của cả cây tiến trình build (vé sau). Chi tiết: `docs/h6-release-integrity-spec.md`.
- Id của sự kiện, id ổn định của host và id của repo (2026-12-11, IKE-279 và IKE-280).
  - Quyết định của PM:
    - Id host và id của từng sự kiện là UUID v4 ngẫu nhiên.
    - Thư mục chép sang máy khác giữ id; V8 xử lý chuyện trùng.
    - Id repo là URL `origin` đã chuẩn hóa. Không có `origin` thì dùng đường dẫn worktree chính. Id được tính mỗi lần, không lưu. Repo không có `origin` mà dời worktree chính thì id đổi.
    - `corr` và `cause` chỉ được định nghĩa, chưa sự kiện nào điền.
  - Mặc định của EM: chưa hiện id ở UI, trang điện thoại hay bot; id repo chưa lên dây.
  - Thiết kế của architect:
    - Mỗi dòng log có thêm `id` và `hostUid`. `host` vẫn là pid, `v` vẫn là 1. Dòng cũ được đọc nguyên trạng, không thêm id.
    - Id host nằm trong tệp riêng `host.uid`, vì `host.json` bị xóa mỗi lần host chạy và dừng. Id có trong `host.json` và trong `hello` của mọi kết nối trừ hook.
    - Id repo là 32 ký tự đầu của SHA-256 của URL đã chuẩn hóa: đã bỏ user, token, port, query và `.git`, tên máy viết thường. Không có `origin` thì băm đường dẫn thư mục git chung, nên mọi worktree của repo có chung một id.
    - Host đọc tệp config, không chạy git.
    - `PROTO` giữ 1, không thêm cap.
  
  Phương án đã cân nhắc và bỏ:
  - Id sự kiện `<id host>:<seq>`: trùng khi log bị xóa và `seq` về 1.
  - Id host lưu trong `host.db`: không có khi database không mở được.
  - Id host sinh từ máy: lộ thông tin máy cho người chỉ có token.
  - Đọc `origin` bằng git: git đọc include của repo lúc khởi động và có thể treo luồng của host.
  - Dùng chuỗi URL hoặc đường dẫn làm id: mang tên người dùng hoặc tên repo riêng đi theo id.
  - Thêm id cho dòng cũ lúc đọc: mỗi lần đọc ra một id khác.
  
  Chi tiết: `docs/v0-2-ids-spec.md` mục 9 và 10.
- Máy trạng thái của Việc, Lượt giao và agent (2026-12-11, IKE-281, quyết định của PM). Chi tiết và bảng: `docs/v0-4-state-machines-spec.md`.
  - Quyết định của PM:
    - Việc có sáu trạng thái: Chờ xếp, Chưa giao, Đang làm, Chờ duyệt, Xong, Đã hủy. "Mở lại" là hành động của người dùng, không phải trạng thái.
    - Việc được chuyển sang Xong bởi Desktop đã chứng minh khóa và bởi điện thoại đã ghép cặp (không theo đề xuất "chỉ Desktop").
    - Một lần chạy hỏng không đổi trạng thái Việc, chỉ hiện dấu "cần bạn". Quy tắc tự chuyển là tùy chọn, để sau.
    - "Bị chặn" là một cờ kèm lý do, không phải trạng thái.
  - Mặc định của EM và bảo mật, chưa hỏi PM: agent có hai thứ (khai báo và suy ra); không chuyển Việc sang Xong hoặc Đã hủy khi còn lần chạy; điện thoại chỉ được chốt Xong (Đã hủy và Mở lại thuộc Desktop); điện thoại cần PIN và được chốt từ Đang làm; một Xong do điện thoại chốt chưa được coi là duyệt cho quy tắc hay workflow sau này, trừ khi `decided_by = desktop`.
  - Quy tắc giữ cho V1 trở đi: chỉ một hàm của host được ghi `done`, so sánh-và-ghi theo trạng thái và số phiên bản đã thấy, ghi ai chốt (id thiết bị hoặc vân tay khóa) trong cùng giao dịch; host từ chối chốt khi còn lần chạy, dưới khóa khởi chạy. Đây là việc của V1, không phải của V0.
- Đề xuất kiến trúc v3.0 được owner duyệt (2026-12-11, IKE-286): `docs/v3-architecture-proposal.md`. Các quyết định dưới đây là của nó; D6, D7, D9 chưa có lý do, owner sẽ nhắn sau.
  - **D6 (2026-12-10, quyết định của PM, IKE-269; bản nháp):** tổ chức agent có department, lead và vòng đời đầy đủ. Lý do: chờ PM (O7). Phương án bỏ: Agent Definition và Đội, instance là một lần chạy, department chỉ là nhãn (đề xuất của báo cáo). Hệ quả: V2 lớn hơn (XL, chia hai), quy tắc 2026-11-25 được viết lại (dòng cuối).
  - **D7 (2026-12-10, quyết định của PM, IKE-269; bản nháp):** engine đồ thị mới cho workflow. Lý do: chờ PM (O7). Phương án bỏ: giữ mô hình giai đoạn và thêm canvas, bước lệnh, điều kiện, retry (đề xuất của báo cáo). Hệ quả: V5 thành XL, chia V5a và V5b.
  - **D8 (2026-12-10, quyết định của PM, IKE-269):** làm sạch hợp đồng runtime và thêm test conformance; chưa thêm runtime thứ hai. Lý do (của đề xuất, PM theo đề xuất): độc lập nhà cung cấp mà không đổi hàng rào lấy số lượng runtime (discovery C1). Phương án bỏ: chỉ Claude; thêm một runtime CLI ngay (cần lời đồng ý và tài khoản); provider qua API (đổi bản chất sản phẩm).
  - **D9 (2026-12-10, quyết định của PM, IKE-269; bản nháp):** policy được bắt đầu việc mà không cần duyệt từng lần chạy. Không bao giờ duyệt trước (lời PM): force-push, deploy hoặc release, đổi policy, cài extension; bí mật vẫn phải duyệt. Policy không bao giờ đặt tên một bí mật; lần chạy cần bí mật cần một người duyệt lần đó (quyết định của PM, O9 a, 2026-12-11; xem lại khi thiết kế V9). Không Giao lại trong lúc chạy cho tới sau V2; sau đó mọi Giao lại đi qua host. Mặc định bảo mật, không phải lời PM: policy không bao giờ chạy trên host không có hàng rào (báo cáo bảo mật B1, dòng đầu, mục 5). Lý do: chờ PM (O7). Phương án bỏ: giữ "mọi lần bắt đầu phải truy về một lần duyệt" như đề xuất. Mặc định của spec V0-5, không phải lời PM: danh sách dài hơn của quy tắc bảo mật 12 (thêm push lên nhánh được bảo vệ, publish, xóa nhánh từ xa, đổi quyền, đọc kho bí mật) là danh sách ràng buộc policy; bốn mục của PM là tập con của nó.
  - **D11 (2026-12-10, quyết định của PM, IKE-269):** quyết định (duyệt, policy, thay đổi an toàn) giữ một năm, tách khỏi nhật ký sự kiện. Lý do (của đề xuất, PM theo đề xuất): nhật ký bị xóa sau 30 ngày hoặc 200 MB và đang là dấu vết kiểm toán duy nhất. Phương án bỏ: giữ nguyên. Thiết kế của architect, không phải lời PM: một bảng chỉ ghi thêm trong `host.db`, mỗi dòng nối với dòng trước bằng HMAC có khóa nằm trong kho khóa của hệ điều hành, ghi cùng giao dịch với trạng thái, có dòng mốc khi xóa dòng cũ, không lệnh nào sửa hay xóa dòng; trên host không có hàng rào thì không chống sửa được; phương án bỏ: tệp JSONL riêng (không ghi cùng giao dịch được), giữ nhật ký lâu hơn (giữ cả mọi quan sát một năm).
  - **D-V05-1 (2026-12-11, quyết định của PM, IKE-286):** agent instance suy ra từ lần chạy (định nghĩa và version của agent), không có bảng. Chỉ thêm bản ghi khi V9 (Giao lại) cần. Lý do: trạng thái đang làm của agent (C2) đã đọc được từ lần chạy, và thêm bảng sau này chỉ là thêm cột và bảng, không đổi dây. Phương án bỏ: bản ghi lưu từ V2 (thêm bảng và trạng thái phải khớp với lần chạy); suy ra ở V2 rồi thành bản ghi ở V9 không nêu ngưỡng.
  - **D-V05-2 (2026-12-11, quyết định của PM, IKE-286):** host cục bộ sở hữu Việc; host từ xa chỉ chạy Lượt giao. Desktop điều phối nhiều host ở V1 đến V7, host cục bộ làm việc đó từ V8. Lý do: luật và board phải chạy khi app đóng. Phương án bỏ: Desktop sở hữu Việc; Việc là tệp trong repo.
  - **D-V05-3 (2026-12-11, quyết định của PM, IKE-286):** workflow là mẫu mà department dùng để tạo lần chạy quy trình; workflow vẫn nằm trong repo và host; department quyết ai chạy và với agent nào. Lý do: giữ ý của quy tắc cũ (đi theo workflow của repo) mà vẫn cho department có việc làm. Phương án bỏ: department sở hữu workflow (đổi Agents view nhiều nhất); hai mô hình tách rời (V2 có hai mô hình cho người dùng hiểu).
  - **D-V05-4 (2026-12-11, quyết định của PM, IKE-286):** V4 làm trước trên mô hình giai đoạn; engine đồ thị của V5 coi mỗi chuỗi giai đoạn là một đồ thị đặc biệt, nên V4 không phải làm lại. Lý do: chuỗi giai đoạn là một trường hợp con của đồ thị, và V4 không phải chờ V5. Phương án bỏ: V4 rồi V5 làm hai lần; engine đồ thị trước, V4 chờ.
  - **Quy tắc 2026-11-25, viết lại (2026-12-11, IKE-286, theo D6 và D-V05-3):** Agents view hiện workflow riêng của từng repo đúng như nó là, không ép một pipeline cố định; department quyết ai chạy quy trình và với agent nào, bằng cách dùng nó làm mẫu cho lần chạy quy trình; view gom các lần chạy đó theo department và Đội, và một lần chạy bắt đầu ngoài mọi department vẫn hiện.
  - **Transcript của lần chạy không có terminal (2026-12-11, IKE-286, quyết định của PM, O1 c; không theo đề xuất (b) của architect):** host giữ mỗi lần chạy một tệp trong thư mục dữ liệu, có trần kích thước và hạn xóa; lọc bí mật trước khi ghi; không bao giờ đọc qua kết nối chỉ đọc; không bao giờ đưa cho model mà không bọc khung dữ liệu. Bot và điện thoại đọc được lời của assistant đã lọc của một repo khi chủ sản phẩm bật cho repo đó: tắt mặc định, chỉ bật ở Desktop, theo đường dẫn đã duyệt, điện thoại cần PIN, mỗi lần đọc là một dòng audit, không bao giờ thấy kết quả công cụ hay bản gốc. Rủi ro đã biết và được chấp nhận: bot có thể trích bí mật ra Discord nếu bộ lọc sót (báo cáo bảo mật A4.1), và một lần chạy bị chèn lệnh có thể mã hóa bí mật để lọt qua bộ lọc; `security-reviewer` xem lại khi thiết kế V3 và V7. Phương án bỏ: không giữ transcript; chỉ Desktop đọc.
  - **Mức sàn của kho host (2026-12-11, IKE-286, quyết định của PM, O2 b):** từ V1 mỗi bước lưu trữ ghi bản host thấp nhất còn mở được kho; bước chỉ thêm bảng hay cột để hiển thị không nâng sàn; bước giữ trần quyền, lần hủy hiệu lực, lần thu hồi hay trạng thái nút dừng khẩn cấp luôn nâng sàn. Lý do: quay về một bản không mất việc đang chờ, và host cũ không bao giờ chạy lại một quy tắc đã thu hồi. Phương án bỏ: host cũ từ chối mọi kho mới (như hôm nay).
  - **Mặc định của EM, chưa hỏi PM (2026-12-11, IKE-286):** Desktop cũ không mở được workflow có bước kiểm tra (O3 a); V2 chỉ hủy quy tắc monitor dùng Role đã có bản ghi định nghĩa (O4 b); lead là một agent definition chỉ được đề xuất (O5 a); V2 và V5 mỗi phase chia hai, mỗi phần một vòng QA (O6 a); host và policy không bắt đầu workflow riêng của repo, xem lại sau V10 (O8 a).
- **V1-2 nhật ký kiểm toán (2026-12-11, quyết định của PM, IKE-306):** (1) khi kho khóa CÓ nhưng đang bị khóa hay không dùng được tạm thời, host từ chối quyết định duyệt, mở, đóng, giao; hủy, từ chối, chặn, bỏ chặn, bỏ nối vẫn chạy (dòng không khóa). **Bổ sung 2026-12-12 (PM):** khi máy KHÔNG CÓ kho khóa (Linux chưa có Secret Service, Mac không có keychain đăng nhập, Mac bật công tắc lưu bằng tệp) host vẫn ghi mọi quyết định không có chữ ký, đánh dấu `key_id=none` (không chống sửa), và không từ chối gì; khóa không bao giờ nằm trong tệp; **hạ cấp (PM, 2026-12-12):** bảng đã có dòng ký thì kho khóa đọc ra vắng (hoặc công tắc tệp bật) cũng bị coi như bị khóa: từ chối (lệnh "bắt đầu chuỗi mới" của chủ máy chưa làm, ticket riêng, cần trước khi đổi sang máy Windows/Linux). **Phạm vi của EM (từ lời PM "một máy tại một thời điểm, sau này có thể đổi máy"):** V1-2 chỉ macOS có chuỗi ký; Windows và Linux dùng đường không có kho khóa; chuỗi ký trên máy đó là bước sau; (2) ghi kiểm toán: Việc, cổng duyệt, Plan, quyết định của lần chạy quy trình; monitor, sandbox, khóa Desktop ghi sau; (3) bước lưu số 29 **nâng mức sàn** (đảo cách đọc ban đầu: host cũ không được quyết định mà thiếu dòng kiểm toán; chưa bản phát hành nào chứa bước 28); (4) số dòng và băm đầu chuỗi mới nhất cũng ghi vào nhật ký sự kiện để phát hiện cắt đuôi trong 30 ngày. Lý do: khuyến nghị của analyst, PM chọn cả bốn. Giới hạn đã chấp nhận (2026-12-12): máy sập giữa lúc ghi dòng `key.renewed` và lúc lưu khóa mới vào Keychain để lại `broken` (`key_id`) vĩnh viễn, chỉ lệnh "bắt đầu chuỗi mới" (IKE-307) sửa được; khóa đọc được mà `key_id` khác dòng ký mới nhất không bao giờ được tạo lại. Mặc định của EM: không có lệnh xuất kiểm toán; xóa một lần chạy đã kết thúc bị từ chối khi khóa không dùng được. Chi tiết: `docs/v1-2-audit-spec.md`.
- **V1-3 đọc Việc trên host (2026-12-12, quyết định của PM, IKE-308):** (1) dấu "cần bạn" = cổng chờ, Plan chờ duyệt, Lượt giao mới nhất hỏng, lần chạy chờ bạn; tính lúc đọc, không lưu; (2) **Việc giữ tổng chi phí kể cả khi lần chạy bị dọn** (ngược khuyến nghị của analyst: lưu bản ghi chi phí theo từng lần chạy, bước lưu 30); gỡ nối một Lượt giao thì chi phí của nó rời Việc; (3) địa chỉ PR lưu vào cột khi "Tạo PR" thành công, Việc cũng giữ địa chỉ khi lần chạy bị dọn; địa chỉ được làm sạch; (4) bước 30 **nâng mức sàn lên 30**: host V1-2 không mở được kho; luật phát hành: không phát hành V1-2 mà thiếu V1-3 (`scripts/release-steps.check.mjs`, skill `release`); (5) trang chi tiết đọc dấu vết kiểm toán bằng `audit.list` theo Việc (V1-4). Mặc định của EM: poll tối đa 5 giây một lần khi bảng hiện, không kênh đẩy mới; 14 lệnh Tauri có kiểu (`host_item_*`, `host_audit_*`), không có lệnh chuyển tiếp chung. Chi tiết: `docs/v1-3-read-model-spec.md`.
- **V1-4 bảng Việc trên Desktop (2026-12-13, quyết định của PM, IKE-310):** (Q3 a) bạn bấm nhận từng ticket, Desktop chỉ gửi host khóa, tiêu đề, link; thẻ đã giao nối được với Việc khớp; không tự nhận. (Q6 a) board Việc thay board phiếu khi host có tính năng Việc; phiên chưa gắn Việc và bộ lọc "Cần bạn" vào cùng màn hình; tới V1-5 và V1-8 thả vào cột chưa chạy việc xử lý và chưa ghi trạng thái lên tracker, tự chạy theo tracker vẫn chạy như hôm nay. (Q7 b) một bộ cột chung (Chưa giao, Đang làm, Chờ duyệt, Xong), Chờ xếp bật khi muốn, Đã hủy qua bộ lọc; cột theo repo để tới V1-8. Lý do: PM chọn khuyến nghị. Chi tiết: `docs/v1-4-desktop-board-spec.md`.
  - poll: per status, open statuses every 5 s from the end of the previous read, done/cancelled on demand
  - no drag-and-drop on the Việc board in V1-4: moves by menu and keyboard; a push gate is done only when `pushed` is set, it is not pushing and it has no error, never by its address (EM, 2026-12-13)
- **V1-5 giao Việc từ bảng (2026-12-13, quyết định của PM, IKE-311):** (Q8 a) giao xong thì Desktop chuyển Việc sang Đang làm bằng một lệnh riêng; lần chạy hỏng không kéo Việc lùi. (Q9 a) giao từng Việc một. (Q10 a) mặc định "Không dùng quy trình" (một Lượt giao); lựa chọn lần trước nhớ theo repo. (Q11 b) `wfrun.start` nhận mã Việc tùy chọn, kiểm tra như khi nối và nối gốc trong cùng lệnh, sau cap `wfrun.item`. Lý do: PM chọn khuyến nghị. Chi tiết: `docs/v1-5-board-actions-spec.md`.
  - architect (2026-12-13): the link of a workflow run is written in the run's own transaction, its `item.linked` audit row before the `wfrun.started` row, under the start lock taken only for a start with an id; the root's `task.created` carries no `corr`. Dropped: setting the link at the root's insert (a link outside an audited transaction) and a second `item.link` call after the start (a crash between leaves a run for nobody). Only a proven Desktop carries the id (its own arm through `item_off`, one guard in the shared start function); `PROTO` stays 1, no store step. A close of the Việc in the moment between the start and the run's first step is accepted (`item_going` counts lần chạy, not runs); the first step is then refused by G6 and the run fails, so no lần chạy starts for a closed Việc (AC27 reworded; a manual first stage leaves the run `running` until the owner acts). Counting a running run in `item_going` was dropped: it changes V1-1's close for every run waiting at a gate. **PM (2026-12-13): giới hạn này được chấp nhận; V1-5 không đổi luật đóng Việc của V1-1;** trang chi tiết báo khi Việc đã đóng mà quy trình vẫn chạy. Section 12 of the spec.
  - PM (2026-12-13): mặc định là worktree mới, thư mục repo là lựa chọn kia; hộp thoại nói rõ lệnh sau khi tạo của repo không chạy. EM: tên worktree tới giây, thêm hậu tố số khi trùng; điều kiện trước của V1-5 là bản sửa IKE-303 đã push và CI xanh trên ba nền tảng (IKE-312 không phải điều kiện).
  - architect (2026-12-13): the Việc's text reaches an agent only inside a `<work-item>` frame the Desktop builds; the worktree of a give is named from the Việc's key and the time, never its title. The page knows the cap from `host_status.itemStart`, never from a refusal's text.
  - after the security and code reviews (2026-12-13, EM): the text is built from `item.get`, since the board answer leaves out description and criteria; the frame's marks carry a random nonce per give; the text is cleaned as the host cleans an agent's text, stripped of marks, quoted again (a strip can bare a host mark), cut, then framed; route A with no workflow always adds a fixed instruction outside the frame; the dialog never opens at the "run" level, and opens at "read" for an imported Việc; the owner's line is never saved. An older host of the same protocol stays while the app is connected: the message says to quit ikeTerm and wait about 10 minutes (V1-4's `host_too_old` words have the same flaw, separate ticket). R2 starts after IKE-303 is committed; R1 and R2 are pushed together. Known limit: the worktree is made by the Desktop, not the host (security file A7.4; host-made worktrees are V8).
  - as built (2026-12-13, R1, R2, F1, F2): the link, the start check and a start that names a Việc share one refusal helper that checks the repo before the status (the link's order), so a Việc both parked or closed and without a repo now gets the "set the repo first" words from V1-1's start check instead of the status words; still refused, same code. Reason: one Việc, the same words from every path. The settings the dialog opened with are written back only when the owner changed them, and then with the saved level when the level was untouched. F2 (route B, same day): Giao waits for the host status and the workflow list; the remembered workflow per repo is written only after a give with a workflow or an explicit "no workflow", never by a fallback; after a refused workflow start the dialog undoes nothing and reads a fresh card before Giao is on again. The host does not refuse a start while the Việc's newest run is going, so D6 is the dialog's guard alone (known limit, section 10 of the spec).
- **V1-6 điện thoại đóng Việc (2026-12-13, quyết định của PM, IKE-315):** (Q12 b) danh sách trên điện thoại gồm Đang làm, Chờ duyệt (có nút Đóng) và Chưa giao (chỉ đọc); (Q13 a) mỗi hàng: mã, tiêu đề, trạng thái, Lượt giao mới nhất; (Q14 a) Việc có Lượt giao đang chạy: hiện hàng, không nút Đóng, có dòng chỉ dẫn; (Q15 a) Desktop chưa báo riêng; (Q16 a) danh sách Việc đi qua cổng http mạng nội bộ như phần còn lại của trang; (Q17 a) host cũ chưa báo, V1-9 ghi nhận; (D14) điện thoại chỉ đóng khi quy trình đã kết thúc, kể cả đang chờ ở cổng duyệt; Desktop giữ luật V1-1.
  - EM (2026-12-13, D15): Plan chỉ tính là đang chạy khi đã duyệt hoặc đang chạy; Plan đề xuất không chạy gì và có thể kẹt mãi (chỉ Desktop quyết), nên cho đóng. Lý do ghi trong `docs/v1-6-phone-close-spec.md` mục 8.
- **V1-8 quy tắc cột trên host và cột theo repo (2026-12-14, quyết định của PM, IKE-332):** (Q4 a) chỉ lần chuyển Việc do Desktop quyết mới kích hoạt quy tắc; tự chạy theo trạng thái tracker bị bỏ, bộ đếm cũ của Desktop nghỉ trên host có cap. (Q26 a) quy tắc như quy tắc monitor, cộng đoạn chỉ dẫn do chủ viết. (Q27 a) lần chạy chỉ biết khóa Việc và chỉ dẫn. (Q28 a) viết, duyệt, xem ở tiêu đề cột. (Q29 c) chạy lại khi Việc không còn gì đang chạy. (Q30 a) giới hạn mỗi giờ riêng từng quy tắc. (Q31 a) lần chuyển đứng nguyên, thẻ hiện lý do, không xếp hàng. (Q32 b) cột theo repo. (Q33 a) bộ cột ở tệp của Desktop. (Q34 a) mỗi trạng thái một cột. Sau hai lượt review thiết kế, cùng ngày: (G) EM phát hành v0.0.19 có V1-1 đến V1-7 trước khi build V1-8; (D16) lần chuyển sau khi giao tay ghi dòng lý do `given` trên thẻ, dấu giao hết hiệu lực khi gỡ liên kết hoặc hủy Lượt giao; (T) tắt quy tắc là rút duyệt, bật lại phải duyệt lại; (C) workflow host không có thì không chuyển đổi, `auto` cũ tắt trên mọi cột của repo. Còn mở: Q35 (bắt buộc giới hạn thời gian hoặc chi phí, không chỉ số lượt). Chi tiết: `docs/v1-8-column-rules-spec.md`.
  - architect (2026-12-14, revised after the security and code reviews): store step 32 (rules with their stored void, refusal line, `work_items.given_rev` and `given_task`) raises the floor to 32. No armed mark and no arm command: the Desktop saves `framework.boards` with `auto` off before it sends the approval, and the approval carries the hash the box showed. The trigger runs after the move's status write and event, on its own thread. One compare (the Việc's status, revision, `decided_by = desktop` and repo, the give mark, nothing going for the Việc, the rule's approval, the hour's count, the folder) runs under the start lock before the root Task is made and again inside the run's insert transaction. Before both, the workflow and roles the run is built from must hash to the approved content. So two quick moves cannot both pass the cap, and an unapproved workflow cannot run. "Going" is V1-6's `phone_going_in`, not `item_going`. The old timer runs only on an up host without the cap. Dropped: a trigger inside the move (deadlock on the start lock), a flag on `item.move` (`deny_unknown_fields`, an older Desktop), comparing times (whole seconds), narrowing D16 to work still going, a per-repo armed mark (a table, a command and a state for an order the Desktop alone controls), the refusal line on the event log or on the rule row, column sets in `localStorage` or in a widened `boards.role`. Section 12 of the spec, changes in 12.17.
- **V2 bản định nghĩa agent, Đội, phòng ban (2026-12-15, quyết định của PM, IKE-288 / IKE-336, `docs/v2-agent-definitions-spec.md`):** (Q1 a) chín bước V2-1 đến V2-9 trong một phase (host trước, màn hình sau, V2-9 là vòng QA); (Q2 b, **trái khuyến nghị a**) định nghĩa agent mang đủ các trường của mục tiêu 3.0 làm dữ liệu ngay (spec đếm 19 mục), dù một số trường chưa có phần nào đọc: trường chưa dùng chỉ làm đổi phiên bản, sự kiện và dòng audit, không làm vô hiệu luật và không đổi trạng thái sẵn sàng, và màn hình ghi rõ 'Chưa dùng'; (Q3 a, **chặt hơn khuyến nghị b**) mọi thay đổi trần quyền, ngân sách hay runtime đưa agent đang Sẵn sàng về Tạm dừng, kể cả thu hẹp; (Q4 a) Chấm dứt là vĩnh viễn; (Q5 a) D6 đọc ở mức nhỏ nhất: phòng ban là bản ghi trên Đội, trưởng nhóm chỉ đề xuất kế hoạch qua cơ chế duyệt kế hoạch có sẵn, không tự giao hay tự chạy, vòng đời là năm trạng thái khai báo cộng trạng thái hoạt động host tính ra. Thứ tự do PM đặt: phát hành v0.0.20 trước khi build V2-1; IKE-335 (hàng rào đọc ngoài thư mục) làm trước V2-2. Quy tắc 2026-11-25 ('Agents view theo workflow riêng của repo') được viết lại khi V2-8 vào main (lời mới ở mục 6.2 của spec).
- **V2-2 thi hành định nghĩa agent trên lần chạy (2026-12-16, quyết định của PM, IKE-288 / IKE-338, `docs/v2-agent-definitions-spec.md` mục 13 và 14):** (Q6 a) lần chạy xin giới hạn (lượt, chi phí, thời gian) vượt trần ngân sách của agent thì bị từ chối cả lần chạy, nêu rõ giới hạn vượt; (Q7 a) lần chạy được xét một lần lúc bắt đầu: bước sau vẫn chạy với giới hạn lúc bắt đầu, Tạm dừng chỉ chặn lần chạy mới, Chấm dứt đợi lần chạy đang đi xong; (Q8 a) chỉ định nghĩa Sẵn sàng mới chạy, Nháp và Đã cấu hình không chạy (đổi một câu của mục 4.2 và D8 của spec V2: trước đó ghi là chạy như hôm nay); (Q9 a) host gửi hai từ lý do cố định, màn hình V2-6 dịch, V2-2 không đụng `src/`; (Q10 a) `approvalHash` tùy chọn cho `monitor.rule_approve` kèm cờ khả năng mới, Desktop cũ vẫn duyệt được; (Q11 a) quy tắc vượt trần của agent bị từ chối ngay lúc duyệt; (Q12 a) Role có định nghĩa dưới Grant của Lượt giao không nhận công cụ nào từ Grant khi lần chạy không xin: Grant chỉ cắt bớt, không thêm; (Q13 a) kiểm trần so đúng từng từ, không hiểu nghĩa: từ hẹp hơn nhưng khác chữ vẫn bị từ chối, thông báo nêu từ đó. Lý do chung: từ chối còn hơn cắt ngầm, và đoán luật khớp mẫu của claude là nơi IKE-335 đã thấy lỗ hổng. Phương án bỏ: cắt xuống đúng trần rồi chạy (Q6), bước sau không bắt đầu hoặc chờ (Q7), nháp vẫn chạy (Q8), bắt buộc mã băm ngay (Q10), từ chối lúc chạy (Q11), lấy phần chung Grant và trần (Q12), so theo ý nghĩa (Q13). Mặc định của EM, đã báo PM: lần chạy đã thất bại trước nâng cấp không chạy tiếp được nếu Role của nó đã có định nghĩa; một bản nháp hỏng làm hỏng lần đọc khi bắt đầu quy trình dùng Role đó (đóng kín).
- **V2-3 bản ghi Đội và phòng ban (2026-12-16, quyết định của PM, IKE-288 / IKE-339, `docs/v2-agent-definitions-spec.md` mục 15 và 16):** (Q14 a) một agent được thuộc nhiều Đội; (Q15 a) trưởng nhóm là một thành viên của Đội; (Q16) chỉ agent Sẵn sàng mới được làm thành viên hoặc trưởng nhóm, và lúc lưu host chỉ kiểm agent MỚI trong lần lưu đó (thành viên cũ đang Tạm dừng hay Chấm dứt không chặn đổi tên, sửa nhãn repo, bỏ bớt người hay đổi phòng ban; danh sách hiện trạng thái từng thành viên; xóa Đội luôn được; tạm dừng một agent không bao giờ bị từ chối vì Đội); (Q17 a) repo chỉ là nhãn (mã repo 32 hex) trên cả Đội và phòng ban, đường dẫn thư mục đã duyệt để cho V2-4; (Q18 a) Đội và phòng ban đều bắt buộc có trưởng nhóm; (ngoại lệ AC113, PM chấp nhận) nếu ai đó ghi thẳng SQL vào `host.db` làm hỏng một bản ghi định nghĩa, nó bị niêm phong về Nháp và có thể bị xóa cùng Role dù một Đội đang nêu tên, nên không thêm luật chặn xóa Role. Lý do chung: lead chỉ đề xuất, bản ghi không cấp quyền nào; kiểm Sẵn sàng khi thêm để Đội luôn dựng từ agent dùng được mà không bị khóa khi agent tạm dừng. Phương án bỏ: tối đa một Đội cho mỗi agent (Q14), trưởng nhóm đứng ngoài danh sách (Q15), cho agent Nháp hay Tạm dừng vào Đội (Q16), kiểm mọi thành viên ở mỗi lần lưu (Q16), đường dẫn thư mục làm phạm vi ngay hay chưa lưu repo (Q17), trưởng nhóm không bắt buộc (Q18), thêm lại luật chặn xóa Role (AC113). Mặc định của EM: bước kho 35 nâng sàn; không thêm phụ thuộc Unicode cho tên (Desktop chuẩn hóa NFC trước khi gửi: nợ V2-6).
- **V2-4 cách dùng quy trình của phòng ban (2026-12-17, quyết định của PM, IKE-288 / IKE-340, `docs/v2-agent-definitions-spec.md` mục 17):** (Q19 b) thư mục đã duyệt của một cách dùng quy trình ikeTerm chỉ để THU HẸP: chạy từ cách dùng bị từ chối nếu thư mục chạy không nằm trong một thư mục đã duyệt (so đường dẫn thật, không theo mã repo, không theo liên kết đi ra ngoài; worktree ngoài thư mục duyệt chờ V8), không cấp thêm quyền hay thư mục nào; thư mục đã duyệt được lưu ĐÚNG thư mục PM nhập (đường dẫn thật của nó), không nới ra cả repo (PM 2026-12-17: duyệt một thư mục con thì chạy ở gốc repo bị từ chối); một worktree khác của repo cần duyệt thư mục riêng; (Q20 a) cách dùng không chọn agent theo bước, chỉ gắn nhãn và chọn Đội, mỗi bước chạy bằng Role của nó; (Q21 a) từ chối xóa phòng ban hay Đội mà một cách dùng đang nêu tên và từ chối chuyển Đội sang phòng ban khác khi đã có cách dùng gắn nó (đổi AC96 của V2-3 theo mục 17.6). Lý do: nhãn và điều hướng không cấp quyền, thu hẹp chỉ làm lần chạy hẹp hơn, không có bản ghi treo giữ thư mục đã duyệt. Phương án bỏ: thư mục chỉ là nhãn hay cách dùng cung cấp thư mục chạy (Q19), lưu hoặc áp dụng agent theo bước (Q20), cho xóa để cách dùng treo hay xóa theo (Q21). Mặc định: `wfrun.start` nhận thêm một tham số tùy chọn, chỉ qua đường có khóa chứng minh; bước kho 36 nâng sàn; cách dùng quy trình của repo chỉ là nhãn, host không bao giờ khởi chạy và không đọc `.claude/workflows`.
- **V2-5 người nhận việc có kiểu (2026-12-18, quyết định của PM, IKE-288 / IKE-344, `docs/v2-agent-definitions-spec.md` mục 19):** (Q22 a) chữ cũ (Desktop cũ đọc) là TÊN lúc giao; đổi tên sau đó thì chữ cũ giữ tên cũ cho đến khi giao lại; (Q23 a) giao cho agent phải Sẵn sàng, Đội chỉ cần tồn tại, cách dùng phải tồn tại (và quy trình ikeTerm của nó còn); không giao cho agent Nháp hay Tạm dừng; (Q24 a) từ chối xóa một Đội hay cách dùng mà một Việc đang trỏ tới, ở mọi trạng thái Việc (gỡ người nhận trước), nên không có mục trỏ tới hư; (Q25 a) Desktop cũ gõ lại chữ trên Việc có người nhận có kiểu: chữ mới thắng và mục có kiểu bị xóa, chữ trùng chữ đang lưu thì giữ mục có kiểu. Lý do: giao việc chỉ ghi một trường và không bắt đầu gì; không bao giờ lệch giữa chữ và mục có kiểu. Phương án bỏ: host tính chữ lúc đọc (Q22), giao cho agent Nháp hay Đội phải có trưởng nhóm Sẵn sàng (Q23), chỉ từ chối khi Việc chưa đóng hay cho xóa để mục hiện "đã mất" (Q24), giữ cả hai giá trị hay từ chối (Q25). Mặc định: không có lệnh mới (hai cột trống trên `work_items`, năng lực `item_assignee`), một người nhận tối đa mỗi Việc, phòng ban không bao giờ là người nhận.
- **V2-6 Desktop sửa định nghĩa agent (2026-12-19, quyết định của advisor theo ủy quyền của PM, PM có thể đổi, IKE-346, `docs/v2-agent-definitions-spec.md` mục 21):** (V2-6 Q26 a) định nghĩa gắn với Role cùng mã trên host; mỗi Role hiện ba trạng thái (khớp host, khác host, chưa có trên host) và chỉ nút "Đưa lên host" của từng Role mới gửi Role, sau khi báo hệ quả; "Lưu role" không gửi gì. Lý do: trình sửa Role của Desktop từ trước đến nay chỉ ghi `framework.json`, host nhận Role một lần qua `framework_import` nên Role host chạy và Role Desktop sửa là hai bản. Điều kiện: kiểm `role_list` đủ dữ liệu mà không đụng `src-tauri/` (nếu không, tách việc Rust), và đường ghi mới qua bản thiết kế bảo mật. (Q27 a) Role mẫu làm nháp trống, chỉ điền sẵn runtime (trần rỗng thì an toàn theo "vắng = không có gì"). (Q28 a) báo cạnh mục; Lưu hỏi xác nhận một lần khi lần lưu có hệ quả; lần lưu đầu nói Role không chạy cho đến khi Sẵn sàng và bản ghi không thể xóa. (Q29 a) "Sẵn sàng" là nút trong form Role, hộp xác nhận hiện tóm tắt "Agent được phép" lấy từ câu trả lời của host. (Q30 a) agent Chấm dứt vẫn trong danh sách với nhãn "Chấm dứt", ô khóa. Mặc định D73 đến D86 nhận nguyên, kể cả câu "Chưa giới hạn gì".
- **V2-7 Desktop sửa Đội, phòng ban, cách dùng quy trình và chọn người nhận có kiểu (2026-12-21, quyết định của advisor theo ủy quyền của PM, PM có thể đổi đến khi bắt đầu build, IKE-347, `docs/v2-agent-definitions-spec.md` mục 23):** (V2-7 Q31 a) từ cho việc một phòng ban dùng một workflow là "Cách dùng quy trình", hai loại "Quy trình của ikeTerm" và "Quy trình riêng của repo" (khớp chữ host đã dùng trong các câu từ chối, không cần việc host). (V2-7 Q32 a) chọn repo từ các repo Desktop đã có mã (repo có Việc hoặc có cách dùng), đọc bằng cách phân trang `item.list` khi mở ô chọn; repo mới chưa có Việc cần một Việc trước. Điều kiện: đọc có trần số trang, hạn chót, đánh số lần đọc và trạng thái "danh sách chưa đủ" hiện rõ (kiến trúc sư thiết kế). Đã kiểm: `WorkItem.repoId` có trong kiểu Desktop và `item.list` không lọc trạng thái trả cả Việc đã đóng. (V2-7 Q33 a) hai phần mới trong Cài đặt › Framework ("Đội và phòng ban", "Cách dùng quy trình"), không đụng Agents view (của V2-8); mọi nút mới có `type="button"` vì nằm trong `<form>` của Cài đặt. (V2-7 Q34 a) Việc có đích không còn Sẵn sàng hoặc đã mất hiện tên đã lưu cộng chữ của host ở chi tiết và hộp thoại; thẻ trên bảng giữ nguyên (dấu trên thẻ là việc của V2-8). Chốt thêm: một cách dùng chỉ là nhãn trong V2-7, không có màn nào bắt đầu một lần chạy từ nó (mục 17.1 và 17.3 từng hứa một nơi gọi trên Desktop: **việc mở cho PM**, quyết định có làm "chạy từ cách dùng này" hay không); host chưa có cờ `host_status` cho `teams`, `workflow_uses`, `item_assignee` và chưa có lệnh đổi thư mục thành mã repo: chỉ mở phiếu host, không sửa `src-tauri/` trong bước này.
- **V2-8 Bảng Agent và giao Việc cho agent hoặc Đội từ bảng (2026-12-21, quyết định của advisor theo ủy quyền của PM, PM có thể đổi đến khi bắt đầu build, IKE-350, `docs/v2-agent-definitions-spec.md` mục 25):** (V2-8 Q35 a) dòng "agent đang chạy gì, kết quả gần nhất" chưa có nguồn: host chưa có lệnh trả hoạt động theo agent (`agent_id` chỉ nằm trong `task.get`, `eval.stats` chỉ đếm lần chạy không giao diện, tổng theo role, không có kết quả gần nhất), nên bảng hiện dòng cố định "host này chưa báo hoạt động", không gọi gì, kèm tổng `eval.stats` theo role nếu đọc được; Desktop không tự suy ra từ `task.get`; vé host IKE-351. (V2-8 Q36 a) giữ V1-5; ở đường chạy trơn câu "Lượt giao này không có Role, nên không chạy dưới giới hạn của agent." là bắt buộc, vì giao Việc cho agent X không có nghĩa X chạy nó. (V2-8 Q37 a) giao cho Đội chỉ ghi Đội làm người nhận, không ai đề xuất. (V2-8 Q38 a) agent thuộc nhiều Đội hiện dưới từng Đội, đếm một lần. (V2-8 Q39 a) một câu hỏi khi Việc có người nhận rời Chờ xếp, nút "Hủy", "Chuyển", "Chuyển và giao…"; nếu lần chuyển bị từ chối thì hộp giao không mở. Thu hẹp Q39 a (thiết kế, 2026-12-21): "Chuyển và giao…" tắt khi có bất kỳ dòng luật nào cho cột đó (mọi trạng thái), trong lúc đang tải lại luật, và trên host chưa có luật cột; bảng không có bộ đọc tự động (không hẹn giờ). (V2-8 Q40 c) không ghép lần chạy Claude Code với cách dùng riêng của repo: tên lần chạy là `workflowName` của nhật ký (tên workflow khai báo, không phải tên file của cách dùng) và lần chạy được đọc theo thư mục phiên, không theo mã repo, nên ghép theo tên file không chạy được; bàn giao D97 vẫn mở. (V2-8 Q41 a, **khác khuyến nghị của analyst**) cách dùng vẫn chỉ là nhãn: V2-8 không thêm nơi gọi nào của lệnh bắt đầu với `workflowUse` (cổng C đọc đúng nghĩa: V2-3 đến V2-8 không thêm đường bắt đầu); "bắt đầu từ một cách dùng" **vẫn là việc mở cho PM**, một bước riêng sau này. Chốt thêm: D105 đứng (Q29 a: Sẵn sàng nằm ở form Role) nên agent Tạm dừng mồ côi chỉ có thể Chấm dứt (giới hạn đã nêu); câu của luật 2026-11-25 đã ở dòng 389 nên không thêm câu thứ hai, chỉ ghi "như đã dựng".
- **V2-9 vòng QA của phase V2 (2026-12-21, `docs/v2-9-qa-spec.md`, IKE-354):** (Q1 a, quyết định của advisor theo ủy quyền của PM) host cũ build từ commit `0f3dad60` (bản 0.0.20; repo không có tag) trong worktree ngoài repo, thư mục target riêng, xóa sau khi dùng; Desktop cũ chỉ build khi đĩa trống từ 25 GiB và commit đó có feature `webdriver`, nếu không R3/R4 ghi "chưa chạy trên bản cài thật" và nêu test Rust thay thế. Lý do: bản cài thật chạy trên kho thật của PM và host mới nâng sàn của kho, nên không thử trên đó. (Q2 a, advisor) Windows và Linux dựa vào CI `real-app-e2e` (chạy cả ba hệ điều hành với các spec trong glob `e2e-real/*.spec.ts`) và một test Rust chỉ-Windows cho R43/R44 (phiếu riêng của rust-engineer, làm sau); bàn phím, hộp thoại và mount Linux ghi "chưa kiểm" tới khi PM ngồi máy đó. (Q3 a, **PM tự chọn**) QA lái, PM ngồi cùng ở máy Mac cho các dòng cần tay (Keychain, bàn phím, VoiceOver, hộp thoại, dán ảnh, quay màn hình T8); host Dev chỉ bị dừng và terminal Dev chỉ bị đóng khi PM bảo, sau khi sao lưu `~/.iketerm-dev`.
- **Thứ tự sau V2-9 (2026-12-22, quyết định của advisor theo ủy quyền của PM: "làm lần lượt, hỏi ý kiến advisor quyết thay anh"):** IKE-357 (lỗi ảnh terminal khi tắt rồi bật lại, Major, chỉ frontend) trước, rồi IKE-356 (ký app bằng chứng chỉ tự ký miễn phí, PM chọn). Lý do: IKE-357 là lỗi của tính năng đã phát hành và không cần tay PM; IKE-356 cần thiết kế, rà soát bảo mật và PM ngồi máy, và chỉ có tác dụng ở bản phát hành sau. IKE-356: ký ikeTerm Dev trước (`dev-relaunch.sh`), xong khi `codesign -d -r-` nêu bundle id và chứng chỉ (không phải cdhash), giống nhau qua hai lần build, và một quyền Trợ năng còn sau một lần build lại; `release.sh` đổi trong cùng bước bằng commit dựng tay (file H6); không phát hành khi PM chưa bảo; không bao giờ ký lại `/Applications/ikeTerm.app` tại chỗ; security-reviewer rà thiết kế trước khi viết script.
- **IKE-356 ký app bằng chứng chỉ tự ký (2026-12-22, quyết định của advisor theo ủy quyền của PM, sau rà soát bảo mật, `docs/macos-signing-spec.md` mục 7):**
  - **(Q1)** Khóa riêng nằm trong keychain đăng nhập, nhập với `-x -T /usr/bin/codesign`. Điều này chỉ đứng khi hardened runtime tắt; Q1 và Q3 xét lại cùng nhau. Lý do: một keychain riêng bị khóa thì lần build nào cũng hỏi mật khẩu, mà không bịt được lỗ nào `DYLD_INSERT_LIBRARIES` còn để ngỏ khi hardened runtime tắt.
  - **(Q2)** Chỉ đặt tin cậy khi bài tự kiểm của script tạo chứng chỉ cho thấy codesign từ chối. Lệnh là `security add-trusted-cert -r trustRoot -p codeSign -k <keychain đăng nhập>`: miền người dùng, không `-d`, không `sudo`, do PM chạy, kiểm bằng `security dump-trust-settings`.
  - **(Q3)** Tắt hardened runtime. Lý do: không công chứng (notarize) được thì nó không thêm gì, mà lại cần entitlements và một vòng thử. Bật lại là một bước riêng.
  - **(M2)** Làm tiếp, ghi rõ rủi ro: một quyền TCC lâu dài cấp cho ikeTerm cũng phủ mọi lệnh mà terminal và host của nó khởi chạy, kể cả lần chạy của agent. Vì vậy PM chỉ cấp Trợ năng và Ghi màn hình theo từng phiên. Tiêu chí `screencapture` chuyển sang vé host IKE-359 (host disclaims TCC responsibility for runs nobody started by hand).
  - **Thứ tự:** hai commit trong một vé. Commit 1 là đường Dev: script tạo chứng chỉ, `dev-relaunch.sh`, SHA-1 ghim trong `scripts/mac-signing.sha1` và khóa `hardenedRuntime`. Commit 2 là `release.sh` (cổng kiểm chữ ký sau build, trước mọi `gh`, viết theo bản HEAD rồi chép sang worktree H6) cùng `scripts/release-signing.check.sh`. Commit 2 chỉ làm sau khi bản Dev ký đầu tiên trả lời các hành vi Tauri chưa kiểm.
  - **Rủi ro chấp nhận:** khóa không xuất được, nên mất máy Mac này nghĩa là chứng chỉ mới và mọi người dùng phải cấp quyền lại thêm một lần.
  - **Commit 2, `release.sh` (2026-12-22, advisor theo ủy quyền của PM, sau rà soát bảo mật):** thứ được kiểm là thứ được đăng (chép tar.gz, `.sig` và DMG vào thư mục riêng ngay sau khi build; cổng, `latest.json` và `gh release create` chỉ đọc bản chép); script từ chối `bash -x` vì nó in khóa updater; script không nhận biến môi trường nào thay cho `security` hay `codesign`; `ci.yml` có thêm một bước chỉ chạy trên macOS cho `scripts/release-signing.check.sh`. `release.sh` và `ci.yml` là file H6, nên commit bằng index dựng tay, phần H6 của chủ dự án vẫn chưa commit.
- **IKE-360 và thứ tự sau IKE-356 (2026-12-22, quyết định của advisor theo ủy quyền của PM):** `release.sh` chỉ nhận bộ cài Windows của lần build do chính nó khởi chạy, đúng phiên bản; `--add-windows` dừng khi main không còn là commit ghi trong ghi chú phát hành (thêm Windows sau khi main đã đi tiếp thì phải phát hành phiên bản mới). Thứ tự: IKE-352 (lỗi khởi động lại worker điện thoại, chỉ sửa lỗi, không thêm tính năng điện thoại), rồi IKE-359 (tách quyền macOS của các lần chạy không do người bấm; spec và thiết kế trước, xong thiết kế trước bản phát hành đã ký đầu tiên), rồi IKE-355 (giới hạn mount: liệt kê các thư mục hợp lệ có số thiết bị khác trước khi quyết có siết hay không).
- **IKE-355: giữ là giới hạn đã nêu (2026-12-22, quyết định của advisor theo ủy quyền của PM):** ổ đĩa gắn bên trong thư mục đã duyệt của một "cách dùng" vẫn được nhận làm `cwd`. Lý do: cách dùng chỉ thu hẹp chỗ bắt đầu, không cấp thư mục hay quyền nào, và chỉ Desktop đã chứng thực mới bắt đầu được; chặn theo số thiết bị sẽ từ chối nhầm subvolume btrfs, dataset ZFS, ổ APFS riêng và ổ build. Xem lại khi một cách dùng có thể mở quyền (V9), lúc bộ lọc chạy lại ở từng bước. Ticket vẫn mở, chờ PM đóng.
- **IKE-345: địa chỉ của ikeTerm chỉ dành cho cửa sổ chính (2026-12-22, quyết định của advisor theo ủy quyền của PM):** webview `main` chỉ đi tới trang của chính app, không webview nào khác được tới đó (`src-tauri/src/own_url.rs`, một quy tắc cho mọi webview), trang ngoài không nhúng được app vào khung con (`frame-ancestors 'self'`, cần cho Windows vì ở đó quy tắc không thấy khung con), và capability ghi tên webview thay cho cửa sổ. Lý do: Tauri cho mọi lệnh của app chạy ở bất kỳ webview nào đứng ở địa chỉ của app, và vẫn gửi sự kiện của `main` cho trang đang ở đó. Phương án bỏ: liệt kê từng lệnh trong AppManifest (dài, và quy tắc trên đã chặn đường tới); xem lại nếu có webview thứ hai cần lệnh của app. Giới hạn đã biết trên Windows: khi quy tắc từ chối một lần chuyển trang của `main`, WebView2 vẫn gửi một yêu cầu GET tới địa chỉ đó (thấy trong run 51095985556), có thể kèm cookie dùng chung với tab trình duyệt. Trang của app vẫn giữ nguyên và trang ngoài không chạy; security-reviewer không tìm thấy đường nào để nội dung hiển thị gây ra việc này nếu không có script trong `main`. Muốn chặn hẳn thì phải chặn yêu cầu trong WebView2, chưa làm.
- **IKE-366: host chậm không làm đứng cửa sổ (2026-12-22, quyết định của advisor theo ủy quyền của PM, PM có thể bác; `docs/host-wait-spec.md`):** luồng chính giao bảy lệnh terminal cho một luồng Rust chạy theo đúng thứ tự gửi; việc khởi động host có một hạn duy nhất 30 giây. (Câu 1 a) Khởi động hỏng thì app tự thử lại ba lần rồi chờ nút Thử lại, thay cho "chờ nút" của IKE-173; host từ chối (khác giao thức) thì không tự thử. (Câu 2 a) Thoát khi host còn đang khởi động thì thoát ngay và giữ các phiên cũ, kể cả khi Cài đặt chọn "Dừng tất cả". Lý do: các lệnh này chờ host ngay trên luồng chính nên một host chậm làm đứng cả cửa sổ, còn hạn 10 giây và 15 giây cũ mâu thuẫn nhau. Phương án bỏ: hàng đợi ở trang (khoảng 20 chỗ gọi, quên một chỗ là sai thứ tự), mỗi terminal một luồng (host vẫn xử lý lần lượt trên một kết nối), chỉ có nút hoặc thử lại mãi (câu 1), chờ host tới 30 giây rồi mới dừng phiên (câu 2). Xem lại khi: bản thử cho thấy lệnh của Tauri không chuyển được sang luồng khác, hoặc có máy khởi động host quá 30 giây. Host đã nối mà ngừng trả lời là việc riêng (IKE-367). Bốn trường hợp hiếm được chấp nhận ngày 2026-12-23 (advisor, theo ủy quyền của PM) nằm ở mục 9 của spec; đáng chú ý nhất: tiến trình giữ socket của host mà không trả lời thì chặn mọi lần khởi động, thay vì bị thay bằng host mới sau 15 giây như trước.
- **IKE-367: một terminal không đọc bàn phím không giữ các terminal khác (2026-12-23, quyết định của advisor theo ủy quyền của PM, PM có thể bác; `docs/host-wait-spec.md` mục 9, quyết định 7):** mỗi phiên trong host có một luồng ghi và một hàng chờ riêng; trả lời `write` nghĩa là "đã nhận", không phải "đã ghi". Đã có hơn 1 MiB đang chờ thì từ chối ngay; phiên kết thúc thì bỏ phần còn chờ (macOS và Linux: ngay khi được yêu cầu dừng). Lý do: trên macOS một chương trình không đọc chỉ nhận khoảng 1 KB rồi chặn lần ghi, và host ghi ngay trên luồng nhận lệnh nên mọi terminal cùng kẹt, kể cả lệnh đóng terminal đó. Không chọn: hết giờ thì hủy phần đang chờ ở app (host vẫn chạy phần đó sau, phím gõ lại chạy hai lần), và coi kết nối là mất (đánh nhầm host chỉ đang bận).
- **IKE-368: host nói ngôn ngữ của app (2026-12-23, quyết định của advisor theo ủy quyền của PM, PM có thể bác; `docs/host-language-spec.md` mục 6):** mỗi host có một ngôn ngữ, là ngôn ngữ mà Desktop đã được chấp nhận nói gần nhất, lưu trong thư mục dữ liệu (`host.lang`); thư mục chưa nghe ngôn ngữ nào thì là tiếng Việt. Đổi ngôn ngữ khi app đang chạy thì host theo ngay, qua một lệnh mới gửi sau khi Desktop chứng thực; host cũ không nhận lệnh này. Chữ đã lưu giữ nguyên ngôn ngữ lúc viết. Phím bị từ chối hiện một toast lỗi, phím sau vẫn được gửi. Lý do: host là tiến trình riêng nên luôn trả lời tiếng Việt, kể cả khi app dùng tiếng Anh. Giá chấp nhận: host từ xa dùng chung hiện ngôn ngữ của Desktop nói sau cùng. Bot điện thoại tự theo ngôn ngữ của host, không sửa file điện thoại nào. Không chọn: ngôn ngữ riêng cho từng Desktop (chữ đã lưu và bot không biết ai đang hỏi, phải làm hệ thống dịch mới), không lưu ngôn ngữ (host chạy lúc đăng nhập và `stop-automatic` sẽ luôn là tiếng Việt), thêm trường vào `hello` (gửi trước khi chứng thực nên không tin được, mà vẫn cần lệnh khi đổi ngôn ngữ), và dịch chữ đã lưu lúc đọc (phải đổi cách lưu trong database).
- **V3 Trang chủ và vận hành (2026-12-23, quyết định của advisor theo ủy quyền của PM: "làm lần lượt, hỏi ý kiến advisor quyết thay anh"; IKE-370, IKE-371, `docs/v3-home-operations-spec.md`):** (Q1 a) thứ tự: Trang chủ, màn vận hành, hàng đợi chạy, bản ghi lần chạy. (Q2 a) Trang chủ là nút thứ ba trên thanh trên, app vẫn mở vào Terminal. (Q3 a) bốn phần: Cần bạn, Đang chạy, Việc bị kẹt, Vừa xong. (Q4 a) chỉ xem và "Mở" tới đúng mục, không có đường duyệt thứ hai. PM có thể đổi bất kỳ câu nào. **Bước V3-2 (2026-12-23, advisor theo ủy quyền của PM; PM: "ok, ci xanh thì làm tiếp V3-2"; IKE-351, IKE-349):** (Q5 a) V3-2 chỉ gồm hai ticket đó, chưa gộp lệnh đọc "gì đang chờ người"; xét lại ở cổng spec của V3-3 theo chi phí đọc đo được. (Q6 a) ô chọn repo có các repo ở thanh bên và "Chọn thư mục…". (Q7 a) kết quả gần nhất của agent chỉ tìm trong 500 lần chạy mới nhất của host, không thêm bước kho; agent ít dùng có thể không có kết quả. **Bước V3-3 (2026-12-23, advisor theo ủy quyền của PM):** (Q8 a) màn vận hành chính là Trang chủ, không dựng danh sách thứ tư: "Đang chạy" có thêm repo, Việc, agent và nút dừng. Điều này đổi Q4 (a) riêng cho việc dừng; Trang chủ vẫn không duyệt, từ chối hay bắt đầu gì. (Q9 a) dừng một Task là "Hủy" như màn Task, không chạy lại được. (Q10 a) hỏi trước khi hủy Task, lần chạy quy trình và Plan; tab thì dừng ngay như trên Board. (Q11 a) Bảng agent tự đọc lại hoạt động mỗi 10 giây khi đang xem; đổi D106 riêng cho lượt đọc này. (Q12 a) chưa gộp các lượt đọc của Trang chủ, đo ở vòng QA rồi tính. **Bước V3-4, hàng đợi chạy (2026-12-23, advisor theo ủy quyền của PM; IKE-379, mục 4D):** mặc định không giới hạn; giới hạn tính các lần chạy headless trên một host. (Q13 a) bước của Plan và quy trình chờ tại chỗ, lệnh chạy của anh được giữ lại qua restart; dựng thành hai commit. (Q14 a) Desktop cũ không biết chờ thì bị từ chối khi hết chỗ: đổi dòng V3 của `docs/v3-architecture-proposal.md` mục phiên bản (trước ghi là chờ ngầm). (Q15 a) chờ quá 24 giờ thì bỏ, có lý do. (Q16 a) Việc đổi người nhận trong lúc chờ thì bỏ. (Q17 a) hết hạn mức tài khoản thì không chờ reset. (Q18 a) mất hàng rào so với lúc xin thì bỏ. V3-5 phải cho Giao và "Task" biết chờ trong cùng bản phát hành với ô đặt giới hạn. (Sàn kho, sau rà soát bảo mật thiết kế) hai bước kho mới nâng sàn lên 38 và 39, đúng luật O2 b của PM; dòng "sàn không nâng" của bản kiến trúc bị đổi. v0.0.20 chỉ biết 32 bước và sàn hôm nay đã là 37, nên lùi về bản đó vốn đã không mở được kho. (Task con) Task con được duyệt không xếp hàng: hết chỗ thì đề xuất trở lại chờ duyệt. PM có thể đổi bất kỳ câu nào trước V3-5. **Bước V3-5, hàng đợi trên Desktop (2026-12-23, advisor theo ủy quyền của PM; IKE-381, mục 4E):** (Q19 a) lệnh chờ là hàng ở cuối "Đang chạy", ghi "Chờ chỗ chạy". (Q20 a) lệnh chờ bị bỏ hiện ở "Vừa xong" 24 giờ kèm lý do. (Q21 a) Bảng agent giữ nguyên. (Q22 a) thẻ Việc giữ nguyên, chỉ chặn giao lần hai. (Q23 a) Việc chuyển sang Đang làm ngay khi giao, kể cả khi lệnh còn chờ. PM có thể đổi bất kỳ câu nào trước khi dựng. **Bước V3-6 (2026-12-24, advisor theo ủy quyền của PM; IKE-386, mục 4F):** (Q24 a) mỗi bản ghi lần chạy tối đa 1 MiB, giữ đầu và cuối, bỏ giữa; (Q25 a) giữ 30 ngày và 200 MiB mỗi host; (Q26 a) kết quả công cụ giữ 2 KiB đầu và 2 KiB cuối; (Q27 a) không giữ phần suy nghĩ; (Q28 a) host không rào được vẫn giữ bản ghi và nói rõ; (Q29 a) mỗi host một công tắc, mặc định bật, tắt là xóa hết sau khi hỏi; (Q30 a) không đọc được kho khóa thì không ghi và nói lý do; (Q32 a) chỉ phát hành cùng V3-7. Bộ lọc theo tên rộng hơn danh sách PM đã chốt (thêm key, credential, auth). Token API và token điện thoại lọc theo dạng, vì host chỉ giữ hash. Rà soát bảo mật thiết kế 2026-12-24 cho dựng: lọc cả dạng hex của kho khóa; token Jira và Sentry của site không có monitor cũng được lọc; đọc khóa để lọc không bao giờ làm kẹt quyết định; hỏi trạng thái kho khóa macOS mà không đọc mục nào (D4 a), hỏi như các lượt đọc nền hôm nay (b) chỉ khi PM cho phép. Bốn commit đầu không lưu gì. PM đổi được tới khi V3-6 dựng xong. **Bước V3-7, đọc bản ghi và công tắc (2026-12-24, quyết định của PM; IKE-388, mục 4G):** (Q33 a) bản ghi mở được ở mọi nơi thấy lần chạy: trang Việc, "Task", từng bước của Plan và của "Quy trình"; lý do: "Task" ẩn các bước, nên quy trình không gắn Việc sẽ được ghi mà không đọc được. Bỏ: chỉ trang Việc và "Task", hoặc chỉ trang Việc. (Q34 a) lần chạy đang đi thì mục mới tự hiện, đọc mỗi 3 giây chỉ khi bản ghi đang mở và cửa sổ đang hiện; lý do: xem được để dừng kịp. Bỏ: chỉ đọc khi bấm "Cập nhật". (Q35 a) một thông báo sau bản cập nhật, có đường tới Cài đặt; lý do: app bắt đầu lưu lời của agent thì anh phải biết ngay. Bỏ: chỉ có dòng trong Cài đặt và ghi chú phát hành. Thiết kế: không đổi mã host; chữ của bản ghi chỉ hiện như dữ liệu (không Markdown, không liên kết); cần rà soát bảo mật.
- **Các ticket lẻ của V3 (2026-12-24, quyết định của advisor theo ủy quyền của PM: "ask advisor for decision much more"):** (IKE-383) "Host rảnh nhất" xếp host còn chỗ chạy trước host hết chỗ; host có lệnh đang chờ là hết chỗ; host không đặt giới hạn, host cũ, hoặc host không đọc được giới hạn thì tính là còn chỗ và xếp theo số lần chạy như trước. (IKE-374) đường dẫn mạng (`\\máy\thư-mục`) bị từ chối cho ghi chú của repo và cho thư mục của đề xuất qua API, cùng luật với mã repo; ổ đĩa đã gán chữ cái vẫn dùng được, vì chính người dùng đã nối nó. Mã repo của ghi chú không còn hỏi git, vì git đi theo file `.git` sang máy khác; ghi chú của worktree bị dời tay, repo của người dùng khác, `.git` có `commondir`, hoặc repo trên ổ mạng đổi mã: vẫn xem và sửa được, nhưng lần chạy không đọc nữa, không chuyển dữ liệu. (IKE-378) host từ chối chạy Task gốc của một lần chạy quy trình, và từ chối hủy nó; Task gốc lỡ có lần chạy riêng thì lệnh hủy chỉ dừng lần chạy đó, không đổi Task và Việc, để không ai mất nút dừng. (IKE-373, spec 4H.1) push chờ được tìm bằng cách hỏi host cổng đã duyệt mới nhất của Task gốc từng lần chạy đang chạy, không đổi host. (IKE-389, spec 4H.2) `wfrun.get` kê thêm Task của các vòng trước và của người sửa; phép đo cỡ câu trả lời (AC243) dùng ghi chú do host viết, còn ghi chú tay quá dài là lỗi có sẵn, ticket IKE-393. (IKE-391) thư viện Rust có bản vá được cập nhật ngay, trước 374 (RUSTSEC-2026-0650 và các mã khác, `c84df686`); thư viện JavaScript cập nhật trước lần phát hành kế. (IKE-395) trạng thái mà app chưa biết hiện "không đọc được", màu trung tính, như Bảng agent. Thứ tự: host 378, 389 (PM đưa lên trước, 2026-12-24), 391, 374, đo của 382, 380; giao diện 383, 373, 389.
- **V4, kiểm tra do host chạy (2026-12-25, quyết định của PM, IKE-408, `docs/v4-quality-gates-spec.md`):** (Q1 a) một kiểm tra bắt buộc chưa "Đạt" thì chặn "Xong", kèm lối "Đóng dù chưa đạt" có hỏi lại và được ghi lại; (Q2 a) kiểm tra chạy sau mỗi Lượt giao thành công mà nội dung chưa có kết quả, ở chặng quy trình có yêu cầu, và khi bấm; (Q3 a) trên máy không rào được, kiểm tra theo đúng việc nó kiểm: việc giao bằng tay thì chạy và ghi "Không rào", việc tự động cần công tắc cho phép của host; (Q4 a) người sửa của vòng sửa nhận đầu ra của lệnh, tối đa số vòng đã đặt, hết vòng thì lần chạy thất bại và "Chạy tiếp" được. Lý do: lời của agent không phải là kết quả, nhưng một kiểm tra chập chờn không được khóa việc của chủ. Phương án bỏ: chặn hẳn hoặc chỉ hiện (Q1), chỉ chạy khi bấm (Q2), không chạy hoặc hỏi mỗi lần trên máy không rào (Q3), luôn thất bại và chờ (Q4). **Mặc định, đề xuất của analyst, PM chưa bác:** (1) kiểm tra đang chạy chiếm một chỗ của giới hạn lần chạy, mỗi host chạy một kiểm tra một lúc; (2) không tự chạy lại, "Chạy lại" bằng tay, đạt sau khi hỏng trên cùng nội dung vẫn tính và có ghi; (3) giới hạn thời gian đặt cho từng kiểm tra, 10 phút nếu không đặt, từ 1 đến 60; (4) giữ dấu vân tay của toàn bộ đầu ra và 8 KiB cuối đã lọc khóa; (5) giữ 10 kết quả gần nhất của mỗi kiểm tra trong một thư mục, tối đa 30 ngày; (6) điện thoại không đóng được Việc có kiểm tra bắt buộc chưa đạt; (7) duyệt của kiểm tra mất hiệu lực khi host từ không rào được thành rào được, như quy tắc của giám sát. **Thiết kế (kiến trúc sư, 2026-12-25, chờ bản thử ở mục 10.3 của spec):** host tự dựng hàng rào cho một lệnh thường từ chính các danh sách của `sandbox.rs` (`sandbox-exec` trên macOS, bubblewrap trên Linux, Windows không có), mạng chỉ qua một proxy nhỏ tới các miền một lần chạy được tới, `.git` chỉ đọc. Lý do: "host này rào được không" vẫn chỉ có một câu trả lời cho lần chạy, giám sát, quy tắc cột và kiểm tra. Phương án bỏ: gói npm `sandbox-runtime` (chủ phải cài thêm, có câu trả lời thứ hai, yếu hơn ở phép đo M16); chạy lệnh qua một lượt model (tốn token, lại là lời của agent). V4-1 phát hành được một mình: cap `checks` chỉ hứa lưu và duyệt danh sách, cap `checks.run` đến cùng phần chạy. **Advisor, theo ủy quyền của PM, 2026-12-25 (PM có thể bác):** (1) lưu và duyệt là một thao tác ("Lưu và duyệt"), không có bản nháp trên host; một lần duyệt đã lưu chỉ mất hiệu lực khi host mới rào được lệnh, hoặc khi danh sách hay thư mục repo bị đổi ngoài app; (2) giới hạn: 10 kiểm tra một danh sách, tên 40 ký tự, lệnh 1000 byte, 1 đến 60 phút; (3) "Mở cổng trên máy này": không cổng nào mở, trừ các cổng chủ gõ cho từng kiểm tra (tối đa 20, từ 1024 đến 65535, hiện khi duyệt; đến cùng V4-2), vì trên macOS 27.3 luật "mở hết rồi cấm từng cổng" đo được là không giữ; (4) V4-2: trên máy rào được không có lựa chọn "chạy không rào" cho riêng một kiểm tra; thư mục `.git` chỉ đọc với kiểm tra; mạng chỉ qua proxy của host. **Siết thêm cho kiểm tra tự chạy (điều kiện của rà soát bảo mật, EM nhận, 2026-12-27; PM có thể đổi lại từng điều; spec 12.2 và 15.2):** (Q3 a) danh sách được duyệt lúc host rào được mà sau đó host không rào được nữa: chỉ kiểm tra có người bấm mới chạy không rào, cho tới lần duyệt mới; (Q3 a) sau khi host khởi động lại, kiểm tra còn chờ tính là không do người bấm, cho tới khi có người bấm; (Q2 a) ở chính thư mục repo, kiểm tra chỉ tự chạy sau khi lệnh chuẩn bị đã đạt một lần từ một lần bấm, worktree thì như cũ; (Q1 a) khi danh sách của chính thư mục Lượt giao không bắt buộc kiểm tra nào (không có danh sách, thư mục đã bị gỡ hoặc không còn dẫn về repo có danh sách, hay chỉ có kiểm tra tùy chọn), "Xong" theo danh sách của repo của Việc và hỏi "Đóng dù chưa đạt", kể cả với Lượt giao gắn từ repo khác không có kiểm tra bắt buộc. Lý do: không ai bấm thì lệnh không được chạy với ít rào hơn lúc duyệt, và không tự cài đặt gì vào thư mục làm việc của chủ. Phương án bỏ: giữ nguyên Q2 và Q3 cho mọi trường hợp (chủ không thấy lúc hàng rào mất đi); không tự chạy ở máy không rào được hoặc ở thư mục repo (mất kiểm tra tự chạy ngay cả khi chủ đã đồng ý).
- **V5, sơ đồ lần chạy quy trình (2026-12-27, quyết định của advisor theo ủy quyền của PM, IKE-429, `docs/v5-run-canvas-spec.md` mục 10):** (Q1 a) điều kiện đặt trong trình sửa chặng, trình dựng sơ đồ kéo thả để sau V5; (Q2 a) điều kiện chỉ đọc điều host tự biết; (Q3 a) so sánh hai lần chạy của cùng quy trình trên cùng host, chỉ số liệu và trạng thái; (Q5 a) nhật ký đã xóa thì vẽ từ trạng thái đã lưu và nói rõ thứ tự đã mất; (Q6 a) các loại nút của kế hoạch, thêm điều kiện và thử lại; (Q7 a) chế độ "Sơ đồ" cạnh "Danh sách". Lý do: đủ cho mục tiêu của V5 với ít việc nhất, và lời của agent không lái được quy trình. Phương án bỏ nằm trong spec. (Q4 a, kèm điều kiện của rà soát bảo mật thiết kế 2026-12-27) thử lại tối đa 3 lần thêm một nút và 10 lần một lần chạy, chờ 0 đến 600 giây; lần thử lại không bao giờ ít rào hơn lần trước; sau khi host khởi động lại, mọi lần thử lại tính là không do người bấm, nên công tắc dừng và công tắc cho phép áp dụng cho tất cả; tiến trình cũ phải chắc chắn đã dừng. Chặng có duyệt, đẩy, chờ người hoặc kiểm tra bắt buộc không nhận điều kiện. Lý do: một lần thử lại là lần chạy không ai bấm, và điều kiện không được lấy mất quyết định của chủ. (Q8 a, 2026-12-27) trình sửa có nút "Lưu lên host" ghi bản đã xem lên host, không tự đồng bộ; chi tiết chốt trong V4-5. Engine đồ thị (V5-2) chỉ bắt đầu khi V4-5 và các sửa của vòng QA V4-7 đã xong. PM có thể đổi bất kỳ câu nào.
- **V5-8 so sánh hai lần chạy (2026-12-30, quyết định của PM, IKE-494, `docs/v5-run-canvas-spec.md` mục 15):** (1 a) một bảng, mỗi bước một dòng, hai lần chạy cạnh nhau; (2 a) đếm lỗi qua mọi vòng sửa; (3 a) không đưa chữ của agent vào bảng.
- **V5-6 điều kiện của giai đoạn (2026-12-30, quyết định của PM, IKE-504, `docs/v5-run-canvas-spec.md` mục 16):** (1 a) điều kiện theo một kiểm tra đọc kết quả đang có, host không tự chạy gì; (2 a) không có số liệu thì giai đoạn vẫn chạy và sơ đồ ghi rõ; (3 a) số lỗi của giai đoạn có vòng sửa là lỗi còn lại ở vòng cuối. Theo thiết kế, đổi một nửa lựa chọn cũ của kiến trúc sư: `Stage` có thêm một trường `condition` tùy chọn mà chuỗi giai đoạn không bao giờ có; bảo mật đã đồng ý kèm ba điều kiện. Bước kho 44 là một chiều.
- **V5-7 tự thử lại một bước hỏng (2026-12-30, PM đã trả lời hai câu ở `docs/v5-run-canvas-spec.md` mục 17.12: 1 (a), 2 (a); các điều kiện của bảo mật đã ghi vào thiết kế):** chính sách nằm trên từng bước agent; số lần thử ghi trên chính lần chạy; bước đang chờ vẫn là "đang chạy" trong kho; một lần bắt đầu bị từ chối thì không thử lại; lần nào cũng chỉ thử lại khi đã xác nhận agent của lần trước và mọi tiến trình sinh ra từ nó đều đã dừng, không tính việc giao cho chương trình đã chạy sẵn (macOS theo coalition, Windows mỗi lần chạy một job object, Linux một tiến trình nhỏ của host đứng trên agent; có trên từng hệ máy một, macOS trước, hệ nào chưa có bằng chứng thì chưa có tự thử lại); sau khi host khởi động lại, cả lần chạy tính là không do người bấm cho tới khi bấm "Chạy tiếp". Lý do: đi đúng đường của `condition` nên mã băm, bản chụp và "Chạy tiếp" tự mang theo; đếm trên lần chạy thì không cần đặt lại và host sập không làm mất. Phương án bỏ: chính sách trên giai đoạn hoặc trên Role; bộ đếm riêng trên bước; chờ một khoảng cố định, hoặc thấy nhóm tiến trình của agent trống, rồi coi như đã dừng; cgroup trên Linux. Hệ quả: bước kho 45 là một chiều; phần xác nhận nằm ở khối đầu nên khối đầu lớn hơn; khối sau khởi động lại vẫn phát hành sau được; trên Windows một lần chạy không vào được job riêng vẫn chạy như hiện nay và không được tự thử lại.
- **Đầu ra dồn trong terminal (2026-12-25, quyết định của PM, IKE-415, `docs/terminal-output-spec.md`):** khi hơn 16 MB chữ chờ hiển thị, ikeTerm bỏ phần cũ nhất, giữ ít nhất 4 MB mới nhất và ghi một dòng báo đã bỏ bao nhiêu MB. Chương trình không phải chờ, kể cả khi cửa sổ ẩn.
- **Chương trình in nhanh hơn host đọc (2026-12-26, quyết định của PM, IKE-419, `docs/terminal-output-spec.md` mục 10):** chương trình chậm lại theo tốc độ đọc của chính host, không bao giờ theo tốc độ của trang hay terminal; host chỉ gửi tiếp khi trang báo đã nhận và bỏ phần cũ nhất theo luật của quyết định trên. "Chương trình không phải chờ" ở trên nghĩa là không chờ trang. PM chọn "Chậm theo host".
- **Ảnh trong terminal (2026-12-18, quyết định của PM, IKE-343, `docs/terminal-images-spec.md`):** (Q1 c, trái khuyến nghị) terminal hiện ảnh chương trình tự vẽ trong đầu ra VÀ ảnh anh dán từ clipboard, vẽ trong terminal; ikeTerm vẫn không tự tạo thumbnail từ kết quả công cụ; (Q2 a) cả ba giao thức (kitty, iTerm2, SIXEL) qua addon `@xterm/addon-image`, thử kitty trước bằng một bản thử với beta 0.10, nếu không hiện được ảnh Claude Code vẽ thì lùi về iTerm2 và SIXEL và báo PM; (Q3 a) bấm vào ảnh mở khung xem lớn có Sao chép và "Lưu ảnh…" (dùng lại khung phóng to của Chat), chỉ khi chương trình không bắt chuột, ảnh chỉ lưu khi anh chọn; (Q4 a) 6 Mpx một ảnh, 64 MB một terminal, 192 MB cả app, chuỗi chưa hoàn chỉnh tối đa 8 MB, quá giới hạn thì hiện chữ giữ chỗ; (Q5 a) ảnh mất khi phát lại sau kết nối lại và hiện một dòng báo. Lý do: ảnh trong đầu ra là dữ liệu không tin cậy từ chương trình nên có giới hạn giải mã, không lưu byte ảnh vào nhật ký sự kiện; ảnh dán cùng tệp với đường dẫn đã gõ cho chương trình. Phương án bỏ: dải thumbnail từ bản ghi công cụ (Q1 b), chỉ iTerm2 và SIXEL hay chỉ kitty (Q2), chỉ xem hay không phóng to (Q3), giới hạn chặt hay rộng (Q4), host giữ ảnh trong bộ nhớ hay trong bộ đệm cuộn (Q5). Bổ sung (PM 2026-12-18): cho cài thử beta `@xterm/addon-image` bằng `npm install --no-save` để chạy bản thử kitty (không ghi `package.json`; chỉ ghi khi bản thử đạt và PM đồng ý phiên bản cụ thể; cần giấy phép MIT); khi đầy bộ nhớ ảnh thì xóa ảnh cũ nhất và thay bằng chữ giữ chỗ (AC51), AC48 chỉ còn giới hạn 6 Mpx cho ảnh dán. Thiết kế (mục 11): ikeTerm KHÔNG trả lời XTVERSION (không tự xưng kitty hay Ghostty); trần 50 MB cho tệp ảnh dán (vượt thì không gõ đường dẫn); trên Windows có thể ảnh không hiện (ConPTY). **Bản thử kitty KHÔNG đạt (2026-12-18, PM chốt lùi):** cặp beta `@xterm/addon-image@0.10.0-beta.335` trên `@xterm/xterm@6.1.0-beta.340` không hỗ trợ ký tự giữ chỗ `U=1` (Claude Code dùng cách đó), nhận `o=z` không giới hạn, và không bản beta nào chạy trên lõi 6.0.0 của app. PM chọn lùi về `@xterm/addon-image@0.9.0` trên lõi 6.0.0: chỉ ảnh theo giao thức inline (OSC 1337), SIXEL và ảnh dán; ảnh Claude Code tự vẽ (kitty) KHÔNG hiện trong ikeTerm; bỏ AC1, AC4, AC6, AC20, AC36; không đặt biến `CLAUDE_CODE_FORCE_TERMINAL_IMAGES`; ảnh inline lớn hơn lưới bị từ chối (không co); cần bản thử lặp lại với 0.9.0 (S0') và lời PM về đúng phiên bản trước khi thêm vào `package.json`. **Bản thử S0' (0.9.0 trên 6.0.0) đạt với giao thức inline nhưng KHÔNG đạt với SIXEL (PM chốt bỏ SIXEL, 2026-12-18):** addon giải mã SIXEL ngay khi dữ liệu đổ vào nên không thể từ chối trước; một SIXEL 8 Mpx không khai kích thước làm web view phình 100-300 MB và mười SIXEL 5,9 Mpx trong một lần ghi lên tới +281 MB, vượt trần 192 MB. Quyết định: chỉ giao thức inline (OSC 1337) và ảnh dán; addon dựng với `sixelSupport: false`; chương trình vẽ SIXEL (chafa, lsix) không hiện ảnh; Q2 "cả ba giao thức" thu lại còn một giao thức. **PM duyệt đúng `@xterm/addon-image@0.9.0` sau khi S0'' đạt (2026-12-19).** **Advisor, theo ủy quyền của PM, 2026-12-19 (PM có thể đổi):** (1) phản hồi XTSMGRAPHICS khi tắt SIXEL bị chặn bằng một handler CSI (tiền tố `?`, chữ cuối `S`) đăng ký sau addon, không dùng bộ lọc `onData`; F2 kiểm thứ tự handler, thêm hàng vào AC28; (2) xem lớn dùng chung thành phần zoom của Chat, không dựng hộp thoại thứ hai; ô giữ chỗ của ảnh chương trình bị đuổi phải khớp AC51 và dòng chữ thay thế; (3) `size=` giữ nghiêm ngặt, xét lại nếu mẫu byte thật của các trình xem phổ biến thiếu `size=`; (4) mở phiếu riêng kiểm xem trang web ngoài trong cửa sổ `main` có gọi được lệnh của app không. **Advisor, theo ủy quyền của PM, 2026-12-19 (PM có thể bác): ngoại lệ hẹp cho quy tắc "chỉ dùng API công khai" của mục 11.18** (spec 11.22). Lý do: rà soát bảo mật (chặn) thấy phép dò ảnh còn sống bằng `getImageAtBufferCell` có thể bị ép cấp phát hàng GB. Cho phép đúng một hàm đọc `addonStore(addon)` trong `src/lib/termImages.ts`, chỉ đọc `addon._storage._images` và `._lastId`, khi `@xterm/addon-image` ghim đúng `0.9.0`; kiểm hình dạng trước khi dùng, sai thì tắt addon (an toàn khi lỗi); `src/lib/addonShape.check.ts` báo lỗi nếu hình dạng đổi. Phương án bỏ: chỉ API công khai và dò thưa hơn (vẫn chép tới 256 canvas lớn); bỏ phép dò, chỉ tin `storageUsage` (mất thứ tự tuổi của AC51).
- Usage hiển thị theo token, không hiển thị tiền. Quota (đã dùng và còn lại, cửa sổ 5 giờ và 7 ngày) hiển thị trong dialog "Tài khoản & quota" theo quyết định 2026-11-16. Nguồn: endpoint usage của Anthropic với OAuth token của từng tài khoản, đúng cách Orca làm. Endpoint không có trong tài liệu công khai: nếu lỗi hoặc đổi, dialog báo "không lấy được quota" và không ảnh hưởng phần còn lại. Mỗi tài khoản được gọi tối đa một lần mỗi 5 phút, chỉ khi dialog mở. Footer không hiện quota.
- Tracking dùng polling, không dùng file watcher.
- PATH của tab lấy từ login shell (`zsh -ilc`), lấy một lần. App mở từ Finder không có PATH của nvm, nên `claude` không tìm thấy nếu không làm vậy.
- Menu mặc định bị thay bằng menu chỉ có Quit. Menu mặc định có Close Window ăn Cmd+W, trùng phím đóng tab.
- Layout kiểu agent IDE: sidebar repo (có số tab), thanh tab chip cho repo đang chọn, status bar dưới cùng. Đối thủ cùng pattern, xem mục 10.
- UI: shadcn/ui (base radix) trên Tailwind v4, icon lucide-react, font Geist. Chỉ dark. Component nằm trong `src/components/ui/`, copy vào repo, không phải dependency runtime.

Mặc định, đổi được bất cứ lúc nào:

- Config ở `~/.iketerm/`, cùng đường dẫn trên cả hai OS.
- Làm macOS trước, Windows sau trong Phase 8.
- Tên app: ikeTerm.
- `maxBusyAgents` = 3. Polling 3 giây.

## 7. Rủi ro

| Rủi ro | Ảnh hưởng | Cách giảm |
|---|---|---|
| `~/.claude/sessions` và transcript là định dạng nội bộ của Claude Code | Tree và usage sai hoặc trống khi Claude Code cập nhật | Parser tolerant, fixture test, log lỗi, banner "không đọc được" thay vì crash. Đã kiểm với Claude Code 2.1.299. |
| App GUI không thừa hưởng PATH của shell (nvm) | Không tìm thấy `claude` | Resolve PATH bằng login shell lúc khởi động. Gate B ở Phase 0. |
| Trên Windows, `claude` cài qua npm là file `.cmd`, có thể không spawn trực tiếp | Tab Claude lỗi trên Windows | Spawn qua `cmd /c` hoặc PowerShell. Kiểm ở Gate A trên Windows. |
| Nhiều agent cùng lúc tốn quota nhanh | Hết quota giữa phiên | Cảnh báo khi busy vượt `maxBusyAgents`. Hiển thị ước lượng token. |
| Mỗi worktree có `node_modules` riêng | Tốn disk, cần cài lại deps | `worktreePostCreate` trong config. Ghi trong README. |
| Xóa worktree nhầm làm mất thay đổi chưa commit | Mất công việc | Chặn khi dirty hoặc unpushed. Không xóa branch. |
| Usage lệch vì session đang ghi dở | Số liệu tạm thời sai | Nhãn "ước lượng từ transcript". Số cập nhật ở lần polling sau. |
| Transcript chứa prompt và code | Lộ dữ liệu nếu lưu sai chỗ | Chỉ lưu số liệu. `usage.json` quyền `600`. |
| Polling tốn CPU | Máy nóng, pin nhanh hết | Polling 3 giây, chỉ khi app hiển thị, git call tuần tự. |
| `ANTHROPIC_API_KEY` còn trong env | Bị tính tiền API thay vì subscription | Bỏ khỏi env khi chạy Claude. Kiểm ở Gate A. |
| Env kế thừa từ phiên Claude Code (`CLAUDECODE`, `CLAUDE_CODE_*`) | `claude -p` trả `API Error: 400 system.4.type`. Tái hiện 2026-10-14 trong phiên Claude Code. Bỏ các biến này là cần, nhưng chưa đủ | Khi spawn tab Claude và `claude -p`, bỏ các biến `CLAUDECODE` và `CLAUDE_CODE_*`. Kiểm ở Gate A và Phase 3. |
| Route Headroom (`127.0.0.1:8787`) trả `400 system.4.type` ngẫu nhiên, kể cả env sạch. Đo 2026-10-14: khoảng 1/3 số lần gọi | Ứng dụng tự thử lại tối đa 2 lần, chỉ với lỗi này, rồi báo lỗi. Một lần test thật vẫn lỗi cả 3 lần. Chưa xác minh nguyên nhân phía proxy, và không đổi route. |
| Điều khoản Anthropic về tự động hóa | Rủi ro với tài khoản | Chỉ gọi `claude` CLI chính thức, theo thao tác của người dùng. Chưa verify điều khoản, cần kiểm tra trước khi dùng nhiều. |
| Rust còn mới với người làm | Chậm ở Phase 1 | Rust chỉ giữ PTY, git và đọc file. UI để ở React. |
| Quirk của ConPTY trên Windows | Terminal lỗi trên Windows | Test trên Windows ngay ở Phase 1. |
| Unsigned app bị Gatekeeper hoặc SmartScreen chặn | Mở app khó | Ghi hướng dẫn mở lần đầu vào README. |
| Số liệu size và RAM là ước lượng từ blog | Kỳ vọng sai | Đo thực tế ở Phase 8. |

## 8. Tiêu chí thành công

- Chạy 3 agent song song trên 3 worktree. Cây và badge đúng suốt phiên làm việc.
- Usage theo worktree khớp kiểm tra tay trên ít nhất 1 session.
- Installer dưới 15 MB. Đạt: 2.41 MiB (macOS).
- RAM lúc idle thấp hơn Electron đo trên cùng máy. Đo app: khoảng 214 MB RSS. Chưa đo Electron để so.
- Dùng ít nhất 1 tuần làm terminal chính, không quay lại Terminal.app.
- Hỏi Claude trả lời đúng với đoạn đã chọn.

## 9. Ghi chú kiểm chứng

Test tự động (2026-10-15, macOS):

- `npm run test:e2e`: 25 test Playwright chạy app React thật trong Chromium, chỉ giả phía Rust (`e2e/mock.ts` thay `__TAURI_INTERNALS__`). Phủ: khởi động, Quick Launch, badge busy/idle/status lạ theo pid, cảnh báo `maxBusyAgents`, hỏi trước khi đóng tab busy, tab thoát và Mở lại, zoom, tìm, kéo thả, Usage, `±file ↑↓`, Task mới, tab Setup, xóa worktree dirty, chèn câu trả lời Hỏi Claude (không lọt ESC), dừng polling khi ẩn. Cần Vite ở `localhost:1420` (tự bật nếu chưa chạy).
- Từ 2026-10-15 phủ thêm: panel Thay đổi, `Cmd+J`, bấm worktree, gửi prompt nhiều agent. Không phủ: Rust thật, cửa sổ Tauri thật, WebGL (chạy với `--disable-webgl`), Gate B, Windows.
- `cargo test real_claude_pid_matches_session_file -- --ignored --nocapture`: chạy `claude --model claude-haiku-5-5` thật dưới PTY như một tab, không gửi prompt. **Pid của PTY child trùng pid trong `~/.claude/sessions/<pid>.json`, status `idle`** (2026-10-15). Trong thư mục chưa được tin cậy, `claude` chờ trust prompt và chưa ghi file session, nên badge chưa hiện cho tới khi bạn chấp nhận.

- Mỗi phase kết thúc bằng bước kiểm tra tay hoặc test đã nêu. Không đánh dấu xong khi chưa chạy.
- Kết quả kiểm tra ghi kèm ngày, máy và lệnh đã dùng. Kiểm tra không chạy được thì ghi `SKIPPED` và nêu lý do, không tính là pass.
- Kiểm tra usage bằng script tay phải dùng cùng file transcript mà app đọc.


**Đợt B1 (2026-10-16): tín hiệu "agent chờ người"**

- Có tài liệu: `https://code.claude.com/docs/en/agent-view` nêu `status` là `busy`, `waiting` hoặc `idle` khi tiến trình còn sống, và `waitingFor` (chỉ khi `waiting`) là một trong `permission prompt`, `input needed`, `sandbox request`, `worker request`, `dialog open`. Trang không nói `~/.claude/sessions/<pid>.json` có cùng giá trị, nhưng file đó có trường `status` và `statusUpdatedAt`, nên app dùng cùng đường đọc.
- Đã quan sát thật: tiêu đề terminal (OSC 0) đổi `✳` (rảnh) và `◐`/`◑` (đang chạy) trong một phiên `claude --model claude-haiku-5-5` dưới PTY. Claude còn gửi truy vấn `OSC 7501`; trang `terminal-config` nói đó là Program Status Protocol, báo working, waiting, done cho terminal hỗ trợ (cần Claude Code 2.1.295 trở lên). Chưa đọc đặc tả giao thức, chưa dùng.
- **Chưa quan sát**: file session thật với `status: "waiting"` lúc Claude xin quyền. Lần chạy thử để bắt nó bị auto mode chặn hai lần, và người dùng không kiểm tay được. Phần B2 đến B4 dựa vào tài liệu, kiểm bằng e2e giả, chưa kiểm với Claude thật.
- Hook `Notification` (có `permission_prompt`, `idle_prompt`, `agent_needs_input`) tồn tại, nhưng tài liệu không nói bật được hook riêng cho từng lần chạy. Không dùng.

## 10. Tham khảo đối thủ (2026-10-14)

Nguồn: Orca ([github.com/stablyai/orca](https://github.com/stablyai/orca)), SpaceVibe Deck ([deck.spacevibe.dev](https://deck.spacevibe.dev/)), BridgeMind ([bridgemind.ai](https://www.bridgemind.ai/)). Chỉ học UI, không copy.

Đã áp dụng vào UI (2026-10-14):

- Theo ảnh chụp Deck thật: bỏ thanh tab chip, tab là các dòng trong sidebar. Nút "Tab" ở đầu sidebar mở Quick Launch. Thanh trên cùng hiện breadcrumb `repo › branch`. Vùng chính là lưới pane có viền bo góc và header riêng, một pane lớn bên trái và các pane xếp dọc bên phải khi có 3 tab. Nút lưới ở thanh trên bật hiển thị mọi tab của repo cạnh nhau. Lưới tối đa 4×4 (16 pane): 1 cột cho 1 pane, 2 cột đến 4 pane, rồi gần vuông nhất, tối đa 4 cột; 3 pane dùng kiểu Deck. Quá 16 tab thì tab đang chọn thay pane cuối. Chưa kéo đổi kích thước được. Breadcrumb thêm tên tab đang chọn (`repo › branch › tab`).
- 2026-10-19: thiết kế lại UI hướng A+B (mục "Cần bạn" ghim, bảng Agents, nhãn trạng thái, khoảng cách). Chi tiết ở `docs/ui-redesign-spec.md`, `docs/ui-redesign-plan.md`.
- Chưa làm từ ảnh Deck: cây file và tab Changes ở panel phải, thanh usage cuối sidebar, hàng icon agent trên header pane.

- Sidebar phân cấp repo → tab, mỗi tab một dòng có icon và nút đóng, mỗi repo có số tab (Deck, Orca).
- Quick Launch bằng Cmd+T: một danh sách chọn repo và loại tab (Deck).

Thêm từ ảnh chụp Deck và Orca bạn gửi, và trang landing/docs (2026-10-14). Chưa làm:

- Sidebar dòng hai tầng: tiêu đề tác vụ và dòng phụ "agent · trạng thái · kết quả" (Deck, ví dụ "Codex · 96 passed · 0 failed"). Cần tiêu đề và trạng thái từ Phase 5.
- Sidebar chia theo repo → branch → agent, branch worktree có nhãn "worktree" (Deck). Orca: repo → worktree → "3 agents" mở rộng được, mỗi dòng có icon trạng thái (vòng quay vàng là đang chạy, chấm xám là rảnh, chấm xanh là xong) và tuổi "6h".
- Thanh trên cùng của Deck: số "cần bạn" (chấm vàng) và số đang chạy (chấm xanh).
- Cuối sidebar Deck: hàng icon (lịch sử, usage, git graph, chat, trình duyệt, cài đặt). Phím tắt Deck: Cmd+Shift+B explorer, Cmd+Shift+U usage, Cmd+Shift+Y lịch sử phiên.
- Panel phải có tab Files và Changes (Deck: Changes hiện +64 −12; Orca: icon files, search, source control, checks). Cả hai chỉ xem. Dùng `git status` của Phase 4.
- Status bar Orca: thanh usage của từng agent theo cửa sổ 5 giờ và tuần, số terminal, RAM. Phần usage chỉ hiện token, không hiện %.
- Hàng icon chọn agent ở header mỗi pane (Deck, ảnh Deck v2.10).
- Orca có tab agent kèm tab Terminal trong cùng một thanh, và "hibernation" cho agent không dùng. Chưa rõ cơ chế, cần đọc docs đầy đủ.

Lưu ý nguồn: trang docs Orca tôi đọc được chỉ là phần giới thiệu, không có chi tiết trạng thái hay phím tắt. Phần Orca ở trên lấy từ ảnh chụp bạn gửi.

Đã làm theo hướng "bắt chước Orca, giữ Tauri" (2026-10-15, bạn chọn). Nguồn: README và cấu trúc repo Orca (MIT, Electron), chỉ học tính năng, không chép code:

- **Panel Thay đổi** (`Cmd+Shift+G`, nút ở thanh trên): danh sách file đổi của worktree đang chọn (`M A D R U ?`) và diff chỉ xem, tô màu `+`/`-`. Rust: `worktree_changes`, `file_diff` (file chưa theo dõi diff với `/dev/null`, chặn đường dẫn tuyệt đối và `..`, cắt diff trên 200 KB). Làm mới mỗi 3 giây khi panel mở. Đây là mục "Xem diff" ở 3.2 số 3. Chưa có nhận xét từng dòng.
- **Chuyển nhanh `Cmd+J`**: một ô tìm cho mọi tab và worktree.
- **Gửi prompt tới nhiều agent** (nút mũi tên gửi ở thanh trên): chọn các tab Claude, gõ prompt, gửi. Dán bằng bracketed paste rồi Enter ở lần ghi riêng. Agent busy mặc định bỏ chọn. Đây là mục fan-out 3.2 số 6. Chỉ ghi khi bạn bấm Gửi.
- Bấm tên branch ở sidebar để mở hoặc chuyển tới worktree.
- Chưa kiểm tay: gửi nhiều agent vào Claude Code thật (Enter sau paste có nhận không), panel Thay đổi trong cửa sổ Tauri.

- **Khôi phục phiên** (2026-10-15, mục 3.2 số 1): app lưu các tab đang mở (tên, command, repo, cwd, session id của Claude) vào `~/.iketerm/session.json` sau mỗi thay đổi. Lần mở sau, mỗi tab Claude chạy lại với `--resume <session id>` (chỉ khi command là `claude`). Tab shell mở lại đúng thư mục, không giữ scrollback. Tab đã thoát không được lưu. Chưa có session id (chưa qua trust prompt hoặc chưa thấy file session) thì tab mở như mới. Không lưu gì trước khi khôi phục xong, để không ghi đè phiên cũ bằng danh sách rỗng. Check: `node --experimental-strip-types src/lib/session.check.ts`. Đã kiểm với Claude thật (2026-10-15, haiku, `claude -p`): `--resume <id>` nhận id của lần chạy trước và giữ nguyên session id. Chưa kiểm dạng tương tác (tab thật).

- **Thông báo khi xong** (mục 3.2 số 2): agent chuyển busy sang idle lúc cửa sổ không có focus thì gửi thông báo hệ thống ("<tab> đã xong (<branch>)"). Dùng `tauri-plugin-notification`, chỉ cấp quyền hỏi, kiểm tra và gửi. Lần đầu macOS hỏi quyền; từ chối thì im lặng. Giới hạn: polling dừng khi cửa sổ ẩn hoặc thu nhỏ, nên các trường hợp đó không có thông báo. Chưa kiểm tay trên macOS thật.
- **Sidebar hai tầng**: dưới tên tab Claude có dòng phụ `<name của session> · đang chạy|rảnh`. `name` lấy từ `~/.claude/sessions/<pid>.json`.

- **Prompt đã lưu** (mục 3.2 số 5): `snippets: [{name, text}]` trong `config.json`, mở bằng `Cmd+Shift+P` (macOS) hoặc `Ctrl+Shift+P` (Windows). Chọn một prompt thì gõ vào tab đang chọn bằng bracketed paste, không Enter. Mẫu trong `config.example.json`.

- **Hỏi Claude về lỗi** (mục 3.2 số 4, 2026-10-15): tab Shell quét 80 dòng cuối của buffer sau mỗi lần ghi (debounce 500 ms). Thấy stack trace Node, Python hoặc Rust thì header pane hiện nút "Hỏi Claude về lỗi", mở panel Hỏi Claude với trace làm input và câu hỏi "Giải thích lỗi này và cách sửa.". Không tự chạy gì. Tab Claude không quét. Check: `node --experimental-strip-types src/lib/stackTrace.check.ts`; e2e có 1 test. Giới hạn: nhận diện bằng regex, trace định dạng khác (Go, Java) không bắt; Rust chỉ bắt dòng `panicked at` và frame `N: ...`. Chưa kiểm tay trong cửa sổ Tauri.

Làm sau, theo phase:

- Phase 4: dòng branch dưới tên repo, worktree làm cấp giữa repo và tab (Orca: project → worktree → agent).
- Phase 5: trạng thái mỗi tab trên sidebar: spinner khi busy, "Cần bạn" khi chờ input, "Xong" khi xong; số "cần bạn" trên từng repo; dòng tóm tắt một câu cho mỗi agent (Deck). Plan hiện chỉ có busy và idle. Chưa rõ file session có tín hiệu "cần bạn" không, phải kiểm trước.
- Phase 5: header sidebar hiện "N agent đang chạy" (Orca).
- Status bar theo thư mục hiện tại của terminal qua OSC 7, nên branch cập nhật sau `cd` (Deck). Dùng thay cho polling branch riêng.
- Khôi phục phiên: thẻ "Last session" kèm nút Reopen, mỗi agent resume bằng session id (Deck). Đã có ở mục 3.2.
- Chia pane cạnh nhau, kéo đổi kích thước, giữ tỉ lệ phân số để không trôi khi resize (Deck, Orca). Mục 3.2 số 8.
- Scrollback giữ lại sau khi khởi động lại, tìm trong scrollback (Orca). Một phần ở Phase 7.
- Danh sách agent "đã cài" và "chưa cài" kèm lệnh chạy (Deck). Hiện chỉ có preset Shell và Claude trong config.
- Đóng tab không làm thanh tab nhảy (Deck). Kiểm khi làm chia pane.
- Tìm kiếm toàn cục bằng Cmd+J qua worktree, tab, lệnh (Orca). Chưa có trong plan, thêm vào mục 3.2 phần xa nếu cần.
- Nhận xét từng dòng diff rồi gửi lại cho agent (Orca). Gắn với "Xem diff" ở mục 3.2 số 3.

Không lấy, giữ theo plan:

- Deck hiện "Estimated API cost" bằng tiền: vẫn cấm. Orca hiện % quota 5 giờ và 7 ngày: từ 2026-11-16 ikeTerm làm trong dialog "Tài khoản & quota" (mục 1 của mục 6, xem dòng Usage).
- Design mode, editor, GitHub/Linear, SSH, app mobile, Orca CLI: ngoài phạm vi, xem mục 3.3. Trình duyệt nhúng: làm từ 2026-11-19, xem mục 11.5.
- Preset chạy agent với cờ bỏ qua xác nhận quyền (Deck có vài preset như vậy). Không làm mặc định.

Lưu ý:

- Không tìm thấy sản phẩm "SpaceVibe IDE". Deck là sản phẩm gần nhất, tự mô tả là terminal macOS.
- Nguồn BridgeMind mâu thuẫn về việc chạy cloud hay desktop, và về giá. Chỉ dùng để tham khảo, không dựa vào số liệu của họ.

## 11. Kế hoạch cải tiến đợt 2 (2026-10-16)

Mục tiêu: biến ikeTerm từ "terminal có sidebar agent" thành một deck điều khiển nhiều agent Claude Code song song. Người dùng nhìn một chỗ biết agent nào cần mình, xem và nhận xét thay đổi, rồi so sánh kết quả của nhiều agent. Vẫn giữ LOCAL_ONLY, Tauri, và các điều cấm ở mục 3.3 và mục 10.

### 11.1 So sánh với đối thủ

Nguồn là trang chủ và README, đọc ngày 2026-10-16 (danh sách ở 11.6). Cột "Đối thủ" chỉ ghi điều trang đó nói. Tôi chưa chạy thử sản phẩm nào.

| Năng lực | ikeTerm hiện có | Đối thủ |
|---|---|---|
| Trạng thái agent | busy, idle; thông báo hệ thống khi busy sang idle lúc cửa sổ không focus | Deck: "Needs you", "Finished". cmux: viền xanh quanh pane, huy hiệu chưa đọc, thông báo qua OSC 9/99/777. Superset: working, review, ready, PR opened. Orca: đánh dấu thread chưa đọc |
| Chia pane | lưới tối đa 4×4, chưa kéo đổi kích thước | Deck, Orca, cmux: chia ngang/dọc tự do. Deck: tách pane thành cửa sổ riêng |
| Phiên | khôi phục tab và `--resume`, không giữ scrollback | cmux và Orca giữ cả scrollback. Deck: thẻ "Last session" kèm nút Reopen |
| Review thay đổi | danh sách file và diff chỉ xem | Orca: nhận xét từng dòng diff rồi gửi lại agent. Superset: diff cạnh nhau hoặc inline, nút Approve và Comment. Conductor: "review merge changes" (trang không nêu chi tiết) |
| Nhiều agent, một prompt | gửi một prompt tới các tab đã mở | Orca: một prompt cho 5 agent, mỗi agent một worktree, so sánh rồi merge bản tốt nhất |
| Git trên sidebar | branch, `±n ↑n ↓n` | cmux: thêm trạng thái PR đã liên kết, cổng đang nghe. Deck: branch đổi theo `cd` qua OSC 7 |
| Mở ngoài app | không | Superset: mở worktree trong VS Code, Cursor, Xcode, JetBrains |
| Usage | token theo ngày, worktree, model | Deck: thêm ước tính tiền "API equivalent", 30 ngày, tất cả, thanh quota 5 giờ và 7 ngày. Orca: thời điểm reset |
| Điều khiển bằng lệnh | không | cmux: socket và CLI. Orca: CLI. Superset: MCP, CLI, SDK |

Điều ikeTerm đã có và đối thủ không nêu trên trang chủ: chủ đề hội thoại ở dòng phụ của tab, gửi prompt tới nhiều tab kèm bỏ chọn agent đang busy, kill tiến trình tab trước khi xóa worktree, prompt đã lưu.

### 11.2 Nguyên tắc chọn

- Chỉ nhận thứ giúp một người điều khiển nhiều agent Claude Code trên một máy. Không nhận thứ cần tài khoản, cloud hoặc mobile.
- Mỗi mục phải có cách kiểm. Thứ chỉ kiểm được trong cửa sổ Tauri thật thì ghi rõ và chờ bạn kiểm tay, không đánh dấu xong.
- Không đổi dữ liệu của Claude Code. Không sửa `~/.claude/settings.json` của bạn.
- App không tự push, tự merge, tự xóa branch (mục 3.3).

### 11.3 Các đợt

**Đợt A: chốt nền (làm trước, không thêm tính năng)**

- A1. Kiểm tay các mục "Chưa kiểm" trong `HANDOFF.md`, gồm cả gõ Telex, kéo sidebar và chủ đề hội thoại. Mỗi mục ghi pass hoặc fail kèm ngày.
- A2. Commit phần sidebar kéo đổi độ rộng đang nằm trong working tree.
- Xong khi: `npm run test:e2e`, `cargo test`, `cargo clippy` đều sạch trên `HEAD`, và danh sách kiểm tay có kết quả từng mục. Mục fail thành việc sửa trước đợt B.

**Đợt B: biết agent nào cần mình (giá trị cao nhất)**

- B1. Spike một phiên: tìm tín hiệu đáng tin cho "agent đang chờ người" (xin quyền, hỏi lại). Thử ba nguồn: giá trị `status` trong `~/.claude/sessions/<pid>.json` lúc Claude xin quyền; tiêu đề terminal (OSC 0) và chuỗi OSC 9/99/777 mà Claude Code phát; hook `Notification` và `Stop` của Claude Code (cmux dùng hook cho việc này). Chỉ dùng hook nếu bật được riêng cho từng lần chạy mà không sửa settings toàn cục. Kết quả ghi vào mục 9.
- Nếu B1 không tìm ra tín hiệu đáng tin thì dừng B2 đến B4 và ghi lý do ở đây.
- B2. Trạng thái "Cần bạn" trên dòng tab, số "cần bạn" trên từng repo.
- B3. Chỉ số "cần bạn / đang chạy" ở thanh trên.
- B4. Viền sáng ở header pane và thông báo hệ thống khi agent chờ người, xóa khi bạn focus tab đó.
- Xong khi: e2e giả lập tín hiệu và thấy cả ba chỗ hiện đúng. Kiểm tay một lần: Claude thật xin quyền chạy lệnh, tab hiện "Cần bạn".

**Đợt C: bố cục**

- C1. [x] Chia pane kéo đổi kích thước, giữ tỉ lệ phân số để không trôi khi đổi cỡ cửa sổ (mục 3.2 số 8). Xong 2026-10-16 (`PaneDividers.tsx`): kéo vạch để đổi, bấm đúp để chia đều, tỉ lệ nhớ theo từng kiểu lưới đến khi đóng app. Kiểm bằng e2e (kéo, đổi cỡ cửa sổ, bấm đúp), chưa kiểm trong cửa sổ Tauri thật. Lưới 3 pane: vạch ngang chỉ ở cột phải.
- C2. Giữ scrollback sau khi khởi động lại. Scrollback có thể chứa khóa hoặc token, nên lưu file quyền `600`, giới hạn dung lượng, có công tắc tắt. Cần bạn đồng ý (11.4 số 4).
- C3. Branch đổi theo `cd` qua OSC 7, thay cho polling branch riêng.
- Xong khi: kéo vạch chia rồi đổi cỡ cửa sổ, tỉ lệ không trôi. Đóng pane không làm bố cục nhảy. Mở lại app thấy scrollback cũ.

**Đợt D: review thay đổi**

- D1. [x] Nhận xét từng dòng diff, soạn thành một prompt và dán vào tab Claude của worktree đó. Không tự nhấn Enter. Xong 2026-10-16: bấm một dòng trong panel Thay đổi để nhận xét, nút "Gửi n nhận xét cho Claude" dán một prompt vào tab Claude cùng worktree (ưu tiên tab đang chọn) và chuyển sang tab đó. Kiểm bằng e2e và `src/lib/review.check.ts`, chưa kiểm với Claude Code thật. Nhận xét gắn theo số dòng của diff lúc viết, không dời theo khi file đổi.
- D2. Diff cạnh nhau hoặc inline, so với `main`, theo từng commit.
- D3. Nút "Mở trong editor" (VS Code, Cursor, Xcode) cho worktree.
- D4. Trạng thái PR của branch (chỉ đọc), nếu bạn đồng ý dùng `gh` (11.4 số 3).
- Xong khi: nhận xét hai dòng ở hai file, bấm gửi, prompt dán đúng nội dung vào đúng tab, và không có Enter.

**Đợt E: so sánh nhiều agent**

- E1. [x] "Gửi tới worktree mới": một prompt tạo N worktree, mở N tab Claude, dán prompt vào từng tab. Xong 2026-10-16 (`ParallelDialog.tsx`, nút trên thanh trên): tên `<chung>-1..N`, tối đa 5, tạo tuần tự. Prompt được dán khi tab có file session (tức Claude đã chạy, sau trust prompt nếu thư mục mới), chỉ dán một lần, không nhấn Enter. Kiểm bằng e2e, chưa kiểm với Claude thật: chưa biết thư mục worktree mới có hiện trust prompt không.
- E2. [x] Bảng so sánh các worktree của một đợt: số file đổi, `+/-`, và kết quả một lệnh kiểm tra bạn cấu hình (ví dụ `npm test`). Bạn chọn bản thắng. Xong 2026-10-16 (`CompareDialog.tsx`, nút cán cân trên thanh trên, tự mở sau khi tạo đợt): so với HEAD của repo gốc (merge-base), gồm commit, file chưa commit và file chưa theo dõi. Lệnh kiểm tra là `compareCommand` trong `config.json`, Rust tự đọc, chạy tuần tự, quá 300 giây thì dừng. Chỉ nhớ đợt mới nhất, mất khi tắt app. "Chọn" mới chỉ đánh dấu, chờ E3. Kiểm bằng e2e và `cargo test` (số liệu khớp `git diff --numstat` trên repo thật tạm), chưa kiểm trong cửa sổ Tauri thật.
- E3. Hỗ trợ merge bản thắng (mục 3.2 số 7), mỗi bước chờ bạn xác nhận.
- E4. Usage: thêm 30 ngày và tất cả, biểu đồ theo ngày (mục 3.2 số 13).
- Xong khi: một prompt tạo 3 worktree, mỗi tab nhận đúng prompt, bảng so sánh khớp `git diff --stat` của từng worktree.

**Đợt F: Phase 8 (đóng gói, Windows)**

Chỉ làm khi bạn cho phép build. Windows toàn bộ chưa làm, và nhiều tính năng ở trên chưa có bản Windows.

Thứ tự đề xuất: A, rồi B, rồi C1, rồi D1, rồi E1. Lý do: A giữ cho nền không có lỗi ẩn. B giải quyết nhu cầu cốt lõi (biết ai cần mình) và có rủi ro cao nhất (chưa biết có tín hiệu hay không), nên cần biết sớm.

### 11.4 Quyết định (2026-10-16: bạn chọn mặc định cả 5 mục, nên D4 và C2 không làm)

1. Ước tính tiền "API equivalent" như Deck. Plan hiện cấm hiển thị tiền. Mặc định: giữ cấm.
2. Thanh quota 5 giờ và 7 ngày. Mục 2 ghi rằng các file transcript và session không có số quota còn lại, và tôi chưa tìm nguồn khác đã kiểm chứng. Mặc định: giữ cấm, không làm.
3. Trạng thái PR qua `gh`: lệnh này gọi mạng tới GitHub bằng tài khoản `gh` của bạn. Mặc định: không làm D4.
4. Lưu scrollback xuống đĩa (C2). Mặc định: không làm cho đến khi bạn đồng ý.
5. Agent khác (Codex, Gemini, OpenCode): preset chạy được, nhưng chỉ Claude có badge trạng thái. Mặc định: chỉ hỗ trợ Claude.

### 11.4b Đã làm từ danh sách ưu tiên đối thủ (2026-10-19)

Từ top 5 của `docs/competitors/README.md`. Kiểm bằng e2e (Tauri giả), chưa kiểm trong cửa sổ Tauri thật.

- Hạng 1 `a12c2d4`: sidebar xếp tab theo `cần bạn`, `rảnh`, `đang chạy`; dòng agent hiện thời gian ở trạng thái.
- Hạng 2 `2e67b5c`: hàng đợi prompt, mỗi tab một prompt, gửi khi agent `idle`. `261ec9a`: dòng agent báo "chờ lệnh nền xong" khi trạng thái là `shell`.
- Hạng 3 `cd09988`: `Cmd+Shift+N` nhảy tới tab đang chờ bạn.
- Hạng 4 `38558cf`, `87fa33b`: nút Dừng gửi Esc, giữ tab và phiên. Lệnh nền vẫn chạy (đã thử với `claude` thật). Giết lệnh nền chưa làm: MCP server cũng là tiến trình con của `claude`.
- Hạng 5 `282eb60`: steer, ô trong hộp thoại fan-out gửi ngay cho agent `busy`. Đã thử với `claude` thật: tin dán giữa lượt được đọc ở ranh giới tool kế tiếp.
- Dán ảnh clipboard `8578111`, `8d8c278` (ý từ Emdash, ngoài top 5): lệnh Rust `save_clipboard_image`. Ảnh đọc từ sự kiện `paste` của webview, không dùng `navigator.clipboard.read()` vì WebKit hỏi quyền Paste. macOS chỉ bắn sự kiện `paste` khi menu có Edit > Paste, nên `lib.rs` thêm menu Edit chỉ có Paste. Có e2e. Đã thử `claude -p` (haiku-5-5, 2026-10-19) đọc ảnh theo đường dẫn: trả "Red." cho ảnh đỏ. Đã thử tay Cmd+V với ảnh trong cửa sổ Tauri thật trên macOS (2026-10-19): dán được. Chưa thử văn bản sau khi thêm menu (nguy cơ dán đôi), chưa thử Windows/Linux.

### 11.5 Không lấy

Design mode, editor tích hợp, GitHub hay Linear trong app, SSH và remote, app mobile, sandbox cloud, tự động hóa theo lịch, đổi tài khoản nóng, máy chủ MCP và socket điều khiển từ bên ngoài. Lý do: ngoài LOCAL_ONLY hoặc chưa có nhu cầu (mục 3.3). Điều khiển bằng lệnh (cmux, Orca, Superset) có thể xét lại sau đợt E nếu bạn muốn cho agent tự mở worktree.

Ngoại lệ (người dùng quyết ngày 2026-11-19): trình duyệt nhúng như Orca. Panel Browser bên phải (nút quả địa cầu trên thanh trên), webview con native của Tauri (feature `unstable`) đặt chồng lên thân panel; mở http/https và file (gõ đường dẫn tuyệt đối hoặc `~/…` cũng được), `target=_blank` mở ngay trong tab, nút nhanh cho cổng dưới 49152 mà tab của repo đang nghe. Nhiều tab (mỗi tab một webview, chỉ tab đang chọn hiện), DevTools (feature `devtools` của Tauri, dùng API riêng của macOS), thanh URL theo `pushState` của SPA bằng cách đọc URL mỗi giây. Webview native luôn nằm trên HTML nên ẩn khi có dialog hoặc menu. Simulator iOS/Android: chưa làm, xét sau Browser.

Ngoại lệ (người dùng quyết ngày 2026-11-16): Monitor đọc Jira, GitLab, GitHub, lịch và lệnh tuỳ chỉnh theo từng repo, rồi gửi thay đổi vào một tab Claude. Monitor tắt cho tới khi người dùng tự tạo; app chỉ gọi tới host mà monitor trỏ tới. Token Jira nằm trong Keychain macOS, GitLab và GitHub dùng đăng nhập của `glab` và `gh`. Preview đã duyệt: `docs/ui-sandbox/2026-11-16-monitor-panel.html` và `2026-11-16-office-monitor.html` (vòng 2; nay ở `../ikeTermOffice/docs/ui-sandbox/`). Có thêm: Sentry, log và health local, Agent → agent, lọc theo người tạo, gộp sự kiện qua nhiều lần chạy, token trên Windows (Credential Manager). Không làm: chạy monitor khi app tắt; tab đích chỉ sống trong app, và lần mở app kế tiếp so với snapshot đã lưu nên thay đổi lúc tắt vẫn được báo.

Ngoại lệ (người dùng quyết ngày 2026-11-27, phần 3c3 của mục 3): ikeTerm đóng ticket của một job bằng công cụ của Tích hợp, tức là lần đầu app **ghi** lên dịch vụ ngoài (Monitor chỉ đọc). Phạm vi đúng một việc: thêm comment rồi chuyển ticket sang trạng thái đóng (Jira qua REST với token đã có trong Keychain, hoặc `gh issue close` và `glab issue close`). Chỉ chạy khi người dùng bấm "Xác nhận và chạy" sau khi đọc nguyên văn việc sẽ làm, mỗi lần một lần, và chỉ khi test live của job đã được ghi nhận đạt. Không chạy nền, không tự đóng, không ghi gì khác (không merge, không push, không duyệt gate). Tra cứu ticket và MR của job dùng lại `monitor_exec`, Tích hợp và `tool_status`, chỉ đọc. Preview đã duyệt: `docs/ui-sandbox/2026-11-27-job-trace-quality.html`.

Ngoại lệ (người dùng quyết ngày 2026-11-29, mục 6 của đề xuất Multica): (1) pane Việc đọc ticket từ Jira, GitHub và GitLab (chỉ đọc, bằng Tích hợp và `gh`, `glab` đã có, không cache lâu, không máy chủ); (2) "Giao cho agent": tạo worktree và tab rồi điền prompt (mặc định), gửi luôn, hoặc chỉ mở tab trống, từ pane Việc, từ thẻ sự kiện Monitor và từ hộp thoại Chạy quy trình; (3) công tắc "Tự giao việc" cho từng Monitor loại issue, tắt mặc định, có giới hạn số việc chạy cùng lúc, workflow chọn trước, tạo worktree và tab cho issue mới mà không cần bấm. Vẫn không push, không merge, không tự duyệt gate, không ghi gì lên tracker (việc đóng ticket là ngoại lệ riêng của 3c3). Nội dung issue do người ngoài viết: mặc định prompt chỉ được điền cho người dùng đọc; "Gửi luôn" là lựa chọn rõ ràng, kể cả ở chế độ tự giao, và giao diện cảnh báo rủi ro. Preview đã duyệt: `docs/ui-sandbox/2026-11-29-assign-issues.html`. Giao thiết kế riêng của ikeTerm, không sao chép giao diện hay câu chữ của nền tảng khác (người dùng nhắc, 2026-11-29).

Ngoại lệ (người dùng quyết ngày 2026-11-30, mục 7 của đề xuất Multica): ghi lên tracker mở rộng từ "đóng ticket" sang **đặt trạng thái ticket**: kéo một thẻ sang cột có "đặt trạng thái" thì ikeTerm hiện đúng việc sẽ làm và chạy một lần khi người dùng bấm "Xác nhận và chạy", mỗi lần một lần. Jira: chuyển sang trạng thái đã khai qua danh sách chuyển trạng thái (không comment, không trường nào khác); GitHub và GitLab: chỉ đóng hoặc mở lại issue (`gh`, `glab issue close|reopen`). Tắt mặc định bằng công tắc "Cho ikeTerm đặt trạng thái ticket" ở Cài đặt › Tích hợp. Thất bại thì thẻ ở lại cột cũ và việc xử lý của cột không chạy; không có nút hoàn tác (kéo lại và xác nhận lần nữa). Cột còn có thể tự chạy khi tracker đổi ticket sang trạng thái khớp (công tắc riêng mỗi cột, tắt mặc định, giới hạn việc cùng lúc như mục 6), nhưng chỉ điền prompt hoặc giao việc dưới giới hạn; không bao giờ tự gửi, không tự ghi lên tracker. Cấu hình cột nằm ở thư mục dữ liệu ikeTerm, không ghi vào repo. Preview đã duyệt: `docs/ui-sandbox/2026-11-30-board-columns.html`.

### 11.6 Nguồn và độ tin cậy

- [Deck](https://deck.spacevibe.dev/): trang chủ, đọc 2026-10-16. Số tiền và phần trăm trên trang là dữ liệu mẫu của bản demo, tôi không dựa vào.
- [Orca](https://github.com/stablyai/orca): README. Trang Releases trống, README không có roadmap.
- [cmux](https://cmux.com): trang chủ. Trang mô tả hook nhưng không nêu chi tiết cho Claude Code. Chi tiết nằm ở `/docs/notifications`, tôi chưa đọc.
- [Conductor](https://www.conductor.build): trang ngắn, không nêu kiểm tra, PR, thông báo hay usage. Phần review chỉ có một dòng.
- [Superset](https://superset.sh): trang chủ. Các bài so sánh trên `superset.sh/compare/*` do chính Superset viết, tôi không dùng làm bằng chứng.
- Bài so sánh bên thứ ba qua tìm kiếm: [DEV Community](https://dev.to/stravukarl/best-tools-for-managing-parallel-ai-coding-agents-in-2026-14l8), [Abralo](https://abralo.com/alternatives), [cmux trên DEV](https://dev.to/arshtechpro/cmux-the-native-macos-terminal-built-for-running-ai-coding-agents-in-parallel-52il). Chỉ lấy điều nhiều nguồn cùng nêu: Claude Squad dùng tmux và không chạy native trên Windows, Crystal đã ngừng (nguồn mâu thuẫn về giấy phép của bản kế nhiệm Nimbalyst), cmux chỉ có macOS.
- Warp: chỉ biết qua bài tổng hợp, không đọc trang chính thức. Bài tổng hợp nói nó có quản lý phiên agent và Tab Config, nhưng các bài viết mâu thuẫn về thông báo. Không dựa vào Warp cho quyết định nào ở trên.
- Số sao GitHub trong kết quả tìm kiếm không dùng.

## 12. Thay Orca (2026-11-16)

Mục tiêu: ikeTerm thay Orca hoàn toàn, nhanh nhất có thể. Quyết định của người dùng ngày 2026-11-16:

- Bỏ qua hỏi quyền (`--dangerously-skip-permissions`) do người dùng tự đặt trong preset. App không thêm preset hay nút nào cho việc này.
- Sau khi thay, mọi repo dùng các profile trong `~/.iketerm/claude-profiles`, chép toàn bộ từ Orca, kể cả token, để không phải đăng nhập lại.
- Automation làm sau, chỉ khi người dùng đã chuyển hẳn sang ikeTerm.
- Cả hai tài khoản Claude không đăng nhập lại được. Mất token là mất tài khoản.

Hiện trạng Orca (đọc ngày 2026-11-16): 7 repo, 1 tài khoản Claude được quản lý (profile `cf04cbc1-…`), 4 automation đều tắt, orchestration chỉ còn dữ liệu cũ.

Mục 11.2 "không nhận thứ cần tài khoản" không còn áp dụng cho phần tài khoản Claude ở mục này.

### 12.1 Token: điều phải giữ

- Token nằm trong Keychain macOS: `Claude Code-credentials` cho `~/.claude`, `Claude Code-credentials-<8 hex đầu SHA-256 của CLAUDE_CONFIG_DIR>` cho profile.
- Refresh token xoay vòng. Hai nơi giữ cùng một token thì bên làm mới trước làm bên kia mất đăng nhập (GitHub anthropics/claude-code #80085, #76905, #74250).
- Vì vậy chỉ chép token của profile Orca khi Orca đã tắt hẳn và không còn tiến trình `claude` nào dùng profile đó. Sau khi chép, Orca không được dùng profile đó nữa.
- Profile "System default" trong `~/.iketerm/claude-profiles` là con trỏ tới `~/.claude`, như Orca làm, không chép token. Lý do: `claude` chạy ngoài ikeTerm (terminal, các công cụ khác) vẫn dùng `~/.claude`. Bản chép sẽ tranh token với nó.
- Quay lại Orca sau khi ikeTerm đã làm mới token: token trong mục Keychain cũ của Orca đã hết hạn. Muốn quay lại phải chép ngược token hiện tại của ikeTerm vào mục cũ, lúc ikeTerm đã tắt. App làm bước này, không để người dùng tự làm.

### 12.2 Các bước

A. Làm trước khi chuyển. Cờ `claudeAccounts` vẫn tắt, không đụng token:

1. [x] Kho profile `~/.iketerm/claude-profiles/<id>/home` (`profiles_dir`, `config_dirs` trong `accounts.rs`). "System default" là `~/.claude`, luôn đứng đầu. Cài đặt > Tài khoản liệt kê System default, profile của ikeTerm và profile của Orca (2026-11-16).
2. [x] Mọi chỗ đọc dữ liệu Claude (trạng thái, transcript, usage, subagent, phiên cũ, tìm phiên, phiên nền, digest) đọc trên mọi profile qua `claude_dirs` (2026-11-16).
2b. [x] Thêm tài khoản như Orca: `account_add` tạo profile trống, tab "Đăng nhập Claude" chạy `claude auth login --claudeai` với `CLAUDE_CONFIG_DIR` của profile đó. Rust chỉ cho tab dùng thư mục cấu hình có trong `claude_dirs`. Tab đăng nhập không được lưu vào phiên. Chưa thử với `claude` thật (2026-11-16).
3. [x] Một tài khoản đang dùng cho mọi tab claude, như Orca (`claudeAccount` trong config.json, chỉ có tác dụng khi `claudeAccounts` bật). Rust đặt `CLAUDE_CONFIG_DIR` lúc mở tab (`launch_config_dir`). Đổi tài khoản trong Cài đặt > Tài khoản thì mọi tab claude đang mở được khởi động lại bằng `--resume`, không hỏi chọn phiên, chỉ hiện thông báo; tab Shell giữ nguyên, agent đang chạy bị ngắt giữa lượt. Profile mới symlink các thư mục dùng chung vào `~/.claude` như Orca (`projects`, history, plugins, skills, hooks…), riêng `sessions`, `settings.json` (chép) và `.claude.json`, nên transcript dùng chung và `--resume` chạy được sau khi đổi. Thư mục transcript chỉ đọc một lần dù nhiều profile cùng trỏ tới. Chỉ có bằng chứng test Rust và e2e (2026-11-16).
4. [ ] Nhập danh sách repo từ Orca (`orca repo list`), chỉ đọc.
5. [x] (2026-11-16, chép tay có kiểm, không dùng lệnh trong app) Lệnh chép profile và token, cùng lệnh chép ngược. Quyết định 2026-11-16: giữ nguyên id thư mục của Orca (`cf04cbc1-dd56-4a91-88d4-90c1e041c995`), `profile.json` chỉ ghi `{"source":"iketerm"}`, không lưu dấu vết Orca. Đích: `~/.iketerm/claude-profiles/cf04cbc1-…/home`, mục Keychain mới `Claude Code-credentials-e71d58e7`. Không đổi tên thư mục sau khi chép (tên mục Keychain gắn với đường dẫn). Kiểm Orca đã tắt và không còn tiến trình dùng profile nguồn. Giữ mục Keychain gốc. Chỉ chạy khi người dùng bấm và xác nhận.
6. [ ] Kiểm trong cửa sổ thật theo `docs/smoke.md`.

B. Chạy song song khoảng 1 tuần: ikeTerm dùng System default cho ikeTerm, les, pet-tracker; Orca dùng `claimxi` cho các repo còn lại. Xong khi 3 ngày liền không có lỗi chặn việc.

C. Ngày chuyển (người dùng duyệt ngay trước khi làm): đóng mọi phiên claude trong Orca, thoát Orca và runtime của nó, kiểm không còn tiến trình dùng profile, chạy bước A5, bật `claudeAccounts`, mở lại phiên cũ bằng `--resume`.

D. Sau khi chuyển hẳn: automation. Không làm: orchestration và CLI của Orca, computer use, Codex/Gemini.

### 12.3 Trạng thái (2026-11-16, 15:17)

- Profile `claimxi` đã chép sang `~/.iketerm/claude-profiles/cf04cbc1-…/home`, token ở mục Keychain `Claude Code-credentials-e71d58e7`, đọc lại khớp. Mục gốc của Orca (`…-164f4239`) giữ nguyên.
- `claudeAccounts` bật, `claudeAccount` trỏ profile mới. Bản sao lưu config: `config.json.bak-before-accounts`.
- Phiên `c96932e1…` đã resume trong ikeTerm dưới `claimxi`, trạng thái busy, không lỗi đăng nhập.
- Orca đã đóng hoàn toàn. Dòng `claimxi` của Orca trong Cài đặt là tham chiếu, không được chọn khi ikeTerm đang dùng bản sao.
- Máy khác có Orca và nhiều profile: chỉ chép khi Orca đã đóng hẳn trên máy đó và không còn tiến trình nào dùng profile nguồn. Keychain và đường dẫn trên máy đó sẽ khác, phải tính lại mã băm.


## 13. Hub Tích hợp: Tracker, Plugin, Marketplace, MCP (xong 2026-11-27)

Draft đã duyệt: `docs/ui-sandbox/2026-11-27-integrations-hub.html`. Chưa có dòng code nào. Làm từng bước, trước mỗi bước hỏi người dùng bằng tiếng Việt (xem HANDOFF, mục "Kế hoạch 2026-11-27").

### 13.1 Quyết định (người dùng, 2026-11-27)

- Settings → Tích hợp chia 4 thẻ con: **Tracker**, **Plugin**, **Marketplace**, **MCP**. Thư viện agent vẫn chỉ xem.
- **Tracker:** Jira, Sentry, GitLab, GitHub giữ nguyên. Tracker mới (Linear, Bitbucket, Datadog, Slack) lượt này chỉ **hiện** thành thẻ, chưa có bước kết nối: không nút Kết nối, không lưu token, không code gọi API. Làm kết nối là một mục riêng sau.
- **Plugin:** hai chế độ Đã cài và Có sẵn (lọc theo danh mục, tìm tên). Mỗi plugin **hiện chi tiết**: phiên bản, nguồn, số skill, agent, hook, MCP, LSP và token ước tính mỗi phiên (từ `claude plugin details`). Việc ghi: bật, tắt, cập nhật, gỡ, cài.
- **Marketplace:** liệt kê, thêm (GitHub repo, URL git, đường dẫn máy), cập nhật một hoặc tất cả, xóa.
- **MCP:** liệt kê, thêm (HTTP, stdio, JSON), đăng nhập, đăng xuất, xóa. Server của repo (`.mcp.json`) và server do plugin mang tới chỉ xem.
- **Quyền ghi:** mọi lệnh ghi hiện đúng nguyên văn trong hộp xác nhận; người dùng bấm "Chạy lệnh" thì ikeTerm mới chạy. Kết quả và lỗi hiện ngay dưới dòng đó. Cùng tinh thần đóng ticket (mục 3c3).
- **Phạm vi:** chỉ tài khoản Claude đang dùng, phạm vi `user`. Không ghi vào `.claude/` hay `.mcp.json` của repo.

### 13.2 Quan hệ với quy tắc cũ

Mục 3.3 ("không plugin system") và 11.5 ("không máy chủ MCP") nói về việc ikeTerm có plugin hay máy chủ riêng. Hub này không làm hai việc đó: nó chỉ gọi `claude plugin` và `claude mcp` thay người dùng, sau khi xác nhận. Vẫn là LOCAL_ONLY, không ngoại lệ nào cho mạng ngoài lệnh `claude` tự tải plugin từ nguồn người dùng đã chọn.

### 13.3 Thiết kế kỹ thuật

- **Rust:** lệnh mới (đề xuất `claude_admin`) chạy `claude` với `CLAUDE_CONFIG_DIR` của tài khoản đang dùng (lấy như `activity/mod.rs`, đặt như `claude.rs`). `monitor_exec` không có tham số env nên không dùng lại được. Lệnh chỉ nhận danh sách cho phép: `plugin list|details|install|uninstall|enable|disable|update`, `plugin marketplace list|add|remove|update`, `mcp list|get|add|add-json|remove|login|logout`; mọi lệnh khác bị từ chối. Có timeout; `--scope user` luôn được thêm ở chỗ có.
- **TS:** `src/lib/integrationsAdmin.ts` dựng argv và hiển thị nguyên văn cho hộp xác nhận, phân tích JSON của `plugin list --json --available` và `plugin marketplace list`. Kèm `integrationsAdmin.check.ts`.
- **UI:** tách `Integrations.tsx` (đã 357 dòng) thành thẻ con trong `settings/integrations/`. Dùng `Card`, `SettingRow`, `confirmDialog` (`@/components/ConfirmHost`) và các thành phần design system có sẵn, không dựng kiểu mới.
- **Bí mật:** như Thư viện agent: lệnh, URL, header, biến môi trường của MCP không hiện lại sau khi lưu; chỉ hiện tên và kiểu kết nối. Token OAuth của `claude mcp login` do `claude` giữ.
- **Làm mới:** sau mỗi lệnh ghi, đọc lại danh sách. Catalog 317 plugin đọc khi mở thẻ Có sẵn, không đọc lúc mở Settings.

### 13.4 Các bước (mỗi bước hỏi người dùng trước)

1. Lõi Rust `claude_admin` + `integrationsAdmin.ts` + check; chưa có UI. Xong khi test Rust và check chạy qua, và lệnh bị từ chối ngoài danh sách cho phép.
   **Xong 2026-11-27.** `src-tauri/src/claude_admin.rs` (lệnh `claude_admin`, chạy argv nguyên văn từ thư mục home, lệnh ghi phải có đúng `--scope user`, cấm `-s`, `--scope=`, `-y`, `--yes` trước `--`), `run_capped` tách từ `monitor_exec`, `src/lib/integrationsAdmin.ts` + check. Người dùng chốt: cài/gỡ thì hộp xác nhận ghi rõ file plugin dùng chung mọi tài khoản (bật/tắt chỉ tài khoản đang dùng); `plugin details` đọc chữ, đọc không ra thì hiện nguyên văn; thẻ Có sẵn: tìm + lọc, 50 đầu theo lượt cài, nút "Xem thêm".
2. Thẻ **Marketplace** (ít rủi ro nhất, chỉ nguồn): list, thêm, cập nhật, xóa, có hộp xác nhận.
   **Xong 2026-11-27.** `src/components/settings/integrations/Marketplaces.tsx`; Tích hợp có thanh thẻ con (lúc này chỉ Tracker và Marketplace; khi tìm cài đặt thì hiện cả hai). Người dùng chốt: dòng hiện tên, nguồn, số plugin (từ `plugin list --available`), không có ngày cập nhật; một ô Thêm nhận owner/repo, URL git hoặc đường dẫn; Xóa hỏi lại, kèm danh sách plugin đã cài từ nguồn đó và ghi chú file dùng chung. e2e: "Settings › Integrations › Marketplace ...".
3. Thẻ **Plugin**: Đã cài, rồi Có sẵn, rồi chi tiết (`plugin details`), rồi cài, gỡ, bật, tắt, cập nhật.
   **Xong 2026-11-27.** `src/components/settings/integrations/Plugins.tsx` (helper chung `integrations/admin.ts`). Người dùng chốt: chi tiết của mọi plugin đã cài đọc song song khi mở thẻ, hiện trong dòng, nút "Chi tiết" mở nguyên văn; thẻ Có sẵn hiện marketplace, lượt cài, mô tả (`plugin details` chỉ chạy cho plugin đã cài); gỡ có ô "Giữ dữ liệu khi gỡ" mặc định bật (`--keep-data`, không dùng `--prune`); bật/tắt là công tắc, không hỏi. Cài/cập nhật mà marketplace khai báo lệnh: `--json` trả `shownCommand {kind, pluginId, command, archiveUrl?, catalogRevision, sha256}` (đọc từ mã của claude 2.1.332, chưa thử thật); ikeTerm hiện lệnh đó, người dùng đồng ý mới chạy lại với `--accept-command <sha256>`. Plugin `@builtin` (đi kèm claude) và scope `managed` không có nút Cập nhật/Gỡ; managed cũng không bật/tắt được.
4. Thẻ **MCP**: list, thêm, đăng nhập, đăng xuất, xóa.
   **Xong 2026-11-27.** `src/components/settings/integrations/Mcp.tsx`; Rust `claude_mcp_user_names` đọc tên server phạm vi user từ `<config dir>/.claude.json` (hệ thống: `~/.claude.json`), chỉ tên. `claude mcp list` chỉ in chữ: `parseMcpList` lấy tên, kiểu (HTTP/stdio), trạng thái; nguồn: `claude.ai …` (connector), `plugin:…`, user (theo file), còn lại "của repo hoặc thư mục". Không hiện URL/lệnh. Người dùng chốt: form theo kiểu (HTTP/SSE/stdio) + thẻ JSON (`add-json`); hộp xác nhận ẩn giá trị header, env, thân JSON (`maskedCommand`). Tuỳ chọn truyền dạng `--header=…`/`--env=…` vì `-H`/`-e` nhận nhiều giá trị và sẽ nuốt tên server; đã thử thật với `CLAUDE_CONFIG_DIR` tạm. Chỉ server của bạn có Xóa/Đăng xuất; connector claude.ai cần đăng nhập có nút Đăng nhập; plugin và repo chỉ xem. e2e: "Settings › Integrations › MCP ...".
5. Thẻ **Tracker**: gom thẻ hiện có vào thẻ con, thêm thẻ chỉ-hiện cho tracker mới. Dùng chữ "Sắp có" và không có nút.
   **Xong 2026-11-27.** Mỗi thẻ Jira, Sentry, GitLab, GitHub có nhãn trạng thái cạnh tiêu đề (`Card status`, Đã kết nối/Đã đăng nhập/Chưa cấu hình); thẻ "Sắp có" ở cuối liệt kê Linear, Bitbucket, Datadog, Slack, mỗi dòng một câu, không nút, không ô nhập. e2e: "Settings › Integrations › Tracker ...".
6. e2e một spec cho mỗi thẻ (một worker); kiểm thật với `claude` bản cài, profile thử, model `claude-haiku-5-5` nếu cần chạy phiên.
   **Xong 2026-11-27.** Mỗi thẻ có e2e riêng (Tracker, Plugin, Marketplace, MCP). Kiểm thật với claude 2.1.332 và `CLAUDE_CONFIG_DIR` tạm (không đăng nhập, không đụng tài khoản thật), đúng argv app dựng: `plugin marketplace add/remove --scope user … --json`; `plugin install/disable/enable/update/uninstall --scope user … --json [--keep-data]` với `code-simplifier@claude-plugins-official`, mọi lệnh `outcome: ok`; `parseDetails` đọc đúng `plugin details` thật (1 agent, ~47 tok); `mcp add` (stdio + `--env=`, http + `--header=`), `mcp add-json`, `mcp remove --scope user`, và `parseMcpList` đọc đúng `mcp list` thật, kể cả dòng lỗi có chi tiết sau "—" và câu "No MCP servers configured". Chưa thử: `mcp login/logout` (cần server OAuth thật), cài plugin nguồn `command` (`--accept-command`).

### 13.5 Chưa biết, phải kiểm trước khi làm

Đã kiểm 2026-11-27 (claude 2.1.332, chỉ lệnh đọc):
- `plugins/` của mọi profile là symlink tới `~/.claude/plugins`: file plugin và marketplace dùng chung mọi tài khoản; bật/tắt nằm trong `settings.json` của từng tài khoản.
- `plugin list --json --available`: `{installed:[{id,version,scope,enabled,installPath,...}], available:[{pluginId,name,description,marketplaceName,source,installCount|null}]}`, ~4100 mục, ~2,4 MB. Không có trường danh mục: lọc theo marketplace thay cho danh mục.
- `plugin details` chỉ in chữ (Skills (n), Agents (n), Hooks (n), MCP servers (n), LSP servers (n), `Always-on: ~985 tok`).
- Có nguồn `source: "command"`: cài cần `--json` lấy `shownCommand.sha256`, hiện lệnh, rồi chạy lại với `--accept-command <sha>` (chưa thử, bước 3).

- Hình dạng JSON thật của `claude plugin list --json --available` và `claude plugin details <name>` (số skill/hook/token có sẵn dạng số hay chỉ chữ?). Draft dùng số ví dụ, chưa đo.
- `claude plugin install` và `marketplace add` có hỏi tương tác không (cờ `-y`, `--accept-command <sha256>` trong help). Nếu có, ikeTerm phải hiện lệnh được yêu cầu chấp nhận trong hộp xác nhận.
- Cài plugin có thể ghi vào `~/.claude` (tài khoản hệ thống) hay vào HOME riêng của profile: kiểm bằng profile thử trước, không thử trên tài khoản thật (ghi nhớ: không đăng nhập lại được).
- Tài khoản "hệ thống" không cần `CLAUDE_CONFIG_DIR`: lệnh phải biết hai trường hợp.
- Plugin đã cài ở HOME profile riêng (vd. `warp@claude-code-warp`) có hiện đúng khi đứng ở tài khoản khác không.

### 13.6 Không làm trong đợt này

Kết nối tracker mới (Linear, Bitbucket, Datadog, Slack); cài cho tất cả tài khoản một lần; ghi vào file repo; tự dựng danh mục plugin; sửa plugin hay viết plugin của ikeTerm.

# Handoff: ikeTerm (cập nhật 2026-11-17)

Đọc file này trước, rồi `PLAN.md` (nguồn sự thật về phạm vi, quyết định, rủi ro), rồi `git log`. Nghiên cứu đối thủ nằm ở `docs/competitors/README.md`. Các mục từ "Trạng thái" trở xuống viết ngày 2026-10-19 và 2026-10-21. Phần mới nhất nằm ở mục ngay dưới đây, rồi tới mục 2026-11-09 đến 2026-11-16.

## Mới nhất (2026-11-17)

Mọi việc dưới đây đã commit và push lên `main` (`9bd7852` đến `e5face1`). Bản `e5face1` đã build và cài vào `/Applications/ikeTerm.app`; bản cũ ở `~/.Trash/ikeTerm-old-20261117-120307.app`. Working tree sạch, không có tiến trình dev nào chạy.

- **Office lag (2026-11-17, chiều):** vòng render của Office tự nhân bản: `invalidate()` gọi trong lúc `loop` chạy xin một frame, rồi cuối `loop` xin thêm một frame và ghi đè `rafId`, nên mỗi lần như vậy sinh thêm một vòng không bao giờ dừng (đo trong Playwright WebKit: 600 lần gọi `loop`/giây ở 60 fps, tăng dần theo thời gian). Cuối `loop` giờ chỉ xin frame khi `!rafId`. Thêm: `placePins` dùng kích thước lưu từ `resize()` thay vì `getBoundingClientRect` mỗi frame (ép layout sau khi label ghi style), và label CSS2D chỉ vẽ lại khi camera, người đi lại hoặc `needs` đổi (CPU vòng render -18% trong WebKit). E2e `office.spec.ts` "one render loop" fail trên code cũ. Tắt MSAA ở DPR 2 đã thử, không khác biệt đo được, giữ nguyên. Nếu còn lag: 2145 mesh, khoảng 464 draw call mỗi frame.
- **Popup xác nhận trong app (`9bd7852`):** `ask` native của Tauri được thay bằng `ConfirmHost.tsx` (`Dialog` và `Button` của design system). Gọi `confirmDialog(message, { title, kind, okLabel, cancelLabel })`; `<ConfirmHost />` gắn một lần ở gốc `App.tsx`. Nút Hủy đứng trước và nhận focus, nên Enter hay Esc không xác nhận nhầm; `kind: "warning"` cho nút OK kiểu `destructive`. Hộp đóng cửa sổ khi còn prompt xếp hàng: OK là "Thoát", Hủy là "Ở lại". Worktree detached không còn ghi "Branch  is kept.". E2e bấm vào hộp qua helper `answer(page, ok)` trong `app.spec.ts`; mock `plugin:dialog|message` và `Fake.confirm` đã bỏ.
- **Gõ tiếng Việt trong shell (`9bd7852`):** nguyên nhân là locale, không phải xterm. App mở từ Finder không có `LANG`, zsh chạy locale C và Backspace chỉ xóa một byte của chữ có dấu, nên Telex (sửa chữ bằng Backspace) để lại byte rác như `<0087>`. `pty_spawn` (`pty.rs`) đặt `LANG=en_US.UTF-8` khi không có `LANG`, `LC_ALL`, `LC_CTYPE`. Người dùng đã thử Simple Telex trong bản dev và báo ổn. Đã thử và bỏ một bản sửa JS cho keyCode 229 vì giả thuyết sai.
- **Nhạc Office, Error 153 (`410e14d`):** YouTube từ chối khi không có Referer, và WebKit không gửi Referer từ `tauri://localhost`. `player.rs` mở server nhỏ trên `127.0.0.1:<cổng ngẫu nhiên>` ở lần phát đầu (lệnh `player_origin`). Server trả một trang nhúng player `youtube-nocookie` (link nằm trong hash, chỉ nhận `/embed/`) và chuyển `postMessage` hai chiều. `scene.js` nhúng qua trang đó, lỗi thì nhúng thẳng như cũ. Người dùng đã phát được nhạc trong bản dev.
- **Player thu nhỏ (`410e14d`):** `keepPlayerIn()` trong `scene.js` giữ player đã kéo nằm trong khung Office khi player hoặc khung đổi cỡ (ResizeObserver).
- **Office ẩn sidebar (`410e14d`):** `App.tsx` không render `Sidebar` khi `view === "office"`; `TopBar` nhận `windowInset` để chừa 84px bên trái cho nút cửa sổ macOS.
- **GitLab trong Cài đặt (`410e14d`):** Cài đặt › Tích hợp có card GitLab (`GitLabSettings` trong `SettingsPage.tsx`): host và Personal Access Token, nút "Kết nối" chạy `glab auth login --hostname <host> --stdin` (token qua stdin), rồi `glab api --hostname <host> user`. glab giữ token, ikeTerm không lưu. `tool_status` (`monitor.rs`) trả thêm `hosts` (mỗi host: user hoặc lý do) đọc từ `auth status` của glab và gh, và coi là đã đăng nhập khi có ít nhất một host đăng nhập (glab thoát mã 1 khi một host lỗi). Giao diện hiện mỗi host một dòng; 401 hiện "token sai hoặc hết hạn (401)". Máy người dùng: `gitlab.vinova.sg` đăng nhập, `gitlab.com` chưa có token.
- **Chuyển tài khoản Claude (`b9fa08f`):** giờ **đóng** mọi tab Claude sau một lần xác nhận (báo số tab đang chạy sẽ bị dừng), thay vì khởi động lại và chờ tab bận. Người dùng tự mở tab mới; tab Shell và tab đăng nhập giữ nguyên. `pendingRestart` đã bỏ; đóng tab đi qua `removeTabs(ids)` dùng chung với `closeTab`.
- **Panel Sessions (`b9fa08f`, `e5face1`):** nút History trên thanh trên cùng (trong menu "…" khi thanh hẹp, tắt khi chưa chọn repo) mở `SessionsPanel.tsx`: theo từng worktree của repo đang chọn, tab Claude đang mở (bấm để tới, X để đóng) và phiên cũ (`past_sessions_in`, tối đa 20 mỗi worktree; ▶ resume trong tab mới qua `resumeSession`, dùng chung với menu "Phiên cũ" ở sidebar). Có ô lọc và nút tải lại. Xóa phiên cũ: hỏi trước, rồi `session_trash` (`agents.rs`) chuyển `<id>.jsonl` và thư mục `<id>/` (subagent) vào `~/.Trash` trên macOS (thư mục `trash` trong app data ở nơi khác), từ chối id không phải dạng UUID. Người dùng đã thấy nút xóa trong bản cài.
- **Con trỏ chuột (`e5face1`):** Tailwind v4 bỏ `cursor: pointer` của nút. `src/index.css` (`@layer base`) đặt mũi tên cho cả app, I-beam cho ô nhập, bàn tay cho mọi thứ bấm được (nút, link, `role` button/menuitem/option/tab/switch/radio/checkbox), trừ khi bị tắt. Item của dropdown, context menu và command palette đổi `cursor-default` thành `cursor-pointer`. Terminal giữ con trỏ của xterm; Office có CSS con trỏ riêng.
- **Kiểm tra lúc commit `e5face1`:** `tsc --noEmit` sạch, `npm run check` ok, Playwright 135 pass và 3 skip, `cargo test --lib` 80 pass và 7 ignored, Prettier sạch. Chưa chạy `cargo clippy` và `cargo fmt` (máy chưa cài rustfmt: `rustup component add rustfmt`).
- **Chưa kiểm trong app thật:** kéo player thu nhỏ sát đáy, Office không sidebar, kết nối GitLab bằng token thật (chỉ e2e với mock; chưa chạy `glab auth login` thật để không ghi đè cấu hình glab), con trỏ ngoài nút xóa phiên, nhạc trong bản build (đã thử ở bản dev). `Cmd+Q` trên macOS vẫn không qua hộp hỏi khi còn prompt xếp hàng.

## 2026-11-09 đến 2026-11-16

- **Phạm vi:** ikeTerm chỉ hỗ trợ Claude Code. Người dùng quyết ngày 2026-11-16: tắt Codex và Gemini cho tới khi họ yêu cầu mở lại. Hộp "Giao việc" của Office chỉ còn "Claude Code" (`src/office/scene.js`, `aAgent`). Có e2e test kiểm (`e2e/office.spec.ts`).
- **Tạm hoãn theo lời người dùng (2026-11-09):** phần agent (giết lệnh nền thật, sidebar subagent), phát hành và Windows.
- **Người dùng dùng bản local hằng ngày** trong `/Applications/ikeTerm.app`, không dùng bản release. Có lỗi thì họ báo. Lệnh build và cài (bỏ updater):
  `npm run tauri build -- --bundles app --config '{"bundle":{"createUpdaterArtifacts":false}}'`, chuyển bản cũ vào `~/.Trash`, `ditto` bản mới vào `/Applications`, `xattr -cr`. Bản dev (`tauri dev`) dùng dữ liệu `~/.iketerm-dev`, không đụng dữ liệu bản cài.
- **Đã commit và push:**
  - `ca6cb56`: báo agent có thể kẹt (transcript không đổi 10 phút khi `busy`), danh sách phiên cũ theo worktree để mở lại, dung lượng đĩa từng worktree, git chạy với `core.fsmonitor=false`, `--no-ext-diff`, `--no-textconv`.
  - `7ad5215`, `53eb761`: panel Thay đổi có stage và unstage, bỏ thay đổi, commit, push, chuyển nhánh, merge (có hủy merge khi xung đột), fetch và pull `--ff-only`, stage từng hunk, diff hai cột. Bỏ tính năng mở trong editor.
  - `d105569`: sửa cảnh báo key trùng của React.
  - `4f381c2`: Telex không làm mất "/" trước từ, sidebar hiện đủ tên tab, bản dev dùng thư mục dữ liệu riêng.
  - `5b70388` (2026-11-13, làm trong worktree `ikeTerm-yellowtail`, đã xóa): Office view, view thứ ba bên cạnh Terminal và Agents. Mỗi repo là một phòng, mỗi worktree một góc, mỗi tab agent một bàn có chibi. Có trả lời hỏi quyền ngay trên ghim, chat với agent, Compact, Clear, Exit, Stop, Giao việc, thanh replay 30 phút. Rust: `src-tauri/src/activity.rs`. Scene ở `src/office/`, bản xem trước ở `docs/ui-sandbox/`. Three.js chỉ tải khi mở Office lần đầu. Đã có review độc lập trước khi push; ba lỗi chặn đã sửa (chèn HTML qua tên nhánh, Enter tự chọn "Yes" ở hộp hỏi quyền, Compact/Clear/Exit gửi Enter lúc không rảnh).
- **Phiên 2026-11-16 (đã commit `0d5d4a4`):** tắt Codex và Gemini trong "Giao việc". Sau khi kéo commit Office về phải chạy `npm install` (thêm `three`), nếu không e2e Office lỗi "Failed to resolve import three".
- **Sidebar hiện subagent (2026-11-16):** dòng trạng thái của tab agent thêm "N subagent đang chạy". `session_activity` giờ poll ở `App.tsx` (mỗi 5 giây, dừng khi cửa sổ ẩn) và dùng chung cho sidebar và Office, trước đây chỉ chạy khi Office hiện. Subagent không có cờ `finished` (phiên bị giết hoặc crash; 24 trên khoảng 400 file thật trong 30 ngày) và không ghi gì trong 30 phút được tính là xong. Có e2e (`app.spec.ts`, test "tab badge follows") và test Rust. Chưa thử với subagent thật trong app.
- **Cài đặt, công cụ và workspace (2026-11-16, đã push):** Cài đặt là trang riêng kiểu Orca (`SettingsPage.tsx`): ô tìm, nhóm mục, mỗi cài đặt một hàng (tiêu đề, mô tả, điều khiển), switch. Mục: Giao diện, Terminal (cỡ chữ), Thông báo (bật/tắt "agent xong", "agent cần bạn", gửi thử; lưu ở localStorage, `notify.ts`), Phím tắt (bảng chép tay từ bộ bắt phím trong `App.tsx`, phải sửa cả hai khi thêm phím), Agent, Worktree, Preset, Prompt đã lưu, Giới thiệu. Thư mục workspace chọn bằng hộp chọn thư mục; mặc định mới `~/iketerm/workspaces` (bản dev `~/iketerm-dev/workspaces`). Lệnh sau khi tạo worktree và lệnh so sánh để trống thì tự nhận theo repo (`repo_scripts` trong `git.rs`). Có Prettier (`printWidth` 160) và oxlint (TypeScript 7 không chạy được typescript-eslint); CI chạy `lint` và `format:check` trên macOS. Commit format nằm trong `.git-blame-ignore-revs`.
- **Chuyển từ Orca (2026-11-16, 15:17):** `claimxi` đã chuyển sang ikeTerm, xem `PLAN.md` mục 12.3. Phiên c96932e1 chạy trong ikeTerm dưới profile mới. Orca đã đóng, không mở lại bằng `claimxi`. Đã làm (2026-11-16): Cài đặt › Tài khoản › "Nhập từ thiết bị" (`device_import.rs`) chép profile và token một lần khi app nguồn đã thoát, giữ bản gốc; giao diện không nhắc tên app nguồn. Dòng của app nguồn đã ẩn từ `2dca9da`. Chưa thử với Keychain thật.
- **Tài khoản Claude, giai đoạn 1 (2026-11-16; cách chuyển tài khoản đã đổi 2026-11-17, xem mục trên):** cờ `claudeAccounts` trong config.json, mặc định tắt, switch trong Cài đặt > Tài khoản bị khóa. ikeTerm luôn dùng `~/.claude`: mọi chỗ đọc dữ liệu Claude đi qua `accounts::claude_dir` (luôn trả `~/.claude` ở giai đoạn này). `claude_accounts` liệt kê tài khoản hệ thống (nhãn "System default", email từ `~/.claude.json`) và profile của Orca (`~/Library/Application Support/orca/claude-profiles/<id>/home`, email từ `.claude.json` trong đó). Chỉ đọc file: không đọc Keychain, không ghi gì vào Orca hay `~/.claude`. Đã chạy trên dữ liệu thật: 2 tài khoản (hệ thống và 1 profile Orca, khác email), metadata của Orca không đổi.
- **Tách tài khoản (2026-11-16):** ikeTerm dùng tài khoản hệ thống (`~/.claude`), Orca dùng profile `claimxi.com`. Mọi tiến trình con của ikeTerm bỏ `CLAUDE_CONFIG_DIR` thừa hưởng (`is_session_var` trong `claude.rs`), vì ikeTerm chạy từ terminal của Orca (như `npm run tauri dev` trong phiên Orca) từng làm tab claude chạy bằng tài khoản Orca và dùng chung token với Orca.
- **Giai đoạn 2, chỉ làm khi người dùng đã bỏ hẳn Orca và duyệt ngay trước khi chạy:** người dùng muốn clone profile Orca và tài khoản hệ thống sang `~/.iketerm/claude-profiles/`, kèm nhãn System default, **không phải đăng nhập lại**, và **không sửa** cấu hình cũ của hệ thống hay Orca. Token nằm trong Keychain macOS, mục `Claude Code-credentials` cho `~/.claude` và `Claude Code-credentials-<8 hex đầu của SHA-256 đường dẫn CLAUDE_CONFIG_DIR>` cho profile (đã kiểm: `164f4239` khớp đường dẫn profile Orca). Clone phải chép token sang mục ứng với đường dẫn mới. Refresh token xoay vòng mỗi lần làm mới, nên hai bản cùng dùng một token sẽ làm một bên (có thể cả hai) bị đăng xuất ở lần làm mới đầu tiên (GitHub anthropics/claude-code #80085, #76905, #74250). Vì vậy: kiểm Orca đã tắt, chép một lần, giữ nguyên mục gốc, giữ các symlink trong `home` (agents, hooks, history trỏ về `~/.claude`). Sau đó thêm chọn tài khoản cho từng tab (`CLAUDE_CONFIG_DIR`), cho `claude_dir` nhận tài khoản, và sửa `PLAN.md` mục 486 và 488. Người dùng không đăng nhập lại được **cả hai** tài khoản (hệ thống và Orca): mất token là mất tài khoản. Vì vậy giai đoạn 2 nên ưu tiên trỏ `CLAUDE_CONFIG_DIR` vào thư mục profile Orca có sẵn (không chép token, không rủi ro) thay cho clone; chỉ clone khi người dùng duyệt lại, và luôn giữ mục Keychain gốc.
- **Kiểm tra 2026-11-16:** `tsc --noEmit` sạch, `npm run check` ok, Playwright 105 pass và 3 skip. Không chạy lại `cargo test` và `clippy` vì phiên này không sửa Rust; lần sạch gần nhất là lúc commit `5b70388` (cargo test 50 pass, clippy sạch).
- **Chưa kiểm:** Office trong cửa sổ Tauri thật với agent thật (nhạc YouTube đã chạy từ 2026-11-17, xem mục trên), reviewer chưa xem lại bản Office đã sửa. Panel Thay đổi (merge, stage hunk) chỉ có bằng chứng e2e.
- **Còn mở:** gửi prompt vòng kín (mục 4 top 5 ngày 2026-11-09 trong `docs/competitors/README.md`, cần thử tay trước). `PLAN.md` mục 11.4b vẫn chưa ghi đợt 2 ngày 2026-10-19 và các phần trên.

## Trạng thái

- Terminal desktop Tauri 2 + React 19 + xterm.js cho vibecoding với Claude Code. LOCAL_ONLY, theo Orca nhưng giữ Tauri.
- Nhánh `main` khớp `origin/main` (`e1a8dbe`) lúc viết file này, working tree sạch ngoài file này. Remote `origin` là `github.com/hakienit/ikeTerm.git`.
- Đã code từ trước (đều đã commit): Phase 0 đến 7, panel Thay đổi, `Cmd+J`, gửi prompt nhiều agent, khôi phục phiên (`--resume`), thông báo khi agent xong, sidebar hai tầng, prompt đã lưu, hỏi Claude khi gặp stack trace, trạng thái "cần bạn", kéo vạch pane, nhận xét diff, gửi tới worktree mới, bảng so sánh worktree.
- Phiên 2026-10-19 làm hai đợt từ danh sách ưu tiên đối thủ (`docs/competitors/README.md`). Đợt 1 (top 5 cũ), đã commit và push:
  - `cd09988` hạng 3: `Cmd+Shift+N` (Windows `Ctrl+Shift+N`) nhảy tới tab đang chờ bạn kế tiếp, mọi repo, quay vòng. Tooltip trên dòng tiêu đề sidebar.
  - `a12c2d4` hạng 1: sidebar xếp tab trong từng worktree theo `cần bạn`, `rảnh`, `đang chạy`, còn lại. Dòng agent hiện thời gian ở trạng thái. Mốc `since` do `useAgents` ghi ở frontend (`src/lib/tracking.ts`), tính lại khi mở app.
  - `2e67b5c` hạng 2: trong hộp thoại gửi nhiều agent, agent `busy` hoặc `waiting` được xếp hàng, prompt tự dán và Enter khi agent thành `idle`. Một prompt mỗi tab, trong bộ nhớ, mất khi khởi động lại. Có nút hủy trên hàng tab. Hàm `submitPrompt` trong `src/lib/paste.ts` dùng chung với fan-out.
  - `38558cf` và `87fa33b` hạng 4: nút Dừng trên hàng tab (khi `busy`, `waiting` hoặc `shell`) ghi Esc vào PTY. Giữ tab và phiên. Trạng thái `shell` hiện là "lệnh nền đang chạy". Chấm `idle` giờ có nhãn "rảnh".
- Đợt 2 (top 5 của lần chạy thứ hai và ba, đã push):
  - `d6207d3`: fan-out chỉ gửi ngay cho tab `idle`, tab khác xếp hàng (steer vẫn gửi ngay cho `busy`).
  - Giữ Mac không ngủ khi có tab `busy` (`keep_awake`, `caffeinate`), `Cmd+Shift+B` về tab vừa nhận fan-out.
  - `e1a8dbe`: `.worktreeinclude`, tìm nội dung phiên trong `Cmd+J`, nhãn "thư mục mất" cho worktree mất thư mục.
  - `PLAN.md` mục 11.4b **chưa** ghi đợt 2. Ghi vào khi có dịp.
- Thiết kế lại UI (2026-10-19): hướng A+B đã duyệt, làm theo `docs/ui-redesign-spec.md` và `docs/ui-redesign-plan.md`, bản xem trước ở `docs/ui-sandbox/`. Đã làm: token trạng thái và module chung `AgentStatus.tsx`; sidebar có mục "Cần bạn" ghim trên đầu, hàng thoáng hơn, nút Repo/Tab xuống chân; thanh trên cao 48px, nút chuyển Terminal | Agents; header pane có nhãn trạng thái, nút Dừng, chip "1 prompt chờ", "Đã thoát"; bảng Agents (`AgentsBoard.tsx`, ba cột, đọc vài dòng cuối terminal bằng `tail()` trong `terminals.ts`); khoảng cách các hộp thoại. Không đổi Rust. Khác spec: không có dòng usage ở chân sidebar (chưa có hook, quét 369 MB chưa kiểm tốc độ), "Đã thoát" không có mã thoát (sự kiện `pty-exit` không mang mã), thẻ chỉ có Mở và Dừng. Chưa kiểm: cửa sổ Tauri thật, WebGL với padding `.xterm` mới, Windows, bàn phím trên bảng Agents bằng phím Tab (chỉ chạy nút bằng chuột trong e2e).
- README và trang tổng hợp giao diện (2026-10-19): `README.md`, `docs/index.html` (HTML tĩnh, mở bằng trình duyệt hoặc GitHub Pages từ `/docs`), 16 ảnh ở `docs/assets/`. Ảnh sinh bằng `CAPTURE=1 npx playwright test capture` (`e2e/capture.spec.ts`, bị bỏ qua khi chạy bộ test thường, nên bộ test báo 51 pass, 3 skipped). Ảnh chụp app React thật với Rust giả và văn bản mẫu, không có agent Claude thật. `e2e/mock.ts` có thêm tùy chọn `repo`. Phải chụp lại ảnh sau mỗi lần đổi UI, nếu không trang sẽ lệch. Repo chưa có LICENSE, PLAN.md ghi LOCAL_ONLY: README nói rõ "chưa phát hành".
- Automation Orca `7f414f0b-4138-4589-8fff-e6271605e731` "ikeTerm competitor research": hằng ngày 09:00 `Asia/Saigon`, provider `claude`, `--model claude-sonnet-5-5 --effort medium`, chạy thẳng trên checkout `main` (`/Users/ikeha/Documents/AI/ikeTerm`, `workspaceMode: existing`, đổi 2026-10-19, không tạo worktree hay nhánh mới), prompt dặn `git pull --ff-only origin main` trước, không đụng thay đổi chưa commit ngoài `docs/competitors/`, rồi commit và push `docs/competitors/` lên `main`. **Đang BẬT** (`orca automations show` 2026-10-19: `enabled: true`, lần chạy kế 2026-10-20 09:00). Bản trước của file này ghi "tắt" là sai. Người dùng quyết **giữ bật** (2026-10-19). Tôi chạy tay `orca automations run <id>` một lần (run 2, 05:13): trạng thái `completed` nhưng worktree của nó không có commit mới. Sau đó `origin/main` có thêm `d43b3ce` ("third 2026-10-19 competitor run"), chưa rõ do run nào đẩy lên. Automation push thẳng `main`, nên `git fetch` và rebase trước khi push. Prompt do tôi dựng lại, không phải bản gốc. Tác vụ cũ cùng tên trong Scheduled tasks của Claude vẫn Paused. Đừng bật cả hai. Bật bằng `orca automations edit <id> --enabled`.
- Kiểm tự động: `npx playwright test` 51 test pass (2026-10-19, Tauri giả, sau thiết kế lại UI và gộp commit dán ảnh từ origin), `tsc --noEmit` sạch, `cargo test` 28 pass và 3 `--ignored`. `cargo clippy` **không chạy lại** sau khi sửa Rust (`agents.rs`, `git.rs`). Lần sạch gần nhất ghi nhận: 2026-10-16.

## Phiên 2026-10-21: Windows và chống rủi ro (đã push, `b6e7ad9` đến `Answer ConPTY`)

Làm theo plan đã duyệt. Không đụng Apple signing (người dùng bỏ qua).

- **Hàng đợi prompt:** chip ở header pane, thẻ bảng Agents và dòng sidebar đều nói lý do chờ (`queueNote` trong `AgentStatus.tsx`): `shell` chờ lệnh nền, `waiting` chờ bạn, trạng thái lạ nói thẳng là chưa hỗ trợ. Đóng cửa sổ khi còn prompt xếp hàng thì hỏi trước (`onCloseRequested` trong `App.tsx`, quyền `core:window:allow-destroy`). `Cmd+Q` trên macOS không qua sự kiện này nên không được chặn.
- **Phiên bản `claude`:** lệnh `claude_version` (`claude.rs`) so với `TESTED = ["2.1"]`. Ngoài khoảng đó app hiện cảnh báo ở đầu cửa sổ. Test `real_claude_release_is_tested` (ignore) báo khi cần thêm bản mới vào `TESTED`.
- **Parser lỗi không đoán:** `read_session` trả `None` cho file hỏng, thiếu hoặc không khớp pid, tab đó không có trạng thái, và hàng đợi chỉ gửi khi `idle`. Đã có test, không đổi code.
- **Windows (`src-tauri/src/platform.rs`):** tìm `claude.cmd` qua PATH x PATHEXT; `.cmd`/`.bat` chạy qua `cmd.exe /d /c` trong PTY; `agent_status` tìm file phiên ở tiến trình con khi pid của PTY là shim; `keep_awake` dùng `SetThreadExecutionState`; đường dẫn worktree mới dùng `/` như `git worktree list`; test dùng `ping`/`cmd` thay `sleep`/`echo`. Tab Shell vẫn giữ tên mặc định vì `shell_info` dùng `ps`/`lsof`.
- **CI:** `.github/workflows/ci.yml` (tsc, `npm run check`, clippy `-D warnings`, `cargo test` trên macOS và Windows; e2e chỉ macOS vì test bấm phím Meta). `release.yml` build cả macOS và Windows (NSIS), `max-parallel: 1` để `latest.json` không bị ghi đè.
- **Checklist thật:** `docs/smoke.md`.

Đã kiểm thật (macOS, `claude` 2.1.301, haiku-5-5, 2026-10-21):
- `cargo test real_claude -- --ignored --test-threads=1`: 3 test đạt. Trạng thái `idle` → `busy` → `idle`, transcript có đúng từ trả lời, prompt thứ hai gửi lúc `idle` được nhận.
- Stop hook `sleep 6` (qua `--settings`): trạng thái giữ `busy` suốt thời gian hook, chỉ `idle` sau khi hook xong. Prompt gửi ngay lúc `idle` được nhận. **Không tái hiện được** vụ mất tin ghi ở mục "Chưa kiểm" bên dưới với kiểu hook này; vụ cũ có thể do hook khác.
- Quét `~/.claude/projects` 525 MB: lần đầu 4,5 s, lần sau 2 ms. Chạy ngoài luồng UI (`command(async)`).
- `cargo clippy --all-targets -- -D warnings` sạch trên macOS. `platform.rs` qua `cargo check` và `cargo clippy --tests` với target `x86_64-pc-windows-msvc` (trong crate tạm ngoài repo, vì `ring` cần header MSVC nên crate chính không check chéo được trên Mac).

CI (run `39540155870`, 2026-10-21): macOS và Windows đều đạt (tsc, `npm run check`, clippy `-D warnings`, `cargo test`; e2e chỉ macOS). Lần chạy Windows đầu lộ 4 lỗi, đã sửa: (1) ConPTY không đóng pipe khi con thoát nên `pty-exit` không bắn, giờ có luồng theo dõi trong `pty_spawn` (`#[cfg(windows)]`); (2) ConPTY gửi `ESC[6n` và chờ trả lời, xterm.js trả lời trong app, test phải tự trả lời; (3) test `run_check` dùng cú pháp shell Unix; (4) test worktree cần bỏ tiền tố `\\?\` của `canonicalize`.

**Chưa kiểm:** mọi thứ trên Windows ở mức app thật (CI chỉ chạy test, không mở cửa sổ). Luồng theo dõi thoát của `pty_spawn` trên Windows chưa có test, chỉ qua biên dịch. Toàn bộ checklist thủ công trong `docs/smoke.md` mục 2 và 3.

## Quy ước làm việc với người dùng

- Người dùng ít thời gian, muốn bạn tự làm, tự test, tự sửa. Trả lời tiếng Việt, ngắn.
- **Chỉ commit khi người dùng nói "commit". Chỉ push khi họ nói "push".** Phiên này họ nói cả hai mỗi lần ("commit và push"). Không build bundle (`tauri build`) cho tới khi họ nói. "tốt", "ok" không phải lệnh commit.
- Tác giả đã đặt riêng cho repo: `Ha Kien IT <hakien.it.antdev@gmail.com>` (`git config --local`). Cuối commit thêm dòng `Co-Authored-By` theo hướng dẫn của phiên.
- Mọi lệnh `claude` để test chỉ dùng `--model claude-haiku-5-5`.
- Lệnh shell thêm tiền tố `rtk`. Output của `rtk` có thể bị nén và đứt đoạn. Dùng `rtk proxy <lệnh>` để đọc đủ, chỉ cho lệnh chỉ đọc. `rtk grep` không nhận `--include`. Cargo cần `export PATH="$HOME/.cargo/bin:$PATH"`.
- Chạy app: `npm run tauri dev` (Vite ở `localhost:1420`). Không có tiến trình dev nào đang chạy. Bản cài trong `/Applications` chạy song song được, nên khi người dùng test bản dev, nhắc họ cửa sổ nào là bản dev.
- Popup xác nhận dùng `confirmDialog` từ `@/components/ConfirmHost`, không dùng `ask` của `@tauri-apps/plugin-dialog`.
- Mọi chuỗi giao diện viết bằng tiếng Việt trong `tr(...)` và cần bản tiếng Anh trong `src/lib/en.ts`; `npm run check` báo khóa thiếu và khóa thừa.
- Repo dùng LES (`~/.les-agents`). Đọc adapter và `les-bootstrap` theo `LES-AGENT.md`. Trả lời task có footer `LES status` và `Session`.
- Máy chạy báo cáo đối thủ từ xa không có `~/.les-agents`.

## Đã kiểm thật phiên này

Thử bằng `claude` 2.1.301 thật, `--model claude-haiku-5-5` và `--allowedTools 'Bash(sleep *)'`, trong PTY, ngoài repo (2026-10-19):

- Ghi Esc (`\x1b`) vào PTY ngắt lượt trong khoảng 0,7 giây và giết lệnh Bash tiền cảnh. Tiến trình `claude`, tab và phiên còn.
- Lệnh `run_in_background` **vẫn chạy** sau Esc.
- Sau Esc, `~/.claude/sessions/<pid>.json` có `status: "shell"`, không phải `idle`, và giữ `shell` suốt 30 giây theo dõi. Hệ quả: hàng đợi prompt (chờ `idle`) không gửi khi agent còn lệnh nền, và không báo lý do.
- Bài học cũ vẫn đúng: pid của PTY child trùng file session; `claude -p --resume <id>` giữ session id; tổng usage Rust khớp script Python trên 1 session.

## Chưa kiểm (đừng báo là xong)

Chỉ có bằng chứng e2e (React trong Chromium, Rust giả) hoặc không có bằng chứng. Chưa thử trong cửa sổ Tauri thật:

- Hàng đợi prompt và `Cmd+Shift+N` với Claude Code thật. Còn mở: Enter ngay sau khi dán có được nhận không (fan-out cũng dùng cách này). Đã thử `claude` 2.1.301 thật (haiku-5-5, PTY, 2026-10-19): khi gợi ý chữ mờ "run the tests" đang hiện, `submitPrompt` gửi đúng "Reply with exactly the word PINEAPPLE", gợi ý không dính vào. Một lần thử khác gửi lúc lượt trước còn chạy hook Stop thì tin bị mất và Enter nhận gợi ý `/auto-mode-setup`; hàng đợi chỉ gửi khi `idle`. Fan-out giờ cũng vậy: chỉ tab `idle` nhận ngay, `waiting`, `shell` và trạng thái chưa biết xếp hàng (`sendsNow` trong `FanOutDialog.tsx`). Steer vẫn gửi ngay cho `busy` khi người dùng bật. Tab Setup (`worktreePostCreate`) chạy trong tab riêng, không chặn tạo worktree (đọc `createTask` trong `src/App.tsx`).
- Nút Dừng ở trạng thái `shell`: Esc lần hai không có lượt để ngắt, chưa biết có vô hại hoàn toàn không. Esc ở hộp xin quyền (`waiting`) chưa thử.
- Thời gian ở trạng thái (`since`): không có test cho phần hiển thị thời gian. Sai lệch tới một lần poll (3 giây).
- Hộp thoại "Teach auto mode about your environment?" hiện ở cuối lần thử Esc. Chưa rõ nguyên nhân.
- Khôi phục phiên, thông báo khi xong, panel Thay đổi, prompt đã lưu, tìm, zoom, link, kéo thả, hỏi Claude khi gặp stack trace, giao diện sau polish (padding trái 80px ở sidebar là ước lượng).
- Windows: toàn bộ chưa làm.
- Lần đầu quét `~/.claude/projects` (369 MB) của Usage có chậm không.
- Gate B (mở `.app` từ Finder) đạt 2026-10-15 theo người dùng báo, tôi chưa tự quan sát.

## Bẫy đã gặp

- Transcript ghi một dòng cho mỗi content block, lặp `message.id`. Usage phải dedupe theo id.
- `~/.claude/sessions/` có file `<pid>.<hash>.key` chứa token. Không đọc, không log.
- `git()` trong `git.rs` chỉ cắt cuối output vì dòng `status --porcelain` bắt đầu bằng dấu cách có nghĩa.
- Trong thư mục chưa tin cậy, `claude` chờ trust prompt và chưa ghi file session, nên badge chưa hiện.
- Route Headroom thỉnh thoảng trả `400 system.4.type`, `claude -p` tự thử lại 2 lần.
- `ls` trong `~/.claude/projects` cần `cd` vào thư mục, tên thư mục bắt đầu bằng `-`.
- Polling dừng khi cửa sổ ẩn, nên không có thông báo khi thu nhỏ cửa sổ.
- Trạng thái `status` của Claude Code có giá trị ngoài `busy`, `idle`, `waiting`: đã thấy `shell`. Mọi chỗ so sánh status phải chịu được giá trị lạ.
- Trong e2e, StrictMode làm `pty_kill` chạy sẵn cho vài tab ở dev. Test nên so số lần gọi trước và sau, không đòi bằng 0. Chấm trạng thái hiện cả ở sidebar và thanh tab, nên locator `img` cần `.first()`.

## Đề xuất, chờ người dùng quyết

- **Giết lệnh nền thật (hạng 4 đầy đủ):** lệnh nền là tiến trình con của `claude`, nhưng MCP server cũng vậy. Giết cả cây sẽ phá phiên. Cần phân biệt hai loại, thử với một MCP server thật. Chưa làm.
- **Hạng 5, steer (đã làm, đã commit `282eb60`):** hộp thoại gửi nhiều agent có ô "Nhắn ngay cho agent đang chạy (steer)". Bật thì agent `busy` được chọn sẵn và nhận prompt ngay bằng `submitPrompt`; agent `waiting` vẫn xếp hàng. Đã thử `claude` thật (haiku-5-5, PTY, 2026-10-19): dán và Enter giữa lượt được nhận, Claude Code hiện "Press up to edit queued messages" và đọc tin ở ranh giới tool kế tiếp (câu trả lời có cả `DONE` và `PINEAPPLE`). Chưa thử trong cửa sổ Tauri thật. Chưa thử steer vào agent `shell`.
- Top 5 lần chạy thứ hai 2026-10-19: đã làm mục 1 (`keep_awake` trong `agents.rs`, `caffeinate -i -w <pid>`, chỉ macOS, đã kiểm `pmset` thấy assertion; chưa thử trong cửa sổ Tauri thật) và mục 3 (`Cmd+Shift+B`). Mục 2 (`.worktreeinclude`, `copy_worktree_include` trong `git.rs`, chép file, không ghi đè, không symlink), 4 (`session_search` trong `agents.rs`, hộp thoại `Cmd+J`, đọc `~/.claude/projects/*/<sessionId>.jsonl`, chỉ đọc, bỏ file trên 64 MB) và 5 (chỉ phần worktree còn trong git mà thư mục đã mất: nhãn "thư mục mất", nút xóa chạy `git worktree remove --force`; thư mục sót không có trong git thì chưa làm, vì xóa thư mục lạ là rủi ro) đã làm, chỉ kiểm bằng test Rust và e2e, chưa thử trong cửa sổ Tauri thật.
- Gợi ý: khi agent ở `shell`, báo lý do prompt xếp hàng chưa gửi.
- Chưa làm: dọn thư mục worktree sót mà git không biết (rủi ro xóa nhầm), glob và thư mục trong `.worktreeinclude`, `keep_awake` cho Windows, chạy `cargo clippy`.
- Còn lại từ trước: usage ở status bar, hỗ trợ merge (3.2 số 7), Phase 8 (đóng gói, Windows) khi người dùng cho phép build. `PLAN.md` mục 11.4b ghi năm mục top 5 đã làm.

## Đã cũ hoặc không chắc

- Danh sách "Đã có" trong `docs/competitors/README.md` đã gồm cả hai đợt, nên automation không đề xuất lại. Chưa kiểm xem lần chạy 2026-10-20 có đọc đúng danh sách đó không.
- Mục "Chưa kiểm" ở trên ghi `Cmd+Shift+N` và hàng đợi "chưa thử trong Tauri thật"; đợt 2 (`keep_awake`, `Cmd+Shift+B`, `.worktreeinclude`, `session_search`, worktree mất thư mục) cũng chỉ có bằng chứng Rust test và e2e.

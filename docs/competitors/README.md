# Đối thủ của ikeTerm: chỉ mục

File này là chỉ mục. Mỗi lần chạy ghi chi tiết vào file theo ngày trong thư mục này, từ mới nhất đến cũ nhất (xem cuối file). Không sửa file theo ngày của ngày trước.

Phạm vi: ikeTerm là terminal desktop LOCAL_ONLY, chỉ hỗ trợ Claude Code, không có trình duyệt nhúng, remote/SSH hay cloud sandbox. Đã có, không đề xuất lại: badge trạng thái tab, chỉ báo đang chờ bạn, lưới pane kéo đổi kích thước, nhận xét diff từng dòng gửi cho Claude, một prompt gửi tới N worktree, bảng so sánh worktree, khôi phục phiên, màn hình usage, prompt đã lưu, fan-out prompt tới nhiều agent. Cũng đã có: hỏi xác nhận khi đóng tab Claude đang busy, kéo file vào tab để dán đường dẫn. Đã có từ 2026-10-19 (năm mục top 5 của lần chạy trước, đừng đề xuất lại): sắp tab trong từng worktree theo ưu tiên kèm thời gian ở trạng thái, hàng đợi prompt gửi khi agent rảnh, phím `Cmd+Shift+N` nhảy tới tab đang chờ bạn, nút Dừng giữ tab và phiên (gửi Esc, lệnh nền vẫn chạy), steer (nhắn ngay cho agent đang chạy từ hộp thoại fan-out). Đã có từ lần chạy thứ hai 2026-10-19: giữ máy macOS không ngủ khi có agent busy (`caffeinate`, chưa có cho Windows), phím `Cmd+Shift+B` nhảy về tab vừa nhận prompt từ fan-out. Đã có thêm (cùng ngày): file `.worktreeinclude` ở gốc repo liệt kê file không theo git (như `.env`) để chép vào worktree mới (chép, không symlink, chỉ đường dẫn file, chưa có glob), tìm theo nội dung các phiên Claude đang mở trong Chuyển nhanh (`Cmd+J`), đánh dấu worktree mất thư mục và bỏ bản ghi của nó. Đã có 2026-10-19 (lần ba): dán ảnh clipboard vào tab (lưu `~/.iketerm/paste`, dán đường dẫn; Emdash v1.2.6); đã thử `claude -p` đọc ảnh theo đường dẫn (haiku-5-5, 2026-10-19), đã thử tay trên macOS trong cửa sổ Tauri thật; chưa thử Windows/Linux. Đã có 2026-10-21: xóa worktree có thay đổi chưa commit thì `git stash push --include-untracked` trước (`remove_worktree` trong `git.rs`, commit `1af94a5`; Baton, wmux), lấy lại bằng `git stash list`; stash lỗi thì không xóa; file bị git ignore không được lưu; có test Rust và e2e, chưa thử trong cửa sổ Tauri thật, chưa chạy Windows CI. Đã có từ trước, kiểm lại 2026-10-21: Sidebar liệt kê mọi worktree trong `git worktree list`, kể cả worktree không có tab, mỗi cái có nút xóa kèm xác nhận, giữ branch (`Sidebar.tsx:285-298`, `App.tsx:479`, e2e `app.spec.ts:430`); báo cáo Kanban Code ngày 2026-10-19 ghi "ikeTerm chưa có" là sai. Đã có 2026-10-21 (chưa commit lúc ghi): tắt thông báo theo từng tab (menu chuột phải của pane, lưu trong session, icon `BellOff` ở header pane và hàng sidebar; wmux v4.7.0); áp thay đổi của một file sang worktree khác (panel Thay đổi, nút "Áp sang…", hỏi xác nhận, `git diff` rồi `git apply` trong `apply_change` ở `git.rs`, không commit, từ chối nếu đích đã đổi file đó, không áp file đổi tên; chọn file chứ chưa chọn hunk; wmux). Đã có từ trước, ghi 2026-10-23: lệnh chạy sau khi tạo worktree (`worktreePostCreate`, `App.tsx:467`; wmux v4.9.0). Chưa có: xóa hàng loạt, nhãn "không có tab", giết lệnh nền thật.

Cập nhật lần cuối: 2026-10-24.

## Top 5 ý tưởng

Xếp theo giá trị với người chạy nhiều agent cùng lúc. Danh sách 2026-10-21 đã làm hết (xem phạm vi ở trên). Lần chạy 2026-10-22 thêm bốn mục, lần 2026-10-23 thêm mục 5, lần 2026-10-24 thay mục 4; chi tiết và nguồn ở [2026-10-22](./2026-10-22.md), [2026-10-23](./2026-10-23.md) và [2026-10-24](./2026-10-24.md).

1. **Hỏi xác nhận khi đóng tab Shell còn lệnh đang chạy** (Deck 2.13.0, 21/10, đọc 2026-10-22). Dễ. `closeTab` (`App.tsx:391-398`) chỉ hỏi khi agent `busy`; `useShellInfo` đã có lệnh foreground của tab Shell. Chưa có.
2. **Nút mở worktree trong editor ngoài** (Tempest v0.1.24, 3/10, đọc 2026-10-22). Vừa. Cần lệnh do người dùng cấu hình; ikeTerm chưa có, PLAN không cấm.
3. **CPU và RAM theo từng tab** (Yardsort v0.17.0, 2/10; GPL-3.0, chỉ lấy ý; thêm Orca v1.4.238 có view PTY trong Resource Manager, 23/10, đọc 2026-10-24, chưa rõ chi tiết). Vừa. `shell.rs` đã đọc danh sách tiến trình. Cũng cho số đo còn thiếu của ý "ngủ đông tab".
4. **Cứng hóa lệnh git chỉ đọc cho repo lạ** (Deck 2.13.0 tắt fsmonitor, đọc 2026-10-22; DockTerm chạy git với `core.hooksPath=`, README đọc 2026-10-24). Dễ về mã, cần tách `git_bytes` (`git.rs:42`) thành nhóm đọc và nhóm ghi, vì `worktree add` cần hook của người dùng. `core.fsmonitor=false` có thể làm `git status` chậm hơn trên repo lớn: đo trước. Hai nguồn độc lập.
5. **Nút bỏ qua thay đổi chỉ khác khoảng trắng trong diff** (Calyx v0.49.0, 19/10, đọc 2026-10-23). Dễ. Diff một file chạy `git diff --no-color HEAD -- file` (`git.rs:274`), không có `-w`. Calyx còn có side by side và tô mức ký tự: đó là PLAN D2, lớn hơn.

Rớt khỏi top 5 lần này (vẫn có giá trị, xem file theo ngày):

- Chuyển giao sang tab/worktree khác kèm tin đầu soạn từ metadata (Yardsort, không dùng model, đọc 2026-10-22): vừa, cần quyết định phạm vi (chỉ dùng branch, danh sách file đổi, prompt cuối). Rớt khỏi top 5 ngày 2026-10-24.
- Gửi prompt theo vòng kín: kiểm ô nhập đã trống, thử Enter lại (Vigil 0.1.7, 8/10, đọc 2026-10-24): `submitPrompt` (`paste.ts:9`) chờ cố định 200 ms rồi gửi `\r`, không kiểm. Chưa có bằng chứng ikeTerm bị lỗi; cần kiểm tay trước.
- Nút "Resolve with AI" cho rebase/merge dừng giữa chừng (Orca v1.4.238, 23/10, đọc 2026-10-24): dán prompt xung đột vào tab Claude, không tự Enter. Vừa, cần quyết định.
- Chụp snapshot cây làm việc trước mỗi lượt để khôi phục (Agent Console, AGPL-3.0, chỉ lấy ý, đọc 2026-10-24) hoặc giao cho `/rewind` của Claude (DockTerm): cùng nhóm "mốc kiểm tra theo lượt" bên dưới, cần quyết định.
- Nối liên kết bị ngắt dòng trong terminal (Tortie 0.112.0, Emdash v1.2.9, 23/10): chưa kiểm `WebLinksAddon` của ikeTerm.
- Tắt `fsmonitor` khi poll `git status` (Deck 2.13.0, đọc 2026-10-22): `git_bytes` (`git.rs:42`) không thêm `-c core.fsmonitor=false`. Chưa kiểm tác động trên repo lạ; cần thử tay trước khi đề xuất.
- Clone repo từ app (Deck 2.13.0), fork phiên Claude (Yardsort), mốc kiểm tra theo lượt có hoàn tác (MonoCode): lớn hoặc cần quyết định (gọi mạng, ghi dữ liệu Claude, ghi đè mã).
- Sidebar hiện số subagent (wmux v4.8.0; Calyx có dòng subagent, đọc 2026-10-23): chưa kiểm ikeTerm có đọc được.
- Worktree dạng bản sao copy-on-write giữ `node_modules` (Ouijit README, AGPL-3.0, chỉ lấy ý, đọc 2026-10-23): vừa, chờ có yêu cầu. `copy_worktree_include` chưa chép thư mục.
- Tín hiệu trạng thái OSC 7501 từ Claude Code 2.1.295+ (ghi chú Prowl 2026.10.11): chưa xác minh với nguồn Anthropic.
- Bấm thông báo để focus đúng tab (Calyx v0.50.0): chưa xác minh plugin notification của Tauri có sự kiện bấm.

- Ngủ đông tab rảnh để giảm bộ nhớ (wmux v4.6.0, 16/10, đọc 2026-10-21): **không làm.** Ước lượng 2026-10-21, chưa đo bằng app thật: xterm 6.0.0 cấp `Uint32Array(3*cols)` cho mỗi dòng (12 byte mỗi ô, xác nhận trong `node_modules/@xterm/xterm/lib/xterm.js`), dòng chỉ được cấp khi có output. Đầy 10000 dòng scrollback (`TerminalView.tsx:50`) tốn khoảng 14 MB ở 120 cột, 24 MB ở 200 cột; tab Shell ít output gần như không tốn, tab `claude` chạy renderer toàn màn hình (`claude_fullscreen`, mặc định bật) dùng buffer phụ không có scrollback. App thật đang chạy 1 tab: app 66 MB, WebContent 75 MB, GPU 19 MB RSS (`ps`, 2026-10-21). Chưa tính bộ nhớ GPU của WebGL. Ngủ đông còn phải lưu và dựng lại buffer, mà tab đang có pty sống thì mất trạng thái màn hình. Chi phí cao, lợi ích chưa thấy. Làm lại khi có số đo thật với nhiều tab đầy scrollback.
- Âm báo khi agent xong (Orca v1.4.223) và tạo worktree nền (v1.4.222): **vẫn chưa xác minh lại**; trang Orca đọc 2026-10-21 cắt 19.233 ký tự cuối.
- Gom thông báo trùng: bỏ Stop lặp trong 62 giây (Kanban Code README, đọc 2026-10-19).
- Hiện prompt cuối của tab ở dòng phụ (workmux v0.1.270, 4/10, đọc 2026-10-19). Vừa.
- Hiện `waitingFor` ở dòng phụ của tab (Tortie 0.111.0). Dễ, giá trị thấp.
- Chip dev server / cổng cho từng worktree (Deck 2.9.0, 10/10; Superset 1.39.0 hiện cổng ở tiêu đề workspace, đọc 2026-10-21).
- Daemon giữ PTY để phiên sống khi đóng app (graith, README đọc 2026-10-18; wmux có daemon). Lớn, liên quan C2. Cần quyết định.
- Nháp prompt chưa gửi còn sau khi khởi động lại (parallel-code v2.0.0, 10/9). Chưa kiểm.
- Cần kiểm, chưa đề xuất: hàng đợi prompt và fan-out có ghi đè chữ gõ dở không (agent-deck v1.16.27/28); khôi phục phiên có khởi động mọi tab cùng lúc không (herdr v0.9.2); tần suất `git status` (đã kiểm: poll cố định 3 giây khi cửa sổ hiện, không theo sự kiện file, N worktree = N lần chạy mỗi lần poll; chưa đo repo lớn) (Deck 2.12.0, đọc 2026-10-21); tab cho thư mục không phải git (Baton v0.3.17).
- Copy dữ liệu phiên Claude sang worktree mới để `--resume` dùng được (ccmanager README, đọc 2026-10-19). Vừa, cần quyết định vì ghi vào `~/.claude/projects/`.

## Bảng các công cụ đã thấy

Trạng thái:

- **còn hoạt động**: có bản phát hành hoặc ghi chú trong vài tuần gần đây.
- **chưa xác minh**: chỉ đọc được README hoặc chỉ có nguồn bên thứ ba, chưa thấy ngày phát hành, hoặc chưa đối chiếu được với nguồn chính.
- **đã ngừng**: nguồn chính cho biết ngừng hoặc không còn bản mới. Không kiểm lại.

| Công cụ | Trạng thái | Nguồn chính | Ghi chú |
|---|---|---|---|
| Orca (`stablyai/orca`) | còn hoạt động (v1.4.238, 23/10; đọc 2026-10-24) | https://github.com/stablyai/orca/releases | Automations, chat native, mobile, Jira/GitHub Projects, quyền Yolo: xung đột. Âm báo, thông báo theo máy, tạo worktree nền (v1.4.221–1.4.223) |
| Deck (SpaceVibe) | còn hoạt động (2.13.0, 21/10, từ repo; đọc 2026-10-24, không có bản mới) | https://github.com/mxrsv/spacevibe-deck/releases | `deck.spacevibe.dev`: lỗi DNS (17/10, 18/10, 19/10). Giấy phép MIT. Analytics và tín hiệu qua hook: xung đột |
| cmux (`manaflow-ai/cmux`) | còn hoạt động (0.65.2, 16/10, đã đối chiếu lại 2026-10-19 qua `/releases/latest`) | https://github.com/manaflow-ai/cmux/releases | `cmux.com` không thử. Nightly: máy không ngủ khi agent làm việc, hàng đợi có steer |
| Superset (`superset-sh/superset`) | còn hoạt động (desktop 1.40.0, 23/10; canary 24/10 không ghi chú; đọc 2026-10-24) | https://github.com/superset-sh/superset/releases | `superset.sh` không thử. Steer ở desktop 1.37.0 (8/10). Phần lớn là cloud, mobile, PR |
| Kanban Code (`langwatch/kanban-code`) | chưa xác minh (có releases: mới nhất v0.1.32, 10/8, chưa có bản sau đó; đọc 2026-10-19). Đính chính: trước đó ghi "không có bản phát hành". Có Windows (Tauri 2) | https://github.com/langwatch/kanban-code | Chỉ Claude Code được liệt kê. Apache-2.0. Gom thông báo, dọn worktree mồ côi |
| agent-deck (`asheshgoplani/agent-deck`) | còn hoạt động (v1.16.30, 18/10). Mới 2026-10-19 | https://github.com/asheshgoplani/agent-deck/releases | MIT. Go, tmux. Hàng đợi tin gửi khi rảnh, `.worktreeinclude`. Thông báo Telegram/Slack/trình duyệt: xung đột |
| workmux (`raine/workmux`) | còn hoạt động (v0.1.277, 23/10, không ghi chú; đọc 2026-10-24) | https://github.com/raine/workmux/releases | MIT. macOS và Linux. Dashboard theo ưu tiên trạng thái. Mới 2026-10-18 |
| herdr (`ogulcancelik/herdr`) | còn hoạt động (v0.9.5, 14/10). Mới 2026-10-19 | https://github.com/ogulcancelik/herdr/releases | Apache-2.0. Binary Rust. **Chưa đối chiếu được với herdr.dev (lỗi DNS)**: repo chọn từ kết quả tìm kiếm |
| graith (`d0ugal/graith`) | còn hoạt động (v0.73.31, 20/10, chỉ cập nhật phụ thuộc) | https://github.com/d0ugal/graith/releases | MIT. Daemon giữ PTY. Mới 2026-10-18 |
| Tortie (`gregce/tortie`) | còn hoạt động (0.113.0, 21/10, chỉ app iPhone) | https://github.com/gregce/tortie/releases | Apache-2.0. Chỉ macOS (Apple silicon). iPhone qua Tailscale: xung đột. Mới 2026-10-18 |
| Paseo (paseo.sh) | chưa xác minh. `paseo.sh` lỗi DNS (19/10). Chỉ có kết quả tìm kiếm và trang so sánh | không có nguồn chính đọc được | Daemon, mobile, GitHub PR. Giấy phép mâu thuẫn giữa các nguồn. Mới 2026-10-19 |
| Orchestrator.inc (`AgentWrapper/agent-orchestrator`) | chưa xác minh (README, không có ngày) | https://github.com/AgentWrapper/agent-orchestrator | Apache-2.0. Có Claude Code trong danh sách |
| opentree (`axelgar/opentree`) | chưa xác minh (README, không có ngày) | https://github.com/axelgar/opentree | MIT. Không nêu Windows |
| Orchestra (`humanunsupervised/orchestra`) | chưa xác minh (README) | https://github.com/humanunsupervised/orchestra | Mã đóng, không copy |
| Cline Kanban (`cline/kanban`) | chưa xác minh (không kiểm lại) | https://github.com/cline/kanban | Đọc 2026-10-16 |
| Claude Squad (`smtg-ai/claude-squad`) | chưa xác minh (không kiểm lại) | https://github.com/smtg-ai/claude-squad | Đọc 2026-10-16. AGPL-3.0 |
| Conductor | chưa xác minh (không kiểm lại) | https://www.conductor.build | Trang ngắn, không có mã công khai |
| Vibe Kanban (`BloopAI/vibe-kanban`) | **đã ngừng** (v0.1.44, 24/04) | https://github.com/BloopAI/vibe-kanban/releases | Không kiểm lại |
| Crystal | **đã ngừng** (nguồn bên thứ ba) | không có nguồn chính | Không kiểm lại |
| Nimbalyst | chưa xác minh | không có nguồn chính | Nguồn bên thứ ba mâu thuẫn về giấy phép |
| Warp | chưa xác minh | không có nguồn chính | Không dựa vào để quyết định |
| BridgeMind | chưa xác minh | https://www.bridgemind.ai/ | Nguồn mâu thuẫn về cloud và giá |
| Danh sách `andyrewlee/awesome-agent-orchestrators` | danh sách, không phải công cụ | https://github.com/andyrewlee/awesome-agent-orchestrators | Khoảng 100 công cụ. Đọc lại 2026-10-18 |
| Trong danh sách, chưa đọc nguồn chính: Vigil, octomux, Calyx, tuios, Rove, Ouijit, Prowl, parallel-code, termany, và các mục khác | chưa xác minh | xem danh sách ở trên | Chưa đọc. `parallel-code` đã đọc ở dòng riêng bên dưới (đính chính 19/10 lần hai) |
| parallel-code (`johannesjo/parallel-code`) | còn hoạt động (v4.0.0, 10/10). Mới 2026-10-19 lần hai | https://github.com/johannesjo/parallel-code/releases | MIT. macOS và Linux. Symlink `node_modules` vào worktree. Điện thoại, Docker, CI GitHub: xung đột |
| Emdash (`generalaction/emdash`) | còn hoạt động (v1.2.9, 23/10; đọc 2026-10-24). Mới 2026-10-19 lần hai | https://github.com/generalaction/emdash/releases | Apache-2.0. Thêm mục vào cấu hình agent người dùng, usage, SSH, ticket, PR: xung đột |
| FleetCode (`built-by-as/FleetCode`) | chưa xác minh (README đọc 2026-10-19 lần hai, không có bản phát hành hay ngày) | https://github.com/built-by-as/FleetCode | ISC. Không có gì mới so với ikeTerm |
| ccmanager (`kbwo/ccmanager`) | còn hoạt động (v4.4.9, 18/10). Mới 2026-10-19 lần ba | https://github.com/kbwo/ccmanager/releases | MIT. CLI, không tmux. `.worktreeinclude`, copy dữ liệu phiên Claude giữa worktree. Tự duyệt prompt và hook lệnh: xung đột. Nền tảng chưa nêu rõ |
| dmux (`standardagents/dmux`) | chưa xác minh (bản mới nhất v5.11.1, 16/8, hơn hai tháng; README đọc 2026-10-19 lần ba) | https://github.com/standardagents/dmux | MIT. CLI dùng tmux. Đặt tên bằng AI qua khóa API, tự merge và PR GitHub: xung đột. Không có gì mới đáng thêm. `dmux.ai` không thử |
| wmux (`openwong2kim/wmux`) | còn hoạt động (v4.10.0, 23/10; đọc 2026-10-24). Mới 2026-10-21 | https://github.com/openwong2kim/wmux/releases | MIT. Windows, macOS (Apple silicon), Linux thử nghiệm. Tắt thông báo theo pane, ngủ đông pane, chọn hunk áp một lần. Bots, MCP, iPhone, SSH, tự duyệt: xung đột. `AlexG-UltraCamp/wmux` là fork; `amirlehmam/wmux` là dự án khác, chưa đọc |
| Baton (`NoahSmo/Baton`) | còn hoạt động (v0.3.21, 23/10; đọc 2026-10-24). Mới 2026-10-21 | https://github.com/NoahSmo/Baton/releases | MIT. macOS Apple silicon và Linux. Chạy Claude qua Agent SDK, không phải terminal. Thùng rác 7 ngày cho thay đổi chưa commit. Bypass, chi phí, Linear, kiểm cập nhật GitHub: xung đột. Trùng tên với `getbaton.dev` và các repo khác |
| agentree (`AryaLabsHQ/agentree`) | chưa xác minh (README, không có ngày hay bản phát hành). Mới 2026-10-21 | https://github.com/AryaLabsHQ/agentree | MIT. CLI. Không có gì mới đáng thêm. Tùy chọn push, PR, xóa nhánh: xung đột |
| Tempest (`tempestai-dev/tempest`) | còn hoạt động (v0.1.25, 6/10; đọc 2026-10-22). Mới 2026-10-22 | https://github.com/tempestai-dev/tempest/releases | Apache-2.0. Tauri 2, Windows/macOS/Linux. Nút mở trong editor. Chạy agent bỏ xác nhận quyền mặc định, hạn mức, push/PR, mobile: xung đột |
| Yardsort (`joaoh82/yardsort`) | còn hoạt động (v0.20.2, 21/10; đọc 2026-10-22). Mới 2026-10-22 | https://github.com/joaoh82/yardsort/releases | **GPL-3.0, chỉ lấy ý, không chép mã.** Tauri. CPU/RAM từng terminal, handoff không dùng model. Push/PR/`gh`, CLI `ys`, Assist gửi diff ra ngoài, kiểm cập nhật: xung đột. README ghi "early" |
| MonoCode (`hardbeat920/monocode`) | còn hoạt động (v0.16.0, 19/10; đọc 2026-10-22). Mới 2026-10-22 | https://github.com/hardbeat920/monocode/releases | MIT. Tauri. Khung soạn tin thay terminal `claude`. Monos theo lịch, `/operator`, remote, iPhone: xung đột. README ghi "still early" |
| Calyx (`yuuichieguchi/Calyx`) | còn hoạt động (v0.50.1, 23/10; đọc 2026-10-24). Mới 2026-10-23 | https://github.com/yuuichieguchi/Calyx/releases | MIT. Swift, chỉ macOS 26 Apple silicon. Diff kiểu VS Code (bỏ qua khoảng trắng). Hộp duyệt quyền qua hook vào `settings.json`, MCP, trình duyệt, SSH: xung đột |
| Prowl (`onevcat/Prowl`) | còn hoạt động (2026.10.21, 20/10; đọc 2026-10-23). Mới 2026-10-23 | https://github.com/onevcat/Prowl/releases | **Giấy phép chưa xác minh**, chỉ lấy ý. Fork Supacode, chỉ macOS 26. Canvas thẻ terminal. CLI `prowl`, workflow, SSH, GitHub PR/CI: xung đột |
| Ouijit (`ouijit/ouijit`) | còn hoạt động (v1.10.3, 15/10; đọc 2026-10-23). Mới 2026-10-23 | https://github.com/ouijit/ouijit/releases | **AGPL-3.0, chỉ lấy ý.** macOS, Linux. Worktree copy-on-write giữ `node_modules`. CLI JSON, REST cục bộ, sandbox, GitHub/Linear: xung đột |
| Agent Console (`cyl-castillo/agent-console`) | còn hoạt động (v0.92.1, 23/10; đọc 2026-10-24). Mới 2026-10-24 | https://github.com/cyl-castillo/agent-console/releases | **AGPL-3.0 từ sau v0.75.0 (trước đó MIT), chỉ lấy ý.** Tauri, Linux/Windows/macOS, "early preview". Snapshot cây làm việc trước mỗi lượt. Hook, MCP/plugin, push/PR, "approve all", Jira: xung đột. Ghi chú bản chỉ có số bản |
| DockTerm (`munvard/dockterm`) | còn hoạt động (v0.32.3, 3/10, chậm hơn các công cụ khác; đọc 2026-10-24). Mới 2026-10-24 | https://github.com/munvard/dockterm/releases | MIT. Electron, macOS/Windows/Linux. Chạy `claude` thật. Git với `core.hooksPath=`. Bảng usage 5 giờ/7 ngày: xung đột |
| Vigil (`butterlatte-zhang/vigil`) | còn hoạt động (0.1.7, 8/10; đọc 2026-10-24). Mới 2026-10-24 | https://github.com/butterlatte-zhang/vigil/releases | **GPL-3.0-or-later, chỉ lấy ý.** Swift, macOS 14+ Apple silicon, pre-1.0. Gửi prompt vòng kín. Quản lý viên điều khiển worker qua MCP: xung đột |
| ChatML (`chatml/chatml`) | chưa xác minh | không có nguồn chính | Chỉ thấy trong kết quả tìm kiếm, 2026-10-18 |

Không có công cụ nào được đánh dấu ngừng trong ba lần chạy 2026-10-19 và các lần chạy 2026-10-21, 2026-10-22, 2026-10-23, 2026-10-24.

## Xung đột với LOCAL_ONLY hoặc quyết định trong PLAN.md

Không đưa vào top 5. Chỉ ghi nhận:

- **Deck**: analytics bên thứ nhất không tắt được, kiểm tra cập nhật, gửi dữ liệu dùng (README 2026-10-17). Xung đột LOCAL_ONLY và "app không tự gọi mạng".
- **Deck 2.11.0**: hiện quota còn lại theo từng giới hạn, và usage tính chi phí theo project (releases 2026-10-17 và 2026-10-19). Xung đột cấm hiện quota và cấm hiện tiền.
- **Deck 2.11.0, tín hiệu trạng thái (Signals, 2026-10-19)**: thêm hook vào file cài đặt của Claude Code, bật mặc định. Xung đột mục 11.2 (không sửa `~/.claude/settings.json`) và quyết định polling. Ý "Esc làm rảnh ngay" thì không xung đột, cần kiểm.
- **Orca**: automations theo lịch trên server (v1.4.229, 17/10), chat native, SSH host, managed server, mobile Android, hiện quota Claude, OpenCode, Codex, credit balance (v1.4.222), Jira và GitHub Projects (v1.4.223, v1.4.229). Xung đột LOCAL_ONLY, mục 11.5 (tự động hóa theo lịch, SSH, app mobile, GitHub, Linear), cấm hiện quota. Chế độ quyền riêng theo chat (v1.4.227): cần quyết định, không làm mặc định.
- **cmux**: SSH host và trạng thái agent trên ssh-tmux, tách terminal cloud, cloud tunnel, remote daemon (bản rc 17/09, đã xác minh). Xung đột LOCAL_ONLY. **Tự tiếp tục khi hết giới hạn** (0.65.2, đã xác minh): tự gửi input, cần quyết định.
- **Superset**: cloud workspace, relay, mobile, iPad, SSH host, plugin (Neon, PostHog, Stripe, Vercel, Linear), review PR, đặt tên worktree theo prompt. CLI 1.38.0 có lệnh chờ agent xong (pre-release): xung đột mục 11.5. Xung đột LOCAL_ONLY, plugin, không gọi GitHub.
- **Kanban Code**: gọi GitHub qua `gh`, Pushover, boxd cloud, SSH với Mutagen, điều khiển từ xa, CLI `kanban` điều khiển agent (README 2026-10-19). Xung đột LOCAL_ONLY và mục 11.5. Tự tải adapter Claude khoảng 340 MB rồi chạy code sau khi hỏi: không nhận.
- **Orchestrator.inc**: gửi lại yêu cầu sửa và lỗi CI qua GitHub, telemetry bật mặc định. Xung đột không gọi GitHub và không tự gọi mạng.
- **opentree**: dùng `gh`, tự tải adapter Claude khoảng 340 MB và chạy code, hiện chi phí mỗi dòng. Xung đột LOCAL_ONLY, không gọi GitHub, cấm hiện tiền.
- **Orchestra**: MCP server, HTTP API trên localhost có token, CLI JSON. Xung đột mục 11.5 (máy chủ MCP và socket điều khiển).
- **Tortie**: iPhone app ghép nhiều Mac qua Tailscale. Xung đột LOCAL_ONLY và mục 11.5 (app mobile).
- **workmux**: sandbox qua Docker, Podman, Apple Container, Lima. Ngoài phạm vi. Trạng thái lấy từ hook của Claude Code: đi ngược quyết định polling trong PLAN, cần quyết định.
- **graith**: kết nối SSH. Xung đột LOCAL_ONLY. Phần daemon giữ phiên là ý tưởng, xem danh sách rớt khỏi top 5.
- **agent-deck (2026-10-19)**: thông báo qua Telegram, Slack, trình duyệt, nhịp tim định kỳ; trạng thái qua hook cho Codex và pi; Triggers (tự động hóa theo sự kiện); lệnh slash command và CLI điều khiển phiên; giới hạn 5 giờ và 7 ngày (statusline). Xung đột LOCAL_ONLY, mục 11.5 và cấm hiện quota.
- **herdr (2026-10-19)**: socket API tạo pane, gửi prompt giữa agent, chờ agent bị chặn. Xung đột mục 11.5 (socket điều khiển từ bên ngoài).
- **parallel-code (2026-10-19 lần hai)**: app Android và push qua Tailscale, theo dõi CI của GitHub, Docker sandbox, tour thay đổi do LLM, trình duyệt xem trước. Xung đột LOCAL_ONLY, mục 11.5, không gọi GitHub.
- **Emdash (2026-10-19 lần hai)**: thêm mục vào cấu hình agent cấp người dùng (xung đột mục 11.2), hiện hạn mức Claude Code và Codex (cấm hiện quota), SSH/SFTP, ticket, PR và merge trong app (LOCAL_ONLY, mục 11.5), telemetry tùy chọn.
- **ccmanager (2026-10-19 lần ba)**: tự duyệt prompt "an toàn" (vi phạm cấm preset bỏ xác nhận quyền), hook đổi trạng thái chạy lệnh tùy ý (mục 11.5), devcontainer.
- **dmux (2026-10-19 lần ba)**: đặt tên branch/commit bằng AI qua khóa API (LOCAL_ONLY), tự commit, merge và tạo GitHub PR (cấm tự merge, không gọi GitHub).
- **Deck 2.10.0 (11/10) và Superset 1.37.0/CLI 1.38.0 (lần ba)**: Deck cài agent còn thiếu bằng lệnh tải từ mạng; Superset plugin (Neon, PostHog, Vercel), trigger đóng PR, `hosts add` SSH, điều khiển terminal từ CLI. Xung đột LOCAL_ONLY, plugin, mục 11.5. agent-deck v1.16.30: `agent-deck browser` và ngân sách chi phí (trình duyệt nhúng, cấm hiện tiền).
- **Kanban Code v0.1.30 (5/7)**: tab trình duyệt WebView2 nhúng, Slack, Mutagen. Xung đột LOCAL_ONLY và mục 11.5.
- **Orca v1.4.232 (2026-10-21)**: quyền agent Manual/Auto/Yolo (preset bỏ xác nhận quyền), giới hạn usage kèm nút Continue (cấm quota, tự gửi input), SSH mirror Node.js, trình duyệt trong app hỏi mật khẩu.
- **Superset 1.39.0 (2026-10-21)**: cloud workspace, chia sẻ, Autumn billing, mobile pane, skill `superset:panes` điều khiển layout pane. Xung đột LOCAL_ONLY, plugin, mục 11.5.
- **wmux (2026-10-21)**: Bots và MCP (78 công cụ), kênh A2A, `wmux send`/`wmux channel` CLI, hẹn gửi prompt theo giờ (chỉ README fork), tự duyệt yêu cầu khởi chạy agent, SSH, server headless, `wmux web`, push relay, webhook/ntfy, hiện usage/chi phí từng bot, tự cập nhật mỗi 30 phút. Xung đột LOCAL_ONLY, mục 11.5, cấm quota/tiền, "app không tự gọi mạng".
- **Baton (2026-10-21)**: chế độ Bypass, chi phí và cảnh báo giới hạn, tóm tắt hội thoại tự động, tạo PR bằng `gh`, Linear, kiểm cập nhật GitHub mỗi 6 giờ.
- **agentree (2026-10-21)**: `-p` push, `-r` tạo PR, `rm -R` xóa nhánh. Vi phạm "không tự push, không tự xóa branch".
- **Tortie 0.113.0 (2026-10-21)**: chỉ app iPhone (xóa phiên, dán từ điện thoại). Xung đột LOCAL_ONLY, mục 11.5.
- **Tempest (2026-10-22)**: chạy agent mặc định với `--dangerously-skip-permissions`/`--yolo` (cấm preset bỏ xác nhận quyền), hạn mức trên thanh trạng thái (cấm quota), commit/push/PR, Tasks GitHub và Linear, Automations, canvas MCP, app điện thoại. Xung đột LOCAL_ONLY, mục 11.5.
- **Yardsort (2026-10-22)**: commit/push/PR và tab PR/Issues qua `gh`, CLI `ys`, Assist gửi diff và đường dẫn đến model ngoài, kiểm cập nhật, ước tính chi phí. Xung đột không tự push, không gọi GitHub, mục 11.5, "app không tự gọi mạng", cấm hiện tiền.
- **MonoCode (2026-10-22)**: `/operator` cho agent điều khiển app, Monos và Habits chạy theo lịch, `app` CLI, remote, iPhone, chuyển tài khoản khi hết giới hạn. Xung đột mục 11.5, LOCAL_ONLY, tự gửi input.
- **wmux v4.8.0 (2026-10-22)**: Connectors/MCP, plugin, bot khách qua token, workflow, chạy bot bằng khóa API, chia sẻ pane giữa PC. Xung đột LOCAL_ONLY, mục 11.5, cấm plugin.
- **Orca v1.4.237 (2026-10-22)**: điện thoại, `orca speech`, `--surface` cho CLI, SSH, chat gốc. Xung đột LOCAL_ONLY, mục 11.5.
- **wmux v4.9.0 (2026-10-23)**: bot và "Always allow", đội bot, Connectors/MCP, recipe, merge MR GitLab bằng `glab`, ảnh gửi giữa PC. Xung đột LOCAL_ONLY, mục 11.5, tự duyệt, tự merge, không gọi GitHub/GitLab.
- **Baton v0.3.20 (2026-10-23)**: Linear nhiều agent, tự giải xung đột merge trước khi push (tự push), hiện credit Claude còn lại (cấm quota/tiền).
- **Calyx (2026-10-23)**: hộp duyệt quyền, Usage Tracking và hook ghi vào `~/.claude/settings.json` (mục 11.2), IPC MCP 87 công cụ, `calyx browser`, SSH, daemon. Xung đột LOCAL_ONLY, mục 11.5.
- **Prowl (2026-10-23)**: CLI `prowl` cho agent, workflow Review Loop/Handoff, theo dõi agent qua SSH, PR/CI GitHub, Sparkle. Xung đột mục 11.5, LOCAL_ONLY, không gọi GitHub.
- **Ouijit (2026-10-23)**: hook vòng đời bóng binary agent trên PATH, CLI `ouijit` và REST cục bộ, sandbox, PR GitHub và Linear. Xung đột mục 11.5, LOCAL_ONLY.
- **Orca v1.4.238 (2026-10-24)**: chọn chat hay terminal khi tạo workspace, chat Rewind, SSH, trình duyệt, điện thoại. Xung đột LOCAL_ONLY, mục 11.5.
- **wmux v4.10.0 (2026-10-24)**: thẻ giới hạn usage với tự tiếp tục/đổi tài khoản, tab trình duyệt, Office plugin, máy ghép đôi yêu cầu khởi chạy agent, remote spawn. Xung đột cấm quota, tự gửi input, LOCAL_ONLY, plugin, mục 11.5.
- **Superset 1.40.0 (2026-10-24)**: plugin, ACP sessions API và CLI, realtime cloud, billing. Xung đột plugin, mục 11.5, LOCAL_ONLY. **Emdash v1.2.9**: GitLab MR, remote. **Baton v0.3.21**: sắp theo chi phí (cấm tiền).
- **Agent Console (2026-10-24)**: hook PreToolUse đi kèm, plugin vào cấu hình OpenCode, Add-ons MCP, Share đẩy branch và trả liên kết PR, "approve all", Jira, kho bí mật. Xung đột mục 11.2, plugin, tự push, cấm preset bỏ xác nhận quyền.
- **DockTerm (2026-10-24)**: bảng usage 5 giờ/7 ngày kèm vạch tốc độ (cấm quota), overlay prompt quyền trên màn hình đầy (hotkey toàn cục), push/pull trong app.
- **Vigil (2026-10-24)**: quản lý viên điều khiển worker qua công cụ MCP spawn/send/kill/report. Xung đột mục 11.5.
- **Cline Kanban** và **Claude Squad**: nút commit, push và PR tự động. Vi phạm "không tự push, không tự merge". Claude Squad còn có auto-accept, vi phạm cấm preset bỏ xác nhận quyền.

## Ghi chú nguồn

- `deck.spacevibe.dev`: lỗi DNS (`getaddrinfo ENOTFOUND`), đọc 2026-10-17, 2026-10-18 và 2026-10-19. Các mục Deck dựa vào repo `mxrsv/spacevibe-deck`, và repo này được gán cho Deck dựa trên mô tả khớp PLAN.md.
- `herdr.dev`, `paseo.sh`: lỗi DNS (`getaddrinfo ENOTFOUND`), đọc 2026-10-19.
- `jinbe/deck` là dự án khác, không dùng.
- Orca, cmux, Superset, workmux, graith, Tortie, agent-deck và herdr đọc được qua trang releases trên GitHub. Ngày trên trang không có năm, năm 2026 suy ra từ dấu thời gian của tài sản (asset) hoặc từ phần chân trang, hoặc từ ngữ cảnh.
- Trang releases của cmux có một bản nightly ghi "15 Feb", mâu thuẫn với các ngày khác, nên không dựa vào ngày trong nightly.
- Trang releases của graith có một bản dev ghi "27 Jul" trong khi tiêu đề ghi 17/10. Không dùng bản dev để xác định ngày.
- Trang releases của herdr: bản pre-release bị bỏ qua. Repo herdr đọc được chưa đối chiếu với trang chính thức.
- Kết quả tìm kiếm chỉ là gợi ý, không dùng làm bằng chứng. Ví dụ: ngày phát hành của graith trong kết quả tìm kiếm không khớp với trang releases. Số sao của herdr (kết quả tìm kiếm) và "#1 Trending" không dùng.
- Số sao GitHub và số liệu của bên thứ ba không dùng. Các số trong demo của Deck (tiền, phần trăm) là dữ liệu mẫu, không dùng.
- Số liệu trong bài so sánh do chính đối thủ viết (ví dụ `superset.sh/compare/*`) không dùng làm bằng chứng.
- Lần hai 2026-10-19: trang releases đọc bằng WebFetch (tóm tắt tự động, có thể lược mục; một số trang bị cắt phần cuối). Vì vậy Orca âm báo/tạo worktree nền và Superset steer ở 1.37.0 chưa tái hiện được và ghi "chưa xác minh lại". Không có lỗi tải trang mới; không thử lại các trang lỗi DNS.
- cmux: trang danh sách releases chỉ hiện nightly. Bản ổn định đọc qua `/releases/latest`.
- Kết quả tìm kiếm về parallel-code, Emdash, FleetCode chỉ dùng để lấy tên; nội dung lấy từ README và releases của repo.
- Lần ba 2026-10-19: trang releases đọc bằng WebFetch. Orca (36.107 ký tự cuối), cmux (9.303) và agent-deck (7.815) bị cắt, phần cuối chưa đọc. Superset steer ở desktop 1.37.0 (8/10) nay đã đọc hai lần: đã xác minh. Orca âm báo và worktree nền vẫn chưa xác minh lại. README của ccmanager và dmux không có số bản; số bản lấy từ trang releases, năm 2026 suy ra từ ngữ cảnh. Không có lỗi tải trang mới; không thử lại các trang lỗi DNS.
- Lần 2026-10-21: trang releases đọc bằng WebFetch. Cắt phần cuối: Orca (19.233 ký tự), cmux `/releases/latest` (9.303), agent-deck (7.819), wmux gốc (38.514); phần cuối chưa đọc. Không có lỗi tải trang mới; không thử lại các trang lỗi DNS. Hai bản tóm tắt README của wmux (fork `AlexG-UltraCamp/wmux` và gốc `openwong2kim/wmux`) khác nhau: cảnh báo lệnh nguy hiểm và hẹn gửi prompt chỉ có ở fork, ghi chưa xác minh. Ngày trên trang releases của Baton và wmux không có năm, năm 2026 suy ra từ ngữ cảnh. Kết quả tìm kiếm chỉ dùng để lấy tên và URL.
- Lần 2026-10-22: trang releases đọc bằng WebFetch, không có lỗi tải trang mới (không DNS, không 403). Cắt phần cuối: Orca (20.225 ký tự), cmux (9.295), agent-deck (7.811), wmux (38.518); ghi chú Orca v1.4.237 và wmux v4.8.0 bị cắt giữa chừng. Ba công cụ mới (Tempest, Yardsort, MonoCode) lấy tên từ `awesome-agent-orchestrators` và kết quả tìm kiếm (chỉ gợi ý), nội dung từ README và releases của repo; README Tempest và MonoCode không hiện bản phát hành, số bản lấy từ trang releases. Số liệu tiết kiệm token của Tempest là của chính dự án, không dùng. Không đọc lại: agentree, FleetCode, dmux, opentree, Orchestrator.inc, Orchestra, Cline Kanban, Claude Squad, Conductor, Paseo. Changelog Claude Code (code.claude.com) đọc 2.1.299–2.1.307, không có ngày.
- Lần 2026-10-23: trang releases đọc bằng WebFetch, không có lỗi tải trang mới (không DNS, không 403). Cắt phần cuối: Orca (20.311 ký tự), cmux (9.293), agent-deck (7.809), wmux (38.120). Ba công cụ mới (Calyx, Prowl, Ouijit) lấy URL từ `awesome-agent-orchestrators` (chỉ gợi ý), nội dung từ README và releases của repo. README của Calyx, Prowl, Ouijit không ghi số bản; số bản và ngày lấy từ trang releases (Ouijit ghi ngày không có năm). Giấy phép Prowl không đọc được. Changelog Claude Code đọc 100.000 ký tự đầu (2.1.309 xuống 2.1.296), không thấy OSC 7501. Trang releases của graith: bản dev ghi "27 Jul" trong khi tiêu đề 2026-10-23, không dùng ngày đó.
- Lần 2026-10-24: trang releases đọc bằng WebFetch, không có lỗi tải trang mới (không DNS, không 403). Cắt phần cuối: Orca (31.219 ký tự), wmux (38.111), Superset (16.219), cmux (9.291), agent-deck (7.805). Ba công cụ mới (Agent Console, DockTerm, Vigil) lấy URL từ `awesome-agent-orchestrators` (chỉ gợi ý), nội dung từ README và releases của repo; không dùng kết quả tìm kiếm. README của DockTerm và Vigil không ghi số bản, số bản từ trang releases. Releases của Agent Console chỉ có số bản. Releases của workmux v0.1.277 không có ghi chú. Ghi chú cli-v1.40.0 của Superset là danh sách cũ lặp lại, không dùng. Không đọc lại changelog Claude Code.
- LES (`~/.les-agents`) không có trên máy chạy lần 2026-10-18 và 2026-10-19 (đường dẫn `/root/.les-agents`).

## Các file theo ngày (mới nhất trước)

- [2026-10-24](./2026-10-24.md): Orca v1.4.238, wmux v4.10.0, Baton v0.3.21, Superset 1.40.0, Emdash v1.2.9, Calyx v0.50.1, workmux v0.1.277 (bản mới); ba công cụ mới đọc từ nguồn chính (Agent Console AGPL-3.0, DockTerm MIT, Vigil GPL-3.0); top 5 thay mục 4 bằng cứng hóa lệnh git chỉ đọc; thêm ý gửi prompt vòng kín (Vigil).
- [2026-10-23](./2026-10-23.md): wmux v4.9.0, Baton v0.3.20 (bản mới); ba công cụ mới đọc từ nguồn chính (Calyx MIT, Prowl giấy phép chưa rõ, Ouijit AGPL-3.0); top 5 thêm mục 5 (diff bỏ qua khoảng trắng); đính chính `worktreePostCreate` đã có.
- [2026-10-22](./2026-10-22.md): Orca v1.4.237, Deck 2.13.0, wmux v4.8.0 (bản mới); ba công cụ mới đọc từ nguồn chính (Tempest, Yardsort GPL-3.0, MonoCode); top 5 có bốn mục mới (xác nhận đóng tab Shell còn lệnh, mở trong editor, CPU/RAM từng tab, chuyển giao kèm metadata); ghi chú Claude Code 2.1.299–2.1.307.
- [2026-10-21](./2026-10-21.md): Orca v1.4.230–235, Deck 2.12.x, Superset 1.39.0, Tortie 0.113.0, graith 0.73.31 (bản mới); ba công cụ mới đọc từ nguồn chính (wmux, Baton, agentree); top 5 viết lại (sao lưu trước khi xóa worktree, tắt thông báo theo tab, dọn worktree mồ côi, chọn hunk, ngủ đông tab).
- [2026-10-19](./2026-10-19.md): lần chạy thứ ba ở cuối file (ccmanager mới, dmux chưa xác minh; không có bản mới của 12 công cụ đã có; Superset steer đã xác minh; kiểm mã: tiêu đề tab an toàn, Cmd+C đúng; thêm ý dán ảnh clipboard; top 5 giữ nguyên, mục 2 thêm nguồn). Lần chạy thứ hai: (parallel-code, Emdash, FleetCode; đính chính Kanban Code có releases, parallel-code có thật, cmux 0.65.2 đã đối chiếu; top 5 mới). Lần đầu: agent-deck v1.16.30 và herdr v0.9.5 (mới, đọc từ nguồn chính), Deck 2.11.0 tín hiệu qua hook, Orca âm báo và worktree nền (v1.4.221–1.4.223), cmux nightly 4/10, Superset steer đính chính về 1.37.0, Kanban Code gom thông báo và dọn worktree mồ côi, Paseo chưa xác minh.
- [2026-10-18](./2026-10-18.md): Orca v1.4.229 và 1.4.227 (dừng lệnh nền), đính chính Kanban Code (Windows), ba công cụ mới đọc từ nguồn chính (workmux, graith, Tortie), danh sách awesome đọc lại.
- [2026-10-17](./2026-10-17.md): Deck 2.11.0, cmux 0.65.2 đã xác minh, Superset 1.38.0 chi tiết, ba công cụ mới (Orchestrator.inc, opentree, Orchestra).
- [2026-10-16](./2026-10-16.md): báo cáo đầu tiên, chuyển từ `docs/competitors.md` sang đây (gồm cả lần 2 cùng ngày).

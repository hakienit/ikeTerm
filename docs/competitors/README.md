# Đối thủ của ikeTerm: chỉ mục

File này là chỉ mục. Mỗi lần chạy ghi chi tiết vào file theo ngày trong thư mục này, từ mới nhất đến cũ nhất (xem cuối file). Không sửa file theo ngày của ngày trước.

Phạm vi: ikeTerm là terminal desktop LOCAL_ONLY, chỉ hỗ trợ Claude Code, không có trình duyệt nhúng, remote/SSH hay cloud sandbox. Đã có, không đề xuất lại: badge trạng thái tab, chỉ báo đang chờ bạn, lưới pane kéo đổi kích thước, nhận xét diff từng dòng gửi cho Claude, một prompt gửi tới N worktree, bảng so sánh worktree, khôi phục phiên, màn hình usage, prompt đã lưu, fan-out prompt tới nhiều agent. Cũng đã có: hỏi xác nhận khi đóng tab Claude đang busy, kéo file vào tab để dán đường dẫn. Đã có từ 2026-10-19 (năm mục top 5 của lần chạy trước, đừng đề xuất lại): sắp tab trong từng worktree theo ưu tiên kèm thời gian ở trạng thái, hàng đợi prompt gửi khi agent rảnh, phím `Cmd+Shift+N` nhảy tới tab đang chờ bạn, nút Dừng giữ tab và phiên (gửi Esc, lệnh nền vẫn chạy), steer (nhắn ngay cho agent đang chạy từ hộp thoại fan-out). Chưa có: giết lệnh nền thật.

Cập nhật lần cuối: 2026-10-19.

## Top 5 ý tưởng

Xếp theo giá trị với người chạy nhiều agent cùng lúc. Chi tiết ở file theo ngày.

1. **Sắp tab và dòng "Cần bạn" theo ưu tiên, kèm thời gian đã ở trạng thái**. Nguồn: workmux, README và releases đọc 2026-10-18 (sắp Chờ bạn, Xong, Đang làm, Cũ; có cột thời gian ở trạng thái). Kanban Code (README đọc 2026-10-16, 2026-10-17 và 2026-10-19) cũng có cột "Chờ". Thêm vào chỉ báo "Cần bạn" đã có (B2). Cần kiểm trước: tín hiệu chờ người có thể trễ (cmux sửa lỗi trễ ở 0.65.2).
2. **Hàng đợi prompt: xếp tin gửi sau, chỉ gửi khi agent rảnh**. Nguồn: agent-deck v1.16.29 (18/10), README và releases đọc 2026-10-19. ikeTerm hiện chỉ gửi ngay hoặc bỏ qua agent busy. Cần kiểm trước: Claude Code có nhận tin khi đang rảnh không, và gợi ý chữ mờ của Claude Code có làm bracketed paste bị dính không (mục này cũng ảnh hưởng đến Hỏi Claude, prompt đã lưu và fan-out).
3. **Nhảy tới agent đang chờ bạn bằng một phím**, kể cả khi agent nằm ở project khác. Nguồn: Tortie 0.112.0 (17/10), README đọc 2026-10-18 (⌘J). Kiểm trước: ikeTerm đã có phím nhảy tới tab đang chờ chưa. Herdr (v0.9.4, 13/10) cũng nhảy tới đúng pane khi bấm thông báo, cùng ý.
4. **Dừng agent mà giữ tab**: kết thúc việc đang chạy, kể cả lệnh nền con. Nguồn: Orca v1.4.227, đọc 2026-10-18. Trang ghi Codex và Grok dừng được lệnh nền và sub-agent. Cần kiểm với Claude Code trước khi làm. ikeTerm hiện chỉ đóng tab.
5. **Nhắn thêm khi agent đang chạy** (steer). Nguồn: Superset desktop **1.37.0 (8/10)**, đọc từ trang releases 2026-10-19. Đính chính: báo cáo trước ghi 1.38.0 (14/10), nhưng bản 1.38.0 không có mục steer. Cần kiểm trước: Claude Code có nhận input giữa lúc đang chạy không, và dán bằng bracketed paste có gửi được không. Hàng đợi (số 2) và steer có thể dùng chung một cơ chế gửi.

Rớt khỏi top 5 lần này (vẫn có giá trị, xem file theo ngày):

- **Giữ máy không ngủ khi có agent đang chạy**. Kanban Code README (đọc 2026-10-16 và 2026-10-17). cmux nightly 4/10 cũng ghi "Mac stays awake while agents are working" (đọc 2026-10-19). Chạy cục bộ: `caffeinate` trên macOS, cần kiểm trên Windows. Ý này có hai nguồn, nhưng chưa thấy trong bản ổn định của cmux.
- Âm báo khi agent hoàn thành, kể cả nhiều agent xong liên tiếp (Orca v1.4.223, đọc 2026-10-19). Dễ làm, nhưng giá trị thấp hơn các mục trên.
- Gom thông báo trùng: bỏ Stop lặp trong 62 giây (Kanban Code README, đọc 2026-10-19). Hợp với B4 và thông báo "xong" đã có.
- Tìm và dọn worktree bị mồ côi (Kanban Code README, đọc 2026-10-19). Cần xác nhận trước khi xóa.
- Copy file không theo git (như `.env`) vào worktree mới bằng `.worktreeinclude` (agent-deck README, đọc 2026-10-19). Bổ sung cho `worktreePostCreate`.
- Chip trạng thái dev server cho từng worktree (Deck 2.9.0, 10/10). Vẫn đúng.
- Daemon giữ PTY để phiên sống khi đóng app (graith, README đọc 2026-10-18). Lớn, liên quan C2. Cần quyết định trước khi làm.

## Bảng các công cụ đã thấy

Trạng thái:

- **còn hoạt động**: có bản phát hành hoặc ghi chú trong vài tuần gần đây.
- **chưa xác minh**: chỉ đọc được README hoặc chỉ có nguồn bên thứ ba, chưa thấy ngày phát hành, hoặc chưa đối chiếu được với nguồn chính.
- **đã ngừng**: nguồn chính cho biết ngừng hoặc không còn bản mới. Không kiểm lại.

| Công cụ | Trạng thái | Nguồn chính | Ghi chú |
|---|---|---|---|
| Orca (`stablyai/orca`) | còn hoạt động (v1.4.229, 17/10) | https://github.com/stablyai/orca/releases | Automations, chat native, mobile, Jira/GitHub Projects: xung đột. Âm báo, thông báo theo máy, tạo worktree nền (v1.4.221–1.4.223) |
| Deck (SpaceVibe) | còn hoạt động (2.11.0, 16/10, từ repo) | https://github.com/mxrsv/spacevibe-deck/releases | `deck.spacevibe.dev`: lỗi DNS (17/10, 18/10, 19/10). Giấy phép MIT. Analytics và tín hiệu qua hook: xung đột |
| cmux (`manaflow-ai/cmux`) | còn hoạt động (0.65.2, 16/10, đọc ở 2026-10-18). Lần 19/10 chỉ đọc được nightly 4/10 | https://github.com/manaflow-ai/cmux/releases | `cmux.com` không thử. Nightly: máy không ngủ khi agent làm việc, hàng đợi có steer |
| Superset (`superset-sh/superset`) | còn hoạt động (desktop 1.38.0, 14/10; canary 19/10 không ghi chú) | https://github.com/superset-sh/superset/releases | `superset.sh` không thử. Steer ở desktop 1.37.0 (8/10). Phần lớn là cloud, mobile, PR |
| Kanban Code (`langwatch/kanban-code`) | chưa xác minh ngày (README đọc 2026-10-19, không có bản phát hành). Có Windows (Tauri 2) | https://github.com/langwatch/kanban-code | Chỉ Claude Code được liệt kê. Apache-2.0. Gom thông báo, dọn worktree mồ côi |
| agent-deck (`asheshgoplani/agent-deck`) | còn hoạt động (v1.16.30, 18/10). Mới 2026-10-19 | https://github.com/asheshgoplani/agent-deck/releases | MIT. Go, tmux. Hàng đợi tin gửi khi rảnh, `.worktreeinclude`. Thông báo Telegram/Slack/trình duyệt: xung đột |
| workmux (`raine/workmux`) | còn hoạt động (v0.1.276, 14/10) | https://github.com/raine/workmux/releases | MIT. macOS và Linux. Dashboard theo ưu tiên trạng thái. Mới 2026-10-18 |
| herdr (`ogulcancelik/herdr`) | còn hoạt động (v0.9.5, 14/10). Mới 2026-10-19 | https://github.com/ogulcancelik/herdr/releases | Apache-2.0. Binary Rust. **Chưa đối chiếu được với herdr.dev (lỗi DNS)**: repo chọn từ kết quả tìm kiếm |
| graith (`d0ugal/graith`) | còn hoạt động (v0.73.30, 16/10) | https://github.com/d0ugal/graith/releases | MIT. Daemon giữ PTY. Mới 2026-10-18 |
| Tortie (`gregce/tortie`) | còn hoạt động (0.112.0, 17/10) | https://github.com/gregce/tortie/releases | Apache-2.0. Chỉ macOS (Apple silicon). iPhone qua Tailscale: xung đột. Mới 2026-10-18 |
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
| Trong danh sách, chưa đọc nguồn chính: Vigil, octomux, Calyx, tuios, Rove, Ouijit, Prowl, parallel-code, termany, và các mục khác | chưa xác minh | xem danh sách ở trên | Chưa đọc. `parallel-code`: tìm kiếm không ra dự án nào tên này (19/10) |
| FleetCode (`built-by-as/FleetCode`), ChatML (`chatml/chatml`) | chưa xác minh | không có nguồn chính | Chỉ thấy trong kết quả tìm kiếm, 2026-10-18 |

Không có công cụ nào được đánh dấu ngừng trong lần chạy 2026-10-19.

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
- LES (`~/.les-agents`) không có trên máy chạy lần 2026-10-18 và 2026-10-19 (đường dẫn `/root/.les-agents`).

## Các file theo ngày (mới nhất trước)

- [2026-10-19](./2026-10-19.md): agent-deck v1.16.30 và herdr v0.9.5 (mới, đọc từ nguồn chính), Deck 2.11.0 tín hiệu qua hook, Orca âm báo và worktree nền (v1.4.221–1.4.223), cmux nightly 4/10, Superset steer đính chính về 1.37.0, Kanban Code gom thông báo và dọn worktree mồ côi, Paseo chưa xác minh.
- [2026-10-18](./2026-10-18.md): Orca v1.4.229 và 1.4.227 (dừng lệnh nền), đính chính Kanban Code (Windows), ba công cụ mới đọc từ nguồn chính (workmux, graith, Tortie), danh sách awesome đọc lại.
- [2026-10-17](./2026-10-17.md): Deck 2.11.0, cmux 0.65.2 đã xác minh, Superset 1.38.0 chi tiết, ba công cụ mới (Orchestrator.inc, opentree, Orchestra).
- [2026-10-16](./2026-10-16.md): báo cáo đầu tiên, chuyển từ `docs/competitors.md` sang đây (gồm cả lần 2 cùng ngày).

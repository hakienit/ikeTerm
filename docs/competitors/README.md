# Đối thủ của ikeTerm: chỉ mục

File này là chỉ mục. Mỗi lần chạy ghi chi tiết vào file theo ngày trong thư mục này, từ mới nhất đến cũ nhất (xem cuối file). Không sửa file theo ngày của ngày trước.

Phạm vi: ikeTerm là terminal desktop LOCAL_ONLY, chỉ hỗ trợ Claude Code, không có trình duyệt nhúng, remote/SSH hay cloud sandbox. Đã có, không đề xuất lại: badge trạng thái tab, chỉ báo đang chờ bạn, lưới pane kéo đổi kích thước, nhận xét diff từng dòng gửi cho Claude, một prompt gửi tới N worktree, bảng so sánh worktree, khôi phục phiên, màn hình usage, prompt đã lưu, fan-out prompt tới nhiều agent.

Cập nhật lần cuối: 2026-10-17.

## Top 5 ý tưởng

Xếp theo giá trị với người chạy nhiều agent cùng lúc. Chi tiết ở file theo ngày.

1. **Thời gian đã chờ trên dòng tab** ("chờ 12 phút"). Nguồn: opentree README, đọc 2026-10-17. Thêm vào chỉ báo "Cần bạn" đã có (B2), để biết agent nào đã chờ lâu nhất. Cần kiểm trước: tín hiệu chờ người có thể trễ (cmux đã sửa lỗi trễ ở 0.65.2).
2. **Dừng agent mà giữ tab**: kết thúc tiến trình của Claude, kể cả lệnh nền con. Nguồn: Orca v1.4.220, đọc 2026-10-16. Hôm nay trang releases của Orca chỉ còn ghi "sửa lỗi dừng chat native", nên cần kiểm lại trước khi làm. ikeTerm hiện chỉ đóng tab.
3. **Nhắn thêm khi agent đang chạy** (steer). Nguồn: Superset desktop 1.37.0 (08/10), đọc từ trang releases 2026-10-16. Cần kiểm trước: Claude Code có nhận input giữa lúc đang chạy không, và dán bằng bracketed paste có gửi được không.
4. **Giữ máy không ngủ khi có agent đang chạy**. Nguồn: Kanban Code README, đọc 2026-10-16 và 2026-10-17. Chạy cục bộ: `caffeinate` trên macOS, cần kiểm trên Windows.
5. **Chip trạng thái dev server cho từng worktree, có nút chạy và dừng**. Nguồn: Deck 2.9.0 (10/10), đọc từ repo `mxrsv/spacevibe-deck` trên GitHub. Chưa rõ cách Deck phát hiện cổng nên chưa xử lý xung đột cổng.

Đã rớt khỏi top 5: dán ảnh chụp màn hình vào tab Claude (Orca), vì giá trị vừa phải. Xử lý xung đột cổng (Vibe Kanban) và checkpoint scrollback (cmux) vẫn **chưa xác minh**.

Ý tưởng cần quyết định trước khi làm (không đưa vào top 5):

- Tự tiếp tục khi hết giới hạn (cmux 0.65.2, đã xác minh). Tự gửi input khi không có người, mâu thuẫn với "không tự chạy lệnh".
- Trạng thái agent của Deck cho cả Claude Code, và agent chạy lồng không làm lệch tab (Deck 2.11.0, đã xác minh từ trang releases). Đây là manh mối cho spike B1: cần tìm cơ chế của họ.
- Daemon nền giữ PTY sống khi đóng app (Orchestra, mã đóng). Liên quan C2. Lớn, để sau.
- Fork session, tìm session bằng BM25 (Kanban Code README).

## Bảng các công cụ đã thấy

Trạng thái:

- **còn hoạt động**: có bản phát hành hoặc ghi chú trong vài tuần gần đây.
- **chưa xác minh**: chỉ đọc được README hoặc chỉ có nguồn bên thứ ba, chưa thấy ngày phát hành.
- **đã ngừng**: nguồn chính cho biết ngừng hoặc không còn bản mới. Không kiểm lại.

| Công cụ | Trạng thái | Nguồn chính | Ghi chú |
|---|---|---|---|
| Orca (`stablyai/orca`) | còn hoạt động (v1.4.227, 16/10) | https://github.com/stablyai/orca/releases | Có mục remote, mobile, quota: xung đột |
| Deck (SpaceVibe) | còn hoạt động (2.11.0, 16/10, từ repo) | https://github.com/mxrsv/spacevibe-deck/releases | Trang chính `deck.spacevibe.dev`: lỗi DNS (17/10). Giấy phép MIT. Analytics không tắt được: xung đột |
| cmux (`manaflow-ai/cmux`) | còn hoạt động (0.65.2, 16/10) | https://github.com/manaflow-ai/cmux/releases | `cmux.com` không thử lại. Ghi chú 0.65.2 bị cắt |
| Superset (`superset-sh/superset`) | còn hoạt động (desktop 1.38.0, 14/10; canary 17/10) | https://github.com/superset-sh/superset/releases | `superset.sh` không thử lại. Phần lớn là cloud, mobile, PR |
| Kanban Code (`langwatch/kanban-code`) | chưa xác minh (README, không có bản phát hành) | https://github.com/langwatch/kanban-code | Chỉ Claude Code được liệt kê. Apache-2.0 |
| Orchestrator.inc (`AgentWrapper/agent-orchestrator`) | chưa xác minh (README, không có ngày) | https://github.com/AgentWrapper/agent-orchestrator | Mới 2026-10-17. Apache-2.0. Có Claude Code trong danh sách |
| opentree (`axelgar/opentree`) | chưa xác minh (README, không có ngày) | https://github.com/axelgar/opentree | Mới 2026-10-17. MIT. Không nêu Windows |
| Orchestra (`humanunsupervised/orchestra`) | chưa xác minh (README) | https://github.com/humanunsupervised/orchestra | Mới 2026-10-17. Mã đóng, không copy |
| Cline Kanban (`cline/kanban`) | chưa xác minh (không kiểm lại lần này) | https://github.com/cline/kanban | Đọc 2026-10-16 |
| Claude Squad (`smtg-ai/claude-squad`) | chưa xác minh (không kiểm lại lần này) | https://github.com/smtg-ai/claude-squad | Đọc 2026-10-16. AGPL-3.0 |
| Conductor | chưa xác minh (không kiểm lại lần này) | https://www.conductor.build | Trang ngắn, không có mã công khai |
| Vibe Kanban (`BloopAI/vibe-kanban`) | **đã ngừng** (v0.1.44, 24/04) | https://github.com/BloopAI/vibe-kanban/releases | Không kiểm lại |
| Crystal | **đã ngừng** (nguồn bên thứ ba) | không có nguồn chính | Không kiểm lại |
| Nimbalyst | chưa xác minh | không có nguồn chính | Nguồn bên thứ ba mâu thuẫn về giấy phép |
| Warp | chưa xác minh | không có nguồn chính | Không dựa vào để quyết định |
| BridgeMind | chưa xác minh | https://www.bridgemind.ai/ | Nguồn mâu thuẫn về cloud và giá |
| Danh sách `andyrewlee/awesome-agent-orchestrators` | danh sách, không phải công cụ | https://github.com/andyrewlee/awesome-agent-orchestrators | Có khoảng 100 công cụ, chỉ một số được đọc |
| Chỉ thấy trong danh sách: agent-deck, herdr, termany, Vigil, octomux, Calyx, tuios, Rove, và các mục khác | chưa xác minh | xem danh sách ở trên | Chưa đọc |

## Xung đột với LOCAL_ONLY hoặc quyết định trong PLAN.md

Không đưa vào top 5. Chỉ ghi nhận:

- **Deck**: analytics bên thứ nhất không tắt được, kiểm tra cập nhật, gửi dữ liệu dùng (README 2026-10-17). Xung đột LOCAL_ONLY và "app không tự gọi mạng".
- **Deck 2.11.0**: hiện quota còn lại theo từng giới hạn, và usage tính chi tiêu theo project (releases 2026-10-17). Xung đột cấm hiện quota và cấm hiện tiền.
- **Orca**: SSH host, managed server, Mobile Android, tải nội dung từ máy bàn qua mạng; hiện quota Claude, OpenCode, Codex; đổi thư mục tài khoản Claude (v1.4.227). Xung đột LOCAL_ONLY, mục "SSH, app mobile", cấm hiện quota.
- **cmux**: SSH host và trạng thái agent trên ssh-tmux, tách terminal cloud, cloud tunnel, remote daemon (bản rc 17/09, đã xác minh). Xung đột LOCAL_ONLY. **Tự tiếp tục khi hết giới hạn** (0.65.2, đã xác minh): tự gửi input, cần quyết định.
- **Superset**: cloud workspace, relay, mobile, iPad, SSH host, plugin (Neon, PostHog, Stripe, Vercel, Linear), review PR. Xung đột LOCAL_ONLY, plugin, không gọi GitHub.
- **Kanban Code**: gọi GitHub qua `gh`, Pushover, boxd cloud, SSH với Mutagen. Xung đột LOCAL_ONLY.
- **Orchestrator.inc**: gửi lại yêu cầu sửa và lỗi CI qua GitHub, telemetry bật mặc định. Xung đột không gọi GitHub và không tự gọi mạng.
- **opentree**: dùng `gh`, tự tải adapter Claude khoảng 340 MB và chạy code, hiện chi phí mỗi dòng. Xung đột LOCAL_ONLY, không gọi GitHub, cấm hiện tiền.
- **Orchestra**: MCP server, HTTP API trên localhost có token, CLI JSON. Xung đột mục 11.5 (máy chủ MCP và socket điều khiển).
- **Cline Kanban** và **Claude Squad**: nút commit, push và PR tự động. Vi phạm "không tự push, không tự merge". Claude Squad còn có auto-accept, vi phạm cấm preset bỏ xác nhận quyền.

## Ghi chú nguồn

- `deck.spacevibe.dev`: lỗi DNS (`getaddrinfo ENOTFOUND`) đọc 2026-10-17. Lần trước là 403 từ proxy. Các mục Deck dựa vào repo `mxrsv/spacevibe-deck`, và repo này được gán cho Deck dựa trên mô tả khớp PLAN.md.
- `jinbe/deck` là dự án khác, không dùng.
- Orca, cmux và Superset đọc được qua trang releases trên GitHub. Ngày trên trang không có năm, năm 2026 suy ra từ dấu thời gian của tài sản (asset).
- Trang releases của cmux có một bản nightly ghi "15 Feb", mâu thuẫn với các ngày khác, nên không dựa vào ngày trong nightly.
- Số sao GitHub và số liệu của bên thứ ba không dùng. Các số trong demo của Deck (tiền, phần trăm) là dữ liệu mẫu, không dùng.
- Số liệu trong bài so sánh do chính đối thủ viết (ví dụ `superset.sh/compare/*`) không dùng làm bằng chứng.

## Các file theo ngày (mới nhất trước)

- [2026-10-17](./2026-10-17.md): Deck 2.11.0, cmux 0.65.2 đã xác minh, Superset 1.38.0 chi tiết, ba công cụ mới (Orchestrator.inc, opentree, Orchestra).
- [2026-10-16](./2026-10-16.md): báo cáo đầu tiên, chuyển từ `docs/competitors.md` sang đây (gồm cả lần 2 cùng ngày).

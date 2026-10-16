# Đối thủ của ikeTerm

File này ghi lại những gì đối thủ đã ship, theo từng lần chạy. Mỗi lần chạy thêm một mục ngày mới ở cuối. Không sửa mục cũ.

Phạm vi: ikeTerm là terminal desktop LOCAL_ONLY, chỉ hỗ trợ Claude Code, không có trình duyệt nhúng, remote/SSH hay cloud sandbox. Các tính năng đã có, không đề xuất lại: badge trạng thái tab, chỉ báo đang chờ bạn, lưới pane kéo đổi kích thước, nhận xét diff từng dòng gửi cho Claude, một prompt gửi tới N worktree, bảng so sánh worktree, khôi phục phiên, màn hình usage, prompt đã lưu, fan-out prompt tới nhiều agent.

## Danh sách ưu tiên (top 5)

Xếp theo giá trị với người chạy nhiều agent cùng lúc. Chi tiết ở mục 2026-10-16.

1. **Nút Dừng agent, kết thúc cả process và lệnh nền con** (Orca v1.4.220). Nguồn đã đọc. ikeTerm hiện chỉ đóng tab, không có cách dừng agent mà giữ tab.
2. **Giữ máy không ngủ khi có agent đang chạy** (Kanban Code, README). Nguồn đã đọc. Chạy cục bộ, không cần mạng. Chạy qua `caffeinate` trên macOS, kiểm tra thêm trên Windows.
3. **Lưu checkpoint scrollback và tự tiếp tục khi agent dừng do lỗi tạm thời** (cmux 0.65.0). **Chưa xác minh**: chỉ có đoạn tóm tắt từ kết quả tìm kiếm, không đọc được trang chính thức.
4. **Xử lý xung đột cổng dev server giữa các worktree** (Vibe Kanban). **Chưa xác minh**: chỉ có nguồn tổng hợp bên thứ ba. Khớp với mục "task runner" ở PLAN.md 3.2 số 9.
5. **Dán ảnh chụp màn hình vào tab Claude** (Orca v1.4.220). Nguồn đã đọc. Giá trị vừa phải. Ảnh đi qua đường dẫn file cục bộ, không gửi đi đâu.

## Ghi chú nguồn

- Ba trang chính thức không đọc được trong lần chạy này: `deck.spacevibe.dev`, `cmux.com`, `superset.sh`. Proxy egress trả 403 cho các kết nối này (theo `/__agentproxy/status`, 2026-10-16). Không đi đường vòng qua proxy. Mọi thứ về Deck, cmux, Superset trong file này là **chưa xác minh** nếu không ghi khác.
- `jinbe/deck` trên GitHub là một dự án khác, không phải Deck của SpaceVibe. Không gộp hai bên.
- Orca đọc được qua `github.com/stablyai/orca/releases`.
- Không có mục trước để so sánh. Mục này là lần ghi đầu tiên, nên "vừa ship" nghĩa là các bản phát hành gần đây nhất đọc được tại thời điểm chạy.

## Xung đột với LOCAL_ONLY hoặc quyết định trong PLAN.md

Không đưa vào danh sách ưu tiên, chỉ ghi nhận:

- **Orca**: SSH host, managed server, `orca serve`, app điện thoại Android, ghép đôi thiết bị, tải nội dung từ máy bàn qua mạng (v1.4.220 đến v1.4.224, Mobile 0.0.52 và 0.0.55). Xung đột LOCAL_ONLY và mục "SSH, app mobile" đã bị loại.
- **Orca**: tích hợp Linear, Jira, GitHub Projects, GitLab (v1.4.222, v1.4.223). Xung đột LOCAL_ONLY và mục GitHub/Linear đã bị loại.
- **Orca**: menu usage hiện số credit của Claude, OpenCode, Codex (v1.4.222). Xung đột quyết định "không hiện quota" trong PLAN.md. Kiểm tra usage của Orca gọi nhà cung cấp (Cursor, v1.4.220).
- **Kanban Code**: gọi GitHub qua `gh`, Pushover, boxd cloud, SSH với Mutagen (README). Xung đột LOCAL_ONLY.
- **cmux 0.65.0** (chưa xác minh): SSH host và chuyển phiên Claude giữa Mac và máy remote. Xung đột LOCAL_ONLY.
- **Superset** (chưa xác minh): bản này có thể cloud. Chưa đọc được tài liệu chính thức để xác định.

## 2026-10-16

### Orca (`stablyai/orca`)

Nguồn: https://github.com/stablyai/orca/releases, đọc 2026-10-16. Các ngày là ngày phát hành trên trang, trong năm 2026.

| Tính năng | Bản / ngày | Khớp ikeTerm? |
|---|---|---|
| Stop kết thúc process Claude, kể cả lệnh nền và subagent. Stop bị từ chối thì kết thúc process Codex | v1.4.220, 2026-10-04 | **Có, ưu tiên cao.** ikeTerm chỉ đóng tab. Kiểm cơ chế Esc hay kill process group trước khi làm |
| Chụp màn hình trên Mac thả vào terminal Claude cục bộ | v1.4.220, 2026-10-04 | Có, ưu tiên vừa. Dùng luồng kéo thả file hiện có |
| Mỗi chat Claude/Codex có chế độ quyền riêng | v1.4.227, 2026-10-16 | Thận trọng. Chỉ đáng nếu là chọn chế độ hỏi, không phải preset bỏ xác nhận quyền (PLAN.md cấm) |
| Tắt thông báo desktop theo từng máy | v1.4.221, 2026-10-05 | Ít giá trị, ikeTerm mới có thông báo khi xong |
| Thông báo macOS tự xóa khỏi Notification Center | v1.4.227, 2026-10-16 | Ít |
| Xóa worktree an toàn hơn | v1.4.227, 2026-10-16 | Đã có (chặn khi dirty hoặc chưa push) |
| Resume phiên terminal sang chat native | v1.4.227, 2026-10-16 | Không, ikeTerm không có chế độ chat |
| Sửa lỗi bảo mật: file credential đọc được bởi người dùng khác | v1.4.221, 2026-10-05 | Bài học, không phải tính năng. `usage.json` đã quyền 600 |

Phần remote, mobile, cloud, usage: xem mục xung đột ở trên.

### Kanban Code (`langwatch/kanban-code`)

Nguồn: https://github.com/langwatch/kanban-code, đọc 2026-10-16. Apache 2.0. macOS và Windows (Windows dùng Tauri). Chỉ Claude Code được mô tả là hỗ trợ.

| Tính năng | Ngày | Khớp ikeTerm? |
|---|---|---|
| Giữ máy không ngủ khi agent chạy (tích hợp Amphetamine) | README, không có ngày | **Có, ưu tiên cao.** Chạy cục bộ. Dùng `caffeinate` trên macOS |
| Bảng kanban sáu cột, thẻ chuyển cột theo hoạt động của Claude | README | Trùng badge trạng thái đã có. Không ưu tiên |
| Thẻ liên kết session, worktree, tmux và PR | README | Liên kết PR cần gọi GitHub: xung đột LOCAL_ONLY |
| Thông báo đẩy qua Pushover | README | Xung đột LOCAL_ONLY |

Bản phát hành mới nhất: **chưa xác minh**. Trang releases không hiện bản nào.

### Vibe Kanban (`BloopAI/vibe-kanban`)

Nguồn: https://github.com/BloopAI/vibe-kanban/releases, đọc 2026-10-16.

- **Đã ngừng phát triển có kiểm chứng**: v0.1.42 (2026-04-10) báo bloop, công ty đứng sau, đang đóng cửa. v0.1.44 (2026-04-24) chuyển các route dự án sang trang chỉ xuất dữ liệu. Không còn bản mới hơn.
- Điểm cần giữ: cổng dev server giữa worktree. **Chưa xác minh**, chỉ có nguồn tổng hợp bên thứ ba.
- Server MCP để agent tự quản bảng: **cần quyết định**. PLAN.md cấm plugin system, nên mục này cần cân nhắc.

### Đối thủ mới tìm thấy, chưa đọc

Chỉ có đoạn tóm tắt từ kết quả tìm kiếm. **Chưa xác minh** tất cả:

- Cline Kanban: chạy nhiều agent CLI song song trên một repo git, web app cục bộ.
- Claude Squad: giao diện terminal dùng tmux và git worktree.
- Conductor: app macOS, chạy Claude Code và Codex song song mỗi agent một worktree. Không mã nguồn mở.

### Deck (`deck.spacevibe.dev`)

Không đọc được trang chính thức (proxy 403). Không có tính năng mới ghi nhận lần này. Các điểm đã có trong PLAN.md (ước tính chi phí API, sidebar, phím tắt) là từ lần trước.

### cmux

Không đọc được `cmux.com` (proxy 403). Đoạn tóm tắt từ kết quả tìm kiếm, **chưa xác minh**:

- **0.65.0** (2026-10-05 theo tóm tắt): agent Claude Code trên SSH host hiện trạng thái trên sidebar (vi phạm LOCAL_ONLY); chuyển phiên đã dừng giữa Mac và máy remote (vi phạm LOCAL_ONLY); gõ phím dự đoán cho terminal remote (vi phạm LOCAL_ONLY); **checkpoint scrollback và khôi phục phiên Claude sau crash**, khớp với khôi phục phiên đã có nhưng cần thêm scrollback (ưu tiên 3 ở trên); **tự gửi "tiếp tục" khi agent dừng do lỗi tạm thời** như quá tải model hay rớt kết nối (cần cân nhắc vì có thể gửi input không mong muốn); mở Claude Code Teams trong tab mới.

### Superset (`superset-sh/superset`)

Không đọc được `superset.sh` (proxy 403). Đoạn tóm tắt từ kết quả tìm kiếm, **chưa xác minh**:

- Changelog 2026-08-02 (theo tóm tắt): ghim workspace và thao tác hàng loạt; skill điều phối để một agent chính chạy công việc song song qua Superset CLI (gần với fan-out đã có); thêm agent Grok và Kimi Code; sidebar hiện chip trạng thái agent đang chạy.
- Giấy phép "Elastic License 2.0" chỉ là nguồn bên thứ ba. **Chưa xác minh.**

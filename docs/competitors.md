# Đối thủ của ikeTerm

File này ghi lại những gì đối thủ đã ship, theo từng lần chạy. Mỗi lần chạy thêm một mục ngày mới ở cuối. Không sửa mục cũ.

Phạm vi: ikeTerm là terminal desktop LOCAL_ONLY, chỉ hỗ trợ Claude Code, không có trình duyệt nhúng, remote/SSH hay cloud sandbox. Các tính năng đã có, không đề xuất lại: badge trạng thái tab, chỉ báo đang chờ bạn, lưới pane kéo đổi kích thước, nhận xét diff từng dòng gửi cho Claude, một prompt gửi tới N worktree, bảng so sánh worktree, khôi phục phiên, màn hình usage, prompt đã lưu, fan-out prompt tới nhiều agent.

## Danh sách ưu tiên (top 5)

Xếp theo giá trị với người chạy nhiều agent cùng lúc. Chi tiết ở các mục theo ngày. Cập nhật lần 2 (2026-10-16): đổi thứ tự theo nguồn mới đọc được.

1. **Nút Dừng agent, kết thúc cả process và lệnh nền con** (Orca v1.4.220). Nguồn đã đọc, vẫn đúng ở v1.4.227. ikeTerm hiện chỉ đóng tab, không có cách dừng agent mà giữ tab.
2. **Giữ máy không ngủ khi có agent đang chạy** (Kanban Code, README). Nguồn đã đọc. Chạy cục bộ, không cần mạng. Chạy qua `caffeinate` trên macOS, kiểm tra thêm trên Windows.
3. **Nhắn thêm vào agent đang chạy (steer)** (Superset v1.37.0, 2026-10-08). Nguồn đã đọc từ trang releases. ikeTerm chưa có. Cần kiểm trước: Claude Code có nhận input giữa lúc đang làm việc không, và dán bằng bracketed paste có hoạt động không.
4. **Chip trạng thái dev server cho từng worktree, có nút chạy và dừng** (Deck 2.9.0, 2026-10-10). Nguồn đã đọc từ repo `mxrsv/spacevibe-deck` (không phải trang chính thức). Nhiều worktree thì mỗi cái thường có một dev server. Chưa đụng tới phần cổng, nên không trùng xung đột cổng.
5. **Dán ảnh chụp màn hình vào tab Claude** (Orca v1.4.220). Nguồn đã đọc. Giá trị vừa phải. Ảnh đi qua đường dẫn file cục bộ, không gửi đi đâu.

Đã rớt khỏi top 5: xử lý xung đột cổng dev server (Vibe Kanban) và checkpoint scrollback (cmux). Cả hai vẫn **chưa xác minh**. Checkpoint scrollback thì trang releases cmux không có mục đó trong phần đã đọc.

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

## 2026-10-16 (lần 2, cùng ngày)

Lần này đọc lại trang releases và README trên GitHub. Ngày là ngày trên trang, năm 2026 suy ra từ asset. Mục này chỉ ghi phần mới hoặc đổi trạng thái so với mục trên.

### Nâng cấp trạng thái nguồn

- **Deck**: trang chính `deck.spacevibe.dev` lần này báo `getaddrinfo ENOTFOUND` (không phải 403 như lần trước). Không đọc được. Repo công khai `https://github.com/mxrsv/spacevibe-deck/releases` đọc được (tìm qua kết quả tìm kiếm, nội dung khớp với mô tả Deck trong PLAN.md: terminal, agent, Quick Launch, Usage). Giấy phép repo không nêu. Từ đây, các tính năng Deck dưới đây là **xác minh từ releases**, không từ trang chính thức.
- **Kanban Code**: README đã đọc (https://github.com/langwatch/kanban-code). Các tính năng đã ghi ở mục trước giờ là xác minh. Bản mới nhất vẫn **chưa xác minh**: README không có số bản.
- **cmux**: trang releases đọc được (https://github.com/manaflow-ai/cmux/releases). Bản mới nhất là **0.65.2 (16/10)**. Các ý "0.65.0" trong mục trước (SSH, checkpoint, tự tiếp tục) vẫn **chưa xác minh** vì không thấy trong phần trang đã đọc. Trang có một dòng nightly "15 Feb" mâu thuẫn với ngày khác, nên các ngày không đáng tin tuyệt đối.
- **Superset**: trang releases đọc được (https://github.com/superset-sh/superset/releases), từ 02/10 đến 16/10. Mục "changelog 2026-08-02" trong mục trước vẫn **chưa xác minh** vì không thấy trong trang.
- Chưa thử lại `cmux.com` và `superset.sh` trong lần này.

### Deck (repo `mxrsv/spacevibe-deck`, releases 23/09 đến 11/10, bản 2.1.0 đến 2.10.0)

| Tính năng | Bản / ngày | Khớp ikeTerm? |
|---|---|---|
| Phiên không tự khôi phục nữa, hiện dòng "Reopen" để người dùng bấm mở | 2.2.0, 03/10 | **Có, ý tưởng.** ikeTerm tự chạy `claude --resume` cho mọi tab Claude khi mở app. Cân nhắc cho tắt, hoặc hỏi trước khi resume nhiều tab (tốn token và bất ngờ) |
| Quick Launch chọn project và branch ngay trong launcher | 2.7.0, 08/10 | Có, vừa. Launcher hiện chọn repo, thêm chọn worktree/branch |
| Thử lại phát hiện agent khi khởi động chậm | 2.6.0, 07/10 | Có, vừa. Bài học: trạng thái có thể sai khi máy chậm |
| Ẩn space thì chỉ vẽ lại một lần khi chuyển về | 2.5.0, 05/10 | Có, nhỏ. Giảm xử lý khi có nhiều tab ẩn trong lưới pane |
| Chip dev server trên macOS: trạng thái, nút chạy và dừng | 2.9.0, 10/10 | **Có, ưu tiên cao** (đã đưa vào top 5). Cần quyết định vì nằm ngoài plan |
| Explorer có tab Changes; tab Changes là git changes | 2.9.0, 10/10 | Trùng panel Thay đổi đã làm |
| Thanh nhắc các agent cần bạn; đếm agent trên từng project | 2.6.0, 2.2.0 | Trùng chỉ báo chờ bạn và "N agent đang chạy" đã có |
| Agent đang chạy có spinner trên logo; sidebar dạng cây project → checkout → agent | 2.9.0, 2.7.0 | Trùng badge và cây đã làm |
| Usage ưu tiên "chi phí ước tính" bằng tiền | 2.5.0, 2.2.0 | **Xung đột PLAN** (cấm hiện tiền). Không làm |
| Cài agent còn thiếu từ app, thu gọn sidebar còn cột avatar | 2.10.0, 2.7.0 | Ít giá trị. Không làm |

### Orca (phần chưa ghi ở mục trước: v1.4.223 và v1.4.224)

| Tính năng | Bản / ngày | Khớp ikeTerm? |
|---|---|---|
| Chat đặt tên theo tin nhắn đầu, báo khi cần phê duyệt | 1.4.223, 08/10 | Trùng chỉ báo chờ và tên session đã có. Không làm |
| Automation đặt model và effort theo từng lần chạy | 1.4.224, 10/10 | Không khớp: ikeTerm không có automation. Ghi nhận |

Không có bản Orca nào mới hơn 1.4.227 (16/10) ngoài Mobile Android 0.0.55 (13/10). Mobile nằm trong mục xung đột.

### Superset (CLI và desktop v1.34.0 đến v1.38.0, 02/10 đến 14/10)

| Tính năng | Bản / ngày | Khớp ikeTerm? |
|---|---|---|
| Nhắn thêm khi agent đang chạy (Cmd+Enter "steer"); ảnh đính kèm trong chat | Desktop 1.37.0, 08/10 | **Có, ưu tiên cao** (đã đưa vào top 5). Xem kiểm tra ở top 5 |
| Khôi phục workspace đã xóa hoặc đã merge; trước đó lưu trữ thay vì xóa | Desktop 1.36.0, 06/10; 1.34.0, 02/10 | Có, vừa. Lưu trữ worktree thay vì xóa hẳn, kiểm tra xong mới xóa. Chỉ local |
| CLI: `agent wait`, `snapshot`, `panes`, `raw keys` để script điều khiển agent | CLI 1.38.0, 14/10 | Ý tưởng có. PLAN đặt CLI ngoài phạm vi (mục Orca CLI). **Cần quyết định** |
| Chuyển workspace nhanh bằng Cmd+; | Desktop 1.37.0, 08/10 | Trùng Cmd+J đã có |
| Cloud workspace (ngủ, lưu trữ), relay, mobile, iPad, SSH và attach host, plugin Neon, PostHog, Stripe, Vercel, Linear | nhiều bản, 02/10 đến 14/10 | **Xung đột LOCAL_ONLY** (cloud, relay, SSH, mobile) và plugin. Không làm |

### Cline Kanban (`cline/kanban`, README đã đọc)

Nguồn: https://github.com/cline/kanban, đọc 2026-10-16. Apache-2.0. Chạy cục bộ trên web app. README nói "CLI agents" chung, không nêu Claude Code: **chưa xác minh hỗ trợ Claude Code**. Bản mới nhất chưa xác minh (trang không hiện release).

| Tính năng | Ngày | Khớp ikeTerm? |
|---|---|---|
| Symlink file gitignore (như `node_modules`) vào worktree mới để khỏi cài lại | README | **Có, dễ làm.** Ghi nhận cho phần tạo worktree |
| Liên kết thẻ: xong thẻ A thì chạy thẻ B | README | Có, vừa. Chỉ làm chuỗi có điều kiện rõ ràng, không chạy nối tiếp không giám sát |
| Tin nhắn hoặc tool gần nhất hiện trên mỗi thẻ | README | Trùng dòng tóm tắt sidebar đã có trong plan. Không làm thêm |
| Nút Commit và Open PR, auto-commit và auto-PR | README | **Xung đột** quyết định "không tự push, không tự merge" |
| Nhận xét dòng diff gửi lại agent | README | Trùng đã có |

### Claude Squad (`smtg-ai/claude-squad`, README đã đọc)

Nguồn: https://github.com/smtg-ai/claude-squad, đọc 2026-10-16. AGPL-3.0. Lệnh `cs`, dùng tmux và git worktree. Trang không có bản mới nhất nào.

| Tính năng | Khớp ikeTerm? |
|---|---|
| Tạm dừng phiên: commit phần đang làm rồi dừng, tiếp tục khi cần | Gần với khôi phục phiên đã có. Ý tưởng: commit WIP khi pause, nhưng app không được tự commit thay bạn. Chỉ làm nếu người dùng bấm |
| Phím `s`: commit rồi push branch lên GitHub | **Xung đột** quyết định "không tự push" |
| Chế độ `-y` (auto-accept) cho Claude Code, đánh dấu thử nghiệm | **Xung đột** PLAN: cấm preset bỏ xác nhận quyền |
| Diff và preview tách tab, xem trước ngay | Trùng panel Thay đổi |
| Lỗi "timed out waiting for tmux session" thường do CLI cũ, cập nhật là hết | Bài học: kiểm phiên bản Claude CLI khi tab không khởi động. Không phải tính năng |

### Ứng viên đã thử nhưng không tính

- `ComposioHQ/agent-orchestrator`: URL trả về README của một sản phẩm khác (Orchestrator.inc), không khớp tên dự án. Không dùng. **Chưa xác minh** gì về dự án này.
- `awesome-agent-orchestrators` (andyrewlee), openalternative.co và các repo `crew`, `bernstein`, `Orchestra`: chỉ thấy trong kết quả tìm kiếm. **Chưa xác minh**, chưa đọc.

### Xung đột với LOCAL_ONLY hoặc quyết định trong PLAN.md (lần 2)

- Superset: cloud workspace, relay, mobile, SSH host (xem bảng trên).
- Deck: usage bằng tiền (đã ghi ở trên).
- Cline Kanban và Claude Squad: nút commit, push và PR tự động. Vi phạm "không tự push, không tự merge". Claude Squad còn có auto-accept (vi phạm cấm preset bỏ xác nhận quyền).

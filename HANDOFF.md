# Handoff: ikeTerm (2026-10-16)

Đọc file này trước, rồi `PLAN.md` (nguồn sự thật về phạm vi, quyết định, rủi ro), rồi `git log`.

## Trạng thái

- Terminal desktop Tauri 2 + React 19 + xterm.js cho vibecoding với Claude Code. LOCAL_ONLY, theo Orca nhưng giữ Tauri.
- Nhánh `main`, **chưa push**. Remote `origin` là `github.com/hakienit/ikeTerm.git`. Commit 1 và 2 không build riêng (file dùng chung nằm ở commit 3). Từ `2602348` trở đi build được.
- Working tree còn `LES-AGENT.md` (sửa), `AGENTS.md`, `GEMINI.md` (mới) do cài đặt LES bên ngoài tạo. Chưa commit, đừng sửa tay.
- Đã code: Phase 0 đến 7, panel Thay đổi (diff chỉ xem), `Cmd+J`, gửi prompt nhiều agent, khôi phục phiên (`--resume`), thông báo khi agent xong, sidebar hai tầng, prompt đã lưu (`snippets`), hỏi Claude khi gặp stack trace ở tab Shell.
- Polish UI (2026-10-16): bảng màu dark ngả indigo với bốn tầng nền và một màu nhấn (`src/index.css`); token `--terminal` dùng chung cho xterm và nền pane; vạch nhấn cho tab đang chọn; tên app ở đầu sidebar; Usage có 5 ô tổng; panel Thay đổi tách tên file và thư mục. Chỉ xem qua ảnh chụp từ e2e, chưa xem trong cửa sổ Tauri thật.
- Gate B (mở `.app` từ Finder) đạt 2026-10-15 theo người dùng báo, tôi chưa tự quan sát.
- Đợt B (2026-10-16, chưa commit): trạng thái `waiting` hiện là "cần bạn" ở dòng tab (chuông), badge từng repo, chỉ số `cần bạn / đang chạy` ở thanh trên, viền hổ phách quanh pane chưa focus, thông báo hệ thống khi chuyển sang `waiting` lúc cửa sổ không focus. Dựa vào tài liệu, chưa thấy file session thật có `waiting` (xem `PLAN.md` mục 9).
- Đợt C1 (2026-10-16, chưa commit): kéo vạch giữa các pane trong chế độ lưới (`src/components/PaneDividers.tsx`). Tỉ lệ không lưu qua lần mở lại app.
- Đợt D1 (2026-10-16, chưa commit): nhận xét từng dòng diff trong panel Thay đổi, gửi thành một prompt dán vào tab Claude cùng worktree, không Enter (`src/lib/review.ts`, `ChangesPanel.tsx`). Chưa thử với Claude Code thật: chưa biết paste nhiều dòng có hiện `[Pasted text]` và Enter có gửi được không.
- Đợt E1 (2026-10-16, chưa commit): nút "Gửi tới worktree mới" (`ParallelDialog.tsx`). Prompt chỉ được dán, người dùng nhấn Enter ở từng tab. Nếu worktree mới hiện trust prompt thì prompt chờ đến khi Claude ghi file session.
- Đợt E2 (2026-10-16, chưa commit): bảng so sánh worktree của đợt vừa tạo (`CompareDialog.tsx`, nút cán cân): số file, `+/-`, kết quả `compareCommand` (đặt trong `config.json`, ví dụ `"npm test"`). "Chọn" bản thắng mới chỉ đánh dấu, E3 sẽ merge. Chỉ nhớ đợt mới nhất, mất khi tắt app. Chưa chạy lệnh kiểm tra thật trong Tauri.
- Kiểm tự động: `npm run test:e2e` (36 test Playwright, Tauri giả, pass 2026-10-16), `cargo test` (26 pass, 3 `--ignored`, chạy lại 2026-10-16 sau E2), `cargo clippy` sạch, `npm run build`.

## Quy ước làm việc với người dùng

- Người dùng ít thời gian, muốn bạn tự làm, tự test, tự sửa. Trả lời tiếng Việt, ngắn.
- **Chỉ commit khi người dùng nói "commit".** Không push. Không build bundle (`tauri build`) cho tới khi họ nói. "tốt", "ok" không phải lệnh commit.
- Tác giả đã đặt riêng cho repo: `Ha Kien IT <hakien.it.antdev@gmail.com>` (`git config --local`). Cuối commit thêm dòng `Co-Authored-By` theo hướng dẫn của phiên.
- Mọi lệnh `claude` để test chỉ dùng `--model claude-haiku-5-5`.
- Lệnh shell thêm tiền tố `rtk`. Cargo cần `export PATH="$HOME/.cargo/bin:$PATH"`.
- Chạy app: `npm run tauri dev` (Vite ở `localhost:1420`). Tiến trình dev của phiên trước **đã kết thúc**, phải chạy lại để nạp phần Rust mới.

## Chưa kiểm (đừng báo là xong)

Người dùng cho biết họ không kiểm tay được (2026-10-16). Các mục dưới chỉ có bằng chứng e2e hoặc không có bằng chứng; đừng ghi là đã kiểm.

Tất cả mục dưới chưa được thử trong cửa sổ Tauri thật. E2E chỉ chạy React trong Chromium với Rust giả.

- Khôi phục phiên: đóng rồi mở lại app, tab Claude resume đúng.
- Thông báo hệ thống khi agent busy sang idle (macOS hỏi quyền lần đầu).
- Gửi prompt nhiều agent: Enter gửi riêng sau paste có được Claude Code nhận không. Nếu không, đổi sang gửi `\r` cùng lúc.
- Panel Thay đổi, prompt đã lưu, tìm, zoom, link (Cmd+click), kéo thả.
- Hỏi Claude khi gặp stack trace ở tab Shell.
- Giao diện sau polish: chữ "ikeTerm" ở sidebar không đè nút cửa sổ macOS (padding trái 80px là ước lượng), màu terminal và con trỏ.
- Windows: toàn bộ chưa làm.
- Lần đầu quét `~/.claude/projects` (369 MB) của Usage có chậm không.

Đã kiểm thật: pid của PTY child trùng `~/.claude/sessions/<pid>.json` (`cargo test real_claude_pid_matches_session_file -- --ignored`); `claude -p --resume <id>` giữ nguyên session id; tổng usage Rust khớp script Python trên 1 session.

## Bẫy đã gặp

- Transcript ghi một dòng cho mỗi content block, lặp `message.id`. Usage phải dedupe theo id.
- `~/.claude/sessions/` có file `<pid>.<hash>.key` chứa token. Không đọc, không log.
- `git()` trong `git.rs` chỉ cắt cuối output vì dòng `status --porcelain` bắt đầu bằng dấu cách có nghĩa.
- Trong thư mục chưa tin cậy, `claude` chờ trust prompt và chưa ghi file session, nên badge chưa hiện.
- Route Headroom thỉnh thoảng trả `400 system.4.type`, `claude -p` tự thử lại 2 lần.
- `ls` trong `~/.claude/projects` cần `cd` vào thư mục, tên thư mục bắt đầu bằng `-`.
- Polling dừng khi cửa sổ ẩn, nên không có thông báo khi thu nhỏ cửa sổ.

## Việc tiếp theo (chọn theo người dùng)

Kiểm tay các mục "Chưa kiểm" ở trên trong `npm run tauri dev` trước, vì chúng là rủi ro lớn nhất. Sau đó: chỉ số "cần bạn / đang chạy" ở thanh trên, usage ở status bar, hỗ trợ merge (3.2 số 7), chia pane kéo đổi kích thước (số 8), Phase 8 (đóng gói, Windows) khi người dùng cho phép build.

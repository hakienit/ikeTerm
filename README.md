# ikeTerm

Terminal desktop cho vibecoding với [Claude Code](https://claude.com/claude-code): mỗi task một git worktree, mỗi worktree một agent, và một cửa sổ cho bạn thấy agent nào đang chạy, agent nào đang chờ bạn.

Tauri 2, React 19, xterm.js. Chạy local trên macOS. Dùng đăng nhập Claude sẵn có, không cần API key. App chỉ gọi mạng để kiểm bản cập nhật (GitHub Releases), ngoài ra chỉ `claude` CLI gọi ra ngoài.

> Công cụ cá nhân, phiên bản 0.1.0, chưa phát hành. Chưa có bản đóng gói, chưa có file LICENSE. Xem [Trạng thái](#trạng-thái).

![Không gian làm việc: sidebar có mục Cần bạn ghim trên đầu, bên phải là terminal Claude Code đang hỏi quyền](docs/assets/01-workspace.png)

Ảnh trong repo là ảnh chụp của giao diện React thật, nhưng phần Rust được thay bằng dữ liệu mẫu và output terminal là văn bản mẫu. Xem [toàn bộ 16 màn hình](docs/index.html).

## Làm được gì

- **Cây repo, worktree, tab.** Mỗi worktree hiện branch, số file đổi, ahead và behind. Mỗi tab Claude hiện trạng thái (cần bạn, đang chạy, lệnh nền, rảnh) và thời gian ở trạng thái đó.
- **Hàng "Cần bạn".** Agent đang chờ quyền hoặc câu trả lời được ghim trên đầu sidebar, xếp theo thời gian chờ. `⌘⇧N` nhảy tới agent kế tiếp.
- **Bảng Agents.** Nút Terminal | Agents ở thanh trên. Bảng ba cột theo trạng thái, mỗi thẻ có vài dòng cuối terminal, nút Mở và nút Dừng.
- **Gửi prompt tới nhiều agent.** Chỉ agent rảnh nhận ngay. Agent bận xếp hàng và nhận khi rảnh. Tùy chọn nhắn ngay (steer).
- **Một prompt, nhiều worktree.** Tạo N worktree, mở một tab Claude ở mỗi nơi, dán prompt. Bảng so sánh cho thấy kích cỡ diff và kết quả lệnh kiểm tra của từng worktree.
- **Panel Thay đổi.** File đã đổi, diff tô màu, nhận xét từng dòng gửi vào tab Claude của worktree đó.
- **Hỏi Claude.** Chọn đoạn output, hỏi, chèn câu trả lời vào tab. Gặp stack trace trong tab Shell thì có nút hỏi sẵn.
- **Nhảy nhanh `⌘J`.** Tab, worktree và nội dung phiên Claude.
- **Khôi phục phiên.** Mở lại app, các tab Claude chạy `claude --resume` với phiên cũ.
- **Tự cập nhật.** Khi có release mới, thanh thông báo hiện dưới thanh trên. Một cú bấm tải bản mới với thanh tiến độ, cài, rồi khởi động lại app. Phát hành: nâng `version` trong `tauri.conf.json` và `Cargo.toml`, commit, rồi đẩy tag `vX.Y.Z`; GitHub Actions (`.github/workflows/release.yml`) build, ký và tạo release ngay trong repo này. Cần secret `TAURI_SIGNING_PRIVATE_KEY`. Repo đang private nên app chưa tải được bản cập nhật; cần đổi repo sang public. `scripts/release.sh` làm cùng việc trên máy local.
- **Khác.** Thông báo khi agent xong hoặc cần bạn, nút Dừng (gửi Esc), prompt đã lưu, usage theo token, tìm trong scrollback, zoom, kéo thả file, dán ảnh clipboard thành đường dẫn, giữ máy thức khi có agent đang chạy (macOS).

Usage hiện token đã dùng, ước lượng từ transcript của Claude Code. Đó không phải tiền, và không có số quota còn lại.

## Chạy thử

Cần: Node.js và npm, bộ công cụ Rust (`cargo`), Xcode Command Line Tools trên macOS, và `claude` CLI trong PATH.

```sh
git clone https://github.com/hakienit/ikeTerm.git
cd ikeTerm
npm install
npm run tauri dev
```

Cấu hình nằm ở `~/.iketerm/config.json`. Sao chép từ [`config.example.json`](config.example.json) rồi sửa. Các khóa chính: `presets`, `snippets`, `worktreeRoot` (mặc định `~/.iketerm/worktrees`), `worktreePostCreate`, `compareCommand`, `maxBusyAgents`.

## Phím tắt (macOS)

| Phím | Việc |
| --- | --- |
| `⌘T` | Mở tab nhanh |
| `⌘W` | Đóng tab |
| `⌘1` tới `⌘9` | Chuyển tab |
| `⌘J` | Nhảy tới tab, worktree, nội dung phiên |
| `⌘⇧N` | Agent đang chờ bạn kế tiếp |
| `⌘⇧B` | Về tab vừa nhận prompt gửi nhiều agent |
| `⌘⇧A` | Hỏi Claude về đoạn đã chọn |
| `⌘⇧G` | Bật tắt panel Thay đổi |
| `⌘⇧U` | Usage |
| `⌘⇧P` | Prompt đã lưu |
| `⌘F` | Tìm trong scrollback |
| `⌘+` `⌘−` `⌘0` | Zoom chữ terminal |

Trên Windows dùng `Ctrl+Shift` thay cho `⌘`. Windows chưa được kiểm.

## Kiểm thử

```sh
npx tsc --noEmit        # kiểu
npm run test:e2e        # 51 test, giao diện React trong Chromium, Rust giả
cd src-tauri && cargo test   # test Rust
```

Tạo lại ảnh trong `docs/assets/`: `CAPTURE=1 npx playwright test capture`.

## Trạng thái

- Đã code: terminal, repo và worktree, theo dõi agent, hàng đợi prompt, panel Thay đổi, usage, khôi phục phiên, thông báo, bảng Agents.
- Chưa thử trong cửa sổ Tauri thật với Claude Code thật: hàng đợi prompt, bảng Agents, hàng "Cần bạn", panel Thay đổi, khôi phục phiên, thông báo. Bằng chứng hiện có là test e2e (Rust giả) và test Rust.
- Windows: chưa làm. Tự cập nhật: đã code và có test e2e (Rust giả), chưa thử với release thật.
- Hành vi dựa vào định dạng nội bộ của Claude Code (`~/.claude/sessions`, `~/.claude/projects`), có thể đổi theo phiên bản `claude`.

## Tài liệu trong repo

- [`PLAN.md`](PLAN.md): phạm vi, quyết định, rủi ro.
- [`HANDOFF.md`](HANDOFF.md): trạng thái làm việc mới nhất, việc chưa kiểm, bẫy đã gặp.
- [`docs/ui-redesign-spec.md`](docs/ui-redesign-spec.md) và [`docs/ui-redesign-plan.md`](docs/ui-redesign-plan.md): thiết kế lại giao diện (2026-10-19). Bản xem trước ở [`docs/ui-sandbox/`](docs/ui-sandbox/).
- [`docs/competitors/`](docs/competitors/): nghiên cứu đối thủ.
- [`docs/index.html`](docs/index.html): trang tổng hợp giao diện.

<div align="center">

[English](README.md) · **Tiếng Việt**

# ikeTerm

**Mỗi task một git worktree. Mỗi worktree một agent Claude Code. Một cửa sổ cho bạn thấy agent nào đang chạy, agent nào đang chờ bạn.**

Terminal desktop cho vibecoding với [Claude Code](https://claude.com/claude-code). macOS, chip Apple silicon.

[**Tải về**](https://github.com/hakienit/ikeTerm/releases/latest) · [Cài đặt](#cài-đặt) · [Tính năng](#tính-năng) · [Trạng thái](#trạng-thái) · [Toàn bộ màn hình](docs/index.html)

![Không gian làm việc: sidebar có mục Cần bạn ghim trên đầu, bên phải là terminal Claude Code đang hỏi quyền](docs/assets/01-workspace.png)

</div>

> Ảnh là giao diện React thật, nhưng phần Rust được thay bằng dữ liệu mẫu và output terminal là văn bản mẫu. Trong ảnh không có agent Claude thật.

## Vì sao dùng ikeTerm

|  |  |
| --- | --- |
| **Thấy mọi agent cùng lúc** | Mỗi tab hiện trạng thái (cần bạn, đang chạy, lệnh nền, rảnh) và thời gian ở trạng thái đó. Agent đang chờ bạn được ghim trên đầu. |
| **Tách biệt từng task** | Một task là một git worktree, nên các agent chạy song song không đụng file của nhau. Gửi một prompt tới N worktree mới rồi so sánh kết quả cạnh nhau. |
| **Dùng đăng nhập sẵn có** | ikeTerm chạy chính `claude` CLI bạn đang dùng. Không cần API key, không cần tài khoản, không gửi telemetry. Cuộc gọi mạng duy nhất của app là kiểm bản cập nhật. |

Xây bằng Tauri 2, React 19 và xterm.js.

## Tính năng

### Biết ai đang cần bạn

Hàng **Cần bạn** nằm trên đầu sidebar, xếp theo thời gian chờ. `⌘⇧N` nhảy tới agent chờ kế tiếp. Khi agent xong hoặc xin quyền, app gửi thông báo.

### Bảng Agents

Bấm nút **Terminal | Agents** ở thanh trên. Bảng có ba cột theo trạng thái. Mỗi thẻ hiện vài dòng cuối của terminal, kèm nút Mở và nút Dừng.

![Bảng Agents ba cột](docs/assets/03-agents.png)

### Một prompt, nhiều agent

- **Gửi tới nhiều tab.** Agent rảnh nhận ngay. Agent bận xếp hàng và nhận khi rảnh. Có tùy chọn nhắn ngay (steer).
- **Một prompt, nhiều worktree.** Tạo N worktree, mở một tab Claude ở mỗi nơi, dán prompt. Bảng so sánh cho thấy kích cỡ diff và kết quả lệnh kiểm tra của từng worktree.

![Gửi một prompt tới nhiều agent](docs/assets/09-fan-out.png)

### Xem lại thay đổi ngay trong app

Panel **Thay đổi** liệt kê file đã đổi, diff tô màu. Nhận xét từng dòng được gửi thẳng vào tab Claude của worktree đó.

![Panel Thay đổi với diff tô màu và nhận xét từng dòng](docs/assets/06-changes.png)

### Và còn nữa

- **Chia pane.** `⌘D` mở pane Shell mới cạnh pane đang chọn, tối đa lưới 4×4 (16 pane). Bấm chuột phải vào pane để chia với preset bất kỳ (ví dụ Claude), đổi giữa lưới và một pane, đóng pane, hoặc kéo thanh tiêu đề pane thả lên pane khác để đổi chỗ.
- **Tên tab có ý nghĩa.** Tab Claude lấy tên theo task (chủ đề Claude Code đặt trên terminal). Tab Shell lấy tên theo thư mục và lệnh đang chạy, ví dụ `web · npm run dev`. Hai tab trùng tên mới có số, như `web (2)`. Bấm đúp vào tab (ở sidebar hoặc thanh tiêu đề pane), hoặc bấm chuột phải rồi chọn Đổi tên, để đặt tên riêng. Để trống để quay lại tên tự động.
- **Giao diện (theme).** Sáu bảng màu trong hộp thoại Giao diện (nút bảng màu ở thanh trên, hoặc `⌘,`): Midnight Indigo (mặc định), Graphite Amber (UI font mono, góc vuông), Frost Glass, Paper Light (theme sáng duy nhất), Dusk Rosé và Ink Mono. Chọn xong áp dụng ngay cho app, mọi terminal và biểu tượng Dock (logo lấy màu nhấn của theme), và được nhớ sau khi mở lại. Xem bản nháp ở [`docs/ui-sandbox/2026-10-20-polish-drafts.html`](docs/ui-sandbox/2026-10-20-polish-drafts.html).
- **Thanh icon.** `⌘B` thu sidebar thành một thanh hẹp: mỗi repo một nút kèm agent khẩn cấp nhất ở góc, tìm kiếm, và nút mở tab.
- **Cây repo, worktree, tab.** Mỗi worktree hiện branch, số file đổi, ahead và behind.
- **Hỏi Claude.** Chọn đoạn output, hỏi, chèn câu trả lời vào tab. Gặp stack trace trong tab Shell thì có sẵn nút hỏi.
- **Nhảy nhanh `⌘J`.** Tab, worktree và nội dung phiên Claude.
- **Khôi phục phiên.** Mở lại app, các tab Claude chạy `claude --resume` với phiên cũ. Bố cục pane (lưới, thứ tự pane, vị trí thanh chia) cũng được khôi phục.
- **Nút Dừng.** Gửi Esc để ngắt agent đang bận và giữ nguyên tab.
- **Prompt đã lưu, usage, tìm kiếm, zoom.** Usage đếm token, ước lượng từ transcript của Claude Code. Đó không phải tiền, và không có số quota còn lại.
- **Kéo thả file, dán ảnh clipboard** thành đường dẫn.
- **Hai ngôn ngữ.** Tiếng Anh và tiếng Việt. App theo ngôn ngữ hệ thống cho tới khi bạn chọn trong Giao diện (`⌘,`).
- **Giữ máy thức** khi có agent đang chạy (macOS).
- **Tự cập nhật.** Thanh thông báo hiện khi có bản mới. Một cú bấm tải về với thanh tiến độ, cài, rồi khởi động lại app.

## Cài đặt

1. Tải `ikeTerm_<phiên bản>_aarch64.dmg` ở trang [Releases](https://github.com/hakienit/ikeTerm/releases/latest).
2. Kéo ikeTerm vào Applications.
3. App chưa được ký bằng chứng chỉ Apple. Lần đầu mở, bấm chuột phải vào ikeTerm rồi chọn **Open**, hoặc chạy:

   ```sh
   xattr -dr com.apple.quarantine /Applications/ikeTerm.app
   ```

Bạn cũng cần [`claude` CLI](https://claude.com/claude-code) trong `PATH`.

### Build từ mã nguồn

Cần Node.js và npm, bộ công cụ Rust (`cargo`), Xcode Command Line Tools, và `claude` trong `PATH`.

```sh
git clone https://github.com/hakienit/ikeTerm.git
cd ikeTerm
npm install
npm run tauri dev
```

`npm run tauri build` cần khóa ký updater trong biến `TAURI_SIGNING_PRIVATE_KEY`, vì cấu hình bundle tạo file cập nhật.

## Cấu hình

Cấu hình nằm ở `~/.iketerm/config.json`. Sao chép từ [`config.example.json`](config.example.json) rồi sửa. Các khóa chính: `presets`, `snippets`, `worktreeRoot` (mặc định `~/.iketerm/worktrees`), `worktreePostCreate`, `compareCommand`, `maxBusyAgents`.

## Phím tắt (macOS)

| Phím | Việc |
| --- | --- |
| `⌘T` | Mở tab nhanh |
| `⌘W` | Đóng tab |
| `⌘1` tới `⌘9` | Chuyển tab |
| `⌘D` | Chia pane: mở pane Shell mới cạnh pane đang chọn |
| `⌘B` | Thu hoặc mở sidebar |
| `⌘,` | Giao diện (theme) |
| `⌘J` | Nhảy tới tab, worktree, nội dung phiên |
| `⌘⇧N` | Agent đang chờ bạn kế tiếp |
| `⌘⇧B` | Về tab vừa nhận prompt gửi nhiều agent |
| `⌘⇧A` | Hỏi Claude về đoạn đã chọn |
| `⌘⇧G` | Bật tắt panel Thay đổi |
| `⌘⇧U` | Usage |
| `⌘⇧P` | Prompt đã lưu |
| `⌘F` | Tìm trong scrollback |
| `⌘+` `⌘−` `⌘0` | Zoom chữ terminal |

## Trạng thái

Phiên bản 0.1.4 là công cụ cá nhân, mới phát hành.

- **Nền tảng:** chỉ macOS trên Apple silicon. Windows chưa làm.
- **Ký số:** app chưa được Apple ký hay notarize (xem [Cài đặt](#cài-đặt)). Bản cập nhật được ký bằng khóa updater riêng.
- **Đã kiểm:** kiểu TypeScript, 72 test end-to-end (giao diện React trong Chromium, Rust giả), và test Rust.
- **Chưa thử trong cửa sổ Tauri thật với Claude Code thật:** hàng đợi prompt, bảng Agents, hàng Cần bạn, panel Thay đổi, khôi phục phiên, thông báo, và luồng tự cập nhật.
- **Dễ vỡ theo thiết kế:** theo dõi trạng thái đọc file nội bộ của Claude Code (`~/.claude/sessions`, `~/.claude/projects`). Phiên bản `claude` mới có thể đổi chúng.
- **Lỗi đã biết:** khi agent đang chạy lệnh nền (trạng thái `shell`), prompt xếp hàng không được gửi và app không nói lý do.
- **Chưa có file LICENSE.**

## Tài liệu trong repo

- [`PLAN.md`](PLAN.md): phạm vi, quyết định, rủi ro.
- [`HANDOFF.md`](HANDOFF.md): trạng thái làm việc mới nhất, việc chưa kiểm, bẫy đã gặp.
- [`docs/ui-redesign-spec.md`](docs/ui-redesign-spec.md) và [`docs/ui-redesign-plan.md`](docs/ui-redesign-plan.md): thiết kế lại giao diện (2026-10-19).
- [`docs/competitors/`](docs/competitors/): nghiên cứu đối thủ.
- [`docs/index.html`](docs/index.html): một trang gồm cả 16 màn hình.

## Phát triển

```sh
npx tsc --noEmit             # kiểu
npm run test:e2e             # 72 test: giao diện React trong Chromium, Rust giả
cd src-tauri && cargo test   # test Rust
```

Tạo lại ảnh trong `docs/assets/`: `CAPTURE=1 npx playwright test capture`.

### Phát hành

Nâng `version` trong `src-tauri/tauri.conf.json` và `src-tauri/Cargo.toml`, commit, rồi đẩy tag `vX.Y.Z`. GitHub Actions (`.github/workflows/release.yml`) build, ký và đăng release kèm `latest.json` cho tính năng tự cập nhật. Cần secret `TAURI_SIGNING_PRIVATE_KEY` trong repo. `scripts/release.sh` làm cùng việc trên máy local.

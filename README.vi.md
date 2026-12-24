<div align="center">

[English](README.md) · **Tiếng Việt**

# ikeTerm

**Mỗi task một git worktree. Mỗi worktree một agent Claude Code. Một cửa sổ cho bạn thấy agent nào đang chạy, agent nào đang chờ bạn.**

Terminal desktop cho vibecoding với [Claude Code](https://claude.com/claude-code). macOS, chip Apple silicon.

[**Tải về**](https://github.com/hakienit/ikeTerm-releases/releases/latest) · [Cài đặt](#cài-đặt) · [Tính năng](#tính-năng) · [Trạng thái](#trạng-thái) · [Toàn bộ màn hình](docs/index.html)

![Không gian làm việc: sidebar có mục Cần bạn ghim trên đầu, bên phải là terminal Claude Code đang hỏi quyền](docs/assets/readme/01-workspace.png)

</div>

> Ảnh là giao diện React thật, nhưng phần Rust được thay bằng dữ liệu mẫu và output terminal là văn bản mẫu. Trong ảnh không có agent Claude thật.

## Vì sao dùng ikeTerm

|  |  |
| --- | --- |
| **Thấy mọi agent cùng lúc** | Mỗi tab hiện trạng thái (cần bạn, đang chạy, lệnh nền, rảnh) và thời gian ở trạng thái đó. Agent đang chờ bạn được ghim trên đầu. |
| **Tách biệt từng task** | Một task là một git worktree, nên các agent chạy song song không đụng file của nhau. Gửi một prompt tới N worktree mới rồi so sánh kết quả cạnh nhau. |
| **Dùng đăng nhập sẵn có** | ikeTerm chạy chính `claude` CLI bạn đang dùng. Không cần API key, không cần tài khoản, không gửi telemetry. App tự gọi mạng chỉ để kiểm bản cập nhật và, với monitor bạn tạo, gọi tới Jira, GitLab hoặc GitHub mà monitor đó đọc. |

Xây bằng Tauri 2, React 19 và xterm.js.

## Tính năng

### Biết ai đang cần bạn

Hàng **Cần bạn** nằm trên đầu sidebar, xếp theo thời gian chờ. `⌘⇧N` nhảy tới agent chờ kế tiếp. Khi agent xong hoặc xin quyền, app gửi thông báo.

### Monitor

Panel **Monitor** (nút nhịp tim trên thanh trên cùng) theo dõi Jira, GitLab, GitHub, Sentry, file log hoặc URL health, một tab agent khác, một lịch hoặc một lệnh của bạn, theo từng repo, và gửi phần thay đổi vào một tab Claude. Ví dụ: bug được assign cho bạn hoặc bị reopen thì vào tab triage; khi MR của bạn được merge và pipeline nhánh đích pass, chính tab đó biết đã deploy để test và handback. Hộp thoại 6 bước chọn repo, loại, tool, params, tab nhận và cách gửi, rồi chạy thử một lần. Lần chạy đầu chỉ ghi mốc. Văn bản từ bên ngoài được bọc như dữ liệu, không phải lệnh; tab chạy `--dangerously-skip-permissions` nhận sự kiện qua hộp thư. Token Jira và Sentry nằm trong Keychain macOS hoặc Credential Manager của Windows (Cài đặt › Tích hợp); GitLab và GitHub dùng đăng nhập của `glab` và `gh`.

### Bảng Agents

Bấm nút **Terminal | Agents** ở thanh trên. Trang tổng quan liệt kê mọi session Claude của mọi repo, mỗi session một dòng, gom theo repo, session cần bạn lên đầu. Dưới mỗi dòng là chip liên kết: monitor gửi vào session, monitor agent → agent, và SendMessage giữa các session.

Bấm một dòng để mở flow của session đó. Khi repo chạy Workflow script, mỗi cột là một phase do script khai báo, đường nối cho thấy agent nào nhận kết quả của agent nào, lần thử lại sau lỗi, và vòng lặp Fix → Verify. Không có script thì mỗi cột là một prompt, ghi rõ ai gửi. Dải Liên kết ở trên cho thấy gì đi vào và đi ra khỏi session. Ngăn kéo bên phải mở khi bấm thẻ, liên kết hoặc nút Hội thoại, và đóng khi bấm ra ngoài hoặc Esc.

![Agents](docs/assets/readme/03-agents.png)

### Thao tác nhanh

Nút ⚡ trên thanh trên mở một panel bên phải cho tab Claude đang chọn. Mỗi thao tác là một prompt đã lưu: loại gửi ngay (agent đang chạy thì xếp hàng), hoặc loại gõ vào ô nhập để bạn sửa rồi tự Enter. Thao tác dùng ở mọi repo đứng trước, rồi tới thao tác riêng của repo hiện tại, rồi các lệnh của Claude Code `/compact`, `/clear`, `/cost` và nút dừng. Prompt dùng được `{{branch}}`, `{{repo}}`, `{{tab}}`. Thêm, sửa, xoá và kéo đổi thứ tự ngay trong panel; dữ liệu là `snippets` trong `config.json`. `⌘⇧1`–`⌘⇧9` chạy chín thao tác đầu (`Ctrl+Shift+Alt` trên hệ khác); macOS giữ `⌘⇧3`–`⌘⇧5` cho chụp màn hình, trừ khi bạn tắt chúng.

### Một prompt, nhiều agent

- **Gửi tới nhiều tab.** Agent rảnh nhận ngay. Agent bận xếp hàng và nhận khi rảnh. Có tùy chọn nhắn ngay (steer).
- **Một prompt, nhiều worktree.** Tạo N worktree, mở một tab Claude ở mỗi nơi, dán prompt. Bảng so sánh cho thấy kích cỡ diff và kết quả lệnh kiểm tra của từng worktree.

![Gửi một prompt tới nhiều agent](docs/assets/readme/08-fan-out.png)

### Xem lại thay đổi ngay trong app

Panel **Thay đổi** liệt kê file đã đổi, diff tô màu. Nhận xét từng dòng được gửi thẳng vào tab Claude của worktree đó.

![Panel Thay đổi với diff tô màu và nhận xét từng dòng](docs/assets/readme/04-changes.png)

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
- **Giữ máy thức** khi có agent đang chạy (macOS và Windows).
- **Tự cập nhật.** Thanh thông báo hiện khi có bản mới. Một cú bấm tải về với thanh tiến độ, cài, rồi khởi động lại app.

## Cài đặt

**macOS (Apple silicon)**

1. Tải `ikeTerm_<phiên bản>_aarch64.dmg` ở trang [Releases](https://github.com/hakienit/ikeTerm-releases/releases/latest).
2. Kéo ikeTerm vào Applications.
3. App chưa được ký bằng chứng chỉ Apple. Lần đầu mở, bấm chuột phải vào ikeTerm rồi chọn **Open**, hoặc chạy:

   ```sh
   xattr -dr com.apple.quarantine /Applications/ikeTerm.app
   ```

**Windows (x64)**

1. Tải `ikeTerm_<phiên bản>_x64-setup.exe` ở trang [Releases](https://github.com/hakienit/ikeTerm-releases/releases/latest) rồi chạy.
2. Bộ cài chưa được ký số nên SmartScreen cảnh báo. Chọn **More info**, rồi **Run anyway**.
3. Windows 11 và Windows 10 bản mới đã có WebView2. Bộ cài tự tải khi máy chưa có.

Bạn cũng cần [`claude` CLI](https://claude.com/claude-code) trong `PATH`.

### Build từ mã nguồn

Cần Node.js và npm, bộ công cụ Rust (`cargo`), và `claude` trong `PATH`. Trên macOS thêm Xcode Command Line Tools. Trên Windows thêm Visual Studio C++ Build Tools.

```sh
git clone https://github.com/hakienit/ikeTerm.git
cd ikeTerm
npm install
npm run tauri dev
```

`npm run tauri build` cần khóa ký updater trong biến `TAURI_SIGNING_PRIVATE_KEY` và mật khẩu của khóa trong `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, vì cấu hình bundle tạo file cập nhật. Mật khẩu không bao giờ để trống và không bao giờ in ra: `scripts/release.sh` đọc từ Keychain đăng nhập của macOS, còn bản Windows đọc từ environment `release` được bảo vệ trên GitHub.

## Cấu hình

Cấu hình nằm ở `~/.iketerm/config.json`. Sửa trong **Cài đặt** (bánh răng trên thanh trên, lưu và áp dụng ngay; các khóa form không hiện được giữ nguyên), hoặc sao chép từ [`config.example.json`](config.example.json) rồi sửa. Các khóa chính: `presets`, `snippets`, `worktreeRoot` (mặc định `~/iketerm/workspaces`), `worktreePostCreate`, `compareCommand`, `maxBusyAgents`, `claudeFullscreen`, `terminalImages` (mặc định `true`: hiện ảnh nội tuyến và ảnh dán trong terminal).

`claudeFullscreen` (mặc định `true`) chạy mọi tab `claude` với `CLAUDE_CODE_NO_FLICKER=1`, nên Claude Code dùng bộ vẽ fullscreen ([tài liệu](https://code.claude.com/docs/en/fullscreen), bản research preview). Khi đó ô nhập nằm ở đáy pane, không còn nằm ngay dưới một cuộc trò chuyện ngắn. Đổi lại: cuộc trò chuyện không nằm trong scrollback của terminal, nên `⌘F` và bảng Agents chỉ thấy phần đang hiện trên màn hình. Cuộn bằng chuột hoặc `PgUp`/`PgDn` (Claude Code tự xử lý), bấm `Ctrl+O` rồi `[` để đổ cả cuộc trò chuyện vào scrollback, và giữ `Shift` khi kéo chuột để chọn bằng terminal thay vì Claude Code. Đặt `false` để quay về bộ vẽ cổ điển.

## Phím tắt

Trên Windows, dùng `Ctrl+Shift` thay cho `⌘` trong bảng (ví dụ `Ctrl+Shift+T` để mở tab nhanh, `Ctrl+Shift+N` để tới agent đang chờ bạn). `Ctrl+C` và `Ctrl+V` thường vẫn đi tới shell, còn sao chép và dán dùng `Ctrl+Shift+C` và `Ctrl+Shift+V`. Zoom dùng `Ctrl` thường với `+`, `−` hoặc `0`.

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

Phiên bản 0.0.3 là công cụ cá nhân, mới phát hành.

- **Nền tảng:** macOS Apple silicon và Windows x64 (mới ở bản này). Bản Windows được build và test trong CI, nhưng tác giả chưa chạy nó trên máy Windows thật. Phím tắt dùng `Ctrl+Shift` thay `⌘`. Tab Shell giữ tên mặc định trên Windows, vì việc nhận ra thư mục và lệnh dùng `ps` và `lsof`. `claude` trên Windows có thể là `claude.exe` bản native hoặc `claude.cmd` của npm.
- **Ký số:** app chưa được Apple ký hay notarize (xem [Cài đặt](#cài-đặt)). Bản cập nhật được ký bằng khóa updater riêng.
- **Đã kiểm:** kiểu TypeScript, 78 test end-to-end (giao diện React trong Chromium, Rust giả), các kiểm tra đơn vị, và test Rust. Các test Rust bị `ignore` chạy `claude` thật (chỉ haiku) và kiểm file phiên mà việc theo dõi trạng thái đọc: `cargo test real_claude -- --ignored --test-threads=1`.
- **Chưa thử trong cửa sổ Tauri thật với Claude Code thật:** hàng đợi prompt, bảng Agents, hàng Cần bạn, panel Thay đổi, khôi phục phiên, thông báo, và luồng tự cập nhật. Checklist ở [`docs/smoke.md`](docs/smoke.md).
- **Dễ vỡ theo thiết kế:** theo dõi trạng thái đọc file nội bộ của Claude Code (`~/.claude/sessions`, `~/.claude/projects`). Phiên bản `claude` mới có thể đổi chúng. Lúc khởi động app so phiên bản đã cài với các bản đã kiểm (2.1.x) và cảnh báo nếu khác. Prompt xếp hàng chỉ được gửi khi trạng thái là `idle`, nên trạng thái lạ không bao giờ gửi nó.
- **Prompt xếp hàng nằm trong bộ nhớ.** Đóng cửa sổ khi còn prompt xếp hàng thì app hỏi trước. `⌘Q` trên macOS bỏ qua câu hỏi này.
- **Bộ cài chưa ký số:** macOS Gatekeeper và Windows SmartScreen đều cảnh báo lần mở đầu (xem [Cài đặt](#cài-đặt)).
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

Nâng `version` (0.0.N cho tới khi phát hành chính thức) trong `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` và `package.json`, commit, rồi chạy `scripts/release.sh` trên Mac. Script build và ký app, đăng dmg, gói cập nhật và `latest.json` cho tính năng tự cập nhật lên repo public hakienit/ikeTerm-releases. Cần khoá ký ở `~/.tauri/iketerm.key`, mật khẩu của khóa trong Keychain đăng nhập (mục `ikeTerm-updater-key`), chủ dự án duyệt lần dựng Windows trên GitHub, và chứng chỉ tự ký "ikeTerm Local Signing" trong Keychain đăng nhập (tạo một lần bằng `scripts/mac-signing-cert.sh`; SHA-1 công khai nằm ở `scripts/mac-signing.sha1`). Chứng chỉ này giúp macOS giữ các quyền người dùng đã cấp qua các bản cập nhật; đây không phải chứng chỉ của Apple nên Gatekeeper vẫn cảnh báo. Script dừng trước khi đăng nếu app trong gói cập nhật không được ký bằng chứng chỉ này.

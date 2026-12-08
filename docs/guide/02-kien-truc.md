# Kiến trúc ikeTerm

Trang này cho người phát triển ikeTerm. Nó nói app gồm những phần nào, chúng nói chuyện với nhau ra sao, dữ liệu nằm ở đâu, và cách kiểm một thay đổi.

## Hai tiến trình

ikeTerm có hai tiến trình:

- **Desktop:** cửa sổ app, viết bằng Tauri 2. Desktop chỉ hiển thị và hỏi người dùng.
- **Host:** tiến trình nền `iketerm-host`. Host chạy terminal, agent, workflow, monitor và API. Host vẫn chạy khi Desktop đóng.

Desktop không chạy terminal hay agent. Không có host thì terminal không mở được; app báo lý do và cho thử lại.

Một Desktop nói chuyện được với nhiều host: host của máy này, và host trên máy khác qua SSH.

## Desktop

- `src/`: giao diện React 19, Tailwind CSS v4 và xterm.js, dựng bằng Vite.
- `src/components/ui/`: component của design system. Mọi màn hình dùng component và token ở đây. Cài đặt › Design system vẽ chúng bằng chính component thật.
- Chữ trong mã là tiếng Việt. `tr()` dịch sang tiếng Anh theo bảng `src/lib/en.ts`.
- `src-tauri/src/`: phần Rust của app (feature `gui`). Các lệnh Tauri nằm ở đây.
- `src-tauri/src/pty_host.rs`: phía Desktop của host. Lệnh terminal của trang được host trả lời. Output về trang qua sự kiện `pty-data:<id>` và `pty-exit:<id>`.

## Host

- Mã ở `src-tauri/src/host/`. Binary ở `src-tauri/src/bin/iketerm-host.rs`.
- Host build được không cần thư viện giao diện: `cargo build --no-default-features --bin iketerm-host`. Nhờ vậy host chạy được trên server.
- Mỗi thư mục dữ liệu chỉ có một host, giữ bằng tệp khóa `host.lock`.
- Host của máy này tự tắt sau 10 phút không có session, không có client và không có trang điện thoại. Chế độ `--resident` (chạy cùng đăng nhập) không tự tắt.

### Đường nối

- macOS và Linux: Unix domain socket trong thư mục dữ liệu, mode 0600. Windows: named pipe.
- Host từ xa: Desktop chạy `ssh … iketerm-host proxy`. Giao thức đi qua stdin và stdout của ssh. Host không mở cổng; ikeTerm không giữ mật khẩu hay khóa.

### Giao thức

- Mã ở `src-tauri/src/host_proto/`. Mỗi frame là JSON, tối đa 1 MiB.
- Lệnh đầu tiên là `hello`. Host trả về các khả năng (cap) nó có, để Desktop biết host cũ thiếu gì.
- Mọi lệnh nằm trong enum `Command` của `msg.rs`. Mỗi lệnh có tên như `task.create` hay `monitor.save`.
- Host đẩy sự kiện về client: output terminal, trạng thái session, thay đổi của task và lần chạy.
- Desktop chứng minh danh tính bằng khóa riêng của nó. Lệnh mở việc cho agent chỉ nhận từ Desktop đã chứng minh.

### Dữ liệu của host

- `host.db` (SQLite): task, lần chạy, plan, workflow, role, monitor, hàng chờ đề xuất. Đây là nguồn sự thật.
- `events/YYYY-MM-DD.jsonl`: nhật ký sự kiện, chỉ ghi thêm. Host ghi cơ sở dữ liệu trước, rồi ghi nhật ký.
- Nhật ký không bao giờ chứa nội dung terminal, biến môi trường, token hay dòng lệnh đầy đủ.
- Bí mật (token tracker, token bot, secret webhook): `secrets.json` mode 600 trong thư mục dữ liệu trên macOS và Linux; Credential Manager trên Windows.
- Thư mục dữ liệu là `~/.iketerm`. Bản debug dùng thư mục riêng `~/.iketerm-dev`, nên bản đang phát triển không đụng dữ liệu thật.

### Lần chạy của agent

- `src-tauri/src/host/runtime/` chạy `claude` CLI, có hoặc không có terminal.
- Mỗi lần chạy nằm trong hàng rào (sandbox) của Claude Code. Hàng rào chặn đọc và sửa tệp của host, và chỉ cho gọi tên miền được phép.
- Trên Windows, chỉ quy tắc Read và Edit của Claude Code có hiệu lực; Bash không bị rào. Người dùng có thể bắt host từ chối mọi lần chạy không có hàng rào.
- `src-tauri/src/host/tasks/`: task, lần chạy, plan, workflow nhiều chặng, cổng duyệt, monitor, webhook, API, bot và trang điện thoại.

### Mặt ra ngoài

- API HTTP cục bộ với token, cho công cụ khác gửi đề xuất vào hàng chờ.
- Bot Discord và trang điện thoại (`src-tauri/phone-web/`) để duyệt đề xuất từ xa.
- Cổng webhook 47824 ở 127.0.0.1 để GitHub và Linear đánh thức monitor, qua Tailscale Funnel do người dùng tự bật.

## Một lần mở terminal

1. Người dùng mở tab. Trang gọi lệnh Tauri mở terminal.
2. `pty_host.rs` bảo đảm host đang chạy, rồi gửi `spawn` cho host.
3. Host mở PTY và giữ bộ đệm output của session.
4. Output về Desktop qua sự kiện; xterm.js vẽ nó.
5. Desktop đóng thì session vẫn sống. Desktop mở lại thì gửi `attach` và nhận lại bộ đệm.

## Một lần chạy workflow

1. Desktop gửi `wfrun.start` với workflow, thư mục và việc cần làm.
2. Host tạo một task gốc và một lần chạy workflow. Lần chạy giữ bản chụp của workflow và các role lúc bắt đầu, nên sửa workflow sau đó không đổi lần chạy này.
3. Host chạy từng chặng. Mỗi bước là một lần chạy `claude` trong hàng rào.
4. Cổng duyệt giữa hai chặng chờ người dùng: Desktop gửi `gate.decide`, hoặc người dùng duyệt trên trang điện thoại.
5. Mọi bước ghi vào `host.db` và nhật ký. Trang Agents đọc chúng để vẽ flow và dòng thời gian.

## Kiểm một thay đổi

- Kiểu TypeScript: `npx tsc --noEmit`.
- Kiểm đơn vị và tài liệu: `npm run check`. Lệnh này chạy các tệp `src/lib/*.check.ts` và các script kiểm trong `scripts/`.
- Rust: `cargo test` và `cargo clippy --all-targets -- -D warnings` trong `src-tauri`. Kiểm thêm bản host không giao diện: `cargo clippy --no-default-features --lib --bin iketerm-host -- -D warnings`.
- Tiến trình host thật: `cargo test --test host_process`.
- e2e giao diện: Playwright trong `e2e/`. Giao diện React chạy trong Chromium; phía Rust được giả bằng `e2e/mock.ts`. Chạy một test: `npx playwright test e2e/app.spec.ts -g "<tên test>" --workers=1`.
- e2e app thật: `e2e-real/`, WebdriverIO với tauri-driver, trên macOS, Windows và Linux. Workflow `real-app-e2e.yml` chạy tay, mỗi phase một lần.
- Test với Claude thật là test Rust bị `ignore`. Chỉ chạy tay, từng test một, với model nhỏ nhất.
- CI (`ci.yml`) chạy kiểu, kiểm, clippy, test Rust trên ba hệ điều hành, và e2e giao diện.

## Tài liệu

- `docs/<module>.html`: trang flow của từng module. Mỗi flow có cách kích hoạt, kết quả, test e2e và quyết định.
- `docs/p*-spec.md` và các spec khác: thiết kế và quyết định của từng phase.
- `docs/frd/`: FRD của từng module, đọc ở Cài đặt › Tài liệu.
- Phần "Yêu cầu theo flow" của FRD được `node scripts/frd.mjs` chép từ trang flow. Sửa trang flow rồi chạy lệnh đó; đừng sửa phần chép tay.
- `node scripts/frd.mjs --check` (trong `npm run check`) báo lỗi khi:
  - FRD chậm hơn trang flow của nó;
  - một lệnh của host chưa có trong FRD nào;
  - FRD nêu test e2e hay test Rust không có thật;
  - FRD có liên kết tương đối, vì liên kết đó không dẫn tới đâu trong app.
- Thêm một lệnh host thì thêm nó vào FRD của module, kèm test kiểm nó.

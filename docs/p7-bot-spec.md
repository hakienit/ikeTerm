# Phase 7, gói B: bot chat trong app (IKE-184, IKE-185)

Spec chốt 2026-12-06. Người dùng chọn:

- gói sau API cục bộ là bot chat; trong app trước, kênh ngoài để sau (chưa cần);
- bot là Claude, hiểu câu tự nhiên;
- chat nằm ở một panel bên phải, mở bằng nút trên thanh trên cùng hoặc phím tắt (từ IKE-236; trước đó ở Agents › Bot và một khung nổi);
- việc bot đề xuất được duyệt ngay trong chat, không qua hàng chờ API;
- chỉ người dùng của app ra lệnh (kênh ngoài, khi có, chỉ nghe tài khoản đã gắn).

## 1. Mục tiêu

Người dùng hỏi bot bằng lời thường: quy trình nào đang chạy, lần chạy nào hỏng, task nào chờ. Bot trả lời và đề xuất việc: tạo task, chạy quy trình. Không việc nào bắt đầu trước khi người dùng bấm Duyệt.

## 2. Cách bot hiểu

- Mỗi tin nhắn là một lần gọi `claude -p` của Desktop, model `claude-haiku-5-5` mặc định (Cài đặt › Hỏi Claude đổi được, như hộp hỏi Claude).
- Khi chưa mở repo nào: lần gọi không có công cụ (`--tools ""`). Khi có repo (IKE-258): chỉ ba công cụ đọc `Read`, `Grep`, `Glob` với `--permission-mode dontAsk`, chạy trong repo đầu tiên và `--add-dir` các repo còn lại, nên file ngoài các repo đó bị công cụ từ chối; tên file bí mật (`.env*`, `*.pem`, `*.key`, `id_*`, `credentials*`, `secrets*`...) bị chặn theo mẫu tên, không có Bash, ghi file hay mạng. Còn lại: `--strict-mcp-config`, `--no-session-persistence`. Nó đọc cài đặt của người dùng (`--setting-sources user`), như mọi lần chạy của host: đăng nhập và đường gọi API nằm ở đó. Nó chạy trong thư mục riêng `<data dir>/bot`, không phải một repo, nên không đọc cài đặt của dự án nào. Không MCP, không file session.
- Câu trả lời theo JSON schema (`--json-schema`): `{reply, actions}`. Desktop đọc `structured_output`.
- Desktop gửi kèm một ảnh chụp của host máy này: quy trình, 20 lần chạy mới nhất (trạng thái, tiến độ), 30 task mới nhất (tiêu đề, trạng thái), gate đang chờ, các repo đã mở. Prompt, lời agent và trace không được gửi.
- Giới hạn: bot chỉ thấy ảnh chụp đó. Khi có repo mở, nó tự đọc file trong repo bằng công cụ chỉ-đọc (IKE-258). Hỏi lại sau một lúc thì ảnh chụp mới được gửi.
- Prompt đi qua stdin, không qua argv.

## 3. Đề xuất

- Một câu trả lời có tối đa 3 đề xuất. Mỗi đề xuất là:
  - `task`: `{title, prompt, cwd}`;
  - `run`: `{workflow, task, ticket?, cwd}`.
- Desktop kiểm từng đề xuất. `cwd` phải là một repo đã mở. `workflow` phải có trong `workflow_list`. Tiêu đề tối đa 200 byte. Prompt tối đa 128 KiB, việc của quy trình tối đa 16 KiB. Đề xuất sai không thành thẻ, và bot nói lý do.
- JSON không đọc được thì câu trả lời hiện như chữ thường, không có thẻ.
- Thẻ hiện đủ prompt hoặc việc, và thư mục. Mỗi thẻ duyệt một lần.
  - `task`: Duyệt gọi `task_create` trên host máy này. Task được tạo, chưa chạy.
  - `run`: Duyệt mở hộp Chạy quy trình với quy trình, việc và thư mục cố định. Người dùng chọn quyền và giới hạn; bấm "Duyệt và chạy" là chạy theo đường `wfrun_start` thường.

## 4. Hội thoại

- Lưu trong app (localStorage, 40 lượt mới nhất), nên đóng mở app vẫn còn; nút Xóa hội thoại xóa hết (IKE-255). Trước đây chỉ giữ trong bộ nhớ.
- Mỗi lượt của bot kèm dòng `[Proposed ...]` cho từng thẻ và kết quả duyệt, để "ừ làm đi" có nghĩa và đề xuất đã duyệt không bị đề xuất lại.
- Lịch sử gửi kèm tối đa 32 KiB, bỏ phần cũ nhất trước.
- Mỗi lúc một lần gọi. Có nút Dừng; quá thời gian của Cài đặt › Hỏi Claude thì dừng.
- Chữ của bot hiện như chữ thường, không markdown, không ảnh.

## 5. Chỗ hiện

- **B1** (IKE-184): cách xem "Bot" ở Agents.
- **B2** (IKE-185): khung nổi, mở bằng ⌘⇧K (Ctrl+Shift+K ngoài macOS) ở mọi màn. Cùng hội thoại với Agents › Bot.
- **IKE-236** (2026-12-07): người dùng yêu cầu bỏ cách xem Bot ở Agents. Bot thành panel bên phải như Monitor, đổi được độ rộng, mở bằng nút Bot trên thanh trên cùng hoặc ⌘⇧K. Mở bằng tay thì ô nhập nhận phím ngay. Thẻ đề xuất ghi tên quy trình, không ghi id.

## 6. Kiểm

- `src/lib/bot.check.ts`: dựng prompt, đọc câu trả lời, kiểm đề xuất.
- e2e: mock lệnh `bot_ask`, một spec cho thẻ task và thẻ run.
- Một test thật, chạy bằng tay, với `--model claude-haiku-5-5`: câu trả lời đúng schema dưới CLAUDE.md của người dùng.

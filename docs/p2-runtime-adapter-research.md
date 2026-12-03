# Phase 2: nghiên cứu cách điều khiển Claude Code có cấu trúc

Ngày 2026-12-03. Phục vụ Phase 2 (IKE-102, Hợp đồng Runtime Adapter); discovery mục 7 yêu cầu nghiên cứu này trước khi thiết kế. Nguồn: tài liệu chính thức `code.claude.com/docs`, do một agent tra cứu, kèm kiểm tra `claude --help` trên máy này (Claude Code 2.1.332). Ký hiệu: **[V]** trích nguyên văn từ trang đã đọc, **[S]** diễn giải từ bản tóm tắt (cần đối chiếu trang), **[U]** chưa xác nhận được.

## 1. Chế độ không tương tác `claude -p`

- Cờ liên quan [V]: `--print/-p`, `--output-format text|json|stream-json`, `--input-format text|stream-json`, `--include-partial-messages`, `--max-turns`, `--max-budget-usd`, `--model`, `--permission-mode` (`default`, `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions`, `manual`), `--allowedTools`, `--disallowedTools`, `--tools`, `--permission-prompt-tool` (tên MCP đầy đủ), `--permission-prompts host|none`, `--append-system-prompt[-file]`, `--resume`, `--continue`, `--session-id` (phải là UUID), `--fork-session`, `--mcp-config`, `--settings` (tệp hoặc JSON nhúng), `--add-dir`, `--no-session-persistence`, `--include-hook-events`.
- Luồng sự kiện `stream-json`: `system/init` (đầu tiên; model, tools, MCP) [V]; `system/api_retry` (có phân loại lỗi `authentication_failed`, `billing_error`, `rate_limit`, `overloaded`) [V]; `stream_event` (khi có `--include-partial-messages`) [V]; `assistant` và `user` (khối `tool_use`, `tool_result`) [V]; `result` (văn bản cuối, `total_cost_usd`, `session_id`, `usage`, `modelUsage`, `permission_denials`, `is_error`; các subtype `success`, `error_max_turns`, `error_during_execution`, `error_max_budget_usd`) [V/S]; `rate_limit_event` với `status` `allowed`, `allowed_warning`, `rejected` [S]. Không có một trang nào cho bảng trường đầy đủ.
- Biết gì: session id từ `init` hoặc `result`, hoặc đặt trước bằng `--session-id` [V]; chi phí chỉ là ước lượng phía máy khách, "can differ from your actual bill" [V]; lỗi: thoát mã khác 0, lỗi trong lúc chạy (thiếu xác thực) in ra như `result` trên stdout [V].
- Cần duyệt quyền mà không có TTY: lời gọi cần duyệt **bị từ chối** nếu không có ai duyệt, tiến trình không treo; `--permission-prompts none` từ chối ngay [V]. Có "permission host" (`--permission-prompt-tool` hoặc `canUseTool` của SDK) thì chạy chờ host trả lời [V].
- Huỷ: SIGINT kết thúc lượt; SIGTERM thoát mã 143, lượt đang chạy không có `result`, các cây tiến trình Bash bị giết [V]. Đóng stdin: tiến trình có thể ở lại chờ việc nền tối đa 10 phút (`CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS`) [V].
- Nhiều lượt trong một tiến trình: có ở mức SDK ("streaming input"); lược đồ dòng stdin thô của `--input-format stream-json` **[U]**, tài liệu chỉ cho ví dụ ở mức SDK.
- `--bare`: "never reads OAuth credentials or the system keychain" [V]: chế độ này cần khoá API, **không** dùng đăng nhập đăng ký của người dùng; tài liệu nói nó sẽ thành mặc định của `-p` trong một bản sau [V]. Tắt cả hook, CLAUDE.md, bộ nhớ và `.mcp.json`.

## 2. Agent SDK (TypeScript, Python)

- Gói `@anthropic-ai/claude-agent-sdk` và `claude-agent-sdk` [S]. Thêm so với `-p`: hook dạng hàm gọi lại, `canUseTool`, `interrupt()`, nhập luồng, đổi chế độ quyền giữa chừng [S]. Nó **chạy tệp nhị phân Claude Code** làm tiến trình con ("A library that runs the Claude Code binary") [V]. Rust không dùng được SDK; tài liệu nói muốn điều khiển từ ngôn ngữ khác thì "run the CLI as a subprocess with the `-p` flag and `--output-format json`" [V].
- Xác thực mà tiến trình đọc, theo thứ tự [V]: biến đám mây; `ANTHROPIC_AUTH_TOKEN`; `ANTHROPIC_API_KEY` ("In non-interactive mode (-p), the key is always used when present"); `apiKeyHelper`; `CLAUDE_CODE_OAUTH_TOKEN`; hồ sơ liên đoàn; cuối cùng là đăng nhập đăng ký từ `/login`. Lưu ở Keychain (macOS) hoặc `.credentials.json`; `CLAUDE_CONFIG_DIR` tách từng tài khoản [V].
- **Điều khoản (rủi ro tuân thủ).** Hai phía cùng có trong tài liệu: được phép "an end user signing in to the unmodified Claude Code binary with their own Claude subscription"; bị hạn chế: "Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK", "may not collect, store, or intermediate Claude.ai credentials or session tokens", và nhà phát triển SDK "should use API key authentication". **[U]** trường hợp một ứng dụng bên thứ ba chạy chính tệp `claude` đã cài của người dùng bằng đăng nhập có sẵn của họ: tài liệu không quyết, chỉ nói liên hệ bán hàng. Ranh giới nhãn hiệu: được nói "runs Claude Code", không dùng "Claude Code" trong tên sản phẩm; không sửa tệp nhị phân [V].

## 3. Hook

- 34 sự kiện, gồm `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PermissionRequest`, `PostToolUse`, `Notification` (khớp `permission_prompt`, `idle_prompt`, `agent_completed`), `SubagentStart`, `SubagentStop`, `Stop`, `SessionEnd` [S].
- Cấu hình theo từng lần chạy bằng `--settings '<JSON>'` [V]; chạy ngoài chế độ bare [V]. Nhận JSON trên stdin: `session_id`, `transcript_path`, `cwd`, `permission_mode`, `hook_event_name`, và trường riêng từng sự kiện (`tool_name`, `tool_input`, `last_assistant_message`...) [V/S].
- Chặn và quyết định: mã thoát 2 chặn một số sự kiện; `PreToolUse` trả `permissionDecision` `allow|deny|ask|defer`; `PermissionRequest` trả `decision.behavior` `allow|deny`; `defer` chỉ có ở `-p` và khi lượt chỉ có một lời gọi công cụ [S].
- Quan sát từ ngoài một phiên TUI: hook bắn ra được cho cả phiên tương tác; `--include-hook-events` đưa sự kiện hook vào luồng `stream-json` [V].

## 4. Phiên nền và dữ liệu trên đĩa

- Lệnh [V]: `claude --bg` (không đi cùng `-p`), `claude agents --json`, `claude attach`, `claude logs`, `claude stop`, `claude respawn`, `claude rm`, `claude daemon ...`. Gửi lượt tiếp vào phiên nền đang chạy: `claude --resume <id> "prompt"` mở `attach` ở terminal; không có TTY thì "sends nothing and exits with status 1" [S]. Giao việc vào phiên đang chạy qua socket (`CLAUDE_CODE_MESSAGING_SOCKET`): định dạng sau dòng xác thực **[U]**.
- Trên đĩa: `~/.claude/projects/<project>/<session>.jsonl` là bản ghi, "The entry format is internal to Claude Code and changes between versions" [V]; `~/.claude/sessions/` có một tệp nhỏ cho mỗi phiên đang chạy (tên `<pid>.json` và định dạng **không** được tài liệu hoá [U]); `jobs/<id>/state.json` "is not a stable interface", nên đọc `claude agents --json` [S]. **Hệ quả cho ikeTerm:** `agentwatch` (đọc `sessions/<pid>.json`) dựa trên định dạng nội bộ.

## 5. Đã có sẵn trong Claude Code, không làm lại

Subagent (công cụ `Agent`; loại `general-purpose`, `Explore`, `Plan`; tuỳ biến bằng `.claude/agents/`, `--agents`, plugin); **workflow động** ("a JavaScript script that orchestrates many subagents at once", `agent()`, `pipeline()`, `parallel()`, từ khoá `ultracode`, tối đa 16 agent song song, 1000 lời gọi `agent()` mỗi lần chạy; trong `-p` cần luật cho phép `Workflow`) [V]; `/goal`, `/loop`, tác vụ định kỳ; kỹ năng, plugin, MCP [V]. Điều này chạm trực tiếp Phase 3 (Orchestrator) và Phase 4 (Workflow Platform).

## 6. Giới hạn dùng và chi phí

`result` có `total_cost_usd` và `modelUsage` (ước lượng; `usage` không gồm subagent) [V]. Thông báo giới hạn dạng văn bản ("You've hit your session limit · resets 3:45pm") [V]; tín hiệu có cấu trúc: `rate_limit_event`, `system/api_retry` với `error: rate_limit`, trường `error` của tin trợ lý [S]. Đơn vị `resetsAt`, `utilization` và kênh báo giới hạn trong `result` của `-p`: **[U]**. Phiên nền dùng hạn mức đăng ký như phiên tương tác [S].

## 7. Lưu ý

- Hai tiến trình cùng `--resume` một phiên có thể mất tin nhắn của một bên [V]; phiên tạo bằng `-p` ẩn khỏi `--continue` và bộ chọn nhưng vẫn `--resume` theo id [V]. Thư mục làm việc bị xoá giữa chừng: phiên vẫn chạy, lệnh shell lỗi [V]. `--add-dir` chỉ cấp quyền tệp, không nạp cấu hình `.claude/` của thư mục đó [V].
- Môi trường: `CLAUDE_CONFIG_DIR` cho từng tài khoản; đăng nhập Console không có khoá API lưu ngoài thư mục cấu hình nên không được tách [V]; `CLAUDE_CODE_PROJECT_DIR_NAME` "suits a host that embeds Claude Code"; `CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST` dành cho nền tảng nhúng và làm Claude Code bỏ qua biến chọn nhà cung cấp và xác thực trong settings [V].
- Tự cập nhật nền (`DISABLE_AUTOUPDATER=1` để tắt); trên ổ mạng, phiên đang chạy có thể sập khi tệp nhị phân bị thay [V]. Telemetry: `DISABLE_TELEMETRY` đặt `0`/`false` vẫn là tắt [V]. Bản ghi là văn bản thô, giữ 30 ngày (`cleanupPeriodDays`) [V].

## 8. So sánh bốn cách (theo tài liệu; không có khuyến nghị)

| Cách | Kết quả có cấu trúc | Nhập tiếp | Quyền | Huỷ | Dùng đăng nhập có sẵn | Độ ổn định giao diện | Rủi ro chính |
| --- | --- | --- | --- | --- | --- | --- | --- |
| (a) `claude -p --output-format stream-json`, một tiến trình mỗi lượt | NDJSON, `result` có chi phí và `session_id` | Tiến trình mới `--resume <id>`, cờ phải truyền lại | Cờ cho phép, `--permission-mode`, hook; không ai duyệt thì từ chối | SIGINT hết lượt; SIGTERM mã 143 | Có (không dùng `--bare`) | Cờ có tài liệu; lược đồ sự kiện chỉ một phần | Khởi động lạnh mỗi lượt; resume đồng thời mất tin |
| (b) Tiến trình dài, nhập luồng (`--input-format stream-json`) | Một `result` mỗi lượt | Có, nhiều tin trong một tiến trình | Gọi lại phía host (`--permission-prompt-tool`) | `interrupt()`, đóng stdin | Có | Cờ có tài liệu; lược đồ stdin thô **[U]** | Giao thức thô chưa có tài liệu đầy đủ |
| (c) SDK trong một tiến trình phụ (Node hoặc Python) | `SDKMessage` có kiểu | Nhập luồng, resume | `canUseTool`, hook, `permissionMode` | `interrupt()` | Có, nhưng chính sách bên thứ ba áp dụng | Có tài liệu, có phiên bản | Điều khoản và xác thực; thêm một runtime |
| (d) Giữ TUI trong PTY, đọc hook và tệp `~/.claude` | JSON của hook; bản ghi nội bộ | Phím gõ (đã loại) hoặc `--resume` sau | Hook `PermissionRequest`, `PreToolUse` | Không có cách không gõ phím trong tài liệu **[U]** | Có | Hook có tài liệu; bản ghi và `sessions/` là nội bộ | Định dạng nội bộ đổi giữa các bản |

## 9. Điều ikeTerm đã làm và nghiên cứu này nói về nó

Hôm nay mỗi tab Claude chạy TUI trong PTY của host, và ikeTerm đọc `~/.claude/sessions/<pid>.json` (nội bộ, không ổn định) cho trạng thái. Đường (a) thay phần "giao việc và nhận kết quả" bằng giao diện có tài liệu, không cần gõ phím; hook (qua `--settings`) cho trạng thái có cấu trúc kể cả trên tab TUI. Cả hai chạy chính tệp `claude` đã cài của người dùng với đăng nhập có sẵn, như các tab hôm nay.

## 10. Nguồn

headless, cli-reference, agent-sdk (overview, typescript, python, streaming-vs-single-mode, user-input, cost-tracking), hooks, sessions, agent-view, claude-directory, cross-session-messaging, authentication, legal-and-compliance, permission-modes, env-vars, errors, workflows, setup; tất cả dưới `https://code.claude.com/docs/en/`.

## 11. Đã xác nhận bằng một lần chạy thật (2026-12-03, Claude Code 2.1.332)

Xem `docs/p2-runtime-adapter-spec.md` mục 11. Tóm tắt: `claude -p --output-format stream-json --verbose` với prompt trên stdin chạy được; các trường đọc ở `system/init`, `rate_limit_event`, `result` khớp tài liệu; `rate_limit_info.overageStatus` có thể là `rejected` khi `status` là `allowed`. Các [U] còn lại: `--verbose` có bắt buộc không, kênh báo hết hạn mức trong `result` (chỉ biết thông điệp văn bản), lược đồ stdin của `--input-format stream-json` (không dùng).


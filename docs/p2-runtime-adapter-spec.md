# Phase 2: Hợp đồng Runtime Adapter

Linear: IKE-102 (epic) và các gói W1 đến W6 cùng gói QA (con của IKE-102). Nguồn: `docs/product-goal-v2-discovery.md` mục 3, 5 và 7; nền: `docs/p1-agent-ops-spec.md`; nghiên cứu: `docs/p2-runtime-adapter-research.md` (đọc trước, các ký hiệu [V] [S] [U] của nó dùng lại ở đây).

## 1. Mục tiêu và ngoài phạm vi

Mục tiêu: host giao việc cho một agent, nhận trạng thái và kết quả **có cấu trúc**, và dừng nó, không dựa vào gõ phím. Adapter đầu tiên là Claude Code. Hợp đồng không được đúc theo riêng Claude.

Ngoài phạm vi Phase 2: giao diện xem luồng tin nhắn của một lần chạy; orchestrator và giao việc tự động giữa các agent (Phase 3); workflow (Phase 4); runtime thứ hai thật (chỉ một adapter giả để kiểm hợp đồng); host từ xa; duyệt quyền tương tác từ ikeTerm (cầu nối `--permission-prompt-tool` qua MCP, để phase sau); đọc hay lưu token đăng nhập.

## 2. Quyết định đã chốt (hỏi người dùng 2026-12-03)

| Câu hỏi | Quyết định |
| --- | --- |
| Cách điều khiển Claude Code | **Hai chế độ.** *Headless*: một tiến trình `claude -p --output-format stream-json` cho mỗi Execution, nhận sự kiện có cấu trúc, tiếp lượt bằng `--resume` (tiến trình mới). *Interactive*: TUI trong PTY của host như tab hôm nay, trạng thái qua hook (`--settings`), cho việc người dùng muốn xem và can thiệp. |
| Chạy ở đâu | **Trong host**, một mô-đun Rust sau trait `RuntimeAdapter`. Host đã giữ tiến trình và nhật ký; không thêm dịch vụ nền. Adapter spawn `claude` làm tiến trình con của host. |
| Phạm vi hợp đồng | **Trait chung + adapter Claude + một adapter giả** cho test (chạy một lệnh cố định, phát sự kiện mô phỏng). Adapter giả chứng minh hợp đồng không mang hình Claude và cho test không cần Claude thật. Runtime thứ hai thật để phase sau. |
| Xác thực và quyền | **Đăng nhập có sẵn** của người dùng (chính tệp `claude` đã cài, như tab hôm nay; ikeTerm không đọc, không lưu token). **Quyền công cụ đặt trước theo Task** (chế độ quyền + danh sách cho phép/cấm); lời gọi bị từ chối được báo lại trong kết quả. |

Hệ quả và giới hạn:

- **Rủi ro điều khoản (nêu rõ).** Tài liệu của Anthropic cấm bên thứ ba cung cấp đăng nhập claude.ai hoặc chuyển tiếp yêu cầu qua thông tin đăng nhập đăng ký, và không nói rõ trường hợp một ứng dụng chạy tệp `claude` của chính người dùng ([U], nghiên cứu mục 2). ikeTerm là công cụ cá nhân; adapter không thu thập hay chuyển tiếp thông tin đăng nhập, không dùng `--bare` (chế độ đó không đọc đăng nhập đăng ký), không sửa tệp nhị phân. Nếu ikeTerm tới lúc phân phối rộng thì phải xác nhận lại với Anthropic.
- **Không dùng** `--bare`, khoá API (adapter bỏ `ANTHROPIC_API_KEY` khỏi môi trường như `pty.rs` đã làm cho tab, trừ khi tài khoản được đặt khác), Agent SDK, `--bg`, hay ghi tệp trong `~/.claude`.
- Mọi thử nghiệm Claude thật: **một test có tên**, `--model claude-haiku-5-5`, tài khoản hệ thống, chạy tay, không bao giờ trong CI.

## 3. Hiện trạng đã kiểm

- Host chạy mỗi Execution như một phiên PTY (`execution.start` nhận `argv`/`cwd`/`env` do Desktop dựng, có thể chứa prompt; D2 của QA: đối số hiển thị bị cắt 512 byte).
- Trạng thái agent đọc qua `~/.claude/sessions/<pid>.json` (`host/agentwatch.rs`), định dạng nội bộ, không ổn định ([U] trong tài liệu).
- Không có giao diện có cấu trúc để giao việc hay nhận kết quả; kết quả của Task suy từ mã thoát (Phase 1, mục 10 của spec p1).

## 4. Hợp đồng `RuntimeAdapter`

Trait trong host (`src-tauri/src/host/runtime/`), đồng bộ như phần còn lại của host (luồng và kênh `mpsc`, không async).

```text
trait RuntimeAdapter: Send + Sync {
    fn kind(&self) -> &'static str;                 // "claude", "fake"
    fn caps(&self) -> AdapterCaps;                  // modes, resume, structured_usage, permission_rules
    fn start(&self, req: RunRequest, sink: Arc<dyn RunSink>) -> Result<RunHandle, RuntimeError>;
}
RunHandle { fn cancel(&self), fn id(&self) }        // cancel là yêu cầu; kết thúc báo qua sink
RunSink   { fn event(&self, e: RunEvent) }          // gọi từ luồng của adapter
```

`RunRequest`: `execution` (id), `cwd`, `prompt`, `mode` (`headless` | `interactive`), `model` (tuỳ chọn), `permissions { mode, allow[], deny[] }`, `resume` (id phiên của runtime, tuỳ chọn), `account` (thư mục cấu hình của runtime, tuỳ chọn), `limits { max_turns, max_budget_usd }` (tuỳ chọn), và với *interactive* thêm `launch` (argv, env, kích thước terminal như `Spawn` của P0).

`RunEvent` (cái mà mọi adapter phải nói được):

| Sự kiện | Nghĩa |
| --- | --- |
| `Started { runtime_session, version }` | tiến trình chạy; id phiên của runtime (Claude: `session_id`), phiên bản runtime (Claude: `claude_code_version`) |
| `State(Running \| Waiting \| Idle)` | trạng thái quan sát; `Waiting` khi runtime chờ người dùng (duyệt quyền, hỏi) |
| `ToolDenied { tool }` | một lời gọi công cụ bị từ chối vì chưa được phép (chỉ tên công cụ, không đối số: có thể chứa bí mật) |
| `Usage { cost_usd, turns }` | chi phí ước lượng và số lượt (chi phí là ước lượng phía máy khách [V]). `turns` là `num_turns` của CLI, chép nguyên: đo ở CLI 2.1.355 (IKE-358), nó bằng số dòng `user` của luồng (kết quả công cụ) cộng một, còn `--max-turns` đếm số lần model trả lời. Vì vậy `turns` có thể lớn hơn giới hạn dù giới hạn vẫn giữ: với `--max-turns 2`, một lần chạy hai lệnh Bash dừng `error_max_turns` sau 2 lần trả lời và báo 3; một lần chạy có `--json-schema` (bước của quy trình) thành công sau 2 lần trả lời và cũng báo 3 |
| `Limit { kind, resets_at }` | runtime báo hết hạn mức (`session`, `weekly`, `credits`...); `resets_at` nếu biết |
| `Finished { outcome, result, exit_code }` | luôn là sự kiện cuối, đúng một lần |

`outcome`: `Succeeded` · `Failed { reason }` · `Cancelled` · `LimitReached`. `result` là văn bản cuối, tối đa 16 KiB (cắt có đánh dấu). Quy tắc: bộ phân tích **dung thứ** (loại sự kiện hay trường lạ bị bỏ qua, không làm hỏng lần chạy), luôn có đúng một `Finished` kể cả khi tiến trình chết bất thường (mã thoát và dòng cuối stderr làm lý do).

Adapter không biết Task, DB hay giao thức: chỉ nhận `RunRequest` và nói qua `RunSink`. Lớp `host/tasks.rs` nối các sự kiện vào Execution (mục 6).

## 5. Adapter Claude Code

### 5.1. Headless

- Lệnh: `claude -p --output-format stream-json --verbose --session-id <uuid> [--model m] [--permission-mode p] [--allowedTools ...] [--disallowedTools ...] [--max-turns n] [--max-budget-usd x] [--resume id]`, prompt qua đối số cuối hoặc stdin (chọn ở W3 theo độ dài và thoát ký tự), thư mục làm việc = `cwd` của Task. `--verbose` cần cho stream-json ([U] có bắt buộc không: kiểm ở W3 với `claude --help` và một lần chạy thật).
- Môi trường: như `build_launch` cho tab (`CLAUDE_CONFIG_DIR` theo tài khoản, bỏ `ANTHROPIC_API_KEY`, bỏ `CLAUDECODE`), cộng `DISABLE_AUTOUPDATER=1` cho tiến trình con để host không bị thay tệp nhị phân giữa chừng [V].
- Phân tích NDJSON: `system/init` → `Started`; `assistant`/`user` → (không phát cho khách; chỉ đếm); `system/api_retry` với `rate_limit` → ghi nhật ký; `rate_limit_event` `rejected` → `Limit`; `result` → `Usage` + `Finished` (subtype `success` → `Succeeded`; `error_max_turns`, `error_max_budget_usd`, `error_during_execution` → `Failed` kèm lý do; `permission_denials` → các `ToolDenied`); các cờ `is_error`.
- Huỷ: SIGINT, đợi ngắn, rồi SIGTERM, rồi giết cây tiến trình (Windows: kết thúc cây qua job object hoặc `taskkill /T`); `outcome = Cancelled`. Host sập: tiến trình con phải chết theo (nhóm tiến trình trên Unix, job object trên Windows), nếu không Execution `lost` mà tiến trình vẫn chạy.
- Tiếp lượt: một Execution mới của cùng Task với `resume = runtime_session` của lần trước; không bao giờ hai tiến trình cùng `--resume` một phiên (có thể mất tin nhắn [V]).

### 5.2. Interactive (TUI + hook)

- Phiên PTY của host như Phase 1; adapter thêm `--settings '<JSON>'` với hook `PreToolUse`, `PermissionRequest`, `Notification` (`permission_prompt`, `idle_prompt`), `Stop` và `SessionEnd`; mỗi hook chạy `iketerm --adapter-hook <execution> <event>` (cùng kiểu `--keep-primary-hook` đã có), đọc JSON trên stdin và báo về host qua socket với token trong `host.json` (lệnh `runtime.event`, cùng người dùng hệ điều hành, không mở cổng).
- Ánh xạ: `PermissionRequest` hoặc `Notification permission_prompt` → `State(Waiting)`; `Stop`/`idle_prompt` → `State(Idle)`; `PreToolUse` → `State(Running)`; `SessionEnd` → `Finished`.
- Thay phần của `agentwatch` (đọc `sessions/<pid>.json`) cho các Execution do adapter chạy; tab thường vẫn dùng `agentwatch` như hôm nay.

## 6. Thay đổi mô hình và giao thức (cộng thêm, không đổi `PROTO`)

- `Execution` thêm: `runtime` (`terminal` cho cách Phase 1, `claude`, `fake`), `mode` (`headless` | `interactive` | `terminal`), `runtime_session` (thay `claude_session`; giữ cột cũ, đọc cả hai), `cost_usd`, `turns`, `result` (≤ 16 KiB), `denied` (danh sách tên công cụ). Migration 3 (cộng thêm). Execution headless không có phiên PTY: `session` là `run:<execution id>` (không nằm trong `list` của host).
- `execution.start` mở rộng: `runtime`, `mode`, `model`, `permissions`, `limits`, `resume`; thiếu `runtime` thì là `terminal` như Phase 1 (tương thích). Prompt của Execution headless lấy từ `Task.prompt` ở host: Desktop không phải gửi prompt qua `argv` nữa (xử lý tận gốc D2 của QA).
- `hello` thêm `runtimes: ["terminal","claude"]` (`"fake"` chỉ có ở bản debug). `caps` thêm `"runtime"`.
- Kết quả của Task: `Succeeded` → `succeeded`; `Failed`, `LimitReached` → `failed` (kèm lý do trong Execution); `Cancelled` → theo luật huỷ của Phase 1. Quy tắc "Claude tương tác thoát 0 khi người dùng đóng nó" của Phase 1 chỉ còn cho `terminal`.
- Sự kiện: `task_event` có thêm `execution.state`, `execution.usage`, `execution.limit`, `execution.tool_denied`; nhật ký sự kiện ghi cùng loại (không có `prompt`, không có đối số công cụ, không có văn bản kết quả). Không đẩy luồng tin nhắn (ngoài phạm vi).
- Host khởi động lại: Execution headless còn mở thành `lost` (như Phase 1); tiến trình con đã chết cùng host (mục 5.1).

## 7. Kế hoạch (gói việc, mỗi gói một ticket con của IKE-102)

| Gói | Việc | Xong khi |
| --- | --- | --- |
| W1 | Hợp đồng và mô hình: trait, kiểu, `RunSink`, bộ đăng ký adapter; `Execution` mở rộng (migration 3); adapter giả; test hợp đồng (đúng một `Finished`, huỷ, lỗi) | clippy sạch, test hợp đồng xanh trên adapter giả, migration kiểm trên DB cũ |
| W2 | Host: `execution.start` mở rộng, `hello.runtimes`, nối sự kiện adapter vào Execution và Task, huỷ, `lost`; kiểm bằng adapter giả qua socket thật | test host qua socket thật xanh, host cũ không lỗi |
| W3 | Adapter Claude headless: dựng lệnh, môi trường, bộ phân tích dung thứ, ánh xạ, huỷ, giết cây; fixture NDJSON; test thật `ignore` (haiku, một test có tên) | test fixture xanh 3 OS; test thật chạy tay một lần, kết quả ghi lại |
| W4 | Adapter Claude interactive: `--settings` hook, `iketerm --adapter-hook`, lệnh `runtime.event`, ánh xạ trạng thái | test với hook giả qua socket thật xanh; chạy tay một phiên thật |
| W5 | Desktop: lệnh Tauri và kiểu cho `execution.start` mới, `runtime_list`, chuyển sự kiện; bật theo cap | test link với host có và không có cap xanh |
| W6 | Kiểm thật và tài liệu: kịch bản `e2e-real` với adapter giả (không cần Claude) trên 3 hệ, HANDOFF, spec | CI ba hệ xanh, `real-app-e2e` xanh |
| QA | Một vòng QA cuối phase (quy tắc đã chốt): agent độc lập, kiểm tay, test Claude thật có tên | báo cáo ghi đã kiểm và chưa kiểm |

Thứ tự: W1 → W2 → W3 → W4 → W5 → W6 → QA. Mỗi gói hỏi spec riêng, tạo ticket trước khi làm, commit có mã ticket, đóng khi CI xanh và ghi cả phần chưa kiểm.

## 8. Rủi ro

- **Lược đồ `stream-json` chỉ có tài liệu một phần** ([S] và [U] trong nghiên cứu). Giảm: bộ phân tích dung thứ, fixture từ chính đầu ra của `claude` đã cài (ghi phiên bản vào nhật ký), kiểm một lần chạy thật, và ghi `claude_code_version` mỗi lần.
- **Điều khoản** (mục 2).
- **Giết cây tiến trình và tiến trình mồ côi** khác nhau giữa ba hệ điều hành; chỉ macOS thử tay được (đã biết từ P0).
- **Hook interactive cần đường báo về host**: một lệnh mới trên socket, xác thực bằng token, cùng người dùng. Phải kiểm kỹ để một tiến trình khác không giả sự kiện (cùng giới hạn tin cậy với phần còn lại của socket).
- **Chi phí và hạn mức**: ước lượng, không phải hoá đơn [V]; chạy tự động dùng chung hạn mức với phiên tương tác của người dùng. Phase 2 chỉ báo, không giới hạn thay người dùng (trừ `max_turns`, `max_budget_usd` do Task đặt).
- **Chưa xác nhận [U]**: lược đồ stdin của `--input-format stream-json` (không dùng ở Phase 2), kênh báo hết hạn mức trong `result` của `-p`, `--verbose` có bắt buộc không.

## 9. Quyết định thêm khi làm W1 (hỏi người dùng 2026-12-03)

- **Adapter giả** điều khiển bằng **kịch bản JSON trong prompt**: danh sách bước `{ "after_ms": 50, "event": "...", ... }` với các `event` `started`, `state`, `tool_denied`, `usage`, `limit`, `finished`, và hai bước mô phỏng tiến trình lạ: `die` (kết thúc mà không nói) và `hang` (treo tới khi huỷ). Chỉ có trong bản debug và test (`#[cfg(any(test, debug_assertions))]`), nên không bản phát hành nào mang nó. Kịch bản sai bị từ chối lúc bắt đầu (`Invalid`), tối đa 100 bước, mỗi độ trễ tối đa 60 giây.
- **`result` và danh sách công cụ bị từ chối** chỉ ở `host.db`; ra ngoài chỉ qua `task.get` (và kết quả các lệnh trả Execution đầy đủ). Không vào `task.list`, không vào `task_event` (đã bỏ khỏi Execution trong push), không vào nhật ký. `result` cắt ở 16 KiB (có dấu `… [cut]`), danh sách giữ 64 tên, mỗi tên tối đa 128 byte.
- **Dữ liệu cũ:** migration 3 chỉ cộng cột (`runtime`, `mode`, `runtime_session`, `cost_usd`, `turns`, `result`, `denied`); `claude_session` giữ nguyên; `Execution.runtime_session` đọc `COALESCE(runtime_session, claude_session)`; hàng cũ đọc ra `runtime = terminal`, `mode = terminal`. Một Execution từ host cũ (không có các trường mới) đọc ra như vậy.
- **Bảo đảm của hợp đồng (làm ở `Registry::start`, nên mọi adapter đều có):** đúng một `Finished` và là sự kiện cuối; sự kiện sau `Finished` bị bỏ; adapter buông sink mà chưa nói run kết thúc thế nào (luồng chết, tiến trình biến mất) thì sink nói `Failed`; lỗi `start` không để lại sự kiện nào; yêu cầu so với `caps` (chế độ, `resume`) trước khi chạy gì.

## 10. Quyết định thêm khi làm W2 (hỏi người dùng 2026-12-03)

- **Tiếp lượt:** `execution.start` nhận `resume: "last"` (host lấy `runtime_session` của lần chạy gần nhất cùng runtime; không có thì `invalid_args`; giá trị khác `"last"` cũng `invalid_args`) và `prompt` tuỳ chọn, chỉ cho lần chạy này, **không lưu** (`Task.prompt` giữ nguyên).
- **Hết hạn mức:** Task `failed`; Execution ghi `outcome = limit_reached`, `limit_kind` và `limit_resets_at` (nếu runtime nói). Không thêm trạng thái Task mới.
- **Lý do thất bại:** cột `failure` công khai (câu ngắn do adapter tự viết, không trích văn bản của agent, cắt 200 byte), có trong push và nhật ký.
- **Thêm theo thiết kế (không phải câu hỏi):**
  - Migration 4 cộng cột `outcome`, `failure`, `limit_kind`, `limit_resets_at`, `run_phase`.
  - `ExecutionStart`: `session`, `cols`, `rows`, `argv` thành tuỳ chọn (cần khi `runtime` vắng hoặc `terminal`, như Phase 1); thêm `runtime`, `mode` (mặc định `headless`), `model`, `permissions`, `limits`, `resume`, `prompt`, `account`.
  - `hello` thêm cap `runtime` và `runtimes`. `ensure_host` giữ host chỉ khi nó có cap `runtime` (host 0.0.10 rảnh được thay).
  - Run của runtime có phiên tên `run:<execution id>`, không nằm trong `list` của host.
  - Kết quả Task theo `outcome` khi có (`succeeded` là `succeeded`; mọi kết thúc khác, kể cả `cancelled` dưới một Task còn hoạt động, là `failed`), theo mã thoát khi không có (run terminal).
  - Sự kiện mới: `execution.state`, `execution.usage`, `execution.tool_denied`, `execution.limit`. Nhật ký giữ trạng thái, số, tên công cụ bị từ chối và `failure`; không có kết quả, prompt hay văn bản của agent.
  - Host có run đang chạy **không rảnh** (không tự thoát sau thời hạn rảnh) và `shutdown` kill huỷ các run (qua adapter) trước khi dừng terminal.
  - Một Task một run tại một thời điểm (`exists`), như Phase 1.
  - Lỗi sau khi Execution đã tạo (kịch bản sai, adapter không chạy được) kết thúc Execution `failed` kèm lý do, không bỏ rơi Execution `starting`.

## 11. Quyết định thêm khi làm W3 (hỏi người dùng 2026-12-03) và điều đã đo

- **Quyền mặc định khi Task không ghi:** `default` (chỉ đọc được; viết file và chạy lệnh bị từ chối và được báo qua `ToolDenied`). Adapter **từ chối** `bypassPermissions` (một run tự động không được bỏ qua quyền) và mọi chế độ Claude Code không có.
- **Thời gian tối đa của một run:** mặc định **2 giờ**, Task đặt khác bằng `limits.maxSeconds`. Quá hạn: dừng theo bước (SIGINT, rồi SIGTERM, rồi SIGKILL, mỗi bước 3 giây) và kết thúc `failed` với lý do "the run took longer than the maximum time (N seconds)".
- **Test Claude thật:** chạy một lần khi W3 xong (`real_claude_headless_haiku`, haiku, một prompt ngắn trong thư mục tạm, đăng nhập có sẵn). Kết quả: đạt (Started có session và phiên bản `2.1.332`, Finished `Succeeded` với "pong", mã thoát 0, 13,8 giây cho cả hai lần gọi).
- **Prompt vào bằng stdin**, không vào đối số (đối số hiện trong `ps` cho mọi tiến trình của máy).
- **Lệnh:** `claude -p --output-format stream-json --verbose --session-id <uuid mới> | --resume <id> --permission-mode <mode> [--model m] [--allowedTools ...] [--disallowedTools ...] [--max-turns n] [--max-budget-usd x]`. Không `--bare`, không `--dangerously-skip-permissions`, không `--no-session-persistence` (cần để `--resume`). Môi trường như tab: bỏ `ANTHROPIC_API_KEY` (trừ khi yêu cầu đặt lại), bỏ `CLAUDECODE` và `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_CONFIG_DIR` theo tài khoản, `DISABLE_AUTOUPDATER=1`.
- **Tìm `claude`:** PATH của login shell của người dùng (host do app bật có PATH trần), rồi PATH của host, rồi `~/.local/bin`, `~/.claude/local`, `~/.npm-global/bin`. Không có thì `Unavailable`.
- **Kết thúc:** `result` của Claude quyết định (không đợi tiến trình thoát; tiến trình không thoát trong 15 giây sau `result` thì bị dừng, câu trả lời vẫn đúng). Không có `result`: huỷ thì `Cancelled`, quá hạn thì `Failed`, còn lại `Failed` với "claude exited with code N before it answered" hoặc "claude is not signed in" khi stderr nói vậy. Lời lý do là câu của adapter, không trích văn bản của agent hay stderr. Hết hạn mức: nhận qua `rate_limit_event` có `status = rejected` và qua thông điệp "You've hit your ... limit · resets ...".
- **Không để rác:** khi tiến trình thoát, cả nhóm tiến trình bị kết thúc (Unix: nhóm riêng bằng `setsid`; Windows: `taskkill /T` khi dừng, và một job object `KILL_ON_JOB_CLOSE` để run không sống lâu hơn host). Linux thêm `PDEATHSIG`. macOS và Linux: host khởi động lại đọc `<dữ liệu>/runs/*.json` (pid và giờ bắt đầu) và kết thúc tiến trình mà host đã chết bỏ lại (chỉ khi giờ bắt đầu khớp, để không giết tiến trình khác mang số cũ).
- **Đã đo ở lần chạy thật (cập nhật các [U] của nghiên cứu):** `--verbose` cùng `stream-json` chạy được (có bắt buộc hay không: chưa xác nhận, adapter luôn truyền); dòng `system/init` có `session_id`, `claude_code_version`, `permissionMode`; `rate_limit_event` có `rate_limit_info` với `status`, `rateLimitType`, `resetsAt` (số giây Unix), và một `overageStatus: "rejected"` **không** phải hết hạn mức (adapter chỉ đọc `status`); `result` có `subtype`, `is_error`, `result`, `total_cost_usd`, `num_turns`, `permission_denials`, `terminal_reason`, `stop_reason`; chạy thật còn có các dòng `system/hook_started` và `hook_response` của hook người dùng (có thể in chữ riêng: adapter bỏ qua, fixture đã bỏ). Fixture đã làm sạch: `src-tauri/src/host/runtime/claude/fixtures/haiku-pong-2.1.332.ndjson`.
- **Chưa kiểm:** lỗi giới hạn thật (chưa gặp; chỉ có test với thông điệp tài liệu nêu), `permission_denials` thật (cần một lần chạy bị từ chối công cụ; chưa chạy thêm để không tốn token), Windows thật (job object và `taskkill` chỉ biên dịch trên CI), `--resume` thật.


## 12. Quyết định thêm khi làm W4 (hỏi người dùng 2026-12-03): adapter Claude interactive

- **Phiên là phiên PTY của host**, như tab: `Execution.session` là id phiên Desktop đặt (không phải `run:<id>`); Desktop gửi `execution.start` với `runtime: "claude"`, `mode: "interactive"` cùng `session`, `cols`, `rows`, `argv` (lệnh `claude ...` do Desktop dựng, như Phase 1). Adapter không thêm prompt; Task không bị chặn thêm so với terminal (một Execution chạy một lúc, phiên đang chạy hoặc Execution còn mở trên phiên đó là `exists`).
- **Năm hook, thưa:** `SessionStart`, `UserPromptSubmit`, `PermissionRequest`, `Notification`, `Stop`. Mỗi hook `async` (Claude không đợi), lệnh là `"<iketerm>" --adapter-hook <execution> <event>`. Không dùng `PreToolUse` và `SessionEnd`: mỗi hook là một tiến trình Claude mở, `PreToolUse` mở một tiến trình cho từng công cụ; kết thúc phiên đã có từ phiên PTY.
- **`--settings`:** adapter thêm vào **cuối** `argv`. Nếu `argv` đã có `--settings` là JSON nhúng (dạng `--settings <json>` hoặc `--settings=<json>`, ví dụ hook `--keep-primary-hook` của Phase trước) thì **gộp**: hook của người dùng ở lại, hook của adapter nối sau trong cùng sự kiện. Nếu `--settings` là đường dẫn tệp hoặc không phải đối tượng JSON thì **từ chối** (`invalid_args`) kèm lý do, và Execution kết thúc `failed`: không đọc tệp của người dùng để gộp.
- **Ánh xạ hook thành trạng thái:** `SessionStart` là `Started` (kèm `session_id` của Claude làm `runtime_session`, nên `resume: "last"` dùng được; phase `running`); `UserPromptSubmit` là `running`; `PermissionRequest` và `Notification` loại `permission_prompt` là `waiting`; `Stop` và `Notification` loại `idle_prompt` là `idle`; loại khác bỏ qua. Trạng thái trùng với trạng thái vừa báo thì không báo lại (nhật ký không đầy `execution.state` lặp).
- **Kết thúc theo mã thoát** như Phase 1: phiên kết thúc mã 0 là `succeeded`, mã khác 0 là `failed` ("claude exited with code N"), bị dừng không có mã là `failed` ("claude was stopped"), huỷ qua `execution.cancel` hoặc `task.cancel` là `cancelled` (adapter kill phiên). Phiên biến mất khỏi host là `failed` ("the terminal of the run is gone"). Đóng tab bằng tay kết thúc phiên nên theo cùng quy tắc (mã khác 0 là `failed`). Execution của runtime không đi qua `session.exited` của Phase 1 (`Tasks` bỏ qua phiên có Execution `runtime != terminal`): chỉ adapter báo kết thúc.
- **Tiến trình hook** (`iketerm --adapter-hook`, `src-tauri/src/adapter_hook.rs`): đọc stdin (tối đa 1 MiB), giữ **hai trường** (`session_id`, `notification_type`), **không bao giờ** gửi prompt, thông điệp hay đối số công cụ. Tìm host qua biến môi trường `IKETERM_HOST_DIR` (adapter đặt cho phiên), nối bằng `connect_within(2 giây)` với token trong `host.json` (cùng người dùng hệ điều hành, không mở cổng), gửi lệnh `runtime.event`, **luôn thoát 0**: không host, không biến, host không đáp, stdin hỏng đều không làm hỏng Claude.
- **Giao thức (cộng thêm, `PROTO` vẫn 1, cùng capability `runtime`):** lệnh `runtime.event` với `{execution, event, sessionId?, notificationType?}`. Host đáp `ok` cho Execution đã kết thúc (hook đến muộn) và `not_found` cho Execution không có; `event` tối đa 64 ký tự, `sessionId` tối đa 128, `notificationType` tối đa 64, chữ thường không điều khiển.
- **Biến môi trường rò rỉ:** `IKETERM_HOST_DIR` có trong môi trường của Claude và các lệnh con. Chỉ là đường dẫn; `host.json` (token, quyền 0600) vốn đã đọc được bởi mọi tiến trình cùng người dùng.
- **Đã kiểm (máy này, macOS):** ghép hook vào `--settings` (không có, gộp cả hai dạng viết, giữ hook người dùng, từ chối tệp/không phải JSON/hook sai hình dạng); bảng ánh xạ và khử trùng; kết thúc theo mã thoát, huỷ, phiên biến mất; Tasks với host thật và vỏ `sh` đóng vai Claude (hook qua `runtime_event`, kết thúc, yêu cầu sai); **tiến trình hook thật nói chuyện với host thật** qua socket (`host_process`): `Started` có `runtime_session`, `waiting`, `idle`, kết thúc `cancelled`, prompt không vào nhật ký, mọi trường hợp hỏng đều thoát 0 trong vài giây; roundtrip giao thức.
- **Chưa kiểm:** một phiên Claude thật với hook thật (chưa biết `async` trong hook của bản `claude` này có nhận như tài liệu nói, và hook `PermissionRequest` có đến như tài liệu nêu: làm tay ở QA IKE-133, một test có tên, haiku); Windows (test tiến trình dùng `sh`, nên chỉ Unix; trích dẫn lệnh hook `"<exe>" --adapter-hook ...` qua shell của Claude trên Windows chỉ biên dịch trên CI; real-app e2e W6 sẽ chạm đường này bằng adapter giả); nhiều hook cùng lúc đến thứ tự đảo (hook `async` không đảm bảo thứ tự: trạng thái cuối có thể sai một nhịp, sửa ở hook kế).

## 13. Quyết định thêm khi làm W5 (hỏi người dùng 2026-12-04): đường nối của Desktop

- **Lệnh Tauri mới `execution_run`**, `execution_start` của Phase 1 giữ nguyên (terminal, giao diện cũ không đổi). `execution_run` nhận `task`, `runtime`, `mode`, `model`, `permissions`, `limits`, `resume`, `prompt`, `account`; riêng `interactive` còn nhận `id`, `cols`, `rows`, `command`, `cwd`, `primary` (trang dựng lệnh Claude như cho một tab qua `build_launch`, host thêm hook). Headless không gửi gì của terminal.
- **`runtime_list`** lấy từ `hello.runtimes` đã nhớ khi nối, không thêm cuộc gọi tới host; host không có cap `runtime` cho danh sách rỗng.
- **Từ chối ngay ở Desktop, không gửi gì cho host:** host không có cap `runtime` ("this host does not run runtimes yet; ..."), runtime không có trong `hello.runtimes` (nêu runtime xin và những cái có), `runtime` rỗng hoặc `terminal` (đường đó là `execution_start`). Lời của host (script sai, prompt quá dài, Task đang chạy) về nguyên văn cho trang.
- **Không có giao diện** trong gói này: chỉ lệnh Tauri, kiểu TS (`Execution` đã có các trường Phase 2 từ W1) và `runArgs`/`RunOptions` trong `src/lib/tasks.ts` (thuần, có `tasks.check.ts`). Giao diện cho run runtime thuộc các Phase sau.
- **Đã kiểm:** link với host thật (adapter giả, headless): Execution có `runtime`/`mode`, Task `succeeded`, `result`/`turns`/`runtimeSession`/`outcome` đọc được qua `task_get`, các `task-event` `execution.started/running/state/usage/exited` tới trang, lỗi của host về nguyên văn; link với host không có cap và với host thiếu runtime bị từ chối trước khi gửi (nhật ký của host không có `execution.*`); `runArgs`; clippy, tsc, prettier.
- **Chưa kiểm:** đường `interactive` qua `execution_run` với `build_launch` thật trong app đang chạy (cần `claude` thật hoặc kịch bản `e2e-real` của W6); lệnh Tauri chỉ được kiểm qua `LinkCore`, không qua cầu IPC của webview (W6).

## 14. W6: kiểm app thật với adapter giả và tài liệu (hỏi người dùng 2026-12-04)

- **Kịch bản:** `e2e-real/runtime.spec.ts`, bản debug của app có adapter `fake` (không cần Claude), qua cầu IPC thật của webview. Bốn kịch bản: (1) `runtime_list` có `claude` và `fake`; run headless đi qua `started`, `waiting`, `usage`, `tool_denied`, `limit`, `finished`: Execution có `runtime`, `mode`, `runtimeSession`, `costUsd`, `turns`, `denied`, `limitKind`, `limitResetsAt`, `result`, `outcome`, các `task-event` `execution.*` tới trang, nhật ký có phase và số nhưng không có `result`; run thứ hai `failed` kèm lý do; script sai và runtime không có bị từ chối với lý do; (2) run treo được huỷ và kết thúc `cancelled` đúng một lần; một Task không chạy hai run cùng lúc; (3) đóng app giữ chạy nền: host sống tiếp vì run còn chạy, mở lại thấy run `running`, huỷ được; (4) host bị `kill -9`, Khôi phục: run `lost`, Task `failed`, chạy lại trên host mới thành công.
- **Kết quả cục bộ (macOS, `HOME` riêng, app dựng với `--features webdriver`):** 4/4 xanh (khoảng 24 giây). Chạy chung với các kịch bản cũ, một lần `host.spec` "app closes with the terminal kept" đỏ vì `clickAndQuit` nhận `ECONNREFUSED` khi app thoát (driver nhúng đi cùng app); chạy riêng 4/4 xanh. Đã thêm `ECONNREFUSED` vào các lỗi mà `clickAndQuit` coi là app đã thoát.
- **Chưa kiểm trong app thật:** đường `interactive` (hook thật): adapter giả không chạy terminal. Đã có test host thật (W4) và sẽ kiểm tay với Claude thật ở QA IKE-133. Linux và Windows: chạy bằng `real-app-e2e` (dispatch tay) sau khi đẩy.

## 15. QA cuối Phase 2 (IKE-133, 2026-12-04)

Một vòng: agent `les-review` và `les-security` độc lập trên `1b6aacf..6625f96`, sửa finding thật, một test Claude thật có tên (interactive, haiku), và một lần chạy lại test headless có tên sau khi đổi lệnh.

**Test Claude thật (tay, không bao giờ trong CI):** `host_process real_claude_interactive_haiku`: host thật, `claude` thật (haiku) trong terminal của host ở thư mục repo đã tin cậy, prompt ngắn không dùng công cụ. Đạt: `SessionStart` tới host (có session id thật của Claude), `Stop` đưa run về `idle`, huỷ thì kết thúc `cancelled`, prompt không vào nhật ký; 8,8 giây. Hook `async` thật chạy được. Chạy lại lần hai sau khi đổi cách trích dẫn lệnh hook: đạt (8,3 giây). `real_claude_headless_haiku` chạy lại sau khi thêm `--setting-sources user`: đạt ("pong", mã thoát 0).

**Finding của review và cách xử lý** (không cái nào tái hiện bằng tay, đều từ đọc mã; mỗi cái có test hoặc lý do):
1. Headless không có PATH của login shell (host do app bật từ Finder có PATH trần, `claude` là script node): đặt `PATH` = `login_path()`, request vẫn ghi đè được. Test.
2. `task.get` có thể vượt một frame khi nhiều run có kết quả dài: kết quả của run mới nhất được giữ, cũ hơn bỏ khi tổng quá 512 KiB trừ đi các danh sách `denied` (`RESULTS_BUDGET`). Test 60 run x 16 KiB. Trần còn lại: hơn khoảng 100 run mà mỗi run có 64 tên công cụ dài thì frame vẫn có thể vượt.
3. `execution.cancel` đến trước khi handle được lưu: sau khi lưu, nếu `desired` đã `stopped` thì huỷ ngay.
4. Run bắt đầu khi host đang dừng: `start_run` từ chối (`host_stopping`); `cancel_all_runs` đợi 11 giây (đủ ba bước 3 giây của thang dừng). Test.
5. Windows: `find_in` không chọn tên trần `claude` (script shell của npm) mà `.exe`, `.cmd`, `.bat`. Chưa kiểm trên Windows thật.
6. Thông điệp hạn mức chỉ tính khi câu trả lời là lỗi; phần sau "resets" cắt 40 ký tự, bỏ ký tự điều khiển; câu trả lời tốt trích thông điệp là `succeeded`. Test.
7. Handle còn sót trong `runs`: `done` đặt trước khi kết thúc đến Execution.
8. Lỗi cơ sở dữ liệu sau khi tạo Execution: Execution kết thúc `failed`, không để `starting`; đọc lỗi trong `run_ended` vẫn trả số đếm của host.
9. Dòng UTF-8 hỏng không còn dừng việc đọc (đọc theo byte, `from_utf8_lossy`); một dòng dài quá 8 MiB bị bỏ đến hết dòng, nên một dòng không có xuống dòng không làm đầy bộ nhớ. Test cả hai.
10. Interactive từ chối `model`, `permissions`, `limits`, `resume`, `prompt` (không thả im); phiên mất sau khi huỷ là `cancelled`; kết quả `success` mà `is_error` có lý do riêng. Test.

**Finding của security:**
- M1 (interactive không áp quyền): **theo thiết kế**. Một run interactive là một tab: người dùng ngồi ở terminal và tự duyệt; `argv` là lệnh Desktop dựng như tab. Các tuỳ chọn quyền bị từ chối ở mục 10 thay vì bị bỏ qua.
- M2 (Linux: `PDEATHSIG` gắn với thread tạo tiến trình, mà thread đó là kết nối của Desktop): tiến trình giờ khởi động trên thread giám sát, `start` đợi kết quả qua kênh. Chưa chạy trên Linux thật; CI Linux chạy các test sẵn có.
- M3 (`-p` bỏ qua hộp thoại tin cậy nên settings của repo áp dụng): đã hỏi người dùng, **thêm `--setting-sources user`** vào lệnh headless. Test; test thật chạy lại đạt.
- L1 (hook giả mạo `session_id`): `runtime_event` chỉ nhận chữ, số, `-`, `_`, không bắt đầu bằng `-`, tối đa 128 (cùng hàm `plain_id` cho `session_id` của dòng `init`). Test.
- L2: như 6. L3: tên công cụ cắt 128 byte cả trong nhật ký, tối đa 64 tên, id phiên giới hạn. L4: như 4.
- L5 (lệnh hook): đường dẫn exe giờ là một từ của shell: Unix trong dấu nháy đơn (`'` được đóng, thoát, mở lại), Windows trong dấu nháy kép. Test cho đường dẫn có `'`, `$`, dấu huyền và `"`. Chú thích của hook sửa lại: kết nối 2 giây, chờ trả lời tối đa 20 giây (hook `async` nên Claude không đợi).

**Test yếu đã sửa:** kiểm nhật ký không chứa prompt dùng chuỗi chỉ có trong script (`9.9`, `exit_code`) thay cho "hang"; test "không nói gì" kiểm sink của cả hai lần start; thêm test tiến trình bỏ qua SIGINT và SIGTERM bị SIGKILL ở bước cuối.

**Chưa kiểm:**
- `PermissionRequest` thật (`waiting`) và `--resume` thật; hạn mức thật.
- Windows thật cho đường interactive và giám sát (`taskkill`, job object chỉ được dịch trên CI; test tiến trình chỉ Unix).
- Shell nào Claude dùng cho hook trên Windows.
- `CLAUDE.md` có còn được nạp với `--setting-sources user` không (chưa đo).
- Giao diện cho run runtime (chưa có).

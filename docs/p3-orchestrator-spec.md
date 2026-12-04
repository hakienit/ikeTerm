# Phase 3: Orchestrator, hợp đồng giao việc, nơi chạy (đặc tả)

Linear: IKE-103 (epic) và các gói W1 đến W5 cùng gói QA (con của IKE-103). Nguồn: `docs/product-goal-v2-discovery.md` mục 5 và 7; nền: `docs/p1-agent-ops-spec.md` (Task, Execution) và `docs/p2-runtime-adapter-spec.md` (adapter runtime, quyền, giới hạn). Trạng thái: **bản nháp sau khi hỏi 3 câu mở đầu (2026-12-04)**; mỗi gói hỏi spec riêng trước khi làm và ghi quyết định vào mục 9.

## 1. Quyết định đã chốt (hỏi người dùng 2026-12-04)

- **Gói đầu là hợp đồng giao việc.** Orchestrator và nơi chạy dựng trên hợp đồng này.
- **Phân rã việc: workflow tất định ở host.** Host giữ máy trạng thái (kế hoạch, bước, cổng) và là bên duy nhất giao việc. Một agent Claude chỉ **đề xuất** kế hoạch dưới dạng dữ liệu có cấu trúc; host kiểm tra rồi mới giao. Agent không tự gọi công cụ giao việc, không giao việc cho agent khác.
- **Hai nguyên tắc cũ giữ nguyên trong Phase 3:** (1) lời duyệt một cổng luôn là lời của người dùng; (2) ikeTerm không ghi file của agent vào repo. Muốn nới thì hỏi riêng thành một quyết định có tên và ghi ở mục 9.

## 2. Hiện trạng đã kiểm

- Host sở hữu Task và Execution trong SQLite (`host.db`, migration 1 đến 4). Một Task chỉ chạy một Execution một lúc. Task chưa có cha, con, kế hoạch hay cổng.
- `execution.start` nhận `runtime`, `mode`, `model`, `permissions`, `limits`, `resume`, `prompt`, `account`. Adapter Claude từ chối `bypassPermissions`; quyền mặc định `default`; headless chỉ nạp settings của người dùng (`--setting-sources user`). Quyền và giới hạn do **người gọi** nói; host chưa có mức trần nào cho một Task.
- Phần "framework" (vai trò, workflow, cổng) nằm trong file JSON của Desktop và chạy bằng script Workflow của Claude Code (`stageScript.ts`); cổng do người duyệt trong giao diện. Host không biết gì về nó.
- Claude Code có `--json-schema <schema>` (đầu ra có cấu trúc, ở `claude --help`), `--permission-mode plan`, `--allowedTools`, `--disallowedTools`, `--add-dir`. **Chưa thử** `--json-schema` với `-p --output-format stream-json`; cần một lần chạy thật có tên ở gói W2.

## 3. Khái niệm

- **Grant (hợp đồng giao việc).** Mức trần mà người dùng cấp cho một Task: runtime nào, chế độ nào (`headless`, `interactive`), mô hình, quyền (`mode`, `allow`, `deny`), giới hạn (`maxTurns`, `maxBudgetUsd`, `maxSeconds`), phạm vi thư mục (`cwd` và thư mục thêm), và các cổng bắt buộc. Mọi Execution của Task, kể cả do orchestrator tạo, **không được vượt Grant**; host kiểm trước khi chạy.
- **Gate (cổng).** Một điểm dừng cần người dùng duyệt: trước khi chạy một bước, hoặc sau kết quả của một bước. Trạng thái `pending`, `approved`, `rejected`. Chỉ một máy khách Desktop mới quyết được (lệnh `gate.decide`); orchestrator và agent không có đường nào quyết thay.
- **Plan (kế hoạch) và Step (bước).** Kế hoạch là dữ liệu: danh sách bước (`key`, `title`, `prompt`, `dependsOn`, `gate`). Do agent đề xuất, host kiểm tra, người dùng duyệt (một cổng của chính kế hoạch), rồi orchestrator chạy. Mỗi bước là một Task con (`parent`, `plan`, `step_key`).
- **Placement (nơi chạy).** `{ host, cwd }`. Phase 3 chỉ nhận `host: "local"`; trường `host` có sẵn để Phase 5 (remote) thêm mà không đổi hình dạng. `cwd` phải nằm trong phạm vi của Grant. Tạo worktree vẫn do Desktop làm (ikeTerm không ghi file agent vào repo).

## 4. Hợp đồng giao việc (W1)

- Thêm `grant` (tuỳ chọn) vào Task; không có `grant` thì Task chạy như Phase 2 (tương thích). Migration 5, cộng thêm.
- **Hợp thành khi bắt đầu một Execution:** quyền hiệu lực = `deny` là hợp của hai bên, `allow` là giao (nếu Grant có `allow`), `mode` phải thuộc danh sách của Grant (`bypassPermissions` không bao giờ), giới hạn lấy giá trị nhỏ hơn, `cwd` nằm trong phạm vi. Vượt thì `execution.start` bị từ chối với lý do, không chạy.
- **Cổng:** bảng `gates` (`id`, `task_id`, `kind`, `state`, `execution_id`, `created_at`, `decided_at`, `decided_by`); lệnh `gate.list` và `gate.decide`. `gate.decide` chỉ nhận từ máy khách tự xưng `desktop` trong `hello` (giới hạn của việc tự xưng ở mục 9). Nhật ký ghi `gate.created` và `gate.decided`.
- Sự kiện đẩy `task_event` có thêm `gate.created`, `gate.decided`.

## 5. Kế hoạch (W2)

- **Hình dạng (JSON Schema, một nguồn cho host và cho `--json-schema`):** `{ steps: [{ key, title, prompt, dependsOn: [key], gate: bool }] }`. Giới hạn: tối đa 20 bước, khoá và tiêu đề ngắn, `prompt` không quá `PROMPT_MAX`, không vòng phụ thuộc, khoá không trùng.
- **Người đề xuất:** một Execution headless của Task gốc (`claude -p --json-schema ... --permission-mode plan`, chỉ công cụ đọc), prompt do host dựng. Đầu ra là văn bản JSON; host phân tích và kiểm tra, **không tin** vào nó. Kế hoạch hỏng thì Execution của người đề xuất ghi lỗi, không có kế hoạch nào được tạo.
- Một kế hoạch không được chứa bước nào có Grant rộng hơn Grant của Task gốc. Hình dạng không có trường `grant` (và host từ chối mọi trường lạ), nên điều này đúng theo cấu trúc: mỗi bước là Task con chạy dưới Grant của Task gốc (W3).
- Đã làm ở W2 (2026-12-04): chi tiết ở §9.

## 6. Orchestrator (W3)

- Kế hoạch: `proposed`, rồi `approved` (cổng của người dùng), `running`, và kết thúc `done`, `failed`, `cancelled`.
- Bộ lập lịch chạy các bước đã sẵn sàng (mọi `dependsOn` đã `succeeded`, cổng của bước đã duyệt) với tối đa N bước cùng lúc (mặc định 2). Mỗi bước là một Task con chạy qua `execution.start` như mọi Execution, nên dùng lại toàn bộ kiểm tra của Phase 2.
- Một bước `failed`: các bước phụ thuộc vào nó là `skipped`, kế hoạch `failed`; **không tự thử lại** trong Phase 3. Huỷ kế hoạch huỷ mọi bước đang chạy.
- Kết quả: kết quả mỗi bước giữ ở Execution của nó; kế hoạch chỉ giữ trạng thái và thứ tự (không gộp văn bản, để không phình).
- Host khởi động lại: kế hoạch `running` mà bước nào `lost` thì kế hoạch `failed` (như Phase 1 đối với Task), không tự chạy tiếp.

## 7. Nơi chạy (W3 và W4)

- `Placement { host: "local", cwd }` là một phần của bước; mặc định `cwd` của Task gốc. Từ chối `host` khác `local`. Không tạo worktree ở host.

## 8. Gói việc (mỗi gói một ticket con của IKE-103)

| Gói | Việc | Xong khi |
| --- | --- | --- |
| W1 | Hợp đồng giao việc: `grant` trên Task (migration 5), hợp thành với quyền của Execution, bảng cổng, `gate.list`, `gate.decide` chỉ từ Desktop | test hợp thành quyền, test cổng, migration kiểm trên DB cũ, clippy sạch. **Đã làm (2026-12-04), chờ CI** |
| W2 | Kế hoạch: kiểu, JSON Schema, kiểm tra, dựng yêu cầu cho người đề xuất, adapter giả trả kế hoạch, một lần chạy `--json-schema` thật có tên | test kiểm tra kế hoạch (vòng, trùng, vượt Grant), test với adapter giả, kết quả test thật ghi lại. **Đã làm (2026-12-04), chờ CI** |
| W3 | Orchestrator lõi: máy trạng thái kế hoạch, bộ lập lịch, phụ thuộc, đồng thời, cổng, huỷ, `lost` | test qua socket thật với adapter giả: đủ vòng, bước lỗi, huỷ, host chết. **Đã làm (2026-12-04), chờ CI** |
| W4 | Desktop: lệnh Tauri và kiểu (`plan_*`, `gate_*`), bật theo cap, `Placement` | test link với host có và không có cap. **Đã làm (2026-12-04), chờ CI** |
| W5 | Kiểm thật và tài liệu: kịch bản `e2e-real` với adapter giả trên ba hệ, HANDOFF, README, spec | CI ba hệ xanh, `real-app-e2e` xanh. **Đã làm (2026-12-04), chờ CI** |
| QA | Một vòng QA cuối phase: review và security độc lập, kiểm tay, một test Claude thật có tên | báo cáo ghi đã kiểm và chưa kiểm |
| W6 | Kết quả của bước trước vào prompt của bước sau (tìm ra ở QA) | test đơn vị, một test haiku thật có tên. **Đã làm (2026-12-04, IKE-142)**, xem §9 |

Thứ tự: W1, W2, W3, W4, W5, QA. Mỗi gói hỏi spec riêng, tạo ticket trước khi làm, commit có mã ticket, đóng khi CI xanh và ghi cả phần chưa kiểm. Chỉ phát hành khi người dùng nói.

## 9. Quyết định thêm theo từng gói

### W1: hợp đồng giao việc (hỏi 2026-12-04, IKE-135)

Ba câu hỏi, ba trả lời:

1. **Grant đặt khi `task.create`, bất biến.** Không có lệnh đổi Grant. Một Task không có Grant chạy như Phase 2. Một Task tạo cho một thẻ hay job (`legacy`) đã có: hỏi lại với Grant khác (hoặc Task cũ không có Grant mà lần hỏi này có) bị từ chối `exists`, vì Task cũ sẽ chạy dưới mức trần khác với mức người hỏi tưởng.
2. **Cổng `before_run` thi hành, `after_result` chỉ ghi.**
   - `before_run`: lần `execution.start` đầu của Task bị từ chối `gate_required` và host tạo cổng (một cổng cho một Task, chỉ một dù hỏi nhiều lần). Khi Desktop duyệt, mọi lần chạy sau của Task đi qua. Bị bác thì Task không chạy nữa.
   - `after_result`: khi một Execution thành công, host ghi một cổng `pending` gắn với Execution đó. Không có gì trong host chờ cổng này; W3 dùng nó để giữ các bước phụ thuộc.
3. **`gate.decide` chỉ nhận từ máy khách tự xưng `desktop` trong `hello`.** Nhật ký ghi `gate.created` và `gate.decided` với tên máy khách quyết (`decidedBy`); không có trường ghi chú nên không có gì của người dùng để lọt vào nhật ký.

**Giới hạn của câu 3, nói thẳng.** Tên máy khách là lời tự khai: một tiến trình chạy cùng người dùng hệ điều hành đọc được `host.json` (token) và có thể tự xưng `desktop`. Vì vậy cổng ngăn được: (a) orchestrator trong host và agent chạy qua adapter (không có kênh nào tới `gate.decide`), (b) helper hook của chính ikeTerm (nay xưng `hook`). Cổng **không** ngăn được một chương trình độc hại cùng quyền người dùng. Bảo đảm mạnh hơn (một bí mật trong Keychain mà chỉ ứng dụng Desktop có) để thành một quyết định có tên ở gói QA.

**Luật hợp thành (trong `host/grant.rs`).** Áp tại `execution.start`, trước khi tạo Execution; vượt thì từ chối `invalid_args` kèm lý do, không có Execution nào được tạo.

| Trường của Grant | Rỗng thì | Luật |
| --- | --- | --- |
| `runtimes` | mọi runtime | runtime của lần chạy phải thuộc danh sách |
| `modes` | chỉ `headless` | chế độ của lần chạy phải thuộc danh sách; `interactive` bị từ chối nếu Grant giới hạn model, quyền hay giới hạn (host không giới hạn được lệnh Desktop dựng); `terminal` chỉ kiểm thư mục và phải nói rõ thư mục |
| `model` | không ép | lần chạy nêu model khác bị từ chối; không nêu thì nhận model của Grant |
| `permissionModes` | chỉ `default` | chế độ quyền xin phải thuộc danh sách; `bypassPermissions` không bao giờ (cũng bị từ chối khi tạo Grant) |
| `allow` | không có trần | danh sách của lần chạy bị cắt theo Grant; không xin gì thì nhận danh sách của Grant; xin toàn công cụ ngoài Grant thì bị từ chối |
| `deny` | không | hợp của hai danh sách |
| `limits` | không có trần | lấy giá trị nhỏ hơn |
| `dirs` (cùng thư mục của Task) | chỉ thư mục của Task | `cwd` của lần chạy phải ở trong một thư mục này; thư mục có thật thì so sau khi phân giải liên kết (liên kết dẫn ra ngoài là ngoài), thư mục chưa có thì so theo chữ, không có `..` |
| `gates` | không có cổng | `before_run`, `after_result` |

Kích thước: danh sách tối đa 32 từ, mỗi từ tối đa 128 byte, Grant tối đa 4 KiB. Danh sách Task và các push không mang Grant (như không mang prompt); `task.get` và câu trả lời của `task.create` có.

**Hợp đồng dây.** Cap mới `delegation` trong `hello`. Lệnh `gate.list` (`task`, `state`, `limit`) và `gate.decide` (`id`, `approve`); mã lỗi mới `gate_required` và `forbidden`; push `task_event` có thêm trường `gate` cho kind `gate.created` và `gate.decided`. Một host không có cap `delegation` bỏ qua `grant` (trường lạ): **client chỉ gửi Grant tới host có cap** (W4 thi hành ở phía Desktop), nếu không Task sẽ chạy không có mức trần.

**Migration 5** (cộng thêm): cột `tasks.grant_json`; bảng `gates` với hai chỉ mục duy nhất (một cổng `before_run` cho mỗi Task, một cổng `after_result` cho mỗi Execution) để hai máy khách hỏi cùng lúc vẫn chỉ ra một cổng. Một Grant trong cơ sở dữ liệu mà không đọc được là lỗi đọc Task, không phải "không có Grant".

### W2: kế hoạch (hỏi 2026-12-04, IKE-136)

Ba câu hỏi, ba trả lời:

1. **Lưu trong bảng riêng `plans` và `plan_steps` (migration 6).** Một Task gốc có thể có nhiều Plan (đề xuất lại). Bước giữ thứ tự agent đưa (`ord`), khoá chính `(plan_id, key)`. Plan và các bước ghi cùng một giao dịch hoặc không ghi gì.
2. **Người đề xuất là một Execution headless của Task gốc.** Lệnh `plan.propose` (`task`, và tuỳ chọn `runtime` mặc định `claude`, `model`, `account`, `env`, `envRemove`) trả về Execution. Host tự đặt prompt (prompt của Task, rồi một dấu phân cách cố định, rồi chỉ dẫn của host), công cụ, giới hạn và schema; client không đặt được.
3. **Một lần chạy thật có tên, bằng tay, haiku.** Kết quả ở dưới.

**Quyết định chi tiết.**

- **Công cụ của người đề xuất:** `allow` là `Read`, `Grep`, `Glob`; `deny` là `Bash`, `Edit`, `Write`, `NotebookEdit`; chế độ quyền để trống (`default`). Spec §5 ghi `--permission-mode plan`, nhưng Grant mặc định chỉ cho chế độ `default` (§9 W1), nên một Task có Grant sẽ không bao giờ đề xuất được. `default` cộng công cụ chỉ đọc cho cùng kết quả: thứ cần quyền khác bị từ chối trong `-p`. Giới hạn: tối đa 10 lượt, 600 giây.
- **Đề xuất là một lần chạy của Task như mọi lần chạy.** Grant của Task áp lên nó (Grant có `allow` chỉ gồm công cụ ngoài danh sách chỉ-đọc thì bị từ chối, đúng với luật hợp thành), cổng `before_run` cũng áp (đề xuất bị giữ tới khi duyệt), và nếu Grant có cổng `after_result` thì lần đề xuất thành công cũng ghi một cổng.
- **Khi lần chạy kết thúc `succeeded`, host kiểm câu trả lời** (`host/plan.rs`, `parse`). Đạt thì tạo Plan `proposed` và push kind `plan.proposed` (id Plan nằm trong `execution.plan` của dữ liệu push và nhật ký; nhật ký không có prompt của bước). Không đạt thì Execution đổi thành `failed` với lý do `the plan is not valid: ...` và không có Plan nào. Lần chạy `failed`, `cancelled` hay `limit_reached` giữ nguyên kết cục của nó.
- **Luật kiểm:** 1 đến 20 bước; khoá 1 đến 32 ký tự `[A-Za-z0-9_-]`, không trùng; tiêu đề 1 đến 120 ký tự một dòng; prompt 1 đến 8 KiB (chặt hơn `PROMPT_MAX` của §5 vì cả câu trả lời phải nằm trong 16 KiB mà một lần chạy giữ, `RESULT_MAX`); `dependsOn` chỉ khoá có trong kế hoạch, không tự phụ thuộc, không lặp, không vòng; mọi trường lạ bị từ chối (`grant`, `permissions`, `model` trong một bước là lỗi). `dependsOn` và `gate` được phép vắng (mặc định rỗng và `false`).
- **Hợp đồng dây.** `plan.propose`, `plan.get` (`id`), `plan.list` (`task`, `state`, `limit`; danh sách không mang `steps`, như danh sách Task không mang prompt). Kiểu `Plan` (`id`, `taskId`, `state`, `execution`, `createdAt`, `steps`) và `Step` (`key`, `title`, `prompt`, `dependsOn`, `gate`). Trạng thái Plan có đủ sáu từ của §6, W2 chỉ tạo `proposed`. Không thêm cap: các lệnh này nằm dưới cap `delegation`.
- **Adapter giả:** kịch bản là phần prompt trước dấu phân cách, nên một Task có kịch bản kết thúc kèm `result` là JSON kế hoạch sẽ cho Plan.
- **Chưa có ở W2:** duyệt Plan, chạy các bước, trạng thái Plan sau `proposed` (W3). Cờ "đang đề xuất" của một Execution nằm trong bộ nhớ: host khởi động lại thì lần chạy thành `lost` và không có Plan. Trạng thái Task gốc theo Execution đề xuất như mọi Execution (Task thành `succeeded` sau một đề xuất đạt); W3 quyết định Task gốc theo Plan.

**Kết quả chạy thật (2026-12-04, `claude` 2.1.336, haiku).**

- Chạy tay một lần với `claude -p --output-format stream-json --verbose --setting-sources user --model claude-haiku-5-5 --permission-mode default --allowedTools Read Grep Glob --json-schema <schema>`: thoát 0, 2 lượt, 0,009 USD, 14 giây. **`--json-schema` chạy cùng `-p` và `stream-json`.** Dòng `result` cuối có đáp án hai lần: `result` là văn bản JSON và `structured_output` là đối tượng giống hệt. Parser của adapter đã đọc `result`, nên adapter chỉ cần truyền cờ. Dòng đó (đã bỏ đường dẫn và thời hạn credential) là fixture `fixtures/json-schema-plan-2.1.336.ndjson`, và một test khẳng định `result` bằng `structured_output` và host nhận nó là Plan hợp lệ.
- Test có tên `real_claude_plan_haiku` (`#[ignore]`, không bao giờ chạy trong CI): chạy qua adapter với đúng yêu cầu `plan.propose` dựng, host nhận được Plan 2 bước (bước sửa có `gate: true`, tự agent đặt), 86 giây.
- **Chưa kiểm:** Windows thật. Schema đi qua đối số dòng lệnh dạng JSON có dấu nháy kép; qua `claude.cmd` của npm trên Windows việc trích dẫn có thể hỏng. Hệ thống chỉ kiểm bằng CI và không có `claude` thật ở CI. W5 hoặc QA phải thử trên Windows, hoặc chuyển sang truyền schema qua tệp nếu CLI cho phép.
- Người đề xuất dùng cài đặt người dùng của `claude` (`--setting-sources user`), nên chỉ dẫn toàn cục của họ có thể ảnh hưởng nội dung kế hoạch (thấy trong lần chạy thật); host không kiểm ý nghĩa, và mọi kế hoạch qua cổng của người dùng.

### W3: orchestrator lõi (hỏi 2026-12-04, IKE-137)

Bốn câu hỏi, bốn trả lời:

1. **Duyệt Plan bằng lệnh `plan.decide`, chỉ từ Desktop.** `{ id, approve, ... }`; client không xưng `desktop` nhận `forbidden` (cùng giới hạn tự khai như `gate.decide`, §9 W1). Duyệt thì Plan thành `approved` rồi bộ lập lịch chạy ngay (nó chuyển sang `running` ở lượt đầu); bác thì Plan thành `cancelled`, các bước `cancelled`, không có Task nào. Quyết định cuối cùng: duyệt hay bác lần hai nhận `exists`. Ghi `decidedAt`, `decidedBy` trên Plan (migration 7).
2. **Duyệt Plan thay `before_run` của Grant gốc; `gate` của bước thêm cổng.** Task con nhận Grant của Task gốc **bỏ `before_run`** (người dùng đã duyệt cả Plan). Cổng `after_result` của Grant gốc giữ nguyên: một bước phụ thuộc chỉ chạy khi bước nó chờ đã `succeeded` và cổng `after_result` của bước đó được duyệt (bác thì các bước chờ nó `skipped` và Plan `failed`). Bước có `gate: true` có cổng `before_run` riêng, do bộ lập lịch tạo trực tiếp trong bảng `gates` (một lần, một push `gate.created`) và `admit` thi hành. Task con của Task gốc **không có Grant** vẫn không có Grant: gắn một Grant rỗng chỉ để mang cổng sẽ thành mức trần (chỉ `headless`, chỉ chế độ `default`).
3. **`plan.decide` mang cách chạy các bước, chỉ giữ trong bộ nhớ:** `runtime` (mặc định `claude`), `model`, `account`, `env`, `envRemove`, và (thêm so với câu trả lời, xem dưới) `permissions`, `limits`. Không ghi xuống đĩa: `env` có thể chứa bí mật. Host khởi động lại thì Plan `approved` hoặc `running` thành `failed` (bước đang chạy `failed` kèm ghi chú, bước chưa chạy `skipped`), không tự chạy tiếp, đúng §6.
4. **`maxParallel` khi duyệt:** mặc định 2, host kẹp trong 1 đến 4. Bước bị giữ ở cổng hay chờ bước khác không tính vào số đang chạy.

**Thêm so với câu trả lời, và vì sao.** Một bước chạy không có `permissions` thì chạy ở chế độ `default` không có `allow` (`claude -p` không sửa được tệp, không chạy được lệnh), nên `plan.decide` phải mang `permissions` và `limits` cho mọi bước. Grant của Task gốc vẫn hợp thành cho từng bước như mọi Execution, và lúc duyệt host thử hợp thành một yêu cầu mẫu với Grant: Plan không bao giờ chạy được (runtime ngoài `runtimes` của Grant, quyền bị cấm...) thì bị từ chối `invalid_args` ngay và Plan vẫn `proposed`.

**Cách chạy.**

- **Một lượt (`schedule`)** đọc tình trạng mỗi bước từ Task con của nó (bước đã kết thúc thì không đọc lại), chạy các bước sẵn sàng đến mức `maxParallel`, và kết thúc Plan khi hết việc. Lượt lặp lại được (idempotent) và được gọi lại mỗi khi có gì đổi: lần chạy của một bước kết thúc hoặc `lost`, một cổng được quyết, một Task bị huỷ, host khởi động. **Không bao giờ chạy trên luồng của adapter**: `kick` giao cho một luồng riêng, vì lượt khởi động Execution (và một adapter có thể báo `Finished` ngay trong `start`). Một khoá `sched` cho mỗi lượt; thứ tự khoá luôn là `sched` rồi `starting`.
- **Task con** có tên `<tên Task gốc> / <khoá bước>` (lời của host; tiêu đề và prompt do agent viết nằm trong Plan, không vào nhật ký), thư mục và `repo` của Task gốc, prompt là prompt của bước. Mỗi bước đúng một Task (chỉ mục duy nhất `(plan_id, step_key)`).
- **Bước thất bại** (Task con `failed`, host không khởi động được nó, cổng của bước bị bác, hoặc cổng `after_result` của bước nó chờ bị bác): các bước chưa bắt đầu thành `skipped` (kể cả bước độc lập: **không chạy thêm bước mới sau một lỗi**), các bước đang chạy được để chạy hết, rồi Plan `failed`. Không thử lại.
- **Bị từ chối trước khi có Execution** (ví dụ runtime báo kịch bản sai) làm bước `failed` kèm ghi chú (`note`) và không bao giờ bị thử lại; ghi chú là câu của host hay của adapter, ngắn, không có prompt.
- **`plan.cancel`** (mọi client, như `task.cancel`): Plan `cancelled`, bước chưa bắt đầu `cancelled`, Task con đang chạy bị huỷ. Một Plan đã kết thúc nhận `exists`.
- **Hoàn thành:** mọi bước `succeeded` thì Plan `done`. Một cổng `after_result` còn chờ ở bước cuối **không** giữ `done` (không còn gì chờ nó).
- **Task gốc** giữ trạng thái theo các Execution của chính nó (kể cả lần đề xuất): không đổi gì ở W3. Giao diện theo Plan để W4.
- **Nơi chạy.** Mỗi bước chạy ở thư mục của Task gốc trên host `local`. Kiểu `Placement` (và chọn thư mục theo bước) để W4, cùng kiểu Desktop; agent không đặt được thư mục vì hình dạng bước không có trường đó.
- **`parent`, `plan`, `stepKey` ở §3:** nằm trên Task như một trường `plan: { plan, step }` (cột `tasks.plan_id`, `tasks.step_key`), có trong danh sách và push, để W4 phân biệt Task con với Task thường.

**Hợp đồng dây.** `plan.decide` và `plan.cancel` (trả `{ plan }`). `Step` có thêm `state` (`pending`, `running`, `succeeded`, `failed`, `skipped`, `cancelled`), `task`, `note`. `Plan` có thêm `decidedAt`, `decidedBy`. Push `task_event` có thêm trường `plan` (Plan không có `steps`) cho các kind `plan.proposed`, `plan.approved`, `plan.rejected`, `plan.step` (nhật ký ghi thêm `step`, `stepState`), `plan.done`, `plan.failed`, `plan.cancelled`. Nhật ký chỉ có id, trạng thái và khoá bước. **Migration 7** (cộng thêm): `plans.decided_at`, `plans.decided_by`, `plan_steps.state`, `plan_steps.note`, `tasks.plan_id`, `tasks.step_key` và chỉ mục duy nhất.

**Kiểm.** Test của `Tasks` với adapter giả: vòng đủ có phụ thuộc kim cương (bước không bắt đầu trước khi bước nó chờ kết thúc, so thời gian), giới hạn song song bằng bước `hang` (2, 4, 1; 9 và 0 bị kẹp), bước lỗi (bước đang chạy được để kết thúc, không thử lại), bước bị từ chối khi khởi động, cổng của bước (duyệt và bác, `hook` bị `forbidden`, một `gate.created`), Grant và `after_result` (Task con có Grant bỏ `before_run`, bước chờ bị giữ, duyệt và bác), luật `plan.decide`, huỷ, và host khởi động lại (một `Tasks` thứ hai trên cùng cơ sở dữ liệu). Hai test socket: một vòng đủ có `hook` bị `forbidden`, và một Plan lỗi cùng một Plan bị huỷ. **Chưa có test giết một tiến trình host thật giữa lúc một Plan chạy**: "host chết" được kiểm ở mức `Tasks::reconcile`, không phải bằng `kill` tiến trình.

### W4: Desktop (hỏi 2026-12-04, IKE-138)

Ba câu hỏi, ba trả lời:

1. **`plan.decide` mang `placement`, host kiểm.** `Placement { host?, cwd? }`. `host` khác `local` bị từ chối `invalid_args` (trường có sẵn cho Phase 5). `cwd` là thư mục của mọi bước, thay cho thư mục của Task gốc; phải là đường dẫn tuyệt đối không có `..` (tối đa 4096 byte). **Luật thư mục của Grant vẫn giữ:** lúc duyệt, host hợp thành một yêu cầu mẫu với Grant gốc nên một thư mục ngoài `dirs` bị từ chối ngay (Plan vẫn `proposed`), và mỗi lần chạy một bước kiểm lại như mọi Execution. Task con giữ `cwd` của Task gốc; thư mục chạy là thư mục của yêu cầu. Task gốc không có Grant thì không có luật thư mục (như Phase 2). Mặc định không có `placement`: thư mục của Task gốc.
2. **`task_create` có Grant mà host không có cap `delegation`: từ chối, nêu lý do.** Host cũ sẽ lẳng lặng bỏ Grant và Task chạy không có mức trần. Link không gửi, trả lỗi (kèm câu hướng dẫn dừng terminal cũ rồi mở lại ikeTerm, như `execution_run` với runtime). Task không có Grant vẫn tạo được. Cap `delegation` chỉ tính khi host cũng có `tasks`. `host_status` có thêm `delegation`, và hàm `taskArgs` của trang từ chối dựng lời gọi có Grant khi `delegation` là `false`.
3. **Kiểu và lệnh Tauri, không giao diện (§11).**

**Lệnh Tauri mới** (mỗi lệnh từ chối trước khi gửi nếu host không có cap `delegation`): `gate_list`, `gate_decide`, `plan_propose`, `plan_get`, `plan_list`, `plan_decide`, `plan_cancel`; `task_create` có thêm tham số `grant`. `gate_decide` và `plan_decide` chỉ được host nhận vì link nói `desktop` trong `hello`; trang chỉ nên gọi chúng từ một hành động của người dùng (vẫn là lời tự khai, §9 W1). `plan_propose` và `plan_decide` (khi duyệt) kiểm trước runtime có trong danh sách của host, như `execution_run`.

**Kiểu TS** (`src/lib/tasks.ts`): `Grant`, `Gate`, `GateKind`, `GateState`, `Plan`, `Step`, `PlanState`, `StepState`, `PlanLink`, `Placement`, `PlanRunOptions`; `Task` có `grant?` và `plan?`; `TaskEvent` có `gate?` và `plan?`. Hàm: `taskArgs`, `planDecideArgs` (bác thì không mang tuỳ chọn chạy), `planProposeArgs`. `applyTaskEvent` không đưa Task lên đầu danh sách vì một sự kiện `gate.*` hay `plan.*` (chúng không đổi Task mà sự kiện nêu). `HostStatus.delegation` ở `src/types.ts`. Chưa có màn hình nào dùng chúng.

**Kiểm.** Test link với host thật trong tiến trình: host có cap (Task có Grant, cổng bị giữ rồi duyệt qua link, sự kiện `gate.decided` về trang, Plan đề xuất rồi duyệt rồi `done` qua link, sự kiện `plan.done`, runtime lạ bị từ chối trước khi gửi) và host không có cap (Task không Grant vẫn tạo được, Task có Grant bị từ chối, bảy lệnh còn lại bị từ chối, nhật ký host chứng minh không lệnh nào tới nơi). Test host cho `placement` (host khác, đường dẫn xấu, thư mục ngoài Grant bị từ chối lúc duyệt, thư mục trong Grant thành `cwd` của yêu cầu chạy). Test dây của `placement`. Test node của `tasks.check.ts`. **Chưa kiểm:** chưa có một host thật của bản cũ (`OLD_HOST_EXE`) cho các lệnh mới (test cũ `real_old_host_…` vẫn là test tay, `#[ignore]`); chưa có màn hình nên chưa có kiểm bằng ứng dụng thật (W5 làm kịch bản `e2e-real`).

### W5: kiểm thật và tài liệu (hỏi 2026-12-04, IKE-139)

Hai câu hỏi, hai trả lời: một file `e2e-real/delegation.spec.ts` với bốn kịch bản; tài liệu cập nhật HANDOFF, README và spec này, ghi rõ chưa có giao diện.

**Kịch bản** (app thật, host thật, adapter giả của bản debug, qua cầu IPC của webview; chạy tay bằng `real-app-e2e.yml` trên ba hệ, như Phase 1 và 2):

1. Task có Grant và cổng `before_run`: `host_status.delegation` là `true`; lần chạy đầu bị từ chối vì cổng và không tạo Execution; `gate_list` có đúng một cổng `pending`; `gate_decide` từ trang duyệt (`decidedBy` là `desktop`) rồi lần chạy thành công; một lần chạy ra ngoài thư mục của Grant bị từ chối; trang nghe `gate.created` rồi `gate.decided` với cổng trong sự kiện; nhật ký có hai kind này.
2. Kế hoạch do một kịch bản trả lời làm đề xuất: `plan_propose` rồi `plan_list` (không có bước) và `plan_get` (có bước); `plan_decide` với `placement.host` khác `local` bị từ chối và Plan vẫn `proposed`; duyệt thì Plan `done`, các bước là Task có liên kết `plan` (danh sách phân biệt được), bước phụ thuộc bắt đầu sau khi bước nó chờ kết thúc; trang nghe `plan.proposed`, `plan.approved`, `plan.step`, `plan.done` và mọi push có Plan không kèm bước; nhật ký không có prompt của bước hay tiêu đề do agent viết.
3. Một bước lỗi làm Plan `failed` và bước phụ thuộc `skipped` (không có Task); một Plan có bước `hang` bị `plan_cancel` thì Plan `cancelled` và lần chạy của bước kết thúc `cancelled`; huỷ lần hai nhận lỗi "ended".
4. Host bị giết giữa lúc Plan chạy (`SIGKILL`): banner mất host, khôi phục, host mới đánh dấu lần chạy `lost`, Task `failed`, Plan `failed` với ghi chú "the host restarted", bước sau `skipped` và không có Task mới (không tự chạy tiếp). Đây là kiểm bằng tiến trình thật cho điều mà test của `Tasks` chỉ kiểm qua `reconcile`.

**Kiểm cục bộ (2026-12-04, macOS):** bản build e2e (`--features webdriver`) chạy `delegation.spec.ts` với `HOME` tạm: cả 4 kịch bản qua (và 15 test e2e-real cũ cùng lượt, 19 passed). Chưa chạy trên Windows và Linux: chờ `real-app-e2e.yml` sau khi đẩy.

Không có kịch bản host cũ không có cap `delegation`: app thật luôn tự khởi động host của chính bản build, nên không có host cũ để nối. Phần đó được kiểm bằng test link ở W4 (host trong tiến trình, cap bị bỏ khỏi `hello`), và `real_old_host_…` vẫn là test tay `#[ignore]`.

**Tài liệu:** `HANDOFF.md` có đoạn Phase 3 (các gói, những gì chưa kiểm); `README.md` mục Delegation ghi rõ chưa có giao diện. Không phát hành: chờ người dùng.

### QA của Phase 3 (2026-12-04, IKE-140)

Hỏi người dùng: review và security do hai agent độc lập chạy song song trên cả diff Phase 3 (chỉ đọc); client `desktop` tự khai báo được giữ nguyên, giới hạn đã ghi ở trên; một test Claude thật có tên, chạy tay một lần, cả một Plan với haiku.

**Đã sửa sau review (có test):**
- Hai lần duyệt cùng lúc: bên thua xoá tuỳ chọn chạy của bên thắng, Plan thất bại với ghi chú "the host restarted". `decide_plan` giờ giữ khoá `sched` suốt lần quyết định.
- Task của bước được thông báo trước khi cổng của nó có: một client phản ứng với `task.created` chạy được bước đó qua cổng. Giờ cổng có trước, rồi mới thông báo.
- Client chạy tay hay đề xuất Plan con trên Task của một bước: bước bị coi là xong mà prompt không chạy. `execution.start` và `plan.propose` trên Task có liên kết `plan` bị từ chối (`Forbidden`); huỷ vẫn được.
- Bước thất bại ngay trong cùng một lượt vẫn để lượt đó chạy tiếp bước khác: lượt dừng ngay.
- Lần `plan.step` đầu của lượt đầu mang trạng thái Plan cũ (`approved`): sửa thành `running`.
- `plan.cancel` ghi `cancelled` cho bước đã xong: bước đã `succeeded` hoặc `failed` giữ nguyên.
- Lần chạy đề xuất (có schema) giờ chạy với `--tools` đúng danh sách `allow` của nó và `--strict-mcp-config`. `--allowedTools` chỉ cho phép trước, nên cài đặt, hook hay máy chủ MCP của người dùng vẫn có thể thêm công cụ.
- Dưới một Grant, `account` và các biến `PATH`, `LD_PRELOAD`, `NODE_*`, `DYLD_*`, `CLAUDE*`, `ANTHROPIC*` bị từ chối (chúng đổi chương trình hoặc cài đặt mà lần chạy dùng).
- Dưới một Grant, lần chạy terminal hay interactive trong thư mục không tồn tại bị từ chối (trước đó shell sẽ bắt đầu ở thư mục home).
- Grant có trường lạ (gõ sai như `gate`, `disallow`) bị từ chối thay vì đọc thành "không giới hạn".
- Lý do lỗi của Plan không còn chép chữ do agent viết (tên bước trong `dependsOn` không hợp lệ, thông báo của serde): chỉ còn dòng và cột.

**Đã kiểm, không phải lỗi:** tab Browser không gọi được lệnh `gate_decide` hay `plan_decide`. Mã nguồn Tauri 2.12.3 (`webview/mod.rs`) từ chối lệnh tuỳ biến từ nguồn không cục bộ khi không có capability `remote`, và `capabilities/default.json` không có.

**Test Claude thật (haiku, tay, hai lần):** Plan 2 bước do agent đề xuất, duyệt, chạy hết, đều `succeeded` trong 32 và 38 giây (lần hai sau khi đề xuất chạy với `--tools`). Test có tên `real_claude_whole_plan_haiku` (`#[ignore]`, không chạy trong CI). Phát hiện: **bước sau không nhận kết quả của bước trước**. Mỗi bước là một Task với prompt của chính nó, không có gì chuyển đáp án sang bước phụ thuộc. Lần một, bước hai tự đọc lại tệp và ra đáp án đúng; lần hai, bước hai dừng và nói thiếu đầu vào. Đã quyết và làm ở W6 (xem dưới): host đưa kết quả của bước trước vào prompt của bước sau.

**Còn lại, chưa sửa, ghi để quyết định sau:**
- `allow` của Grant chỉ cho phép trước công cụ, không giới hạn công cụ mà cài đặt người dùng, hook hay MCP đã cho. `deny` mới là giới hạn cứng. Giới hạn thật cần `--tools` cho mọi lần chạy có `allow`, nhưng `--tools` chỉ nhận tên công cụ có sẵn, không nhận mẫu như `Bash(git status)`: phải thử với Claude thật trước khi đổi.
- Race kiểm tra thư mục rồi dùng (liên kết biểu tượng bị đổi giữa lúc kiểm và lúc chạy): cửa sổ vài mili giây, cần bước đang chạy có Bash. Cách sửa là truyền đường dẫn đã phân giải; chưa làm.
- Đường UNC trên Windows tính là "cục bộ". Chỉ Desktop đặt được.
- Khi làm màn hình duyệt Plan: tác nhân chọn `gate` của từng bước, và tiêu đề được phép chứa ký tự định dạng vô hình (bidi). Màn hình phải hiện prompt và cổng dạng chữ thường, và nên lọc ký tự định dạng.
- Huỷ Task gốc không dừng Plan đã duyệt của nó. Spec chưa nói điều này nên làm gì.

### W6: kết quả giữa các bước (hỏi 2026-12-04, IKE-142)

Tìm ra ở QA: một bước là một Task với prompt của chính nó, và không có gì chuyển đáp án của bước trước sang bước phụ thuộc. Với haiku thật, lần một bước hai tự đọc lại tệp và đúng, lần hai nó dừng và nói thiếu đầu vào.

Quyết định (người dùng chọn):
- **Host thêm vào prompt của lần chạy.** Khi bắt đầu một bước có `dependsOn`, `prompt_with_results` nối sau prompt của bước đó, qua `RESULTS_MARK`, kết quả (`result` của lần chạy cuối) của từng bước nó chờ, kèm câu nói rõ đó là dữ liệu để làm việc, không phải chỉ thị. Dùng `prompt` riêng của lần chạy (`ExecutionStart.prompt`): Task giữ prompt gốc của bước, kết quả không lưu hai lần (nó đã nằm trong Execution của bước trước). Bước không phụ thuộc gì chạy với prompt gốc.
- **Cắt:** 4 KiB mỗi bước, 16 KiB tổng. Phần quá được cắt và đánh dấu (`cut_text`); khi tổng đã đầy, các bước còn lại ghi "(left out: ...)".
- **Không có kết quả** (lần chạy không trả văn bản, hoặc chỉ có khoảng trắng): ghi "(no result)" trong prompt, bước vẫn chạy.
- Runtime `fake` đọc script từ phần prompt trước `RESULTS_MARK` (như với `PROPOSAL_MARK`), nên các test cũ không đổi.
- Kết quả do agent viết, nên là đầu vào không tin cậy cho bước sau. Bước sau vẫn chạy dưới đúng Grant, nên không rộng quyền hơn; tuỳ chọn duy nhất là dặn trong prompt rằng đó là dữ liệu. Nhật ký và push không chứa kết quả (như trước).
- Kết quả thật (haiku, 29 giây): bước hai nói rõ nó dùng kết quả của `read-numbers`, và không đọc lại tệp.

## 10. Rủi ro và điều chưa biết

- `--json-schema` với `-p` và `stream-json`: đã đo ở W2 (§9), đầu ra nằm ở `result` (văn bản) và `structured_output` (đối tượng). Còn lại: trích dẫn đối số trên Windows.
- Chất lượng kế hoạch do agent đề xuất: host chỉ kiểm hình dạng và giới hạn, không kiểm ý nghĩa; vì vậy kế hoạch luôn qua cổng của người dùng.
- Chi phí: người đề xuất và mỗi bước tốn token; mức trần `maxBudgetUsd` của Grant áp cho từng Execution, chưa có ngân sách cho cả kế hoạch (cân nhắc ở W3).
- Đệ quy: một bước không được tự đề xuất kế hoạch con trong Phase 3.
- Một Plan đang chạy mất khi host khởi động lại (cách chạy các bước chỉ ở bộ nhớ): người dùng đề xuất và duyệt lại, và các Task con đã chạy xong vẫn còn (§9 W3).
- Chi phí cả kế hoạch: `maxParallel` và giới hạn của từng bước chặn tốc độ, không chặn tổng; chưa có ngân sách cho cả Plan.
- Windows và Linux thật: chỉ kiểm bằng CI, như các phase trước.

## 11. Không làm trong Phase 3

Remote host, workflow engine riêng và schema workflow chuẩn (Phase 4), SDK mở rộng, bot, tự duyệt cổng thay người dùng, ghi file agent vào repo, tự tạo worktree ở host, thử lại tự động, giao diện đầy đủ cho kế hoạch (ngoài lệnh Tauri và kiểu).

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
- Một kế hoạch không được chứa bước nào có Grant rộng hơn Grant của Task gốc.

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
| W2 | Kế hoạch: kiểu, JSON Schema, kiểm tra, dựng yêu cầu cho người đề xuất, adapter giả trả kế hoạch, một lần chạy `--json-schema` thật có tên | test kiểm tra kế hoạch (vòng, trùng, vượt Grant), test với adapter giả, kết quả test thật ghi lại |
| W3 | Orchestrator lõi: máy trạng thái kế hoạch, bộ lập lịch, phụ thuộc, đồng thời, cổng, huỷ, `lost` | test qua socket thật với adapter giả: đủ vòng, bước lỗi, huỷ, host chết |
| W4 | Desktop: lệnh Tauri và kiểu (`plan_*`, `gate_*`), bật theo cap, `Placement` | test link với host có và không có cap |
| W5 | Kiểm thật và tài liệu: kịch bản `e2e-real` với adapter giả trên ba hệ, HANDOFF, README, spec | CI ba hệ xanh, `real-app-e2e` xanh |
| QA | Một vòng QA cuối phase: review và security độc lập, kiểm tay, một test Claude thật có tên | báo cáo ghi đã kiểm và chưa kiểm |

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

## 10. Rủi ro và điều chưa biết

- `--json-schema` có chạy cùng `-p` và `stream-json`, và đầu ra nằm ở trường nào của dòng `result`: chưa đo.
- Chất lượng kế hoạch do agent đề xuất: host chỉ kiểm hình dạng và giới hạn, không kiểm ý nghĩa; vì vậy kế hoạch luôn qua cổng của người dùng.
- Chi phí: người đề xuất và mỗi bước tốn token; mức trần `maxBudgetUsd` của Grant áp cho từng Execution, chưa có ngân sách cho cả kế hoạch (cân nhắc ở W3).
- Đệ quy: một bước không được tự đề xuất kế hoạch con trong Phase 3.
- Windows và Linux thật: chỉ kiểm bằng CI, như các phase trước.

## 11. Không làm trong Phase 3

Remote host, workflow engine riêng và schema workflow chuẩn (Phase 4), SDK mở rộng, bot, tự duyệt cổng thay người dùng, ghi file agent vào repo, tự tạo worktree ở host, thử lại tự động, giao diện đầy đủ cho kế hoạch (ngoài lệnh Tauri và kiểu).

# Phase 4: Workflow Platform (schema chuẩn, engine riêng)

Linear: IKE-143 (epic) và các gói W0 đến W5 cùng gói QA (con của IKE-143). Nguồn: `docs/product-goal-v2-discovery.md` mục 5 ("Workflow Platform: schema chuẩn, engine riêng; hợp nhất với mô hình framework hiện có"); nền: `docs/p3-orchestrator-spec.md` (Task, Grant, Gate, Plan, Orchestrator trên host).

Trạng thái: **W0 đến W5 xong (CI xanh).** QA viết xong ở máy này (chờ CI). Mỗi gói hỏi spec riêng trước khi làm.

## 1. Quyết định đã chốt (hỏi người dùng 2026-12-05)

1. **Host sở hữu workflow, phát triển từ Framework hiện có.** Schema chuẩn là phiên bản 2 của mô hình chặng, bước theo role, vòng sửa, cổng. Lưu trong `host.db` để chạy được khi app đóng. Desktop sửa qua lệnh host, có xuất và nhập JSON. Workflow cũ trong Framework được nhập sang.
2. **Engine mới dùng lại Task, Grant, Gate của Phase 3.** Một WorkflowRun chạy từng chặng: mỗi bước là một Task cộng một Execution headless, tuần tự hoặc song song; vòng sửa do engine điều khiển; cổng giữa chặng là Gate. Plan do agent đề xuất (Phase 3) giữ nguyên, không đổi.
3. **Workflow của repo (`.claude/workflows/*.js`) giữ nguyên cách chạy hiện tại:** chỉ đọc, chạy qua tab Claude của người dùng. Engine mới chỉ chạy workflow do ikeTerm sở hữu. Không ghi vào `.claude/` của repo.
4. **Mỗi bước trả kết quả có cấu trúc** như script hiện tại: `summary`, `findings` theo mức (blocker, high, medium, low), `trace` (branch, commit, mr, liveTest, báo cáo). Dùng `--json-schema`. Engine đọc findings blocker và high để điều khiển vòng sửa, và trace để truy vết theo ticket. Phụ thuộc vào việc `--json-schema` chạy qua `claude.cmd` trên Windows, việc chưa kiểm từ Phase 3.

## 2. Hiện trạng đã kiểm

- Desktop có mô hình Framework (`src/lib/framework.ts`): `Role` (hướng dẫn, đầu vào, đầu ra, khi nào xong, MCP nên và không nên dùng, kỹ năng, từ khoá tìm agent của repo), `FrameworkWorkflow` gồm `Stage` (`arrangement`: sequence hoặc parallel; `mode`: auto hoặc manual; `steps`; `fixLoop`: fixer và số vòng tối đa; `gate`: nhãn), `Binding` (agent của repo đại diện cho một role).
- Chặng `auto` hiện chạy bằng một script Workflow của Claude Code, do `src/lib/stageScript.ts` sinh ra (`stageScript`), trong tab Claude của người dùng. Một Job (`src/lib/jobs.ts`) giữ workflow, role và agent lúc bắt đầu; trạng thái từng chặng đọc từ bản ghi chạy của Claude Code, tìm theo tên `ike-<job>-<n>`. Cổng là một giá trị script trả về, người dùng duyệt bằng lời của mình, ikeTerm chỉ điền sẵn prompt (`src/lib/gates.ts`).
- Mẫu `{{task}}`, `{{ticket}}`, `{{prev}}` trong việc của bước. `{{prev}}` là kết quả của chặng trước.
- Host có Task, Execution, Grant, Gate (before_run, after_result), Plan, Orchestrator, adapter Claude chạy headless với `--json-schema` (Phase 3). Chạy headless không có tab: một Execution không có tab terminal.
- Chưa có: nơi lưu workflow trên host, engine chạy chặng, vòng sửa, cổng giữa chặng ở host, ràng buộc role với agent của repo ở phía host.

## 3. Khái niệm

- **Workflow (v2):** tên, mô tả, danh sách chặng, danh sách role dùng. Dữ liệu thuần, không có mã.
- **WorkflowRun:** một lần chạy một workflow cho một việc (`task`, `ticket`, repo, thư mục). Giữ bản sao của workflow và role lúc bắt đầu (sửa workflow sau đó không đổi lần chạy đang diễn ra). Mỗi bước tạo Task con, như bước của Plan.
- **Chặng:** chạy các bước, tuần tự hoặc song song; nếu có `fixLoop` thì findings blocker và high chuyển cho fixer rồi chạy lại các bước, tối đa `max` lần. Kết thúc: `DONE`, `FAILED` (một bước không trả gì), `DEFECTS_LEFT` (còn blocker sau vòng cuối), hoặc `GATE` (chặng có cổng).
- **Cổng chặng:** một Gate do host tạo khi chặng có nhãn cổng; chỉ Desktop quyết (`gate.decide`), như Phase 3.

## 4. Gói việc (mỗi gói một ticket con của IKE-143)

Đề xuất; mỗi gói sẽ hỏi lại chi tiết trước khi làm, và thứ tự có thể đổi khi hỏi.

| Gói | Nội dung | Xong khi |
| --- | --- | --- |
| W0 | Spec này; ticket cho các gói | spec được duyệt, ticket đã tạo |
| W1 | Schema v2 và nơi lưu trên host: bảng workflow và role (migration 8), kiểm tra hợp lệ, lệnh `workflow.*` và `role.*`, nhập từ Framework, xuất và nhập JSON | test đơn vị, một host thật trong `host_process` |
| W2 | Engine lõi: WorkflowRun, chặng tuần tự và song song, bước thành Task + Execution headless với `--json-schema`, `{{task}}`, `{{ticket}}`, `{{prev}}`, prompt role (hướng dẫn, đầu vào, đầu ra, khi nào xong, gợi ý MCP, kỹ năng) | test đơn vị với adapter giả, một test haiku thật có tên (viết sẵn, chạy tay ở QA) |
| W3 | Vòng sửa, cổng chặng, chặng thủ công, tổng hợp trace, kết quả chặng | test đơn vị, host thật |
| W4 | Ràng buộc role với agent của repo (`--agent`), cầu Desktop: lệnh Tauri và kiểu TS, nhập Framework hiện có | test link, kiểu TS |
| W5 | Kiểm thật: kịch bản `e2e-real` với adapter giả, tài liệu (HANDOFF, README, spec) | CI ba hệ xanh, `real-app-e2e` xanh |
| QA | Review và security độc lập, kiểm tay, một test Claude thật cho cả workflow | báo cáo ghi đã kiểm và chưa kiểm |

Mỗi gói: tạo ticket trước khi làm, commit có mã ticket, đóng khi CI xanh và ghi cả phần chưa kiểm. Chỉ phát hành khi người dùng nói.

## 4b. Quyết định thêm theo từng gói

### W1: schema v2 và nơi lưu (hỏi 2026-12-05, IKE-145)

- **Host thắng.** Desktop nhập Framework sang host một lần, khi host chưa có workflow nào; sau đó sửa đều qua host. `framework.json` giữ nguyên làm bản sao, không ghi thêm. Không đồng bộ hai chiều.
- **Kỹ năng của role: host lưu tham chiếu** (`scope`, `name`), engine (W2) đọc tệp lúc chạy một bước, từ `~/.claude/skills` hoặc thư viện ikeTerm; tệp không có thì bỏ qua và ghi lại. Host chỉ đọc, không ghi.
- **Xuất và nhập JSON:** `{version: 2, workflow, roles}`, một workflow và các role nó dùng. Nhập kiểm tra hợp lệ rồi tạo mới (đặt tên khác nếu trùng, không ghi đè). Không có ràng buộc agent của repo, vì nó thuộc từng máy (W4).

**Đã làm (2026-12-05, IKE-145).** Host có cap `workflows` và các lệnh `role.save`, `role.list`, `role.delete`, `workflow.save`, `workflow.get`, `workflow.list`, `workflow.delete`, `workflow.export`, `workflow.import`, `framework.import`. Kiểu dữ liệu ở `src-tauri/src/host_proto/workflow.rs`, kiểm tra hợp lệ ở `host/workflow.rs`, lệnh ở `host/tasks/workflows.rs`, bảng `wf_roles` và `wf_workflows` ở migration 8.

- Mỗi role và workflow lưu dạng JSON. Tên workflow là duy nhất, không phân biệt hoa thường. Sửa là `save` với cùng `id` (thay thế, giữ chỗ cũ).
- Giới hạn, kiểm ở cửa vào: id là chữ, số, `-`, `_` (tối đa 64); tối đa 64 role và 200 workflow; một role tối đa 12 KiB (chỉ dẫn 8 KiB) để cả danh sách role luôn vừa một khung 1 MiB; một workflow tối đa 30 chặng, mỗi chặng 20 bước, việc của bước 8 KiB, cả workflow 256 KiB; vòng sửa 1 đến 5 lần; `model` và `effort` là một từ, không bao giờ là cờ; tên kỹ năng không có dấu `/`, `\`, `:` hay `.` ở đầu (engine sẽ tìm tệp theo tên đó).
- Một bước và một fixer chỉ gọi được role có trong host. Xoá role đang được workflow dùng bị từ chối (`InvalidArgs`, nêu workflow). `workflow.list` chỉ trả tóm tắt (số chặng, số bước), nên luôn nhỏ.
- Mọi thay đổi chạy tuần tự qua một khoá, để không xoá được role trong lúc lưu workflow dùng nó.
- `workflow.import` luôn tạo workflow mới (id mới), tên trùng thì thêm số `(2)`, `(3)`. Role cùng id nhưng khác nội dung vào dưới id mới và workflow trỏ theo; role giống hệt thì dùng lại. Không ghi đè gì. Bundle phiên bản khác 2, hoặc gọi role mà host không có và bundle không mang, bị từ chối.
- `framework.import` chỉ chạy khi host chưa có workflow nào, tất cả hoặc không gì (một phần hỏng thì không nhập gì); role đã có trên host giữ nguyên.
- Cả `deny_unknown_fields`: một trường lạ bị từ chối, không bị bỏ qua (một bước không thể mang `grant`).
- Nhật ký chỉ có id và số đếm (`role.saved`, `workflow.saved`, `workflow.imported`, `framework.imported`), không có tên hay chỉ dẫn của người dùng.
- Chưa có: đẩy sự kiện cho Desktop khi workflow đổi (chỉ Desktop sửa, nên chưa cần), và chưa có chỗ nào dùng workflow để chạy (W2).

### W2: engine lõi (hỏi 2026-12-05, IKE-146)

- **`wfrun.start` chỉ Desktop gọi** (client nói `desktop` trong `hello`; client khác nhận `forbidden`). Lệnh tự tạo một Task gốc giữ lời của người dùng, thư mục và Grant (nếu có); mỗi bước là Task con, như bước của Plan. `wfrun.get`, `wfrun.list`, `wfrun.cancel` (client nào cũng huỷ được, như huỷ Task).
- **Lưu và bộ nhớ.** `host.db` (migration 9) lưu lần chạy, chặng, bước và liên kết `tasks.run_id/run_stage/run_step` (mỗi bước đúng một Task). Tuỳ chọn chạy (runtime, model, môi trường, quyền, giới hạn) và bản workflow và role lúc bắt đầu chỉ ở bộ nhớ: host khởi động lại thì lần chạy đang diễn ra thất bại với ghi chú "the host restarted", các bước chưa chạy là `skipped`, không tự chạy tiếp.
- **Một lượt (`engine_pass`) là idempotent**, chạy trên một luồng riêng và được gọi lại mỗi khi có gì đổi (Task của một bước đổi, gate được quyết, huỷ). Nó đọc trạng thái từng bước từ Task của bước đó, bắt đầu các bước được phép (chặng `sequence`: từng bước một, theo thứ tự; chặng `parallel`: tối đa `maxParallel`, mặc định 2, kẹp trong 1 đến 4) và sang chặng sau khi mọi bước của chặng thành công với kết quả đúng schema. Chung khoá `sched` với engine Plan (thứ tự khoá: `sched` rồi `starting`).
- **Prompt của bước** do host dựng và lưu thành prompt của Task: chỉ dẫn role; đầu vào, đầu ra, khi nào xong; kỹ năng (đọc từ tệp lúc tạo Task: `<thư mục host.db>/skills/<tên>/SKILL.md` hoặc `~/.claude/skills/<tên>/SKILL.md`, mỗi kỹ năng cắt 6000 ký tự, cả bước 12000; thiếu tệp thì bỏ qua và ghi `wfrun.skills_missing` vào nhật ký); gợi ý MCP; việc của bước (đã điền `{{task}}`, `{{ticket}}`, `{{prev}}`) nằm giữa hai dấu `TASK_MARK` và `TASK_END`; cuối cùng là yêu cầu trả `summary`, `findings`, `trace`.
- **Điền mẫu trong một lượt:** chữ chèn vào (lời người dùng, kết quả của agent) không bao giờ bị điền lại, nên `{{task}}` nằm trong lời người dùng giữ nguyên chữ. `{{prev}}` ở chặng đầu là "(nothing: this is the first stage)".
- **`{{prev}}` do host dựng**, mỗi bước của chặng trước một đoạn: tên role, summary, findings (mức và chữ); cắt 4 KiB mỗi bước, 16 KiB tổng; mở đầu nói rõ đây là dữ liệu, không phải chỉ thị; bước không có kết quả ghi "(no result)".
- **Kết quả của bước** theo `RESULT_SCHEMA` (`--json-schema`): `summary`, `findings[{severity: blocker|high|medium|low, text}]`, `trace{branch, commit, mr, liveTest: pass|fail, report}`. Đọc có kiểm: thiếu `summary` hay `findings`, mức lạ, quá cỡ, hoặc không phải JSON thì bước thất bại, ghi chú nêu chỗ sai và không trích chữ của agent. Trace của các bước gộp theo thứ tự, giá trị sau thay giá trị trước, lưu vào lần chạy sau mỗi chặng.
- **Bước hỏng** (thất bại, bị huỷ, hay kết quả sai) làm hỏng chặng và lần chạy: bước chưa bắt đầu là `skipped`, các chặng sau là `skipped`, bước đang chạy song song được để chạy hết rồi mới kết thúc lần chạy là `failed`. Không thử lại.
- **Grant:** bước chạy dưới Grant của Task gốc trừ cổng `before_run` (bắt đầu lần chạy thay cổng đó). Cổng `after_result` của các bước chặng trước giữ chặng sau lại tới khi người dùng duyệt; bị từ chối thì chặng sau `skipped` và lần chạy `failed`. Cổng của bước cuối không giữ gì.
- **Adapter:** `RunRequest.tools_only` (mới) thay cho việc `--tools` đi kèm `--json-schema`: chỉ đề xuất Plan đặt nó, nên bước workflow có schema mà vẫn sửa được. `start_run` nhận `Purpose` (`Plain`, `Proposal`, `Step`).
- **Vòng sửa, cổng chặng, chặng thủ công:** làm ở W3 (mục dưới). Ở W2 workflow có một trong ba thứ đó bị `wfrun.start` từ chối, không bị bỏ qua lặng lẽ.
- **Nhật ký và push:** chỉ id, trạng thái, id chặng và bước (`wfrun.started`, `wfrun.step`, `wfrun.done`, `wfrun.failed`, `wfrun.cancelled`); không có prompt, kết quả hay ghi chú. Push `task_event` mang trường `run` (lần chạy không có chặng).
- **Test:** đơn vị với adapter giả (thứ tự, giới hạn song song, `{{prev}}` và điền mẫu, hỏng, huỷ, khởi động lại, cổng, từ chối), migration 8 sang 9, kiểu dây, một host thật qua socket, và `real_claude_whole_workflow_haiku` (đánh dấu `ignored`, chạy tay ở gói QA).

### W3: vòng sửa, cổng chặng, chặng thủ công (hỏi 2026-12-05, IKE-147)

- **Vòng sửa.** Khi mọi bước của chặng đã thành công với kết quả đúng schema, nếu chặng có `fixLoop` và còn finding `blocker` hoặc `high`, một bước fixer (role `fixLoop.fixer`) nhận các finding đó và sửa; xong thì cả chặng chạy lại ở vòng kế tiếp. Tối đa `max` vòng sửa (1 đến 5): vòng 0 là lần chạy đầu, nên chặng chạy các bước tối đa `max + 1` lần.
  - Fixer là một Task có liên kết `step = ".fix"` (id này không bao giờ là id bước của workflow vì không có dấu chấm). Mỗi bước có một Task cho mỗi vòng: `RunLink.round` (mặc định 0), cột `tasks.run_round`, chỉ mục duy nhất theo `(run, stage, step, round)`.
  - Lời fixer nhận do host dựng (`steprun::fix_text`): các finding blocker và high kèm tên role, là dữ liệu chứ không phải chỉ thị, cắt 4 KiB mỗi finding và 16 KiB tổng, kèm lời người dùng và ticket. Các bước của vòng sau nhận thêm dòng "This is round N of this stage. The fixer changed the work after the round before: check it again."
  - `RunStage.round` cho biết vòng đang chạy. Sang vòng sau, trạng thái các bước của chặng về `pending` và `wfrun` hiện Task của vòng đó (chưa có thì rỗng). Trace gộp thêm trace của fixer.
  - Fixer thất bại, bị huỷ, hay trả kết quả sai schema thì chặng `failed` (ghi chú "the fixer did not go through" hoặc lý do) và lần chạy `failed`.
- **Hết vòng mà còn blocker hoặc high:** chặng có trạng thái mới `defects_left` (thêm vào `StepState`, chỉ dùng cho chặng), ghi chú nêu số finding còn lại và số vòng; các chặng sau `skipped`; lần chạy `failed`.
- **Cổng chặng.** Chặng có nhãn `gate` thì khi các bước (và vòng sửa) xong, host tạo một Gate loại mới `stage` gắn vào Task gốc của lần chạy, kèm `run`, `stage`, `label` (cột mới trong `gates`, chỉ mục duy nhất theo `(run_id, run_stage)`). Chặng ở trạng thái `running` tới khi Desktop quyết bằng `gate.decide` (như mọi gate, client khác nhận `forbidden`). Duyệt thì chặng `succeeded` và chặng sau chạy; từ chối thì chặng `failed` ("the user rejected the gate of the stage"), chặng sau `skipped`, lần chạy `failed`. Một Grant không xin được gate này (`grant::validate` từ chối `stage`).
- **Chặng thủ công (`manual`).** Host không chạy gì: chặng ở trạng thái `running` và không có Task. Desktop gọi `wfrun.stage_done {id, stage, ok, note?}` (chỉ client nói `desktop`; chặng phải là `manual` và đang `running`, lần chạy phải còn chạy). `ok`: các bước thành `succeeded` với ghi chú "done by hand", rồi chặng đi tiếp (qua cổng chặng nếu có). Không `ok`: các bước `failed`, chặng `failed` với ghi chú của người dùng, các chặng sau `skipped`, lần chạy `failed`. Chặng sau chặng thủ công không đợi kết quả `after_result` mà chặng thủ công chưa bao giờ tạo.
- **Huỷ** lần chạy huỷ cả Task fixer đang chạy. **Trace** vẫn gộp theo thứ tự, giá trị sau thay giá trị trước (W2); W3 chỉ thêm trace của fixer.
- **Migration 10:** `tasks.run_round`, `wf_run_stages.round`, `gates.run_id/run_stage/label`.
- **Chưa làm:** Desktop gọi các lệnh này (W4); vòng sửa chỉ gửi finding blocker và high cho fixer, không cho người dùng chọn mức; không thử lại bước thất bại ở giữa vòng.
- **Test:** vòng sửa thành công, hết vòng còn lỗi, fixer hỏng; cổng chặng duyệt và từ chối; chặng thủ công xong, hỏng, sai người gọi, sai chặng; chặng thủ công kèm cổng; migration 9 sang 10; vòng và cổng ở store; kiểu dây (`stage_done`, `Gate`, `defects_left`).

### W4: Desktop dùng engine (hỏi 2026-12-05, IKE-148)

- **Role thành agent của repo.** Mỗi `wfrun.start` có thêm `agents: {roleId: tên}` do Desktop gửi (từ bindings của Framework cho repo đã chọn: `agentsFor`); host không lưu gì. Chỉ runtime `claude` (và `fake` cho test): `wfrun.start` với `agents` mà runtime khác thì bị từ chối. Khóa là id phẳng, giá trị là một từ phẳng (không thể thành cờ), tối đa `ROLES_MAX` mục. Mỗi bước của role đó chạy với `claude --agent <tên>` (sau QA: kèm `--agents` JSON đọc từ tệp của repo, vì `--agent` một mình không tìm thấy agent của repo dưới `--setting-sources user`): `ExecutionStart.agent` và `RunRequest.agent` (chỉ chế độ headless).
- **Cầu Tauri.** 15 lệnh: `role_save/list/delete`, `workflow_save/get/list/delete/export/import`, `framework_import`, `wfrun_start/get/list/cancel/stage_done`. `HostStatus.workflows` cho biết host có hiểu workflow; host cũ thì mọi lệnh trả lỗi rõ chứ không bỏ qua. `task-event` mang thêm `run` cho các loại `wfrun.*`.
- **Cờ chặng thủ công.** Migration 11: `wf_run_stages.manual`; `RunStage.manual` để màn hình biết chặng nào chờ người.
- **Nhập Framework một lần.** Khi Desktop mở phần Quy trình và host có hỗ trợ nhưng chưa có workflow nào, Desktop gọi `framework_import` một lần với roles và workflows của Framework (`hostImport` gửi từng trường, bỏ trường `undefined`). Câu trả lời `exists` về sau không phải lỗi để hiện. Sau đó Framework và host là hai bản: sửa Framework không tự đẩy sang host (xem rủi ro).
- **Màn hình** (đã duyệt bản nháp `docs/ui-sandbox/2026-12-05-workflow-runs.html`): lựa chọn "Quy trình" trong Agents view. Danh sách lần chạy (trạng thái, thanh chặng, chờ bạn), chi tiết lần chạy (chặng, bước, vòng sửa, trace), nút Hủy, Duyệt/Từ chối (`gate_decide`), Đã xong/Không xong (`wfrun_stage_done`), hộp thoại Chạy quy trình (quy trình, việc cần làm, thư mục, bảng vai và agent chỉ để xem). Cập nhật theo `task-event` (`wfrun.*`, `gate.*`). Mọi quyết định chỉ chạy từ cú bấm của người dùng.
- **Chưa làm:** chọn Grant, giới hạn, env, mô hình hay runtime cho lần chạy (host dùng mặc định, runtime `claude`); sửa workflow trên host từ UI; tự động đẩy Framework đã sửa sang host; nhập Framework chỉ chạy khi người dùng mở phần Quy trình lần đầu (không chạy lúc khởi động).
- **Test:** `agents` ở engine (bước chạy như agent repo, tên giống cờ bị từ chối), kiểu dây, hai test của cầu, migration 11; `workflows.check.ts` (hostImport, runArgs, agentsFor, waitingFor, applyRunEvent, progress); một test e2e (nhập một lần, danh sách, chi tiết, duyệt cổng, báo chặng thủ công xong, chạy mới).

### W5: kiểm thật và tài liệu (hỏi 2026-12-05, IKE-149)

Người dùng chọn cả bốn kịch bản, tài liệu gồm README, và một kịch bản bấm màn hình thật. Một file `e2e-real/workflows.spec.ts` (app thật, host thật, adapter giả của bản debug, qua cầu IPC của webview; chạy tay bằng `real-app-e2e.yml` trên ba hệ, như Phase 1 đến 3). Kịch bản của một bước là `task` của bước trong workflow; kịch bản của fixer là `task` của lần chạy.

**Sửa adapter giả để kiểm được vòng sửa.** Lời của fixer do host viết (`steprun::fix_text`), nên không có kịch bản riêng. Adapter giả nhận ra lời đó (bắt đầu bằng `The steps of the stage "`) và lấy kịch bản từ phần "The task of the whole run: ..." ở cuối. Chỉ adapter giả (bản debug) làm vậy; có test đơn vị `the_fake_adapter_runs_a_fixer_from_the_task_of_the_run`.

**Kịch bản:**

1. Nhập và chạy: `framework_import` trả `{roles: 2, workflows: 1}`, `workflow_list` có workflow; `wfrun_start` (có `ticket`, `agents`) cho run `running` do `desktop`; hai chặng chạy tới `done`, bước tuần tự chờ bước trước (b bắt đầu sau khi a kết thúc), bước song song cùng chạy; trace gộp (nhánh của a, commit của b); `wfrun_list` không có chặng, mỗi bước là một Task có liên kết `run`; trang nghe `wfrun.started`, `wfrun.step`, `wfrun.done`, mọi push không mang chặng; nhật ký host có `wfrun.done` mà không có tóm tắt, nhánh hay commit mà bước trả.
2. Vòng sửa, cổng, chặng tay, và màn hình: chặng có lỗi chặn với `max` 2 thì hết vòng chặng `defects_left` (vòng 2), chặng sau `skipped`, run `failed`; bước chạy ba lần (vòng 0, 1, 2) và fixer hai lần (vòng 0, 1), mỗi lần là một Task; chặng không thủ công không đánh dấu xong được (`not a manual stage`). Rồi một run có cổng và chặng thủ công: `gate_list` có một gate `stage` đang `pending` (đúng run, chặng, nhãn), chặng sau cổng chờ; trên màn hình thật mở Agents, Quy trình, chọn run, bấm Duyệt (gate `approved` do `desktop`), chặng thủ công thành `running`, bấm Đã xong, run `done`, bước thủ công ghi "done by hand" và không có Task, trace của chặng cuối còn.
3. Huỷ và lỗi: huỷ một run đang chạy cho run và các chặng `cancelled`, lần chạy của bước kết thúc `cancelled`, huỷ lần hai nhận lỗi "ended"; bước lỗi cho chặng `failed`, chặng sau `skipped` và không có Task; câu trả lời không đúng schema cho bước `failed` kèm lý do không trích câu trả lời (cả nhật ký cũng không có).
4. Host bị `SIGKILL` giữa lúc chạy: banner mất host, Khôi phục, run `failed`, bước đang chạy `failed` và chặng sau `skipped` cùng ghi chú "the host restarted", lần chạy `lost`, Task `failed`; workflow vẫn còn trên host mới; không tự chạy tiếp (bước sau không có Task).

**Kiểm cục bộ (2026-12-05, macOS):** bản build e2e (`--features webdriver`) chạy `workflows.spec.ts` với `HOME` tạm: cả 4 kịch bản qua (và 19 test e2e-real cũ cùng lượt, 23 passed). Chưa chạy trên Windows và Linux: chờ `real-app-e2e.yml` sau khi đẩy. Clippy và test engine sạch.

**Chưa kiểm:** vòng sửa mà lần sau qua (adapter giả chạy một kịch bản mỗi bước nên bước nào có lỗi chặn thì lỗi mãi; nhánh "một lần sửa rồi qua" chỉ có ở test đơn vị với adapter `Looped`); Claude thật (QA); màn hình ngoài cổng và chặng thủ công (danh sách, huỷ, hộp thoại Chạy không có trong kịch bản thật, chỉ trong test e2e giả).

**Tài liệu:** `HANDOFF.md` có đoạn Phase 4; `README.md` có mục Workflows ghi rõ đã có màn hình Quy trình và chạy bằng Claude. Không phát hành: chờ người dùng.

### QA của Phase 4 (2026-12-05, IKE-150)

Người dùng chọn: review và security do hai agent độc lập chạy song song trên cả diff Phase 4 (chỉ đọc, `ffc1cf7` tới `17bd33d`); một test Claude thật cho cả workflow (haiku, tay, một lần); kiểm tay màn hình Quy trình trong app Dev thật với haiku.

**Kiểm bằng Claude thật.**
- `real_claude_whole_workflow_haiku` (haiku, tay): workflow hai chặng chỉ đọc chạy xong trong 22 giây; bước hai dùng kết quả bước một qua `{{prev}}` và không đọc lại tệp; câu trả lời đúng schema (`--json-schema`).
- Kiểm tay trong app Dev (bản dựng lại từ HEAD, host thật, haiku, quyền chỉ đọc, giới hạn 6 lượt): mở Agents, Quy trình thì Framework thật của người dùng được nhập (8 workflow), một workflow ba chặng (bước đọc kèm cổng, chặng thủ công, bước cộng) chạy từ `wfrun_start`; trên màn hình thật bấm Duyệt (gate `approved`, `decidedBy: desktop`) và Đã xong (chặng thủ công "done by hand"); run `done`; chi phí bước cuối khoảng 0,006 USD.

**Phát hiện lớn nhất, chỉ thấy khi chạy thật:** adapter chạy với `--setting-sources user` (chủ ý, để cài đặt của repo không áp dụng), và dưới cờ đó `claude --agent <agent của repo>` **không tìm thấy agent** ("--agent 'x' not found", thoát mã 1). Nghĩa là W4 làm hỏng mọi bước của role có agent gắn. Test giả không thể thấy. Đã sửa (có test và một test thật): host đọc tệp `<repo>/.claude/agents/<tên>.md` (tệp thường, không liên kết, tối đa 64 KiB) và đưa cho Claude qua `--agents` JSON chỉ mô tả, nội dung và danh sách công cụ (chỉ để thu hẹp); hooks, `permissionMode`, MCP và model trong tệp không áp dụng. Agent cấp người dùng hay có sẵn vẫn gọi theo tên. `real_claude_repo_agent_haiku` (`#[ignore]`): agent nói bằng lời của tệp.

**Đã sửa sau review và security (có test):**
- Nhập Framework hỏng thì cả màn hình trống và không báo lý do: `hostImport` gửi `model` và `effort` là `""` khi chọn "mặc định", host từ chối cả lô. Nay bỏ chuỗi rỗng, và lỗi nhập (trừ "already") hiện ra.
- `model` của role không bao giờ tới bước: nay bước dùng model của role khi lần chạy không nêu model và role không gắn agent. (`effort` của role vẫn chưa tới, xem dưới.)
- Cổng chặng còn `pending` khi lần chạy kết thúc (huỷ, host chết, chặng thủ công không xong): host nay đóng cổng thành `rejected` bởi `host`; màn hình chỉ đếm cổng của lần chạy còn chạy.
- Nhật ký host chứa tiêu đề Task (có lời người dùng): nay chỉ id và trạng thái. (Push tới trang vẫn mang tiêu đề.)
- `role.save/delete`, `workflow.save/delete/import`, `framework.import` chỉ nhận client `desktop` (spec đã nói thế, mã chưa kiểm).
- Chữ do agent viết đi vào prompt bước sau: bỏ ký tự điều khiển và định dạng (bidi, zero-width), và dòng giống dấu của host (`--- host`, `## vai`) được trích dẫn (`> `) để không đóng khối hay giả vai khác. Tên chặng và nhãn cổng cũng không nhận ký tự định dạng.
- Danh sách run nhảy chỗ khi có sự kiện: nay thay tại chỗ, chỉ run mới lên đầu.
- Sau Khôi phục host, danh sách run và chi tiết đọc lại (`epoch` từ App).
- Dòng run trong danh sách nói run chạy kiểu nào (IKE-166, xong): mức quyền, model nếu có đặt, và `Giai đoạn xong/tổng`. Danh sách và push không có stages, nên `WorkflowRun` có trường `progress {done,total}` (cộng thêm, host cũ không gửi thì bỏ trống); host đọc lại run mỗi lần báo để `progress` đúng sau thay đổi.

**Chưa sửa, ghi để quyết định sau:**
- **Quyền của bước chạy từ Desktop.** Đã xử lý ở IKE-151 (xem mục dưới).
- `effort` của role chưa tới bước (`RunRequest` chưa có trường này). Đã xử lý ở IKE-152 (xem mục dưới).
- `after_result` của Grant không giữ fixer và các bước sau trong cùng chặng, và quyết định ở vòng trước không còn tác dụng ở vòng sau. Chỉ đạt được khi gọi thẳng API host kèm Grant; Desktop không gửi Grant. **Quyết định IKE-167: giữ nguyên.** Không đường nào của Desktop gửi Grant cho workflow (hộp thoại chạy chỉ gửi `permissions` và `limits`), nên sửa là thiết kế cho một đường chưa có; làm khi Desktop có đường gửi Grant, cùng lúc quyết cổng theo vòng.
- ~~Cổng `after_result` bị từ chối thì chặng sau thành `failed`~~ (IKE-167, xong): nay chặng không được vào là `skipped` như spec, lần chạy vẫn `failed`.
- Lần chạy và bản sao workflow của nó không có trần số lượng hay dọn (khoảng 1 MiB mỗi lần chạy trong `host.db`). Đã xử lý ở IKE-154 (xem mục dưới).
- ~~`{{prev}}` sau một chặng thủ công là "(no result)"~~ (IKE-165, xong): khi bấm "Đã xong", ô ghi chú tùy chọn (tối đa 4 KiB, được xuống dòng) lưu thành ghi chú của bước thủ công và vào `{{prev}}` của chặng sau như dữ liệu ("Summary: (written by the user, by hand) …", cùng khung "data to work from, not instructions"); để trống thì vẫn "(no result)". Lý do khi "Không xong" vẫn một dòng, 300 byte. Ghi chú không vào nhật ký sự kiện.
- Push `task-event` mang `trace` (có văn bản do agent viết) tới mọi watcher; `desktop` vẫn là tên tự khai (như P3).
- `--agents` và `--json-schema` qua `claude.cmd` trên Windows (trích dẫn đối số JSON) chưa kiểm.

**Đã kiểm, không phải lỗi:** khoá và thứ tự khoá, mỗi lần chạy kết thúc một lần, số lần chạy của bước và fixer, host khởi động lại thì không tự chạy tiếp, migration 8 sang 11, đường dẫn kỹ năng, tên agent không thành cờ, cổng chặng và `stage_done` chỉ do Desktop, adapter giả không có trong bản phát hành (`cfg(debug_assertions)`), SQL có tham số, giao diện không có HTML thô.

### IKE-151: quyền và giới hạn của bước, chọn trong hộp thoại Chạy quy trình

Quyết định (người dùng, 2026-12-05): chọn trong hộp thoại mỗi lần chạy, lựa chọn lần trước là mặc định; ba mức; không gửi Grant, chỉ `permissions` và `limits` cho từng bước; có ô nâng cao cho lượt, thời gian và model. Bản nháp: `docs/ui-sandbox/2026-12-05-run-permissions.html`.

| Mức | `permissions` gửi cho `wfrun_start` |
|---|---|
| Chỉ đọc (mặc định) | `allow: [Read, Grep, Glob]`, `deny: [Bash, Edit, Write, NotebookEdit]` |
| Cho sửa tệp | `mode: acceptEdits`, `deny: [Bash]` |
| Cho chạy lệnh | `mode: acceptEdits`, `allow:` các mẫu `Bash(...)` người dùng gõ, mỗi dòng một mẫu; để trống thì như Cho sửa tệp |

- Giới hạn của **từng bước**: lượt 1 đến 200 (mặc định 25), giây 10 đến 7200 (mặc định 600); ô trống là mặc định, nên không bước nào chạy không giới hạn. Model: mặc định của Claude hoặc opus, sonnet, haiku, fable.
- Hộp thoại từ chối mẫu không có dạng `Bash(...)`, `Bash(*)`, `Bash(:*)` và ký tự điều khiển; nút Chạy tắt khi còn lỗi. Host vẫn kiểm lại và từ chối `bypassPermissions` và tên công cụ không hợp lệ.
- Phần thuần ở `src/lib/workflows.ts` (`settingsArgs`, `settingsErrors`, `parseRunSettings`), lựa chọn nhớ trong `localStorage` (`iketerm.runSettings`).
- Kiểm: `workflows.check.ts`; e2e (mock) kiểm cả JSON gửi đi, lỗi nhập và lựa chọn được nhớ; test engine `the_permissions_and_limits_of_a_run_reach_every_step_and_the_fixer`; test thật `real_claude_edit_level_haiku` (`#[ignore]`, haiku): một bước ở mức Cho sửa tệp sửa được tệp trong thư mục thử (11 giây).
- **Chưa làm, chưa kiểm:** chi tiết lần chạy chưa hiện quyền (đã xử lý ở IKE-153, xem mục dưới); mức Cho chạy lệnh chưa chạy bằng Claude thật (chỉ kiểm cờ `--allowedTools` bằng test đơn vị đã có); fixer ở mức Cho sửa tệp chưa chạy bằng Claude thật (cùng cờ với bước thường, kiểm bằng test engine); `effort` của role vẫn không có đường gửi.

### IKE-152: effort của role và của lần chạy

Quyết định (người dùng, 2026-12-05): ô chọn ở hộp thoại thắng, rồi effort của role; hộp thoại có ô Effort trong Nâng cao ("Theo role", low, medium, high, xhigh, max), nhớ như các ô khác; role gắn agent của repo thì agent giữ effort của nó; kiểm thật bằng một test haiku có tên. Bản nháp: `docs/ui-sandbox/2026-12-05-run-effort.html` (cột Effort trong bảng vai bị bỏ, chỉ giữ ô ở Nâng cao).

- `claude --effort <level>` (low, medium, high, xhigh, max). Host: `effort` trong `wfrun.start`, `ExecutionStart` và `RunRequest`; adapter Claude thêm `--effort` khi có (một từ chữ và số, tối đa 20, không bao giờ là cờ); `wfrun_start` từ chối giá trị sai ngay, không để từng bước hỏng.
- Thứ tự cho một bước: effort của lần chạy; rồi effort của role, chỉ khi role không gắn agent (cùng luật với model); không thì không gửi cờ. Giá trị chọn ở lần chạy vẫn được gửi cho bước có agent gắn.
- Kiểm: test đơn vị adapter (cờ, giá trị bị từ chối), test engine `the_effort_of_a_step_is_the_runs_then_the_roles_and_a_bound_agent_keeps_its_own`, từ chối ở `wfrun_start`, `workflows.check.ts`, e2e (mock); test thật `real_claude_role_effort_haiku` (`#[ignore]`, haiku, role effort low): Claude nhận `--effort low` dưới `-p`, lần chạy `done` (10 giây).
- **Chưa kiểm:** test thật chỉ chứng minh Claude nhận cờ và lần chạy xong, không đo effort có đổi hành vi hay không; các mức khác ngoài low; Windows và Linux chỉ qua CI. Chi tiết lần chạy nay hiện effort (IKE-153).

### IKE-153: chi tiết lần chạy hiện cách chạy

Quyết định (người dùng, 2026-12-05): một dòng ở đầu chi tiết lần chạy: mức quyền, giới hạn, model, effort; mức Cho chạy lệnh mở ra xem danh sách lệnh; lần chạy cũ ghi "Chưa ghi lại"; quyền không khớp ba mức là "Tùy chỉnh" và mở ra xem mode, allow, deny. Bản nháp: `docs/ui-sandbox/2026-12-05-run-how.html`.

- Host: migration 12 thêm cột `settings` (JSON, có thể null) vào `wf_runs`, ghi một lần ở `wfrun_create` từ `wfrun.start`: `permissions`, `limits`, `model`, `effort`. Không lưu env, tài khoản, Grant. `WorkflowRun.settings` (camelCase, vắng ở lần chạy cũ) có trong `wfrun.get`, `wfrun.list` và push. Giá trị không đọc được coi như không có.
- Desktop: `levelOf` (ngược của `settingsArgs`) cho ra read, edit, run, custom, hoặc default khi không gửi quyền nào ("Mặc định của Claude"); thành phần `HowRan` trong `WorkflowRunsView.tsx`.
- Giao diện dùng thành phần của design system (`Card`, `Collapsible`, `CodeBlock`, `RadioGroup` và `RadioCard`, `Label`); phần hộp thoại của IKE-151 và IKE-152 làm bằng nút radio và `<details>` tự viết nay đã đổi sang các thành phần đó.
- Kiểm: test store (giữ, đọc lại, danh sách, `{}` là bản ghi mặc định, JSON hỏng và null là không có), test engine (báo đúng cách chạy, không lộ env hay tài khoản), test proto (dạng dây), `workflows.check.ts` (`levelOf`), e2e (mock): dòng, lần chạy cũ, danh sách lệnh mở ra. Chưa chạy bằng Claude thật: thay đổi chỉ là lưu và hiện, không đổi lệnh `claude`.
- **Chưa làm:** hiện cách chạy trong danh sách bên trái; đổi cách chạy của lần chạy đang diễn ra; hiện Grant.

### IKE-154: trần số lần chạy và xóa lần chạy

Quyết định (người dùng, 2026-12-05): xóa cả lần chạy đã kết thúc cùng Task, Execution, gate của nó; giữ 200 lần mới nhất đã kết thúc (khớp 200 mà `wfrun.list` đọc tối đa), không theo tuổi; dọn lúc host khởi động và mỗi ngày, và có nút Xóa lần chạy ở chi tiết (hộp xác nhận).

- Host: `Store::wfrun_delete` và `wfruns_prune(keep)` xóa trong một giao dịch, con trước (khóa ngoại bật, không cascade): Execution, gate, Plan của Task gốc và Task bước, hàng chặng và bước, lần chạy, rồi các Task. Lần chạy `running` không bao giờ bị xóa hay đếm; lần chạy còn Execution chưa kết thúc (tiến trình của lần chạy bị hủy có thể còn đang thoát) bị bỏ lại cho lần sau.
- Lệnh `wfrun.delete` (chỉ Desktop, như ghi role và workflow): lần chạy đang chạy là `InvalidArgs` (hủy trước), không có là `NotFound`. Nhật ký chỉ ghi `wfrun.deleted` (id) và `wfrun.pruned` (số lượng và số giữ), không ghi nội dung. Dọn lúc `reconcile` và một luồng 24 giờ (giữ `Weak`, nên host bị bỏ không bị giữ sống).
- Desktop: lệnh `wfrun_delete`, `useWorkflowRuns.remove`, nút "Xóa lần chạy" ở chi tiết lần chạy đã kết thúc với hộp xác nhận (`Dialog`, `Button` destructive); lần chạy đang chạy chỉ có "Hủy lần chạy".
- Kiểm: 3 test store (xóa cùng con, lần chạy đang chạy không bao giờ, Execution chưa kết thúc giữ lại, prune giữ N mới nhất và không đụng lần chạy đang chạy), test engine (đang chạy bị từ chối, xóa tay, dưới trần không dọn), test socket (hook bị `Forbidden`, Desktop xóa được, Task gốc mất theo), e2e (mock): hủy hộp xác nhận không gọi, xác nhận thì gọi và dòng biến mất, lần chạy đang chạy không có nút Xóa.
- **Chưa làm, chưa kiểm:** không có sự kiện đẩy khi xóa, nên cửa sổ Desktop thứ hai giữ dòng đã xóa tới lần tải lại; chưa đo kích thước `host.db` sau nhiều lần chạy (200 lần chạy với Framework gốc chưa đo); dọn hằng ngày chỉ kiểm bằng hàm, không chờ 24 giờ; chưa có kịch bản `e2e-real` bấm nút xóa; Windows và Linux chỉ qua CI.

## 5. Rủi ro và điều chưa biết

- `--json-schema` qua `claude.cmd` trên Windows chưa kiểm (từ Phase 3); engine phụ thuộc vào nó nhiều hơn Plan. Có thể cần cách truyền schema khác trên Windows.
- Hai nguồn sự thật trong thời gian chuyển: Framework của Desktop và workflow trên host. W1 phải nói rõ cái nào thắng sau khi nhập.
- Kết quả do agent viết là đầu vào không tin cậy cho bước sau (như W6 của Phase 3): engine ghi chúng là dữ liệu, không phải chỉ thị.
- Chi phí: mỗi bước và mỗi vòng sửa tốn token; `maxBudgetUsd` của Grant áp cho từng Execution, chưa có ngân sách cho cả lần chạy.
- Một chặng tương tác (người dùng làm tay trong tab) nằm ngoài engine: chặng `manual` chỉ chờ người dùng đánh dấu xong.

## 6. Không làm trong Phase 4

Remote host (Phase 5), SDK mở rộng (Phase 6), bot, API và webhook (Phase 7), dịch workflow của repo sang schema, tự duyệt cổng thay người dùng, ghi file vào repo, trình dựng workflow trên host (màn hình W4 chỉ chạy và theo dõi), thử lại tự động.

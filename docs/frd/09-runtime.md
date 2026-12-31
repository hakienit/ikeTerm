# FRD: Runtime và điều phối

Runtime là hợp đồng để giao tác vụ cho tác tử (Claude Code hiện nay), nhận trạng thái có cấu trúc, và dừng tác tử. Orchestrator là máy trạng thái chạy các bước theo kế hoạch, từng bước là một Task và Execution.

## Mục đích

- Tác vụ chạy dưới host, trả kết quả có cấu trúc (tóm tắt, findings, trace).
- Kế hoạch do tác tử đề xuất, host kiểm và chạy, người dùng duyệt mỗi cổng.
- Quy trình (workflow) là tác vụ gốc có danh sách giai đoạn; mỗi giai đoạn có danh sách bước (hàng sắp hay song song), vòng sửa, cổng. Chạy được bắt đầu từ Desktop.

## Phạm vi

Trong phạm vi:

- Tác vụ (Task) và thực thi (Execution): vòng đời, trạng thái, quyền, giới hạn.
- Adapter runtime: hợp đồng để gọi Claude Code và adapter giả để kiểm.
- Kế hoạch: host dựng lời tác tử, tác tử trả dữ liệu JSON (danh sách bước), host kiểm.
- Orchestrator: máy trạng thái cho kế hoạch và quy trình, chạy các bước theo phụ thuộc.
- Hợp đồng giao việc (Grant): mức trần quyền, giới hạn, danh sách thư mục cho Task.
- Cổng (Gate): điểm dừng để người dùng duyệt hoặc bác: trước chạy (before_run) hoặc sau kết quả (after_result).
- Vòng sửa: fixer nhận blocker và high finding, sửa, giai đoạn chạy lại tối đa N vòng.
- Giai đoạn thủ công: host không chạy bước, chờ người dùng bấm Đã xong.
- Trace: nhánh, commit, MR, liveTest, báo cáo từ từng bước, gộp theo thứ tự.

Ngoài phạm vi:

- Workflow và role: cách tạo, sửa, nhập, xuất. Xem FRD Framework.
- Hộp Chạy quy trình và cách xem lần chạy. Xem FRD Agents view.
- Hàng rào của lần chạy. Xem FRD Host.
- Chạy ở host trên máy khác. Xem FRD Host từ xa.

## Thuật ngữ

- **Tác vụ (Task)**: công việc cần làm, chứa prompt, thư mục, repo, Grant (nếu có) và người quyết.
- **Thực thi (Execution)**: một lần chạy một Task, chứa runtime, chế độ (headless/interactive), model, quyền, giới hạn, trạng thái, kết quả.
- **Hợp đồng (Grant)**: mức trần cho một Task: runtime nào, chế độ nào, quyền, giới hạn, danh sách thư mục, cổng bắt buộc.
- **Cổng (Gate)**: điểm dừng. `before_run`: trước Execution đầu. `after_result`: sau Execution thành công. `stage`: sau giai đoạn chạy. Trạng thái: `pending`, `approved`, `rejected`.
- **Kế hoạch (Plan)**: dữ liệu: danh sách bước (khoá, tiêu đề, lời, phụ thuộc, cổng). Do tác tử đề xuất qua Execution headless.
- **Quy trình (Workflow)**: tên, mô tả, danh sách giai đoạn (arrangement, mode, bước, vòng sửa, cổng). Dữ liệu thuần, không có mã, lưu trong host.
- **Giai đoạn (Stage)**: danh sách bước tuần tự hoặc song song (tối đa N cùng lúc). Có vòng sửa và cổng.
- **Vòng sửa (FixLoop)**: vai fixer nhận blocker và high, sửa, giai đoạn chạy lại. Tối đa N vòng (vòng 0 là lần chạy đầu).
- **Lần chạy (WorkflowRun)**: một lần chạy quy trình cho một việc (tác vụ gốc, ticket, repo, thư mục).
- **Vai (Role)**: hướng dẫn, đầu vào, đầu ra, khi nào xong, MCP nên/không dùng, kỹ năng. Dữ liệu, không mã.

## Yêu cầu

### FR-RT1. Tác vụ và Execution

- Task có: id, tên, prompt, thư mục, repo, Grant (tuỳ chọn), người quyết (desktop, rule, discord, phone, extension, plan hay monitor).
- Execution có: id, task, runtime (claude hay terminal), chế độ (headless/interactive), model, trạng thái (starting, running, exited, lost), kết quả khi kết thúc (succeeded, failed, cancelled, limit_reached), pha khi chạy (running, waiting, idle), kết quả text (tối đa 16 KiB), chi phí USD ước lượng, số lượt, danh sách công cụ bị từ chối.
- Một Task chỉ chạy một Execution tại một thời điểm.
- AC:
  - Lần chạy ghi cách nó được mở và không chứa bí mật: `a_run_reports_how_it_was_started_and_nothing_secret`.

### FR-RT2. Adapter runtime

- Hợp đồng `RuntimeAdapter`: adapter nhận `RunRequest` (tác vụ, cwd, lời, chế độ, model, quyền, giới hạn, tiếp lượt), sinh sự kiện có cấu trúc, ghi kết quả.
- Sự kiện: `Started` (phiên runtime), `State` (Running/Waiting/Idle), `ToolDenied` (công cụ từ chối), `Usage` (chi phí), `Limit` (hết hạn mức), `Finished` (kết quả cuối, một lần duy nhất).
- Adapter Claude headless: `claude -p --output-format stream-json --session-id <id mới hoặc tiếp lượt>`. Môi trường bỏ API key của Anthropic, bỏ `CLAUDECODE`, thêm `DISABLE_AUTOUPDATER=1`. Phân tích NDJSON, ánh xạ sự kiện, giết cây tiến trình khi huỷ.
- Adapter Claude interactive: phiên PTY của host như tab, `--settings` với hook (PreToolUse, PermissionRequest, Notification, Stop), hook báo qua lệnh `runtime.event` trên socket.
- Adapter giả (debug): kịch bản JSON trong lời (danh sách bước với độ trễ ms, kiểu sự kiện).
- AC:
  - Adapter giả sinh đúng một `Finished`: Rust: `what_comes_after_the_first_end_is_dropped`.
  - Adapter Claude đọc đúng output thật của `claude -p`. Rust: `the_real_output_of_claude_code_is_read_as_it_was_written`.
  - Dòng parser không biết bị bỏ qua, không kết thúc lần chạy. Rust: `what_the_parser_does_not_know_is_passed_over_and_never_ends_the_run`.

### FR-RT3. Quyền và Grant

- Quyền: chế độ quyền của Claude Code, danh sách công cụ cho phép (allow) và danh sách cấm (deny).
- Grant: danh sách runtime, chế độ, model, chế độ quyền, allow/deny, giới hạn (maxTurns, maxBudgetUsd, maxSeconds), danh sách thư mục (dirs), danh sách cổng (gates). Khi tạo Execution, hợp thành với quyền của Execution (deny hợp, allow giao).
- Mặc định khi Task không có Grant: Grant rỗng (tương thích Phase 2), Execution chạy dưới quyền mặc định `default`.
- Grant đi cùng `task.create` từ Desktop.
- AC:
  - Grant giữ cho mọi bước của lần chạy: `the_grant_holds_for_every_step_and_its_after_result_gate_holds_the_stage_that_waits`.
  - Vượt Grant bị từ chối ngay: lệnh không tạo Execution: `only_the_desktop_starts_a_run_and_what_could_never_run_is_refused_with_nothing_made`.

### FR-RT4. Kế hoạch

- Người đề xuất là Execution headless của Task gốc, lệnh `plan.propose`.
- Host dựng lời: prompt của Task, dấu phân cách, chỉ dẫn của host, `--json-schema` cho câu trả lời.
- Tác tử trả JSON: `{ steps: [{ key, title, prompt, dependsOn: [key], gate: bool }] }`. Tối đa 20 bước, khoá không trùng, không vòng phụ thuộc.
- Host kiểm: hình dạng, khoá duy nhất, giới hạn kích thước, Grant của bước không lớn hơn Grant gốc.
- Nếu kiểm qua: Plan `proposed`. Nếu không: Execution `failed` với lý do, không có Plan.
- Lệnh `plan.decide` chỉ Desktop gọi. Duyệt: Plan `approved` → chạy ngay. Từ chối: Plan `cancelled`.
- AC:
  - Câu trả lời không phải kế hoạch bị từ chối, kèm lý do: `what_is_not_a_plan_is_refused_with_a_reason`.
  - Kế hoạch tác tử trả được kiểm, lưu cùng các bước và báo cho người theo dõi: `a_plan_the_agent_answered_is_checked_kept_with_its_steps_and_told_to_watchers`.
  - Chỉ Desktop duyệt Plan; Plan chạy tới cuối, mỗi bước là một Task: `a_plan_is_approved_by_the_desktop_only_and_runs_to_the_end_with_the_steps_as_tasks`.

### FR-RT5. Orchestrator

- Máy trạng thái cho Plan: `proposed` → `approved` (duyệt) → `running` → `done` (kết thúc bình thường) hay `failed` (bước lỗi), `cancelled` (huỷ).
- Mỗi bước là Task con chạy qua `execution.start` như mọi Execution, chứa Grant gốc bỏ `before_run`.
- Phụ thuộc: bước chỉ chạy khi mọi bước nó chờ `succeeded` và cổng `after_result` được duyệt.
- Song song: tối đa N bước cùng lúc (mặc định 2, kẹp 1–4).
- Bước lỗi: các bước chưa bắt đầu `skipped`, bước đang chạy để kết thúc, Plan `failed`.
- Không thử lại.
- AC:
  - Bước chỉ chạy sau các bước nó chờ, và Plan kết thúc `done`: `an_approved_plan_runs_its_steps_after_the_steps_they_wait_for_and_ends_done`.
  - Bước lỗi làm Plan lỗi; chỉ Desktop đã chứng minh hủy được Plan đang chạy (H5, IKE-277): `a_failing_step_fails_the_plan_and_a_plan_is_cancelled_by_the_desktop_only_while_it_runs`.
  - Plan đang chạy khi host dừng được host sau cho kết thúc `failed`: `a_plan_that_was_running_when_the_host_stopped_is_failed_by_the_next_host`.

### FR-RT6. Lần chạy quy trình

- Lệnh `wfrun.start` Desktop gọi: quy trình, việc (prompt), ticket, thư mục, vai → agent của repo, tuỳ chọn chạy (runtime, model, env, quyền, giới hạn).
- Task gốc chứa việc, ticket, repo, thư mục, Grant từ quy trình.
- Mỗi giai đoạn có trạng thái: `pending`, `running`, `succeeded`, `failed`, `defects_left` (hết vòng còn blocker), `cancelled`.
- Mỗi bước của giai đoạn là Task con; nếu giai đoạn có vòng sửa, bước fixer là Task với `step_key = ".fix"` (không bao giờ trùng khoá bước của workflow).
- Giai đoạn thủ công (`manual`): host không chạy gì, chờ Desktop bấm `wfrun.stage_done` (xong hay không xong).
- Cổng giai đoạn: host tạo Gate loại `stage` khi giai đoạn có nhãn, chờ Desktop `gate.decide`.
- Lệnh `wfrun.get`, `wfrun.list`, `wfrun.cancel`, `wfrun.stage_done` và `wfrun.resume` (hai lệnh sau chỉ Desktop).
- Bước agent có chính sách `retry` (quy trình dạng đồ thị, chỉ trên macOS) mà hỏng thì không hỏng ngay: bước giữ `running`, nút đọc "Chờ thử lại", hết giờ chờ và khi host đã xác nhận mọi thứ lần trước mở ra đã dừng thì chạy lại thành một lần chạy mới của chính Task đó. Chi tiết, các lần từ chối và giới hạn ở FR-H23 của FRD Host. Sau khi host khởi động lại, bước đang chờ chưa tự đi tiếp: lần chạy hỏng và bạn bấm "Chạy tiếp" (FR-RT14).
- AC:
  - Lần chạy tuân theo Grant và cổng: `the_grant_holds_for_every_step_and_its_after_result_gate_holds_the_stage_that_waits`.
  - Fixer nhận blocker và high, sửa, giai đoạn chạy lại: `blocker_and_high_findings_go_to_the_fixer_and_the_steps_run_again_in_the_next_round`.
  - Giai đoạn thủ công chờ người dùng: `a_manual_stage_runs_nothing_and_waits_for_the_desktop_to_say_it_is_done`.
  - Giai đoạn có vòng sửa kể cả Task của các vòng trước và của fixer (IKE-389): `a_stage_of_a_fix_loop_lists_the_tasks_of_its_earlier_rounds_and_its_fixers`, `a_working_fixer_is_listed_and_one_that_ran_again_is_listed_once`.
  - Giai đoạn chạy theo thứ tự, bước trong giai đoạn tuần tự chạy lần lượt, trace được gộp: `stages_run_in_order_steps_in_a_sequence_one_by_one_and_the_trace_is_merged`.
  - Giai đoạn song song không chạy quá số bước cùng lúc nó cho phép: `no_more_steps_run_at_once_than_the_stage_allows`.

### FR-RT7. Người quyết

- Task ghi người quyết (decided_by): `desktop`, `rule:<id>`, `discord`, `phone:<mã thiết bị>` (bản ghi trước 2026-12-31 là tên điện thoại), `extension:<id>` hoặc `plan:<id>`. Task cũng ghi hàng chờ mà đề xuất đã nằm trong, nếu có: `api:<token>`, `monitor:<id>`, `phone-bot`, `phone-web:<thiết bị>` hoặc `agent:<task>` (task con do agent đề xuất, FR-RT15).
- Execution kế thừa người quyết của Task.
- Lệnh chỉ Desktop: `task.create`, `execution.start`, `plan.propose`, `plan.decide`, `gate.decide`, `gate.push_edit`, `gate.push_retry`, `wfrun.start`, `wfrun.stage_done`, `wfrun.resume`, `wfrun.nodes`, `wfrun.node_text`, `wfrun.compare`, `eval.stats`, `note.list`, `note.add`, `note.update`, `note.delete`, `host.load`.
- Nhật ký ghi người quyết trong sự kiện.
- AC:
  - Chỉ Desktop được duyệt cổng: `a_stage_that_ends_in_a_gate_waits_for_the_desktop_and_a_rejected_gate_fails_the_run`.
  - Người quyết ghi vào nhật ký: `a_run_reports_how_it_was_started_and_nothing_secret`.

### FR-RT8. Các lệnh task

- `task.create` — tạo Task mới (Desktop only).
- `task.get` — lấy Task (kèm prompt, Grant).
- `task.list` — danh sách Task (không mang prompt).
- `task.cancel` — hủy Task (huỷ Execution đang chạy). Task mà lần chạy mới nhất đã thành công thì không hủy được (`exists`, không đổi gì, không có sự kiện; IKE-377). Task gốc của một lần chạy quy trình thì từ chối (`forbidden`): dừng lần chạy ở Quy trình. Nếu Task gốc đang có lần chạy riêng của nó (tạo ra trước IKE-378) thì lệnh chỉ dừng lần chạy đó, Task và Việc không đổi.
- Task gốc của một lần chạy quy trình không khởi chạy được, bằng bất cứ đường nào; lệnh chạy đang chờ chỗ trên nó bị bỏ một lần. `task.list` và `task.get` đánh dấu Task đó bằng `runRoot: true` (IKE-378).
- `task.watch` — nghe sự kiện Task (trả task-event qua push).

### FR-RT9. Các lệnh execution

- `execution.start` — chạy Execution của Task (Desktop only, kiểm Grant).
- `execution.cancel` — hủy Execution (kết thúc tiến trình adapter).

### FR-RT10. Các lệnh cổng

- `gate.list` — danh sách Gate (task, state, limit).
- `gate.decide` — duyệt hay bác Gate (chỉ Desktop, ghi người quyết).
- `gate.push_edit` — sửa tiêu đề, nội dung và tên nhánh của gate push đang chờ (chỉ Desktop).
- `gate.push_retry` — thử lại push đã duyệt nhưng thất bại, hoặc kiểm tra lại gate push đang bị chặn (chỉ Desktop). Host push và mở PR sau khi duyệt; lần chạy không giữ khoá nào (IKE-273).

### FR-RT11. Các lệnh kế hoạch

- `plan.propose` — đề xuất Plan (Desktop only, lệnh tạo Execution headless của người đề xuất).
- `plan.get` — lấy Plan (kèm danh sách bước).
- `plan.list` — danh sách Plan (không mang bước).
- `plan.decide` — duyệt hay bác Plan (chỉ Desktop).
- `plan.cancel` — hủy Plan.

### FR-RT12. Các lệnh lần chạy

- `wfrun.start` — chạy Workflow (Desktop only).
- `wfrun.get` — lấy WorkflowRun (kèm giai đoạn, bước, trace; giai đoạn có vòng sửa kèm `loopTasks`: Task của các vòng trước và của fixer).
- `wfrun.list` — danh sách WorkflowRun (không mang giai đoạn).
- `wfrun.cancel` — hủy WorkflowRun.
- `wfrun.stage_done` — đánh dấu giai đoạn thủ công xong (Desktop only).
- `wfrun.resume` — cho lần chạy hỏng hay đã hủy chạy tiếp từ bước hỏng (Desktop only, cap `wfrun.resume`).
- `wfrun.nodes` — các nút và cạnh của sơ đồ một lần chạy: trạng thái, lý do, từng lần chạy của nút, giờ và chi phí, không có chữ của agent (Desktop only, cap `wfrun.nodes`). Quá 900 KiB thì bỏ các lần chạy cũ và `cut` là true.
- `wfrun.node_text` — đầu vào, đầu ra, lỗi và ghi chú của một nút, đọc khi mở khung nút và đã qua bộ lọc mã bí mật; `whole` để đọc cả prompt (Desktop only, cap `wfrun.nodes`).
- `wfrun.compare` — so hai lần chạy của cùng một quy trình: có được dựng từ cùng quy trình, Role và định nghĩa agent không, và số lỗi theo mức của mỗi lần qua mọi vòng sửa; không có chữ của task hay của agent (Desktop only, cap `wfrun.compare`).
- `eval.stats` — số liệu các lần chạy headless host còn giữ, theo quy trình, vai hay model (Desktop only, cap `eval.stats`, FR-RT16).
- `note.list`, `note.add`, `note.update`, `note.delete` — ghi chú host giữ cho mỗi repo (Desktop only, cap `notes`, FR-RT17).
- `host.load` — số lần chạy headless đang chạy, và thư mục có trên host không (Desktop only, cap `host.load`, FR-RT18).

### FR-RT13. Sự kiện adapter

- `runtime.event` — hook của lần chạy interactive báo sự kiện cho host. Hook chạy `iketerm --adapter-hook`.
- AC:
  - Hook báo cho host thật việc Claude đang làm, không bao giờ làm Claude chờ hay lỗi, và prompt trong input của hook không tới host. Rust: `the_hook_program_tells_a_real_host_what_claude_does_and_never_fails` (chỉ Unix).

### FR-RT14. Chạy tiếp lần chạy hỏng

- Lần chạy `failed` hay `cancelled` chạy tiếp được, dù hỏng vì host khởi động lại, bước lỗi, hết lượt hay hết giờ, hay bị hủy.
- Các giai đoạn đã `succeeded` giữ nguyên, kết quả vẫn là đầu vào của giai đoạn sau.
- Từ giai đoạn đầu tiên chưa xong, mọi bước chưa `succeeded` chạy lại. Bước đã có Task được thêm một Execution mới của chính Task đó: phiên mới, cùng prompt. Fixer của vòng đang dở cũng vậy.
- Task của bước bị hủy cùng lần chạy được mở lại.
- Bước có chính sách tự thử lại (FR-H23): lần chạy bị hủy hay dừng khi bước đang chờ thử lại thì bước đọc là "Hỏng" và hàng chờ bị xóa; host khởi động lại giữa lúc chờ cũng kết thúc lần chạy như "the host restarted". Chạy tiếp cho bước đó số lần thử mới (`extra`) nhưng không trả lại 10 lần tự thử lại của cả lần chạy, và số "Lần n/m" hiện ra đi tiếp chứ không về 1.
- Bước chạy như lần chạy đã ghi: workflow và role lúc bắt đầu, quyền, giới hạn, model, effort, runtime, số bước cùng lúc, agent của repo. Extension của workflow được kiểm lại theo hiện tại; extension đã gỡ hay đổi thì từ chối.
- Cổng giai đoạn mà host đóng khi lần chạy dừng được hỏi lại. Cổng người dùng đã duyệt giữ nguyên; riêng giai đoạn có kiểm tra mà chưa xong thì cổng đã duyệt được hỏi lại sau khi kiểm tra chạy lại, trừ cổng đẩy code đang đẩy hoặc đã đẩy.
- Từ chối, kèm lý do:
  - lần chạy bắt đầu với biến môi trường (đặt hay bỏ) hay account (host không giữ chúng, kể cả tên biến);
  - lần chạy từ trước khi host ghi cách chạy;
  - lần chạy dừng vì người dùng từ chối cổng, hay còn blocker sau vòng sửa;
  - lần chạy còn bước đang dừng dở.
- Mỗi lần chạy tiếp ghi sự kiện `wfrun.resumed` kèm giai đoạn chạy tiếp. Chỉ Desktop gọi được lệnh này.
- AC:
  - Lần chạy hỏng chạy tiếp từ bước hỏng, cùng Task với Execution thứ hai, chỉ từ Desktop và chỉ một lần: `a_failed_run_goes_on_from_its_failed_step_as_a_new_execution_of_the_same_task_and_only_from_the_desktop`.
  - Lần chạy mất do host khởi động lại hay bị hủy chạy tiếp được, Task bị hủy mở lại: `a_run_lost_to_a_restart_or_cancelled_goes_on_and_its_cancelled_step_is_the_users_work_again`.
  - Cổng host đã đóng được hỏi lại, lời từ chối của người dùng giữ nguyên: `a_run_that_goes_on_asks_again_the_gate_the_host_closed_and_the_users_no_stands`.
  - Bước đang chờ thử lại khi host khởi động lại: lần chạy hỏng, chạy tiếp được: `a_wait_that_a_new_host_finds_ends_the_run_and_it_can_be_run_again`.
  - Fixer hỏng chạy lại: `a_fixer_that_failed_runs_again_when_the_run_goes_on`.
  - Từ chối lần chạy có biến hay account, lần chạy cũ, và lần chạy còn blocker: `a_run_cannot_go_on_with_what_the_host_never_kept_or_with_defects_left`.

### FR-RT15. Agent đề xuất task con

- Lần chạy headless thường và bước của quy trình được đề xuất task con. Lần chạy đề xuất kế hoạch, lần chạy interactive và lần chạy có biến môi trường hay account riêng thì không.
- Host thêm vào chỉ dẫn của runtime cách đề xuất (Claude: `--append-system-prompt`). Lần chạy thường kết thúc câu trả lời bằng một khối `iketerm-subtasks` chứa danh sách JSON `{ title, prompt }`. Bước của quy trình dùng trường `subtasks` trong câu trả lời JSON.
- Chỉ lần chạy `succeeded` mới đề xuất. Host đọc đề xuất lúc lần chạy kết thúc, bỏ khối đề xuất khỏi kết quả lưu của lần chạy thường. Câu trả lời dài bị cắt ở phần đầu, khối đề xuất ở cuối được giữ.
- Mỗi lần chạy giữ tối đa 5 đề xuất. Đề xuất thừa, tiêu đề rỗng hay quá 200 ký tự, prompt rỗng hay quá dài bị bỏ. Nhật ký `subtask.proposed` chỉ ghi id lần chạy, id Task, số đề xuất đã nhận và đã bỏ.
- Đề xuất nằm trong hàng chờ duyệt, dưới `agent:<id task cha>`, tối đa 10 đề xuất chờ mỗi Task. Agent chỉ viết tiêu đề và prompt. Host ghi thư mục, Task cha, lần chạy quy trình (nếu có) và mức trần.
- Mức trần là Grant của task con, lấy từ lần chạy cha sau khi áp Grant của cha: runtime, chế độ headless, model, chế độ quyền, allow, deny, giới hạn. Cha không giới hạn công cụ thì trần là các công cụ chỉ đọc (Read, Grep, Glob). Cha ở `bypassPermissions` thì trần là `default`. Trần không phải Grant hợp lệ (danh sách quá dài) thì lần chạy không được đề xuất, nhật ký ghi `subtask.unoffered`.
- Chỉ Desktop duyệt. Điện thoại và bot không duyệt hay từ chối được đề xuất này.
- Duyệt tạo Task với trần làm Grant và chạy ngay, lần chạy đầu không có MCP server. Người duyệt chỉ hạ được: cấm thêm công cụ (Chỉ đọc cấm Bash, Edit, Write, NotebookEdit), giới hạn nhỏ hơn. Yêu cầu vượt trần bị từ chối trước khi tạo Task, đề xuất chờ lại.
- Không chạy được sau khi đã tạo Task: Task bị hủy, đề xuất ghi `failed` kèm lý do.
- AC:
  - Lần chạy thành công gửi tối đa 5 đề xuất với trần của lần chạy, khối đề xuất ra khỏi kết quả: `a_run_that_succeeded_files_five_proposals_with_the_ceiling_its_run_had_and_its_answer_loses_the_block`.
  - Lần chạy hỏng hay có biến riêng không đề xuất: `a_failed_run_or_one_with_its_own_variables_proposes_nothing`.
  - Duyệt tạo Task dưới trần và chạy, yêu cầu vượt trần bị từ chối, điện thoại không quyết được: `approving_makes_the_task_under_the_ceiling_and_runs_it_and_asking_more_is_refused`.
  - Bước của quy trình đề xuất trong câu trả lời, đề xuất ghi lần chạy: `a_step_proposes_sub_tasks_in_its_answer_and_they_wait_for_the_desktop_naming_the_run`.
  - Trần là quyền của cha, cha không giới hạn công cụ thì chỉ đọc: `the_ceiling_is_what_the_parent_had_and_an_open_tool_list_is_read_only`.
  - Câu trả lời dài giữ khối đề xuất ở cuối: `a_long_answer_that_ends_with_proposed_sub_tasks_keeps_them_and_cuts_its_head`.

### FR-RT16. Số liệu đánh giá agent

- Lệnh `eval.stats { days, by }`: các lần chạy headless bắt đầu trong 7, 30 hay 90 ngày qua, nhóm theo quy trình, vai hay model. Chỉ Desktop gọi.
- Số liệu lấy từ dữ liệu host đã giữ, không tạo lần chạy nào. Lần chạy interactive và terminal không được tính.
- Task thường và bước của Plan là một nhóm. Vai lấy theo id, tên theo bản quy trình mà lần chạy đã giữ. Lần chạy của fixer thuộc vai fixer của giai đoạn.
- Model là model đã chọn khi chạy. Host ghi model mỗi lần chạy, `default` khi không chọn. Bước cũ lấy model từ cách chạy của lần chạy quy trình. Lần chạy từ trước khi host ghi model là `unknown`.
- Mỗi nhóm có: số lần chạy; số thành công, hỏng, hủy, hết hạn mức, mất; tổng chi phí và số lần có chi phí; tổng lượt; tổng thời gian của lần chạy đã kết thúc; số lần của fixer; số lần chạy lại một Task đã chạy; findings theo mức của các bước thành công (mọi vòng); ba công cụ bị từ chối nhiều nhất. Nhóm theo quy trình có thêm số lần chạy quy trình bắt đầu trong khoảng và số đã xong.
- Tỷ lệ xong = thành công / đã kết thúc. Đã kết thúc gồm thành công, hỏng, hủy, hết hạn mức và mất. Lần chạy đang chạy chỉ được tính vào số lần chạy.
- Host chỉ giữ 200 lần chạy quy trình mới nhất: câu trả lời ghi thời điểm của lần chạy cũ nhất được tính.
- Kết quả của các bước chỉ được đọc vài cái mỗi lần, để không giữ cơ sở dữ liệu và bộ nhớ lâu.
- AC:
  - Lần chạy được đếm theo cách kết thúc, lần chạy đang chạy chỉ là một lần chạy: `runs_are_counted_by_how_they_ended_and_a_run_going_counts_only_as_a_run`.
  - Fixer thuộc vai của giai đoạn, vai mang tên lần chạy đã giữ: `a_fixer_is_its_stages_role_and_a_role_is_named_as_the_run_kept_it`.
  - Model là model đã chọn, lần chạy cũ là không rõ: `the_model_is_the_one_asked_and_a_run_from_before_the_host_kept_it_is_unknown`.
  - Findings đếm theo mức: `findings_are_counted_by_severity_and_an_answer_that_is_not_one_adds_nothing`.
  - Host đếm lần chạy headless theo quy trình, vai và model, chỉ cho Desktop: `the_evaluations_count_a_hosts_headless_runs_by_workflow_role_and_model_for_the_desktop_only`.

### FR-RT17. Ghi chú theo repo

- Host giữ ghi chú cho mỗi repo. Repo là worktree chính của thư mục; thư mục ngoài repo là chính nó. Worktree phụ đọc ghi chú của repo. Host tìm repo bằng cách đọc file, không chạy git; đường dẫn mạng bị từ chối theo chữ của nó, ổ đĩa đã gán chữ cái thì dùng được (IKE-374).
- Mọi lần chạy headless trong repo đọc ghi chú sau prompt: lần chạy thường, bước của quy trình, lần chạy đề xuất kế hoạch, kể cả lần chạy có biến môi trường hay account riêng. Lần chạy interactive và terminal không đọc.
- Ghi chú đi qua stdin, sau prompt, giữa hai dòng đánh dấu của host. Ghi chú không bao giờ nằm trong tham số dòng lệnh hay nhật ký.
- Mỗi lần chạy nhận ghi chú nguyên vẹn, sửa gần nhất trước, tối đa 8 KB. Ghi chú vượt 8 KB không được gửi; Desktop đánh dấu chúng.
- Mỗi repo tối đa 50 ghi chú, mỗi ghi chú 1 đến 1000 ký tự sau khi bỏ ký tự điều khiển. Ghi chú là một dòng: xuống dòng thành dấu cách. Repo đã đủ hay ghi chú trùng thì bị từ chối.
- Lệnh `note.list { repo? }`, `note.add { repo, text }`, `note.update { id, text }`, `note.delete { id }`: chỉ Desktop. Thư mục được đổi thành repo của nó như lần chạy. `note.list` trả các repo có ghi chú, và chỉ ghi chú của repo được hỏi. Nhật ký `note.added`, `note.updated`, `note.deleted` chỉ ghi id, repo và nguồn.
- Agent đề xuất ghi chú lúc kết thúc lần chạy, như task con (FR-RT15): lần chạy thường dùng khối `iketerm-notes` chứa danh sách chuỗi JSON, bước của quy trình dùng trường `notes`. Mỗi lần chạy tối đa 3 ghi chú, 1000 ký tự mỗi ghi chú.
- Đề xuất ghi chú vào hàng chờ duyệt dưới `agent:<id task>`, loại `note`. Ghi chú repo đã có hay đang chờ duyệt thì bị bỏ. Nhật ký `note.proposed` chỉ ghi số đã nhận và đã bỏ.
- Chỉ Desktop duyệt. Duyệt thêm ghi chú với nguồn `agent:<id task>`. Repo đã đủ 50 ghi chú thì từ chối, đề xuất chờ lại. Ghi chú đang chờ không tới lần chạy nào.
- AC:
  - Lần chạy chỉ đọc ghi chú của repo nó, ghi chú đang chờ không tới lần chạy nào, điện thoại không quyết được: `a_run_reads_the_notes_of_its_repo_only_and_a_note_waiting_for_approval_reaches_none`.
  - Repo giữ tối đa 50 ghi chú, duyệt quá số đó thì đề xuất chờ lại: `a_repo_keeps_fifty_notes_and_an_approval_past_them_waits_again`.
  - Lần chạy nhận ghi chú nguyên vẹn, mới nhất trước, tối đa 8 KB: `a_run_gets_whole_notes_newest_first_up_to_eight_kilobytes`.
  - Repo là thư mục tuyệt đối, không phải gốc ổ đĩa: `a_repo_is_an_absolute_folder_and_never_a_disks_root`.
  - Worktree phụ và thư mục con đọc ghi chú của repo: `a_linked_worktree_and_a_folder_inside_read_the_notes_of_their_repo`.
  - Ghi chú đến trong khối hay trường riêng, giữ ba ghi chú hợp lệ: `notes_come_in_their_own_block_or_field_and_three_sound_ones_are_kept`.
  - Ghi chú đi sau prompt trên stdin, không trong tham số: `the_repos_notes_follow_the_prompt_on_stdin_and_never_in_the_arguments`.

### FR-RT18. Độ bận của host

- Lệnh `host.load { cwd? }` trả `headless`: số Execution headless đang `starting` hay `running` trên host.
- Khi có `cwd`, câu trả lời có thêm `cwd`: đường dẫn tuyệt đối đó có phải thư mục trên host không.
- Chỉ Desktop gọi: hỏi thư mục có tồn tại không là việc của người dùng, không phải của mọi client.
- Desktop dùng lệnh này để chọn host rảnh nhất (FRD Host từ xa, FR-R6).
- AC:
  - Độ bận là số lần chạy headless đang chạy, thư mục được kiểm, chỉ Desktop hỏi được: `a_hosts_load_is_its_headless_runs_going_and_it_says_whether_a_folder_is_there_to_the_desktop_only`.

## Giới hạn

- Task con chỉ mang quyền và giới hạn, không mang MCP: lần chạy đầu không có MCP server, lần chạy sau của Task do Desktop chạy theo cách người dùng chọn.
- Mỗi task con được giới hạn bằng giới hạn của cha: năm task con có thể tiêu tới năm lần ngân sách của cha.
- Agent chỉ đề xuất lúc kết thúc lần chạy, không đề xuất giữa chừng.
- Số liệu đánh giá chỉ tính lần chạy host còn giữ: lần chạy quy trình bị xóa hay quá 200 lần mới nhất không còn trong số liệu.
- Findings lặp lại qua các vòng sửa được đếm mỗi vòng.
- Bước chạy tiếp (FR-RT14) đọc ghi chú hiện tại của repo, không phải ghi chú lúc lần chạy bắt đầu.
- Ghi chú vượt 8 KB không tới lần chạy: người dùng xóa hay rút gọn ghi chú cũ.
- Ghi chú theo đường dẫn trên host: cùng một repo ở hai thư mục khác nhau là hai bộ ghi chú. Trên ổ mạng đã gán chữ cái, mỗi thư mục gõ vào (cả thư mục con và worktree phụ) có ghi chú riêng; worktree bị dời bằng tay cũng vậy cho tới khi chạy `git worktree repair`.
- Lần chạy headless tiếp phiên cũ cũng nhận lại ghi chú (tới 8 KB mỗi lượt), để luôn có ghi chú mới nhất.
- Trần chỉ đọc (Read, Grep, Glob) chỉ là danh sách công cụ được duyệt sẵn: công cụ mà cài đặt riêng của người dùng cho phép vẫn dùng được, như ở lần chạy cha. Chỉ danh sách cấm của "Chỉ đọc" chặn hẳn.

- Execution mới của bước chạy tiếp ghi người quyết của lần chạy gốc; sự kiện `wfrun.resumed` cho biết Desktop quyết chạy tiếp.
- Lần chạy dừng vì người dùng từ chối cổng `after_result` của một bước không chạy tiếp được: dùng "Chạy lại từ đầu".
- Tiếp lượt (resume) chưa thử trên Windows thật.
- Vòng sửa chỉ gửi blocker và high cho fixer, không cho người dùng chọn.
- Không thử lại bước thất bại giữa vòng sửa.

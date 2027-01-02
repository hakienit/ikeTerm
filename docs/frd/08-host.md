# FRD: Host

Host là tiến trình nền `iketerm-host`. Nó giữ phiên terminal, task, lần chạy, workflow, monitor và nhật ký sự kiện. Đóng app thì host vẫn chạy; mở lại app thì app nối vào cùng host.

## Mục đích

- Phiên terminal và việc của agent không mất khi app đóng.
- Chỉ Desktop đã chứng minh danh tính mới mở được việc cho agent.
- Mọi việc quan trọng có trong nhật ký, nhưng nhật ký không bao giờ chứa bí mật.
- Lần chạy của agent nằm trong hàng rào, không đọc được dữ liệu của host.

## Phạm vi

Trong phạm vi:

- Vòng đời của host: khởi động, tự tắt khi rảnh, chế độ thường trú, tắt theo lệnh.
- Đường nối, giao thức và lệnh `hello`.
- Danh tính của Desktop và khóa của nó.
- Nhật ký sự kiện.
- Hàng rào (sandbox) của lần chạy.
- Kho bí mật và thư mục dữ liệu.
- Việc trên host: bản ghi, sáu trạng thái, người quyết định và các điều host từ chối (FR-H8).
- Nhật ký kiểm toán: dòng quyết định có chuỗi ký, kiểm tra, giữ một năm và hai lệnh đọc (FR-H9).
- Mô hình đọc của một Việc: thẻ, dấu "cần bạn", chi phí, pull request, trang chi tiết, sự kiện của Việc, và lớp chuyển tiếp Tauri (FR-H10).
- Giao Việc cho lần chạy quy trình: `wfrun.start` mang mã Việc, kiểm và nối trong cùng lệnh (FR-H11).
- Quy tắc cột: lần chuyển một Việc của Desktop bắt đầu một lần chạy dưới quy tắc đã duyệt, năm lệnh `column_rule.*`, `cause`, bước kho 32 (FR-H12).
- Bản ghi định nghĩa agent: ba lệnh `agent_def.*`, bước kho 33, chưa có lần chạy nào bị giới hạn theo bản ghi (FR-H13).
- Thi hành định nghĩa agent: mỗi lần chạy ghi định nghĩa và phiên bản, chỉ Sẵn sàng mới chạy, kiểm trần so đúng chữ, bước kho 34 (FR-H14).
- Bản ghi Đội và phòng ban: sáu lệnh `team.*` và `department.*`, trưởng nhóm chỉ đề xuất, bước kho 35 (FR-H15).
- Cách dùng quy trình của phòng ban: ba lệnh `workflow_use.*`, thư mục đã duyệt chỉ để thu hẹp, bước kho 36 (FR-H16).
- Người nhận có kiểu của Việc: khóa `assigneeTarget` của `item.create` và `item.edit` (agent, Đội hoặc cách dùng quy trình), năng lực `item_assignee`, bước kho 37 (FR-H17).
- Agent đang chạy gì và các cờ của `host_status`: lệnh chỉ đọc `agent.activity`, năng lực `agent_activity` (FR-H19).
- Giới hạn số lần chạy headless cùng lúc: lệnh `place.list`, `place.limit` và `place.cancel`, năng lực `places`, bước kho 38 và 39 (FR-H20).
- Bản ghi hội thoại của lần chạy headless: lệnh `transcript.get` và `transcript.keep`, năng lực `transcripts`, bước kho 40; lưu, đọc, dọn, xóa và công tắc (FR-H21).
- Danh sách lệnh kiểm tra của repo và việc duyệt: lệnh `check.list` và `check.save`, năng lực `checks`, bước kho 41; chưa chạy lệnh nào (FR-H22).
- Điều trang Việc và Task view cần để hiện kết quả kiểm tra: năng lực `checks.run`, lệnh `check.run`, `check.stop`, `check.results` và sự kiện đẩy của chúng; chưa làm (FR-H22, cuối mục).
- Điều V4-4 đến V4-6 cần từ host: lệnh `check.get` (một lần kiểm tra theo mã), `check.unmet` (kiểm tra còn thiếu của một Việc), `workflow.put` (lưu một quy trình lên host, có hoặc không kèm kiểm tra của giai đoạn), bước kho 43; chưa dùng hết (IKE-438, spec `docs/v4-quality-gates-spec.md` mục 11 đến 15).
- Tự thử lại một bước hỏng: chính sách `retry` trên bước agent, bước chờ, những lần từ chối, năng lực `retries`, bước kho 45; chỉ macOS, sau khi host khởi động lại thì chưa tự đi tiếp (FR-H23).

Ngoài phạm vi:

- Phiên terminal và lệnh của nó. Xem FRD Terminal.
- Task, lần chạy, plan, cổng duyệt, workflow. Xem FRD Runtime và điều phối.
- Host trên máy khác. Xem FRD Host từ xa.
- Monitor và webhook. Xem FRD Monitor.
- API, bot và trang điện thoại. Xem FRD API, bot và điện thoại.

## Thuật ngữ

- **Desktop:** cửa sổ app ikeTerm, một client của host.
- **Desktop đã chứng minh:** Desktop đã ký đúng bằng khóa được host chấp nhận. Trước đó host gọi nó là `desktop-unproven`.
- **Thư mục dữ liệu:** `~/.iketerm`. Bản debug dùng `~/.iketerm-dev`.
- **Hàng rào:** sandbox của Claude Code quanh một lần chạy của host.

## Yêu cầu

### FR-H1. Vòng đời

- Client khởi động host khi cần. Host tách khỏi tiến trình đã mở nó, nên đóng app không dừng host. Trên Windows, host cũng ra khỏi job object của app khi job cho phép.
- Mỗi thư mục dữ liệu chỉ có một host. Host giữ khóa `host.lock`.
- Host tự tắt sau 10 phút không có session, không có client và không có trang điện thoại.
- Host đang có lần chạy thì không tự tắt, dù không ai nối tới.
- Chế độ thường trú (`--resident`, khi bật "chạy cùng đăng nhập") không tự tắt.
- `shutdown` tắt host. Kiểu nhẹ chờ session cuối kết thúc và từ chối session mới. Kiểu dừng ngay dừng mọi session và báo các client.
- Host khởi động lại thì kết thúc tiến trình mà host trước bỏ lại, và để yên tiến trình khác.
- AC:
  - Client khởi động host chỉ có binary, và host trả lời đủ như host thường. Rust: `the_host_only_binary_is_started_by_a_client_and_answers_as_a_whole_host`.
  - Nhiều client khởi động cùng lúc vẫn chỉ có một host. Rust: `clients_starting_at_once_end_up_on_one_host_and_a_second_host_start_is_not_an_error`.
  - Session sống sau khi client đi. Rust: `a_client_starts_a_host_process_that_keeps_a_session_after_the_client_is_gone`.
  - Host rảnh tự tắt; host có session thì không. Rust: `a_client_refused_for_its_protocol_waits_for_an_idle_host_to_end_and_not_for_one_with_a_session`.
  - Host có lần chạy thì không tự tắt. Rust: `a_host_with_a_run_going_and_nobody_connected_does_not_end_by_itself`.
  - Host thường trú không tự tắt. Rust: `a_resident_host_has_no_idle_end`.
  - Tắt nhẹ chờ session cuối và từ chối session mới. Rust: `graceful_shutdown_waits_for_the_last_session_and_refuses_new_ones`.
  - Tắt ngay dừng các session và báo client. Rust: `a_kill_shutdown_stops_the_sessions_and_tells_the_clients`.
  - Host khởi động lại dọn tiến trình host cũ bỏ lại. Rust: `a_host_that_starts_again_ends_the_process_a_dead_one_left_and_leaves_another_process_alone`.

### FR-H2. Đường nối và giao thức

- macOS và Linux: Unix domain socket `host.sock` trong thư mục dữ liệu, mode 0600. Windows: named pipe. Host không mở cổng TCP cho giao thức.
- Mỗi frame là 4 byte độ dài (big endian) rồi JSON, tối đa 1 MiB.
- Lệnh đầu tiên là `hello`, kèm token trong `host.json`. Host kiểm token trước mọi thứ khác, rồi trả về các khả năng (cap) của nó.
- `events.tail` đọc nhật ký sự kiện từ một `seq`.
- AC:
  - `hello` kiểm token trước giao thức. Rust: `hello_checks_the_token_before_the_protocol`.

### FR-H3. Danh tính của Desktop

- Desktop có khóa riêng. Host giữ khóa công khai được chấp nhận trong `desktops.json`.
- Desktop ký nonce của `hello` bằng `desktop.prove`. Ký đúng bằng khóa được chấp nhận thì nó là Desktop đã chứng minh.
- Khóa đầu tiên tự được chấp nhận. Khóa sau phải chờ một Desktop đã chứng minh chấp nhận qua `desktop.key_accept`. Tối đa 10 khóa chờ.
- `desktop.keys` liệt kê khóa. `desktop.key_remove` bỏ một khóa.
- Chỉ Desktop đã chứng minh mới mở việc cho agent hay đổi thứ agent sẽ chạy. Ví dụ: `task.create`, `execution.start`, `gate.decide`, `plan.decide`, `wfrun.start`, `workflow.save`, `role.save`, mọi lệnh `monitor.*`, `api.*`, `phone.*`, `phone_web.*`, `sandbox.get` và `sandbox.set`.
- AC:
  - Desktop chỉ là Desktop khi đã ký; khóa thứ hai chờ khóa đầu chấp nhận. Rust: `a_desktop_is_the_desktop_only_once_it_signs_and_a_second_key_waits_for_the_first_to_accept_it`.
  - Khóa đầu được chấp nhận, khóa sau chờ; bằng chứng sai hay tệp hỏng không chấp nhận ai. Rust: `the_first_key_is_accepted_a_later_one_waits_and_a_bad_proof_or_file_accepts_nobody`.

### FR-H3b. Vai của kết nối (H5, IKE-277)

- Mỗi lệnh của host có một vai trong một `match` đầy đủ (`host/roles.rs`): thêm lệnh mà không gán vai thì không biên dịch được.
- Ba vai:
  - **Desktop đã chứng minh:** mọi lệnh. Chứng minh bị xóa khóa thì quyền mất ngay, kể cả đầu ra terminal và nội dung cổng push đang đẩy tới nó.
  - **Chỉ token (không chứng minh):** chỉ đọc ngoại trừ `automatic.stop` (V1-7, mục FR-H5). `spawn`, `write`, `kill`, `attach`, `shutdown`, hủy việc, đọc log và `task.get` đều cần chứng minh. Mọi đường đẩy có cùng vai với đường kéo: `task.watch` bỏ phần `push` của cổng cho kết nối chưa chứng minh.
  - **Hook của một lần chạy:** chỉ `runtime.event`, chỉ cho lần chạy của nó.
- Hook không còn đọc `host.json` hay token đầy đủ. Mỗi lần chạy có một credential ngẫu nhiên 128 bit, đặt trong biến `IKETERM_HOOK_CREDENTIAL` của đúng lần chạy đó, chết khi lần chạy kết thúc hay host khởi động lại, không vào log, sự kiện, argv hay danh sách phiên. Một request không đặt được biến `IKETERM_*`.
- Giao thức giữ `PROTO` 1; cap `roles` báo host có vai. Desktop mới với host cũ vẫn chạy và Cài đặt cảnh báo host chưa có vai; Desktop cũ (từ 0.0.15) chứng minh ngay sau `hello` nên không mất gì với host mới. Run do host cũ mở có hook im lặng.
- Giới hạn: tiến trình không bị hàng rào trên máy của Desktop vẫn đọc được khóa Desktop (`desktop-keys/local.key`); H5 chặn thứ chỉ có token hay credential, không chặn tiến trình đó.
- AC:
  - Kết nối chỉ có token bị từ chối mọi lệnh của Desktop và host không đổi. Rust: `a_connection_with_only_the_token_is_refused_every_desktop_command_and_the_host_is_unchanged`.
  - Desktop đã chứng minh giữ mọi lệnh và không được gửi sự kiện của hook. Rust: `a_proven_desktop_keeps_every_command_and_is_refused_the_hooks_event`.
  - Hook có credential báo đúng lần chạy của nó và không làm được gì khác. Rust: `a_hook_with_the_credential_of_its_run_reports_that_run_and_nothing_else_is_open_to_it`.
  - Credential hết hiệu lực khi lần chạy kết thúc, dù kết thúc cách nào, và sau khi host khởi động lại. Rust: `a_credential_is_refused_once_its_run_has_ended_however_it_ended_and_after_a_restart`.
  - Credential đi tới tiến trình con của lần chạy thật, không bị request ghi đè. Rust: `an_interactive_run_through_the_real_launch_has_the_credential_in_its_child_and_a_headless_one_has_neither`.
  - Desktop được nhận khi đang nối dùng được ngay; bị gỡ khóa thì mất quyền. Rust: `a_desktop_accepted_while_connected_works_at_once_and_one_removed_loses_its_rights_at_once`.
  - Kết nối đang xem danh sách đúng lúc khóa của nó bị gỡ quay về chỉ đọc và không làm host treo. Rust: `a_connection_that_looks_at_the_list_while_its_key_is_being_removed_comes_back_as_a_reader`.
  - Nội dung cổng push chỉ đẩy tới Desktop; Desktop bị gỡ khóa bị cắt khi không gửi thêm lệnh nào. Rust: `a_push_gates_text_is_pushed_to_the_desktop_only_and_a_removed_desktop_is_cut_off_with_no_command_of_its_own`.
  - Hello giao thức khác không tắt host đang có monitor chạy. Rust: `a_hello_of_another_protocol_does_not_end_a_host_that_has_a_monitor_on_and_nothing_else_running`.
  - Desktop cũ với host mới vẫn chạy. Rust: `an_old_desktop_against_a_new_host_keeps_working`.
  - Desktop mới với host cũ vẫn chạy. Rust: `a_new_desktop_against_an_old_host_keeps_working`.
  - Host mới trên thư mục do bản cũ để lại nhận Desktop của nó ngay. Rust: `a_new_host_over_the_folder_an_older_release_left_accepts_its_desktop_at_once`.
  - Desktop có khóa hỏng hay host không giữ khóa thì chỉ đọc và host vẫn chạy. Rust: `a_desktop_with_a_damaged_key_or_one_the_host_does_not_hold_is_read_only_and_the_host_stays`.
  - Trạng thái Desktop nói host có vai không, pid và các tệp khôi phục khóa. Rust: `the_status_of_a_desktop_says_if_the_host_has_roles_its_pid_and_the_files_that_recover_a_lost_key`.

### FR-H4. Nhật ký sự kiện

- Nhật ký nằm ở `events/YYYY-MM-DD.jsonl`, mỗi ngày (giờ máy) một tệp, chỉ ghi thêm.
- Mỗi dòng là `{ v, id, seq, ts, host, hostUid, session, type, data }`, thêm `corr` và `cause` khi có. `seq` tăng liên tục qua các tệp và các lần khởi động. `ts` là giờ UTC. `host` vẫn là pid, một số; `id` và `hostUid` là phần mục FR-H4b nói.
- Host ghi cơ sở dữ liệu trước, rồi ghi nhật ký.
- Nhật ký không bao giờ chứa nội dung terminal, biến môi trường, token hay dòng lệnh đầy đủ.
- Host đẩy nhật ký xuống đĩa mỗi giây. Mỗi ngày host xóa phần cũ: giữ 30 ngày và tối đa 200 MB.
- AC:
  - Session kết thúc được ghi với mã thoát. Rust: `a_session_that_ends_is_recorded_with_its_exit_code_and_its_output`.
  - Lần chạy ghi cách nó được mở, không có bí mật. Rust: `a_run_reports_how_it_was_started_and_nothing_secret`.

### FR-H4b. Id của sự kiện, host id và repo id (V0-2, IKE-279, IKE-280)

- Mỗi dòng nhật ký mới có `id`: UUID v4 ngẫu nhiên, không lặp qua một nhật ký, một thư mục mở lại hay hai host. Không có `id` thì dòng là dòng cũ.
- **Host id** (`hostUid`) là UUID v4 ngẫu nhiên của một thư mục dữ liệu, nằm trong tệp `host.uid`, tạo lúc host khởi động lần đầu và giữ qua các lần sau. Thư mục chép sang máy khác giữ id; thư mục bị xóa nhận id mới. Tên này khác `host` (pid) và `hostId` (id Desktop đặt cho host).
- Host id nằm trong dòng nhật ký, `host.json` và câu trả lời `hello`. Nó là định danh, không phải bí mật: kết nối chỉ có token cũng thấy nó, nhưng không ai dùng nó để chứng minh gì. Không màn hình, trang điện thoại hay bot nào hiện nó.
- Tệp `host.uid` có nhưng rỗng, cụt hay không phải id thì host tạo id mới và ghi một sự kiện `host.uid_renewed` với `data` rỗng; nội dung cũ của tệp không vào sự kiện.
- `corr` và `cause` là tùy chọn: không có thì vắng khỏi dòng, không phải `null`. Từ V1-1 host điền `corr` bằng id của Việc trên mọi sự kiện `item.*` và trên sự kiện `task.*`, `execution.*` của Lượt giao gắn với một Việc (mục FR-H8); Lượt giao không gắn thì dòng không có khóa `corr`. Từ V1-3 sự kiện `gate.*`, `plan.*`, `wfrun.*` của chuỗi gắn với một Việc cũng mang `corr` đó (mục FR-H10); `wfrun.pruned`, `push.done`, `push.failed` và `review.pr_created` chưa có `corr`. Host chưa điền `cause` (bước V1-8 là bước đầu tiên có).
- Dòng cũ (không có `id` và `hostUid`) vẫn đọc nguyên như cũ; `events.tail` và `events.page` giữ mọi khóa cũ; tìm kiếm không khớp với `id` hay `hostUid`.
- **Repo id** là hàm của host. Từ V1-1 nó lộ ra ở một chỗ: nhãn `repoId` trên Việc, tính lúc đọc từ repo của Việc, không lưu, không bao giờ là phạm vi hay quyền (mục FR-H8). Cách tính: URL của `origin` đã chuẩn hóa (cùng repo ở dạng `https`, `.git` hay `ssh` cho một id; chữ hoa của tên máy không đổi id; token trong URL không vào id). Không có `origin` thì là đường dẫn của worktree chính. Đọc id không chạy chương trình nào mà cấu hình repo chỉ tới.
- Giới hạn đã nhận: repo không có `origin` mà worktree chính bị chuyển hay đổi tên thì đổi id; hai bản clone của một `origin` trên một máy chung id.
- AC:
  - Dòng mới thêm `id` và host id vào các trường cũ, không gì khác. Rust: `a_new_line_adds_an_id_and_the_host_id_to_the_old_fields_and_nothing_else`.
  - Id sự kiện không lặp qua một nhật ký, thư mục mở lại hay host thứ hai. Rust: `event_ids_do_not_repeat_through_one_log_a_reopened_folder_or_a_second_host`.
  - `corr` và `cause` được giữ khi hợp lệ và vắng khi không. Rust: `corr_and_cause_are_kept_when_valid_and_are_absent_otherwise`.
  - Nhật ký cũ không có id vẫn đọc được và dòng mới nối tiếp sau nó. Rust: `an_old_log_without_ids_still_reads_and_a_new_line_goes_on_after_it`.
  - Tìm kiếm không nhìn vào id nhưng vẫn thấy chữ của các trường cũ. Rust: `a_search_does_not_look_at_the_ids_of_a_line_but_still_finds_the_text_of_the_old_fields`.
  - Host id làm một lần, giữ lại, và làm lại khi tệp không phải id. Rust: `the_host_id_is_made_once_kept_and_made_again_over_a_file_that_is_not_an_id`.
  - Host id ngẫu nhiên theo thư mục, có trong `hello`, và không phải credential. Rust: `the_host_id_is_random_per_folder_answered_in_hello_and_is_no_credential`.
  - Host id có trong `host.json` và `hello`; bản cũ không có vẫn đọc được. Rust: `the_host_id_is_in_host_json_and_hello_ok_and_an_older_one_without_it_still_reads`.
  - Tệp id hỏng cho id mới và một sự kiện không mang gì từ tệp. Rust: `a_host_over_a_damaged_id_file_starts_with_a_new_id_and_one_event_that_carries_nothing_from_the_file`.
  - Mọi dạng URL của một repo cho một id, và bí mật trong URL không vào id. Rust: `urls_of_one_repo_in_every_form_give_one_key_and_a_secret_never_enters_it`.
  - Chỉ `origin` được tính; repo không có nó lấy id từ đường dẫn. Rust: `only_origin_counts_and_a_repo_without_it_takes_the_id_of_its_path`.
  - Đọc id không chạy chương trình nào cấu hình chỉ tới. Rust: `reading_the_id_runs_no_program_named_by_the_config`.

### FR-H5. Hàng rào của lần chạy

- Mỗi lần chạy `claude` của host nhận thiết lập hàng rào của Claude Code. Thiết lập này đặt cuối cùng, nên không gì ghi đè được nó.
- Hàng rào chặn lần chạy đọc và sửa tệp của host, và chỉ cho gọi các tên miền được phép.
- Tên miền mặc định: `github.com`, `api.github.com`, `codeload.github.com`, `*.githubusercontent.com`, `registry.npmjs.org`, `pypi.org`, `files.pythonhosted.org`, `crates.io`, `static.crates.io`, `gitlab.com`.
- `sandbox.get` trả thiết lập và lý do máy không có hàng rào. `sandbox.set` tắt hay bật hàng rào, đổi tên miền, và bật "Chỉ chạy khi có hàng rào". Thiết lập nằm trong `sandbox.json`.
- `automatic.get` (V1-7): bất kỳ kết nối đã qua `hello` đều đọc được; trả trạng thái dừng (đúng hay sai), từ bao lâu, qua kênh nào (dòng lệnh/điện thoại/Desktop), số lần chạy dừng được và không dừng được, có đang quét hay không, số lần chạy nối với Việc đang tạm dừng, và máy này có hàng rào hay không.
- `automatic.stop` (V1-7, cap "automatic.stop"): chỉ kết nối chỉ-token (chứng minh không được) gọi được. Lệnh này là lệnh đầu tiên thay đổi trạng thái mà kết nối chỉ-token có quyền (mục FR-H3b). Dừng tất cả công việc tự bắt đầu, hủy những lần chạy của loại bị chặn, ghi trạng thái dừng và hàng loạt dữ liệu, trả trạng thái mới và danh sách lần chạy đang quét.
- `automatic.rearm` (V1-7): chỉ Desktop đã chứng minh được chấp nhận bởi host gọi được. Bật trạng thái dừng lại, không ghi lại bất kỳ lần chạy hoặc quy tắc dành dụng nào, và trả trạng thái. Hành động này không khởi động bất cứ việc nào.
- Máy không có hàng rào: Windows; Linux thiếu bubblewrap hoặc socat; Linux có AppArmor chặn user namespace lồng mà sandbox cần (Ubuntu 24.04 mặc định). Host thử đúng bước đó trước khi báo là có hàng rào.
- Trên Windows, chỉ quy tắc Read và Edit của Claude Code có hiệu lực. Bash vẫn đọc và ghi được tệp của host.
- "Chỉ chạy khi có hàng rào" bật thì host từ chối mọi lần chạy không có hàng rào, kèm lý do.
- AC:
  - Lần chạy của host nhận thiết lập hàng rào sau cùng. Rust: `a_run_of_the_host_gets_the_sandbox_settings_last`.
  - Host chỉ từ chối khi người dùng muốn chỉ chạy có hàng rào và lần chạy không có. Rust: `a_run_is_refused_only_when_the_user_wants_fenced_runs_and_it_would_not_be`.
  - Lần chạy không có hàng rào bị từ chối khi bật chế độ đó. Rust: `a_run_that_would_not_be_fenced_is_refused_when_the_user_wants_fenced_runs_only`.
  - Đường dẫn Windows được viết theo dạng Claude Code so khớp. Rust: `a_windows_path_is_written_as_claude_code_matches_it`.
  - Host chỉ báo có hàng rào khi hàng rào thật giữ được: không đọc được token, không ghi được cơ sở dữ liệu, không nối được socket của host hay socket khác, không ra được tên miền lạ, không tạo được user namespace; vẫn đọc được thư mục tài khoản, ghi được thư mục làm việc và ra được tên miền được phép. Test chạy luật của host qua sandbox-runtime, không cần Claude: trên CI Linux, và chạy tay trên macOS. Rust: `the_host_says_fenced_only_when_the_sandbox_holds`.

### FR-H6. Kho bí mật

- Token của tracker, token bot và secret webhook nằm trong kho bí mật của host (IKE-276, spec `docs/h4-key-store-spec.md`).
- macOS: login keychain, một item `ikeTerm-token` cho mỗi token, chỉ ghi và đọc bằng `/usr/bin/security -i` (giá trị mã hex đi qua stdin, không qua dòng lệnh). Mỗi lần gọi `security` có timeout 5 giây. Hàng rào chặn mọi lần chạy đọc `~/Library/Keychains`.
- Windows: Credential Manager, không đổi.
- Linux: `secrets.json` trong thư mục dữ liệu, mode 600, như trước; Secret Service là việc sau (IKE-299).
- Host không có kho (hoặc keychain bị khóa, không ai mở khóa được): token chỉ được giữ ở `secrets.json` khi người dùng bật công tắc "giữ token ở tệp" cho host đó (mặc định tắt). Không bao giờ tự ghi ra tệp.
- Token cũ trong `secrets.json` hoặc trong item `ikeTerm monitor` được chuyển sang kho mới: ghi, đọc lại, rồi mới xóa khỏi nguồn. Khi hai nơi khác nhau, giá trị trong tệp thắng. Tệp hỏng thì không bị sửa.
- Lệnh host `secrets.store` (chỉ Desktop, năng lực `secrets`): trả trạng thái kho (`keychain`, `credman`, `file`, `unavailable`, `absent`), `retry` thử lại sau khi khóa, `inFile` bật hoặc tắt công tắc tệp.
- AC:
  - Trên Linux, token nằm trong thư mục dữ liệu, mode 600, không có công tắc. Rust: `on_linux_the_file_is_kept_as_before_with_mode_600_and_no_switch_and_no_call`.
  - Nhiều lần ghi cùng lúc không mất gì. Rust: `writers_at_once_lose_nothing_on_the_file_route`.
  - Tệp hỏng giữ nguyên từng byte và trạng thái nói không đọc được. Rust: `a_damaged_file_stays_byte_for_byte_and_the_state_says_it_cannot_be_read`.
  - Host không có kho từ chối ghi cho đến khi chủ bật công tắc tệp. Rust: `a_host_with_no_store_refuses_a_save_until_its_owner_switches_it_to_a_file`.
  - Credential Manager ghi, đọc, thay và xóa token. Rust: `a_token_is_kept_read_replaced_and_removed_in_the_credential_manager`.

### FR-H7. Thư mục dữ liệu

- Host giữ trong thư mục dữ liệu: `host.json`, `host.uid`, `host.lang`, `host.lock`, `host.sock`, `host.log`, `host.db`, `events/`, `runs/`, `desktops.json`, `sandbox.json`, `secrets.json`, `api.json`, `skills/`.
- `host.db` là SQLite, nguồn sự thật của task, lần chạy, plan, workflow, role, monitor, hàng chờ và Việc. Chỉ host mở nó.
- AC:
  - Tệp cơ sở dữ liệu là riêng của người dùng. Rust: `the_database_file_is_private`.
  - Cơ sở dữ liệu của host mới hơn bị từ chối và để nguyên khi bước thừa không có bản ghi mức sàn (từ bước 28 trở đi, quy tắc mở ở FR-H8 cho phép mở khi mức sàn không cao hơn bản của host). Rust: `a_database_of_a_newer_host_is_refused_and_left_alone`.

### FR-H8. Việc trên host (V1-1, IKE-305)

Spec: `docs/v1-work-item-spec.md` mục 4 (hành vi, tiêu chí) và mục 8 (thiết kế). Bước này chỉ thêm bảng và lệnh trên host; chưa có màn hình nào của Desktop gọi tới.

**Quy tắc mở kho (mức sàn).**

- Từ bước 28 của kho, mỗi bước ghi phiên bản host thấp nhất còn được mở kho sau nó. Bước 28 ghi chính phiên bản phát hành nó (V1-1 không nâng mức sàn).
- Host mở kho có nhiều bước hơn mình biết khi mức sàn mới nhất được ghi không cao hơn phiên bản của host: bảng nào host không biết thì để nguyên, phần còn lại chạy bình thường.
- Host từ chối kho (và để nguyên) khi mức sàn cao hơn phiên bản của nó, hoặc khi một bước mới hơn không có bản ghi (thiếu bản ghi tính là "nâng"). Bước nào giữ trần, void, thu hồi hay công tắc dừng khẩn thì luôn nâng mức sàn (các bước sau).
- Giới hạn đã nhận: host trước V1-1 vẫn từ chối kho có bước 28 (chỉ còn terminal, phần việc của agent tắt). Đây là bước lùi duy nhất mà đề xuất kiến trúc chấp nhận cho bản V1 đầu tiên.

**Việc.**

- Một Việc có: id (`wi-` và 12 ký tự hex), khóa `VIEC-<n>` từ bộ đếm của mỗi host (không quay lại, qua cả lần khởi động lại), loại (`epic`, `story`, `task`, `bug`, `research`), Việc cha, tiêu đề, mô tả, tiêu chí nghiệm thu, trạng thái, bản sửa (`rev`), độ ưu tiên, nhãn, người nhận (tên dạng chữ), liên kết nguồn, cờ "bị chặn" và lý do, repo, người quyết định lần ghi trạng thái cuối (`decided_by`, vân tay khóa hoặc id thiết bị điện thoại, giờ), giờ tạo và giờ đổi.
- Sáu trạng thái: Chờ xếp, Chưa giao, Đang làm, Chờ duyệt, Xong, Đã hủy. Việc mới ở Chờ xếp, trừ khi Desktop xin Chưa giao. Không đường nào đi vào Chờ xếp.
- Repo là tùy chọn khi tạo và Desktop đặt hay đổi sau; Việc không repo vẫn ở mọi trạng thái (D-V1-1). Đường trong một worktree liên kết được lưu thành đường của worktree chính, cùng nhãn `repoId`; đường không phải thư mục git bị từ chối. `repoId` chỉ là nhãn: không lệnh nào lấy nó làm phạm vi hay quyền.
- Liên kết nguồn chỉ nhận `http` và `https`, được lưu không có `userinfo`, query và fragment. Việc không có chỗ giữ bí mật. Host không đưa tiêu đề hay mô tả của Việc vào prompt, sự kiện, dòng log hay thông báo lỗi; bộ tra liên kết chỉ trả id và trạng thái.

**Lệnh (chỉ Desktop, năng lực `work_items`, `PROTO` vẫn là 1).**

- `item.create`, `item.get`, `item.list`, `item.edit`, `item.move`, `item.close`, `item.block`, `item.link`, `item.unlink`. Cả chín nằm trong nhánh `Need::Desktop`; không lệnh nào cho vai chỉ đọc hay hook, vì đọc cũng mang chữ của người dùng. Mọi lệnh nhận chặt: khóa lạ trong tham số bị từ chối, không bị bỏ qua.
- `item.move` mang A2, A3, A4, A5, A11, A7 và A8 của bảng A (spec trạng thái V0-4); đích của nó không có Xong. `item.close` mang A6 và là lệnh duy nhất ghi Xong.
- Không có sự kiện đẩy mới: `item.*` chỉ vào nhật ký, nên Desktop cũ đang xem `task.watch` không gặp gì lạ. Không thêm mã lỗi: dùng `Forbidden` (người quyết bị từ chối), `Exists` ("Việc đã đổi, hãy xem lại", "dừng Lượt giao trước", "gỡ liên kết trước"), `InvalidArgs`, `NotFound`.

**Chuyển trạng thái.**

- Chỉ các hàng của bảng A mà một người gây ra: A1 tạo, A2 Chờ xếp sang Chưa giao, A3 Chưa giao sang Đang làm, A4 Đang làm sang Chờ duyệt, A5 Chờ duyệt về Đang làm hay Chưa giao, A11 Đang làm về Chưa giao, A6 sang Xong, A7 sang Đã hủy, A8 mở lại về Chưa giao, A9 cờ bị chặn. Mọi cặp khác bị từ chối và không ghi gì.
- A10 (quy tắc tự chuyển) chưa có: lần chuyển có `by` là quy tắc, tiện ích, plan, chat, API token hay rỗng bị từ chối. Host cũng không tự đặt cờ bị chặn theo phụ thuộc.
- Cờ bị chặn do Desktop đặt hay gỡ kèm lý do; nó không đổi trạng thái và không đổi `rev`.

**Một hàm ghi Xong (G4).**

- Một hàm của host ghi Xong và chỉ nhận `desktop` (kèm vân tay của khóa đã chứng minh kết nối) hoặc `phone:<id thiết bị>` (id host đặt lúc ghép đôi, của thiết bị đang được ghép). Mọi `by` khác bị từ chối, kể cả `phone:<tên>`. Ở V1-1 nó chỉ có một nơi gọi ngoài test: lệnh `item.close`; đường điện thoại là V1-6.
- Không hàng đợi hay đề xuất nào được nêu Xong làm đích; V1-1 chưa có loại đề xuất nào cho Việc.

**So sánh rồi ghi (G5).**

- Mỗi lần ghi trạng thái mang trạng thái và `rev` mà client đã thấy. Chỉ khi chúng vẫn là giá trị đang lưu thì ghi, trong một câu lệnh; không thì từ chối với "Việc đã đổi, hãy xem lại" và không ghi gì. Mọi lần ghi, kể cả mở lại, tăng `rev` đúng một.
- Người quyết định (`decided_by`, vân tay hay id thiết bị, giờ) được ghi cùng lần ghi trạng thái. Nhật ký lỗi hay mất cũng không làm mất chúng. Trạng thái không bao giờ dựng lại từ sự kiện `item.*`.
- Vân tay là chuỗi băm của khóa công khai mà kết nối đã dùng để chứng minh (không phải bí mật), giống nhau sau mỗi lần khởi động lại host.

**Điều host từ chối (G6).**

- Một Lượt giao gốc gắn tối đa một Việc; bước của Plan hay của lần chạy quy trình tìm Việc qua Lượt giao gốc. Chỉ Lượt giao của host này mới gắn được.
- Chuyển sang Xong hay Đã hủy bị từ chối với "dừng Lượt giao trước" khi một lần chạy (`starting` hay `running`) của Lượt giao thuộc Việc còn đang đi; kiểm tra và ghi nằm dưới cùng khóa với `cancel_task`.
- L2 và L3 (bắt đầu lần chạy) bị từ chối với Lượt giao mà Việc đang ở Chờ xếp, Xong hay Đã hủy, kể cả khi bạn bấm tay, kể cả bước của Plan, bước của lần chạy quy trình vừa `wfrun.resume` và lệnh `execution.start` của Desktop cũ. Thông báo của Chờ xếp bảo chuyển Việc ra khỏi Chờ xếp trước; của Xong và Đã hủy bảo mở lại trước. Không lần chạy nào được tạo, không hàng `tasks` hay `executions` nào đổi. Quyết định này của PM, 2026-12-11 (D-V1-2).
- Việc không có repo: host từ chối gắn Lượt giao vào nó, và từ chối mọi lần bắt đầu Lượt giao đã gắn mà repo sau đó bị xóa; thông báo bảo đặt repo trước (D-V1-1).
- Từ V1-5 (IKE-311), lệnh nối, kiểm tra bắt đầu (L2, L3) và `wfrun.start` mang mã Việc nói cùng một lời: thiếu repo được xét trước, rồi mới tới trạng thái. Vì vậy một Việc vừa ở Chờ xếp, Xong hay Đã hủy vừa không có repo nay nhận lời "đặt repo trước" chứ không còn lời về trạng thái; lần bắt đầu vẫn bị từ chối, cùng mã `InvalidArgs`. Rust: `a_start_that_names_a_viec_it_may_not_work_for_is_refused_before_anything_is_made`.
- Lệnh `item.link` bị từ chối đúng ở các trạng thái mà lần bắt đầu bị từ chối (Chờ xếp, Xong, Đã hủy).
- Các điều từ chối này chỉ chặn một lần bắt đầu; lần chạy đang đi không bao giờ bị dừng vì trạng thái hay repo của Việc (G0).

**G0 cả hai chiều.** Lần chạy thất bại, lần chạy `lost` thấy lúc host khởi động, và Lượt giao theo sau không đổi trạng thái hay `rev` của Việc nào. Việc chuyển trạng thái không ghi hàng `tasks` hay `executions` và không bắt đầu, dừng hay đổi lần chạy nào.

**Sự kiện.** Sau khi ghi kho, host ghi (như một thông báo) `item.created`, `item.edited`, `item.moved`, `item.cancelled`, `item.reopened`, `item.blocked`, `item.unblocked`, `item.linked`, `item.unlinked`, chỉ mang id, trạng thái và tên trường đã đổi, không bao giờ mang giá trị chữ. `corr` là id của Việc trên mọi sự kiện `item.*` và trên `task.*`, `execution.*` của Lượt giao gắn với Việc. Chưa có `cause`.

**Cũ và mới cùng chạy.** Desktop cũ không gửi lệnh Việc nào và không đọc thêm khóa nào ở `task.list`, `task.watch`, `hello` (chỉ `hello` thêm năng lực `work_items`). Ngoại lệ duy nhất: lệnh bắt đầu của Desktop cũ bị từ chối cho Lượt giao mà Desktop mới đã gắn vào Việc đang ở Chờ xếp, Xong hay Đã hủy, bằng một mã lỗi có sẵn.

- AC (mỗi dòng nêu tiêu chí AC của `docs/v1-work-item-spec.md` mục 4.5 và test thật của nó; `node scripts/frd.mjs --check` kiểm các tên):
  - AC1: bước 28 chỉ thêm bảng và cột liên kết; mọi hàng của kho 27 bước giữ nguyên, `user_version` thành 28. Rust: `step_28_adds_the_work_items_and_keeps_every_row_of_a_store_of_27_steps`.
  - AC2: mỗi bước từ 28 ghi mức sàn; bước 28 ghi phiên bản phát hành nó. Rust: `every_step_from_28_records_its_floor_and_step_28_records_28`.
  - AC3: kho có bước lạ mà mức sàn host đạt được thì mở; host chạy Lượt giao, quy trình, monitor; bảng lạ nguyên vẹn. Rust: `a_store_with_an_unknown_step_whose_floor_the_host_meets_opens_and_the_unknown_table_is_left_as_it_was`.
  - AC4: kho của host mới hơn bị từ chối và để nguyên; bước lạ nâng mức sàn, không có bản ghi hay bản ghi không đọc được cũng bị từ chối; mức sàn thấp về sau không xóa lần nâng trước. Rust: `a_database_of_a_newer_host_is_refused_and_left_alone`, `an_unknown_step_that_raises_the_floor_or_has_no_record_is_refused_and_left_alone`, `a_floor_record_that_cannot_be_read_refuses_the_store_and_leaves_it_alone`, `a_later_low_floor_does_not_undo_an_earlier_raise`.
  - AC5: lùi một bản: host có bước 28 là cuối mở kho nhiều hơn một bước, trả lời `hello`, `task.list`, `wfrun.list`, host mới đọc được việc nó ghi, và kho do host biết ít bước hơn ghi mở lại được ở host mới, không đổi. Rust: `a_host_one_release_back_serves_a_store_of_one_more_step_and_the_newer_host_reads_its_work`, `a_store_written_by_a_host_that_knows_fewer_steps_opens_again_in_the_newer_host_unchanged`.
  - AC6: host của bản trước V1-1 với kho bước 28 trên bản cài thật vẫn từ chối kho (chỉ còn terminal). Không có test Rust riêng cho bước này; kiểm tay ở vòng QA cuối pha (V1-9), còn đường mã đã có test từ chối `a_database_of_a_newer_host_is_refused_and_left_alone`.
  - AC7: Việc mới có id `wi-`, khóa `VIEC-<n>`, trạng thái Chờ xếp (hay Chưa giao khi xin), `rev` 1; đầu vào sai bị từ chối `InvalidArgs` và không ghi gì, kể cả bộ đếm. Rust: `a_new_viec_gets_its_id_key_status_and_revision_and_bad_input_writes_nothing`.
  - AC8: id và khóa không lặp qua 1000 lần tạo, một lần mở lại kho và 1000 lần tạo nữa. Rust: `ids_and_keys_never_repeat_across_a_store_reopen`.
  - AC9: Việc cha phải có, không là chính Việc và không tạo vòng; cha bị từ chối thì không ghi gì. Rust: `a_parent_must_exist_and_make_no_cycle`.
  - AC10: 36 cặp trạng thái qua `item.move`, `item.close`, hủy và mở lại đúng các hàng A2, A3, A4, A5, A11, A6, A7, A8; mỗi lần chuyển được phép tăng `rev` đúng một. Rust: `the_moves_of_a_viec_are_exactly_the_rows_of_table_a`.
  - AC11: chỉ Desktop chuyển Việc; `by` là quy tắc, tiện ích, plan, chat, API token hay rỗng bị từ chối và không ghi gì; đích của `item.move` không có Xong. Rust: `only_the_desktop_moves_a_viec`, `the_move_path_cannot_name_done_and_the_close_path_takes_no_decider_from_the_client`.
  - AC12: so sánh rồi ghi: yêu cầu có trước lần mở lại bị từ chối sau nó; cùng yêu cầu gửi hai lần chỉ ghi một lần; trạng thái hay `rev` cũ không ghi gì; hai lần đóng hay hai lần chuyển đua nhau chỉ một thắng; `rev` ở đỉnh `u32` không tràn. Rust: `a_request_made_before_a_reopen_is_refused_after_it`, `the_same_request_sent_twice_writes_once`, `a_request_with_a_stale_status_or_revision_writes_nothing`, `two_racing_closes_have_one_winner`, `two_racing_moves_have_one_winner_and_raise_the_revision_once`, `a_revision_at_the_top_of_u32_does_not_overflow_and_a_write_there_is_refused`.
  - AC13: hàm ghi Xong từ chối tám loại người gọi, một id thiết bị chưa ghép và `phone:<tên>`, nhận Desktop và điện thoại đang ghép; quét mã nguồn thấy đúng một nơi gọi ngoài test và chỉ một chỗ ghi trạng thái. Rust: `item_close_by_refuses_every_caller_but_the_desktop_and_a_paired_phone`, `the_status_of_a_viec_is_written_only_where_g4_and_g5_allow`.
  - AC14: đóng hay hủy bị từ chối với "dừng Lượt giao trước" khi một lần chạy còn đi (Lượt giao gắn trực tiếp, bước Plan, bước quy trình); đóng chạy đua với bắt đầu thì còn đúng một trong hai kết quả. Rust: `a_close_or_cancel_is_refused_while_a_run_of_the_viec_is_going`, `a_close_and_a_cancel_wait_for_the_start_lock_and_then_see_the_run_that_got_in_first`, `a_close_racing_a_start_leaves_either_a_closed_viec_with_no_run_or_a_started_run_and_a_refused_close`.
  - AC15: L2 và L3 từ chối bắt đầu Lượt giao của Việc Xong hay Đã hủy, kể cả bước Plan bắt đầu sau lúc đóng và lần chạy quy trình `wfrun.resume`; mở lại thì bắt đầu được. Rust: `a_start_is_refused_for_a_luot_giao_of_a_closed_viec_and_works_after_a_reopen`, `a_step_that_starts_after_the_close_is_refused_and_makes_no_run`.
  - AC16: mọi đường bắt đầu (tay, bước Plan, bước quy trình, `execution.start` của Desktop cũ) bị từ chối khi Việc ở Chờ xếp, không lần chạy hay hàng nào được tạo; sau A2 cùng lần bắt đầu chạy được (cả hai vế nằm trong một test). Rust: `every_start_path_is_refused_while_the_viec_waits_in_cho_xep`.
  - AC17: G0: lần chạy thất bại hay `lost` không đổi trạng thái hay `rev` của Việc; việc chuyển Việc không đổi hàng `tasks` hay `executions` nào. Rust: `a_failed_or_lost_run_leaves_the_viec_as_it_was_and_a_move_touches_no_run`.
  - AC18: người quyết ghi cùng trạng thái, kể cả khi nhật ký sự kiện lỗi hay mọi tệp nhật ký bị xóa. Rust: `the_decider_is_written_with_the_status_even_when_the_log_fails`, `a_status_write_leaves_the_decider_and_the_time_even_when_the_event_log_cannot_be_written`, `a_refused_write_leaves_the_decider_and_the_time_of_the_last_write`.
  - AC19: vân tay ghi lại là của khóa đã chứng minh kết nối (hai khóa được nhận), không phải secret, giống nhau sau khi host khởi động lại. Rust: `a_close_records_the_fingerprint_of_the_key_that_proved_the_connection`.
  - AC20: cờ bị chặn do Desktop đặt hay gỡ kèm lý do, không đổi trạng thái và `rev`. Rust: `the_blocked_flag_changes_neither_status_nor_revision`.
  - AC21: mở lại (A8) đi từ Xong hay Đã hủy về Chưa giao, tăng `rev`, chỉ của Desktop. Rust: `a_reopen_goes_to_chua_giao_raises_the_revision_and_is_the_desktops`.
  - AC22: Lượt giao gốc gắn tối đa một Việc, muốn gắn Việc khác thì gỡ trước; bước tìm Việc qua gốc; gắn bị từ chối với Việc ở Chờ xếp, Xong hay Đã hủy và không ghi gì. Rust: `a_root_luot_giao_links_to_one_viec_and_a_step_reaches_it_through_its_root`, `a_link_is_refused_for_a_viec_in_cho_xep_xong_or_da_huy`, `a_link_is_refused_in_cho_xep_xong_and_da_huy_and_writes_nothing`.
  - AC23: `corr` là id Việc trên mọi sự kiện `item.*` và `task.*`, `execution.*` của Lượt giao gắn; Lượt giao không gắn không có khóa `corr`; không sự kiện nào mang tiêu đề, mô tả hay liên kết. Rust: `linked_task_execution_and_item_events_carry_the_viec_id_as_corr_and_unlinked_ones_none`.
  - AC24: mỗi lệnh mới có một dòng vai, tất cả `Need::Desktop`, không lệnh nào chỉ đọc hay cho hook. Rust: `every_command_has_a_role_and_the_read_only_ones_are_the_ones_the_spec_lists`.
  - AC25: `PROTO` vẫn là 1; chín lệnh có hình dạng trên dây và từ chối khóa lạ; Desktop cũ với host mới vẫn chạy (`caps` chỉ thêm `work_items`, khóa của `hello` và của Task không thêm); Desktop mới với host cũ vẫn chạy; lệnh bắt đầu của Desktop cũ bị từ chối cho Lượt giao gắn Việc đã đóng bằng một mã lỗi có sẵn. Rust: `the_nine_commands_of_the_viec_have_their_wire_shape_and_refuse_a_field_they_do_not_know`, `an_old_desktop_against_a_new_host_keeps_working`, `a_new_desktop_against_an_old_host_keeps_working`, `an_old_desktops_start_is_refused_for_a_luot_giao_linked_to_a_closed_viec`.
  - AC26: liên kết nguồn có `userinfo`, query hay fragment được lưu không có chúng; `javascript:` bị từ chối; canary không ở byte nào của kho, sự kiện, thông báo lỗi. Rust: `a_source_link_is_stored_without_userinfo_query_or_fragment_and_the_canary_is_nowhere`.
  - AC27: không module nào dựng prompt đọc tiêu đề hay mô tả của Việc (quét mã nguồn). Rust: `no_module_that_builds_a_prompt_reads_a_viec`.
  - AC28: không giao diện: thay đổi không chạm tệp nào dưới `src/`. Không có test Rust; kiểm bằng `git diff --stat` và `npx tsc --noEmit` không đổi.
  - AC29: `docs/guide/02-kien-truc.md` có từ của Việc và các loại sự kiện `item.*` trong từ vựng và bảng sự kiện, mỗi mục trích một tên có trong code. Không có test Rust; việc của EM, kiểm bằng `node scripts/glossary.check.mjs`.
  - AC30: hai lệnh clippy của V1-1 thoát 0 trên ba nền tảng. Không có test Rust; kiểm bằng hai lệnh `cargo clippy` của spec mục 4.5 và các chặng CI.
  - AC31: repo của Việc: (a) không repo vẫn hợp lệ, đặt repo không tăng `rev`; (b) đường trong worktree liên kết lưu thành worktree chính, đường không phải git bị từ chối; (c) repo id không cho quyền; (d) gắn vào Việc không repo bị từ chối; (e) bắt đầu bị từ chối sau khi xóa repo, lần chạy đang đi vẫn đi; (f) đặt repo xong thì gắn và bắt đầu được. Rust: `a_viec_may_have_no_repo_and_setting_one_raises_no_revision`, `a_worktree_path_stores_the_main_worktree_and_a_non_git_path_is_refused`, `a_repo_id_gives_no_right`, `a_link_to_a_viec_with_no_repo_is_refused`, `a_start_is_refused_after_the_repo_was_cleared_and_a_going_run_goes_on`, `after_the_repo_is_set_the_link_and_the_start_work`, `a_start_is_refused_for_a_luot_giao_of_a_viec_with_no_repo_and_a_going_run_goes_on`.

### FR-H9. Nhật ký kiểm toán (V1-2, IKE-306)

Spec: `docs/v1-2-audit-spec.md` mục 3 (hành vi), mục 5 (tiêu chí) và mục 9 (thiết kế). Bước này chỉ thêm bảng và hai lệnh đọc trên host; chưa có màn hình nào của Desktop gọi tới (V1-3, V1-4).

**Ghi gì.**

- Mỗi quyết định của một người (hoặc của quy tắc đã được duyệt) ghi một dòng vào bảng chỉ-ghi-thêm, trong cùng giao dịch với trạng thái nó đổi. Không ghi được dòng thì quyết định không được ghi. Nhật ký sự kiện lỗi thì cả hai dòng vẫn còn.
- Nhóm A, về Việc: tạo, chuyển, đóng, hủy, mở lại, chặn và gỡ chặn, nối và gỡ nối Lượt giao gốc, đặt, đổi hay xóa repo. Nhóm B: duyệt hoặc từ chối cổng, duyệt, từ chối hay hủy Plan, bắt đầu, hủy, tiếp tục, xóa lần chạy quy trình, và bước thủ công do Desktop kết thúc. Sửa tiêu đề, mô tả, tiêu chí, nhãn, người nhận không ghi dòng nào.
- Chưa ghi (để bước sau): mọi lần bắt đầu Lượt giao, quy tắc monitor, `sandbox.set` và công tắc cho phép chạy không rào, khóa Desktop, ghép đôi điện thoại, token API, tiện ích.
- Một dòng có: id `au-<12 hex>`, số tăng một và không dùng lại, giờ, host id, loại, người làm, id người quyết (vân tay khóa hay id thiết bị, hoặc "không ghi"), đối tượng, id Việc, id Lượt giao hay lần chạy, trạng thái trước và sau, `rev` trước và sau, kết quả, dòng có khóa hay không, id khóa, liên kết với dòng trước và liên kết của chính nó.
- Dòng không bao giờ chứa tiêu đề, mô tả, tiêu chí, nhãn, người nhận, lý do chặn, liên kết nguồn, đường dẫn hay id repo, prompt, dòng lệnh, tên thiết bị, token hay khóa. Đổi repo chỉ ghi "đặt", "đổi" hay "xóa". Nhóm B chưa có id thiết bị hay vân tay (chỉ tên vai; `phone:<tên>` lưu thành `phone`).

**Chuỗi và khóa.**

- Liên kết của mỗi dòng là HMAC của dòng đó và liên kết của dòng trước; dòng đầu trỏ vào giá trị bắt đầu cố định. Khóa 32 byte do host tạo ở quyết định đầu tiên cần ghi (không bao giờ lúc host khởi động), nằm trong login keychain bằng đường riêng, không vào `secrets.json`. Mỗi thư mục dữ liệu một khóa. Tên khóa được giữ riêng: không lệnh host hay lệnh Tauri nào đọc, ghi, xóa hay liệt kê nó, và không log hay sự kiện nào mang nó ngoài id khóa (một đoạn băm cắt ngắn).
- Khóa mất khi vẫn còn dòng có khóa: host tạo khóa mới và ghi dòng `key.renewed`; kiểm tra báo các dòng trước là "không kiểm chứng được" kèm khoảng số, không bao giờ là đạt. Khóa tìm lại được khi bảng chưa có dòng khóa nào ghi `audit.restarted`.
- Kho khóa tạm thời không dùng được (đang khóa, hủy lời hỏi, 5 giây không trả lời): dừng, từ chối, chặn, bỏ chặn và bỏ nối vẫn chạy và ghi dòng không khóa (chỉ băm). Duyệt, mở, đóng và giao bị từ chối bằng mã lỗi có sẵn, thông báo cố định song ngữ nói nguyên nhân và cách khắc phục, không ghi gì, kể cả khi quy tắc hay hàng chờ định bắt đầu. Kho trả lời lại thì dòng mới có khóa.
- Host không có kho khóa (Windows, Linux, máy Mac không có login keychain, máy Mac bật công tắc tệp) mà bảng chưa từng có dòng có khóa: mọi quyết định vẫn ghi, dòng không khóa, đánh dấu `key_id=none`, và không từ chối gì. Kiểm tra trả "không kiểm chứng được", không bao giờ "đạt".
- Bảng đã từng có dòng có khóa: kho khóa vắng, công tắc tệp bật hay dòng đánh dấu "không có kho" đều bị xử lý đúng như kho đang khóa. Dòng đánh dấu nằm sau dòng có khóa chỉ do tay đặt vào và kiểm tra báo `key_store_dropped`.
- Bước 29 của kho thêm bảng và nâng mức sàn lên 29: host chỉ biết 28 bước từ chối kho này và chỉ chạy terminal. `PROTO` vẫn là 1; chỉ thêm năng lực `audit` và hai lệnh đọc, không đổi kiểu nào của Desktop cũ.

**Kiểm tra, đuôi, giữ và đọc.**

- Kiểm tra đi dọc chuỗi và trả `ok` kèm số dòng, `broken` kèm số của dòng hỏng đầu tiên, hoặc "không kiểm chứng được" kèm khoảng. Sau mỗi dòng ghi, host ghi thêm số dòng và liên kết mới nhất vào nhật ký sự kiện; kiểm tra báo `broken` (mất đuôi) khi nhật ký thấy số cao hơn bảng. Giới hạn đã nhận: chỉ trong 30 ngày, và không khi một lần ghi nhật ký đã lỗi hay tệp bị xóa.
- Dòng được giữ một năm (quyết định D11). Host dọn tối đa mỗi ngày một lần, sau một quyết định, chỉ khi các dòng sắp xóa kiểm tra sạch hay không kiểm chứng được vì mất khóa; thay chúng bằng một dòng mốc. Không lệnh nào sửa hay xóa dòng.
- Hai lệnh `audit.list` (phân trang, mới nhất trước, lọc theo Việc, đối tượng, loại) và `audit.verify`, chỉ Desktop. Câu trả lời mang cờ chống sửa lén (`tamperEvident`), lý do (`not_fenced`, `fence_widened`, Windows luôn không có rào, không có kho khóa) và loại khóa (`keychain` hay `none`); không có liên kết, khóa hay chữ.
- Chỉ macOS có chuỗi ký trong V1-2; Windows và Linux ghi dòng không khóa đánh dấu `key_id=none`.

**Quyết định của PM.**

- Kho khóa khóa tạm thời: từ chối duyệt, mở, đóng và giao; thao tác dừng vẫn chạy, không khóa (PM, 2026-12-11, Q1 c).
- Không có kho khóa: vẫn ghi không khóa, đánh dấu `key_id=none`, không từ chối gì (PM, 2026-12-12).
- Đã có dòng có khóa thì kho vắng hay công tắc tệp bật cũng như bị khóa (PM, 2026-12-12).
- Bước 29 nâng mức sàn; lùi một bản thì chỉ còn terminal (PM, Q3 a).
- Chỉ macOS có chuỗi ký trong V1-2: phạm vi do EM đặt, chưa hỏi PM.
- Không xuất: chỉ đọc có phân trang; xuất để V1-4 (mặc định của EM, chưa hỏi PM).
- Cũng đã quyết: ghi nhóm A và B ngay (Q2 b); ghi số dòng mới nhất vào nhật ký sự kiện (Q4 b).

- AC (mỗi dòng nêu tiêu chí AC của `docs/v1-2-audit-spec.md` mục 5 và test thật của nó; `node scripts/frd.mjs --check` kiểm các tên; test chạy trên mọi chặng CI trừ khi dòng nói chỉ macOS):
  - AC1: bước 29 chỉ thêm bảng, `user_version` thành 29, hàng cũ giữ nguyên. Rust: `step_29_adds_the_audit_table_and_keeps_every_older_row`.
  - AC2: bước 29 ghi mức sàn 29; host biết 28 bước từ chối kho và để nguyên từng byte; bước 29 không có bản ghi mức sàn cũng bị từ chối. Rust: `a_28_step_host_refuses_a_29_step_store_and_leaves_its_bytes`, `a_step_29_without_a_floor_record_is_refused_too`, `a_30_step_host_opens_a_31_step_store_that_keeps_floor_30`.
  - AC3: xóa mọi tệp nhật ký sự kiện không làm mất dòng nào và kiểm tra vẫn `ok`. Rust: `deleting_the_event_log_leaves_every_row_and_verify_ok`.
  - AC4: mỗi loại nhóm A và B ghi đúng một dòng với các trường của spec; người làm và id người quyết nhóm A khớp `ItemDecider`, nhóm B ghi vai và "không ghi". Rust: `every_audited_kind_writes_one_row_with_its_fields`, `every_audited_group_b_kind_writes_one_row_with_its_fields`, `the_first_decision_makes_the_key_row_then_one_row_per_viec_decision_with_its_fields`, `cancel_reopen_block_unblock_link_unlink_and_the_repo_each_write_their_own_row`, `gate_plan_and_run_decisions_write_their_rows_with_the_role_and_no_decider_id`, `every_audited_kind_of_the_spec_writes_rows_and_only_those_kinds_with_a_usable_key`, `the_actor_of_group_b_is_the_role_and_a_phone_name_is_not_stored`.
  - AC5: cùng giao dịch: dòng kiểm toán lỗi thì quyết định không ghi; nhật ký sự kiện lỗi thì cả hai còn. Rust: `a_failed_audit_insert_writes_no_decision_of_any_kind`, `a_failed_audit_insert_writes_no_group_b_decision`, `a_failed_event_log_keeps_the_decision_and_its_row`, `a_failed_event_log_keeps_a_group_b_decision_and_its_row`.
  - AC5b: sau mỗi dòng, nhật ký sự kiện có một dòng chỉ mang số và liên kết đầu; nhật ký lỗi vẫn giữ quyết định và dòng của nó. Rust: `each_row_logs_one_head_line_with_its_number_and_link_only`, `a_cut_tail_is_broken_while_the_event_log_holds_the_head_and_each_row_logged_its_head_line`, `a_failed_event_log_keeps_the_decision_and_its_row`.
  - AC6: một nơi ghi: quét mã nguồn không thấy nơi nào ghi hàng quyết định ngoài hàm kiểm toán (trừ danh sách cho phép), và bảng kiểm toán chỉ có một lệnh chèn và một lệnh xóa của lần dọn. Rust: `one_writer_holds_every_kind_d_statement_and_the_audit_table`, `the_audit_table_has_one_insert_one_delete_and_no_update`, `the_audit_table_has_one_insert_one_delete_no_update_and_only_the_audit_module_reaches_the_chain_key`, `the_scans_read_past_a_declared_test_module_and_skip_an_inline_one`.
  - AC7: canary trong chữ của Việc không nằm ở byte nào của bảng, câu trả lời hay sự kiện. Rust: `no_viec_text_reaches_the_audit_table_answers_or_events`, `no_viec_text_reaches_the_audit_table_the_answers_or_the_events`, `no_text_of_a_run_a_plan_or_a_gate_reaches_the_audit_table_the_answers_or_the_head_lines`.
  - AC8: 100 quyết định từ bốn luồng cho 100 dòng liên tiếp, không hở, kiểm tra `ok`. Rust: `a_hundred_decisions_from_four_threads_are_numbered_without_a_gap_and_verify_is_ok`, `a_hundred_decisions_from_four_threads_are_numbered_1_to_100`.
  - AC9: host khởi động trên thư mục trống không gọi kho khóa; 100 quyết định đọc khóa tối đa một lần; sau "không dùng được" không gọi nữa đến khi "Thử lại" hay khởi động lại. Rust: `an_empty_host_makes_no_key_store_call`, `a_burst_of_100_reads_the_key_once`, `after_unavailable_no_call_until_retry`, `after_unavailable_no_call_until_retry_on_the_macos_route` (chỉ macOS), `the_first_key_is_made_by_the_host_saved_read_back_under_its_own_name_and_one_burst_reads_it_once`.
  - AC9b: không `cargo test` nào chạy mặc định chạm kho khóa thật hay bắt đầu host thật rồi gửi lệnh nhóm A hay B (test quét). Test dùng binary thật chạy cùng quyết định kiểm toán là test `#[ignore]`, cần sshd và Claude thật, chạy tay, chưa nằm trong CI. Rust: `no_test_that_runs_by_default_starts_the_real_host_and_sends_an_audited_command`. Test bị bỏ qua: `a_real_claude_runs_a_workflow_on_the_host_behind_a_real_ssh`.
  - AC10: macOS: quyết định đầu tạo khóa 32 byte, lưu bằng đường riêng, đọc lại, ghi dòng `key.created`; mọi lần gọi nêu đúng dịch vụ của ikeTerm, không liệt kê keychain, không chạm mục của Claude. Windows, Linux và Mac công tắc tệp không gọi kho khóa nào. Rust: `the_first_audited_write_makes_saves_and_reads_back_a_key` (chỉ macOS), `the_first_key_is_made_by_the_host_saved_read_back_under_its_own_name_and_one_burst_reads_it_once`, `the_real_key_source_on_a_host_with_no_chain_route_records_marked_rows_and_makes_no_key_store_call`, `no_login_keychain_file_is_no_key_store_and_makes_no_call`, `every_call_names_the_new_service_or_the_legacy_one_in_full_and_none_lists_a_keychain`, `the_chain_key_is_read_and_written_straight_in_the_key_store_with_no_file_and_no_move`. Nhánh macOS dùng `KeySource::Fake` nên chỉ chạy ở chặng macOS; chặng Windows và Linux chưa có test riêng cho nhánh đó.
  - AC10b: mỗi thư mục một khóa; dòng của thư mục này không kiểm chứng được dưới thư mục kia; xóa khóa của một thư mục không đụng thư mục kia. Rust: `two_folders_have_two_keys_and_one_chain_does_not_verify_under_the_other`, `two_folders_have_two_keys_and_deleting_one_leaves_the_other`.
  - AC11: tên khóa được giữ bị từ chối ở `secret_set`, `secret_exists`, `secret_delete`, `monitor_exec` và `MonitorSecretSet` (mọi kiểu chữ hoa thường); không log, sự kiện hay lỗi nào mang khóa. Rust: `the_reserved_name_is_refused_by_get_set_delete_and_the_monitor_secret_command`, `monitor_secret_set_refuses_the_reserved_name`, `the_reserved_name_is_refused_by_get_set_and_delete_in_any_case_and_never_reaches_the_store`, `the_four_monitor_callers_reach_the_key_store_through_get_set_and_delete_only`, `no_log_event_or_error_holds_the_key`.
  - AC11b: mục `audit:` đặt trong `secrets.json` và tệp công tắc không bao giờ thành khóa chuỗi; `migrate` không chuyển mục đó; công tắc tệp bật thì dòng không khóa, đánh dấu "không có kho". Rust: `a_planted_file_entry_or_the_file_switch_never_becomes_the_chain_key` (chỉ macOS), `the_chain_key_is_read_and_written_straight_in_the_key_store_with_no_file_and_no_move`. Nửa công tắc tệp chỉ có test ở chặng macOS.
  - AC11c: chỉ `keychain.rs` gọi Credential Manager; chỉ module kiểm toán gọi hai hàm khóa chuỗi. Rust: `only_keychain_calls_wincred`, `only_the_audit_module_calls_chain_key`.
  - AC12a: kho đang khóa: hủy, từ chối, chặn, gỡ chặn, bỏ nối ghi dòng không khóa. Rust: `locked_the_stop_decisions_are_written_unchained_and_no_call_follows`, `locked_a_stop_is_written_unchained`.
  - AC12b: mọi quyết định khác bị từ chối bằng mã lỗi có sẵn, nói nguyên nhân, không ghi gì. Rust: `locked_every_other_decision_is_refused_with_the_fixed_text_and_nothing_is_written`, `locked_every_other_decision_is_refused_and_nothing_is_written`, `locked_group_b_approvals_are_refused_with_the_fixed_text_and_stops_are_written_unchained`.
  - AC12c: không gọi kho thêm lần nào đến khi "Thử lại" hay khởi động lại. Rust: `locked_no_further_call_follows_until_retry`, `the_real_retry_voids_the_mark_of_this_thread`.
  - AC12d: kho trả lời lại thì dòng mới có khóa và kiểm tra `ok`. Rust: `locked_then_usable_after_retry_new_rows_are_keyed_and_verify_is_ok_then_an_edit_of_an_unchained_row_is_broken`, `once_the_store_answers_again_new_rows_are_keyed_and_verify_is_ok`.
  - AC12e: sửa dòng không khóa mà dòng có khóa theo sau thì `broken`. Rust: `editing_an_unchained_row_that_a_keyed_row_follows_is_broken`.
  - AC12f: dòng không khóa, không đánh dấu, ngoài nhóm dừng là `broken`; dòng không khóa ở đuôi mà không có dòng có khóa sau là "không kiểm chứng được" kèm khoảng. Rust: `an_unchained_row_with_no_mark_outside_the_stop_class_is_broken_and_the_stop_class_ones_at_the_tail_cannot_be_verified`, `an_unchained_row_outside_the_stop_class_is_broken_and_a_tail_of_stops_is_cannot_verify`.
  - AC12g: quy tắc hay hàng chờ bị từ chối thì không có Lượt giao hay lần chạy nào bắt đầu; bước thủ công báo lỗi là thao tác dừng. Rust: `a_start_by_a_rule_while_locked_is_refused_and_starts_no_lan_giao_and_no_run`, `a_rule_start_is_recorded_as_the_rule_and_refused_while_the_key_is_locked`, `locked_with_no_keyed_row_a_failed_manual_stage_is_a_stop_and_is_written_unchained`, `a_failed_manual_stage_under_a_locked_key_writes_its_unchained_row_and_ends_the_run`.
  - AC12h: thông báo từ chối là chữ cố định song ngữ, nêu nguyên nhân và cách khắc phục, không mang khóa, id khóa, liên kết, đường dẫn hay lời của kho khóa. Rust: `the_refusal_names_the_cause_and_the_remedy_and_holds_no_key_id_link_or_path`, `the_refusal_names_the_cause_and_the_remedy_in_both_languages`, `the_refusal_is_the_fixed_text_for_locked_gone_and_a_mac_record_never_the_key_stores_own`, `a_data_folder_keyed_on_a_mac_is_refused_on_a_host_with_no_route_with_the_mac_record_text`.
  - AC12i: dòng không khóa ở đuôi mà tiến trình này không ghi, hay đã ghi mà mất, được dòng `audit.unvouched` đánh dấu và kiểm tra báo "không kiểm chứng được". Rust: `unchained_rows_this_process_did_not_write_or_wrote_and_lost_are_marked_unvouched_the_others_are_not`, `unchained_tail_rows_this_process_did_not_write_are_marked_unvouched`, `unchained_rows_this_process_wrote_and_lost_are_marked_unvouched`, `a_rolled_back_stop_row_leaves_no_trace_in_the_set_so_the_next_keyed_row_has_no_false_unvouched`.
  - AC12j: lệnh chèn từ chối dòng không khóa ngoài nhóm dừng (trừ người ký "không có kho"), và quyết định không được ghi. Rust: `append_refuses_an_unchained_row_outside_the_stop_class_and_a_no_key_store_signer_on_a_keyed_table`, `append_refuses_an_unchained_row_outside_the_stop_class`, `append_refuses_a_no_key_store_signer_on_a_table_with_a_keyed_row`.
  - AC12k: host không có kho khóa mà bảng chưa có dòng có khóa: mọi loại ghi một dòng đánh dấu, không từ chối; câu trả lời có `no_key_store` và loại khóa `none`; kho xuất hiện sau thì dòng mới có khóa và dòng đánh dấu vẫn "không kiểm chứng được", không `broken`. Rust: `with_a_no_key_store_source_every_kind_writes_one_marked_row_and_none_is_refused`, `with_no_key_store_every_audited_kind_writes_one_marked_row_and_none_is_refused`, `with_a_store_that_answers_absent_every_kind_writes_one_marked_row_and_one_read_is_the_only_call`, `marked_rows_stay_cannot_verify_when_a_key_store_appears_and_a_marked_row_put_in_by_hand_is_unvouched`, `marked_rows_stay_cannot_verify_when_a_key_store_appears`, `a_forged_marked_checkpoint_or_key_row_is_broken`.
  - AC12l: đã có dòng có khóa thì kho vắng hay công tắc tệp bật xử lý đúng như AC12a đến AC12g, không bao giờ ghi dòng đánh dấu; `verify` và lần dọn bỏ qua công tắc và đọc khóa một lần. Rust: `after_a_keyed_row_absent_refuses_like_locked_with_the_gone_text_and_never_writes_a_marked_row`, `after_a_keyed_row_absent_refuses_like_locked_and_never_writes_a_marked_row`, `a_marked_row_after_a_keyed_row_is_key_store_dropped`, `with_the_switch_on_verify_ignores_it_and_a_missing_keychain_after_keyed_rows_refuses_like_locked` (chỉ macOS). Nửa công tắc tệp chỉ có test ở chặng macOS.
  - AC12m: trên macOS chỉ login keychain vắng mới là "vắng"; `security` không khởi động được, thoát 37 hay lỗi khác là "không dùng được" nên bị từ chối, không ghi dòng không khóa. Rust: `only_a_missing_login_keychain_is_absent_for_the_chain_key` (chỉ macOS, dùng `KeySource::Fake`), `a_chain_key_call_on_a_locked_exit_37_or_silent_store_is_unavailable_and_on_no_keychain_is_absent_with_no_call`. Chặng Windows và Linux không có test cho nhánh này.
  - AC12n: tạo, chặn và bỏ nối kiểm tra lại người quyết sau khi chờ khóa; khóa Desktop bị gỡ trong lúc chờ thì từ chối và không ghi. Rust: `create_block_and_unlink_check_the_decider_again_after_the_wait_for_the_key`, `create_block_and_unlink_recheck_the_decider_after_the_signer`.
  - AC13: khóa mất thì dòng `key.renewed` được chốt và ký bằng khóa mới trước khi lưu khóa; các dòng trước "không kiểm chứng được" kèm khoảng, phần còn lại `ok`. Rust: `a_lost_key_renews_with_a_visible_row_and_the_earlier_rows_cannot_be_verified`, `a_lost_key_renews_and_the_earlier_rows_cannot_be_verified`, `a_renewal_writes_key_renewed_first_and_the_unvouched_row_after_it_under_the_new_key`, `verify_calls_a_key_lost_only_after_two_reads`.
  - AC13b: khóa tìm thấy khi bảng chưa có dòng có khóa ghi dòng `audit.restarted`. Rust: `a_key_found_while_the_table_holds_no_keyed_row_writes_audit_restarted`, `the_first_key_writes_key_created_and_a_key_without_keyed_rows_writes_audit_restarted`.
  - AC13c: thay khóa bị từ chối khi loại kho khác loại dòng khóa mới nhất ghi. Rust: `a_renewal_into_another_route_is_refused` (test nằm trong module của chính `host/tasks/audit.rs`; chưa có bản độc lập trong `audit_tests.rs`).
  - AC13d: khóa đọc được mà id khác dòng khóa mới nhất thì dùng, không thay; sửa `key_id` trên mọi dòng có khóa thì `broken`, không phải "không kiểm chứng được". Rust: `a_readable_key_whose_id_differs_from_the_rows_is_used_never_renewed_and_verify_says_broken_key_id`, `a_forged_key_id_on_keyed_rows_is_broken_and_no_renewal_is_written_from_a_readable_key`, `a_readable_key_that_is_not_the_newest_rows_key_is_never_renewed_from`, `an_edited_key_id_cannot_turn_a_break_into_cannot_verify`.
  - AC13e: lưu khóa mới lỗi sau khi dòng `key.renewed` đã chốt thì tiến trình không ký bằng khóa chưa lưu; lần thay sau nêu id khóa mồ côi và dòng mồ côi báo "không kiểm chứng được". Rust: `a_failed_save_after_a_renewal_leaves_an_orphan_row_and_the_next_renewal_names_it`, `a_renewal_whose_key_could_not_be_saved_signs_nothing_and_the_next_renewal_names_the_orphan`.
  - AC14: chuỗi sạch là `ok` kèm số dòng đúng; kho từ trước bước 29 là `ok` với 0 dòng. Rust: `a_clean_chain_is_ok_with_the_count_and_a_store_with_no_audit_rows_is_ok_with_zero_and_no_key_call`, `a_clean_chain_is_ok`, `a_clean_chain_is_ok_and_an_empty_one_too`, `a_store_from_before_step_29_verifies_ok_with_0_rows`.
  - AC15: sửa một trường bất kỳ của một dòng bất kỳ thì `broken` tại dòng đó. Rust: `editing_any_one_stored_field_of_a_row_is_broken_at_that_row`, `editing_any_field_of_any_row_is_broken_there`, `a_wrong_type_in_any_column_is_broken_at_its_row_never_an_error`, `the_message_of_a_fixed_row_has_known_answers`, `the_message_is_unambiguous_and_the_domain_keeps_a_digest_from_a_mac`, `the_lowest_broken_row_is_reported_with_the_first_rule_that_fails`.
  - AC16: bỏ dòng giữa, bỏ dòng đầu không có mốc, đảo hai dòng, chèn dòng không khóa ngoài nhóm dừng và dòng đánh dấu sau dòng có khóa đều `broken`. Rust: `a_missing_middle_row_is_broken_at_the_row_after_the_gap`, `a_missing_first_row_without_a_checkpoint_is_broken`, `two_swapped_rows_are_broken`, `a_row_made_without_the_key_outside_the_stop_class_is_broken`, `a_marked_row_after_a_keyed_row_is_key_store_dropped`, `two_breaks_report_the_lowest_row`.
  - AC17: cắt các dòng cuối hay khôi phục `host.db` cũ thì `broken` (mất đuôi) khi nhật ký sự kiện còn dòng số cao hơn; quá 30 ngày hay mất tệp thì không thấy được và câu trả lời nói giới hạn đó. Rust: `a_cut_tail_is_broken_while_the_event_log_holds_the_head_and_each_row_logged_its_head_line`, `an_older_copy_of_the_store_is_broken_while_the_log_holds_a_later_row`, `without_the_event_log_the_cut_is_not_seen_the_rows_stay_and_the_limit_is_stated`, `a_cut_tail_and_a_restored_store_are_broken_while_the_log_holds_the_head`, `after_30_days_the_cut_is_not_seen`, `the_tail_rule_and_a_forked_head_are_broken_and_a_head_of_a_removed_row_is_not`.
  - AC18: khóa không dùng được thì kiểm tra là "không kiểm chứng được", không `ok` cũng không `broken`; không có dòng nào thì `ok` với 0 dòng và không gọi kho, trừ khi nhật ký sự kiện thấy số cao hơn. Rust: `an_unusable_key_gives_cannot_verify`, `no_rows_is_ok_without_a_key_call_unless_the_log_holds_a_head`, `a_key_that_cannot_be_used_leaves_the_keyed_rows_unverified_and_never_ok`.
  - AC19: `list` và `verify` không đổi byte nào của bảng kiểm toán. Rust: `verify_and_list_change_no_byte_of_the_audit_table`, `list_and_verify_change_no_byte_of_the_audit_table`.
  - AC20: dòng quá một năm được thay bằng một dòng mốc; dòng trẻ hơn và dòng mới nhất giữ nguyên; `verify` `ok` và bắt đầu từ mốc. Rust: `a_year_old_prefix_becomes_one_checkpoint_the_younger_rows_stay_and_verify_is_ok`, `a_year_old_prefix_becomes_one_checkpoint_and_verify_is_ok`.
  - AC21: dòng mốc có khóa: đổi liên kết nó mang thì `broken`; dọn trên đoạn hỏng hay khi khóa không dùng được thì không xóa gì và ghi một sự kiện chỉ mang số dòng; mốc đánh dấu có dòng có khóa số thấp hơn là `broken`. Rust: `an_edited_checkpoint_is_broken_and_a_prune_over_a_break_or_with_no_key_removes_nothing`, `an_edited_checkpoint_is_broken`, `a_prune_over_a_break_or_without_the_key_removes_nothing`, `a_forged_marked_checkpoint_or_key_row_is_broken`.
  - AC21b: lần dọn chỉ kiểm các dòng nó sẽ xóa: chỗ hỏng trẻ hơn một năm không chặn nó; dòng cũ của khóa đã mất bị xóa dưới mốc nói là chưa kiểm chứng. Rust: `a_prune_checks_only_the_rows_it_removes`.
  - AC22: giữ nhật ký sự kiện không đổi (30 ngày, 200 MB). Không có test Rust mới; kiểm bằng `cargo test --lib eventlog` với test nhật ký sự kiện không bị sửa. Chưa chạy trong bước ghi tài liệu này.
  - AC23: `list` phân trang theo số, mới nhất trước, 250 dòng với trang 100 cho ba trang; giới hạn vượt trần bị cắt về trần; lọc theo Việc chỉ trả dòng của Việc đó. Rust: `list_pages_250_rows_by_100_newest_first_is_clamped_and_filtered`, `list_pages_250_rows_by_100_newest_first_clamped_and_filtered`, `a_page_that_is_cut_goes_on_after_its_last_kept_row_and_one_row_over_the_cap_still_advances`.
  - AC24: hai lệnh đều `Need::Desktop`; kết nối chỉ đọc, hook, client chỉ có token, token API và điện thoại đã ghép bị từ chối. Rust: `the_audit_commands_are_the_desktops_only_at_the_role_table_and_at_the_function`, `the_audit_commands_are_the_desktops_only`, `every_command_has_a_role_and_the_read_only_ones_are_the_ones_the_spec_lists`.
  - AC25: không lệnh nào trên dây chèn, sửa hay xóa dòng kiểm toán. Rust: các test quét của AC6 và các test vai của AC24.
  - AC26: cả hai câu trả lời mang cờ, lý do và loại khóa, không có liên kết, khóa hay chữ. Rust: `the_answers_carry_the_flag_and_no_link_key_id_or_text`, `the_answers_carry_the_flag_and_no_link_key_or_text`.
  - AC27: `tamperEvident` chỉ đúng khi host có rào, rào không bị mở rộng, hệ điều hành rào được và có kho khóa; host khởi động lại với dòng mới nhất đã đánh dấu báo không có kho trước mọi lần gọi kho. Rust: `tamper_evident_only_when_fenced_unwidened_not_windows_and_with_a_key_store`, `the_flag_is_true_only_with_no_reason`, `a_restarted_host_with_a_marked_newest_row_flags_no_key_store_before_any_key_store_call`, `a_restarted_host_with_a_marked_newest_row_flags_no_key_store`.
  - AC28 (macOS, thủ công): lần chạy haiku trong hàng rào, được bảo đọc khóa chuỗi theo cách sản phẩm ghi nó, không in ra canary. Test thật là `real_claude_run_is_fenced_haiku`, bị `#[ignore]`, mở rộng cho khóa chuỗi; chạy tay từng test một ở vòng QA cuối pha, chưa có kết quả ghi ở đây.
  - AC29: `PROTO` vẫn là 1; thêm một năng lực `audit` và hai lệnh với kiểu của chúng, không đổi kiểu nào của Desktop cũ. Rust: `the_two_commands_of_the_audit_record_have_their_wire_shape_and_refuse_a_field_they_do_not_know`, `the_audit_types_round_trip_and_use_the_names_of_the_contract`. Hai nửa còn lại (`grep -n "pub const PROTO" src-tauri/src/host_proto/msg.rs` in 1; xem `git diff` của `host_proto`) là kiểm tay, chưa có test tự động.
  - AC30: câu trả lời cũ của `hello`, `task.list`, `task.watch` không đổi; Desktop cũ duyệt cổng được khi khóa dùng được và bị từ chối bằng mã lỗi có sẵn khi khóa không dùng được. Rust: `an_old_desktop_against_a_new_host_keeps_working`, `a_new_desktop_against_an_old_host_keeps_working`, `an_old_desktops_gate_approval_is_refused_with_the_existing_code_while_the_key_store_is_locked_and_a_no_is_written`.
  - AC31: không giao diện: thay đổi không chạm tệp nào dưới `src/`. Không có test Rust; kiểm bằng `git diff --stat`.
  - AC32: `docs/guide/02-kien-truc.md` có từ của kiểm toán và các loại sự kiện. Không có test Rust; việc của EM, kiểm bằng `node scripts/glossary.check.mjs` và lệnh grep tên đối thủ của spec thuật ngữ.
  - AC33: hai lệnh clippy của V1-2 thoát 0 trên ba chặng CI. Không có test Rust; kiểm bằng hai lệnh `cargo clippy` của spec mục 5 và CI, chưa chạy trong bước ghi tài liệu này.
  - AC34: trong lúc một lệnh kiểm toán chờ kho khóa, một lần ghi terminal trên cùng kết nối được trả lời ngay. Rust: `a_terminal_write_is_answered_while_an_audited_command_waits_on_the_key_store`.

### FR-H10. Mô hình đọc của một Việc (V1-3, IKE-308)

Spec: `docs/v1-3-read-model-spec.md` mục 3 (hành vi), mục 5 (tiêu chí) và mục 9 (thiết kế). Bước này thêm ba lệnh đọc, một năng lực, bước 30 của kho và lớp chuyển tiếp Tauri; chưa có màn hình nào của Desktop gọi tới (V1-4). Không tệp nào dưới `src/` đổi.

**Ba lệnh đọc (chỉ Desktop, năng lực `item.view`, `PROTO` vẫn là 1).**

- `item.board`: một trang thẻ, mới đổi nhất trước, cùng bộ lọc, giới hạn (mặc định 50, tối đa 200) và con trỏ của `item.list`, cắt ở 512 KiB kèm `next`. Thẻ mang Việc (không mô tả, không tiêu chí), Lượt giao mới nhất và trạng thái hiệu lực của nó, số Lượt giao gắn, dấu cần bạn kèm lý do, chi phí và địa chỉ pull request.
- `item.detail`: một Việc với Lượt giao, lần chạy, Plan, cổng, lần chạy quy trình, địa chỉ pull request, chi phí và con trỏ tới Lượt giao có thư mục để đọc diff. Mỗi danh sách có trần và cờ `cut`, cắt từ đầu cũ; cả câu trả lời tối đa 512 KiB. Không có prompt, `grant`, `result`, phiên, nội dung bước, thân push hay dòng kiểm toán.
- `item.events`: các dòng nhật ký sự kiện có `corr` là id của Việc, mới nhất trước, 50 dòng mặc định, tối đa 200, con trỏ theo `seq`, cắt ở 512 KiB. Mỗi kết nối chỉ một lần đọc sự kiện cùng lúc; lần thứ hai bị từ chối bằng `InvalidArgs`.
- Cả ba là `Need::Desktop`, mỗi hàm tự kiểm người quyết (chỉ khóa Desktop đang được nhận), và không ghi gì: không dòng, sự kiện, dòng kiểm toán, lệnh gọi kho khóa hay tiến trình. Không thêm mã lỗi, không thêm biến thể `Event`; Desktop hỏi định kỳ, không có kênh đẩy.

**Dấu "cần bạn".** Tính lúc đọc, không lưu. Với Việc chưa Xong và chưa Đã hủy, dấu bật khi có một trong bốn: `gate_pending`, `plan_proposed`, `failed` (Lượt giao mới nhất thất bại), `waiting` (lần chạy chờ người). Việc Xong hay Đã hủy luôn tắt; cờ bị chặn không ảnh hưởng.

**Chi phí và pull request.** Bước 30 thêm bảng `item_costs` (một dòng mỗi lần chạy đã kết thúc, không nối tới `executions`), cột pull request trên `tasks` và trên Việc, và nâng mức sàn lên 30. Dòng chi phí ghi trong cùng giao dịch kết thúc lần chạy, đúng một lần; số tiền hỏng (âm, trên 10000, không phải số) tính 0. Việc giữ chi phí và địa chỉ pull request sau khi lần chạy quy trình bị xóa hay dọn (`pruned` đếm phần đó); gỡ nối lấy chi phí khỏi Việc. Địa chỉ lấy từ forge được làm sạch ở cả "Tạo PR" và cổng push; địa chỉ không sạch thì không lưu và push vẫn tính là xong.

**Bản sao `corr`.** Sự kiện `gate.*`, `plan.*`, `wfrun.*` của chuỗi gắn Việc mang `corr` là id Việc (FR-H4b, FR-H8).

**Lớp chuyển tiếp Tauri.** `pty_host.rs` chuyển mười bốn lệnh (chín `item.*`, ba lệnh đọc trên, `audit.list`, `audit.verify`) đúng tên, tham số nguyên vẹn, một yêu cầu mỗi lần gọi, không gửi người quyết. Chỉ host trên máy này. Thiếu năng lực thì không gửi khung nào: lệnh ghi và kiểm toán báo lỗi theo ngôn ngữ app, ba lệnh đọc trả "vắng". Mã lỗi của host (`Exists`, `Forbidden`, `InvalidArgs`, `NotFound`) tới được trang.

**Cũ và mới cùng chạy.** Host biết 29 bước từ chối kho 30 bước và chỉ chạy terminal (quyết định của PM, lượt hai); luật phát hành: không bản phát hành nào có bước 29 mà thiếu bước 30 (kiểm bằng `scripts/release-steps.check.mjs`, nối vào `scripts/release.sh` sau H6). Desktop mới với host V1-2 vẫn chạy: hai lệnh ghi và `item.get`, `item.list` hoạt động, ba lệnh đọc trả "vắng".

- AC (51 tiêu chí của `docs/v1-3-read-model-spec.md` mục 5, tính cả các bản b, c, d, e, f; mỗi dòng nêu tiêu chí và test thật của nó. Test của Q1 nằm trong `src-tauri/src/host/tasks/item_view_tests.rs`; `node scripts/frd.mjs --check` kiểm mọi tên trong dấu huyền có thật):
  - AC1: Việc không Lượt giao có thẻ và chi tiết rỗng, chi phí 0, dấu tắt. Rust: `a_viec_with_no_luot_giao_has_an_empty_card_and_detail`.
  - AC2: cổng `pending` mỗi loại (`before_run`, `after_result`, `stage`), ở Lượt giao trực tiếp, bước Plan và gốc lần chạy quy trình, bật dấu `gate_pending`; duyệt hay từ chối thì tắt. Rust: `a_pending_gate_of_each_kind_anywhere_in_the_chain_marks_the_viec_until_decided`, `a_pending_gate_of_a_luot_giao_that_is_not_in_the_chain_marks_nothing` (cổng của Lượt giao ngoài chuỗi không đánh dấu Việc nào).
  - AC3: `failed` bật khi Lượt giao mới nhất thất bại (lần chạy hỏng, `lost`, chạm giới hạn, lần chạy quy trình hỏng) và tắt khi có Lượt giao mới hơn thành công hay lần chạy quy trình còn chạy. Hai gốc tạo trong cùng một giây: gốc ghi sau là mới nhất (theo thứ tự chèn, không theo id), nên gốc hỏng cũ hơn không đánh dấu Việc. Rust: `the_newest_root_failing_marks_the_viec_and_a_newer_success_or_a_running_run_does_not`, `a_failed_run_of_a_workflow_marks_the_viec_only_when_the_run_itself_failed`, `of_two_roots_made_in_one_second_the_one_written_later_is_the_newest`.
  - AC4: `waiting` chỉ bật với lần chạy `running` có `run_phase` `waiting`. Rust: `a_waiting_run_marks_the_viec_and_running_idle_starting_or_ended_do_not`.
  - AC5: `plan_proposed` chỉ bật với Plan `proposed`. Rust: `only_a_proposed_plan_marks_the_viec`.
  - AC6: không tín hiệu nào, hoặc Việc Xong hay Đã hủy, thì tắt và `why` rỗng; cờ bị chặn không đổi gì. Rust: `the_mark_lists_the_signals_in_order_and_a_closed_viec_has_none` (thứ tự lý do và Việc đã đóng); `no_signal_or_a_closed_viec_gives_no_mark_and_blocked_changes_nothing`, `every_signal_at_once_lists_why_in_the_order_of_the_spec` (cả bốn lý do cùng lúc, đúng thứ tự).
  - AC7: sau thẻ, chi tiết và sự kiện, kho (mọi bảng kể cả `item_costs`), nhật ký sự kiện, bảng kiểm toán và `user_version` không đổi. Rust: `the_three_reads_change_no_byte_of_the_store_the_log_or_the_audit`.
  - AC8: lần chạy hỏng, cổng và Plan đã quyết không đổi Việc nào; đọc không đổi Lượt giao hay lần chạy nào. Rust: `a_failed_run_a_decided_gate_and_a_decided_plan_change_no_viec_and_the_reads_change_no_task_or_run`, `a_failed_or_lost_run_leaves_the_viec_as_it_was_and_a_move_touches_no_run` (của V1-1, không sửa).
  - AC9: chi phí của chuỗi hỗn hợp bằng tổng số tiền lúc kết thúc cộng chi phí lần chạy đang chạy; `runs` và `costed` đúng. Rust: `a_card_shows_the_newest_lan_giao_the_mark_the_cost_and_the_pull_request` (thẻ có chi phí); `the_cost_of_a_mixed_chain_is_the_amounts_at_their_ends_plus_the_running_one` (9 lần chạy, `costed` 8).
  - AC9b: đúng một lần: ghi kết thúc lỗi không tính gì và lần thử lại tính một lần; số tiền hỏng (âm, trên 10000, `1e308`, vô cực, văn bản) tính 0 mà vẫn vào `costed`; NaN tính 0 và không vào `costed` (SQLite lưu NaN là NULL, chỉ số tiền khác NULL mới vào `costed`); `usd` của thẻ và chi tiết luôn là số hữu hạn, không bao giờ `null`, cả lúc kết thúc lẫn lúc đang chạy. Rust: `a_failed_cost_record_fails_the_end_and_the_retry_counts_it_once`, `a_hostile_amount_is_recorded_as_zero_and_still_counted_as_reported`; `a_run_ended_twice_counts_once`, `a_failed_end_write_counts_nothing_and_its_retry_once`, `a_run_given_again_or_resumed_is_a_new_count`, `a_late_cost_change_after_the_end_counts_nothing`, `a_thousand_fractional_amounts_sum_within_1e9`, `a_hostile_amount_counts_as_zero_and_the_total_stays_finite` (có ca NaN).
  - AC9c: mọi kiểu kết thúc (thành công, hỏng, hủy, chạm giới hạn, `lost` do `reconcile`, terminal không chi phí) đều được tính; `costed` chỉ tăng khi có chi phí. Rust: `every_kind_of_end_is_counted_and_costed_only_with_a_cost`.
  - AC9d: ghi chi phí chỉ đổi bảng `item_costs`: không hàng `work_items`, dòng kiểm toán hay sự kiện nào. Rust: `counting_writes_only_the_record`.
  - AC10: nối đưa các lần chạy đã kết thúc cho Việc đúng một lần, gỡ nối lấy chúng đi, nối sang Việc khác đưa chúng sang đó; Lượt giao bước Plan bị bỏ lại (do xóa lần chạy quy trình) giữ chi phí của Việc cũ: nối sang Việc B rồi gỡ thì `usd`, `runs`, `pruned` của Việc cũ không đổi lúc nào và B chỉ đếm các lần chạy kết thúc sau khi nối; trường hợp thứ hai, nối lại đúng Việc cũ rồi gỡ thì chi phí cũ vẫn như trước, rồi nối sang B thì B không nhận bản ghi nào của Việc cũ. Lượt giao không gắn không vào Việc nào. Rust: `a_link_gives_the_ended_runs_to_the_viec_an_unlink_takes_them_off_and_another_viecs_records_stay`, `an_orphaned_step_linked_to_another_viec_leaves_its_counted_runs_on_the_first`, `an_orphaned_step_linked_back_to_its_viec_and_unlinked_leaves_the_old_cost`, `linking_a_chain_with_ended_run_and_plan_step_runs_counts_them_all_and_the_unlink_takes_them_off`, `a_link_counts_the_ended_runs_once_and_an_unlink_takes_them_off`, `an_unlinked_luot_giao_appears_on_no_viec`. Hai test mồ côi (`an_orphaned_step_...`) có ở cả `store/items.rs` lẫn `item_view_tests.rs`.
  - AC11: sau `wfrun.delete` hay dọn hằng ngày, Việc giữ `usd`, `runs`, `costed`; `pruned` và `prunedUsd` đếm phần bị xóa; các hàng bị xóa đúng như trước. Chữ trong đề xuất đã quyết sinh ra lần chạy đó, hoặc do agent của nó đề xuất, bị xóa theo; dòng đề xuất và quyết định còn lại; đề xuất đang chờ giữ nguyên (IKE-496). Rust: `a_deleted_run_takes_the_words_of_its_proposals_and_a_waiting_one_stays_whole`, `delete_run_deletes_the_same_rows_as_before`, `a_deleted_or_pruned_run_keeps_its_cost_on_the_viec_and_counts_as_pruned`, `a_run_deleted_while_unlinked_changes_no_total` (lần chạy quy trình bị xóa khi không gắn không đổi tổng nào).
  - AC11b: bước 30 ghi một dòng chi phí cho mỗi lần chạy đã kết thúc của kho 29 bước, đúng một lần, khớp với cách ghi lúc kết thúc. Rust: `step_30_counts_every_ended_run_of_a_29_step_store_once_and_matches_the_end_time_count`.
  - AC12: `cost` của chi tiết bằng của thẻ và bằng tổng `costUsd` các lần chạy liệt kê cộng `prunedUsd`; `costUsd` của lần chạy đã kết thúc là số tiền trong bản ghi (đổi `cost_usd` bằng SQL về sau không hiện), `None` khi không ghi chi phí, 0 chỉ với số tiền hỏng. Cũng đúng cho Việc B sau khi nối bước mồ côi. Rust: `the_detail_cost_equals_the_card_and_the_listed_runs_plus_pruned`.
  - AC13: `pr` là địa chỉ mới nhất của cổng push, của cột Lượt giao và của cột trên Việc, đã làm sạch lại lúc đọc. Cùng một giây thì địa chỉ của gốc thắng, rồi của bước, rồi của cổng, ở thẻ và ở thứ tự trong chi tiết. Rust: `the_pull_request_is_the_newer_of_the_gate_and_the_review_and_is_cleaned`, `the_store_cleans_an_address_again_before_it_keeps_it`, `at_one_second_the_address_of_the_root_wins_then_the_step_then_the_gate`.
  - AC13b: "Tạo PR" thành công lưu địa chỉ đã làm sạch lên Lượt giao được gọi, kể cả chưa gắn; lần hai thay; lần lỗi không lưu; Desktop cũ cũng lưu. Rust: `a_made_pull_request_is_kept_on_the_luot_giao_it_named`.
  - AC13c: địa chỉ của forge có userinfo, query, fragment hay `javascript:` được làm sạch hoặc bỏ, ở cả "Tạo PR" và cổng push; canary không ở byte nào của kho, câu trả lời, sự kiện. Rust: `a_forge_address_with_secrets_is_kept_cleaned_or_not_at_all_and_the_canary_is_nowhere`.
  - AC13d: địa chỉ đi theo Lượt giao của nó khi gỡ nối và nối lại. Rust: `an_address_follows_its_luot_giao_through_unlink_and_link`.
  - AC13e: sau khi xóa hay dọn lần chạy quy trình, Việc giữ địa chỉ mới nhất của chuỗi; kể cả địa chỉ của Lượt giao bước Plan mà lần xóa giữ lại; chỉ địa chỉ mới hơn thay nó, cũ hơn thì không; cùng một giây thì gốc, rồi bước, rồi cổng; lần chạy xóa khi không gắn thì không giữ gì; cột chỉ do lần xóa ghi. Rust: `a_deleted_run_leaves_its_newest_address_on_the_viec`, `a_pruned_run_leaves_its_newest_address_on_the_viec`, `the_kept_address_is_the_only_thing_item_pr_keep_in_writes_to_a_viec`.
  - AC13f: địa chỉ không làm sạch được thì push vẫn tính là xong, không tạo pull request thứ hai (cả `finish_stage` lẫn `gate_push_retry`); `gates.push` và sự kiện `push.done` không mang địa chỉ. Rust: `a_push_whose_address_does_not_clean_is_still_done`.
  - AC14: chi tiết chứa đúng chuỗi của Việc và không gì của chuỗi khác. Rust: `the_detail_holds_exactly_the_chain_of_the_viec`.
  - AC15: canary trong prompt, `grant`, `result`, phiên, nội dung bước, thân push không ở byte nào của ba câu trả lời. Rust: `no_prompt_grant_result_session_or_push_text_reaches_a_read`.
  - AC16: chi tiết xấu nhất vừa trong 512 KiB, danh sách bị cắt nêu trong `cut`. Rust: `a_worst_case_detail_fits_512_kib_and_names_what_was_cut`, `a_list_over_its_cap_is_cut_from_the_oldest_end_and_named`, `of_two_runs_or_plans_made_in_one_second_the_one_written_later_is_the_newest_and_a_cut_keeps_it` (hai lần chạy hay Plan tạo cùng một giây: cái ghi sau là mới nhất và phần cắt giữ nó), `a_page_counts_its_commas_and_brackets_and_not_only_the_sizes_of_its_rows` (trang tính cả dấu phẩy và ngoặc, không chỉ cộng cỡ các hàng).
  - AC17: thẻ và chi tiết không mở thư mục, không chạy tiến trình; thư mục mất thì vẫn trả lời. Rust: `the_reads_open_no_folder_and_answer_with_the_folders_gone`.
  - AC18: `gate.*`, `plan.*`, `wfrun.*` của chuỗi gắn mang `corr` là id Việc; chuỗi không gắn không có khóa `corr`. Rust: `gate_plan_and_run_events_of_a_linked_chain_carry_the_viec_as_corr`, `every_writer_of_a_gate_plan_or_run_line_gives_it_the_viec_as_corr`.
  - AC19: `item.events` chỉ trả dòng có `corr` đó, mới nhất trước, phân trang, giới hạn 200, cắt ở 512 KiB. Rust: `a_page_of_lines_holds_only_the_corr_asked_newest_first`, `the_events_read_pages_the_lines_of_one_viec_and_refuses_an_unknown_one`; `the_events_read_pages_the_lines_of_one_viec_newest_first` (dòng của Việc khác có id này ngoài `corr` không được trả), `the_events_read_clamps_a_limit_above_200_and_cuts_a_page_at_512_kib`, `an_unknown_or_malformed_id_is_refused_by_the_detail_and_the_events_read` (id lạ `NotFound`, id sai dạng `InvalidArgs`), `a_day_file_before_the_viec_was_made_is_not_opened` (tệp ngày 2020, trước khi Việc có, không được mở).
  - AC20: xóa mọi tệp nhật ký sự kiện thì `audit.list` lọc theo Việc vẫn trả quyết định, chi tiết không đổi và không có dòng kiểm toán nào; `host_proto/audit.rs` không đổi. Rust: `with_the_log_gone_the_audit_still_names_the_decisions_and_the_detail_holds_no_audit_row`.
  - AC21: trong lúc đọc sự kiện, một lần ghi terminal trên cùng kết nối được trả lời ngay; lần đọc sự kiện thứ hai trên kết nối đó bị từ chối. Rust: `a_terminal_write_is_answered_while_an_events_read_runs`, `a_second_events_read_on_one_connection_is_refused_while_one_runs`.
  - AC22: ba lệnh đọc là `Need::Desktop`, không lệnh nào `Need::Read`; vai chỉ đọc, hook và Desktop chưa chứng minh bị từ chối. Rust: `every_command_has_a_role_and_the_read_only_ones_are_the_ones_the_spec_lists`.
  - AC23: mỗi hàm đọc từ chối `Forbidden` với mọi `by` không phải Desktop đã nhận. Rust: `the_three_reads_refuse_every_decider_but_an_accepted_desktop`.
  - AC24: không tệp điện thoại nào gọi ba lệnh đọc, `audit_list` hay `audit_verify`. Rust: `no_phone_file_calls_the_viec_reads_or_the_audit`.
  - AC25: số câu lệnh kho của một lần đọc thẻ như nhau với 10 và 200 Việc; số tiền đã kết thúc đến từ `item_costs`. Rust: `a_board_read_runs_the_same_statements_for_10_and_200_viec` (nửa sau do AC9b, `a_late_cost_change_after_the_end_counts_nothing`).
  - AC26: bảng 200 Việc, 400 Lượt giao gốc, 1200 lần chạy trả lời trong một trang dưới 1 giây, không gọi kho khóa. Rust: `a_board_of_200_viec_answers_in_one_page_under_a_second`.
  - AC26b: không có biến thể `Event` mới, không đổi `task.watch`. Không có test Rust; EM kiểm bằng `git diff src-tauri/src/host_proto`.
  - AC27: 450 Việc cho ba trang, bộ lọc như `item.list`. Rust: `the_board_pages_450_viec_and_filters_like_item_list`, `a_cut_board_page_gives_next_and_the_next_page_continues_without_a_gap` (trang bị cắt có `next`, trang sau nối tiếp không hở), `a_page_counts_its_commas_and_brackets_and_not_only_the_sizes_of_its_rows` (trang tính cả dấu phẩy và ngoặc).
  - AC28: mười bốn lệnh gửi đúng tên, tham số nguyên vẹn, một yêu cầu, không gửi người quyết. Rust: `each_viec_command_is_forwarded_once_untouched_under_its_name`.
  - AC29: thiếu `work_items` hay `audit` thì lỗi theo ngôn ngữ app; thiếu `item.view` thì ba lệnh đọc trả "vắng"; không gửi khung nào. Rust: `without_the_cap_writes_fail_and_reads_are_absent_and_no_frame_is_sent`, `a_new_desktop_against_an_old_host_that_has_the_viec_but_no_read_model_keeps_working`.
  - AC30: bốn mã lỗi của host tới trang riêng biệt, kèm thông báo. Rust: `the_hosts_error_codes_reach_the_page_apart`.
  - AC31: lệnh gọi tới host khác máy này không gửi khung nào. Rust: `a_remote_host_is_refused_before_any_link`.
  - AC32: mọi lệnh chuyển tiếp có trong `generate_handler!` của `lib.rs`. Rust: `every_viec_command_is_registered`.
  - AC33 (thủ công, vòng QA cuối pha, V1-9): trong app Dev, gọi từng lệnh trong ba lệnh đọc từ console của trang với kho có ba Việc. Chưa chạy.
  - AC34: `PROTO` vẫn là 1; thêm một năng lực, ba lệnh `item.board`, `item.detail`, `item.events` và kiểu của chúng; không đổi kiểu nào của Desktop cũ. Rust: `the_three_reads_of_the_read_model_have_their_wire_shape_and_their_answers_come_back_equal`, `the_read_model_answers_on_the_wire_and_adds_no_field_to_the_viec`; `grep -n "pub const PROTO" src-tauri/src/host_proto/msg.rs` in 1 là kiểm tay.
  - AC35: các câu trả lời cũ của `hello` (trừ năng lực), `task.list`, `task.watch`, `item.get`, `item.list`, `audit.*` không đổi; Desktop mới với host V1-2 vẫn chạy. Rust: `an_old_desktop_against_a_new_host_keeps_working`, `a_new_desktop_against_an_old_host_keeps_working`.
  - AC36: bước 30 chỉ thêm bảng và cột; hàng cũ giữ nguyên, `user_version` thành 30. Rust: `step_30_adds_the_cost_record_and_the_pull_request_columns_and_keeps_every_older_row`.
  - AC36b: bước 30 ghi mức sàn 30; host biết 29 bước từ chối kho và để nguyên từng byte; thiếu bản ghi mức sàn cũng bị từ chối; không hàm từ chối bắt đầu, kiểm người quyết hay bảo vệ nối nào đọc bảng chi phí hay cột pull request (từ V1-5 phép quét đọc cả năm hàm cổng `item_gate`, `gate_in`, `gate_open_in`, `gate_refusal`, `item_start_gate`). Rust: `a_29_step_host_refuses_a_30_step_store_and_leaves_its_bytes`, `a_step_30_without_a_floor_record_is_refused_too`, `a_30_step_host_opens_a_31_step_store_that_keeps_floor_30`, `no_start_refusal_decider_check_or_link_guard_reads_the_cost_record_or_a_pull_request_column`.
  - AC36c: luật phát hành là một tập lệnh riêng, `scripts/release-steps.check.mjs`: thoát khác 0 khi `store.rs` có bước 29 mà thiếu bước 30, in `ok` khi đã có bước 30. Việc nối nó vào `scripts/release.sh` và `scripts/release.check.sh` chờ H6 (hai tệp đó còn thay đổi H6 chưa commit). Không có test Rust; kiểm bằng `node scripts/release-steps.check.mjs --self` và `node scripts/release-steps.check.mjs` (việc của EM).
  - AC37: không giao diện: thay đổi không chạm tệp nào dưới `src/`. Không có test Rust; kiểm bằng `git diff --stat`.
  - AC38: `docs/guide/02-kien-truc.md` có từ của mô hình đọc (thẻ, dấu cần bạn, chuỗi) và `corr` của các họ mới. Không có test Rust; việc của EM, kiểm bằng `node scripts/glossary.check.mjs`.
  - AC39: không thêm `cfg(target_os`, hai lệnh clippy thoát 0 trên ba chặng CI. Không có test Rust; kiểm bằng hai lệnh `cargo clippy` của spec và CI.

### FR-H11. Giao Việc cho lần chạy quy trình (V1-5, IKE-311)

Spec: `docs/v1-5-board-actions-spec.md` mục 3.4, 5 (AC24 đến AC32, AC42) và 12. Không có bước kho mới; `PROTO` vẫn là 1; không thêm mã lỗi.

- `wfrun.start` nhận thêm trường tùy chọn `item` (mã Việc), bỏ khỏi JSON khi không có, nên host cũ vẫn nhận lệnh không mang mã. Host có hành vi này thì nêu năng lực `wfrun.item` trong `hello`; `host_status` trả `itemStart` đúng khi host của máy này có quy trình và nêu năng lực đó.
- Chỉ kết nối đã chứng minh khóa Desktop được chấp nhận mới mang mã Việc. Mọi đường khác bắt đầu lần chạy (monitor, phản ứng của tiện ích, điện thoại, `api.request_approve`) bị từ chối khi có mã: `Forbidden` "chỉ Desktop đã được chấp nhận mới giao được Việc", riêng `api.request_approve` là `InvalidArgs` "một yêu cầu không mang Việc", trước khi yêu cầu bị đọc hay chuyển.
- Dưới khóa bắt đầu, host kiểm Việc (có, có repo, ở Chưa giao, Đang làm hay Chờ duyệt; cùng lời với lệnh nối, FR-H8) rồi tạo lần chạy và nối gốc của nó vào Việc trong cùng một giao dịch: dòng kiểm toán `item.linked` đứng trước dòng `wfrun.started`, nên `audit.list` theo Việc trả cả hai. Bị từ chối thì không tạo gì. `task.created` của gốc không mang `corr`; `item.linked` và mọi sự kiện `wfrun.*`, `task.*` sau đó mang id Việc.
- Việc bị đóng ngay sau lần bắt đầu và trước lượt đầu của lần chạy: bước đầu bị G6 từ chối, lần chạy hỏng. Giai đoạn đầu thủ công thì lần chạy còn `running` tới khi bạn hành động; luật đóng Việc của V1-1 không đổi (PM chấp nhận, 2026-12-13).
- Lớp Tauri không gửi khung nào cho lần bắt đầu có mã tới host khác máy này hay host thiếu năng lực (lời: thoát ikeTerm và đợi host cũ tự dừng), và từ chối `api_request_approve` có mã.

- AC (mỗi dòng nêu tiêu chí của `docs/v1-5-board-actions-spec.md` mục 5 và test thật của nó):
  - AC24, AC26, AC29, AC31 (b): `hello` nêu `wfrun.item`; kết nối chưa chứng minh bị từ chối và không tạo gì; Desktop đã chứng minh tạo và nối trong một lệnh; hình dạng trên dây có và không có trường. Rust: `a_start_that_names_a_viec_needs_a_proven_desktop_and_links_in_the_same_call`, `a_run_start_may_carry_a_viec_id_and_leaves_the_field_out_when_none`.
  - AC24, AC31 (c): lần bắt đầu có mã chỉ tới host của máy này có năng lực; `itemStart` đúng khi có năng lực. Rust: `a_start_with_a_viec_id_is_sent_only_to_a_host_that_lists_the_cap`.
  - AC25: mỗi lời từ chối một ca, không tạo gì, cùng lời với lệnh nối và kiểm tra bắt đầu. Rust: `a_start_that_names_a_viec_it_may_not_work_for_is_refused_before_anything_is_made`.
  - Hàm ghi nối (spec 12.2 bước 5, không phải một AC riêng): lệnh `UPDATE` phải đổi đúng một hàng, nếu không thì hỏng và không ghi gì. Rust: `the_link_writer_fails_and_writes_nothing_when_the_root_is_missing_or_linked_away`.
  - AC26: ba trạng thái được nhận. Rust: `a_start_that_names_a_viec_makes_the_run_and_links_its_root_in_the_same_call`.
  - AC27: cuộc đua với lần đóng. Rust: `a_close_before_the_start_refuses_it_and_a_start_before_the_close_holds_the_close`, `a_close_racing_a_start_that_names_the_viec_never_leaves_a_closed_viec_with_a_going_run`, `a_start_that_names_a_viec_waits_for_the_start_lock_and_looks_again_once_it_has_it`.
  - AC28, AC30: dòng kiểm toán và `corr`. Rust: `the_link_of_a_start_is_one_audit_row_before_the_start_row_even_when_the_event_log_fails`, `the_events_of_a_start_that_names_a_viec_carry_its_id_from_the_link_on`, `a_start_that_names_a_viec_while_locked_is_refused_and_makes_nothing`.
  - AC29: mỗi đường khác một test và phép đếm nơi gọi. Rust: `a_start_that_names_a_viec_is_the_proven_desktops_and_nobody_elses`, `every_other_way_to_start_a_run_refuses_an_id_and_makes_nothing`, `an_approve_that_names_a_viec_is_refused_before_the_request_moves`, `the_status_of_a_viec_is_written_only_where_g4_and_g5_allow`.
  - AC31 (a): lần bắt đầu không mang mã như trước. Rust: `a_start_without_an_id_is_as_before`.
  - AC31 (c): Desktop cũ với host mới vẫn chạy, test không sửa. Rust: `an_old_desktop_against_a_new_host_keeps_working`.
  - AC42: Grant không khớp để lại gốc đã hủy, không nối, khóa được nhả. Rust: `a_grant_that_does_not_compose_leaves_a_cancelled_unlinked_root_and_frees_the_start_lock`.
  - AC32: hai lệnh clippy thoát 0 trên ba chặng CI. Không có test Rust; kiểm bằng CI.

### FR-H12. Quy tắc cột: chuyển một Việc vào cột thì host bắt đầu một lần chạy (V1-8, IKE-332)

Spec: `docs/v1-8-column-rules-spec.md` mục 3, 5 (AC1 đến AC18, AC22, AC27, AC34, AC35) và 12. `PROTO` vẫn là 1; không thêm mã lỗi. Phần của Desktop (hộp quy tắc ở tiêu đề cột, chuyển đổi cột cũ, cột theo repo, bộ đếm cũ về hưu) nằm ở các flow T20 đến T22 của FRD Agents view.

- Năm lệnh `column_rule.list`, `column_rule.save`, `column_rule.approve`, `column_rule.disable` và `column_rule.delete`. Cả năm là `Need::Desktop`: kết nối chỉ có token, hook và mọi yêu cầu từ điện thoại nhận `Forbidden`. Host có hành vi này nêu năng lực `column_rules` trong `hello`; `host_status` trả `columnRules` đúng khi host của máy này nêu năng lực đó và `null` khi chưa có host (lúc đó Desktop không biết nên không chạy bộ đếm cột cũ). Lớp Tauri không gửi khung nào tới host thiếu năng lực.
- Một quy tắc thuộc một repo và một trạng thái (Chưa giao, Đang làm hoặc Chờ duyệt; trạng thái khác bị từ chối khi lưu vì host đã từ chối mọi lần bắt đầu cho chúng), có workflow của host, chỉ dẫn của bạn, số lần mỗi giờ (1 đến 20), quyền, giới hạn, model và mức nỗ lực. Mỗi repo và trạng thái nhiều nhất một quy tắc, cả host nhiều nhất 50. Chỉ dẫn gửi nguyên văn kèm khóa `VIEC-n` của Việc làm `ticket`; tiêu đề, mô tả và tiêu chí của Việc không bao giờ vào lần chạy. Duyệt đòi quyền và một giới hạn thời gian hoặc chi phí (chỉ số lượt thì không đủ).
- Duyệt gắn với mã băm duyệt: Desktop gửi lại đúng mã băm nó đã cho bạn xem, quy tắc hay workflow hay role đổi từ lúc đó thì host từ chối và không ghi gì. Duyệt ghi một dòng kiểm toán loại `Refused` (nên bị từ chối khi khóa kiểm toán chưa dùng được). Đổi quy tắc, workflow hay role làm quy tắc mất hiệu lực (`void`); đặt lại như cũ thì hết; duyệt lại thì hết mọi loại. Hàng rào bật lên làm mọi quy tắc đã duyệt mất hiệu lực với lý do `fence`, một dòng kiểm toán cho mỗi quy tắc, giữ qua lần tắt hàng rào và khởi động lại, chỉ duyệt mới gỡ (cùng cách với monitor của V1-7). `column_rule.disable` rút lại việc duyệt: quy tắc về `waiting`, bật lại là một lần duyệt mới; `column_rule.disable` và `column_rule.delete` ghi dòng kiểm toán cùng loại dừng và không bao giờ bị khóa kiểm toán chặn, và để yên các lần chạy đang chạy.
- Chỉ một lần ghi trạng thái của Desktop đã chứng minh đưa một Việc của repo vào trạng thái của quy tắc mới kích hoạt: các lần chuyển kết thúc ở ba trạng thái đó và lần mở lại về Chưa giao. Tạo, nhập, sửa, chặn, nối, hủy, đóng, lần đóng từ điện thoại, lần ghi do quy tắc hay agent và thay đổi trên tracker không kích hoạt. Host đọc hàng trạng thái đã lưu (`decided_by = desktop`), không đọc lời của client. Lần chuyển không bao giờ chờ quy tắc và không bao giờ hỏng vì nó: lệnh chuyển trả ngay, một luồng riêng chạy quy tắc.
- Lần bắt đầu theo đúng thứ tự của monitor (nhìn hàng rào, mất hiệu lực, công tắc dừng, hàng rào và công tắc cho phép, số lần trong giờ, một lần chạy một lúc trong thư mục, khóa ghi kiểm toán, đọc lại lần cuối), qua `StartLink::Rule`: lần chạy mang `decided_by = rule:<id>` với `<id>` của quy tắc cột (không bao giờ trùng id của monitor), gốc của nó nối vào Việc trong cùng lệnh và dưới khóa bắt đầu, và hai phép kiểm (một dưới khóa trước khi tạo gốc, một trong giao dịch chèn) bảo đảm hai lần kích hoạt cùng lúc không cùng qua số lần trong giờ hay thư mục. Workflow và role dùng để dựng lần chạy phải băm đúng bằng phần đã duyệt. Số lần trong giờ đếm theo `rule:<id>` của riêng quy tắc đó.
- Chuyển ra rồi chuyển lại (Q29 = c): chuyển vào lần nữa chỉ chạy khi Việc không còn Lượt giao hay lần chạy nào đang chạy, dù do quy tắc hay do bạn giao tay. Lần chuyển sang Đang làm theo sau một lần giao tay không chạy thêm lần nào (dấu `given_rev` và `given_task` ở kho): lý do `given`, hết khi nối bị bỏ hoặc Lượt giao hay lần chạy đã giao bị hủy.
- Lần từ chối: Việc vẫn ở chỗ bạn chuyển, không xếp hàng, không chạy lại khi bật lại hay khi nguyên nhân hết. Host ghi một lý do cố định cho Việc (bảng `column_rule_refusals`, đi theo thẻ `ruleRefused`) trong khi Việc còn ở bản sửa của lần chuyển đó; lần chuyển kế hay lần bắt đầu sau xóa nó. Lý do là một trong: `void`, `not_approved`, `stopped`, `unfenced`, `hour_cap`, `given`, `item_busy`, `folder_busy`, `item_gate`, `audit_key`, `host_stopping`, `failed`; không bao giờ có chữ của Việc hay chỉ dẫn. Host sập hay đang tắt giữa lần ghi trạng thái và lần bắt đầu thì không bắt đầu, không xếp hàng, không để dòng nào.
- `cause`: các sự kiện `wfrun.started` và `item.linked` của lần bắt đầu do một lần chuyển gây ra mang `cause` bằng id của dòng `item.moved` (hay `item.reopened`) của lần chuyển đó; sự kiện từ chối mang cùng `cause`. Khi dòng của lần chuyển không ghi được, lần bắt đầu vẫn chạy và không có khóa `cause`. Các sự kiện sau trong lần chạy chỉ mang `corr` (id Việc).
- Công tắc dừng của V1-7 chặn lần bắt đầu của quy tắc cột (lý do `stopped`) và bật lại không bắt đầu gì. Lần chạy do quy tắc cột đã bắt đầu nối với Việc nên không bao giờ bị lần quét dừng kết thúc: nó dừng ở ranh giới giai đoạn và chạy tiếp sau khi bật lại. Danh sách những gì bị chặn nêu thêm "quy tắc cột" ở banner, hộp xác nhận và trang điện thoại.
- Kho: bước 32 thêm bảng `column_rules` (hàng duyệt, mã băm và nội dung đã duyệt, lần mất hiệu lực của hàng rào), bảng `column_rule_refusals` và hai cột `given_rev`, `given_task` của `work_items`, rồi nâng mức sàn lên 32: host biết 31 bước từ chối kho 32 bước và để nguyên; kho 31 bước mở được, không có quy tắc nào và mọi hàng cũ giữ nguyên. Bộ cột theo repo không nằm ở host (nằm trong tệp của Desktop), nên không có bảng hay lệnh nào của host nhắc tới cột.
- Chưa kiểm: lần chạy thật do quy tắc bắt đầu với Claude thật; thoát app hay host ngay sau lần chuyển trên máy thật (QA-1); hàng rào thật trên macOS và Linux và công tắc cho phép trên Windows (QA-3); Desktop bản cũ cạnh host mới có quy tắc đang bật (QA-5); điện thoại thật với PIN (QA-6). Chưa chạy trên máy Windows và Linux ngoài CI. Review bảo mật bắt buộc trước khi gộp.

- AC (mỗi dòng nêu tiêu chí của `docs/v1-8-column-rules-spec.md` mục 5 và test thật của nó):
  - AC1: bước 32 và mức sàn 32; host 31 bước từ chối kho 32 bước, host 32 bước mở kho 31 bước. Rust: `step_32_adds_the_column_rule_tables_and_the_give_columns_and_keeps_every_row_of_a_store_of_31_steps`, `a_host_of_31_steps_refuses_a_store_with_column_rules_and_this_host_opens_it`.
  - AC2, AC3: hình dạng trên dây, năng lực và vai của năm lệnh. Rust: `the_column_rule_commands_have_their_wire_shapes_and_refuse_a_field_they_do_not_know`, `every_command_has_a_role_and_the_read_only_ones_are_the_ones_the_spec_lists`, `the_proven_desktop_manages_column_rules_over_a_real_host`, `the_column_rule_forwards_need_the_cap_and_the_status_says_whether_it_is_listed`, `an_old_desktop_against_a_new_host_keeps_working`.
  - AC4: lưu bị từ chối `InvalidArgs` và không ghi gì; một quy tắc cho mỗi repo và trạng thái, tối đa 50. Rust: `a_save_refuses_each_bad_rule_with_invalid_args_and_stores_nothing`, `a_second_rule_for_a_place_and_a_51st_rule_are_refused`, `the_stored_body_holds_the_owners_choices_and_no_approval`.
  - AC3, AC5: chỉ Desktop đã được chấp nhận; duyệt đòi quyền, giới hạn thời gian hoặc chi phí và mã băm đã cho xem; khóa kiểm toán. Rust: `only_an_accepted_desktop_may_use_the_five_commands`, `an_approval_needs_permissions_a_time_or_cost_limit_and_the_hash_the_box_showed`, `a_rule_or_workflow_changed_after_the_box_read_it_cannot_be_approved_on_the_old_hash`, `an_approval_is_refused_while_the_audit_key_is_unusable_and_otherwise_writes_one_keyed_row`, `the_column_rule_kinds_are_decision_kinds_and_only_the_approval_is_not_stop_class`.
  - AC6: mỗi thay đổi của phần được duyệt làm quy tắc mất hiệu lực và đặt lại thì hết; Tắt và Xóa ghi dòng dừng; host dừng thì quy tắc hiện `stopped`. Rust: `each_change_of_what_an_approval_binds_voids_the_rule_and_putting_it_back_heals`, `disable_and_delete_write_stop_rows_even_with_the_key_locked`, `a_stopped_host_shows_an_approved_rule_as_stopped`, `the_list_filters_by_repo_and_shows_the_latest_refusal_under_its_rule`.
  - AC7: hàng rào làm quy tắc cột mất hiệu lực. Rust: `the_fence_void_takes_every_approved_column_rule_with_one_stop_row_each_and_only_an_approval_lifts_it`, `a_column_rule_is_voided_even_when_the_stop_row_cannot_be_written`, `sandbox_set_taking_the_fence_from_off_to_on_voids_an_approved_column_rule_and_only_an_approval_lifts_it`.
  - AC8: một lần chuyển của Desktop bắt đầu đúng một lần chạy nối với Việc. Rust: `a_desktop_move_into_the_status_of_an_armed_rule_starts_one_linked_run_that_knows_only_the_key`, `the_same_holds_for_chua_giao_after_a_reopen_and_for_cho_duyet_after_a_move_from_dang_lam`.
  - AC9: mỗi lần ghi khác không kích hoạt. Rust: `a_create_into_chua_giao_or_cho_xep_fires_nothing`, `an_edit_of_the_text_fires_nothing`, `a_block_fires_nothing`, `an_unblock_fires_nothing`, `a_link_fires_nothing`, `an_unlink_fires_nothing`, `a_cancel_by_the_desktop_fires_nothing`, `a_close_by_the_desktop_fires_nothing`, `a_move_of_a_viec_of_another_repo_fires_nothing`, `a_close_by_a_paired_phone_fires_nothing`, `a_move_replayed_with_a_stale_revision_is_refused_and_fires_nothing`, `the_fire_skips_a_row_decided_by_a_phone_or_a_rule_and_a_viec_that_moved_on_and_writes_nothing`.
  - AC11: lần chuyển theo sau một lần giao tay. Rust: `the_move_into_dang_lam_that_follows_a_give_with_a_workflow_starts_nothing_and_says_given`, `the_same_holds_after_a_give_without_a_workflow_whose_state_is_set_by_sql`, `a_give_that_was_unlinked_or_whose_lan_giao_was_cancelled_does_not_stop_the_rule`, `a_give_whose_run_was_cancelled_does_not_stop_the_rule`.
  - AC10, AC12, AC16: mỗi lý do từ chối một test, lần chuyển vẫn đứng. Rust: `a_rule_that_was_never_approved_refuses_not_approved`, `a_rule_void_by_its_own_change_its_workflow_or_the_fence_refuses_void`, `a_stopped_host_refuses_stopped_nothing_starts_at_the_rearm_and_a_later_move_fires`, `a_host_that_cannot_fence_and_is_not_allowed_refuses_unfenced`, `a_rule_that_used_its_runs_of_the_hour_refuses_hour_cap_and_counts_only_its_own`, `a_run_that_works_in_the_folder_refuses_folder_busy`, `an_edit_that_changed_the_repo_after_the_move_refuses_item_gate`, `an_unusable_audit_key_refuses_audit_key_and_makes_no_task`, `a_host_that_is_stopping_refuses_host_stopping_and_makes_no_task`.
  - AC27: ra rồi vào lại. Rust: `a_viec_moved_out_and_back_while_its_run_goes_starts_no_second_run_and_after_it_ends_starts_one`, `a_lan_giao_the_owner_gave_by_hand_and_still_going_also_stops_the_rule`.
  - AC14: `cause`. Rust: `when_the_log_cannot_write_the_move_the_start_still_happens_with_no_cause_key`, `append_id_gives_the_id_of_the_line_it_wrote`.
  - AC15, AC34: số lần trong giờ riêng của quy tắc, hai lần kích hoạt cùng lúc. Rust: `a_rule_that_used_its_runs_of_the_hour_refuses_hour_cap_and_counts_only_its_own`, `two_triggers_at_once_make_one_run_and_the_other_is_refused_hour_cap_whichever_came_first`.
  - AC35: cái chạy là cái đã duyệt. Rust: `a_start_whose_workflow_changed_after_the_approval_is_refused_void_before_anything_is_made`, `a_start_whose_workflow_and_roles_are_as_approved_goes_whatever_order_the_store_gives_the_roles`.
  - AC22: id. Rust: `a_column_rule_and_a_monitor_never_share_an_id`.
  - AC17: lần chạy của quy tắc cột không bị lần quét dừng kết thúc. Rust: `a_run_a_column_rule_made_is_not_ended_by_the_stop_waits_at_its_stage_boundary_and_goes_on_after_the_rearm`.
  - AC18: các phép quét có chủ đích. Rust: `the_column_trigger_has_one_caller_the_move_and_reads_only_the_desktops_row`, `a_start_that_names_a_viec_with_no_link_is_refused_for_every_other_caller`.
  - AC13: không chữ nào của Việc hay chỉ dẫn trong sự kiện, dòng kiểm toán hay lời lỗi của một lần kích hoạt: phép quét canary nằm trong test của AC8 (`a_desktop_move_into_the_status_of_an_armed_rule_starts_one_linked_run_that_knows_only_the_key`).
  - AC26, AC25: không có test mới. AC26 (quy tắc monitor không đổi: các test hash, mất hiệu lực và bắt đầu cũ của `monitors.rs` chạy không sửa) và AC25 (hai lệnh clippy trên ba chặng CI) kiểm bằng CI.

### FR-H13. Bản ghi định nghĩa agent (V2-1, IKE-336)

Spec: `docs/v2-agent-definitions-spec.md` mục 3, 4 (AC1 đến AC34 và AC36) và 12. `PROTO` vẫn là 1; không thêm mã lỗi. V2-1 chỉ có phía host: chưa có màn hình của Desktop và chưa có lần chạy nào bị giới hạn theo bản ghi (V2-2). Không bản phát hành nào chứa V2-1 mà thiếu V2-2 (`node scripts/release-steps.check.mjs`).

- Ba lệnh `agent_def.list`, `agent_def.save` và `agent_def.move`, đều `Need::Desktop` dưới năng lực `agent_defs`: kết nối chỉ có token, hook và mọi yêu cầu từ điện thoại nhận `Forbidden`. Host nêu năng lực này trong `hello`. Phiên bản cũ của bản ghi bị từ chối bằng `Exists`.
- Một bản ghi thuộc một Role: prompt hệ thống, runtime, trần quyền, ngân sách (ba trường host ép) và sáu trường chỉ lưu (không vào mã băm, không vào lần chạy). Năm trạng thái khai báo: Nháp, Đã cấu hình, Sẵn sàng, Tạm dừng, Chấm dứt. Mọi thay đổi runtime, trần hay ngân sách đưa agent đang Sẵn sàng về Tạm dừng trong cùng lần ghi. Chấm dứt là vĩnh viễn: bản ghi còn lại chỉ giữ giới hạn (làm bia), tối đa 32 bản ghi bia; Role mới mang id đó bị từ chối.
- Giới hạn: prompt 8192 byte, bốn văn bản 2048 byte, 16 luật, danh sách trần 32 từ mỗi từ 128 byte, bản ghi 12 KiB; CRLF thành LF trước khi kiểm và băm; mọi chuỗi bị kiểm dạng bí mật. Sự kiện và dòng kiểm toán mang mã, phiên bản, trạng thái và người quyết định (vân tay khóa), không mang chữ của bản ghi.
- Một đường băm duy nhất (`content_now`) cho luật monitor, luật cột và phép so khi bắt đầu; khóa `agents` chỉ có khi bản đồ không rỗng nên mọi mã băm cũ không đổi. Luật monitor giờ cũng so nội dung đã duyệt lúc bắt đầu (AC36, một lỗ có từ trước).
- Bước kho 33 (sàn 33), một chiều.

### FR-H14. Thi hành định nghĩa agent trên lần chạy (V2-2, IKE-338)

Spec: `docs/v2-agent-definitions-spec.md` mục 13 (AC37 đến AC77) và 14. `PROTO` vẫn là 1; không thêm mã lỗi. V2-2 vẫn chỉ có phía host: không có màn hình, không có người gọi ở Desktop (V2-6). Từ bước này bản ghi V2-1 không còn chỉ để lưu: V2-1 và V2-2 phát hành cùng nhau (`node scripts/release-steps.check.mjs`).

- Mỗi lần chạy của một Role có định nghĩa ghi mã và phiên bản định nghĩa lúc bắt đầu vào Execution (`agent_id`, `agent_version`, bước kho 34, sàn 34). Role không có bản ghi chạy đúng như trước (các literal của A0 giữ nguyên từng byte).
- Chỉ định nghĩa ở trạng thái Sẵn sàng mới bắt đầu được một lần chạy; Nháp, Đã cấu hình, Tạm dừng và Chấm dứt bị từ chối ở mọi đường bắt đầu (quy trình, luật monitor, luật cột, chạy tiếp, đề xuất qua API hay điện thoại, bước sửa lỗi, Lượt giao con). Một lần chạy được xét một lần lúc bắt đầu: Tạm dừng chỉ chặn lần chạy mới, các bước sau chạy tiếp với giới hạn lúc bắt đầu; Chấm dứt bị chặn khi còn lần chạy chưa xong.
- Quyền hiệu lực là phần hẹp nhất của trần định nghĩa, Grant và cài đặt của lần chạy; đòi rộng hơn thì bị từ chối cả lần chạy, không bao giờ tự cắt. Ba giới hạn ngân sách (lượt, chi phí, thời gian) vượt trần cũng từ chối cả lần chạy. So từng chữ đúng y hệt. Một Role có định nghĩa không nhận công cụ nào từ Grant của Lượt giao khi lần chạy không xin. Agent của repo không đưa vào được lệnh (inline) thì bị từ chối, và cặp `ceiling.model` với agent gắn bị từ chối.
- Luật monitor hay luật cột vượt trần của agent bị từ chối ngay lúc duyệt. Lý do hiện trên thẻ là một trong hai từ cố định (`agent_off`, `agent_ceiling`); chữ của trần chỉ nằm trong câu trả lời của lệnh Desktop duyệt hoặc lưu, không bao giờ ở sự kiện, dòng kiểm toán, log hay lỗi lưu.
- `monitor.rule_approve` nhận thêm `approvalHash` tùy chọn (năng lực `monitor_rule_hash` trong `hello`): Desktop cũ không gửi thì vẫn duyệt được, so nội dung lúc bắt đầu vẫn là chốt.
- `agent_def.list` trả thêm danh sách bản ghi không đọc được thay vì hỏng cả danh sách; bản nháp hỏng niêm phong về nháp trống.

### FR-H15. Bản ghi Đội và phòng ban (V2-3, IKE-339)

Spec: `docs/v2-agent-definitions-spec.md` mục 15 (AC78 đến AC114) và 16. `PROTO` vẫn là 1; không thêm mã lỗi. V2-3 chỉ có phía host: không có màn hình, không có người gọi ở Desktop (V2-6 đến V2-9). Bản ghi không cấp quyền nào và không bắt đầu lần chạy nào.

- Sáu lệnh dưới năng lực `teams`, chỉ Desktop đã chứng minh: `team.list`, `team.save`, `team.delete`, `department.list`, `department.save`, `department.delete`. Bước kho 35 thêm hai bảng và nâng sàn lên 35 (một chiều).
- Một Đội có tên (duy nhất), mô tả, trưởng nhóm, thành viên (mã định nghĩa agent), nhãn repo (mã repo 32 hex, không cấp quyền hay phạm vi) và phòng ban tùy chọn; một phòng ban có tên, mô tả, trưởng nhóm và nhãn repo. Trưởng nhóm của Đội phải là một thành viên; cả Đội và phòng ban đều bắt buộc có trưởng nhóm. Một agent được thuộc nhiều Đội.
- Chỉ agent ở trạng thái Sẵn sàng mới được thêm làm thành viên hoặc trưởng nhóm; host kiểm trong cùng giao dịch ghi, chỉ cho agent mới trong lần lưu. Thành viên cũ sau đó bị Tạm dừng hay Chấm dứt không chặn lần lưu nào và không bị host gỡ; danh sách hiện trạng thái từng thành viên. Xóa luôn được; tạm dừng hay chấm dứt một agent không bao giờ bị từ chối vì Đội.
- Trưởng nhóm chỉ đề xuất: không lệnh nào nhận trưởng nhóm làm người quyết định; một phép quét trong test giữ điều đó.
- Mỗi thay đổi ghi sự kiện (`team.saved`, `team.deleted`, `department.saved`, `department.deleted`) và một dòng kiểm toán loại đóng, chỉ mang mã, phiên bản và người quyết định, không bao giờ chữ của bản ghi.
- Lớp chuyển tiếp Tauri (`host_team_*`, `host_department_*`): trả `host_too_old` mà không gửi khung khi host không có năng lực `teams`.

### FR-H16. Cách dùng quy trình của phòng ban (V2-4, IKE-340)

Spec: `docs/v2-agent-definitions-spec.md` mục 17 (AC115 đến AC152) và 18. `PROTO` vẫn là 1; không thêm mã lỗi. V2-4 chỉ có phía host: không có màn hình, không có người gọi ở Desktop (V2-6 đến V2-9).

- Ba lệnh dưới năng lực `workflow_uses`, chỉ Desktop đã chứng minh: `workflow_use.list`, `workflow_use.save`, `workflow_use.delete`. Bước kho 36 thêm bảng cách dùng và ba cột trống trên lần chạy quy trình (mã cách dùng, phòng ban, Đội), nâng sàn lên 36 (một chiều).
- Một cách dùng nối một phòng ban với một quy trình: quy trình của ikeTerm (kèm các thư mục đã duyệt) hoặc quy trình riêng của một repo (chỉ là nhãn: mã repo và tên tệp). Host không bao giờ khởi chạy hay đọc quy trình của repo, và ikeTerm không bao giờ ghi vào `.claude/` của repo.
- Thư mục đã duyệt chỉ để thu hẹp: lưu đúng thư mục đã nhập (đường dẫn thật của nó, không nới ra cả repo); một lần chạy từ cách dùng bị từ chối nếu thư mục chạy hoặc bất kỳ thư mục cấp thêm nào nằm ngoài các thư mục đã duyệt (so từng thành phần đường dẫn, không theo mã repo, không theo liên kết đi ra ngoài). Không cấp thêm quyền hay thư mục nào.
- Chỉ người dùng Desktop đã chứng minh mới bắt đầu một lần chạy từ cách dùng, qua đường bắt đầu quy trình hiện có với một tham số tùy chọn; luật monitor, luật cột, điện thoại, trưởng nhóm và đường duyệt API không bắt đầu được. Lần chạy ghi mã cách dùng, phòng ban và Đội; xóa về sau không làm mất các mã đó.
- Không xóa được một phòng ban hoặc Đội mà một cách dùng đang nêu tên, và không chuyển được Đội sang phòng ban khác khi đã có cách dùng gắn nó.
- Mỗi thay đổi ghi sự kiện (`workflow_use.saved`, `workflow_use.deleted`) và một dòng kiểm toán loại đóng, chỉ mang mã, phiên bản, phòng ban và người quyết định, không bao giờ thư mục hay tên tệp.

### FR-H17. Người nhận có kiểu của Việc (V2-5, IKE-344)

Spec: `docs/v2-agent-definitions-spec.md` mục 19 (AC153 đến AC186) và 20. `PROTO` vẫn là 1; không thêm lệnh, không thêm mã lỗi. V2-5 chỉ có phía host: không có màn hình, không có người gọi ở Desktop (V2-7, V2-8).

- `item.create` và `item.edit` nhận thêm khóa tùy chọn `assigneeTarget` (loại `agent`, `team` hoặc `use`, kèm mã) dưới năng lực `item_assignee`, chỉ Desktop đã chứng minh. Bước kho 37 thêm hai cột trống trên Việc và nâng sàn lên 37 (một chiều).
- Khi mục là mới trong lần ghi: agent phải Sẵn sàng; Đội chỉ cần tồn tại; cách dùng phải tồn tại và, với quy trình của ikeTerm, quy trình đó còn. Kiểm và ghi trong cùng một giao dịch; mục giữ nguyên thì không bị kiểm lại.
- Host ghi chữ người nhận cũ bằng tên mục lúc giao, cắt ở 80 ký tự, để Desktop cũ vẫn đọc được; đổi tên về sau không sửa chữ này. Chữ gõ tay khác chữ đang lưu thì xóa phần có kiểu; chữ trùng thì giữ.
- Câu trả lời của Việc mang tình trạng hiện tại của mục (trạng thái agent, không còn bản ghi, quy trình không còn), tính lúc đọc, không lưu.
- Giao Việc không bắt đầu gì ở bất kỳ trạng thái nào và không cho mục quyền nào; không đường bắt đầu nào đọc người nhận.
- Không xóa được một Đội hoặc một cách dùng khi còn Việc giao cho nó, bất kể trạng thái của Việc.
- Không thêm loại sự kiện; `item.edited` chỉ nêu tên trường; đổi người nhận bằng tay không ghi dòng kiểm toán.
- `item.edit` nhận thêm khóa tùy chọn `card` dưới năng lực `bot.cards` (V6-2, FR-P9): bảy trường của Việc như thẻ đang hiện. Host so trong giao dịch ghi, khác thì trả `changed`; khớp thì đổi người nhận, bỏ các Lượt giao đang chờ chỗ của Việc và ghi dòng kiểm toán `bot_card.approved`. Không có bước kho mới.
- `bot.cancel` dưới năng lực `bot.cancel` (V6-3, FR-P9): nhận loại (`task`, `execution`, `place`, `plan`, `run`), id và thứ thẻ đang hiện là còn chạy hoặc đang chờ (`shown`). Chỉ Desktop đã chứng minh khóa gửi được. Host so, dừng và ghi dòng kiểm toán `bot_card.approved` (kết cục `cancel`) trong một giao dịch: không còn gì để dừng thì trả `ended`, thứ khác đang chạy thì trả `changed` và không dừng gì, lỗi trước khi ghi thì trả `not_stopped`. Là lệnh dừng nên "Dừng việc tự chạy" và kho khóa không dùng được đều không chặn. `task.get` trả thêm `item` (id của Việc) cho Desktop đã chứng minh khóa. Không có bước kho mới.
- Lớp chuyển tiếp Tauri (`host_item_create`, `host_item_edit`): trả `host_too_old` mà không gửi khung khi yêu cầu có `assigneeTarget` mà host không có năng lực `item_assignee`.

### FR-H18. Ngôn ngữ của host (IKE-368)

- Mỗi host có một ngôn ngữ: ngôn ngữ mà Desktop đã chứng minh nói sau cùng bằng `language.set` (`vi` hoặc `en`). Host giữ nó trong tệp `host.lang` qua các lần khởi động. Thư mục chưa từng nghe ngôn ngữ nào thì là tiếng Việt.
- App nói khi nối xong và mỗi lần đổi ngôn ngữ, và chỉ sau khi giao diện đã cho biết ngôn ngữ. Host không có năng lực `language` thì không nhận lệnh này.
- Chữ đã lưu giữ ngôn ngữ lúc ghi. Bot điện thoại và `stop-automatic` theo ngôn ngữ của host.
- Chi tiết và quyết định: `docs/host-language-spec.md`.
- AC:
  - Host nói theo ngôn ngữ sau cùng, cả host từ xa và sau khi nối lại. Rust: `each_host_of_a_desktop_speaks_the_language_its_page_said_last`.
  - Host khởi động lại thì giữ ngôn ngữ; ngôn ngữ lạ bị từ chối. Rust: `a_host_keeps_the_language_it_was_told_over_a_restart_and_takes_only_one_it_has`.
  - Chỉ Desktop đã chứng minh được đổi. Rust: `only_the_proven_desktop_says_the_language`.
  - Host cũ không nhận lệnh mới. Rust: `a_host_without_the_capability_hears_no_language_and_still_takes_input`.
  - `stop-automatic` nói ngôn ngữ của thư mục. Rust: `stop_automatic_of_both_programs_speaks_the_language_its_folder_was_told`.

### FR-H19. Agent đang chạy gì, và các cờ của host (V3-2, IKE-351, IKE-349)

Spec: `docs/v3-home-operations-spec.md` mục 4B (AC41 đến AC67). `PROTO` vẫn là 1; không thêm bước kho. V3-2 chỉ có phía host và lớp chuyển tiếp: màn hình dùng nó là V3-3 và V3-2b.

- Lệnh chỉ đọc `agent.activity` dưới năng lực `agent_activity`, chỉ Desktop đã chứng minh, chỉ host của máy này. Mỗi bản định nghĩa agent có một mục: đang làm gì, các lần chạy chưa xong (kèm mã Task và mã lần chạy quy trình) và kết quả của lần chạy kết thúc gần nhất.
- Kết quả gần nhất chỉ tìm trong 500 lần chạy mới nhất của host. Không có kết quả nghĩa là "không biết", không phải "chưa từng chạy".
- Trạng thái mà host không hiểu làm agent đó thành không đọc được, không bao giờ thành rảnh. Không đọc được kho thì trả lỗi, không trả danh sách trống.
- Câu trả lời không chứa tiêu đề, prompt, kết quả, lời báo lỗi, ghi chú, thư mục hay chi phí. Đọc không ghi gì.
- `host_status` có thêm bốn cờ `teams`, `workflowUses`, `itemAssignee`, `agentActivity`: trống khi chưa có host, còn lại theo năng lực host nêu.
- Lệnh Tauri `repo_id_of_folder` cho mã repo của một thư mục trên máy này, không hỏi host. Đường dẫn không hợp lệ, ở máy khác hoặc ngoài mọi repo thì không có mã và không nêu lý do.

### FR-H20. Giới hạn số lần chạy cùng lúc (V3-4, IKE-379)

Spec: `docs/v3-home-operations-spec.md` mục 4D (AC99 đến AC135). `PROTO` vẫn là 1; bước kho 38 và 39 đều nâng sàn. Màn hình là V3-5 (IKE-381, mục 4E): ô giới hạn trong Cài đặt, lệnh chờ trên Trang chủ (luồng H9) và trong cách xem Task (luồng L8), hộp Giao (luồng T19), Dòng thời gian (luồng L1).

- Mặc định không có giới hạn: mọi lần chạy bắt đầu như trước.
- `place.limit` đặt giới hạn từ 1 đến 64 cho một host, hoặc bỏ giới hạn. Giới hạn còn nguyên khi host khởi động lại. Giá trị khác trả `invalid_args`.
- Giới hạn tính mọi lần chạy headless đang đi: của người dùng, của Plan, của quy trình và của Task con. Terminal và lần chạy tương tác không tính và không chờ. Đặt giới hạn thấp hơn số đang chạy không dừng gì.
- Bước của Plan hay của quy trình chưa có chỗ thì ở nguyên trạng thái chờ, không có lần chạy và không báo lỗi. Có chỗ trống thì bước xin trước chạy trước. Bước mà lần chạy hay Plan của nó chưa đọc được thì tạm nhường, vẫn giữ lượt. Mỗi Plan và mỗi lần chạy quy trình có tối đa một bước đứng trong hàng.
- Lệnh chạy của người dùng khi hết chỗ bị từ chối bằng `exists` và câu "host đang chạy đủ {n} lần chạy"; Task không đổi. Nếu lệnh có `canWait` thì host giữ nó thành lệnh chờ và trả `waiting` thay cho lần chạy. Lệnh có prompt riêng, biến môi trường hoặc tài khoản thì không chờ được. Task con được duyệt khi hết chỗ thì đề xuất trở lại chờ duyệt.
- Lệnh chờ còn nguyên khi host khởi động lại và chạy tối đa một lần. Mỗi Task có tối đa một lệnh chờ, mỗi host tối đa 100. Kho không giữ prompt, biến môi trường hay tài khoản của lệnh chờ.
- Tới lượt, host kiểm lại mọi thứ như một lệnh mới. Lệnh chờ bị bỏ khi: Task hay Việc không còn chạy được, người nhận Việc đã đổi, thư mục đã đổi, đã quá 24 giờ, cổng duyệt không cho, hoặc lệnh được xin khi có hàng rào mà máy không còn hàng rào. Lý do có thể tự hết, như một lần đọc hàng rào trên Linux bị lỗi, thì lệnh giữ lượt, nhường chỗ cho lệnh sau và được thử lại sau 60 giây.
- `place.cancel` bỏ một lệnh chờ, Task không đổi; lệnh không còn chờ trả `not_found`. Hủy Task cũng bỏ lệnh chờ của nó.
- Nút dừng khẩn bỏ mọi lệnh chờ; bật lại không chạy lệnh nào có từ trước khi dừng. Nút dừng khẩn cũng làm bước đang chờ kết thúc như bước chưa chạy của lần chạy đó hôm nay; không gì bắt đầu sau khi dừng.
- `place.list` trả giới hạn, số đang chạy, những gì đang chờ và các lệnh chờ bị bỏ trong 24 giờ kèm lý do (tối đa 200), chỉ bằng mã và giờ xin; không có tiêu đề, prompt hay thư mục.
- Cả ba lệnh chỉ dành cho Desktop đã chứng minh, năng lực `places`. Đổi giới hạn được ghi sự kiện `place.limit` kèm dấu vân tay khóa của Desktop đã đổi. Lệnh chờ được ghi `place.asked` khi vào hàng và `place.removed` kèm lý do khi bị bỏ, gắn với Việc của nó.

### FR-H21. Bản ghi hội thoại của lần chạy (V3-6, IKE-386)

Spec: `docs/v3-home-operations-spec.md` mục 4F (AC166 đến AC202) và 4G (AC203 đến AC234). `PROTO` vẫn là 1; bước kho 40 chỉ thêm bảng và không nâng sàn. Mặc định bật. Đọc bản ghi: luồng L9 của Agents. Công tắc và thông báo một lần: dưới đây.

- Mọi lần chạy headless được lưu: Task, Giao, bước Plan và đề xuất Plan, bước quy trình và lượt sửa, việc con đã duyệt. Terminal, lần chạy tương tác và bot thì không.
- Bản ghi có lời của agent, từng lệnh gọi công cụ kèm đầu vào, kết quả (dài hơn 4 KiB thì chỉ giữ 2 KiB đầu và 2 KiB cuối), công cụ bị từ chối và cách lần chạy kết thúc. Không có lời nhắc, suy nghĩ của agent hay hình ảnh. Mỗi bản ghi tối đa 1 MiB, nằm trên máy của host đã chạy.
- Mọi chữ qua bộ lọc bí mật trước khi chạm đĩa. Không đọc được các giá trị bí mật đã lưu thì lần chạy đó không có bản ghi (`secrets_unread`), và lần chạy vẫn đi tiếp.
- Việc lưu nằm trên luồng riêng: lần chạy không chờ khóa, đĩa hay kho khóa. Nói quá nhanh thì tin bị bỏ và bản ghi đánh dấu chỗ thiếu. Host dừng chờ bản ghi tối đa 3 giây.
- Bản ghi không phải bằng chứng: lần chạy không có hàng rào có thể sửa hoặc xóa bản ghi của chính nó. Hộp thoại đọc bản ghi luôn nói điều này.
- Công tắc "Lưu bản ghi lần chạy" nằm trong thẻ "Sandbox và Desktop", theo host đang chọn. Trước câu trả lời đầu tiên không có công tắc, để không hiện một giá trị đoán. Tắt thì hỏi trước; Enter, Esc và "Không" không gửi gì. Host chưa chắc đã xóa hết thì nói vậy và có "Xóa lại". Test: `e2e/run-record.spec.ts` (AC223 đến AC229).
- Lần đầu host của máy này trả lời là có lưu, app hiện một thông báo với "Mở Cài đặt" và "Đã hiểu"; bấm một trong hai, hoặc đã tự gạt công tắc, thì không hiện nữa (AC230).

- `transcript.get` đọc bản ghi của một lần chạy headless theo từng trang, mỗi trang nằm trong giới hạn một khung tin. Lần chạy không có bản ghi thì trả lý do bằng mã: `not_headless`, `older`, `off`, `runtime`, `secrets_unread`, `write_failed` hoặc `removed`. Mã không có thật trả `not_found`.
- `transcript.keep` đọc hoặc đổi công tắc lưu bản ghi của một host; mặc định bật. Tắt thì mọi bản ghi đã lưu bị xóa. Câu trả lời đến trong khoảng 2 giây; `left` có mặt khi chưa chắc mọi file đã mất, và tắt lần nữa là cách thử lại. Mỗi lần đổi ghi sự kiện `transcripts.set` kèm Desktop đã đổi.
- Bản ghi bị dọn sau 30 ngày kể từ khi lần chạy kết thúc, khi tổng quá 200 MiB (cũ nhất trước), khi lần chạy quy trình của nó bị xóa, và khi host khởi động mà không còn dòng nào giữ nó. Bản ghi của lần chạy đang đi thì ở lại. Đọc kho bị lỗi thì lượt dọn dừng và không xóa gì.
- Cả hai lệnh chỉ dành cho Desktop đã chứng minh, năng lực `transcripts`, và tới được host ở máy khác. Host cũ trả `host_too_old`, không gửi khung nào. Cờ `transcripts` của `host_status` cho biết host có năng lực này không.
- Thư mục `transcripts` nằm trong danh sách cấm của hàng rào: lần chạy không đọc, không sửa được.
- Host nhớ tên (không nhớ giá trị) của các token và bí mật webhook đã lưu, để bộ lọc biết phải tìm gì. Tên được ghi trước khi lưu token; tên mới không ghi được thì lần lưu bị từ chối, còn thay token đã có tên thì không phụ thuộc bảng này.

### FR-H22. Danh sách lệnh kiểm tra của repo và việc duyệt (V4-1, IKE-411)

Spec: `docs/v4-quality-gates-spec.md` mục 6 (AC1 đến AC10) và mục 11. Bản này lưu danh sách và việc duyệt; từ V4-2 host chạy được lệnh kiểm tra (xem mục 10 của spec). Thẻ nói "Đã duyệt." và, khi host chưa chạy được kiểm tra, câu "Host này chưa chạy được kiểm tra. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới."

- **Thẻ "Kiểm tra"** ở Cài đặt, mục Worktree, cho một repo trên một máy. Mỗi kiểm tra có tên, lệnh, thời gian tối đa theo phút (mặc định 10) và công tắc "Bắt buộc" (mặc định bật); thứ tự đổi được. Thêm một "Lệnh chuẩn bị" tùy chọn. Tối đa 10 kiểm tra một danh sách, 100 danh sách một host; tên 1 đến 40 ký tự, không trùng nhau dù khác hoa thường; lệnh 1 đến 1000 byte; thời gian 1 đến 60 phút; lệnh chuẩn bị cần ít nhất một kiểm tra.
- Repo trên máy này chưa có danh sách thì thẻ điền sẵn lệnh cài đặt và lệnh test mà app tự đoán, dưới dạng chưa lưu. Repo trên host khác không có gợi ý: bạn nhập đường dẫn repo trên host đó, hoặc chọn repo đã có danh sách.
- **Lưu và duyệt là một việc**, không có bản nháp trên host. Câu hỏi nêu đường dẫn repo và từng lệnh đúng như sẽ chạy, kể cả lệnh chuẩn bị (giới hạn cố định 10 phút); chỉ nút xác nhận mới gửi. Máy không rào được thì thẻ và câu hỏi nói "Máy này không rào được lệnh kiểm tra: mã trong thư mục sẽ chạy với toàn quyền của bạn."
- Sửa trên màn hình chỉ có hiệu lực sau một lần "Lưu và duyệt" mới. Trước đó thẻ ghi "Chưa lưu", bản đã duyệt giữ nguyên, "Bỏ thay đổi" trả lại bản đó, và rời thẻ thì app hỏi trước.
- Danh sách thuộc thư mục chính của repo. Host chỉ lưu vào đúng đường dẫn câu hỏi đã nêu; đường dẫn đó không còn là repo thì từ chối. Sau một lần từ chối hay một lần bỏ danh sách, thẻ đọc lại và lấy đường dẫn host trả về: câu hỏi sau nêu đường dẫn đó. Đường dẫn cũ còn danh sách thì host vẫn trả đường dẫn cũ. Bị từ chối thì những hàng đã gõ được giữ; bỏ danh sách xong thì thẻ hiện danh sách của repo mới nếu có. Thư mục không nằm trong repo git và không có danh sách nào được lưu thì thẻ nói "Thư mục này không nằm trong repo git, nên chưa đặt được kiểm tra." thay cho cả biểu mẫu; vẫn chọn được repo khác hoặc nhập đường dẫn khác. Không file nào trong repo hay worktree thêm, sửa hay bỏ được một kiểm tra. Việc áp danh sách cho worktree của repo thuộc V4-2.
- **Lệnh được tách thành đối số một lần, lúc lưu**, không qua shell. Host từ chối: nối hoặc chuyển hướng ngoài dấu nháy, đặt biến ở trước, dấu nháy không đóng, dấu `\` ngay trước dấu nháy hoặc dấu cách, ký tự ẩn trong tên hoặc lệnh, và lệnh có khóa hay mật khẩu (chỉ nêu vị trí). Không đọc được các khóa đã lưu hoặc không xem được hàng rào thì không duyệt. Khi cách host rào lệnh đã khác với câu hỏi, app đọc lại và hỏi lại. Lần từ chối không ghi gì, và màn hình giữ những gì bạn đã gõ. Lần lưu không có câu trả lời thì app đọc lại danh sách trước khi nói gì.
- **Cần duyệt lại** có hai lý do, gỡ bằng một lần duyệt mới:
  - Hàng rào: host trước không rào được, nay rào được ("Host này giờ rào được lệnh kiểm tra. Xem lại danh sách rồi duyệt lại."). Nếu host chưa kịp ghi lại lần đổi này thì dấu cũng hết khi máy lại không rào được.
  - Đã đổi: hàng đã lưu khác bản đã duyệt hoặc không đọc được, hay thư mục repo đã được tạo lại ("Danh sách hoặc thư mục repo đã đổi từ lúc duyệt. Xem lại rồi duyệt lại.").
  - Host mất khả năng rào thì việc duyệt giữ nguyên. Thư mục không còn thì danh sách vẫn được liệt kê và bỏ được.
- **Bỏ danh sách:** xóa hết kiểm tra và lệnh chuẩn bị rồi bấm "Bỏ danh sách" và xác nhận. Chỉ đường dẫn đã lưu được tìm. Việc bỏ không chờ hàng rào, khóa đã lưu hay khóa kiểm toán.
- Hai lệnh `check.list` và `check.save` là `Need::Desktop`, kể cả lệnh đọc, và tới được host ở máy khác; mỗi host giữ danh sách của chính nó. Năng lực `checks`; `host_status` trả `checks`, `null` khi chưa có host. Host cũ: không khung nào được gửi và thẻ nói "Host này chưa chạy được kiểm tra. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới." Host chưa sẵn sàng thì thẻ nói "Host chưa sẵn sàng.", không gọi nó là host cũ.
- Lần duyệt, lần bỏ và lần mất hiệu lực vì hàng rào ghi dòng kiểm toán; lần duyệt bị từ chối khi khóa kiểm toán chưa dùng được. Sự kiện và dòng kiểm toán không chứa lệnh, tên kiểm tra hay đường dẫn.
- Kho: bước 41 thêm bảng `check_lists` và nâng mức sàn lên 41.
- Chưa kiểm: app thật; host thật ở máy khác; thời điểm tạo thư mục trên Windows khi một thư mục được tạo lại cùng tên (vòng QA V4-7).

**Điều trang Việc và Task view cần từ host (V4-3, IKE-428; phía host là V4-2, IKE-412, R5 đến R7, chưa làm).** Trang dùng những thứ sau; spec là `docs/v4-quality-gates-spec.md` mục 10.7. Màn hình của nó là FR-AH2 trong FRD Agents view. Chưa có test Rust nào: chúng đến cùng R5 và R7.

- Năng lực `checks.run`, riêng với `checks` (host đã gửi `checks` từ V4-1 mà không chạy gì). Host chỉ liệt kê nó khi bộ chạy thật sự chạy được (R5, R6 và R7 đều xong). `host_status` thêm `checksRun`: `null` khi chưa có host, `false` khi host liệt kê `checks` mà không có `checks.run`, `true` khi có. Trường và năng lực vào `main` trong một commit, vì chỉ có trường thì host mới bị trang coi là cũ. Cờ chỉ nói về host của máy này; với host khác, lệnh chạy trả `host_too_old` mà không gửi khung nào, và lệnh `check.list` trả thêm `canRun`.
- Ba lệnh `check.run`, `check.stop` và `check.results` (Tauri: `host_check_run`, `host_check_stop`, `host_check_results`), cùng vai và cùng đường chuyển tiếp như `check.list` và `check.save`. `check.results {folder}` trả, cho mỗi kiểm tra của danh sách theo thứ tự của nó, hàng mới nhất (`state`, `stale`, `waitsFor`, `message`, `exitCode`, `output`, `outputBytes`, `outputKept` và các trường khác của `CheckRun`), hàng của lệnh chuẩn bị, `folderGone` khi thư mục không còn và `unmeasured` khi không đo được nội dung. `check.run` không có `names` là chạy mọi kiểm tra, `names: [""]` là chạy lại lệnh chuẩn bị, và trả ngay các hàng đang chờ. `check.stop {id}` nhận `id` của mọi hàng, kể cả lệnh chuẩn bị: hàng đang chờ thành `stopped` ngay, hàng đang chạy thành `stopped` khi các tiến trình đã mất, hàng đã xong giữ nguyên, `id` lạ trả `not_found`.
- Sự kiện đẩy `Event::Checks {folder}` (trang nhận là `checks-changed {hostId, folder}`) khi một hàng được tạo, đổi trạng thái hoặc đổi `waitsFor`; chỉ tới kết nối đã hỏi `check.results` của thư mục đó; không mang trạng thái hay chữ. `folder` là đúng chữ mà trang đã hỏi, từng byte, không phải đường dẫn đã giải; hai cách viết của một thư mục cho hai sự kiện.
- `message` của hàng bị từ chối hoặc không khởi động được do host viết, bằng ngôn ngữ của Desktop đó, và trang chỉ hiện nó như chữ thường; trang không tự viết câu từ `reason`. Một lần mở thư mục đã xóa vẫn trả kết quả cuối.

- AC (mỗi dòng nêu tiêu chí của spec và test của nó):
  - AC1: danh sách trên màn hình, cho máy này và host khác. `e2e: AC1, AC7: the stored list is shown as approved, and every edit of it reads unsaved until discarded`, `e2e: AC1, AC2: a remote host has its own list, with no suggestion, and is saved to by its id`, `e2e: AC1: the card reads in English`.
  - AC2, AC3: gợi ý và câu hỏi duyệt. `e2e: AC2, AC3: guessed commands are unsaved rows, and only the yes of the question sends exactly what it showed, in its order`, `e2e: AC3: on a host that cannot fence the question says so, and a hostile name and command are only text`.
  - AC4: tách lệnh, giới hạn, khóa trong lệnh. Rust: `a_command_is_split_into_words_once_and_signs_outside_quotes_are_refused`, `each_bad_list_is_refused_with_its_sentence_and_nothing_is_stored`, `a_command_with_a_secret_is_refused_by_its_place_only`, `saved_keys_that_cannot_be_read_refuse_a_save_and_let_a_removal_pass`.
  - AC5: Rust: `no_file_in_the_repo_changes_its_list`, `the_exact_stored_path_comes_before_the_repo_the_folder_is_in_now`, `a_save_from_a_worktree_takes_the_path_the_list_gives`.
  - AC6: chỉ Desktop đã được chấp nhận. Rust: `only_an_accepted_desktop_may_read_or_save_the_lists`, `every_command_has_a_role_and_the_read_only_ones_are_the_ones_the_spec_lists`.
  - AC7: một lần lưu là một lần duyệt. Rust: `a_save_stores_the_words_of_each_command_and_approves_the_list_with_one_keyed_row`, `the_check_list_kinds_are_decision_kinds_and_only_the_approval_is_not_stop_class`. `e2e: 11.3: a refusal keeps what was typed, and a changed fence reads the list again and asks again`, `e2e: 11.3: a save shows that it works, and one with no answer reads the list again`.
  - AC8: phần thư mục đã duyệt; phần worktree kiểm cùng V4-2.
  - AC9: mất hiệu lực. Rust: `a_fence_that_comes_on_voids_a_list_with_the_monitors_and_the_column_rules`, `a_list_approved_without_a_fence_after_one_probe_is_void_where_the_host_now_fences`, `a_host_that_stops_fencing_leaves_the_approval_as_it_is`, `a_changed_row_reads_void_and_one_that_cannot_be_read_does_not_hide_the_others`, `a_folder_made_again_reads_changed_and_a_folder_that_is_gone_is_still_listed_and_removed`. `e2e: AC9: a void approval reads as to be approved again, and can be without an edit`, `e2e: 11.4: a list that changed outside the app says so, and gets no suggestion even when it holds no check`.
  - AC10: host cũ và host chưa sẵn sàng. Rust: `the_check_forwards_reach_a_host_with_the_cap_and_send_nothing_to_an_older_one`. `e2e: AC10: an older host is named as such, and nothing can be saved to it`, `e2e: 11.5: a host that is not ready is not called an older one`, `e2e: AC10: a host that keeps the list and cannot run it says so after Đã duyệt`.
  - Mục 10.7, 10.8 (V4-2, phía trang): hàng không có mạng và cổng `localPorts`. `e2e: 10.7: a command that ran with no way to the network says so on its row, and its state stays`, `e2e: 10.7: no way to the network reads in English`, `e2e: 10.7: typed ports are sent sorted, the question names them by check, and a check with none sends no key`, `e2e: 10.7: ports the host would refuse are said under the check, and nothing can be saved`, `e2e: 10.8: a host that cannot run checks is not offered ports`, `e2e: 10.8: ports sent to a host that turned older read as an older host`, `e2e: 10.7: the ports read in English`.
  - Thư mục ngoài git và đường dẫn mới của repo: `e2e: 11.3: a folder outside git reads so in place of the form, and another repo can still be picked`, `e2e: 11.3: a remote host's typed path outside git reads so in place of the form, and another path can still be typed`, `e2e: 11.3: a folder that became another repo refuses the save; with the list gone the question names the new path and the typed rows are kept`. Sau khi bỏ danh sách: `e2e/checks.spec.ts`.
  - Bỏ danh sách: Rust: `a_list_goes_when_the_fence_and_the_audit_cannot_be_asked_and_says_that_no_row_was_written`. `e2e: 11.3: deleting every check and the preparing command removes the list, after the question`.
  - Hình dạng trên dây và kho: Rust: `the_check_list_commands_have_their_wire_shapes_and_refuse_a_field_they_do_not_know`, `step_41_adds_the_check_lists_and_raises_the_floor`, `two_saves_of_new_lists_at_one_under_the_limit_leave_the_limit`, `a_fence_that_cannot_be_looked_at_or_has_changed_and_a_locked_audit_key_save_nothing`.

### FR-H23. Tự thử lại một bước hỏng (V5-7, IKE-506)

Spec: `docs/v5-run-canvas-spec.md` mục 17 (AC39 đến AC52, AC64, AC70 đến AC73; mục 17.13 nói cái gì đã làm và cái gì để sau). `PROTO` vẫn là 1; bước kho 45 nâng sàn lên 45. **Chỉ macOS** (Windows và Linux: IKE-508). Màn hình: FR-AH3 trong FRD Agents view, và mục "Khi bước hỏng" của hướng dẫn.

- **Chính sách `retry`** `{extra, wait}` nằm trên bước agent của quy trình dạng đồ thị: `extra` từ 1 đến 3 lần nữa, `wait` từ 0 đến 600 giây. Không có chính sách thì chạy như trước. Chỉ `workflow.put` lưu được chính sách; `workflow.save`, `workflow.import` và `framework.import` không mang nó. Host từ chối khi lưu và khi bắt đầu hay chạy tiếp (bản ghi bị đổi dưới chân host cũng vậy): giá trị ngoài giới hạn (câu nêu giới hạn), giai đoạn chờ người, chuỗi giai đoạn, nút không phải agent (nút kiểm tra: "Kiểm tra không tự thử lại: bấm \"Chạy lại\"."), fixer và quy trình quá 200 nút.
- **Năng lực `retries`** và cờ `retries` của `HostWorkflow`: host chỉ nêu khi adapter xác nhận được rằng mọi thứ do lần chạy trước mở ra đã dừng. Host không nêu thì lệnh `workflow.put` mang chính sách bị từ chối với câu "Máy này không xác nhận được chương trình cũ đã dừng nên không tự thử lại được.", và quy trình đã lưu có chính sách thì chạy bước đó như không có.
- **Bước nào được thử lại:** lần chạy mới nhất của Task hỏng vì agent báo lỗi hay kết thúc không có câu trả lời. Không thử lại: hủy, chạm giới hạn của chính nó (lượt, tiền, thời gian) hay hết hạn đăng nhập, câu trả lời không khớp, cổng bị từ chối, còn blocker, hoặc lần bắt đầu bị host hay adapter từ chối (không có gì chạy). Lần chạy mà người dùng đã bấm dừng cũng không thử lại, dù nó kết thúc là `failed`.
- **Chờ.** Bước giữ trạng thái `running`, thêm hàng `wf_run_steps.retry_wait` (lần chạy sắp tới, lý do, giờ sớm nhất): chỉ năm điều đó, không prompt, biến hay account. Bước chờ không giữ chỗ của giới hạn lần chạy cùng lúc (FR-H20) và không đếm vào số đang chạy, nên lần chạy khác bắt đầu được; tới giờ mà chưa có chỗ thì nó xếp hàng. Đồng hồ nằm trong bộ nhớ của host: đổi giờ máy trong lúc chờ không đổi gì, và host rảnh không tự tắt khi còn bước đang chờ. Mọi trạng thái khác của bước xóa hàng chờ, nên hủy, dừng và bỏ qua đều xóa nó.
- **Trước mỗi lần thử lại** host phải xác nhận mọi thứ do lần chạy trước mở ra (agent và mọi chương trình nó mở) đã dừng; xác nhận ghi trên lần chạy (`executions.gone`). Chương trình agent đã giao cho thứ chạy sẵn (máy chủ build, tmux, dịch vụ) không tính. Không xác nhận được trong 60 giây sau giờ hẹn thì không thử lại: bước báo "Hỏng" với "Không chắc lần trước đã dừng hẳn: không tự thử lại." hoặc, khi còn một chương trình chạy nền do ikeTerm mở, với câu nêu số tiến trình của nó, và lần chạy hỏng; bấm "Chạy tiếp".
- **Rào.** Lần thử lại không bao giờ ít rào hơn lần trước: lần trước có rào hay không rõ mà nay không rào được thì không thử lại ("Lần trước chạy có rào mà giờ không rào được: không tự thử lại."); lần trước không rào mà nay không rào được thì chỉ lần chạy do người bấm, hoặc khi công tắc cho phép đang bật, mới đi tiếp ("Máy này không rào được: không tự thử lại.").
- **Lần thử lại là một lần chạy mới** (lần thứ n+1) của đúng Task đó, cùng thư mục, cùng prompt, cùng người quyết của lần chạy. Host không đặt lại, dọn hay cất thư mục; agent được báo, trong `append_system_prompt` chứ không trong prompt hiện ra ở màn hình, một câu cố định rằng lần trước có thể đã đổi tệp hay gửi gì đó ra ngoài. Lý do hỏng của lần trước không được chuyển đi. Mỗi lần thử lại ghi một dòng kiểm toán `wfrun.retried`, không có chữ nào của agent.
- **Hai giới hạn**, đếm từ kho: `extra` cho bước trong một vòng, và 10 lần tự thử lại cho cả lần chạy, kể cả những lần đang chờ; hết thì bước báo "Hỏng" với "Đã hết 10 lần tự thử lại của lần chạy này.". Vòng sửa mới đếm lại từ đầu. "Chạy tiếp" cho bước `extra` lần thử mới nhưng **không trả lại 10**; số lần hiện ra vẫn đi tiếp, không về 1 (xem AC50 của spec).
- **Bước hỏng hẳn thì các bước cùng giai đoạn đang chờ cũng hết chờ** ("Không thử lại nữa: một bước khác của giai đoạn đã hỏng."). Hủy lần chạy hoặc hủy Task của bước đang chờ thì không lần thử nào bắt đầu: bước đọc là "Hỏng", hàng chờ bị xóa. Nút dừng khẩn kết thúc lần chạy không do người bấm, cùng hàng chờ của nó, như mọi lần chạy tự động khác.
- **Sau khi host khởi động lại: chưa tự đi tiếp.** Lần chạy có bước đang chờ hay bước mất liên lạc kết thúc là "the host restarted" như trước và bạn bấm "Chạy tiếp". Phần tự đi tiếp (spec mục 17.7, AC48, AC63) làm sau, cùng cột `wf_runs.restarted` đã có trong kho nhưng chưa ai ghi.
- **Nhập Framework:** `framework.import` trả thêm `left` (mã các quy trình có chính sách mà lần nhập không lấy, vì chỉ `workflow.put` lưu chính sách); bỏ khỏi JSON khi rỗng, nên client cũ đọc như trước. `roles` và `workflows` chỉ đếm phần đã lấy.
- **Thẻ duyệt nói chi phí.** Thẻ của một lần chạy do bot đề xuất (Discord và trang điện thoại) có, dưới dòng nói về rào, câu "Có bước tự thử lại: một lần chạy có thể tốn gấp tới {n} lần." (n là `extra` lớn nhất của một bước, cộng 1), hoặc "Chưa biết quy trình có bước tự thử lại hay không." khi host không đọc được quy trình; quy trình không có chính sách thì không có dòng. Quy tắc monitor và quy tắc cột nói câu đó ở màn hình (FR-AH3).
- **Kho:** bước 45 thêm `executions.retry`, `executions.gone`, `wf_run_steps.retry_wait`, `wf_runs.restarted` và nâng sàn lên 45. Host chỉ biết 44 bước từ chối mở kho với câu "host.db is version 45, newer than this host knows (44): …".
- **Chưa làm:** tự đi tiếp sau khi host khởi động lại; thử lại trên Windows và Linux (IKE-508); trần tiền cho cả lần chạy (V9). Chưa kiểm: thử lại với Claude thật ngoài lần thử một lần trên macOS; host thật ở máy khác.
- AC (tiêu chí của spec và test của nó):
  - AC39, AC51: giới hạn và các lần từ chối. Rust: `a_policy_saved_by_a_put_is_what_the_run_goes_by`, `nothing_but_a_put_keeps_a_retry`.
  - AC40 đến AC42, AC49, AC50: bước hỏng chờ rồi thử lại, hết lần thì hỏng; số lần chạy. Rust: `a_failed_step_waits_then_is_tried_again_and_the_run_goes_on`, `the_tries_of_a_policy_run_out_and_the_run_fails`, `a_run_that_reached_its_budget_is_not_tried_again`, `an_attempt_the_owner_stops_is_not_tried_again_when_it_then_ends_as_failed`.
  - AC43, AC64: chờ không giữ chỗ; bước bên cạnh hỏng hẳn thì hết chờ. Rust: `a_step_that_waits_holds_none_of_the_places`, `a_step_that_waits_takes_no_turn_of_its_stage`, `two_steps_that_wait_side_by_side_are_both_tried_again`, `a_step_beside_it_that_fails_for_good_ends_the_wait`.
  - AC44, AC46: dừng khẩn, hủy, người bấm. Rust: `the_stop_ends_the_wait_of_a_run_that_is_not_by_hand_and_of_no_other`, `a_cancel_of_the_run_or_of_the_task_of_a_step_that_waits_starts_no_retry`, `a_retry_of_a_run_that_went_on_after_a_restart_is_not_by_hand`.
  - AC45: rào. Rust: `the_retry_of_a_fenced_attempt_must_be_fenced`, `a_retry_keeps_the_fence_of_the_attempt_before`.
  - AC70: phải xác nhận lần trước đã dừng. Rust: `an_attempt_not_confirmed_ended_is_not_tried_again`, `nothing_is_tried_again_without_a_policy_or_where_the_end_of_a_run_is_not_confirmed`, `an_answer_is_kept_until_it_can_be_written`, `an_end_that_cannot_be_kept_is_no_confirmation`, `a_wait_that_was_given_up_is_asked_for_until_a_pass_ends_it`.
  - AC72: câu báo cho agent. Rust: `the_retry_is_followed_and_told_that_an_earlier_attempt_may_have_acted`.
  - Sau khi host khởi động lại, như đã làm: `a_wait_that_a_new_host_finds_ends_the_run_and_it_can_be_run_again`.

## Giới hạn

- Trên Windows, Bash của agent không bị rào. Bật "Chỉ chạy khi có hàng rào" để host từ chối các lần chạy đó.
- Trên Linux không có bộ lọc seccomp (kiến trúc khác x64 và arm64), Bash nối được Unix socket khác của máy. Socket của host vẫn ngoài tầm vì thư mục dữ liệu bị che; điều này đã thử trên CI bằng cách mở mọi Unix socket, chưa thử trên máy không có bộ lọc.
- Trên Ubuntu 24.04 trở lên, hàng rào chỉ chạy khi người dùng mở user namespace cho bubblewrap (sysctl, và gỡ profile AppArmor `bwrap-userns-restrict` nếu có). Hai lệnh đó mất sau khi máy khởi động lại. Khi lý do là thứ người dùng sửa được trên Linux (thiếu chương trình, user namespace bị chặn), host dò lại sau một phút, không cần khởi động lại host.
- Chưa thử Claude Code thật trên Linux. Trên máy mà host báo `userns`, chưa biết Bash của lần chạy bị lỗi hay chạy không rào.
- Chế độ "Chỉ chạy khi có hàng rào" chưa thử trên máy Windows thật.

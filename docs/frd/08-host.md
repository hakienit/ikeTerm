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
  - **Chỉ token (không chứng minh):** chỉ đọc. `spawn`, `write`, `kill`, `attach`, `shutdown`, hủy việc, đọc log và `task.get` đều cần chứng minh. Mọi đường đẩy có cùng vai với đường kéo: `task.watch` bỏ phần `push` của cổng cho kết nối chưa chứng minh.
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
- `corr` và `cause` là tùy chọn: không có thì vắng khỏi dòng, không phải `null`. Từ V1-1 host điền `corr` bằng id của Việc trên mọi sự kiện `item.*` và trên sự kiện `task.*`, `execution.*` của Lượt giao gắn với một Việc (mục FR-H8); Lượt giao không gắn thì dòng không có khóa `corr`. Sự kiện `gate.*`, `plan.*`, `wfrun.*` chưa có `corr` (V1-3). Host chưa điền `cause` (bước V1-8 là bước đầu tiên có).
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

- Host giữ trong thư mục dữ liệu: `host.json`, `host.uid`, `host.lock`, `host.sock`, `host.log`, `host.db`, `events/`, `runs/`, `desktops.json`, `sandbox.json`, `secrets.json`, `api.json`, `skills/`.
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

## Giới hạn

- Trên Windows, Bash của agent không bị rào. Bật "Chỉ chạy khi có hàng rào" để host từ chối các lần chạy đó.
- Trên Linux không có bộ lọc seccomp (kiến trúc khác x64 và arm64), Bash nối được Unix socket khác của máy. Socket của host vẫn ngoài tầm vì thư mục dữ liệu bị che; điều này đã thử trên CI bằng cách mở mọi Unix socket, chưa thử trên máy không có bộ lọc.
- Trên Ubuntu 24.04 trở lên, hàng rào chỉ chạy khi người dùng mở user namespace cho bubblewrap (sysctl, và gỡ profile AppArmor `bwrap-userns-restrict` nếu có). Hai lệnh đó mất sau khi máy khởi động lại. Khi lý do là thứ người dùng sửa được trên Linux (thiếu chương trình, user namespace bị chặn), host dò lại sau một phút, không cần khởi động lại host.
- Chưa thử Claude Code thật trên Linux. Trên máy mà host báo `userns`, chưa biết Bash của lần chạy bị lỗi hay chạy không rào.
- Chế độ "Chỉ chạy khi có hàng rào" chưa thử trên máy Windows thật.

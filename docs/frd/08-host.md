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
- `corr` và `cause` là tùy chọn: không có thì vắng khỏi dòng, không phải `null`. Host chưa điền chúng.
- Dòng cũ (không có `id` và `hostUid`) vẫn đọc nguyên như cũ; `events.tail` và `events.page` giữ mọi khóa cũ; tìm kiếm không khớp với `id` hay `hostUid`.
- **Repo id** là hàm của host, chưa lộ ra đâu: URL của `origin` đã chuẩn hóa (cùng repo ở dạng `https`, `.git` hay `ssh` cho một id; chữ hoa của tên máy không đổi id; token trong URL không vào id). Không có `origin` thì là đường dẫn của worktree chính. Đọc id không chạy chương trình nào mà cấu hình repo chỉ tới.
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
- `host.db` là SQLite, nguồn sự thật của task, lần chạy, plan, workflow, role, monitor và hàng chờ. Chỉ host mở nó.
- AC:
  - Tệp cơ sở dữ liệu là riêng của người dùng. Rust: `the_database_file_is_private`.
  - Cơ sở dữ liệu của host mới hơn bị từ chối và để nguyên. Rust: `a_database_of_a_newer_host_is_refused_and_left_alone`.

## Giới hạn

- Trên Windows, Bash của agent không bị rào. Bật "Chỉ chạy khi có hàng rào" để host từ chối các lần chạy đó.
- Trên Linux không có bộ lọc seccomp (kiến trúc khác x64 và arm64), Bash nối được Unix socket khác của máy. Socket của host vẫn ngoài tầm vì thư mục dữ liệu bị che; điều này đã thử trên CI bằng cách mở mọi Unix socket, chưa thử trên máy không có bộ lọc.
- Trên Ubuntu 24.04 trở lên, hàng rào chỉ chạy khi người dùng mở user namespace cho bubblewrap (sysctl, và gỡ profile AppArmor `bwrap-userns-restrict` nếu có). Hai lệnh đó mất sau khi máy khởi động lại. Khi lý do là thứ người dùng sửa được trên Linux (thiếu chương trình, user namespace bị chặn), host dò lại sau một phút, không cần khởi động lại host.
- Chưa thử Claude Code thật trên Linux. Trên máy mà host báo `userns`, chưa biết Bash của lần chạy bị lỗi hay chạy không rào.
- Chế độ "Chỉ chạy khi có hàng rào" chưa thử trên máy Windows thật.

# FRD: Host từ xa

Desktop nối tới host ikeTerm trên máy khác qua SSH. Host đó chạy workflow và monitor bằng tài khoản Claude của máy đó.

## Mục đích

- Agent chạy trên một máy khác (server, máy build), còn Desktop ở máy này theo dõi và duyệt.
- SSH lo xác thực và mã hóa. ikeTerm không mở cổng và không giữ mật khẩu hay khóa.
- Mỗi host có workflow, role, lần chạy và cổng duyệt riêng.

## Phạm vi

Trong phạm vi:

- Danh sách host từ xa trong Cài đặt › Host từ xa: thêm, sửa, xóa, thử kết nối.
- Đường nối SSH và việc nối lại khi mất kết nối.
- Chọn host trong hộp thoại Chạy quy trình, và trong form monitor.
- Nhập Framework vào host chưa có workflow.

Ngoài phạm vi:

- Terminal tương tác trên host từ xa. Terminal chỉ chạy ở máy này. Xem FRD Terminal.
- Tạo Task từ hộp Tạo Task. Hộp đó chỉ dùng máy này.
- Host nhận kết nối từ nhiều người dùng, mở cổng mạng, tự cài hay tự cập nhật host trên máy kia.
- Bot, API và trang điện thoại. Xem FRD API, bot và điện thoại.
- Lệnh của host. Xem FRD Host.

## Yêu cầu

### FR-R1. Đường nối SSH

- Desktop chạy `ssh … iketerm-host proxy` trên máy kia. Giao thức của host đi qua stdin và stdout của ssh. `proxy` đưa token của host vào lệnh `hello` trên máy đó. Kết nối này chỉ có token nên chỉ đọc; chỉ Desktop đã chứng minh bằng khóa riêng cho host đó mới mở terminal hay việc (H5, IKE-277).
- Lệnh ssh dùng `BatchMode=yes`: ssh không bao giờ hỏi gì. Khóa phải dùng được không cần nhập, qua ssh-agent hoặc tệp khóa.
- ikeTerm không bao giờ nới việc kiểm khóa máy chủ. Khóa máy chủ chưa biết thì bị từ chối; người dùng chạy `ssh` một lần bằng tay.
- Giá trị mà ssh có thể hiểu nhầm thành tùy chọn hay lệnh thứ hai bị từ chối.
- AC:
  - Client tới host qua đường SSH và lệnh đi qua. Rust: `a_client_reaches_a_host_through_the_ssh_transport_and_the_command_goes_through`.
  - Lệnh ssh không bao giờ hỏi và không nới việc kiểm khóa máy chủ. Rust: `the_ssh_command_never_asks_and_never_relaxes_the_host_key_check`.
  - Giá trị ssh có thể hiểu thành tùy chọn hay lệnh thứ hai bị từ chối. Rust: `what_ssh_would_take_for_an_option_or_a_second_command_is_refused`.
  - Lệnh ssh riêng của người dùng thay cả lệnh, giữ nguyên. Rust: `an_ssh_command_replaces_the_whole_command_as_it_is`.

### FR-R2. Nối lại

- Mất kết nối thì host trên máy kia vẫn chạy. Desktop nối lại mãi, chờ lâu dần tới 30 giây giữa hai lần thử.
- Lỗi dứt khoát thì không thử lại: khóa bị từ chối, khóa máy chủ sai, chương trình không chạy được. Mạng rớt thì thử lại.
- Desktop báo lỗi theo ý nghĩa của nó, kèm tối đa năm dòng cuối ssh nói.
- AC:
  - Remote nối được, mất host, rồi nối lại. Rust: `a_remote_connects_loses_the_host_and_connects_again`.
  - Khóa bị ssh từ chối thì dừng thử và nói điều ssh nói. Rust: `a_key_that_ssh_refuses_ends_the_tries_with_what_ssh_said`.
  - Thời gian chờ tăng tới 30 giây rồi giữ nguyên. Rust: `the_wait_between_tries_grows_to_thirty_seconds_and_stays`.
  - Khóa hay khóa máy chủ bị từ chối là dứt khoát; mạng rớt thì không. Rust: `a_refused_key_or_host_key_is_for_good_a_dropped_network_is_not`.
  - Lệnh không chạy được là dứt khoát. Rust: `a_command_that_cannot_run_is_for_good`.
  - Lỗi được báo theo ý nghĩa của nó. Rust: `a_failure_is_told_to_the_user_by_what_it_means`.
  - Điều ssh nói được cắt thành dòng ngắn, tối đa năm dòng cuối. Rust: `what_ssh_said_is_text_in_short_lines_and_at_most_the_last_five`.

### FR-R3. Danh sách host trong Cài đặt

- Mỗi host có tên và địa chỉ `user@máy`. Tùy chọn: cổng, tệp khóa, đường dẫn `iketerm-host`.
- Danh sách nằm trong thư mục dữ liệu của Desktop. Tệp không chứa bí mật.
- Thử kết nối chạy một lệnh kiểm qua ssh. Host không hợp lệ thì không chạy ssh.
- AC:
  - Host được thêm, thay, xóa, và danh sách còn sau khi tải lại. Rust: `a_host_is_added_replaced_and_deleted_and_the_list_survives_a_reload`.
  - Host mà ssh có thể đọc sai thì không được lưu; tệp không có bí mật. Rust: `a_host_ssh_would_misread_is_not_kept_and_nothing_secret_is_in_the_file`.
  - Tệp không đọc được là danh sách rỗng; trang không đặt được lệnh. Rust: `a_file_that_cannot_be_read_is_an_empty_list_and_a_page_cannot_set_the_command`.
  - Lệnh kiểm là mảng chữ JSON, không bao giờ nằm trong thứ được kiểm hay lưu. Rust: `the_test_command_is_a_json_array_of_text_and_is_never_in_what_is_checked_or_saved`.
  - Thử host không hợp lệ thì không chạy ssh. Rust: `a_probe_of_a_host_that_is_not_valid_does_not_run_ssh`.

### FR-R4. Chạy ở host từ xa

- Hộp thoại Chạy quy trình có ô "Chạy ở": máy này, hoặc một host từ xa. Với host từ xa, người dùng gõ đường dẫn thư mục trên máy đó.
- Môi trường, biến bị bỏ và tài khoản của máy này không bao giờ sang host từ xa. Claude trên máy kia dùng đăng nhập của máy đó.
- Host từ xa chưa có workflow thì hộp thoại đề nghị nhập Framework vào host đó.
- Desktop giữ host từ xa cạnh host của máy này và phân biệt từng cái.
- AC:
  - Desktop giữ host từ xa cạnh host của máy này và phân biệt chúng. Rust: `the_link_keeps_a_remote_host_next_to_this_one_and_tells_each_apart`.

### FR-R5. Nhật ký kết nối

- Desktop ghi các sự kiện kết nối của mỗi host: đang nối, đã nối, mất, thử lại, thất bại.
- Mỗi dòng gồm host và điều ssh nói, trên một dòng sạch. Nhật ký không ghi lệnh ssh, môi trường hay đường dẫn khóa, và được giữ nhỏ.
- AC:
  - Nhật ký có host và điều ssh nói trên một dòng sạch, và giữ nhỏ. Rust: `the_log_has_the_host_and_what_ssh_said_in_one_clean_line_and_stays_small`.

### FR-R6. Host rảnh nhất

- Hộp Chạy quy trình và hộp Task mới có lựa chọn "Host rảnh nhất" khi có hơn một host.
- Desktop hỏi host của máy này và các host từ xa đang nối. Host người dùng đã ngắt không bị nối lại.
- Mỗi host trả số lần chạy headless đang bắt đầu hay đang chạy (lệnh `host.load`, FR-RT18).
- Host bị bỏ qua khi: là host cũ chưa có lệnh này, không có thư mục, không có quy trình đã chọn, hay không trả lời. Dòng dưới ô "Chạy ở" nói lý do của từng host khi không host nào chạy được.
- Thư mục là một đường dẫn, giống nhau trên mọi host, điền sẵn repo của máy này.
- Host còn chỗ chạy đứng trước host đã đủ giới hạn hoặc đang có lệnh chờ (hỏi `host_place_list`; không đặt giới hạn, host cũ hay không đọc được thì tính là còn chỗ). Trong mỗi nhóm, ít lần chạy nhất thắng. Bằng nhau thì máy này trước, rồi theo thứ tự danh sách host.
- Desktop chọn host ngay khi người dùng chọn "Host rảnh nhất", và chọn lại khi thư mục hay quy trình đổi. Hộp hiện host đã chọn, số lần chạy của nó, và cảnh báo của host đó.
- Khi bấm Chạy, Desktop hỏi lại. Host rảnh nhất đã đổi thì hộp chuyển sang host mới, báo, và chờ người dùng bấm Chạy lần nữa.
- Task mới chạy ở host được chọn thì cách xem Task chuyển sang host đó.
- AC:
  - Chọn host đang nối có ít lần chạy nhất, có thư mục và quy trình, hỏi lại khi chạy: e2e `"Host rảnh nhất" picks the connected host with the fewest headless runs that has the folder and the workflow, shows it, and asks again at start`.
  - Host còn chỗ đứng trước host đã đủ giới hạn: `src/lib/places.check.ts`; e2e `"Host rảnh nhất" sends a new Task to a host with a free place, not to a full one with fewer runs`.
  - Host có lệnh đang chờ tính là đã đầy, và Desktop đọc lại khi chạy: e2e `"Host rảnh nhất" takes a host where a start waits as full, and reads the places again at start`.
  - Không đọc được giới hạn thì tính theo số lần chạy: e2e `"Host rảnh nhất" counts a host that refuses to say its limit by its load`.
  - Host im lặng 5 giây khi được hỏi giới hạn thì không chờ nữa: e2e `"Host rảnh nhất" picks after 5 seconds when a host never says its limit, and counts it by its load`.
  - Task mới tới host rảnh nhất, cách xem theo sang: e2e `a new Task goes to the least busy host when the user picks it, and the view follows it there`.

## Giới hạn

- SSH chỉ dùng khóa. Không có đăng nhập bằng mật khẩu.
- Thư mục trên host từ xa phải gõ tay. Không có cây thư mục để chọn.
- Danh sách host không đồng bộ giữa các máy.
- Framework được nhập vào từng host. Hai bên không tự đồng bộ.
- Chưa thử SSH thật từ Desktop chạy trên Windows.
- Host rảnh nhất không giữ chỗ: hai lần bấm Chạy liền nhau có thể chọn cùng một host.
- Độ bận chỉ đếm lần chạy headless đang chạy: quy trình đang chờ giữa hai bước, đang chờ duyệt, hay phiên interactive không được tính.

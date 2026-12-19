# FRD: Monitor

Monitor theo dõi CI, issue, lỗi và agent theo chu kỳ. Mỗi thay đổi thành một sự kiện: gửi vào tab Claude, giữ trong hộp thư, hoặc thành đề xuất chạy workflow trên host.

## Mục đích

- Không bỏ lỡ sự kiện và không mất sự kiện.
- Sự kiện đến tab Claude hay đến workflow luôn là dữ liệu, không bao giờ là lệnh.
- Monitor chạy trên host vẫn chạy khi app đóng.

## Phạm vi

Trong phạm vi:

- Panel Monitor, danh sách monitor, form tạo và sửa theo bước, xem sự kiện, hộp thư.
- Monitor chạy trong app: lấy dữ liệu, so với lần trước, gửi sự kiện vào tab Claude hoặc giữ trong hộp thư.
- Monitor chạy trên host (host của máy này hoặc host từ xa): lấy dữ liệu, so sánh, đề xuất chạy workflow, quy tắc tự chạy, webhook đánh thức.

Ngoài phạm vi:

- Hàng chờ đề xuất và việc duyệt nó. Xem FRD API, bot và điện thoại.
- Chạy workflow sau khi đề xuất được duyệt. Xem FRD Runtime và workflow.
- Đường mạng công khai cho webhook. Người dùng tự bật Tailscale Funnel; app chỉ hiện lệnh và kiểm trên máy này.

## Thuật ngữ

- **Mốc:** kết quả của lần lấy dữ liệu trước. Lần đầu chỉ ghi mốc, không sinh sự kiện.
- **Đề xuất:** một việc chạy workflow chờ người duyệt, nằm trong hàng chờ chung của host.
- **Quy tắc tự chạy:** quyền chạy đề xuất không cần duyệt, có giới hạn số lần mỗi giờ.
- **Hàng rào:** sandbox của lần chạy. Xem FRD Host.

## Yêu cầu của host

Các yêu cầu này nằm ở host, không có flow giao diện riêng. Monitor trên host chỉ có một chủ: hoặc app, hoặc đúng một host.

### FR-HM1. Lưu và quản lý monitor trên host

- Host giữ monitor qua `monitor.list`, `monitor.save`, `monitor.delete` và `monitor.run`. Chỉ Desktop đã chứng minh mới gọi được các lệnh này, vì monitor là một lệnh chạy theo lịch.
- Desktop dựng lệnh lấy dữ liệu, host chỉ chạy lệnh, đọc kết quả, so sánh và lọc.
- `monitor.test` chạy lệnh một lần và không lưu gì. Bước Chạy thử của form dùng lệnh này.
- Host có monitor đang bật thì không tự tắt khi rảnh.
- AC:
  - Lần chạy đầu là mốc. Mỗi thay đổi sau đó thành một đề xuất, đúng một lần. Rust: `a_monitor_proposes_what_changed_once_after_its_baseline_and_only_the_desktop_manages_it`, `the_first_run_is_a_baseline_and_a_later_one_reports_new_and_changed_items`. e2e: `e2e: a monitor on the host takes its first fetch as the baseline, then puts each change in the queue once`.
  - Host bật monitor tự chạy và không tự tắt khi có nó. Rust: `the_host_runs_a_monitor_that_is_on_by_itself_and_stays_up_for_it`.
  - Bản Rust và bản TypeScript đọc kết quả giống nhau từ cùng tệp mẫu. Rust: `every_template_reads_its_fixtures_as_monitor_ts_does`.
  - Lịch `cron` đọc danh sách, khoảng, bước, và Chủ nhật là 7. Rust: `cron_reads_lists_ranges_steps_and_sunday_as_seven`.
  - Văn bản từ ngoài không đóng được khối sự kiện của nó. Rust: `text_from_outside_cannot_close_its_block`.

### FR-HM2. Token của tracker

- `monitor.secret_set` gửi token Jira, Linear hoặc Sentry sang host. Với host từ xa, app hỏi người dùng trước mỗi lần gửi.
- Token không bao giờ có trong log, trong lỗi hay trong danh sách trả về. Lỗi của lần chạy thay mọi token bằng `***`.
- AC: token đi vào lệnh lấy dữ liệu từ host và không bao giờ được nói lại. Rust: `a_token_is_filled_into_the_fetch_from_the_host_and_never_said_back`.

### FR-HM3. Quy tắc tự chạy

- Quy tắc có hiệu lực sau `monitor.rule_approve` từ Desktop. Host lưu dấu (hash) của monitor; sửa lệnh, mẫu, workflow, thư mục hay thiết lập của quy tắc thì quy tắc mất hiệu lực.
- Số lần mỗi giờ từ 1 đến 20, mặc định 2. Quá giới hạn thì sự kiện vào hàng chờ.
- Form quy tắc có Số lần mỗi giờ, Quyền (Đọc và sửa file, hoặc Chỉ đọc), Model và Effort. Model và effort để Theo role thì mỗi bước dùng của role trong workflow. Thẻ monitor ghi model của quy tắc. Giới hạn mỗi bước là mặc định: 25 lượt, 600 giây.
- Không duyệt quy tắc thiếu mức quyền hoặc thiếu giới hạn.
- Host không có hàng rào thì quy tắc không chạy; sự kiện vào hàng chờ.
- AC:
  - Quy tắc mở lần chạy trong giờ của nó, mỗi lần một lần chạy, phần còn lại vào hàng chờ. Rust: `a_rule_starts_a_run_within_its_hour_one_at_a_time_and_queues_the_rest`.
  - Form lưu quy tắc với model đã chọn, effort theo role, và thẻ chờ duyệt nói model đó. e2e: `e2e: a monitor run by this machine's host is saved there with its workflow and rule, never in monitors.json, and its rule waits for approval`.
  - Quy tắc duyệt cho đúng monitor dù tham số đến theo thứ tự nào, và chỉ ở nơi lần chạy có hàng rào. Rust: `a_rule_is_approved_on_the_same_monitor_whatever_order_its_params_come_in_and_only_where_runs_are_fenced`.

### FR-HM4. Webhook đánh thức monitor

- Host nghe `POST /webhook/<id monitor>` ở 127.0.0.1, cổng 47824, khi có monitor dùng webhook. Nguồn: GitHub hoặc Linear.
- Chữ ký HMAC-SHA256 là cửa duy nhất. Monitor lạ, thiếu secret hay chữ ký sai đều nhận cùng câu trả lời 401. Body lớn hơn 1 MB nhận 413.
- Webhook chỉ đánh thức monitor đang bật. Host không đọc nội dung payload. Hai lần chạy do webhook cách nhau ít nhất 30 giây.
- `monitor.webhook_secret` lưu secret trong kho bí mật của host. Không đưa giá trị thì host tạo secret và trả về đúng một lần. Secret không bao giờ có trong bản ghi monitor, danh sách, log hay lỗi.
- AC:
  - Webhook ký đúng đánh thức monitor một lần; mọi thứ khác nhận cùng lời từ chối. Rust: `a_signed_webhook_wakes_its_monitor_once_and_anything_else_gets_the_same_refusal`. e2e: `e2e: a webhook signed with the monitor's secret wakes it, and a wrong signature or an unknown monitor gets the same refusal`.
  - Chữ ký mẫu GitHub công bố được nhận; đổi một byte thì không. Rust: `githubs_published_signature_holds_and_a_changed_byte_does_not`.

## Yêu cầu theo flow

Mỗi nhóm flow là một FR. Mỗi flow là một AC: khi nào, kết quả gì, test e2e nào kiểm. Phần này được chép từ trang flow của module, không sửa tay.

<!-- flows:start: generated by scripts/frd.mjs from docs/monitor.html, do not edit -->

### FR-A. Panel Monitor

**A1. Mở panel Monitor**

- Khi: Bấm nút Monitor (icon nhịp tim) trên thanh trên
- Kết quả: Mở panel bên phải với danh sách monitor, 3 tab: Monitor, Sự kiện, Hộp thư
- Test e2e: `the Monitor tabs all show their count, an empty inbox's 0 too`

**A2. Đóng panel Monitor**

- Khi: Bấm nút X ở header hoặc Esc
- Kết quả: Panel đóng, view chính lấp đầy
- Test e2e: không có riêng: đóng panel Monitor bằng nút X hoặc Esc chưa được test riêng.

**A3. Thay đổi kích thước panel Monitor**

- Khi: Kéo cạnh trái hoặc double-click để reset
- Kết quả: Panel thay đổi chiều rộng (320-640px), nhớ cài đặt
- Test e2e: không có riêng: kéo đổi chiều rộng panel Monitor chưa được test riêng.

### FR-B. Danh sách monitor

**B1. Lọc monitor theo project**

- Khi: Nút "Project", chọn một repo hoặc "Tất cả"
- Kết quả: Danh sách chỉ còn monitor của repo đã chọn; số monitor cập nhật theo.
- Test e2e: `a monitor set to the inbox holds its events until the user sends them`

**B2. Bật/tắt tất cả monitor**

- Khi: Bấm nút Play/Pause ở thanh
- Kết quả: Mọi monitor bật lên (Play) hoặc tắt (Pause)
- Test e2e: `a session's monitors show as chips and in its Links strip; held events go out from the drawer, which shuts on Esc or a click outside`

**B3. Huy hiệu trạng thái monitor**

- Khi: Panel hiện số: "{count} đang chạy", "{n} lỗi", "{n} tạm dừng"
- Kết quả: Các huy hiệu cập nhật khi monitor chạy, lỗi, hoặc được bật tắt.
- Test e2e: không có riêng: huy hiệu đếm trạng thái monitor chưa được test riêng.

**B4. Bật/tắt một monitor**

- Khi: Bấm nút công tắc bên cạnh tên monitor
- Kết quả: Monitor bật/tắt, chấm màu đổi (đỏ/xanh/xám), thời gian chạy cuối xóa
- Test e2e: `an auto-send monitor sends to a tab that skips permissions, because the user chose auto-send`

**B5. Chạy monitor ngay**

- Khi: "Chạy ngay" trong menu của monitor (nút …)
- Kết quả: Monitor chạy ngay, kể cả khi đang tắt. Trạng thái và giờ chạy cuối cập nhật.
- Test e2e: `a monitor set to the inbox holds its events until the user sends them`

**B6. Sửa monitor**

- Khi: "Sửa…" trong menu, hoặc bấm tên monitor
- Kết quả: Hộp thoại mở ở bước 4 (tham số). Người dùng sửa rồi lưu.
- Test e2e: không có riêng: sửa monitor có sẵn chưa được test riêng.

**B7. Nhân bản monitor**

- Khi: "Nhân bản" trong menu
- Kết quả: Tạo monitor mới cùng tham số, đang tắt, tên thêm " (bản sao)".
- Test e2e: `an auto-send monitor sends to a tab that skips permissions, because the user chose auto-send`

**B8. Xem lịch sử sự kiện**

- Khi: "Lịch sử sự kiện" trong menu
- Kết quả: Chuyển sang tab Sự kiện, lọc theo monitor này, nhảy tới hôm nay.
- Test e2e: `a monitor set to the inbox holds its events until the user sends them`

**B9. Delete monitor**

- Khi: "Xoá" in dropdown menu (destructive, red text)
- Kết quả: Hỏi trước: “Xoá monitor {tên}? {n} sự kiện trong hộp thư của nó cũng mất.” (không có sự kiện chờ thì chỉ hỏi “Xoá monitor {tên}?”). Đồng ý mới xoá monitor và sự kiện của nó trong hộp thư.
- Test e2e: `deleting a monitor asks first and says how many inbox events go with it`

**B10. Xem lỗi**

- Khi: Hộp lỗi đỏ dưới dòng monitor khi monitor lỗi
- Kết quả: Hiện nội dung lỗi (ví dụ "Quá 30 giây") và nút Sửa.
- Test e2e: `a GitLab CI monitor records a baseline, then sends a failed pipeline to its Claude tab`

### FR-C. Tạo và sửa theo bước

**C1. Chọn project (Bước 1)**

- Khi: Nút radio cho mỗi repo
- Kết quả: Chọn repo, bỏ tab đích đã chọn, chuyển sang Bước 2 (loại)
- Test e2e: `a repo with no issue or CI monitor offers to make one, and the Monitor wizard opens on that repo`

**C2. Chọn loại monitor (Bước 2)**

- Khi: Nút radio: Issue, Review, CI, Cron, Custom, Error, Local, Agent
- Kết quả: Chọn loại, tự đoán công cụ, chuyển sang Bước 3
- Test e2e: `a GitLab CI monitor records a baseline, then sends a failed pipeline to its Claude tab`

**C3. Chọn công cụ (Bước 3)**

- Khi: Nút radio cho công cụ của loại đã chọn
- Kết quả: Chọn công cụ, form tham số cập nhật, chuyển sang Bước 4
- Test e2e: `a GitLab CI monitor records a baseline, then sends a failed pipeline to its Claude tab`

**C4. Cấu hình tham số (Bước 4)**

- Khi: Khác loại: JQL, cron, branch, … và tên monitor, chu kỳ
- Kết quả: Nhập tham số và chu kỳ. Tên để trống thì dùng tên gợi ý theo loại và công cụ. Chuyển sang Bước 5 để chọn nơi gửi
- Test e2e: `a GitLab CI monitor records a baseline, then sends a failed pipeline to its Claude tab`

**C5. Chọn đích & cách gửi (Bước 5)**

- Khi: Chọn tab, khi đóng tab, gửi (tự động/hộp), mẫu, lô, tác giả, gán
- Kết quả: Lưu cài đặt vào monitor. Tab đích chạy --dangerously-skip-permissions thì mặc định dùng Hộp thư và hiện cảnh báo
- Test e2e: `a monitor set to the inbox holds its events until the user sends them`

**C6. Chạy thử (bước 6)**

- Khi: Bước 6 của hộp thoại
- Kết quả: Hiện vòng chờ, rồi bảng tối đa 8 mục và prompt mẫu. Người dùng xem rồi lưu, hoặc Quay lại để sửa.
- Test e2e: `a GitLab CI monitor records a baseline, then sends a failed pipeline to its Claude tab`

**C7. Lưu monitor**

- Khi: Nút "Lưu" (khi sửa) hoặc "Lưu và bật" (khi tạo)
- Kết quả: Monitor được thêm hoặc cập nhật; hộp thoại đóng. Đổi tham số thì mốc cũ bị xóa. Monitor bật thì chạy.
- Test e2e: `a GitLab CI monitor records a baseline, then sends a failed pipeline to its Claude tab`

**C8. Hủy hộp thoại**

- Khi: Nút "Huỷ", phím Esc, hoặc nút đóng
- Kết quả: Hộp thoại đóng, không lưu gì.
- Test e2e: không có riêng: huỷ hộp thoại monitor bằng Esc chưa được test riêng.

### FR-D. Xem sự kiện

**D1. Mở tab Sự kiện**

- Khi: Nút "Sự kiện" có số sự kiện
- Kết quả: Tab được chọn; dòng thời gian sự kiện hiện theo ngày.
- Test e2e: `the monitor's events and inbox are grouped by day, and the inbox can be marked read all at once`

**D2. Events grouped by day**

- Khi: Section per day (Hôm nay, Hôm qua, date), items per section
- Kết quả: Timeline rendered, oldest day last, newest day first
- Test e2e: `the monitor's events and inbox are grouped by day, and the inbox can be marked read all at once`

**D3. Chi tiết sự kiện**

- Khi: Mỗi sự kiện: icon, text, tag công cụ, tên monitor, mũi tên+đích, badge, thời gian
- Kết quả: Xem sự kiện gì, lúc nào, đi đâu
- Test e2e: `a GitLab CI monitor records a baseline, then sends a failed pipeline to its Claude tab`

### FR-E. Hộp thư

**E1. Mở tab Hộp thư**

- Khi: Nút "Hộp thư" có số chưa đọc hoặc tổng số
- Kết quả: Tab được chọn; các mục trong hộp thư hiện theo ngày.
- Test e2e: `the Monitor tabs all show their count, an empty inbox's 0 too`

**E2. Các item hộp thư sắp xếp theo ngày**

- Khi: Mục theo ngày, item trong mục với chỉ báo đã đọc
- Kết quả: Dòng thời gian, ngày mới trước
- Test e2e: `the monitor's events and inbox are grouped by day, and the inbox can be marked read all at once`

**E3. Đánh dấu đã đọc tất cả**

- Khi: Nút "Đánh dấu đã đọc tất cả" (mờ khi không có mục chưa đọc)
- Kết quả: Mọi mục thành đã đọc; dấu chưa đọc và huy hiệu mất.
- Test e2e: `the monitor's events and inbox are grouped by day, and the inbox can be marked read all at once`

**E4. Gửi tới tab đích**

- Khi: Nút "Gửi tới {name}"
- Kết quả: Mọi dòng thành một prompt gửi vào tab đích. Mục rời hộp thư; sự kiện ghi là đã gửi.
- Test e2e: `a monitor set to the inbox holds its events until the user sends them`

**E5. Gửi tới tab khác**

- Khi: Menu "Tab khác": các tab Claude của repo khác
- Kết quả: Như E4, nhưng gửi tới tab đã chọn; sự kiện ghi tên tab đó.
- Test e2e: không có riêng: gửi sự kiện tới tab khác chưa được test riêng.

**E6. Bỏ một mục**

- Khi: Nút "Bỏ qua"
- Kết quả: Mục rời hộp thư, không ghi gì vào lịch sử sự kiện.
- Test e2e: `a monitor set to the inbox holds its events until the user sends them`

### FR-H. Monitor chạy trên host (IKE-198)

**H1. Danh sách monitor chạy trên host**

- Khi: Mở panel Monitor khi có host giữ monitor
- Kết quả: Mục "Chạy trên host" dưới danh sách: mỗi thẻ nói host (Máy này hoặc tên host), thư mục, lần chạy cuối, badge quy tắc và lỗi lần lấy dữ liệu cuối. Công tắc, Chạy ngay, Sửa, Xoá (có hỏi) đều gửi tới host giữ nó. Số đếm và nút Tạm dừng mọi monitor tính cả monitor trên host.
- Test e2e: `a monitor run by this machine's host is saved there with its workflow and rule, never in monitors.json, and its rule waits for approval`; `a host monitor tells when its fetch starts failing, once, and when its rule starts a run, never what came before the app looked`

**H2. Chọn nơi chạy trong form**

- Khi: Bước Project của form monitor, ô "Chạy ở"
- Kết quả: Trong app (như cũ), Host của máy này, hoặc một host xa. Host xa thì gõ thư mục trên máy đó. Monitor loại Agent chỉ chạy trong app. Đổi từ host sang app thì xoá bản trên host; đổi host thì xoá bản ở host cũ, xoá lỗi thì báo.
- Test e2e: `a monitor run by a remote host asks before this machine's token goes there, once, and is tested and saved on that host`

**H3. Workflow, mẫu việc và quy tắc tự chạy**

- Khi: Bước Đích & cách gửi khi host chạy monitor
- Kết quả: Chọn workflow của host đó, mẫu việc, người tạo. Ô "Tự chạy không cần duyệt" với số lần mỗi giờ (tối đa 20), quyền (đọc và sửa file hoặc chỉ đọc), model và effort (để Theo role thì mỗi bước dùng của role). Quy tắc chỉ chạy sau khi bấm Duyệt quy tắc trên thẻ; sửa monitor thì phải duyệt lại.
- Test e2e: `a monitor run by this machine's host is saved there with its workflow and rule, never in monitors.json, and its rule waits for approval`

**H4. Gửi token sang host xa**

- Khi: Chạy thử monitor có token trên host xa
- Kết quả: Hộp xác nhận mỗi lần một token chưa gửi tới host đó: nói tên token và host. Từ chối thì không chạy thử. Host báo mất token (thư mục dữ liệu mới) thì lần chạy thử sau hỏi lại. Lưu lại token trong Cài đặt thì hỏi lại.
- Test e2e: `a monitor run by a remote host asks before this machine's token goes there, once, and is tested and saved on that host`

**H5. Thông báo**

- Khi: Host lấy dữ liệu lỗi, hoặc quy tắc tự mở một lần chạy
- Kết quả: Báo một lần khi một monitor bắt đầu lỗi (lỗi có sẵn khi mở app thì chỉ hiện trên thẻ). Báo mỗi lần chạy do quy tắc mở, đọc từ nhật ký của host sau mốc đã báo; lần đầu chỉ đánh dấu mốc. Đề xuất mới báo qua hàng chờ như cũ. Tắt thông báo "chờ" thì không báo.
- Test e2e: `a host monitor tells when its fetch starts failing, once, and when its rule starts a run, never what came before the app looked`

**H6. Webhook đánh thức monitor (IKE-200)**

- Khi: Form monitor chạy trên host, ô "Đánh thức bằng webhook"; menu Webhook… trên thẻ
- Kết quả: Chọn GitHub hoặc Linear (monitor kiểu lịch không có ô này). Lưu mà chưa có secret thì hộp cài webhook tự mở: tình trạng do host nói (cổng đang nghe hay lỗi, có secret chưa, lần nhận cuối, số lần từ chối); bước 1 secret (GitHub: host tạo, hiện đúng một lần, không lưu trong app; Linear: dán signing secret); bước 2 lệnh tailscale funnel cổng 8443 tới 47824 và kiểm Funnel trên máy này; bước 3 URL (host xa: thay tên máy); bước 4 cách tạo webhook trên nguồn. Thẻ có badge webhook và số lần từ chối.
- Test e2e: `a host monitor woken by a GitHub webhook: the secret is made once, the Funnel command and URL are shown, and the card says what the host took`

**H7. Host chưa có webhook**

- Khi: Lưu monitor có webhook trên host chạy bản cũ
- Kết quả: Host bản cũ bỏ trường webhook khi lưu. App đọc monitor host trả về và báo "Host … chưa nhận webhook: dừng host rồi mở lại ikeTerm để cập nhật.", không mở hộp cài.
- Test e2e: `a host that predates webhooks drops the field, and the app says so instead of a setup that cannot work`

**H8. Quy tắc bị hủy hiệu lực khi host có rào**

- Khi: Monitor rule trong panel khi rule void (ruleVoid: "fence")
- Kết quả: Dòng "Quy tắc mất hiệu lực: host đã được rào, duyệt lại" thay chỗ những dòng khác của rule void; nút Duyệt quy tắc không đổi, bấm duyệt lại
- Test e2e: `a rule void for the fence says so, no other sentence changes, and Duyệt quy tắc approves it again`

**H9. Chữ cảnh báo rủi ro còn lại**

- Khi: Monitor row hoặc Setting › Agent khi host không rào được lần chạy
- Kết quả: Dòng "Khi host không rào được lần chạy, một lần chạy có thể sửa tệp của chính host…" dưới rule chờ hoặc void, và cạnh công tắc "Cho chạy tự động khi không có hàng rào" trong Settings › Agent
- Test e2e: `the residual text is in the row of a rule that waits or is void while the host does not fence, and in no other row`; `Settings > Agent shows the residual text beside the allow-unfenced option while sandbox_get says the host does not fence, and not while it fences`

**H10. Duyệt quy tắc gửi kèm dấu băm đã thấy (IKE-346)**

- Khi: Monitor trên host có quy tắc chờ duyệt: nút "Duyệt quy tắc" trên thẻ
- Kết quả: Nút gửi kèm approvalHash của chính hàng đó như đã hiện lúc bạn bấm (không phải bản đọc lại sau đó), nên bạn chỉ duyệt đúng nội dung đã thấy. Hàng không có approvalHash (host cũ) thì duyệt theo mã như trước; host không có cap monitor\_rule\_hash thì Desktop vẫn gửi và đường chuyển tiếp bỏ khóa này. Khi host từ chối vì quy tắc đã đổi, chữ của host hiện qua thông báo sẵn có, Desktop đọc lại các monitor và không tự duyệt lại: quy tắc vẫn chờ duyệt. approvalHash là một dấu băm host hiện ra, không phải bí mật. Quy tắc cột của bảng Việc đã gửi dấu băm của nó từ trước.
- Test e2e: `a monitor rule is approved with the hash it showed`; `a changed rule is not approved and is shown again`

<!-- flows:end -->

## Giới hạn

- Monitor loại Agent và việc gửi vào tab chỉ chạy trong app, không chạy trên host.
- Đề xuất của host từ xa chỉ duyệt được từ Desktop, chưa duyệt được từ điện thoại.
- Cổng webhook bị chiếm thì host báo lý do trên monitor, không lấy cổng khác.
- Chưa thử với Tailscale Funnel thật, lần giao thật từ Linear, và host trên Windows.
- Proxy của Funnel có thể gửi body dạng chunked, và host sẽ từ chối body đó.
- Lời từ chối gửi tới monitor lạ chỉ được tính vào số đếm chung của host.
- Flow ghi "Test e2e: chưa gắn" là flow mà trang flow chưa nêu tên test. Flow đó có thể vẫn được một test khác kiểm.

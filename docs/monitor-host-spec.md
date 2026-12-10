# Monitor chạy trên host (IKE-198)

Nguồn: `docs/product-goal-v2.1.md`, điều 2: Monitor chạy trong Desktop, đóng app thì Monitor dừng.

## 1. Quyết định của người dùng (2026-12-07)

- **Phạm vi:** song song. Monitor có thêm tùy chọn "Chạy trên host". Host tự lấy dữ liệu và so sánh, kể cả khi app đóng. Monitor gửi vào tab Claude vẫn chạy trong Desktop như cũ.
- **Host:** cả host của máy này và host từ xa.
- **Quy tắc duyệt sẵn:** mặc định 2 lần mỗi giờ, tối đa 20. Mức quyền mặc định như một lần chạy thường: sửa file trong thư mục, có sandbox. Quá giới hạn thì sự kiện vào hàng chờ.
- **Hàng chờ:** dùng chung hàng chờ đề xuất của API (Agents › Task, điện thoại, Discord). Duyệt thì host chạy workflow đã chọn. Từ H3 (IKE-275), đề xuất của Discord chỉ duyệt được bằng PIN trên trang điện thoại hoặc trong Agents › Task, không bằng mã hay nút trong chat ([spec](h3-bot-approval-spec.md)); hàng chờ và việc duyệt trong app không đổi.

### Quyết định cho giao diện (M5, 2026-12-07)

- **Gửi token:** mỗi lần cần gửi token sang host từ xa, một hộp xác nhận nói rõ token nào sẽ đi tới host nào. Người dùng bấm Gửi thì mới gửi. Đổi token thì hỏi lại.
- **Quy tắc:** đặt trong form monitor, phần "Tự chạy không cần duyệt", có nút Duyệt quy tắc riêng. Thẻ monitor có huy hiệu khi quy tắc đang bật hoặc đã mất hiệu lực.
- **Thông báo:** báo khi có đề xuất mới vào hàng chờ, khi quy tắc vừa mở một lần chạy, và khi lần lấy dữ liệu bị lỗi.
- **Hàng chờ:** hàng chờ hiện có gộp đề xuất của mọi host. Mỗi dòng ghi tên host và nguồn (token API hay monitor).
- **Lệch so với câu trả lời:** host từ xa chưa có token thì bước Chạy thử (chạy trên host) cũng lỗi. Vì vậy hộp xác nhận gửi token mở ở bước Chạy thử, trước khi lưu, chứ không phải lúc lưu.

### M5a (đã làm)

- Host có lệnh `monitor.test`: chạy lệnh lấy dữ liệu và đọc kết quả một lần, không lưu gì. Bước Chạy thử của form dùng lệnh này, kể cả với host của máy này, để thử đúng PATH và đăng nhập của host.
- Lệnh lấy dữ liệu chỉ được nêu token của tracker: `jira:<site>`, `sentry:<site>`, `linear:api`. Token bot điện thoại nằm cùng kho nhưng không bao giờ được gửi đi. Desktop kiểm tên trước khi đọc token; host kiểm lại khi nhận.
- Host thiếu token thì lần lấy dữ liệu lỗi ngay, không chạy lệnh.
- Hàng chờ hỏi host của máy này và các host từ xa đang nối. Không tự nối host người dùng đã ngắt. Mỗi host trả lời lúc nào thì hiện lúc đó. Host không trả lời thì giữ các dòng cũ.
- Duyệt đề xuất của host từ xa dùng workflow của host đó và thư mục của đề xuất, không mang repo agent của máy này.
- Dòng thời gian có nhóm lọc Monitor; sự kiện `framework.` nằm trong nhóm Host và tích hợp.

### M5b (đã làm)

- Bước đầu của form có ô "Chạy ở": trong app (gửi vào tab Claude), host của máy này, hoặc một host từ xa. Với host từ xa, người dùng gõ đường dẫn thư mục trên máy đó.
- Monitor chạy trên host không có loại Agent. Bước thứ năm chọn workflow của host đó, mẫu việc cần làm, và phần "Tự chạy không cần duyệt": số lần mỗi giờ (mặc định 2) và quyền (mặc định đọc và sửa file, 25 lượt, 10 phút).
- Bước Chạy thử chạy trên host (`monitor.test`). Host từ xa chưa có token thì hộp xác nhận nêu tên token và tên host. Bấm Gửi thì Rust đọc token trong máy và gửi đi; trang không giữ token. Ứng dụng nhớ token nào đã gửi tới host nào, và quên khi người dùng lưu lại token đó trong Cài đặt.
- Host giữ bản duy nhất của monitor; `monitors.json` của app không có nó. Chuyển monitor từ app sang host thì lưu trên host trước, xong mới xóa bản trong app.
- Panel Monitor có mục "Chạy trên host": tên host, thư mục, lần chạy cuối, lỗi cuối, và huy hiệu quy tắc (chờ duyệt, mất hiệu lực, hoặc tự chạy N lần mỗi giờ). Nút "Duyệt quy tắc" gọi `monitor.rule_approve`. Công tắc bật/tắt gửi lại monitor host đang giữ, chỉ đổi trường `on`.

## 2. Điều đã kiểm trong code

- **Đời của host:** host của máy này tự tắt sau 10 phút không có session, không có client và không có trang điện thoại (`lifecycle.rs`, `busy`). Khi bật "chạy cùng đăng nhập", host chạy với `--resident` và không tự tắt. Sau khi máy khởi động lại, chỉ `--resident` mới mở lại host.
- **Ai sửa được thứ một quy tắc sẽ chạy:** `workflow.save` và `role.save` chỉ nhận từ Desktop đã chứng minh (`desktop_only`, IKE-203).
- **Hàng chờ hiện nay:** `api_must_be_on` chỉ cho host của máy này. Mỗi đề xuất thuộc về một token API (`token_id`). Duyệt từ điện thoại (trang điện thoại bằng PIN; chat Discord không duyệt được từ H3) chỉ có ở host của máy này.
- **Lệnh của monitor:** `monitor.rs` (`exec`, token qua stdin) chỉ có trong bản `gui`. Đọc kết quả (`items`) chỉ có trong `src/lib/monitor.ts`.

## 3. Thiết kế

### 3.1 Monitor của host

- Mỗi monitor chỉ có một nơi chạy: Desktop, hoặc đúng một host. Desktop không chạy monitor đã giao cho host.
- Desktop dựng sẵn các lệnh lấy dữ liệu (`requests` của template trong `monitor.ts`) rồi gửi cho host cùng monitor. Host không dựng lệnh. Host chỉ chạy lệnh, đọc kết quả, so với lần trước và lọc theo `events` và `authors`.
- Phần đọc kết quả được chuyển sang Rust. Bản Rust và `monitor.check.ts` đọc chung một tệp mẫu, để hai bản không lệch nhau.
- Loại `agent` và việc gửi vào tab không chạy được trên host. Giao diện nói rõ điều này.
- Lần chạy đầu chỉ ghi mốc, không đề xuất gì. Host lưu mốc mới trước khi đề xuất, để một lần chạy lặp không sinh lần chạy tốn tiền thứ hai.
- Lịch `cron` theo giờ của host.
- Host đang có monitor bật thì không tự tắt khi rảnh.
- Lệnh `monitor.*` của host chỉ nhận từ Desktop đã chứng minh, vì một monitor là một lệnh chạy theo lịch, ngoài sandbox.
- M3 (đã làm): host lưu monitor trong bảng `host_monitors` cùng mốc lần trước. Host có cap `monitors` và các lệnh `monitor.list`, `monitor.save`, `monitor.delete`, `monitor.run`, `monitor.secret_set`. Một luồng chạy lần lượt các monitor đến hạn, mỗi 5 giây xem một lần. Mỗi lệnh lấy dữ liệu chạy tối đa 60 giây. Đổi lệnh hoặc cách đọc thì lần chạy sau lại chỉ ghi mốc. Mỗi thay đổi thành một đề xuất `run` với workflow và thư mục của monitor; mỗi monitor có tối đa 5 đề xuất chờ. Log ghi `monitor.saved`, `monitor.ran`, `monitor.proposed`, `monitor.failed`, `monitor.dropped`, `monitor.deleted`, `monitor.secret_set`, không có token. Xóa monitor thì các đề xuất chờ của nó bị từ chối.
- Khác với Desktop: nếu mẫu của monitor không có `{{events}}`, host vẫn thêm khối sự kiện vào cuối task, để sự kiện không bị mất.
- Lỗi của một lần chạy được thay mọi token của monitor bằng `***` trước khi cắt ngắn, rồi mới lưu và ghi log.
- Còn cho M5: Desktop hiện chỉ hỏi hàng chờ khi host mở API (`useApiRequests`), nên đề xuất của monitor chưa hiện và chưa có thông báo.

### 3.2 Hàng chờ

- Hàng chờ tách khỏi việc mở cổng HTTP: mọi host có hàng chờ, có cap riêng.
- Mỗi đề xuất ghi nguồn thật trong cột `token_id`, như đề xuất của bot điện thoại đã làm (`phone-bot`, `phone-web:<máy>`): id của token API, hoặc `monitor:<id>` với tên monitor. Không tạo token giả.
- M1 (đã làm): các lệnh `api.request_*` nhận ở mọi host, chỉ từ Desktop đã chứng minh, kể cả host không mở cổng HTTP. Host báo cap `queue`. Token API vẫn chỉ có ở host của máy này.
- Mỗi monitor có tối đa một số đề xuất chờ; quá số đó thì bỏ và ghi vào log.
- Đề xuất của host từ xa chỉ duyệt được từ Desktop, chưa duyệt được từ điện thoại. Trang điện thoại chỉ liệt kê đề xuất của chính nó và của bot Discord (H3), nên đề xuất của monitor chỉ duyệt trong app.

### 3.3 Quy tắc duyệt sẵn

- Chỉ Desktop đã chứng minh tạo hoặc sửa được quy tắc.
- Quy tắc gắn đúng workflow, thư mục, mức quyền, giới hạn và số lần mỗi giờ. Sửa một trong các thứ đó, hay sửa lệnh hoặc mẫu của monitor, thì quy tắc mất hiệu lực cho tới khi được duyệt lại.
- Số lần mỗi giờ đếm từ các lần chạy đã lưu, nên khởi động lại host không đặt lại số đếm. Quá giới hạn thì đề xuất vào hàng chờ.
- `decided_by` của lần chạy là id của quy tắc. Cổng duyệt giữa các giai đoạn vẫn cần Desktop.
- Trên host có sandbox tắt hoặc thiếu (IKE-202), quy tắc không chạy: sự kiện vào hàng chờ.
- M4 (đã làm): quy tắc nằm trong monitor (`rule`): số lần mỗi giờ (1 đến 20), mức quyền, giới hạn, model, effort. Lần chạy dùng runtime `claude`, không có biến môi trường, tài khoản hay agent riêng.
- Quy tắc chỉ có hiệu lực sau lệnh `monitor.rule_approve` từ Desktop. Host lưu dấu (hash) của cả monitor, trừ tên, bật/tắt, chu kỳ và các trường host tự ghi. `monitor.save` không bao giờ mang dấu theo, nên sửa bất kỳ thứ gì khác (lệnh, mẫu, workflow, thư mục, thiết lập của quy tắc) thì quy tắc mất hiệu lực. Trường `ruleOn` trong danh sách cho biết quy tắc còn hiệu lực không.
- Không duyệt quy tắc thiếu mức quyền, hoặc thiếu giới hạn (số lượt, chi phí hoặc thời gian), vì lần chạy không có người theo dõi.
- Quy tắc không mở lần chạy trong thư mục đang có lần chạy khác chưa xong, dù ai mở lần đó, vì các lần chạy dùng chung thư mục. Sự kiện khi ấy vào hàng chờ. Lần chạy còn dở khi host tắt sẽ được host sau kết thúc, nên thư mục không bị kẹt.
- Bản host mới thêm trường cho monitor thì dấu đổi: mọi quy tắc cần duyệt lại.
- `decided_by` của lần chạy là `rule:<id monitor>`. Log ghi `monitor.started` khi quy tắc chạy, `monitor.queued` kèm lý do khi sự kiện vào hàng chờ.

### 3.4 Token

- Token tracker (Jira, Linear, Sentry) chỉ gửi sang host từ xa khi người dùng bấm xác nhận.
- Token không có trong log, trong lỗi và trong danh sách trả về.
- Tệp mới của host được thêm vào `HOST_FILES` của sandbox.
- `gh` và `glab` dùng đăng nhập sẵn có trên máy của host.

## 4. Các gói

| Gói | Việc | Ticket |
|---|---|---|
| M1 | Hàng chờ cho mọi host, nguồn token hoặc monitor | IKE-207 |
| M2 | Đọc kết quả bằng Rust, tệp mẫu chung với `monitor.check.ts` | IKE-208 |
| M3 | Monitor của host: lưu, lịch, chạy lệnh, so sánh, đề xuất; host không tự tắt | IKE-209 |
| M4 | Quy tắc duyệt sẵn (đã làm) | IKE-210 |
| M5 | Giao diện: chạy trên host, quy tắc, gửi token, hàng chờ của host từ xa (đã làm), bộ lọc dòng thời gian (đã làm) | IKE-211 |

### M5b, M5c: giao diện và thông báo (đã làm)

- Form monitor có ô "Chạy ở": trong app, host của máy này, hoặc một host xa (gõ thư mục trên máy đó). Monitor chỉ có một chủ: lưu ở nơi mới trước, rồi xoá bản ở nơi cũ. Xoá bản cũ lỗi thì báo, bản mới vẫn giữ.
- Bước "Đích & cách gửi" của monitor trên host: workflow của host đó, mẫu việc, người tạo, và quy tắc tự chạy (số lần mỗi giờ, quyền). Quy tắc chờ nút "Duyệt quy tắc" trên thẻ. Dòng duyệt nêu tên workflow, thư mục, số lần và quyền.
- `jiraHost` chỉ ghi cho monitor Jira, vì nó nằm trong hash của quy tắc.
- Token gửi sang host xa chỉ sau hộp xác nhận, một lần cho mỗi host và token. Lưu lại token trong Cài đặt thì hỏi lại. Host báo thiếu token thì lần chạy thử sau hỏi lại.
- Số đếm của panel và nút "Tạm dừng mọi monitor" tính cả monitor trên host.
- Thông báo (tắt khi tắt thông báo "chờ"):
  - Một monitor bắt đầu lấy dữ liệu lỗi: báo một lần. Lỗi đã có khi mở app chỉ hiện trên thẻ.
  - Quy tắc mở một lần chạy: đọc `monitor.started` trong nhật ký của host, sau mốc `seq` lưu cho mỗi host (`iketerm.monitorEventsTold`). Lần đầu chỉ đánh dấu mốc. Nhiều lần chạy mới trong một lượt đọc thì gộp thành một thông báo.
  - Đề xuất mới: báo qua hàng chờ như trước.
- Còn mở: monitor chuyển chỗ bắt đầu lại từ mốc mới; host chạy thử trong 15 giây, app trong 30 giây.

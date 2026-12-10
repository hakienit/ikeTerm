# Phase 7, gói D: trang web (PWA) cho điện thoại (D1 đến D3)

Spec chốt 2026-12-06 (xem mục 8 cho điều cần người dùng xác nhận). Người dùng chọn:

- đường mạng: cả Tailscale (khuyên dùng khi ra ngoài) và WiFi cùng mạng;
- bản đầu: hỏi bot, xem task, lần chạy, gate đang chờ, và duyệt bằng nút ngay trên trang, cho cả đề xuất của bot và gate;
- thứ tự: C2 (đề xuất lưu ở host, hồ sơ chạy, danh sách thư mục) làm trước, rồi D1 và D2;
- trang viết tay bằng HTML/JS/CSS, dùng token màu, cỡ chữ, bo góc của app;
- gắn máy: một mã gắn dùng một lần, mỗi điện thoại một token, thu hồi từng máy.

## 1. Giới hạn nói thẳng

- Chỉ dùng được khi Mac bật, không ngủ, có mạng, và host đang chạy (host không ngừng vì idle khi trang đang bật, như bot Discord).
- WiFi nhà: địa chỉ `http://` thường. Trình duyệt điện thoại không cho cài PWA hay chạy service worker trên http thường (không phải secure context). Trang vẫn dùng được và thêm được lối tắt ra màn hình chính; mọi thứ đi trên mạng nội bộ không mã hóa. Chỉ nên dùng ở mạng nhà tin cậy.
- Ngoài nhà: Tailscale. Tailscale cấp HTTPS thật (`tailscale serve`), mọi thứ đi trong đường hầm của họ. ikeTerm không mở cổng ra Internet và không có máy chủ trung gian.
- Không có push notification trong bản này (cần HTTPS + service worker + Web Push, iOS chỉ chạy khi đã cài PWA). Trang hỏi host định kỳ khi đang mở.

## 2. Cấu trúc

- Host có một máy chủ HTTP thứ hai ("cổng điện thoại"), tách khỏi API cục bộ. API cục bộ giữ nguyên: chỉ 127.0.0.1, từ chối `Origin`, dành cho script. Trang web cần `Origin` cùng nguồn và cần nghe ngoài loopback, nên dùng một cổng riêng với luật riêng. Không nới lỏng API cũ.
- Máy chủ viết bằng std như API, cùng giới hạn (16 kết nối, 8 KiB header, 64 KiB thân, thời hạn đọc), không panic.
- Tài nguyên của trang (HTML, JS, CSS, manifest, icon) là file viết tay, có sẵn trong repo (`src-tauri/phone-web/`), nhúng vào binary của host bằng `include_bytes!`. Không có bước build, không thêm thư viện: CI chạy `cargo clippy` và `cargo test` không build frontend. Trang không dùng được `src/components/ui` (là React); nó dùng chung màu, cỡ chữ, bo góc của app qua một file CSS biến, và một test kiểm file CSS đó khớp `tokens` của app.
- Bật/tắt trong Cài đặt › Tích hợp › Trang điện thoại. Mặc định tắt. Khi tắt, cổng đóng.
- Địa chỉ nghe: người dùng chọn trong Cài đặt: "chỉ máy này" (dành cho `tailscale serve` chuyển tiếp vào, mặc định, an toàn nhất), hoặc "mạng nội bộ" (nghe trên địa chỉ LAN, với cảnh báo http thường). Không bao giờ `0.0.0.0` mặc định.
- Lõi trả lời là phần không phụ thuộc kênh của bot Discord (hàng chờ, lịch sử, lần gọi Claude, snapshot), tách ra thành một module riêng trong một commit riêng trước khi thêm cổng (13 test của C1 vẫn xanh). Discord và trang dùng chung một lần gọi Claude tại một lúc, để chặn chi phí. Hội thoại tách theo kênh và theo điện thoại.
- Gửi tin không giữ kết nối mở: `POST /v1/messages` trả `202` ngay; trang hỏi `GET /v1/messages?after=<n>` (long-poll ngắn nhất 1 giây, không giữ khe kết nối quá 5 giây). Hội thoại giữ ở host, mỗi điện thoại một cuộc, mất khi host dừng.

## 3. Gắn máy

- Cài đặt hiện một mã 6 số (hết hạn sau 10 phút, một lần dùng, tối đa 5 lần nhập sai rồi mã hủy) và địa chỉ của trang. Người dùng mở địa chỉ trên điện thoại, nhập mã.
- Host cấp một token ngẫu nhiên 256 bit cho máy đó, chỉ giữ SHA-256 (như token API). Trang lưu token trong `localStorage` (không cookie, nên không có CSRF qua cookie; mọi lệnh gửi `Authorization: Bearer`).
- Mỗi máy có tên (người dùng đặt khi gắn, hoặc lấy từ User-Agent). Cài đặt liệt kê máy, lần dùng cuối, và thu hồi từng máy. Thu hồi thì token chết ngay và các đề xuất đang chờ của máy đó bị từ chối.
- Nhập mã sai bị giới hạn theo tổng (không theo IP: sau Tailscale serve mọi yêu cầu cùng IP loopback).

## 4. Luật của cổng

- Mọi đường dẫn dữ liệu cần token máy. Chỉ trang tĩnh và `POST /pair` không cần.
- `Host` phải nằm trong danh sách host cho phép (các địa chỉ của máy này lúc đó, `localhost`, và tên `*.ts.net` người dùng điền trong Cài đặt): chặn DNS rebinding. `Origin`, nếu có, cũng phải nằm trong danh sách đó, kiểm riêng từng cái, không đối chiếu với nhau (chưa kiểm `tailscale serve` giữ nguyên `Host` hay không: kiểm bằng tay trước khi chốt luật). Địa chỉ LAN đổi thì origin của trang đổi: điện thoại phải gắn lại.
- Host biết cổng nào nhận kết nối: cổng loopback (sau `tailscale serve`, HTTPS) hay cổng mạng nội bộ (http thường). Cổng mạng nội bộ chỉ cho đọc và chat. Lệnh duyệt chỉ qua cổng loopback: ai bắt được token trên WiFi chỉ đọc được, không duyệt được việc. Ngoại lệ: người dùng bật công tắc "Cho duyệt qua mạng nội bộ" (mục 8), mặc định tắt.
- Chỉ JSON, thân tối đa 64 KiB. Header an ninh: `Content-Security-Policy: default-src 'self'`, `X-Content-Type-Options`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` cho dữ liệu.
- Mỗi lần gọi ghi `phone.call` vào nhật ký (máy nào, đường dẫn, mã trả về), không ghi thân. Lần gọi không xác thực không ghi từng lần, chỉ đếm.
- Nhật ký sự kiện và API không bao giờ chứa token máy hay mã gắn.

## 5. Trang làm gì

- Chat với bot (cùng lõi, trả lời bằng chữ).
- Xem: task, lần chạy (id, trạng thái, tiến độ), gate đang chờ. Như `GET /v1/*` của API: không có prompt, không có lời của agent.
- Duyệt bằng nút (D2, sau C2): nút Duyệt/Từ chối cho đề xuất của bot (task, chạy quy trình) và cho gate đang chờ. Duyệt là một lệnh của host, không phải của model; đề xuất đã lưu ở host (C2), dùng một lần, hết hạn. Từ H3, trang cũng duyệt được đề xuất của bot Discord, vì chat Discord không còn duyệt được (xem "D2 sau H3" ở mục 11).
- Mỗi lần duyệt từ điện thoại cần thêm mã PIN do người dùng đặt trong Cài đặt (từ 6 số, host chỉ giữ băm; nhập sai 5 lần thì khóa duyệt từ điện thoại cho tới khi mở khóa trong app). Token của máy chỉ đọc và chat; PIN mới cho phép quyết định. Đây là lớp bảo vệ thêm cho cả đề xuất và gate: gate vốn chỉ Desktop quyết, nay thêm điện thoại có PIN, với `decided_by` ghi tên máy.

## 6. Gói việc

1. **D1**: cổng điện thoại, gắn máy bằng mã, token máy, trang tĩnh với chat và danh sách xem, Cài đặt (bật, địa chỉ nghe, mã, máy đã gắn, thu hồi).
2. **D2**: duyệt bằng nút và PIN, cho đề xuất và gate, chỉ qua cổng loopback. Cần C2 trước.
3. **D3**: cài như app (manifest, icon, service worker khi có HTTPS), hướng dẫn Tailscale ngay trong Cài đặt.

## 7. Kiểm

- Test Rust với máy khách HTTP thô: mã sai (giới hạn, hết hạn, dùng hai lần), `Host` lạ, `Origin` lạ, token sai, token đã thu hồi, thân quá lớn, thân dở dang, nhiều kết nối, cổng đóng khi tắt, host dừng thì cổng dừng.
- e2e cho phần Cài đặt; trang điện thoại có test riêng bằng Playwright với viewport điện thoại.
- Người dùng thử bằng tay trên điện thoại thật qua WiFi và Tailscale.

## 8. Người dùng đã xác nhận (2026-12-06)

- Trang dùng được qua cả WiFi lẫn Tailscale.
- Mặc định chỉ duyệt được qua cổng loopback (Tailscale). Mỗi lần duyệt cần PIN.
- Cài đặt có công tắc "Cho duyệt qua mạng nội bộ", mặc định tắt. Khi bật, cổng mạng nội bộ cũng nhận lệnh duyệt, vẫn cần PIN.
- Lúc bật, app cảnh báo: trên http thường, PIN và token đi không mã hóa. Ai nghe được mạng có thể dùng lại chúng.
- Tắt công tắc thì luật cũ có hiệu lực ngay.
- Gate trên điện thoại mở rộng quyền so với spec Discord (ở đó gate chỉ Desktop quyết). Điều kiện đi kèm: phải có PIN, và `decided_by` ghi tên máy.
- 2026-12-06, port mạng nội bộ đi theo địa chỉ của máy (IKE-201). Người dùng chọn phương án này sau khi được nói rõ rằng trang sẽ mở bằng http thường ở bất kỳ WiFi nào máy vào. Host kiểm địa chỉ mỗi 5 giây:
  - địa chỉ đổi: đóng listener cũ, mở listener mới trên địa chỉ mới;
  - không còn địa chỉ: đóng listener, và Cài đặt nói lý do.
  - Port chính và hội thoại giữ nguyên.
  - Địa chỉ mới là một origin mới, nên điện thoại phải gắn lại. Máy cũ vẫn nằm trong danh sách và vẫn tính vào giới hạn 10 máy, cho tới khi bị thu hồi.
  - Câu hỏi đó chỉ nói về xem và chat. Quyền duyệt được hỏi riêng, ở mục dưới.
- 2026-12-06, công tắc "Cho duyệt qua mạng nội bộ" tự tắt khi địa chỉ mạng nội bộ đổi. Xem và chat vẫn đi theo máy. Muốn duyệt qua WiFi ở mạng mới, người dùng phải bật lại công tắc trong Cài đặt và xác nhận cảnh báo. Luật thật: công tắc tắt khi địa chỉ của máy đổi hoặc mất. Nếu một mạng khác cho máy đúng địa chỉ cũ (ví dụ 192.168.1.5 ở nhà và ở quán), host không phân biệt được, và công tắc vẫn bật (mục 11).

## 9. Chưa kiểm

- `tailscale serve` giữ nguyên `Host` hay đổi, và `Origin` của trang qua nó.
- macOS có hỏi tường lửa khi host nghe địa chỉ mạng nội bộ khi app đóng không. Cách tìm địa chỉ mạng nhà chỉ mới thử trên một máy Mac (cho ra 192.168.x); listener mạng nội bộ chưa được chạy thật.
- Trình duyệt iOS và Android với trang http thường, và PWA sau Tailscale HTTPS.
- Port mạng nội bộ đi theo địa chỉ của máy (IKE-201). Chưa thử đổi mạng thật: test chỉ giả địa chỉ biến mất rồi có lại trên 127.0.0.1.
- Công tắc duyệt qua mạng nội bộ tắt cả khi địa chỉ mất. Có thể mỗi lần máy ngủ hoặc rớt WiFi, nó sẽ tắt. Chưa thử ngủ rồi thức thật.

## 10. Đã làm

D1 bước 1 (211d292): lõi trả lời không còn phụ thuộc kênh (`phone_answer`). Discord và trang dùng chung một lần gọi Claude tại một lúc.

D1 bước 2 (IKE-191), phía host:

- Cổng điện thoại nằm trong `host/tasks/phone_web.rs`. Nó chỉ nghe 127.0.0.1, thử port 47822 trước. Máy chủ HTTP là phần chung với API: `read_request` nhận một hàm kiểm `Host` và `Origin` trước khi đọc thân yêu cầu. API vẫn từ chối mọi `Origin` như trước.
- `Host` hợp lệ gồm `127.0.0.1:<port>`, `localhost:<port>`, cùng tên `*.ts.net` người dùng điền (có hoặc không có `:443`). `Origin`, nếu có, phải là `http://` hoặc `https://` của một tên trong danh sách đó.
- Gắn máy:
  - `POST /pair {code, name}` dùng mã 6 số do app tạo (`phone_web.pair`). Mã sống 10 phút, dùng một lần. Sai 5 lần thì mã hủy.
  - Token có dạng `iktp_` cộng 256 bit ngẫu nhiên. Host chỉ lưu SHA-256 của nó, trong bảng `phone_devices` (migration 18).
  - Tối đa 10 máy.
  - Token API (`ikt_`) không dùng được ở cổng này. Token máy không dùng được ở API.
- Đường dẫn:
  - `GET /v1/overview`: lần chạy, task và gate đang chờ, không kèm prompt.
  - `POST /v1/messages`: trả `202`.
  - `GET /v1/messages?after=<n>`: trang poll thường, khoảng 1,5 giây một lần, không long-poll. Lần gọi này không ghi `phone.call` vào nhật ký và không cập nhật lần dùng cuối của máy, để nhật ký không bị đầy.
- Port 47822 đang bận thì cổng nghe ở port khác, và trạng thái báo lỗi: `tailscale serve` phải trỏ tới port mới.
- Giới hạn:
  - Một worker trả lời, hàng đợi 8.
  - Mỗi máy tối đa 3 tin đang chờ trả lời. Quá thì trả `429`.
  - Mỗi máy giữ 60 tin.
  - Hội thoại mất khi trang tắt hoặc host dừng.
- Đề xuất từ trang (bản D1):
  - Đề xuất được ghi dưới `phone-web:<id máy>`, kèm tên máy. Nó chờ duyệt trong app, ở Agents › Task.
  - Trang không có mã duyệt, và mã gõ trên trang không bao giờ được đọc như một lời duyệt. Nút duyệt kèm PIN thuộc D2.
  - Thu hồi một máy thì token của máy đó chết ngay, và các đề xuất đang chờ của nó bị từ chối. Đề xuất mà máy đã gửi nhưng Claude chưa trả lời xong lúc thu hồi cũng bị từ chối.
- Lệnh host `phone_web.status/enable/pair/set/revoke` dưới cap `phone.web`. Desktop không gửi các lệnh này tới host chưa có cap đó.
- Host không tự dừng vì rảnh khi trang đang bật.
- Trang tĩnh viết tay nằm ở `src-tauri/phone-web/`, gồm chat và danh sách xem. Mọi phản hồi đều có CSP `default-src 'self'`, `nosniff`, `no-referrer` và `no-store`.

D1 bước 3 (IKE-191):

- Cài đặt › Tích hợp › Điện thoại: tab "Bot điện thoại" đổi tên thành "Điện thoại". Tab này có hai card: bot Discord và card "Trang điện thoại" mới. Card mới gồm:
  - công tắc bật trang;
  - lệnh `tailscale serve --bg <port>` (cú pháp lấy từ tài liệu của Tailscale) và ô tên `*.ts.net`;
  - công tắc mạng nội bộ, có hộp cảnh báo trước khi bật;
  - nút tạo mã gắn, mã hiện cho tới khi có máy gắn;
  - danh sách máy đã gắn, kèm lần dùng cuối, thu hồi từng máy.
- Mạng nội bộ (migration 19, mặc định tắt):
  - Khi bật, trang nghe thêm ở port 47823, trên đúng địa chỉ của máy trong mạng nhà. Đó là địa chỉ mà route mặc định đi ra, và chỉ nhận địa chỉ private, nên không lấy địa chỉ tailnet.
  - Port này chỉ nhận `Host` là chính địa chỉ đó.
  - Mỗi request mang cờ `lan`, ghi vào `phone.call`. D2 dùng cờ này để chặn duyệt.
  - Bật hoặc tắt mạng nội bộ chỉ mở hoặc đóng listener của mạng nội bộ. Port chính (nơi `tailscale serve` trỏ tới) và hội thoại giữ nguyên.
- `phone_web.set` không đổi trường nào không được gửi. Chuỗi rỗng xóa tên `*.ts.net`.

D1 bước 4 (IKE-191):

- `src/lib/phoneWeb.check.ts` (chạy trong `npm run check`): các biến màu trong `:root` của `src-tauri/phone-web/app.css` phải khớp giá trị trong `src/index.css`, nên trang điện thoại không lệch khỏi token của app.
- Trang hoàn thiện:
  - lỗi của host được viết lại bằng tiếng Việt;
  - khi gặp 401 (máy đã bị thu hồi), trang quên token và quay về màn gắn;
  - tên máy được đoán từ user agent;
  - Enter gửi, Shift+Enter xuống dòng;
  - có dòng "Bot đang trả lời…";
  - poll 1 giây khi đang chờ câu trả lời, 3 giây khi không, và dừng khi trang bị ẩn;
  - phần Tình hình tự làm mới mỗi 10 giây;
  - nút và ô nhập cao 44px, chữ trong ô 16px để iOS không phóng to.
- Nút "Quên máy này" hỏi lại trước khi quên. Nó chỉ làm trình duyệt quên token. Token vẫn dùng được trên host cho tới khi máy bị thu hồi trong app.
- `e2e/phone-web.spec.ts`: Playwright với viewport iPhone 13 và API giả. Các file trang được phục vụ với CSP của host. Test kiểm mã sai, gắn máy, chat cùng dòng đang trả lời, không tràn ngang, Tình hình hiện chữ chứ không hiện markup, thu hồi thì trang quay về màn gắn và nói lý do, mỗi tin nhắn chỉ hiện một lần, "Quên máy này" hỏi trước khi quên, và trang không có lỗi script hay lỗi CSP.
- Lỗi "đủ số điện thoại" khi gắn có câu riêng, không bị gộp vào "mã không đúng".

D1 xong. Chưa kiểm trên máy thật:

- `tailscale serve` có giữ nguyên `Host` hay không;
- macOS có hỏi firewall khi port mạng nội bộ mở hay không;
- trang chạy với host thật trong trình duyệt (test chỉ dùng API giả; các trường và trạng thái đã được so tay với `phone_web.rs`);
- trang trên một điện thoại thật.

## 11. Thiết kế D2 (IKE-192)

Host:

- Migration 20 thêm vào `phone_web` các cột:
  - `pin_hash`, `pin_salt`: PIN được băm SHA-256 với một salt ngẫu nhiên. Host không giữ PIN.
  - `pin_wrong`: số lần nhập sai, tính chung cho mọi máy (sau `tailscale serve`, mọi yêu cầu đến từ cùng một IP). Tới 5 lần thì khóa duyệt từ điện thoại. Chỉ app mở khóa được, và mở khóa thì đếm lại từ 0. Nhập đúng PIN cũng đếm lại từ 0.
- Các cột PIN, `pin_wrong` và `lan_approve_ip` được ghi bằng `UPDATE` riêng từng cột, không ghi lại cả hàng. Việc kiểm khóa, so PIN và tăng đếm sai chạy dưới một mutex, nên nhiều yêu cầu song song không vượt được giới hạn 5 lần.
  - `lan_approve_ip`: địa chỉ mạng nội bộ lúc người dùng bật "Cho duyệt qua mạng nội bộ". Không có giá trị nghĩa là công tắc tắt.
- Một yêu cầu duyệt đến từ port mạng nội bộ chỉ được nhận khi `lan_approve_ip` bằng địa chỉ của listener đang nghe. Mỗi lần listener mạng nội bộ mở trên một địa chỉ khác `lan_approve_ip`, hoặc không mở được, host xóa `lan_approve_ip`, nên công tắc tự tắt. Điều này xảy ra khi máy đổi mạng, mất mạng, hoặc host khởi động lại ở một mạng khác. Cách này đúng cả khi host khởi động lại ở một mạng khác.
- Giới hạn: hai mạng khác nhau có thể cho máy cùng một địa chỉ (ví dụ 192.168.1.5 ở nhà và ở quán). Trường hợp đó host không phân biệt được. Muốn phân biệt phải đọc thêm gateway hoặc tên WiFi; chưa làm.
- `GET /v1/overview` thêm:
  - `proposals`: các đề xuất đang chờ của chính máy này (owner `phone-web:<id>`) và, từ H3, của bot Discord (owner `phone-bot`, đánh dấu `from: "discord"`; xem "D2 sau H3" dưới). Mỗi đề xuất gửi đủ những gì người dùng duyệt: loại, tiêu đề, thư mục, prompt (task), hoặc quy trình, ticket, việc và cách chạy (run, cùng dòng mà thẻ Discord hiện);
  - mỗi gate kèm tiêu đề task, và tên lần chạy với gate chặng;
  - `canDecide`: có PIN, chưa khóa, và (port loopback, hoặc port mạng nội bộ với công tắc duyệt hợp lệ).
- `POST /v1/decide` nhận `{kind: "proposal"|"gate", id, approve, pin}`. Cả duyệt lẫn từ chối đều cần PIN. Mỗi lỗi có một `code` để trang phân biệt (`lan`, `no_pin`, `locked`, `wrong_pin`, `not_found`, `decided`; từ H3 thêm `app_only`, `profile_changed`, và lần duyệt một đề xuất còn mang `profileRev`). Các bước kiểm theo thứ tự:
  1. Yêu cầu từ mạng nội bộ mà công tắc duyệt không hợp lệ: 403.
  2. Chưa đặt PIN: 403.
  3. Đã khóa: 423.
  4. PIN sai: 403, và tăng đếm sai.
  5. Không có đề xuất hoặc gate đó, hoặc đề xuất không phải của máy này (từ H3: cũng không phải của bot Discord): 404.
  6. Đã được quyết định rồi: 409.
- Đề xuất: phần thân của `phone_decide` (bot Discord; từ H3 là `phone_decide_request`, còn `phone_decide` thành `phone_command` và không còn duyệt) được tách thành một hàm dùng chung, nhận request đã tìm được. Duyệt task thì tạo task, chưa chạy. Duyệt chạy quy trình thì chạy theo hồ sơ của bot. `decided_by` là `phone:<tên máy>`.
- Đề xuất của trang hết hạn sau 30 phút, như đề xuất có mã của Discord. Sau đó chúng bị từ chối với lý do `expired`, cả trên trang lẫn trong app.
- Gate: phần thân của `gate_decide` được tách thành một hàm riêng tư nhận `by`. Desktop vẫn gọi với `desktop`; điện thoại gọi với `phone:<tên máy>`. `gate_decide` vẫn từ chối mọi client không phải Desktop.
- Nhật ký: `phone.decided` (máy, loại, id, quyết định), `phone.pin_wrong`, `phone.pin_locked`. Không bao giờ ghi PIN.
- `phone_web.set` thêm hai trường:
  - `pin`: chuỗi rỗng xóa PIN; nếu có, PIN phải từ 6 tới 12 chữ số. Đặt PIN mới thì đếm sai về 0 và mở khóa.
  - `lanApprove`: chỉ bật được khi listener mạng nội bộ đang nghe; bật thì ghi lại địa chỉ hiện tại.
- Lệnh mới `phone_web.unlock`. State thêm `pinSet`, `pinLocked`, `lanApprove`. State có thêm cờ `approvals`, chỉ host mới gửi. Với một host cũ, cờ này là false, nên Cài đặt không hiện ô PIN. Ngoài ra, `phone_web.set` của host cũ từ chối trường lạ (`deny_unknown_fields`), nên không có chuyện PIN bị bỏ qua mà không báo.

Cài đặt:

- Ô đặt PIN (`type=password`, `inputmode=numeric`), nút xóa PIN, dòng báo "Đã khóa" kèm nút mở khóa.
- Công tắc "Cho duyệt qua mạng nội bộ", chỉ hiện khi mạng nội bộ đang bật. Trước khi bật có hộp cảnh báo: trên http thường, PIN và token đi không mã hóa; công tắc tự tắt khi địa chỉ của máy đổi hoặc mất, nhưng không biết được một mạng khác cho máy đúng địa chỉ cũ.

Trang:

- Tab Tình hình có thêm "Đề xuất của bot" (từ H3 gồm cả đề xuất từ Discord, ghi "từ Discord"). Đề xuất và gate có nút Duyệt và Từ chối khi `canDecide` đúng. Khi không, trang ghi lý do: chưa có PIN, đã khóa, hoặc đang ở mạng nội bộ nên phải duyệt qua Tailscale.
- Bấm nút thì một form hỏi PIN hiện ra. Form có `autocomplete=off` và xóa PIN ngay sau khi gửi. Trang không lưu PIN. Khi `canDecide` sai, form PIN không bao giờ hiện, để PIN không đi qua mạng rồi mới bị từ chối.

Các bước:

1. Host: PIN, khóa, công tắc duyệt mạng nội bộ, `/v1/decide`, tách hàm dùng chung cho đề xuất và gate, test Rust. Đã xong: 3 test mới. Test thứ nhất: PIN và khóa, gồm 12 lần đoán song song mà chỉ 4 lần được tính là sai trước khi khóa. Test thứ hai: đề xuất của chính máy, có đủ nội dung, và không quyết được đề xuất của máy khác. Test thứ ba: mạng nội bộ duyệt được chỉ ở địa chỉ được cho phép, và đổi địa chỉ thì tắt.
2. Cài đặt: PIN, mở khóa, công tắc duyệt mạng nội bộ, e2e. Đã xong:
   - Ô PIN chỉ nhận chữ số, cần từ 6 chữ số mới lưu được, và được xóa trắng sau khi lưu.
   - Xóa PIN và bật duyệt qua mạng nội bộ đều hỏi lại trước. Hộp cảnh báo nói rõ giới hạn trùng địa chỉ.
   - Dòng "Đã khóa duyệt" có nút mở khóa.
   - Với host cũ (không có cờ `approvals`), Cài đặt không hiện phần nào của D2.
   - Khi đề xuất được duyệt trên trang mà không làm được, lý do được trả về ngay cho trang, không nằm trong card bot Discord.
   - `/v1/decide` trả thêm `state`: `approved`, `rejected`, hoặc `failed` khi đã duyệt mà không làm được.
   - Khi trang đang bật, card trong Cài đặt đọc lại state mỗi 4 giây. Vì vậy những gì host tự đổi (khóa duyệt, công tắc duyệt tự tắt, địa chỉ mới) hiện ra mà không cần mở lại tab.
3. Trang: nút duyệt, form PIN, Playwright. Đã xong:
   - Tab Tình hình có "Đề xuất của bot" với đủ nội dung. Prompt dài cuộn trong khung riêng.
   - Gate kèm tiêu đề task và lần chạy.
   - Mỗi mục có nút Duyệt và Từ chối khi `canDecide` đúng. Khi không, trang ghi lý do và không hiện form PIN.
   - Có một form PIN duy nhất, nằm ngoài các danh sách. Lần làm mới 10 giây dừng trong lúc form mở. PIN được xóa khỏi ô ngay khi gửi và không lưu ở đâu.
   - Các lỗi `wrong_pin` (còn mấy lần), `locked`, `decided`, `not_found`, `lan` và `no_pin` đều có câu riêng.
   - Khi đã duyệt mà không làm được (`failed`), câu trả lời hiện màu lỗi.

### D2 sau H3 (IKE-275, 2026-12-10)

Chat Discord không còn duyệt được ([h3-bot-approval-spec.md](h3-bot-approval-spec.md), quyết định D3 của `docs/product-goal-v3-plan.md`), nên trang điện thoại là nơi duyệt đề xuất của bot bằng PIN, cạnh Agents › Task trong app. Những gì đổi so với D2 ở trên:

- **Hai nguồn.** `GET /v1/overview` liệt kê mọi đề xuất đang chờ của bot Discord (owner `phone-bot`) cùng đề xuất của chính máy, mỗi đề xuất có `from` là `phone` hay `discord`, đủ nội dung như thẻ Discord. Trang ghi "từ Discord" dưới đề xuất của bot. `POST /v1/decide` nhận cả hai nguồn; một máy vẫn không quyết được đề xuất của trang điện thoại khác, còn hai máy đều quyết được đề xuất của Discord. PIN, khóa 5 lần, cổng loopback hay công tắc mạng nội bộ như D2; `decided_by` là `phone:<tên máy>`; một lần chạy vẫn qua luật không giám sát của host.
- **Ký tự ẩn.** Đề xuất mà chữ có ký tự điều khiển (trừ xuống dòng), ký tự rộng bằng không, ký tự đổi chiều chữ hay ký tự chọn biến thể, hoặc có xuống dòng trong tiêu đề, ticket, quy trình hay thư mục, được overview đánh dấu `appOnly: true`, dù do Discord hay do chính trang gửi. Trang chỉ cho từ chối và ghi "Đề xuất này chỉ duyệt trong ikeTerm (Agents › Task)."; `POST /v1/decide` từ chối lần duyệt với 403 `app_only` và đề xuất vẫn chờ. Đề xuất của Discord chỉ quá dài để có mã trên thẻ thì duyệt được trên trang, trang hiện hết.
- **Gắn với điều đã hiện.** Overview mang `profileRev`, bản băm của hồ sơ chạy (thư mục và cách chạy). Trang gửi lại nó cùng lần duyệt. Thiếu hay cũ (hồ sơ đã lưu lại giữa chừng) thì host trả 409 `profile_changed`, không tạo gì, đề xuất vẫn chờ, và trang hiện "Hồ sơ chạy đã đổi; xem lại đề xuất." rồi tải lại. Lần từ chối không cần `profileRev`.
- Kết quả tới chat Discord qua báo cáo sẵn có khi việc xong (`xong`, `bị lỗi`, `đã bị hủy`).
- Kiểm: `a_discord_proposal_is_approved_on_the_page_with_the_pin`, `a_proposal_with_a_hidden_character_is_only_rejected_on_the_page`, `an_approval_shown_an_old_profile_is_refused` (Rust, `phone_web.rs`), `e2e/phone-web.spec.ts`.

## 12. Thiết kế D3 (IKE-193)

Người dùng chọn ngày 2026-12-06:

- Service worker chỉ lưu khung trang. Dữ liệu (tin nhắn, task, đề xuất) không bao giờ được lưu trên điện thoại.
- Cài đặt tự dò Tailscale, chỉ đọc. App không bao giờ tự chạy `tailscale serve`.
- Icon khi cài là icon ikeTerm hiện có.

Trang:

- Thêm `/manifest.webmanifest`: tên ikeTerm, `display: standalone`, màu nền và màu theme theo token của app, icon 192 và 512. Icon 192 được thu nhỏ từ `icons/icon.png`, vì Chrome cần đúng cỡ 192 và 512 mới cho cài. Thêm `apple-touch-icon` cho iOS.
- Thêm `/sw.js`. Khi cài, nó lưu khung trang (`/`, `/app.js`, `/app.css`, các icon).
- Với khung trang, service worker hỏi mạng trước. Có bản mới thì lấy bản mới, nên host lên đời thì trang lên đời theo. Không có mạng thì dùng bản đã lưu, và trang hiện "Không kết nối được tới máy". Mọi đường dẫn khác (`/v1/*`, `/pair`) đi thẳng tới mạng và không bao giờ được lưu.
- Trang chỉ đăng ký service worker khi có secure context. Trên http thường của mạng nội bộ, trình duyệt không cho đăng ký, và trang vẫn chạy như cũ.
- CSP `default-src 'self'` đã cho phép cả manifest lẫn worker cùng nguồn.

Cài đặt:

- Lệnh Tauri `tailscale_status(port)` chạy ở phía Desktop, cùng máy với host. Nó chạy `tailscale status --json` và `tailscale serve status --json`, mỗi lệnh tối đa 5 giây, chỉ đọc.
- Nó tìm lệnh `tailscale` theo thứ tự: PATH của shell đăng nhập; trên macOS, `/Applications/Tailscale.app/Contents/MacOS/Tailscale`; trên Windows, `C:\Program Files\Tailscale\tailscale.exe`.
- Kết quả gồm: đã cài chưa, đang chạy và đăng nhập chưa (`BackendState` là `Running`), tên `*.ts.net` của máy (`Self.DNSName`), và có handler `Proxy` nào trỏ tới `127.0.0.1:<port>` hoặc `localhost:<port>` không.
- Card hiện trạng thái đó. Nếu tên dò được khác tên đã lưu, card có nút "Dùng tên này". Card cũng có các bước hướng dẫn: cài Tailscale trên cả hai máy cùng tài khoản; bật HTTPS cho tailnet nếu Tailscale yêu cầu; chạy lệnh serve; mở trang trên điện thoại rồi gắn máy; cài như app (iOS: Safari › Chia sẻ › Thêm vào MH chính; Android: Chrome › menu › Cài đặt ứng dụng).
- Card dò Tailscale một lần khi mở, và thêm một lần mỗi khi bấm "Kiểm tra lại". Việc đọc state mỗi 4 giây không chạy lệnh Tailscale.

Chưa kiểm:

- Trên iOS, app cài ra màn hình chính có thể không dùng chung bộ nhớ với Safari. Vì vậy hướng dẫn bảo cài app trước rồi mới gắn máy: gắn trong Safari rồi mới cài thì có thể phải gắn lại, và tốn thêm một chỗ trong giới hạn 10 máy.
- Sau `tailscale serve`, khi host dừng, có lẽ Tailscale trả về lỗi HTTP (502) chứ không làm hỏng kết nối. Service worker xử lý được cả hai trường hợp, nhưng chưa thử với Tailscale thật.
- Lệnh `tailscale status` chạy với `--peers=false` để không đọc cả tailnet. Chưa kiểm cờ này trên một máy thật.
- Trường `AllowFunnel` lấy theo mã nguồn của Tailscale, chưa kiểm trên máy thật. Từ IKE-200, trang chỉ cảnh báo khi `AllowFunnel` bật đúng cho mục `tên:cổng` có handler trỏ tới cổng của trang điện thoại; Funnel chỉ mở cổng webhook thì không cảnh báo.
- Máy này không cài Tailscale. Dạng JSON của `tailscale status --json` và `serve status --json` lấy theo cấu trúc trong mã nguồn Tailscale (`ipnstate.Status`, `ipn.ServeConfig`), chưa đọc từ một máy thật. Test dùng JSON mẫu.

Đã làm (IKE-193):

- Host phục vụ thêm `/sw.js`, `/manifest.webmanifest`, `/icon-192.png` và `/icon-512.png`, cùng header an ninh, không cần token. Có test Rust cho việc này.
- `phoneWeb.check.ts` kiểm màu trong manifest và `theme-color` khớp màu nền của trang.
- `src-tauri/src/tailscale.rs` có lệnh Tauri `tailscale_status`. Lệnh chỉ trả 5 trường. Cái gì không đọc được thì là `null`, không bao giờ là "không". Port được so chính xác. Có 2 test với JSON mẫu.
- Card Tailscale trong Cài đặt: trạng thái, nút "Dùng tên này", nút "Kiểm tra lại", cảnh báo Funnel, 4 bước hướng dẫn, và lệnh serve. Có e2e.
- Playwright với một server thật trên 127.0.0.1:
  - service worker chạy, không có lỗi script hay CSP;
  - cache chỉ chứa 6 file khung trang;
  - khi server trả 502 cho mọi thứ (như `tailscale serve` khi host dừng), trang vẫn mở từ cache, cache vẫn giữ bản tốt, và tab Chat báo "Không kết nối được tới máy";
  - khi server tắt hẳn, trang vẫn mở từ cache và báo như trên ở cả Chat lẫn Tình hình.
- Trang hiểu 502 và 504 là "không kết nối được". Tab Chat hiện câu đó khi không đọc được tin nhắn, và xóa nó ở lần đọc được kế tiếp.
- `read_serve` tìm `Proxy` và `AllowFunnel` ở mọi độ sâu của JSON, nên một cấu hình lồng sâu hơn vẫn được thấy. Khi không thấy, câu chữ là "Chưa thấy", không phải "chưa trỏ".
- Nếu `status --json --peers=false` lỗi, lệnh chạy lại một lần không có cờ đó.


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
- Duyệt bằng nút (D2, sau C2): nút Duyệt/Từ chối cho đề xuất của bot (task, chạy quy trình) và cho gate đang chờ. Duyệt là một lệnh của host, không phải của model; đề xuất đã lưu ở host (C2), dùng một lần, hết hạn.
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
  - Câu hỏi đó chỉ nói về xem và chat. Chưa hỏi người dùng có cho "Cho duyệt qua mạng nội bộ" đi theo máy sang mạng lạ không: hỏi trước D2.

## 9. Chưa kiểm

- `tailscale serve` giữ nguyên `Host` hay đổi, và `Origin` của trang qua nó.
- macOS có hỏi tường lửa khi host nghe địa chỉ mạng nội bộ khi app đóng không. Cách tìm địa chỉ mạng nhà chỉ mới thử trên một máy Mac (cho ra 192.168.x); listener mạng nội bộ chưa được chạy thật.
- Trình duyệt iOS và Android với trang http thường, và PWA sau Tailscale HTTPS.
- Port mạng nội bộ đi theo địa chỉ của máy (IKE-201). Chưa thử đổi mạng thật: test chỉ giả địa chỉ biến mất rồi có lại trên 127.0.0.1.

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

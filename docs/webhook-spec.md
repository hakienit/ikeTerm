# Webhook vào (IKE-200)

Nguồn: `docs/product-goal-v2.1.md`, P8, mission 10 và M8. Webhook ra đã có qua extension.

## 1. Quyết định của người dùng (2026-12-07)

- **Đường mạng:** Tailscale Funnel.
  - Host nghe webhook trên một cổng cố định ở 127.0.0.1.
  - Người dùng tự bật `tailscale funnel --bg --https=8443 http://127.0.0.1:47824`.
  - App chỉ hiện lệnh và kiểm tra trên máy này.
- **Tác dụng:** webhook chỉ đánh thức một monitor của host.
  - Monitor tự fetch bằng token của host, so sánh, rồi đề xuất hoặc chạy theo quy tắc đã duyệt.
  - Không tin và không đọc nội dung payload.
- **Nguồn:** GitHub và Linear. Mỗi monitor có secret riêng.

## 2. Điều đã kiểm

- Funnel bật theo cổng, không theo đường dẫn. Funnel chỉ nghe được các cổng 443, 8443 và 10000.
  - Trang điện thoại dùng `tailscale serve`, nên webhook dùng cổng công khai 8443, không đụng cổng của trang điện thoại.
  - Tắt Funnel: `tailscale funnel --bg --https=8443 off`.
- GitHub ký bằng header `X-Hub-Signature-256: sha256=<hex>`: HMAC-SHA256 của body thô. Test dùng giá trị mẫu GitHub công bố.
- Linear ký bằng header `Linear-Signature: <hex>`, cùng thuật toán.
  - Linear coi mọi mã khác 200 là giao lỗi: thử lại tối đa 3 lần (sau 1 phút, 1 giờ, 6 giờ) rồi có thể tắt webhook. Linear chờ tối đa 5 giây. Vì vậy host trả 200, không trả 202; GitHub nhận mọi mã 2xx.
  - Secret của Linear hiện ở trang chi tiết webhook, nên người dùng dán secret đó vào ikeTerm.
  - GitHub cho người dùng nhập secret, nên host tự tạo một secret và đưa ra đúng một lần.

## 3. Thiết kế

- **Cổng.** Cổng 47824 trên 127.0.0.1. Host nghe khi có monitor dùng webhook.
  - Cổng bị chiếm thì báo lý do trên monitor, không lấy cổng khác: lấy cổng khác thì đường Funnel hỏng mà không ai biết.
  - Mọi host có monitor webhook đều nghe, kể cả host từ xa.
- **Đường dẫn.** `POST /webhook/<id monitor>`.
- **Chữ ký là cửa duy nhất.**
  - Host không kiểm header Host, vì qua Funnel thì Host là tên tailnet.
  - Monitor không có, secret không có, hay chữ ký sai đều nhận cùng một câu trả lời 401.
  - Lần bị từ chối được đếm, không ghi log từng lần.
  - Số kết nối có giới hạn. Body tối đa 1 MB; lớn hơn thì trả 413.
- **Đánh thức.**
  - Chữ ký đúng và monitor đang bật thì monitor được đánh dấu "đã đánh thức", và host trả 200 ngay. Lịch chạy (5 giây một lần) chạy monitor ở nhịp kế tiếp và ghi `monitor.woken`.
  - Dấu được xoá trước khi fetch, nên một webhook đến trong lúc fetch sẽ cho thêm một lần chạy.
  - Hai lần chạy do webhook cách nhau ít nhất 30 giây.
  - Monitor đang tắt thì không được đánh thức.
  - Monitor kiểu lịch (cron) không nhận webhook: lịch đề xuất mỗi lần chạy, nên mỗi webhook sẽ thành một đề xuất.
- **Secret.**
  - Secret nằm trong keychain của host (`webhook:<id>`). Sandbox chặn các lần chạy đọc nó.
  - Secret không bao giờ nằm trong bản ghi monitor, danh sách, log hay thông báo lỗi.
  - Lệnh `monitor.webhook_secret` chỉ Desktop đã chứng minh mới gọi được. Không đưa giá trị thì host tạo secret và trả về một lần. Có giá trị (8 đến 256 ký tự in được) thì host lưu giá trị đó.
  - Xoá monitor thì xoá luôn secret của nó.
- **Quy tắc.** Trường `webhook` và các trường webhook do host nói không vào hash của quy tắc. Bật webhook không làm quy tắc đã duyệt mất hiệu lực.
- **Host nói về mỗi monitor:** đã có secret chưa, cổng đang nghe hoặc lý do không nghe, lần cuối nhận webhook, và số lần từ chối từ khi host chạy.
- **Mất webhook chỉ tốn thời gian.** Lịch chạy vẫn giữ (`everySec` vẫn bắt buộc). Vì vậy host không lọc trùng theo id lần giao và không kiểm timestamp.

## 4. Giao diện (W2)

- Form monitor chạy trên host có ô "Đánh thức bằng webhook" (Không, GitHub, Linear). Monitor kiểu lịch không có ô này.
- Lưu xong mà host chưa có secret thì hộp cài webhook tự mở. Host bản cũ bỏ trường webhook thì app báo cần cập nhật host.
- Hộp cài webhook:
  - tình trạng do host nói;
  - bước 1, secret: GitHub thì host tạo và app hiện đúng một lần, không lưu ở đâu trong app; Linear thì dán signing secret;
  - bước 2, lệnh Funnel và kiểm trên máy này: Funnel có mở cổng 8443 tới đúng cổng 47824 không;
  - bước 3, URL `https://<tên máy>.ts.net:8443/webhook/<id>`; host xa thì người dùng thay tên máy;
  - bước 4, cách tạo webhook trên GitHub hoặc Linear, chỉ chọn sự kiện monitor đọc.
- Đổi nguồn (GitHub sang Linear hay ngược lại) hoặc bỏ webhook thì host xoá secret: secret của nguồn này không ký cho nguồn kia. Tạo secret mới cho GitHub thì hỏi trước, vì webhook đang chạy sẽ bị từ chối tới khi dán secret mới.
- Thẻ monitor có badge webhook (chưa có secret, không nghe được, lần nhận cuối) và số lần từ chối.
- Trang điện thoại chỉ cảnh báo Funnel khi Funnel mở chính trang điện thoại, không cảnh báo khi Funnel chỉ mở cổng webhook.

## 5. Các gói

| Gói | Việc | Ticket |
|---|---|---|
| W1 | Host nhận webhook có chữ ký và đánh thức monitor; lệnh secret | IKE-215 |
| W2 | Giao diện: nguồn, secret, URL, hướng dẫn Funnel, kiểm Funnel trên máy này; thẻ hiện lần nhận cuối và số lần từ chối | IKE-216 |

## 6. Chưa kiểm được ở đây

- Máy phát triển không có Tailscale.
- Proxy của Funnel có thể gửi body dạng chunked, và host sẽ từ chối. Điều này cần kiểm với Funnel thật.
- GitHub và Linear có nhận URL có cổng 8443 không.
- Linear có cho người dùng tự đặt secret không: trang tài liệu không nói. Thiết kế nhận cả hai cách (dán secret của Linear, hoặc tạo trong ikeTerm).
- Lần giao thật từ Linear, và host trên Windows.
- Kiểm Funnel trên máy này và cảnh báo Funnel của trang điện thoại đọc JSON của `tailscale serve status` theo mã nguồn Tailscale, chưa có máy thật. Cảnh báo trang điện thoại giờ cần đúng mục `tên:cổng` trỏ tới trang.
- Kiểm tay rẻ nhất: tạo webhook trên GitHub, GitHub gửi ping ngay; "Lần nhận cuối" phải hiện.
- 16 kết nối chậm có thể giữ hết chỗ trong 10 giây: lần giao bị chậm, nhưng sự kiện không mất vì lịch vẫn chạy.

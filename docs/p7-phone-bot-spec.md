# Phase 7, gói C: bot trên điện thoại qua Discord (C1 đến C4)

Spec chốt 2026-12-06. Người dùng chọn:

- kênh đầu tiên là Discord; Microsoft Teams là một lựa chọn cho sau (mục 8);
- bot chạy trong host thường trú, nên trả lời cả khi cửa sổ ikeTerm đã đóng;
- việc bot đề xuất được duyệt ngay trên điện thoại: gõ mã trước, nút bấm sau (cả hai);
- giọng nói: bàn phím điện thoại đọc chính tả (ra chữ, không làm gì thêm), và tin nhắn thoại chuyển thành chữ bằng model chạy trên máy.

## 1. Giới hạn nói thẳng

- "Mọi lúc mọi nơi" chỉ đúng khi Mac bật, không ngủ và có mạng.
- Mọi tin nhắn và câu trả lời (tên task, trạng thái chạy, đường dẫn repo) đi qua máy chủ của Discord. Người dùng bật kênh này một cách rõ ràng; mặc định tắt.
- Chỉ host của máy này, không phải host ở xa.

## 2. Những điều đã kiểm trong tài liệu Discord

- Cú bấm nút (message component) tới bot theo hai cách loại trừ nhau: Gateway (websocket, mặc định) hoặc một địa chỉ web công khai (Interactions Endpoint URL). Không có đường REST để nhận cú bấm. Nên C2 duyệt bằng mã gõ (REST), C4 thêm nút bằng Gateway.
- Bot đọc được nội dung tin nhắn riêng (DM) mà không cần quyền `MESSAGE_CONTENT`: "Content in DMs with the app" là ngoại lệ.
- Tin nhắn tối đa 2000 ký tự. Hạn mức: 50 yêu cầu mỗi giây cho cả bot; theo từng route thì đọc header, không ghi cứng số; gặp 429 thì chờ `Retry-After`.
- Header `User-Agent: DiscordBot ($url, $version)` là bắt buộc; dùng tên chung, không có tên người dùng hay dự án riêng tư.
- Tin nhắn thoại là tin có cờ `1 << 13`, một tệp âm thanh Opus trong OGG, 1 kênh, 48 kHz. Tài liệu không nói thời hạn của đường dẫn tệp; tải ngay khi thấy tin.
- Chưa kiểm được: ai được DM bot (có cần chung server không). C1 kiểm bằng tay với bot thật.

## 3. Cấu trúc

- Lõi bot nằm trong host (một module cho cả hai cấu hình build, kể cả không có `gui`). Page `bot.ts` và lõi Rust dùng chung một bộ kiểm; hai bản kiểm đề xuất không được lệch nhau, nên có test chạy cùng một bộ ví dụ.
- Lần gọi Claude giống bot trong app (`--tools ""`, `--strict-mcp-config`, `--no-session-persistence`, `--setting-sources user`, thư mục riêng, JSON schema), không đi qua adapter của host vì adapter luôn ghi file session. Tài khoản là tài khoản hệ thống của máy (như một lần chạy của host khi không có Desktop gửi tài khoản).
- Kênh là một giao diện nhỏ (`poll` lấy tin mới, `send` gửi), để Teams hay kênh khác thêm sau.
- Host không ngừng vì idle khi kênh đang bật.
- Token bot lưu như secret Jira (Keychain, mục `ikeTerm monitor`); host đọc được khi app đóng. Không vào repo, không vào event log, không đi qua command line.

## 4. Gắn tài khoản

- Cài đặt › Tích hợp › Bot điện thoại: dán token bot (vào Keychain), điền số id Discord của chính mình, bấm "Gắn tài khoản".
- Host mở DM với id đó (`POST /users/@me/channels`), gửi một lời chào, rồi chờ. App hiện một mã 6 số (hết hạn sau 10 phút) ngay trong Cài đặt; mã không bao giờ gửi qua Discord. Người dùng gõ mã đó cho bot trong DM.
- Chỉ tin của đúng id đã điền mới được xét. Gõ sai 5 lần thì hủy việc gắn. Tin của người khác, tin trong server hay nhóm, và tin của chính bot bị bỏ, không trả lời.
- Id là lời của người dùng: nếu gõ nhầm id người khác, người đó nhận lời chào nhưng không biết mã nên không gắn được.
- Cài đặt thu hồi được: xóa id và bot dừng. Tắt/bật bot giữ nguyên tài khoản.
- Host đọc tin theo mốc tin đã thấy (lưu ở host): đọc trước khi trả lời, nên host khởi động lại giữa chừng bỏ tin chưa trả lời chứ không trả lời hai lần.

## 5. Hội thoại

- Mỗi tin của người đã gắn là một lần hỏi bot, kèm ảnh chụp của host như bot trong app. Lịch sử giữ trong bộ nhớ host, tối đa 32 KiB, mất khi host dừng.
- Mỗi lúc một lần gọi Claude. Tin tới lúc đang bận thì xếp hàng, tối đa 5, tin thừa bị trả lời "đang bận".
- Trả lời quá 2000 ký tự thì cắt, ghi "(đã cắt)".

## 6. Duyệt (C2 và C4)

- **Duyệt là mã, không phải model.** Host bắt các câu `duyệt <mã>` và `từ chối <mã>` trước khi Claude thấy tin. Một mã gọi đúng một đề xuất đã lưu, dùng một lần, hết hạn sau 30 phút.
- Đề xuất lưu ở bảng `api_requests` (nguồn: token giả `phone-bot`, tên "Phone bot"), để dùng lại bước chuyển `pending` sang `approved` nguyên tử, giữ qua lần host khởi động lại, hiện trong hàng chờ của app, và giới hạn số đề xuất chờ (20). Mã nằm ở cột `code` của bảng đó.
- **Host viết tin đề xuất, không phải model.** Mỗi đề xuất là một tin riêng, tách khỏi lời của model: loại, tiêu đề, thư mục, nội dung trong khối mã, rồi `duyệt <mã>` / `từ chối <mã>`. Mã chỉ cấp khi cả tin vừa trong 2000 ký tự không bị cắt (test ở đúng biên). Đề xuất có dấu backtick hay ký tự điều khiển (trừ xuống dòng trong prompt hay việc), một dòng chữ (tiêu đề, quy trình, ticket, thư mục) có xuống dòng, hoặc quá dài, thì không có mã: chỉ gửi tên và nói "duyệt trong app".
- **Mã không bao giờ tới Claude:** không vào lịch sử, không vào snapshot. Host nuốt mọi tin bắt đầu bằng từ duyệt hay từ chối (kể cả mã lạ hay hết hạn) và trả lời bằng chữ cố định. Tin có từ duyệt rồi đến một mã toàn chữ số bị nuốt dù theo sau còn chữ nào ("duyệt 482913 nhé"), để mã không bao giờ tới Claude. Từ được so sau khi hạ chữ thường và bỏ dấu (U+0300 đến U+036F), nên "Duyệt", "duyet", "DUYỆT" (dạng tổ hợp hay dựng sẵn) và `approve`, `reject` đều được.
- Đề xuất qua bộ kiểm của `bot.ts` (tiêu đề, prompt, thư mục nằm trong danh sách cho phép, quy trình có thật), viết lại ở lõi Rust. Một bộ ví dụ JSON (`src/lib/bot.cases.json`) chạy trên cả hai, để hai bản không lệch nhau.
- Mã hết hạn bị quét thành `rejected` mỗi lần có đề xuất mới và mỗi lần có lệnh, để không chất đống trong hàng chờ.
- **Task:** duyệt tạo Task, chưa chạy.
- **Chạy quy trình:** điện thoại không có hộp chọn quyền. Quyền và giới hạn lấy từ một hồ sơ đặt trong app (Cài đặt › Bot điện thoại), lưu ở host, mặc định chỉ đọc, giới hạn như mức "chỉ đọc" của hộp Chạy quy trình (có test cùng giá trị). Danh sách thư mục cho phép đặt trong app và gửi lên host (host không biết repo nào đã mở); danh sách rỗng thì không duyệt được gì từ điện thoại, và `repos` của snapshot là danh sách đó. Đề xuất ngoài danh sách thì chỉ duyệt trong app.
- Duyệt từ điện thoại mà lỗi thì đề xuất thành `failed` có lý do (hồ sơ cố định, thử lại không khác). Không trả về `pending`. Điện thoại chỉ được báo là không làm được; lý do hiện ở Cài đặt › Bot điện thoại (hàng chờ của app chỉ liệt kê đề xuất đang chờ).
- Host đã tự chặn một quy trình của phần mở rộng chạy quá quyền đã duyệt cho nó (`within_extension`), nên đường điện thoại không vượt được (có test).
- `wfrun.start` là lệnh của Desktop: thân của nó tách thành một hàm dùng chung, chỉ phép kiểm client ở lại ngoài; kênh gọi hàm đó và ghi `decided_by` là tên kênh. Mọi kiểm khác (phần mở rộng, Grant, env, đường dẫn) nằm trong hàm dùng chung. Gate vẫn chỉ Desktop quyết (đến D2).
- Hàm đề xuất và hàm quyết định không biết Discord: nhận chữ, trả chữ, nhận tên kênh cho `decided_by`, để D2 gọi lại.
- Lệnh mới `phone.profile_get` và `phone.profile_set` (Desktop) nằm sau cap riêng `phone.approve`, vì host của bản trước có cap `phone` và sẽ cắt kết nối khi gặp lệnh nó không đọc được.
- C4: nút Duyệt và Từ chối trên tin đề xuất, nhận qua Gateway (một thư viện websocket mới, cần duyệt riêng khi tới lúc, kiểm cả hai cấu hình CI, không panic). Nút cũng chỉ làm điều mã làm.

## 7. Tin nhắn thoại (C3)

- Host tải tệp OGG của tin có cờ thoại ngay khi thấy, chuyển thành chữ bằng `whisper.cpp` chạy trên máy. Người dùng tải model và chỉ đường dẫn trong Cài đặt; ikeTerm không nhúng model và không thêm thư viện.
- Âm thanh không rời máy ngoài việc Discord đã giữ nó. Tệp tạm xóa sau khi chuyển xong.
- Chữ chuyển được hiện lại cho người dùng ("Tôi nghe: …") trước khi bot trả lời, để thấy khi nó nghe sai. Lệnh duyệt không bao giờ nhận từ tin thoại.
- Tệp quá 2 phút hoặc quá 1 MiB bị bỏ.

## 8. Microsoft Teams

- Bot Teams cần đăng ký Entra ID và Azure Bot, và một địa chỉ HTTPS công khai nhận POST; Teams không có đường poll. Nó không hợp mô hình "Mac tự hỏi ra ngoài".
- Làm được nếu người dùng tự cho một đường hầm (tunnel) tới host; việc đó mở một cổng công khai vào máy nên cần quyết riêng.
- Để sau, qua cùng giao diện kênh của mục 3. Chưa có ticket.

## 9. Gói việc

1. **C1**: kênh Discord bằng REST (`ureq`), gắn tài khoản, hội thoại chỉ trả lời bằng chữ trong host (chưa đề xuất việc), Cài đặt (token, bật, gắn, thu hồi). Bộ kiểm đề xuất dùng chung với `bot.ts` chuyển sang C2, khi bot trên điện thoại bắt đầu đề xuất.
2. **C2**: đề xuất lưu ở host, duyệt bằng mã, hồ sơ chạy và danh sách thư mục.
3. **C3**: tin nhắn thoại, `whisper.cpp`.
4. **C4**: nút Duyệt và Từ chối qua Gateway.

## 10. Kiểm

- Máy chủ HTTP giả cho Discord trong test Rust: gắn tài khoản, người lạ bị bỏ, DM và tin trong server, 429, đề xuất duyệt một lần, mã hết hạn, thu hồi, host khởi động lại giữa chừng.
- Người dùng thử bot thật bằng tay.

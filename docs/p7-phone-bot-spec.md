# Phase 7, gói C: bot trên điện thoại qua Discord (C1 đến C4)

Spec chốt 2026-12-06. Người dùng chọn:

- kênh đầu tiên là Discord; Microsoft Teams là một lựa chọn cho sau (mục 8);
- bot chạy trong host thường trú, nên trả lời cả khi cửa sổ ikeTerm đã đóng;
- việc bot đề xuất được duyệt ngay trên điện thoại: bằng PIN ở tab Tình hình của trang điện thoại, hoặc trong app. Chat Discord không duyệt được (H3, [spec](h3-bot-approval-spec.md)); ở C2 và C4, đến bản 0.0.17, duyệt từng là mã gõ và nút bấm, nay đã bỏ;
- giọng nói: bàn phím điện thoại đọc chính tả (ra chữ, không làm gì thêm), và tin nhắn thoại chuyển thành chữ bằng model chạy trên máy.

**H3 (2026-12-10, IKE-275).** Quyết định D3 của `docs/product-goal-v3-plan.md`: chat chỉ hỏi, từ chối và dừng việc đang chạy; duyệt chỉ bằng PIN trên trang điện thoại hoặc trong app, vì mã đến và được gõ trên cùng một kênh. Mục 6 và thiết kế C4 dưới đây đã sửa theo; chi tiết, tiêu chí và quyết định của người dùng nằm ở [h3-bot-approval-spec.md](h3-bot-approval-spec.md).

## 1. Giới hạn nói thẳng

- "Mọi lúc mọi nơi" chỉ đúng khi Mac bật, không ngủ và có mạng.
- Mọi tin nhắn và câu trả lời (tên task, trạng thái chạy, đường dẫn repo) đi qua máy chủ của Discord. Người dùng bật kênh này một cách rõ ràng; mặc định tắt.
- Chỉ host của máy này, không phải host ở xa.

## 2. Những điều đã kiểm trong tài liệu Discord

- Cú bấm nút (message component) tới bot theo hai cách loại trừ nhau: Gateway (websocket, mặc định) hoặc một địa chỉ web công khai (Interactions Endpoint URL). Không có đường REST để nhận cú bấm. Nên C2 đề xuất và từ chối bằng mã gõ (REST), C4 thêm nút bằng Gateway. Từ H3 chỉ còn nút Từ chối; duyệt bằng mã gõ và bằng nút Duyệt đã bỏ ([spec H3](h3-bot-approval-spec.md)).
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

- **Chat không duyệt, model cũng không (H3, [spec](h3-bot-approval-spec.md)).** Host bắt các câu `duyệt <mã>`, `duyệt`, `approve` và `từ chối <mã>` trước khi Claude thấy tin. Câu duyệt không tạo Task hay lần chạy: bot trả một câu cố định chỉ nơi duyệt. Câu từ chối vẫn từ chối đề xuất đang chờ. Một mã gọi đúng một đề xuất đã lưu, hết hạn sau 30 phút; từ H3 mã chỉ dùng để từ chối. Đến 0.0.17, `duyệt <mã>` tạo Task hay chạy quy trình.
- Đề xuất lưu ở bảng `api_requests` (nguồn: token giả `phone-bot`, tên "Phone bot"), để dùng lại bước chuyển `pending` sang `approved` nguyên tử, giữ qua lần host khởi động lại, hiện trong hàng chờ của app, và giới hạn số đề xuất chờ (20). Mã nằm ở cột `code` của bảng đó.
- **Host viết tin đề xuất, không phải model.** Mỗi đề xuất là một tin riêng, tách khỏi lời của model: loại, tiêu đề, thư mục, nội dung trong khối mã, rồi dòng nơi duyệt và mã từ chối: `Duyệt: tab Tình hình của trang điện thoại (nhập PIN) hoặc ikeTerm › Agents › Task  ·  từ chối <mã>`. Trang điện thoại chỉ được nêu khi câu chỉ nơi duyệt cũng nêu nó (trang bật, có PIN, chưa khóa; với quy trình thì còn phải là máy mà điện thoại được duyệt chạy không giám sát); không thì dòng là `Duyệt: ikeTerm › Agents › Task  ·  từ chối <mã>`. Mã chỉ cấp khi cả tin vừa trong 2000 ký tự không bị cắt (test ở đúng biên). Đề xuất có dấu backtick, ký tự điều khiển (trừ xuống dòng trong prompt hay việc) hay ký tự ẩn khác (rộng bằng không, đổi chiều chữ, chọn biến thể; danh sách đầy đủ ở mục 3 của spec H3), một dòng chữ (tiêu đề, quy trình, ticket, thư mục) có xuống dòng, hoặc quá dài, thì không có mã: chỉ gửi tên và nói "duyệt trong app".
- **Mã không bao giờ tới Claude:** không vào lịch sử, không vào snapshot. Host nuốt mọi tin bắt đầu bằng từ duyệt, từ chối hay dừng (kể cả mã lạ hay hết hạn) và trả lời bằng chữ cố định; một câu duyệt, với mã đúng hay sai, nhận cùng một câu chỉ nơi duyệt, nên không lộ mã có tồn tại hay không. Tin có từ duyệt rồi đến một mã toàn chữ số bị nuốt dù theo sau còn chữ nào ("duyệt 482913 nhé"), để mã không bao giờ tới Claude. Từ được so sau khi hạ chữ thường và bỏ dấu (U+0300 đến U+036F), nên "Duyệt", "duyet", "DUYỆT" (dạng tổ hợp hay dựng sẵn) và `approve`, `reject` đều được. Riêng `dừng` có luật dấu ở mục "Thiết kế H3" dưới đây.
- Đề xuất qua bộ kiểm của `bot.ts` (tiêu đề, prompt, thư mục nằm trong danh sách cho phép, quy trình có thật), viết lại ở lõi Rust. Một bộ ví dụ JSON (`src/lib/bot.cases.json`) chạy trên cả hai, để hai bản không lệch nhau.
- Mã hết hạn bị quét thành `rejected` mỗi lần có đề xuất mới và mỗi lần có lệnh, để không chất đống trong hàng chờ.
- **Task:** duyệt tạo Task, chưa chạy.
- **Chạy quy trình:** điện thoại không có hộp chọn quyền. Quyền và giới hạn lấy từ một hồ sơ đặt trong app (Cài đặt › Bot điện thoại), lưu ở host, mặc định chỉ đọc, giới hạn như mức "chỉ đọc" của hộp Chạy quy trình (có test cùng giá trị). Danh sách thư mục cho phép đặt trong app và gửi lên host (host không biết repo nào đã mở); danh sách rỗng thì không duyệt được gì từ điện thoại, và `repos` của snapshot là danh sách đó. Đề xuất ngoài danh sách thì chỉ duyệt trong app.
- Duyệt từ điện thoại mà lỗi thì đề xuất thành `failed` có lý do (hồ sơ cố định, thử lại không khác). Không trả về `pending`. Điện thoại chỉ được báo là không làm được; lý do hiện ở Cài đặt › Bot điện thoại (hàng chờ của app chỉ liệt kê đề xuất đang chờ).
- Host đã tự chặn một quy trình của phần mở rộng chạy quá quyền đã duyệt cho nó (`within_extension`), nên đường điện thoại không vượt được (có test).
- `wfrun.start` là lệnh của Desktop: thân của nó tách thành một hàm dùng chung, chỉ phép kiểm client ở lại ngoài; kênh gọi hàm đó và ghi `decided_by` là tên kênh. Mọi kiểm khác (phần mở rộng, Grant, env, đường dẫn) nằm trong hàm dùng chung. Gate vẫn chỉ Desktop quyết (đến D2).
- Hàm đề xuất và hàm quyết định không biết Discord: nhận chữ, trả chữ, nhận tên kênh cho `decided_by`, để D2 gọi lại.
- Lệnh mới `phone.profile_get` và `phone.profile_set` (Desktop) nằm sau cap riêng `phone.approve`, vì host của bản trước có cap `phone` và sẽ cắt kết nối khi gặp lệnh nó không đọc được.
- C4: nút trên tin đề xuất, nhận qua Gateway (một thư viện websocket mới, cần duyệt riêng khi tới lúc, kiểm cả hai cấu hình CI, không panic). Từ H3 chỉ còn một nút, "Từ chối"; nút "Duyệt" đã bỏ. Nút cũng chỉ làm điều mã làm: từ chối.

### Thiết kế H3 (IKE-275, 2026-12-10)

Chi tiết và 30 tiêu chí ở [h3-bot-approval-spec.md](h3-bot-approval-spec.md). Người dùng chọn: câu chỉ nơi duyệt chỉ bằng chữ, không đường dẫn; `dừng` liệt kê rồi `dừng <số>` dừng một việc, không có từ dừng tất cả; giữ Gateway với một nút Từ chối; `dừng` dừng được mọi lần chạy và mọi Task đang chạy ngoài lần chạy trên máy này.

- **Câu chỉ nơi duyệt.** Câu duyệt (gõ hay bấm nút Duyệt cũ) không tạo gì và nhận một câu cố định: duyệt bằng PIN ở tab Tình hình của trang điện thoại, hoặc trong ikeTerm › Agents › Task. Khi trang tắt, chưa đặt PIN hay đang khóa duyệt thì câu chỉ nêu app và nói lý do. Câu không có đường dẫn, địa chỉ, mã hay chữ của đề xuất.
- **Dừng.** Chat không bắt đầu được việc nào nhưng dừng được việc đang chạy. Từ `dừng` (ư có dấu móc và dấu huyền, ở mọi dạng Unicode) hoặc `stop`, một mình, liệt kê việc đang chạy theo số, không có tiêu đề; `dừng <số>` dừng việc có số đó. Chỉ gõ, trong DM đã gắn, bởi tài khoản đã gắn: tin thoại, nút bấm, model và chat của trang điện thoại không dừng được gì.
  - Danh sách gồm lần chạy ở trạng thái `running` và Task đang chạy không thuộc lần chạy nào, tối đa 10, mới nhất trước. Mỗi dòng chỉ có loại, id quy trình (lần chạy), tên cuối của thư mục repo và tuổi; không có tiêu đề, vì tiêu đề có thể chứa token mới dán và không gì lọc những gì đi tới Discord.
  - Số không đổi trong 10 phút kể từ lần liệt kê cuối: mỗi việc giữ số đã được cấp, việc mới nhận số tiếp theo, số không bao giờ dùng lại. Cửa sổ chỉ nằm trong bộ nhớ: host khởi động lại, gắn lại hay thu hồi thì bắt đầu lại từ 1. Số lạ hay cửa sổ đã cũ thì không dừng gì.
  - `dung` không dấu chỉ liệt kê; `dung <số>`, `dưng`, `dựng`, `dứng` không phải lệnh và đi tới model, để "đúng 2" gõ không dấu không dừng nhầm.
  - Dừng một lần chạy dùng `wfrun_cancel`, dừng một Task dùng `cancel_task`. Câu trả lời nói đã yêu cầu dừng, không nói đã dừng xong, và nói rằng việc đã commit, đã push hay đã ghi trong worktree không bị hoàn tác. Dừng không xóa worktree hay nhánh, không quyết gate nào ngoài các gate chờ mà `wfrun_cancel` từ chối với `decided_by` `host`, và không bị chặn bởi luật không giám sát của host.
  - Sự kiện `phone.stopped`, `phone.stop_refused`, `phone.limited` ghi vào nhật ký; không có tên, prompt, mã hay id Discord.
- **Giới hạn.** Host trả lời tối đa 10 lệnh chat mỗi phút (câu duyệt, từ chối và dừng cộng lại, gõ hay bấm). Lệnh thứ 11 nhận một câu "Nhiều lệnh quá; chờ một phút."; phần còn lại của phút bị bỏ, không trả lời, và không dừng hay từ chối gì. Tin không phải lệnh vẫn theo luật hàng chờ 5.
- **Trang điện thoại.** Trang điện thoại liệt kê và duyệt cả đề xuất của bot Discord, bằng PIN, với dòng "từ Discord" dưới đề xuất đó; luật PIN, khóa và cổng mạng nội bộ như D2 ([p7-phone-web-spec.md](p7-phone-web-spec.md), mục 11). Kết quả tới chat qua báo cáo sẵn có.
  - Đề xuất có ký tự ẩn, hay có xuống dòng trong trường một dòng, chỉ từ chối được trên trang, dù ai gửi; duyệt trong app. Đề xuất chỉ quá dài để có mã thì duyệt được trên trang.
  - Lần duyệt trên trang gắn với hồ sơ chạy đã hiện (`profileRev`): hồ sơ đổi từ lúc trang tải thì host từ chối, đề xuất vẫn chờ.
  - Đề xuất đã có mã trước H3 vẫn chờ và duyệt được trên trang hay trong app; mã cũ gõ sau `duyệt` nhận câu chỉ nơi duyệt, sau `từ chối` thì từ chối.

**Người dùng bản 0.0.17 trở xuống thấy gì khác:**

- Thẻ đề xuất không còn `duyệt <mã>`: nó nói duyệt ở trang điện thoại hay trong app, và giữ `từ chối <mã>`.
- Nút "Duyệt" biến mất; nút "Từ chối" ở lại.
- Gõ `duyệt <mã>` không còn tạo Task hay chạy quy trình: bot chỉ nơi duyệt. Đây là thay đổi chính.
- Đề xuất của bot Discord hiện trên trang điện thoại, đánh dấu "từ Discord", và PIN duyệt được chúng. Trước đây chỉ duyệt được trong app hay bằng mã.
- Từ mới `dừng` và `dừng <số>` (có dấu) liệt kê và dừng việc đang chạy; danh sách không có tiêu đề.
- Đề xuất có ký tự ẩn chỉ từ chối được trên trang điện thoại, cả đề xuất của chính trang. Lần duyệt bị từ chối khi hồ sơ chạy đã đổi từ lúc trang tải.
- Giới hạn 10 lệnh chat mỗi phút.
- Thẻ gửi trước khi nâng cấp vẫn hiện chữ cũ trong Discord; mã duyệt và nút Duyệt của nó nay nhận câu chỉ nơi duyệt.
- Cài đặt › Điện thoại: hai đoạn chữ của bot đổi.
- Không đổi: gắn tài khoản, tin thoại, báo cáo việc xong, bot trong app, hồ sơ chạy (mặc định chỉ đọc), từ chối bằng mã.

## 7. Tin nhắn thoại (C3)

- Host tải tệp OGG của tin có cờ thoại ngay khi thấy, chuyển thành chữ bằng `whisper.cpp` chạy trên máy. Người dùng tải model và chỉ đường dẫn trong Cài đặt; ikeTerm không nhúng model. (2026-12-06: người dùng cho thêm một crate giải mã Opus, xem mục Thiết kế C3 bên dưới.)
- Âm thanh không rời máy ngoài việc Discord đã giữ nó. Tệp tạm xóa sau khi chuyển xong.
- Chữ chuyển được hiện lại cho người dùng ("Tôi nghe: …") trước khi bot trả lời, để thấy khi nó nghe sai. Lệnh duyệt, từ chối và dừng không bao giờ nhận từ tin thoại.
- Tệp quá 2 phút hoặc quá 1 MiB bị bỏ.

### Thiết kế C3 (IKE-188, 2026-12-06)

Người dùng chọn: giải mã bằng crate trước, ffmpeg của máy làm dự phòng.

- Crate là `opus-pure` 0.2: thuần Rust, không có phụ thuộc con, không có `build.rs`, giấy phép BSD-3. Nó đọc được container Ogg và giải mã thẳng ra 16 kHz, đúng tần số whisper.cpp cần, nên không phải lấy mẫu lại.
- Nhận tin: một tin là tin thoại khi có cờ `IS_VOICE_MESSAGE` (1 << 13) và tệp đính kèm đầu tiên có `content_type` bắt đầu bằng `audio/`. Tài liệu Discord (message.mdx, đọc ngày 2026-12-06) nói client gửi Opus một kênh, 48 kHz, 32 kbps, trong container OGG, và định dạng này có thể đổi mà không báo. Tin bị bỏ, kèm một câu nói lý do, khi `duration_secs` quá 120 hoặc `size` quá 1 MiB. Đường dẫn tải chỉ được nhận khi là `https://cdn.discordapp.com/` hoặc `https://media.discordapp.net/`; trong test thì là base của Discord giả.
- Lệnh tải là một GET riêng, không mang header `Authorization`. Nó chỉ đi https, không theo chuyển hướng, và dừng ở 1 MiB dù `size` khai bao nhiêu.
- Giải mã chạy trong một tiến trình con: host chạy lại chính nó với `--decode-opus <in> <out>`, tối đa 30 giây. Lý do: bản release dùng `panic=abort`, nên một panic trong codec chạy ngay trong host sẽ làm sập host và mọi phiên terminal. Tiến trình con trả mã khác 0 thì chuyển sang ffmpeg. Bộ giải mã dừng ở 120 giây âm thanh, vì `duration_secs` chỉ là con số Discord khai, còn 1 MiB Opus bitrate thấp có thể dài nhiều phút.
- Đã kiểm crate `opus-pure` 0.2.6: không có phụ thuộc và không có `build.rs`; không dùng mạng, không chạy tiến trình, không đọc biến môi trường ngoài code test; `unsafe` chỉ nằm trong các hàm SIMD. Phiên bản được ghim `=0.2.6`.
- Xử lý nằm trong worker trả lời, không nằm trong vòng đọc tin, vì whisper mất vài giây. Việc chuyển thành chữ không giữ khe gọi Claude dùng chung, nên chat trên trang điện thoại không phải chờ whisper:
  1. Tải tệp, tối đa 1 MiB.
  2. Giải mã bằng `opus-pure` ra 16 kHz mono (stereo thì lấy trung bình hai kênh). Nếu không giải được và có ffmpeg, chạy `ffmpeg -nostdin -loglevel error -y -i in.ogg -ar 16000 -ac 1 -t 120 out.wav`, tối đa 30 giây.
  3. Ghi WAV 16 bit vào một thư mục tạm riêng, rồi chạy `whisper-cli -m <model> -f <wav> -l <ngôn ngữ> -nt -np`, tối đa 120 giây. Homebrew cài lệnh tên `whisper-cli` (đã kiểm trong formula `whisper.cpp`). Các cờ lấy từ README của whisper.cpp. Kết quả rỗng hoặc chỉ gồm các dấu trong ngoặc như `[BLANK_AUDIO]` được hiểu là "không nghe được", và không gửi cho model.
  4. Xóa thư mục tạm trên mọi nhánh, kể cả khi hết giờ hoặc gặp lỗi.
  5. Gửi "Tôi nghe: …". Sau đó chữ đó đi vào model như một tin chữ.
- Chữ từ tin thoại không bao giờ làm gì qua `phone_command` (trước H3 là `phone_decide`): nói "duyệt 123456" không duyệt gì cả và chỉ nhận câu chỉ nơi duyệt; nói "từ chối" hay "dừng" không làm gì.
- Cài đặt › Điện thoại › bot Discord thêm phần "Tin nhắn thoại": đường dẫn `whisper-cli`, đường dẫn model, ngôn ngữ (mặc định `auto`), và đường dẫn ffmpeg (không bắt buộc).
  - Người dùng gõ đường dẫn tuyệt đối; ô trống gợi ý đường dẫn Homebrew (`/opt/homebrew/bin/whisper-cli`). Host chỉ chạy đúng đường dẫn đã lưu, không tìm trong PATH, và từ chối khi đường dẫn không phải một tệp có trên máy. (Bản đầu không dò tự động: thêm khi người dùng thấy cần.)
  - Mỗi nút Lưu gửi cả hồ sơ, nên lưu thư mục không làm mất phần tin thoại và ngược lại.
  - Các trường này nằm trong `PhoneProfile.voice`, có `serde(default)`. Một host cũ từ chối trường lạ, nên Cài đặt chỉ hiện phần này khi host báo hỗ trợ.
- Chưa có whisper thì tin thoại vẫn được trả lời: "Chưa bật nghe tin thoại: chỉ đường dẫn whisper.cpp và model trong Cài đặt."

Chưa kiểm được trên máy này: whisper.cpp và ffmpeg đều chưa cài. Test dùng một `whisper-cli` giả và một tệp OGG/Opus do chính `opus-pure` mã hóa ra.

Đã làm (2026-12-06):
- Host: `src-tauri/src/host/tasks/voice.rs` (giải mã, WAV, chạy chương trình có giới hạn giờ, thư mục tạm), tin thoại trong `phone.rs`, kiểm hồ sơ trong `phone_ops.rs`. `PhoneState.voice` báo host hỗ trợ.
- Cả hai binary nhận `--decode-opus`. Đã chạy cả `iketerm --decode-opus` (binary mà host của máy này chạy lại) lẫn `iketerm-host --decode-opus` trên một tệp 3 giây: ra WAV 1 kênh, 16 kHz, Int16, dài 2,99 giây (afinfo).
- Host bị tắt ngang khi đang nghe thì để lại tệp: host xóa thư mục `voice/` mỗi lần khởi động.
- Test Rust: nghe, hiện "Tôi nghe", trả lời như tin gõ; mã nói ra không duyệt gì; tắt, quá dài, quá lớn, không phải âm thanh; ffmpeg dự phòng; whisper lỗi; im lặng; URL ngoài CDN; thư mục tạm trống sau đó; tải tệp không mang token; chương trình treo bị dừng; kiểm hồ sơ.
- e2e Cài đặt: lưu, host từ chối đường dẫn không đầy đủ, mỗi nút Lưu giữ phần kia, tắt thì không gửi, host cũ không thấy phần này.

Chưa kiểm: tệp mẫu duy nhất do chính `opus-pure` mã hóa, nên chưa có tệp nào của libopus hay của Discord đi qua bộ giải mã; một tin thoại Discord thật (định dạng tệp, `duration_secs`, URL CDN), whisper.cpp thật với tiếng Việt, ffmpeg thật, và Windows/Linux (các test có script giả chỉ chạy trên Unix).

### Thiết kế C4 (IKE-189, 2026-12-07)

Người dùng chọn crate `tungstenite` cho websocket.

Đã đọc tài liệu Discord ngày 2026-12-07 (gateway.mdx, opcodes-and-status-codes.mdx, interactions/receiving-and-responding.mdx, components/reference.mdx):
- Kết nối tới `url` của `GET /gateway/bot` với `?v=10&encoding=json`.
- Discord gửi Hello (op 10) kèm `heartbeat_interval`. Nhịp đầu gửi sau `heartbeat_interval * jitter`, sau đó cứ mỗi `heartbeat_interval` một lần. Op 1 mang số thứ tự cuối cùng, hoặc `null` nếu chưa có. Không nhận được ACK (op 11) thì kết nối đã chết: đóng với mã khác 1000/1001, rồi Resume.
- Identify là op 2 với `token`, `intents`, `properties`. Ready trả về `session_id` và `resume_gateway_url`. Resume là op 6 với `token`, `session_id`, `seq`, mở tới `resume_gateway_url`.
- Op 7 nghĩa là phải Resume. Op 9 với `d = false` nghĩa là phải Identify lại từ đầu.
- Không được nối lại khi đóng với mã 4004 hoặc từ 4010 tới 4014.
- `INTERACTION_CREATE` không cần intent nào.
- Mỗi kết nối gửi tối đa 120 sự kiện trong 60 giây. Identify tối đa 1000 lần trong 24 giờ; vượt mức thì Discord **đặt lại token bot**.
- Tương tác nhận qua Gateway vẫn phải trả lời bằng HTTP: `POST /interactions/{id}/{token}/callback`, trong vòng 3 giây. Trong tin nhắn riêng, tương tác mang `user`, không mang `member`. Kiểu 7 (UPDATE_MESSAGE) sửa tin có nút.
- Nút: một action row (type 1) chứa các button (type 2) có `style`, `label` (tối đa 80 ký tự) và `custom_id` (1 tới 100 ký tự, không trùng trong một tin).

Thiết kế:
- Một luồng Gateway chạy cạnh luồng đọc tin, dùng chung cờ dừng. Luồng đọc tin bằng REST vẫn giữ nguyên: đọc nội dung tin qua Gateway cần intent đặc quyền MESSAGE_CONTENT, nên Gateway chỉ nhận `INTERACTION_CREATE` (intents = 0). Gateway lỗi thì bot vẫn trả lời; chỉ nút không chạy.
- TLS dùng rustls và webpki-roots đã có sẵn. `tungstenite` chỉ bật tính năng `handshake`. Một tin nhận vào tối đa 1 MiB. `url` và `resume_gateway_url` chỉ được nhận khi là `wss://` tới một host đuôi `.discord.gg`.
- Giữ token an toàn: Identify cách nhau ít nhất 5 giây, chờ gấp đôi sau mỗi lần lỗi, tối đa 10 phút. Mọi lần nối lại đều thử Resume trước. Trước mỗi lần Identify, host đọc `session_start_limit.remaining` của `GET /gateway/bot`; còn dưới 100 thì tắt nút và báo trong Cài đặt. Con số này do Discord đếm, nên vẫn đúng khi host khởi động lại liên tục. Gặp mã 4004 hoặc 4010–4014 thì tắt nút và báo. Discord gửi op 1 thì host gửi nhịp tim ngay.
- Tin đề xuất có mã gắn thêm một nút "Từ chối" (H3; đến 0.0.17 có thêm nút "Duyệt"). `custom_id` là `ikt:r:<mã>`; `ikt:a:<mã>` của thẻ cũ vẫn được đọc và chỉ nhận câu chỉ nơi duyệt. Mã đi kèm tin theo cấu trúc: `phone_propose` trả về từng tin cùng mã của nó (`Said { text, code }`). Không đọc mã ra từ chữ trong tin, vì lời của model có thể chứa một mã.
- Sửa lỗi của C3: chữ nghe từ tin thoại mà là một câu lệnh (`command_of`) thì không tới model và không làm gì. Từ H3, câu duyệt nhận câu chỉ nơi duyệt; câu từ chối và câu dừng nhận "Lệnh từ chối và dừng phải gõ, không nói được." (ở C3 câu trả lời là "Mã duyệt phải gõ, không nói được."). Trước bản sửa, câu "duyệt <mã>" đi vào model và nằm lại trong lịch sử, nên model biết được mã.
- Khi có người bấm: chỉ nhận khi `user.id` là tài khoản đã gắn và `channel_id` là DM đã gắn. Host trả lời kiểu 7 trước, bỏ hai nút, bằng một agent chờ tối đa 3 giây. Lần bấm chỉ được tính khi lệnh trả lời đó nhận 2xx: Resume phát lại các sự kiện bị lỡ, và một lần bấm mà Discord đã báo hỏng thì không được duyệt muộn. Sau đó, ngoài luồng Gateway để không chặn nhịp tim, host gọi `phone_click`: nút Từ chối (`ikt:r:<mã>`) từ chối giống hệt khi gõ mã; một nút Duyệt cũ (`ikt:a:<mã>`, trên thẻ gửi trước H3) chỉ nhận câu chỉ nơi duyệt, và lần bấm không bao giờ dừng gì. Lần bấm tính vào giới hạn 10 lệnh mỗi phút. (Ở C4, đến 0.0.17, host gọi `phone_decide("approve <mã>")` hoặc `reject`.) Câu trả lời gửi thành một tin mới.
- Nếu ứng dụng của bot có đặt Interactions Endpoint URL trong Developer Portal, lần bấm đi tới URL đó và không bao giờ tới Gateway. Cài đặt phải nói điều này.

Đã làm (2026-12-07):
- `src-tauri/src/host/tasks/phone_gateway.rs`: kết nối, Hello, Identify hoặc Resume, nhịp tim, các op 1/7/9/11, mã đóng, và lần bấm. Các nút gắn vào tin ở `phone.rs` (`send_said`). Lần bấm được quyết định trong một luồng riêng.
- Crate mới: `tungstenite` 0.30 (chỉ bật `handshake`). Nó kéo thêm `sha1`, `digest`, `block-buffer`, `crypto-common`, `hybrid-array`, `const-oid`, `cpufeatures` 0.3, `data-encoding`, `rand` 0.10, `rand_core` 0.10 và `chacha20`. `webpki-roots` 1 thành phụ thuộc trực tiếp; trước đó nó đã có qua ureq.
- Đã chạy tay test `the_real_gateway_says_hello` (đánh dấu `#[ignore]`): TLS thật, gồm root, SNI và handshake, tới `wss://gateway.discord.gg`, và nhận được Hello. Không gửi token nào.
- Test với Gateway giả:
  - Identify mang intents 0 và token.
  - Tin đề xuất có hai nút (từ H3: một nút Từ chối); lời của model không có nút.
  - Người lạ bấm, hay bấm một `custom_id` khác, thì không có trả lời và không có gì được quyết định.
  - Lần bấm của người dùng đến dưới dạng một frame chia làm hai nửa: trả lời kiểu 7 bỏ nút, Task được tạo (từ H3: đề xuất bị từ chối, và bấm `ikt:a:` chỉ nhận câu chỉ nơi duyệt), và bấm lần hai báo đã quyết định.
  - Discord không nhận lời trả lời thì không quyết định gì.
  - Op 1 làm host gửi nhịp tim ngay, mang số thứ tự cuối.
  - Op 7 làm host Resume, không Identify lại.
  - Nhịp tim không được ACK thì host nối lại và Resume.
  - Op 9 với `false` làm host Identify lại.
  - Mã 4004 tắt nút và không nối lại; bot vẫn trả lời.
  - `remaining` dưới 100 thì không kết nối.
- Cài đặt nói về Interactions Endpoint URL.
- Tin đề xuất chỉ có nút khi một kết nối đã READY hoặc RESUMED. Kết nối đó đóng, hoặc nút đã tắt hẳn, thì tin chỉ có mã: một nút không ai nghe sẽ làm Discord báo lỗi. Lý do nút tắt hẳn hiện trong Cài đặt cho tới lần bot khởi động sau.
- Token của tương tác được mã hóa phần trăm khi đặt vào đường dẫn, vì tài liệu không nói nó gồm những ký tự nào. Có test với token chứa `:`, `+`, `/` và `=`.
- Resume thất bại 3 lần liền thì host bỏ phiên đó và Identify lại. `connect` thử lần lượt mọi địa chỉ mà tên miền trả về.

Chưa kiểm:
- Một lần bấm thật trên Discord: kiểu 7 với `components: []` và không có `content` có bỏ nút mà giữ chữ hay không (tài liệu không nói rõ). Nếu không, bấm lần hai vẫn chỉ báo đã quyết định.
- Identify thật với token.
- Mạng rớt thật, hay máy ngủ.
- Windows: thời gian chờ khi đọc báo `TimedOut` thay vì `WouldBlock`. Code xử lý cả hai, và test Gateway giả chạy trên CI Windows.
- Test dùng một Gateway giả (`tungstenite::accept` trên cổng loopback): Identify mang intents 0 và token; nhịp tim; bấm nút duyệt (từ H3: bấm nút Từ chối từ chối, bấm nút Duyệt cũ chỉ nhận câu chỉ nơi duyệt); người lạ bấm thì không duyệt gì; op 7 thì Resume bằng `session_id` và `seq`; mã 4004 thì dừng hẳn; giới hạn Identify.

## 8. Microsoft Teams

- Bot Teams cần đăng ký Entra ID và Azure Bot, và một địa chỉ HTTPS công khai nhận POST; Teams không có đường poll. Nó không hợp mô hình "Mac tự hỏi ra ngoài".
- Làm được nếu người dùng tự cho một đường hầm (tunnel) tới host; việc đó mở một cổng công khai vào máy nên cần quyết riêng.
- Để sau, qua cùng giao diện kênh của mục 3. Chưa có ticket.

## 9. Gói việc

1. **C1**: kênh Discord bằng REST (`ureq`), gắn tài khoản, hội thoại chỉ trả lời bằng chữ trong host (chưa đề xuất việc), Cài đặt (token, bật, gắn, thu hồi). Bộ kiểm đề xuất dùng chung với `bot.ts` chuyển sang C2, khi bot trên điện thoại bắt đầu đề xuất.
2. **C2**: đề xuất lưu ở host, từ chối bằng mã (đến 0.0.17 cả duyệt bằng mã; từ H3 duyệt bằng PIN trên trang điện thoại hoặc trong app), hồ sơ chạy và danh sách thư mục.
3. **C3**: tin nhắn thoại, `whisper.cpp`.
4. **C4**: nút Từ chối qua Gateway (nút Duyệt đã bỏ ở H3).
5. **H3** (IKE-275): chat không duyệt, có dừng và giới hạn; duyệt bằng PIN trên trang điện thoại. Xem [h3-bot-approval-spec.md](h3-bot-approval-spec.md).

## 10. Kiểm

- Máy chủ HTTP giả cho Discord trong test Rust: gắn tài khoản, người lạ bị bỏ, DM và tin trong server, 429, đề xuất từ chối một lần (câu duyệt không tạo gì), mã hết hạn, thu hồi, host khởi động lại giữa chừng.
- Người dùng thử bot thật bằng tay.

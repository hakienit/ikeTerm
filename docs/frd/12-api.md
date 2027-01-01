# FRD: API, bot và điện thoại

API HTTP cục bộ cho phép script hay bot gọi ikeTerm, với token và phạm vi. Bot trên Discord từ chối bằng mã hay nút và dừng việc đang chạy; duyệt bằng PIN trên trang web điện thoại hoặc trong app.

## Mục đích

- Script trên máy này gọi ikeTerm để tạo task, chạy quy trình, xem trạng thái.
- Người dùng duyệt mọi yêu cầu từ bot và API trước khi chạy.
- Bot Discord và trang điện thoại trả lời ngay, không cần mở app.

## Phạm vi

Trong phạm vi:

- API HTTP trên 127.0.0.1 với token: danh sách quy trình, lần chạy, task, tạo task, chạy quy trình.
- Yêu cầu chờ duyệt trong app. Duyệt hoặc từ chối từ Agents › Task.
- Bot Discord nghe tin nhắn riêng: chat, đề xuất task hay chạy quy trình, từ chối bằng mã hay nút, dừng việc đang chạy. Chat không duyệt được.
- Trang web điện thoại (PWA) qua Tailscale hoặc mạng nhà: chat, xem task, duyệt bằng PIN, cả đề xuất của bot Discord.
- Bot trong app (panel Bot): bot được cho xem một bản tổng quan của host máy này, đã lọc; việc bot đề xuất do người dùng duyệt trong khung chat (FR-P9).
- Tin nhắn thoại trên Discord: chuyển sang chữ bằng whisper.cpp chạy trên máy.

Ngoài phạm vi:

- Monitor của host, vốn cũng đưa đề xuất vào hàng chờ này. Xem FRD Monitor.
- Chạy quy trình sau khi duyệt. Xem FRD Runtime và điều phối.
- Mở cổng ra Internet. Người dùng tự bật Tailscale; app chỉ hiện lệnh và kiểm trên máy này.

## Thuật ngữ

- **Token API:** một dòng bí mật `ikt_…` cho phép gọi HTTP API. Người dùng tạo, danh sách, thu hồi ở Cài đặt › Tích hợp › API. Host chỉ giữ SHA-256.
- **Yêu cầu (request):** một việc tạo task hay chạy quy trình từ API hoặc bot, chờ duyệt. Trạng thái: `pending`, `approved`, `rejected`, `failed`.
- **Mã đề xuất:** một chuỗi 6 số (hết hạn 30 phút) gõ trên bot Discord, sau `từ chối`, để từ chối một đề xuất. Mã không duyệt được gì; câu duyệt nhận câu chỉ nơi duyệt. Bot nuốt mã không tới Claude.
- **PIN:** một chuỗi 6-12 chữ số đặt trong app để duyệt từ trang web điện thoại. Khóa sau 5 lần nhập sai.

## Yêu cầu

### FR-P1. API HTTP cục bộ

- Host mở HTTP trên 127.0.0.1, cổng mặc định 47821 (dùng cổng khác nếu bận). Chỉ khi có ít nhất một token. Cổng thực tế ghi vào `api.json`.
- Xác thực bằng `Authorization: Bearer ikt_…`. Host chỉ giữ SHA-256. Request có `Origin` hay `Host` lạ bị từ chối.
- Thân request JSON, tối đa 64 KiB. Mỗi lần gọi ghi `api.call` vào nhật ký: token nào, đường dẫn nào, mã trả về. Không ghi thân.
- AC:
  - API mở khi có token đầu tiên, và từ chối lời gọi sai hoặc không đến từ máy này. Rust: `the_api_opens_with_the_first_token_and_refuses_what_is_not_a_good_call_from_this_machine`.

### FR-P2. Token API

- `api.token_create` tạo token có phạm vi (read/task/run). `api.token_list` danh sách token (lần dùng cuối). `api.token_revoke` thu hồi.
- Token hiện một lần lúc tạo; sau đó chỉ ID và SHA-256. Thu hồi xong, token không dùng được nữa; yêu cầu đang chờ của nó bị từ chối.
- Chỉ Desktop được gọi các lệnh này.
- AC:
  - e2e: `e2e: Cài đặt, API: a token is made with its scopes, its secret shown once, and revoked`.

### FR-P3. Yêu cầu tạo task

- `POST /v1/tasks {title, prompt, cwd}` gửi một yêu cầu tạo task. Host trả `202` cùng yêu cầu đang chờ duyệt. `cwd` là đường dẫn tuyệt đối trên máy này; đường dẫn mạng bị trả `400`, ở `POST /v1/runs` cũng vậy (IKE-374).
- Token cần phạm vi `task`. Yêu cầu nằm trong hàng chờ của host và ghi nguồn là token đã gửi nó.
- Người dùng duyệt thì host tạo task. Task chưa chạy cho tới khi người dùng chạy nó.
- AC:
  - Yêu cầu tạo task được giữ, hiện trong hàng chờ app, chờ duyệt. Chưa có test.

### FR-P4. Yêu cầu chạy quy trình

- `POST /v1/runs {workflow, task, ticket, cwd}` chạy quy trình. Phạm vi `run` được phép.
- Người dùng chọn hồ sơ (quyền, giới hạn, model) ở Cài đặt › Bot điện thoại › Hồ sơ chạy khi duyệt. Host không phép vượt quyền của hồ sơ đó.
- AC:
  - Yêu cầu chạy được lưu chờ duyệt. Rust: `a_run_is_asked_by_a_workflow_that_exists_and_approved_only_with_how_it_runs`.

### FR-P5. Danh sách yêu cầu và duyệt

- `GET /v1/requests/{id}` xem một yêu cầu của token đó.
- `api.request_list` và `api.request_get` cho Desktop: danh sách yêu cầu, lời người tạo cắt tối đa 300 ký tự. `api.request_approve` duyệt bằng hộp Chạy quy trình (người dùng chọn quyền, giới hạn). `api.request_reject` từ chối.
- Tối đa 20 yêu cầu chờ trên một token; yêu cầu thứ 21 trả `429`.
- AC:
  - Chỉ Desktop được quản lý yêu cầu. Rust: `the_api_is_managed_by_the_desktop_of_the_host_that_opens_it`.
  - e2e: `e2e: Agents, Task: requests from the API wait in a queue, a Task is approved at once and a run in the Run workflow dialog`.

### FR-P6. Bot Discord

- Lõi bot nằm trong host, chạy dù app đóng.
- Token bot nằm trong kho bí mật của host: `secrets.json` (mode 600) trên macOS và Linux, Credential Manager trên Windows. Token không có trong log.
- Gắn tài khoản: Desktop tạo mã 6 số (hết hạn 10 phút, dùng một lần). Người dùng gõ mã cho bot trong DM. Host mở DM, gửi lời chào, chờ mã. Chỉ DM của ID đã gắn, loại khác bị bỏ.
- Mỗi tin là một yêu cầu, kèm snapshot của host. Lịch sử tối đa 32 KiB, mất khi host dừng.
- Chat không duyệt được: `duyệt <mã>`, `approve` và nút Duyệt cũ không tạo gì và nhận câu chỉ nơi duyệt (PIN ở tab Tình hình của trang điện thoại, hoặc ikeTerm › Agents › Task). `từ chối <mã>` và nút Từ chối vẫn từ chối.
- `dừng` (có dấu) hoặc `stop` liệt kê việc đang chạy theo số, không có tiêu đề; `dừng <số>` dừng việc đó. Chỉ gõ, không nói, không bấm. Số không đổi trong 10 phút. `dung` không dấu chỉ liệt kê.
- Host trả lời tối đa 10 lệnh chat mỗi phút; lệnh thứ 11 nhận một câu báo, phần còn lại của phút bị bỏ.
- `phone.status`, `phone.pair`, `phone.enable`, `phone.profile_get`, `phone.profile_set`, `phone.revoke` chỉ Desktop được gọi.
- AC:
  - Mã sai 5 lần thì bị hủy. Rust: `five_wrong_codes_end_the_pairing`.
  - Tin duyệt trong chat không tạo gì, chỉ trả câu chỉ nơi duyệt. Rust: `a_typed_approval_makes_nothing_and_points_to_the_pin`.
  - Thẻ đề xuất nói nơi duyệt và có một nút Từ chối. Rust: `a_card_names_where_to_approve_and_has_one_reject_button`.
  - `dừng` liệt kê và `dừng <số>` dừng đúng việc đó; số cũ thì không dừng gì. Rust: `stop_lists_what_runs_and_stops_the_numbered_one`, `a_stale_stop_list_stops_nothing`.
  - Chỉ `dừng` có dấu hay `stop` dừng được; `dung <số>` không. Rust: `only_dung_with_the_horn_stops`.
  - Lệnh thứ 11 trong một phút không làm gì. Rust: `chat_commands_are_limited_to_ten_a_minute`.
  - Tin thoại chuyển sang chữ, hiện lại (để thấy nghe sai), rồi gửi chữ cho model. Rust: `a_voice_message_is_heard_shown_and_answered_as_words`.
  - e2e: `e2e: Agents, Task: a proposal of the phone bot or of a phone of the phone page is in the queue as theirs, not as an API token's`.

### FR-P7. Trang web điện thoại

- Host mở cổng thứ hai (47822) chỉ cho trang web. Người dùng bật trong Cài đặt › Điện thoại.
- Gắn máy: mã 6 số do app tạo, dùng một lần. Người dùng nhập mã trên trang điện thoại, nhận token máy (lưu trong `localStorage`).
- Mỗi máy có tên. Tối đa 10 máy; thu hồi thì token chết ngay.
- Điện thoại duyệt qua cổng loopback (qua Tailscale). Qua cổng mạng nhà, nó chỉ duyệt được khi người dùng cho phép duyệt từ mạng nhà ở địa chỉ máy đang dùng.
- Trang chat cùng lõi bot, duyệt bằng PIN. `phone_web.status`, `phone_web.enable`, `phone_web.pair`, `phone_web.set`, `phone_web.revoke`, `phone_web.unlock` chỉ Desktop được gọi.
- Trang liệt kê và duyệt cả đề xuất của bot Discord ("từ Discord"); đề xuất có ký tự ẩn chỉ từ chối được; lần duyệt gắn với hồ sơ chạy đã hiện (`profileRev`).
- AC:
  - Mã sai 5 lần bị bỏ. Rust: `a_code_pairs_one_phone_once_and_five_wrong_codes_drop_it`.
  - Điện thoại chỉ duyệt khi nhập đúng PIN; sai 5 lần thì khóa tới khi app mở khóa (`phone_web.unlock`). Rust: `a_phone_decides_only_with_the_pin_and_five_wrong_pins_lock_it_until_the_app_unlocks`.
  - Đề xuất của Discord duyệt được trên trang bằng PIN. Rust: `a_discord_proposal_is_approved_on_the_page_with_the_pin`.
  - Đề xuất có ký tự ẩn chỉ từ chối được trên trang. Rust: `a_proposal_with_a_hidden_character_is_only_rejected_on_the_page`.
  - Lần duyệt với hồ sơ chạy cũ bị từ chối. Rust: `an_approval_shown_an_old_profile_is_refused`.

### FR-P8. Tin nhắn thoại

- Host tải tệp Opus từ Discord, giải mã bằng crate `opus-pure` ra 16 kHz mono, chạy `whisper-cli` chạy trên máy.
- Người dùng gõ đường dẫn `whisper-cli` và model trong Cài đặt › Điện thoại › Tin thoại.
- Chữ từ tin thoại hiện lại ("Tôi nghe: …") trước khi gửi cho model; không bao giờ duyệt, từ chối hay dừng bằng lệnh thoại.
- AC:
  - Chuyển sang chữ được cắt ở 2 phút hoặc 1 MiB. Rust: `a_clip_becomes_16k_mono_wav_cut_at_two_minutes`.
  - Phần whisper ghi trong ngoặc (như tiếng ồn) bị bỏ khỏi chữ. Rust: `whispers_text_drops_what_is_in_brackets`.

### FR-P9. Bot trong app: bot được cho xem gì (V6-1, IKE-514, đợt đầu)

- Panel Bot trong app trả lời bằng `claude` qua đăng nhập của người dùng. Bot đề xuất thẻ; người dùng duyệt bằng một cú bấm trong khung chat. Chat không duyệt được.
- Mỗi tin nhắn, app xin host máy này một bản tổng quan qua lệnh `bot.read` (công cụ `overview`, chỉ Desktop đã chứng minh được gọi, năng lực `bot.read` trong `hello`): tên các quy trình, tối đa 20 lần chạy mới nhất, 30 Task mới nhất và các cổng đang chờ, chỉ của các repo gần đây mà app đang mở (tối đa 64) và của Việc chưa có repo. Mỗi bản ghi chỉ có mã, trạng thái, con số và từ do ikeTerm viết. Không có tiêu đề của Task, không có mô tả của quy trình, không có lời nhắc hay kết quả của agent, không có mã thiết bị. Một bản ghi ngoài các repo đó không có trong bản tổng quan.
- Chữ đi tới model đều qua lệnh `bot.filter` của host: lịch sử hội thoại, tin nhắn, câu trả lời của bot và chữ của từng thẻ đề xuất. Host che các giá trị bí mật đã lưu và chuỗi có dạng token. Thẻ có chữ bị bộ lọc đổi thì bị bỏ và chat nói "nội dung đề xuất đã bị bộ lọc thay đổi".
- Khi mở panel, app gọi `bot_state` để host đọc trước các giá trị cần che. Lần đầu việc này có thể mất tới 90 giây: chat hiện dòng chờ, ô nhập vẫn dùng được và "Dừng" có tác dụng ngay.
- Host cũ chưa có `bot.read` (còn chạy từ trước khi cập nhật app): bot vẫn trả lời từ hội thoại và các file của repo đã mở, không có bản tổng quan, và chat nói "Host này chưa có công cụ đọc cho bot. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới." Panel ghi rõ rằng trên host đó chữ chưa được lọc.
- Không có đường nối tới host: không chạy `claude`; chat nói "Host chưa sẵn sàng. Thử lại sau." Host chưa đọc được các giá trị cần che: "Host chưa đọc được các giá trị cần che nên bot chưa trả lời. Thử lại sau." Bot chỉ hỏi host của máy này, không hỏi host từ xa.
- Bấm thẻ: "Duyệt" và "Bỏ qua" chỉ nhận cú bấm thật của người dùng, sau khi thẻ đứng yên một giây; thẻ có chữ dài phải bấm "Xem hết" trước; ký tự ẩn hiện ra bằng mã. "Bỏ qua" được nhớ cùng hội thoại. Thẻ đã gửi mà không có câu trả lời, hay còn đang gửi lúc app đóng, đọc "Không rõ kết quả" và không bấm lại được: xem danh sách Task hoặc lần chạy trước khi nhờ bot lại (AC28 đến AC30, AC53).
- Mỗi lần đọc ghi một dòng `agent.tool_read` vào nhật ký sự kiện (giữ 30 ngày), chỉ có tên công cụ, mã được hỏi khi đọc được, kết quả, số bản ghi và số byte; không có chữ nào của người dùng hay của bot, và không vào sổ kiểm toán. Host đếm: tối đa 10 lần đọc cho một tin nhắn và 120 mỗi giờ.
- Cạnh panel có ghi chú: bot thấy repo nào, và rằng tên, tiêu đề và các file bot mở đi tới nhà cung cấp model qua đăng nhập của người dùng.
- Kiểm: các tiêu chí AC3, AC6, AC8 đến AC15, AC18 đến AC20, AC23 đến AC27 của `docs/v6-bot-tools-spec.md`; test của đợt này nằm ở `host/tasks/bot_tests.rs` (Rust) và `e2e/bot.spec.ts` (e2e).
- Ngoài `overview`, bot được xin đọc thêm bằng tám công cụ: `board.list`, `item.get`, `item.history` (Việc), `run.list`, `run.get`, `run.nodes` (lần chạy), `task.list`, `task.get` (Task). Cùng lệnh `bot.read`, cùng giới hạn repo và bộ lọc. Bot thấy tiêu đề của Việc, không thấy mô tả. Danh sách dài được cắt và đọc tiếp theo trang.
- Mỗi tin nhắn: tối đa 4 lượt hỏi model và 10 lần đọc, nên câu trả lời có thể chậm hơn và tốn hạn mức hơn.
- Từ mà host không hiểu thì bot nhận "không đọc được", không đoán là đã xong. Sơ đồ, chữ của một bước và màn so sánh trên Desktop cũng từ chối một lần chạy có kết quả ghi bằng từ lạ.
- Dưới mỗi câu trả lời có một dòng "Bot đã đọc", lập từ câu trả lời của host, không từ lời của bot. Timeline ghi tên công cụ, kết quả và số lượng.
- Năm công cụ đọc nữa: `workflow.list` (quy trình), `assignee.options` (người nhận: agent, Đội, Cách dùng quy trình), `audit.list` (nhật ký của Việc, Task, lần chạy, Plan và cổng), `check.results` (kết quả kiểm tra của một repo, chỉ khi host có chạy kiểm tra), `queue.get` (giới hạn, hàng đợi và "Dừng mọi việc tự động"). Mục ngoài các repo đang mở bị bỏ ra và bot chỉ được biết là có mục không hiện. Đội có gắn repo chỉ được nêu tên khi mọi repo của Đội đang mở trong app (IKE-520).
- `check.results` có thể chạy `git` tối đa 30 giây để biết kết quả còn đúng với code trong thư mục không; việc này chỉ đọc repo.
- Thẻ "Giao Việc" (V6-2, IKE-521): bot đề xuất người nhận (agent, Đội hoặc Cách dùng quy trình) cho một Việc; mỗi Việc chỉ có một thẻ mở. Thẻ hiện Việc, repo, trạng thái và "Từ … sang …" theo dữ liệu app tự đọc từ host; lý do của bot để riêng, chỉ là chữ thường. Bấm "Duyệt" chỉ đổi người nhận, không chạy gì. Nếu có Lượt giao của Việc đang chờ chỗ chạy, thẻ báo trước và cú bấm bỏ hẳn lượt đó.
- Khi bấm, app đọc lại rồi host so Việc với những gì thẻ đang hiện, ngay trong giao dịch ghi. Khác thì thẻ thành "Đã cũ. Hỏi bot lại." và không ghi gì. Kho khóa của host không ký được thì từ chối và nói lý do. Mỗi lần giao ghi một dòng sổ kiểm toán `bot_card.approved`, không có chữ nào của thẻ. Sau khi xong, thẻ có nút "Mở Việc" và không có hoàn tác.
- Kiểm thẻ giao: AC32 đến AC42 của `docs/v6-bot-tools-spec.md`; test nằm ở `host/tasks/assignee_tests.rs`, `src-tauri/src/bot/tests.rs`, `src/lib/bot.check.ts` và `e2e/bot.spec.ts` ("Bot assign card").
- Chưa làm ở đợt này: thẻ hủy và lập Plan.

## Giới hạn

- API chỉ nghe 127.0.0.1, nên chỉ chương trình trên máy này gọi được.
- Bot Discord và trang web chỉ hoạt động khi host máy này chạy.
- Cổng của trang trên mạng nhà dùng http thường, không mã hóa. Muốn HTTPS thì dùng Tailscale.
- Mã đề xuất không bao giờ tới model; bot nuốt nó trước.
- Chat Discord không duyệt được. Việc duyệt cần PIN trên trang điện thoại hoặc Desktop.
- Chưa kiểm: Windows, Linux, host từ xa, Tailscale Funnel thật, whisper.cpp với tiếng Việt, trang web thật trên iOS/Android.
- Bot trong app: chưa kiểm trên Windows, Linux và host từ xa; thời gian chờ của bộ lọc lúc nguội chưa đo.

# P9: spec từng việc

P9 (IKE-222) gồm 13 việc, người dùng duyệt ngày 2026-12-07. Nguồn của từng việc: `docs/goal-v2.1-check.md` mục 7. Mỗi việc có spec riêng, hỏi người dùng trước khi làm.

## A1. Task và Execution ghi người quyết định (IKE-223)

Lỗ hổng 4a (điều 4): bảng `tasks` và `executions` không có người quyết định, nên một Task hay một Execution không truy được về lần duyệt nào.

### Quyết định của người dùng (2026-12-07)

1. **Kế thừa theo nguồn.**
   - Task gốc và Task của từng bước trong một lần chạy quy trình lấy `decided_by` của lần chạy đó: `desktop`, `rule:<id>`, `discord`, `phone:<tên>` hoặc `extension:<id>`.
   - Task của một bước trong Plan ghi `plan:<id>`.
   - Task do Desktop tạo trực tiếp ghi `desktop`. Task từ một đề xuất được duyệt ghi người duyệt: `desktop`, `discord` hoặc `phone:<tên>`. Task do reaction của extension tạo ghi `extension:<id>`.
2. **Ghi thêm nguồn.** Khi duyệt một đề xuất trong hàng chờ, `decided_by` vẫn là người bấm duyệt. Một trường `origin` mới ghi nơi đề xuất đến:
   - `api:<tên token>` cho yêu cầu từ API cục bộ;
   - `monitor:<id>` cho đề xuất của monitor;
   - `phone-bot` cho đề xuất của bot Discord;
   - `phone-web:<id máy>` cho đề xuất từ trang điện thoại.

   Lần chạy quy trình cũng có `origin`, và Task của nó kế thừa `origin` đó.
3. **Giao diện.** Chi tiết Task trên Board có dòng "Duyệt bởi …", kèm nguồn nếu có. Mỗi lần chạy trong danh sách cũng có dòng này, vì một Task tạo từ điện thoại hay API có thể được chạy sau đó từ Desktop. Sự kiện `task.created` và `execution.started` mang các trường này, nên dòng thời gian cũng có. Task cũ hiện "không rõ".

### Cách làm

- **Migration mới:** `tasks.decided_by`, `tasks.origin`, `executions.decided_by`, `wf_runs.origin`. Tất cả là `TEXT` và có thể rỗng. Dòng cũ để rỗng.
- **Execution:**
  - Execution của một Task thuộc bước (của lần chạy hay của Plan) lấy `decided_by` của Task đó.
  - Mọi Execution khác ghi `desktop`, vì chỉ Desktop bắt đầu được một Task không thuộc bước nào.
- **Ai được gọi lệnh:** `task.create`, `execution.start` và `plan.propose` chỉ dành cho Desktop đã chứng minh (`desktop_only`). Hiện chỉ Desktop gọi ba lệnh này (`pty_host.rs`). Một Desktop chưa được host nhận khóa, hay Desktop cũ chưa biết chứng minh, sẽ không tạo hay chạy được Task nữa, giống `wfrun.start` từ trước. Lỗi trả về nói cần nhận khóa trong Cài đặt › Agent.
- **Ai đặt giá trị:** client không gửi được `decided_by` hay `origin`. Host tự đặt hai trường này theo đường đi của lệnh.
- **Giao thức:** `Task` có thêm `decidedBy` và `origin`, `Execution` có thêm `decidedBy`, `WorkflowRun` có thêm `origin`. Cả bốn trường là tùy chọn, nên Desktop cũ và host cũ vẫn đọc được.
- **Nhật ký:** sự kiện `task.created` và `execution.started` trong nhật ký có `decidedBy` và `origin`. Dòng thời gian hiện chúng thành chữ. API cục bộ, trang điện thoại và bot tự dựng JSON riêng, không gửi hai trường này ra ngoài.

## A2. Sự kiện cho thay đổi an toàn (IKE-224)

Lỗ hổng 2b (điều 2 và 4): một số thay đổi quyết định ai được bắt đầu việc hay ai vào được host không để lại dấu vết trong nhật ký: bật tắt hàng rào sandbox, khóa Desktop mới, ghép điện thoại, webhook bị từ chối, đề xuất hết hạn.

### Quyết định của người dùng (2026-12-07)

1. **Gộp theo phút.** Webhook bị từ chối ghi ngay lần đầu, các lần sau trong cùng phút được giữ lại rồi ghi một dòng có số đếm.
2. **Nhóm mới "An toàn"** trong bộ lọc của dòng thời gian.
3. **Chỉ nhật ký.** Khi tắt sandbox hay nhận khóa Desktop mới, host chỉ ghi sự kiện, không gửi thông báo hệ thống tới các Desktop. Hai việc này vốn chỉ Desktop đã chứng minh làm được.

### Sự kiện mới

- `sandbox.set` `{off, domains}`: đổi hàng rào sandbox.
- `desktop.key_added` `{key, label, accepted}`: một khóa Desktop lạ chứng minh lần đầu. `key` chỉ là 12 ký tự đầu.
- `desktop.key_accepted`, `desktop.key_removed` `{key, label}`: nhận hay bỏ một khóa trong Cài đặt › Agent.
- `webhook.refused` `{monitor, count}`: lần từ chối đầu tiên của mỗi phút ghi ngay. `monitor` là id khi chữ ký sai (401), `null` khi đường dẫn không có monitor nào (404). Hết phút, các lần bị giữ lại được ghi thành một dòng với `monitor: null` và số đếm, vì chúng có thể thuộc nhiều monitor. Không ghi secret, không ghi thân yêu cầu.
- `phone.pair_started`, `phone.paired`, `phone.unpaired`, `phone.enabled {enabled}`: ghép và bật bot điện thoại. Không ghi id tài khoản Discord.
- `phone.profile_set {dirs, permissions, voice}`: số thư mục, chế độ quyền, có giọng nói hay không.
- `phone.expired {count}`: đề xuất hết hạn, chỉ khi có ít nhất một.
- `phone.web_enabled {enabled}`, `phone.web_code`, `phone.web_set {lan, lanApprove}`: trang điện thoại.

### Nhóm "An toàn"

Lọc theo tiền tố trên host: `sandbox.`, `desktop.`, `webhook.refused`, các sự kiện ghép và cài đặt điện thoại ở trên, `phone.device_`, `phone.pin_`, `api.token_`, `monitor.rule_approved`, `monitor.secret_set`, `monitor.webhook_secret`. Nhóm "Host và tích hợp" giữ nguyên, nên một sự kiện có thể nằm trong cả hai nhóm.

### Giới hạn đã biết

- Bộ đếm webhook bị từ chối là một bộ đếm chung cho cả host. Khi một đường dẫn lạ bị dò liên tục, dòng gộp không nói monitor nào nhận chữ ký sai trong phút đó. Bộ đếm `refused` của từng monitor vẫn có trong danh sách monitor.
- Bộ đếm chỉ nằm trong bộ nhớ. Host dừng giữa phút thì các lần bị giữ lại không được ghi.

## A3. Quy tắc gắn với nội dung quy trình (IKE-225)

Lỗ hổng 4b (điều 4): mã băm của quy tắc chỉ gồm các trường của monitor. Sửa quy trình hay vai trò thì quy tắc đã duyệt vẫn tự chạy nội dung mới mà không hỏi lại. IKE-210 để mở quyết định này.

### Quyết định của người dùng (2026-12-07)

1. **Quy trình và vai trò.** Quy tắc gắn với định nghĩa quy trình (chặng, bước, vòng sửa, cổng) và các vai trò mà quy trình dùng: tên, lời dặn, model, effort, MCP nên dùng và nên tránh, đầu vào, đầu ra, điều kiện xong, từ khóa tìm agent, tên skill. Quyền của lần chạy là của quy tắc, đã nằm trong mã băm của monitor. Nội dung file skill và agent trong repo không gắn, vì chúng đổi ngoài host và chỉ được đọc lúc bước chạy.
2. **Vào hàng chờ.** Quy tắc mất hiệu lực thì thay đổi mới thành đề xuất trong hàng chờ, giống khi sửa monitor. Thẻ monitor nói lý do: quy trình hoặc vai trò đã đổi.
3. **Quy trình có sẵn cũng gắn.** Trên host, quy trình có sẵn được chép một lần qua `framework.import` và nằm trong cơ sở dữ liệu như quy trình tự viết. Cập nhật app không tự đổi bản trên host. Mọi thay đổi sau đó (sửa, nhập, cài extension) đều làm quy tắc mất hiệu lực như quy trình tự viết.
4. **Ghi sự kiện.** `monitor.rule_void {monitor, workflow}` được ghi một lần khi host thấy nội dung đổi, nằm trong nhóm "An toàn". Nội dung được đổi lại như lúc duyệt rồi đổi lần nữa thì ghi lần nữa.

### Cách làm

- Khi duyệt, host lưu thêm `ruleContent`: mã băm của quy trình và các vai trò nó dùng, xếp theo id. Lưu lại monitor không đổi trường này, giống `ruleHash`.
- Mỗi lần liệt kê hay bắt đầu một lần chạy, host tính lại mã băm đó. Khác thì quy tắc mất hiệu lực, và `ruleVoid` là `workflow`. Monitor đổi thì `ruleVoid` là `monitor`.
- Lý do vào hàng chờ trong `monitor.queued` là "its workflow or a role changed since the rule was approved".
- Không có migration: `ruleContent` và `ruleVoid` nằm trong JSON của monitor.
- Toàn bộ quy trình và vai trò đều được gắn, kể cả tên và mô tả. Đổi tên quy trình cũng cần duyệt lại.

### Giới hạn đã biết

- Quy tắc duyệt trước bản này chưa có `ruleContent`, nên mất hiệu lực sau khi cập nhật và cần duyệt lại một lần. Thẻ hiện "Quy tắc mất hiệu lực" như khi sửa monitor (`ruleVoid` là `monitor`), và không có sự kiện `monitor.rule_void`.
- Sự kiện `monitor.rule_void` chỉ được nhớ trong bộ nhớ. Host khởi động lại thì ghi lại một lần nữa khi thấy.
- Host chỉ phát hiện khi liệt kê monitor hoặc khi có thay đổi cần chạy, không phải ngay lúc sửa quy trình.
- Extension sở hữu quy trình còn cho lần chạy quyền, biến môi trường và máy chủ MCP của nó. Cập nhật extension mà chỉ đổi những thứ này thì quy tắc không mất hiệu lực.
- Test của A3 nằm trong một test chỉ chạy trên Unix (dùng `/bin/cat`), nên chưa chạy trên Windows.

## A4. Monitor trong app theo quyết định 1 (IKE-226)

Lỗ hổng 2a (điều 2 và 4): hộp tạo monitor chọn sẵn "Trong app", và monitor trong app mặc định "tự gửi". Chữ lấy từ tracker được gõ thẳng vào tab Claude, không sandbox, không hàng chờ, không ghi người duyệt. Đóng app thì monitor dừng.

### Quyết định của người dùng (2026-12-07)

1. **Host của máy này là mặc định.** Monitor mới chọn sẵn host của máy này. Loại monitor theo dõi tab vẫn chạy trong app, vì host không thấy tab.
2. **Hộp thư, kèm cảnh báo.** Monitor trong app mới mặc định vào hộp thư. Chọn "Tự gửi" thì hộp tạo monitor hiện cảnh báo.
3. **Giữ monitor cũ, gợi ý chuyển.** Monitor trong app đang "tự gửi" không bị đổi. Thẻ của nó có một dòng gợi ý chạy trên host hoặc dùng hộp thư, kèm nút Sửa.
4. **Chưa có host thì gợi ý bật host.** Xem phần cách làm: host của máy này luôn có trong danh sách, nên ô "Chạy ở" luôn hiện.

### Cách làm

- `useMonitorDialog`: monitor mới có `host` là host của máy này và `deliver` là `inbox`.
- Chọn loại theo dõi tab khi đang chọn host của máy này thì monitor chuyển về chạy trong app. Với host của máy khác, loại này vẫn bị khóa như trước.
- Chọn loại và tool đặt `deliver` là `inbox` cho mọi loại lấy chữ từ bên ngoài (tracker, log, lệnh). Hai loại vẫn "tự gửi": theo dõi tab, vì nó báo cho một tab khác, và lịch chạy (cron), vì nó chỉ gửi mẫu prompt của chính người dùng (`fetchesText` trong `monitor.ts`).
- Cảnh báo dưới ô "Cách gửi" khi chọn "Tự gửi" cho loại lấy chữ từ bên ngoài: chữ monitor lấy về vào thẳng tab Claude, không sandbox, không ai duyệt.
- Thẻ monitor trong app đang "tự gửi" (trừ theo dõi tab và lịch chạy) có dòng gợi ý và nút Sửa. Không tự đổi gì.
- Quyết định 4: câu hỏi dựa trên một nhận định sai. `useHostMonitors` luôn đưa host của máy này vào danh sách, kể cả trước khi host trả lời, nên ô "Chạy ở" luôn hiện. `goal-v2.1-check.md` mục 2a đã được sửa. Chỗ người dùng có thể kẹt là host không có workflow nào: dòng cảnh báo ở bước Target giờ nói quay lại bước Project để chạy trong app.

### Giới hạn đã biết

- Monitor trong app vẫn chạy bằng timer của React và dừng khi đóng app. Ai chọn "Trong app" vẫn có hành vi cũ.
- Gợi ý trên thẻ hiện mãi cho monitor "tự gửi", kể cả khi người dùng cố ý chọn như vậy.
- Ảnh trong `docs/assets/monitor` (chụp bằng `e2e/capture-monitor.spec.ts`, không chạy trên CI) vẫn là mặc định cũ.

## A5. Lần chạy không có hàng rào trên Windows (IKE-227)

Lỗ hổng 3a (điều 3 và 4): Windows không có sandbox, và luật chặn công cụ Read và Edit cũng bị bỏ trên Windows. Chú thích ở `sandbox.rs` dòng 7 lại nói luật quyền vẫn giữ. Người dùng đã chấp nhận "vẫn chạy, có cảnh báo". Câu hỏi mở lại: viết luật cho Windows, hay thêm lựa chọn từ chối chạy khi không có hàng rào.

### Quyết định của người dùng (2026-12-07)

1. **Viết luật, ghi là chưa thử thật.** Luật Read và Edit được viết theo dạng đường dẫn mà Claude Code so trên Windows, và bỏ điều kiện `!cfg!(windows)`. Chưa ai thử với Claude thật trên Windows; việc này nằm trong danh sách QA tay.
2. **Thêm công tắc, mặc định tắt.** Cài đặt › Agent có thêm "Chỉ chạy khi có hàng rào". Khi bật, host không khởi động lần chạy nào mà nó không rào được, và báo lý do.
3. **Mọi lần chạy tác tử.** Việc từ chối áp cho mọi lần chạy host khởi động, cả headless lẫn tương tác. Terminal và tab Claude người dùng tự mở không bị ảnh hưởng.

### Cách làm

- `SandboxSet` có thêm `onlyFenced` (mặc định `false`), lưu trong `sandbox.json` cùng `off` và danh sách domain. Sự kiện `sandbox.set` ghi cả trường này.
- `sandbox::refusal` trả lý do khi `onlyFenced` bật mà lần chạy không có hàng rào: sandbox tắt, Windows, Linux thiếu bubblewrap hay socat, hoặc hệ điều hành không có sandbox. `ClaudeAdapter::start` hỏi nó trước mọi thứ khác, nên lần chạy headless và tương tác đều bị từ chối ở cùng một chỗ, trước khi `claude` khởi động. Lỗi là "the host only starts fenced runs (Settings › Agent), and …".
- `sandbox::fences` chuyển từ `monitors.rs` sang `sandbox.rs`. Quy tắc monitor vẫn không chạy khi không có hàng rào, như trước.
- Trên Windows, đường dẫn trong luật đổi từ `\\?\C:\Users\a` sang `//c/Users/a`, theo tài liệu quyền của Claude Code. Thư mục home lấy `HOME`, nếu không có thì `USERPROFILE`.
- Luật trên Windows làm `--settings` dài khoảng 8.400 ký tự. `claude.cmd` (bản cài bằng npm) chạy qua cmd.exe, mà cmd.exe chỉ nhận tối đa 8.191 ký tự. Vì vậy trên Windows, `--settings` được ghi ra tệp `runs/<execution>.settings.json` trong thư mục dữ liệu, và dòng lệnh chỉ mang đường dẫn. Tệp bị xóa khi lần chạy kết thúc. Host khởi động lại thì xóa các tệp còn sót.
- Cài đặt › Agent: công tắc mới nằm dưới công tắc Sandbox. Khi host không có hàng rào và công tắc đang bật, cảnh báo trong Cài đặt và trong hộp Chạy quy trình nói host sẽ từ chối lần chạy, thay vì nói tác tử chạy không giới hạn. Host đời cũ không trả `onlyFenced`, nên công tắc bị khóa và có dòng giải thích.
- Dòng 7 của `sandbox.rs` được sửa: trên Windows chỉ luật Read và Edit giữ được, còn Bash đọc và ghi được tệp của host.

### Giới hạn đã biết

- Chưa thử với Claude thật trên Windows: cả dạng đường dẫn của luật, lẫn việc `--settings` nhận đường dẫn tệp. Test trên CI Windows chỉ kiểm chuỗi được tạo ra.
- Trên Windows, Bash vẫn đọc được `host.json` và khóa riêng của Desktop. Luật Read và Edit chỉ chặn công cụ của Claude, không chặn Bash. Muốn chặn hẳn thì bật "Chỉ chạy khi có hàng rào", và khi đó host không chạy tác tử nào trên Windows.
- Đường dẫn mạng (UNC) được viết nguyên dạng, chưa thử.
- Bot trong app (`bot_ask`) không phải lần chạy của host. Nó chạy không có công cụ, nên công tắc không áp cho nó.

## A6. Thẻ duyệt trên điện thoại cảnh báo khi host không có hàng rào (IKE-228)

Lỗ hổng 4d (điều 4): hộp Chạy quy trình trong app cảnh báo khi host chạy tác tử không có hàng rào, nhưng thẻ duyệt trên Discord và trang điện thoại thì không. Người duyệt trên điện thoại không biết rằng tác tử có thể tự duyệt bước của nó.

### Quyết định của người dùng (2026-12-08)

1. **Vị trí.** Discord: một dòng cảnh báo ở đầu thẻ. Trang điện thoại: một dải cảnh báo ngay trên mục chờ duyệt, vì mọi thẻ ở đó cùng một host.
2. **Thẻ nào.** Đề xuất chạy quy trình và cổng duyệt. Đề xuất tạo task thì không, vì duyệt nó chỉ tạo task, chưa chạy tác tử.
3. **Khi bật "Chỉ chạy khi có hàng rào" (A5).** Vẫn cho duyệt, nhưng thẻ nói host sẽ từ chối lần chạy, kèm lý do, giống hộp Chạy quy trình trong app.

### Cách làm

- `phone_ops::unfenced_note` dựng câu cảnh báo từ trạng thái sandbox của host. Host có hàng rào thì không có câu nào. Lý do là một trong: sandbox tắt, Windows, máy thiếu bubblewrap, máy thiếu socat, hệ điều hành không có sandbox.
- Discord: thẻ đề xuất chạy quy trình có câu cảnh báo ở dòng đầu. Câu này được tính vào giới hạn 2.000 ký tự của thẻ, nên thẻ quá dài vẫn chuyển về app như trước. Discord không gửi thẻ cổng duyệt, nên cổng duyệt chỉ có cảnh báo trên trang điện thoại.
- Trang điện thoại: `/v1/overview` trả thêm `unfenced` (câu cảnh báo, hoặc `null`). Trang hiện dải cảnh báo trên mục "Đề xuất của bot" khi có đề xuất chạy quy trình hoặc cổng duyệt đang chờ. Dải dùng màu `--state-waiting` của app, chép vào `app.css` và được `phoneWeb.check.ts` kiểm.

### Giới hạn đã biết

- Thẻ Discord đã gửi trước khi sandbox đổi không được sửa lại. Câu cảnh báo là trạng thái lúc thẻ được gửi.
- Chưa thử với bot Discord thật hay trên điện thoại thật. Phần này nằm trong B3.

## B1. Chạy lại real-app-e2e trên ba hệ điều hành, thêm test Windows cho monitor, webhook và secrets (IKE-229)

Lỗ hổng 3d: test của P7 và P8 có `#[cfg(unix)]`, `wincred` không có test, và `real-app-e2e` chạy lần cuối trước P8.

### Quyết định của người dùng (2026-12-08)

1. **Chạy lại và thêm test P8.** Chạy `real-app-e2e.yml` trên macOS, Windows và Linux, sửa chỗ hỏng. Thêm test e2e-real cho monitor trên host và cho webhook ký đúng, ký sai.
2. **Chuyển hết test chỉ cho Unix, và test `wincred`.** Test monitor, webhook, giọng nói chạy được trên Windows. Test `wincred` ghi, đọc, xóa một mục có tên riêng cho lần chạy, chỉ chạy trên Windows CI.
3. **Chạy tay, mỗi phase một lần.** `real-app-e2e.yml` vẫn là `workflow_dispatch`, chạy cùng vòng QA cuối phase.

### Cách làm

- Test monitor (`monitors.rs`), giọng nói (`phone.rs`, `voice.rs`) gọi `node -e` thay cho `/bin/cat`, `sh` và `sleep`. CI có node ở mọi job test. Chương trình giả là tệp `.js` cộng một tệp chạy: shell script, hoặc `.cmd` trên Windows.
- Test token của monitor dùng tên có pid của lần chạy, và xóa mục đó khi xong.
- `keychain.rs` có `wincred_tests`: ghi, đọc, thay và xóa một token trong Credential Manager.
- `e2e-real/monitors.spec.ts` có hai test. Test đầu: lần lấy đầu là mốc, thay đổi vào hàng đợi một lần, lần lấy hỏng ghi lỗi lên monitor, xóa monitor thì từ chối đề xuất của nó. Test sau: webhook ký đúng đánh thức monitor; ký sai hoặc monitor lạ đều nhận 401; bí mật không có trong log.

### Giới hạn đã biết

- Test tệp secrets vẫn chỉ cho Unix. Windows giữ token trong Credential Manager, không dùng tệp đó.
- e2e Playwright vẫn chỉ chạy trên macOS.
- Lời từ chối gửi tới monitor lạ không được tính vào monitor nào, chỉ vào số đếm chung của host.


## B2. QA hàng rào trên Linux (IKE-230)

Lỗ hổng 3b: hàng rào Linux (bubblewrap, socat, seccomp) chưa từng chạy thật.

### Quyết định của người dùng (2026-12-08)

1. **Thử bằng sandbox-runtime trên CI.** Chạy chính các luật hàng rào của host bằng sandbox-runtime mã nguồn mở của Anthropic (bộ máy sandbox của Claude Code) trên runner Ubuntu. Không cần Claude, không cần khóa. Không kiểm bước Claude Code đọc `--settings`.
2. **Hàng rào hở thì coi là không có hàng rào.** Host báo máy đó thiếu hàng rào, kèm lý do và cách sửa. Cảnh báo và "Chỉ chạy khi có hàng rào" áp dụng như với Windows; quy tắc monitor không tự chạy ở đó.

### Cách làm

- Test `the_host_says_fenced_only_when_the_sandbox_holds` (bị `#[ignore]`) đưa danh sách của `sandbox::settings` vào tệp thiết lập của `srt`, rồi thử từ bên trong: đọc `host.json`, ghi `host.db`, nối `host.sock` và một socket khác, ra `example.com` qua proxy và đi thẳng, tạo user namespace; đọc thư mục tài khoản, ghi thư mục làm việc, ra `github.com`.
- Mỗi phép thử chạy trước một lần không có hàng rào, để chứng minh nó làm được. Kết quả được kiểm ở phía host (tệp không đổi, listener không nhận kết nối), không dựa vào mã thoát.
- Điều test bắt buộc: `missing()` là `None` thì hàng rào phải giữ hết. Sandbox không khởi động được thì `missing()` phải báo lý do.
- CI chạy test ở chân Linux, sau `cargo test`: một lần trên runner nguyên bản, một lần với `IKT_FENCE_MUST=1` sau khi mở user namespace.

### Phát hiện

- Trên Ubuntu 24.04 nguyên bản, bubblewrap chạy được, nên `missing()` cũ báo là có hàng rào. Nhưng bộ lọc seccomp của sandbox-runtime cần một user namespace lồng có quyền bên trong bubblewrap. AppArmor tước quyền đó, và sandbox không khởi động.
- `missing()` nay thử đúng bước đó (`unshare --user --map-root-user` trong bubblewrap) và báo `userns`. Cài đặt nói lý do và cách mở.
- Chỉ `sysctl kernel.apparmor_restrict_unprivileged_userns=0` là chưa đủ trên runner: profile `bwrap-userns-restrict` vẫn đặt tiến trình trong bubblewrap vào `unpriv_bwrap`. Gỡ profile đó cùng với sysctl thì hàng rào giữ hết các phép thử.
- Khi mở mọi Unix socket (như máy không có bộ lọc seccomp), socket của host vẫn ngoài tầm, vì thư mục dữ liệu bị che. Không cần đổi code cho trường hợp này.
- Host vẫn đưa thiết lập sandbox cho Claude Code trên máy báo `userns`. Bỏ thiết lập đi thì lần chạy sẽ không có hàng rào thật.

### Giới hạn đã biết

- Chưa thử Claude Code thật trên Linux. Chưa biết Claude Code đọc `--settings` thế nào ở đó, và trên máy báo `userns` thì Bash của lần chạy bị lỗi hay chạy không rào.
- `srt` trên CI là bản 0.0.83, có thể khác bản Claude Code mang theo.
- Chưa thử máy không có bộ lọc seccomp (kiến trúc khác x64 và arm64). Runner là x64.
- Hai lệnh mở user namespace mất sau khi máy khởi động lại, và chỉ được thử cùng nhau.
- `missing()` dò lại sau một phút khi lý do là thứ người dùng sửa được trên Linux (`bubblewrap`, `socat`, `userns`). Lý do khác và "có hàng rào" được giữ tới khi host khởi động lại.

## B3. QA tay phần cần người dùng (IKE-231)

Gồm Tailscale Funnel (QA P8 mục 6 và 9), bot Discord thật, trang điện thoại trên điện thoại thật, và SSH thật tới máy khác.

### Quyết định của người dùng (2026-12-08: theo khuyên của em)

1. **Một trang checklist**, `docs/qa-p9-manual.html`, cùng dạng với `qa-p8.html`. `qa-real-plan.html` dẫn tới nó.
2. **Viết ngay, chạy một lần ở cuối P9** (sau C1 đến C4), cùng người dùng. Phần không cần thiết bị hay tài khoản của người dùng, em làm trước buổi đó.
3. **Thử trên bản phát hành có đủ P9**, cài trên máy Mac của người dùng. Việc phát hành chờ người dùng duyệt lúc đó.
4. **Nếu máy từ xa chạy Linux**, thử thêm hàng rào với Claude thật (haiku) trên máy đó. Việc này phủ phần B2 chưa thử.
5. Token, secret và PIN chỉ gõ vào app. Báo một dòng trước khi mở đường công khai. Dọn mọi thứ tạo ra để thử.

### Giới hạn đã biết

- IKE-231 còn mở tới khi checklist được chạy.
- Máy từ xa cần có sẵn `claude` đã đăng nhập; QA không đăng nhập mới.

## C1. Ô model trong form quy tắc (IKE-232)

Nợ từ QA P8: form quy tắc tự chạy không có ô model, nên QA phải gửi model bằng lệnh.

### Quyết định của người dùng (2026-12-08)

1. **Thêm Model và Effort.** Hai ô giống hộp Chạy quy trình. Quyền giữ hai mức (Đọc và sửa file, Chỉ đọc). Giới hạn giữ mặc định: 25 lượt, 600 giây mỗi bước.
2. **Để trống là theo role.** Mỗi bước dùng model và effort của role trong workflow, như trước. Thẻ monitor ghi model của quy tắc, hoặc "theo role".

### Cách làm

- `HostTarget` (bước 5 của monitor chạy trên host) có thêm hai ô Model và Effort, lấy danh sách từ `RunSettingsFields`. Đổi số lần hay quyền không làm mất model và effort đã chọn.
- Host đã nhận `model` và `effort` trong `MonitorRule` từ P8 và gửi chúng vào `WfRunStart`. Dấu của quy tắc phủ cả hai, nên đổi model thì phải duyệt lại.
- Thẻ monitor: huy hiệu "Tự chạy, tối đa {n}/giờ, model {model}", và câu chờ duyệt có model.

### Giới hạn đã biết

- Giới hạn số lượt và số giây mỗi bước chưa sửa được trong form quy tắc.

## C2. Chạy tiếp lần chạy hỏng (IKE-233)

Lần chạy quy trình hỏng (host khởi động lại, bước lỗi, hết lượt hay hết giờ, bị hủy) trước đây chỉ có thể xóa hoặc chạy lại bằng tay từ đầu.

### Quyết định của người dùng (2026-12-08)

1. **Mọi lần chạy hỏng.** Mất vì host khởi động lại, bước lỗi, hết giới hạn lượt hay thời gian, hoặc bị hủy: cùng một cách làm.
2. **Chạy lại bước hỏng.** Bước hỏng chạy lại từ đầu trong phiên Claude mới, cùng prompt. Kết quả các giai đoạn đã xong được giữ và vẫn là đầu vào như cũ. Không phụ thuộc phiên cũ.
3. **Có cả hai nút.** "Chạy tiếp từ bước hỏng" và "Chạy lại từ đầu".
4. **Chỉ trên Desktop.**

Mặc định khi thiết kế (người dùng có thể đổi):

- Lần chạy dừng vì người dùng từ chối cổng, hay còn blocker sau vòng sửa, không có bước hỏng để chạy lại: host từ chối "chạy tiếp", còn "chạy lại từ đầu".
- Lần chạy bắt đầu với biến môi trường (đặt hay bỏ) hay account (host không giữ), hoặc từ trước khi host ghi cách chạy: chỉ chạy lại từ đầu.
- Cổng mà host đóng khi lần chạy dừng được hỏi lại; cổng người dùng đã duyệt giữ nguyên.

### Cách làm

- Lệnh host `wfrun.resume`, chỉ Desktop, cap `wfrun.resume`. Lệnh chuyển lần chạy `failed` hay `cancelled` về `running` đúng một lần, trong một transaction: xóa thời điểm kết thúc, đặt các giai đoạn từ giai đoạn hỏng về `pending`, các bước chưa xong về `pending`, xóa cổng chặng mà host đã đóng.
- Host dựng lại cách chạy từ snapshot workflow và role của lần chạy, và từ `settings`. `settings` nay ghi thêm runtime, số bước cùng lúc, agent của repo, extension, và cờ `unkept` khi lần chạy có biến (đặt hay bỏ) hay account. Tên biến cũng không được ghi. Extension được kiểm lại theo hiện tại.
- Bước chưa xong có Task thì Task đó chạy thêm một Execution (phiên mới, cùng prompt); fixer của vòng đang dở cũng vậy. Task bị hủy cùng lần chạy được mở lại. Danh sách Task chạy lại nằm trong bộ nhớ của lần chạy, mỗi Task rời danh sách khi đã bắt đầu.
- Sự kiện `wfrun.resumed` ghi chặng chạy tiếp.
- Desktop: hai nút trên lần chạy hỏng hay đã hủy, hộp xác nhận cho "Chạy tiếp", và hộp Chạy quy trình điền sẵn cho "Chạy lại từ đầu".

### Giới hạn đã biết

- Execution mới ghi người quyết của lần chạy gốc; sự kiện `wfrun.resumed` cho biết Desktop quyết chạy tiếp.
- Lần chạy dừng vì người dùng từ chối cổng `after_result` của một bước không chạy tiếp được.
- Chưa thử với Claude thật.

## C3. Agent đề xuất task con (IKE-234)

Trước đây chỉ người dùng, token API, điện thoại và monitor đề xuất được việc. Agent đang chạy thấy việc cần làm thêm thì chỉ ghi trong câu trả lời.

### Quyết định của người dùng (2026-12-08)

1. **Đề xuất lúc kết thúc lần chạy.** Agent viết đề xuất trong câu trả lời cuối; host đọc khi lần chạy xong.
2. **Mọi lần chạy headless.** Task thường và bước của quy trình.
3. **Duyệt là tạo và chạy.** Task con lấy thư mục, quyền và giới hạn của lần chạy cha làm mặc định và mức trần. Người duyệt hạ được, không nâng được.
4. **Tối đa 5 mỗi lần chạy.** Phần thừa bị bỏ và ghi nhật ký.

Mặc định khi thiết kế (người dùng có thể đổi):

- Chỉ lần chạy thành công mới đề xuất. Lần chạy đề xuất kế hoạch và lần chạy interactive không đề xuất.
- Lần chạy cha có biến môi trường hay account riêng không đề xuất.
- Chỉ Desktop duyệt; điện thoại và bot không duyệt được đề xuất này.

### Cách làm

- Host thêm chỉ dẫn qua `--append-system-prompt`. Task thường kết thúc câu trả lời bằng khối `iketerm-subtasks`; bước của quy trình dùng trường `subtasks` trong câu trả lời JSON.
- Host đọc đề xuất khi lần chạy kết thúc, bỏ khối khỏi kết quả lưu, giữ tối đa 5 đề xuất hợp lệ. Câu trả lời dài bị cắt ở đầu để giữ khối ở cuối.
- Đề xuất vào hàng chờ duyệt dưới `agent:<id task cha>`. Agent chỉ viết tiêu đề và prompt; host ghi thư mục, Task cha, lần chạy quy trình và mức trần.
- Mức trần là Grant của task con, lấy từ quyền của lần chạy cha sau Grant của cha. Cha không giới hạn công cụ thì trần chỉ đọc.
- Duyệt kiểm yêu cầu với trần trước khi tạo Task, rồi tạo Task và chạy. Lần chạy đầu không có MCP server. Không chạy được thì hủy Task vừa tạo.
- Desktop: dòng "Task con" trong hàng chờ, Xem hiện prompt đầy đủ, mức trần và nhắc quy trình cha có thể vẫn làm trong thư mục; Duyệt mở hộp "Tạo và chạy task con" với Chỉ đọc và giới hạn.

### Giới hạn đã biết

- Task con không mang MCP của cha.
- Mỗi task con có giới hạn bằng cha: năm task con có thể tiêu tới năm lần ngân sách của cha.
- Agent không đề xuất giữa lần chạy.
- Trần chỉ đọc (Read, Grep, Glob) chỉ là danh sách công cụ được duyệt sẵn: công cụ mà cài đặt riêng của người dùng cho phép vẫn dùng được, như ở lần chạy cha. Chỉ danh sách cấm của "Chỉ đọc" chặn hẳn.
- Chưa thử với Claude thật.

## C4a. Đánh giá agent từ lần chạy thật (IKE-241)

C4 (IKE-235) được tách thành ba bước, làm lần lượt: C4a Đánh giá agent (IKE-241), C4b Ghi chú theo repo (IKE-242), C4c Chọn host rảnh nhất (IKE-243).

### Quyết định của người dùng (2026-12-08)

1. **Số liệu từ lần chạy thật**, không phải bộ bài chấm điểm. Không tốn thêm token.
2. **Cách xem mới "Đánh giá" trong Agents**, cạnh Task và Quy trình.
3. **Nhóm theo quy trình, vai hoặc model.** Task thường là một nhóm. Lần chạy cũ chưa ghi model là "không rõ".
4. **7, 30 hoặc 90 ngày, mặc định 30, từng host.**
5. **Bộ chỉ số đầy đủ.**

### Cách làm

- Lệnh host `eval.stats` (cap `eval.stats`, chỉ Desktop). Host ghi model đã chọn của mỗi lần chạy (`default` khi không chọn).
- Chỉ lần chạy headless được tính. Tỷ lệ xong = thành công / đã kết thúc (kể cả mất).
- Host đọc các dòng không kèm kết quả rồi gom số liệu; kết quả của bước chỉ được đọc 50 cái mỗi lần để đếm findings.
- Desktop: cách xem "Đánh giá" với chọn host, khoảng thời gian, nhóm và bảng.

### Giới hạn đã biết

- Chỉ tính lần chạy host còn giữ (200 lần chạy quy trình mới nhất); bảng ghi ngày của lần chạy cũ nhất được tính.
- Model là model đã chọn, không phải model agent của repo thật sự dùng.
- Findings lặp lại qua các vòng sửa được đếm mỗi vòng.
- Chưa thử với host có nhiều lần chạy thật.

## C4b. Ghi chú theo repo do host giữ (IKE-242)

### Quyết định của người dùng (2026-12-08)

1. **Mọi lần chạy headless trong repo đọc ghi chú.**
2. **Agent đề xuất ghi chú, người dùng duyệt** trong hàng chờ.
3. **Cách xem mới "Ghi chú" trong Agents.**
4. **Tối đa 50 ghi chú mỗi repo, 8 KB mỗi lần chạy.**

### Cách làm

- Host giữ ghi chú theo repo: worktree chính của thư mục, hay chính thư mục khi ngoài repo.
- Lần chạy headless nhận ghi chú qua stdin sau prompt, sửa gần nhất trước, nguyên vẹn đến 8 KB. Ghi chú không vào tham số dòng lệnh hay nhật ký.
- Lệnh host `note.list`, `note.add`, `note.update`, `note.delete` (cap `notes`, chỉ Desktop).
- Agent đề xuất tối đa 3 ghi chú lúc kết thúc lần chạy: khối `iketerm-notes` hay trường `notes`. Đề xuất vào hàng chờ loại `note`; ghi chú trùng bị bỏ.
- Desktop: dòng "Ghi chú" trong hàng chờ; Duyệt mở toàn văn và nói mọi lần chạy headless sau này trong repo sẽ đọc nó. Cách xem "Ghi chú": chọn host, repo, thêm, sửa, xóa, đếm n/50, đánh dấu ghi chú vượt 8 KB.

### Giới hạn đã biết

- Bước chạy tiếp đọc ghi chú hiện tại, không phải ghi chú lúc lần chạy bắt đầu.
- Cùng repo ở hai thư mục là hai bộ ghi chú.
- Chưa thử với Claude thật: agent có viết khối ghi chú không.

## C4c. Chọn host rảnh nhất (IKE-243)

### Quyết định của người dùng (2026-12-08)

1. **Hộp Chạy quy trình và hộp Task mới** có lựa chọn "Host rảnh nhất".
2. **Độ bận là số lần chạy headless đang chạy** trên host.
3. **Chỉ xét host đang nối và chạy được**: có lệnh mới, có thư mục, có quy trình. Không nối lại host đã ngắt.
4. **Bằng nhau thì máy này trước**, rồi theo thứ tự danh sách host.

### Cách làm

- Lệnh host `host.load { cwd? }` (cap `host.load`, chỉ Desktop): số lần chạy headless đang chạy, và thư mục có trên host không.
- Desktop chọn host ngay khi người dùng chọn "Host rảnh nhất" (không đợi lúc bấm Chạy), để hộp hiện cảnh báo của đúng host đó. Khi bấm Chạy, Desktop hỏi lại; host rảnh nhất đã đổi thì hộp chuyển host và chờ bấm lần nữa.
- Thư mục là một đường dẫn chung cho mọi host.

### Giới hạn đã biết

- Không giữ chỗ: hai lần chạy liền nhau có thể vào cùng một host.
- Quy trình đang chờ giữa hai bước hay chờ duyệt không được tính là bận.
- Chưa thử với nhiều host SSH thật.

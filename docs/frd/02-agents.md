# FRD: Agents view

Màn hình quản lý mọi agent Claude đang chạy, workflow, job, và việc chờ duyệt. Mở bằng nút Agents trên thanh trên.

## Mục đích

- Nhìn một lần biết agent nào đang cần bạn.
- Biết agent nào đang làm gì, ở phase nào.
- Xử lý quyền, cổng, duyệt job ngay tại chỗ.
- Không phải lục từng tab terminal.

## Phạm vi

Trong phạm vi:

- Trang chủ: Cần bạn, Đang chạy, Việc bị kẹt, Vừa xong của máy này và các host đã nối; chỉ xem và mở (FR-H trong phần flow).
- Bốn cách xem: Board (4 cột), Danh sách (gom theo repo), Flow (phase và subagent), Hội thoại.
- Việc: Ticket từ tracker, thay đổi chưa commit/push, job chất lượng.
- Control: Dừng/tiếp tục agent, duyệt quyền, trả lời câu hỏi, huỷ prompt xếp hàng.
- Timeline: sự kiện agent (cần bạn, đang chạy, idle, thoát).
- Phần "Kiểm tra" trên trang một Việc và trên Task view: kết quả từng lệnh kiểm tra của repo, chạy, chạy lại và dừng (FR-AH2); mới có phía trang.

Ngoài phạm vi:

- Host trên máy khác. Xem FRD Host từ xa.
- Quy trình workflow chi tiết. Xem FRD Framework.
- Lịch sử chạy, trace. Xem FRD Runtime và điều phối.
- Bot Discord và trang điện thoại. Xem FRD API, bot và điện thoại.

## Thuật ngữ

- **Card:** một tab Claude hoặc một phiên nền, một đơn vị trên Board.
- **Gate:** một điểm chặn trong workflow chờ người duyệt.
- **Workflow run:** một lần chạy quy trình (phase tuần tự hoặc song song).
- **Subagent:** agent do agent chính khởi động từ một prompt.

## Yêu cầu của host

Host cung cấp một dòng sự kiện toàn bộ: sự kiện agent, job, workflow, task. Desktop gọi lệnh `events.page` để lấy dòng theo thời gian.

### FR-AH1. Event log trên host

- Host ghi mọi sự kiện vào file log JSONL (`events/YYYY-MM-DD.jsonl`), giữ 30 ngày.
- Event có trường: `v`, `seq`, `ts`, `host`, `session`, `type` (ví dụ `task.started`, `execution.exited`), `data` (nội dung loại sự kiện).
- Desktop gọi `events.page {after, before, limit, kinds, search}` để lấy sự kiện, trả `events`, `days` (mỗi ngày với chi phí), `head` (seq mới nhất).
- AC:
  - `seq` tăng tiếp sau khi host khởi động lại và qua các ngày. Rust: `seq_goes_on_after_a_restart_and_across_days`.
  - Một trang là các sự kiện mới nhất dưới một `seq`, hoặc cũ nhất trên một `seq`; mỗi ngày có chi phí của các lần chạy đã xong. Rust: `a_page_is_the_newest_events_below_a_seq_or_the_oldest_above_one_and_each_day_has_the_cost_of_its_ended_runs`.

## Yêu cầu của màn hình, viết tay

Phần này không có trang flow: viết tay, như phần host ở trên. Số tiếp theo của dãy `FR-AH`.

### FR-AH2. Phần "Kiểm tra" của Việc và của Task (V4-3, IKE-428)

Spec: `docs/v4-quality-gates-spec.md` mục 6 "V4-3: on the screen" (AC25 đến AC29), mục 4 (các từ trạng thái) và mục 10.7 (hợp đồng với host). Bản vẽ: `docs/ui-sandbox/2026-12-26-checks-on-the-viec.html`. **Mới có phía trang.** Phía host (R5 đến R7 của IKE-412) chưa làm: xem "Chưa làm" ở cuối và FR-H22 trong FRD Host.

- **Chỗ đặt.** Trang một Việc: dưới "Lượt giao", trên "Lần chạy", cho thư mục của Lượt giao mới nhất (host liệt kê mới nhất trước). Task view (Agents, một Task của host): trên "Các lần chạy", cho thư mục của Task. Trang Việc chỉ hỏi host của máy này; Task view hỏi host của Task, kể cả host ở máy khác. Component: `src/components/ChecksPart.tsx`; đọc và gửi ở `src/lib/useChecks.ts`; phần thuần ở `src/lib/checks.ts`.
- **Cờ `checksRun`** của `host_status` (mục 10.7 của spec) quyết định phần này có hiện không, cho host của máy này: `true` thì chạy được; `false` (host nói không có `checks.run`) thì chỉ có câu "Host này chưa chạy được kiểm tra. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.", không hàng và không nút chạy; `null` (chưa có host hoặc chưa biết) thì hiện "Host chưa sẵn sàng.", giữ lần đọc cuối, không gửi gì; không có cờ (bản app bên dưới chưa biết cờ) thì **không vẽ gì và không hỏi host gì**. Với host ở máy khác, lệnh đọc tự trả `host_too_old` nếu host cũ. `host_status` đọc không được thì coi là host chưa sẵn sàng. Chỉ `false` rõ ràng mới là host cũ.
- **Mỗi kiểm tra của danh sách đã duyệt là một hàng**, đúng thứ tự danh sách: từ trạng thái (Chưa chạy, Chờ chạy, Đang chạy, Đạt, Không đạt, Quá giờ, Đã dừng, Mất liên lạc, Không chạy, Cũ), tên, "không bắt buộc" nếu có, nhãn "Không rào" khi lần chạy đó không được rào, một dòng nói thời gian ("{n} phút trước", "vừa xong", thời gian chạy, "tối đa {count} phút", "mã thoát {code}", "dừng sau {count} phút", "chạy được {time}" cho hàng bị dừng) và các câu cảnh báo bên dưới. Lệnh chuẩn bị là một hàng "Lệnh chuẩn bị" cho tới khi nó đạt. Thời gian "trước" chỉ nhích khi đồng hồ của trang chạy, không hỏi host.
- **Nút.** "Chạy kiểm tra" chạy tất cả, "Chạy lại" chạy một kiểm tra, "Chạy" khi hàng chưa từng chạy; hàng đang chờ hoặc đang chạy (cả lệnh chuẩn bị) có "Dừng", dừng theo `id` của hàng. Nút của hàng có tên đọc kèm tên kiểm tra. Nút tắt bằng `aria-disabled`, không bằng `disabled`, để tiêu điểm ở lại. "Chạy kiểm tra" tắt khi một kiểm tra của thư mục này đang chờ hoặc đang chạy. "Chạy lại" và "Chạy kiểm tra" tắt khi danh sách phải duyệt lại (`void`) hoặc thư mục đã mất (`folderGone`), không tắt theo `reason` của hàng cuối.
- **Đầu phần** giữ các huy hiệu: "Đang kiểm tra", "{count} bắt buộc chưa đạt", "Bắt buộc đã đạt" (Đạt kèm "Không rào" vẫn tính là đạt), và "Đang đo lại…" khi một lần đọc đang chờ. Hai nút "Chạy kiểm tra" và "Làm mới".
- **Hàng không còn tính:** danh sách phải duyệt lại hiện "Cần duyệt lại." rồi một trong hai câu (`changed`: "Danh sách hoặc thư mục repo đã đổi từ lúc duyệt. Xem lại rồi duyệt lại."; `fence`: "Host này giờ rào được lệnh kiểm tra. Xem lại danh sách rồi duyệt lại.") và nút "Mở Cài đặt"; kết quả khi đó đọc là "Cũ" ("lần trước: Đạt"), không đọc là "Đạt". Thư mục đã bị xóa giữ kết quả cuối, đọc là "Cũ", không chạy được. Lý do `stale` có câu riêng (danh sách phải duyệt lại, lệnh đã đổi, lệnh kiểm tra đã sửa tệp, một lần chạy đã bắt đầu trong lúc kiểm tra chạy, không đo được nội dung, nội dung đã đổi). Tệp tác tử đã sửa (`flagged`) hiện "Tác tử đã sửa {file}: nó quyết định kiểm tra chạy gì."
- **Vì sao chờ** chỉ theo `waitsFor` của host: `run` "Chờ lần chạy trong thư mục kết thúc", `check` "Chờ host rảnh: mỗi lúc một kiểm tra", `port` "Chờ cổng đã khai được trả lại". Không có hoặc là từ lạ thì chỉ "Chờ chạy". Trang không viết câu nào từ `reason`: nó hiện `message` của host như chữ thường, và một trạng thái trang không biết đọc là "Không chạy".
- **Một kết quả mở ra** thành "Lệnh và đầu ra": lệnh, thư mục, mã thoát, thời gian, rồi đầu ra đã giữ. Tất cả là chữ thường: không liên kết, không markup, ký tự điều khiển hiện dạng `⟨U+001B⟩`, ký tự vô hình trong lệnh cũng hiện. Dòng trên đầu ra có hai dạng: cả đầu ra không quá 8 KiB thì "Toàn bộ đầu ra, đã lọc khóa bí mật."; dài hơn thì "{kept} cuối trong {size} đầu ra, đã lọc khóa bí mật. Mở ra ở dòng cuối." Lệnh không in gì thì không có dòng và không có khung; đầu ra host không lọc được khóa thì trang nói "Không giữ đầu ra: không lọc được khóa bí mật trong đó."
- **Khi nào đọc** (`host_check_results`): lúc phần mở ra; mỗi lần host báo `checks-changed` của đúng host và thư mục này; khi một lần chạy trong thư mục kết thúc hoặc mất (`execution.exited`, `execution.lost`); khi host sẵn sàng lại; và khi bấm "Làm mới" (nút này vẫn dùng được khi đã có kết quả và cả khi danh sách trống, vì danh sách lưu trong Cài đặt không gửi push). Không bao giờ đọc theo thời gian trôi. Một lần đọc một lúc; điều được báo trong lúc một lần đọc đang đi chỉ cho thêm **một** lần đọc sau nó, dù được báo bao nhiêu lần. Sau khi bấm chạy, trang đặt ngay các hàng host trả (không đè hàng đã đọc mới hơn).
- **Các trường hợp khác.** Việc chưa có Lượt giao: "Việc này chưa có Lượt giao nên chưa có thư mục để kiểm tra. “Xong” không bị chặn." và không hỏi host. Thư mục ngoài git: "Thư mục này không nằm trong repo git, nên chưa đặt được kiểm tra." Đọc lỗi: "Không đọc được kết quả kiểm tra: {why}" và "Thử lại" (lần đọc cũ vẫn ở đó). Host từ chối một lần bấm: "Không xếp được kiểm tra: {why}" hoặc "Không dừng được kiểm tra: {why}", chữ của host là chữ thường. Phần mở ra: "Đang đọc…". Việc nhiều Lượt giao chỉ theo Lượt giao mới nhất; một dòng nói tên thư mục.
- **Bàn phím và tiếng Anh.** Mọi điều khiển dùng được chỉ bằng bàn phím. Tab đi: "Chạy kiểm tra", "Làm mới", rồi mỗi hàng: nút, "Lệnh và đầu ra", đầu ra đang mở (mũi tên cuộn). "Chạy lại" đổi thành "Dừng" và ngược lại ngay tại chỗ, giữ tiêu điểm; hàng đang giữ tiêu điểm mà biến mất (lệnh chuẩn bị vừa đạt) thì tiêu điểm sang "Làm mới". Một vùng trạng thái đọc mỗi lần đổi từ trạng thái một lần, kèm tên kiểm tra; im lần đọc đầu và không bao giờ đọc đầu ra. Khi app ở tiếng Anh, mọi chữ mới là tiếng Anh, dùng lại các mục có sẵn của `src/lib/en.ts`.
- **Chưa làm** (phía host, IKE-412 R5 đến R7): lệnh `check.run`, `check.stop`, `check.results`, các lệnh Tauri `host_check_run`, `host_check_stop`, `host_check_results`, trường `checksRun` của `host_status`, sự kiện `checks-changed`, kho bước 42, cap `checks.run`. Cho tới khi một host gửi `checksRun`, **trang không vẽ gì** trong app thật (trừ khi `host_status` đọc không được: khi đó phần mở ra và nói "Host chưa sẵn sàng."). Mọi test dưới đây chạy với host giả. Cũng chưa có: "Xong" nhìn kết quả (V4-6, nên câu "“Xong” không bị chặn" còn đúng), tự xếp kiểm tra (V4-4), kiểm tra trong quy trình (V4-5). "Mở Cài đặt" mở Cài đặt ở repo hiện tại, chưa phải repo của thư mục này.
- **Chưa kiểm:** app thật và host thật (chờ R7 và vòng QA V4-7); đọc bằng trình đọc màn hình thật (test chỉ xem chữ trong vùng trạng thái), `manual`; Windows và Linux.

AC (mỗi dòng là tiêu chí của spec và test của nó; tất cả ở `e2e/checks-part.spec.ts`):

- AC25: danh sách kiểm tra với từ trạng thái, thời gian, "Chạy kiểm tra" và "Chạy lại". `e2e: AC25: the Việc page shows every check of the repo with its state word, how long ago and its button, between Lượt giao and Lần chạy`, `e2e: AC25: Chạy kiểm tra asks for all, Dừng stops the row by its id, and Chạy lại asks for that one check`, `e2e: AC25: the Task view shows the same part above the lần chạy, for the folder of the Task`, `e2e: AC25, AC13: each ended state reads its word and what belongs under it, and can be run again`, `e2e: AC25: Không chạy shows the host's sentence for each reason, and a list approved again can be run although the row says approval`, `e2e: AC25: a result that does not count reads Cũ with what it was and why, and names the file the agent changed`, `e2e: AC25: a waiting row says what it waits for only as the host says it, a running one its limit, and each has Dừng`, `e2e: AC25: with every required check passed the part says so, whatever an optional one reads`.
- AC25, danh sách phải duyệt lại, thư mục mất, host cũ, host không nói cờ: `e2e: AC25: under a list to be approved again no result counts and nothing can be run, with a way to Cài đặt`, `e2e: AC25: a folder that was removed keeps its last results as Cũ, and nothing can be run`, `e2e: AC25: a host without checks.run shows the sentence of an older host and offers no run`, `e2e: AC25: a host that does not say the flag draws no part, and is asked nothing`.
- AC25, ngoài spec nhưng đã có test: lỗi đọc và bấm bị từ chối, thư mục ngoài git, Việc không có Lượt giao, Task của host ở máy khác. `e2e: AC25: a read that fails says why and Thử lại reads again; a press the host refuses says why`, `e2e: AC25: a folder outside a git repo says it cannot have checks`, `e2e: AC25: a Việc with no Lượt giao says there is no folder to check, and asks the host nothing`, `e2e: AC25: a Task of a remote host asks that host to read, run and stop, and reads again on that host's push`.
- AC26: kết quả mở ra là chữ thường. `e2e: AC26: a result opens to the command, exit code, duration and the output as plain text`, `e2e: AC26: a short output says it is whole, and a command that printed nothing has neither line nor box`, `e2e: AC26: the host's sentence is plain text too, and output that could not be filtered is said to be not kept`.
- AC27: khi nào đọc. `e2e: AC27: the Việc page reads when it opens, on a push of its folder, on a lần chạy ended and on Làm mới, and not as time passes`, `e2e: AC27: the Task view reads on its push and on the end of its lần chạy, and not as time passes`.
- AC28: repo chưa có lệnh kiểm tra. `e2e: AC28: a repo with no approved check says so, offers no run, and leads to Cài đặt`.
- AC29: bàn phím, tiêu điểm, vùng trạng thái, tiếng Anh. `e2e: AC29: run all, refresh, stop, run again and the output all work by keyboard alone`, `e2e: AC29: the focus stays on the button through Chạy lại, Dừng and a Chạy kiểm tra that goes off`, `e2e: AC29: when the row that holds the focus goes away, the focus goes to Làm mới`, `e2e: AC29: the way to Cài đặt works by keyboard`, `e2e: AC29: in English, the ended rows and the header are English`, `e2e: AC29: in English, waiting and running rows are English`. Mỗi trạng thái khác đọc bằng tiếng Anh: một test lặp theo trạng thái cùng tệp (tên có biến, nên không nêu từng cái).

### FR-AH3. Tự thử lại một bước hỏng: bộ soạn, lúc chờ, thẻ duyệt (V5-7, IKE-506)

Spec: `docs/v5-run-canvas-spec.md` mục 17.9 và 17.13 (AC39, AC43, AC51, AC52, AC73). Phía host là FR-H23 trong FRD Host. **Chỉ macOS**; trên Windows và Linux bộ soạn nói vì sao chưa dùng được (IKE-508). Sau khi host khởi động lại, bước đang chờ chưa tự đi tiếp: lần chạy hỏng và bạn bấm "Chạy tiếp".

- **Bộ soạn giai đoạn** (`StepRetry`, trong `StageEditor`): dưới mỗi bước của giai đoạn không phải thủ công, mục "Khi bước hỏng" có hai lựa chọn "Dừng lần chạy" (mặc định) và "Tự thử lại". Chọn "Tự thử lại" thì có "Số lần thử lại" (1, 2 hoặc 3 lần nữa) và "chờ" từ 0 đến 600 giây (đề sẵn: 1 lần nữa, chờ 30 giây). Dưới đó là câu nói thật: mỗi lần thử lại chạy lại cả bước với giới hạn như cũ nên bước có thể tốn gấp `extra` + 1 lần; thư mục giữ nguyên như lần trước để lại; ikeTerm tắt agent và mọi chương trình nó mở rồi mới thử lại, việc đã giao cho chương trình chạy sẵn (máy chủ build, tmux, dịch vụ) thì không tính; không chắc đã tắt hết thì không thử lại. Giá trị ngoài giới hạn là một vấn đề của quy trình, kèm câu nêu giới hạn ("Số lần thử lại từ 1 đến 3", "Thời gian chờ trước khi thử lại từ 0 đến 600 giây").
- **Chỗ không có:** giai đoạn chờ người nói "Giai đoạn chờ người không tự thử lại." và chỉ giữ chính sách để gỡ ("Bỏ tự thử lại"); host không nhận chính sách nói một lần cho cả quy trình "Host này không tự thử lại được: cần ikeTerm mới hơn, hoặc máy đó không xác nhận được chương trình cũ đã dừng."; quy trình quá 200 nút: "Quy trình có {n} nút. Tự thử lại chỉ dùng được khi có tối đa 200 nút." Fixer và nút không phải agent không có chính sách.
- **"Lưu lên host"** hỏi câu của AC29 cả khi đó là chính sách đầu tiên; quy trình có chính sách không được chuyển cùng lần chuyển Framework đầu tiên: app nói "Chưa chuyển lên host vì có tự thử lại: {tên}. Dùng \"Lưu lên host\" ở từng quy trình." (host cũng trả `left` trong `framework.import`).
- **Hộp "Chạy quy trình" ở tab Claude** nói "Tab Claude không tự thử lại bước hỏng. Muốn tự thử lại, hãy chạy trên host."
- **Lúc chờ:** nút và dòng của bước trong "Danh sách" đọc "Chờ thử lại" kèm "còn mm:ss" (khi giờ hẹn đã tới mà chưa có chỗ: "chờ tới lượt"); lần chạy vẫn là "Đang chạy". Thẻ nút có "Lần n/m", cả ở lần đầu của bước có chính sách; khung nút nói "Tự thử lại lần {n} sau khi hỏng" (hay "sau khi mất liên lạc"), liệt kê từng lần với chi phí và tổng. Sau "Chạy tiếp", n đi tiếp ("Lần 4/6"). Bước hết lần thử đọc "Hỏng" và lần chạy hỏng; lần chạy bị hủy khi bước đang chờ thì bước đọc "Hỏng". Client cũ đọc bước chờ là "Đang chạy".
- **Thẻ duyệt nói chi phí (AC73):** dòng "Có bước tự thử lại: một lần chạy có thể tốn gấp tới {n} lần." hoặc, khi chưa đọc được quy trình, "Chưa biết quy trình có bước tự thử lại hay không." nằm trên quy tắc monitor, quy tắc cột (thẻ và hộp chuyển quy tắc cũ), hộp chạy quy trình có sẵn quy trình, và thẻ lần chạy do bot đề xuất. Quy trình không có chính sách thì không có dòng. Component `RetryCostLine`.
- Test: `e2e/retry-policy.spec.ts` (AC39, AC43, AC51, AC52 và các câu của 17.9), phần câu chi phí ở `e2e/viec-columns.spec.ts` và `e2e/app.spec.ts`; phần thuần ở `src/lib/retry.check.ts`.
- **Chưa làm:** tự đi tiếp sau khi host khởi động lại; thử lại trên Windows và Linux. **Chưa kiểm:** app thật ngoài một lần thử trên macOS; nhìn bằng mắt từng chữ trên màn hình thật.

## Yêu cầu theo flow

Mỗi nhóm flow là một FR. Mỗi flow là một AC.

<!-- flows:start: generated by scripts/frd.mjs from docs/agents-view.html, do not edit -->

### FR-B. Tổng quan: Board và Danh sách

**B1. Chọn cách xem**

- Khi: Nút Danh sách / Board / Việc / Chất lượng
- Kết quả: Đổi cách xem, nhớ một lựa chọn cho cả app (iketerm.agentsLayout). Chưa chọn lần nào thì mở Board. Mỗi nút có số đếm việc cần làm.
- Test e2e: `the Agents board sorts sessions into four state columns, with --bg sessions and the worktree's changes to review`; `the row of views counts what waits for the user: Board its waiting sessions, Việc its tickets once read, Chất lượng a dot for an open failed job`

**B2. Lọc phạm vi**

- Khi: Tất cả repo / Repo này
- Kết quả: Phạm vi chung cho Board, Danh sách và Chất lượng, nhớ cho cả app (iketerm.agentsScope). Repo này gồm mọi worktree của repo và phiên nền --bg có cwd trong repo; không có bộ lọc worktree, không có tab ngoài repo. Số "N/M session" hiện ở góc phải.
- Test e2e: `the scope Tất cả repo / Repo này is kept for the app, and Chất lượng follows it instead of having its own repo picker`

**B3. Ẩn session rảnh quá 1 giờ**

- Khi: Ô tick trên thanh
- Kết quả: Ẩn tab rảnh quá 60 phút mà worktree sạch (cột Xong, chưa thoát). Tab còn thay đổi chờ review và tab đã thoát không bị ẩn. Ô ghi số đang ẩn, ví dụ (1). Nhớ lựa chọn cho cả app (iketerm.agentsHideIdle).
- Test e2e: `hiding sessions idle over an hour hides only those with a clean worktree, says how many, and is kept`

**B4. Xếp session vào cột**

- Khi: Tự động (Board)
- Kết quả: 4 cột: Cần bạn (chờ bạn, gate, job lỗi hoặc chờ duyệt, job chờ giai đoạn thủ công) / Đang chạy (busy, shell, phiên nền) / Chờ review (rảnh, worktree còn file chưa commit hoặc commit chưa push) / Xong (rảnh sạch, đã thoát). Tab đã thoát có chấm đỏ và nhãn Đã thoát. Trong cột, chờ lâu nhất đứng đầu.
- Test e2e: `the Agents board sorts sessions into four state columns, with --bg sessions and the worktree's changes to review`; `the board puts a job waiting for its manual stage in Cần bạn, and an exited tab in Xong with a red dot and its label`

**B5. Nội dung card Board**

- Khi: Tự động
- Kết quả: Tên, chấm trạng thái, thời gian ghi rõ loại (chờ / chạy / rảnh N phút), repo, tên worktree khi khác nhánh, nhánh hoặc tên workflow, ghi chú (Đã thoát \> cần gì \> Đang chờ lệnh nền \> phase đang chạy \> prompt cuối khi chưa có terminal), 5 dòng cuối terminal cập nhật mỗi 2 giây.
- Test e2e: `a board card names its worktree when it differs from the branch, says what its time is, and shows five terminal lines`; `Agents cards and rows show the last five lines of the terminal`

**B6. Danh sách theo repo**

- Khi: Cách xem Danh sách
- Kết quả: Gom theo repo; repo có session Cần bạn lên đầu, rồi repo có session đang chạy. Trong repo xếp theo 4 cột của Board (Cần bạn, Đang chạy, Chờ review, Xong), cùng cột thì chờ lâu nhất trước. Mỗi dòng: tên, worktree khi khác nhánh, nhánh hoặc workflow, thanh các lượt, ghi chú, thời gian ghi rõ chờ/chạy/rảnh, nhãn cột, chip thay đổi (Chờ review), 5 dòng terminal.
- Test e2e: `a list row orders like the board, and carries the board's column, time, worktree, changes chip and five terminal lines`

**B7. Trả lời agent ngay từ Agents view**

- Khi: Nút quyền trên card; bấm card đang chờ
- Kết quả: Card đang chờ quyền có 3 nút Cho phép / Luôn cho phép / Từ chối, ánh xạ theo chữ của lựa chọn thật trên terminal (Luôn cho phép mờ khi lời nhắc không có lựa chọn đó; Từ chối chọn No). Bấm card agent đang chờ (không phải gate hay job) mở pane câu hỏi nổi bên phải, đè lên board (board giữ nguyên độ rộng): lệnh hoặc file được hỏi, câu hỏi, 3 nút quyền, mọi lựa chọn, ô gõ câu trả lời, Mở terminal, Xem flow; Esc đóng. Sau khi bấm, nút tắt và ghi Đã gửi… tới khi agent đổi trạng thái. Khoá Đã gửi… mở lại khi lời nhắc trên màn hình đổi (kể cả khi trạng thái chưa kịp đổi) hoặc sau 15 giây. Số của lựa chọn đọc từ màn hình lúc bấm. Không đọc được lựa chọn thì Luôn cho phép tắt.
- Test e2e: `a permission prompt is answered from the card with the options the terminal shows: always and deny by their words, not their place`; `a prompt with only Yes and No has no always button, and Từ chối picks No`; `clicking a waiting card opens the question pane beside the board: it shows what is asked, picks an option, or types an answer`; `an answered prompt unlocks when the next prompt shows, though the agent never left waiting`

**B8. Dừng và Tiếp tục**

- Khi: Nút ở góc phải card (luôn thấy) và cuối dòng Danh sách
- Kết quả: Agent chạy, chờ lệnh nền hoặc chờ bạn: nút Dừng gửi Esc ngay, không hỏi; toast "Đã dừng …" có nút Tiếp tục trong 5 giây. Agent rảnh: nút Tiếp tục gửi "tiếp tục" ("continue" khi app tiếng Anh). Tắt với tab attach. Nút Mở terminal hiện khi rê chuột.
- Test e2e: `the stop button is on the board card without hovering, stops at once, and a toast offers Tiếp tục for a few seconds`

**B9. Mở terminal của tab**

- Khi: Nút terminal ở góc card (luôn thấy) và trên dòng Danh sách
- Kết quả: Chuyển sang Terminal view, chọn tab đó và đưa bàn phím vào terminal của tab, kể cả khi tab vốn đang active. Bấm cả card vẫn mở flow.
- Test e2e: `the open-terminal button is on the board card without hovering, and the tab's terminal takes the keyboard`

**B10. Xem thay đổi chưa commit**

- Khi: Chip "N file chưa commit · M commit chưa push" (cột Chờ review)
- Kết quả: Chip "N file chưa commit · M commit chưa push" trên card Chờ review và trên dòng Danh sách; bấm mở panel Thay đổi của worktree. Chip xuống dòng và nằm gọn trong card khi cột hẹp.
- Test e2e: `a list row orders like the board, and carries the board's column, time, worktree, changes chip and five terminal lines`

**B11. Phiên nền (--bg)**

- Khi: Card phiên nền trong cột Đang chạy
- Kết quả: Card phiên --bg (không có tab) ở cột Đang chạy (hoặc Cần bạn khi chờ). Nút Mở trong tab mở tab Shell và gõ claude attach \<id\>. Nút Dừng phiên luôn thấy ở góc card, hỏi xác nhận rồi chạy claude stop \<id\>. Card ẩn khi đã có tab.
- Test e2e: `a background session's card shows its stop button without hovering, and stopping still asks first`; `a background session opens as a Shell tab that types claude attach, shows the session's own status, and no longer sits on the board as a card of its own`; `a background session that Claude Code lists without a pid is stopped by its short id`; `a background session without an id cannot be attached`

**B12. Tab attach không nhận prompt tự động**

- Khi: Tab mở bằng Mở trong tab
- Kết quả: Tab mở bằng claude attach không nhận prompt tự động từ app: nút Tiếp tục và ô nhắn tắt, monitor tự gửi bị giữ lại. Nút tắt có tooltip nói lý do. Trả lời quyền hoặc câu hỏi do chính bạn bấm (B7) vẫn gửi được.
- Test e2e: `an attach tab never gets a prompt from the app: the board's composer and Continue button are off for it`

**B13. Chip liên kết dưới card**

- Khi: Chip ← / → dưới card hoặc dòng
- Kết quả: Dưới card và dòng: chip cho monitor nguồn ngoài (← tên · N event · N giữ), agent gửi cho agent, SendMessage. Chip vàng khi có event đang giữ chờ bạn. Bấm chip mở flow và mở đúng liên kết đó.
- Test e2e: `a session's monitors show as chips and in its Links strip; held events go out from the drawer, which shuts on Esc or a click outside`

**B14. Badge "1 prompt chờ"**

- Khi: Tự động
- Kết quả: Badge "1 prompt chờ" trên card và dòng khi có prompt xếp hàng chờ agent rảnh; tooltip nói vì sao còn chờ. Nút huỷ (icon danh sách gạch) ngay trong badge, giống nút trên dòng tab ở sidebar; huỷ rồi thì prompt không bao giờ được gửi.
- Test e2e: `a queued prompt can be cancelled from its board card`; `a prompt queued for a busy agent is sent only when that agent turns idle, and a cancelled one is never sent`

**B15. Trạng thái trống**

- Khi: Repo chưa có tab Claude / chưa có tab nào
- Kết quả: Khi chưa có tab Claude hay phiên nền nào: tiêu đề "Chưa có agent nào", lời dẫn, nút chính "Chạy quy trình" (mở hộp chạy quy trình trên repo đang chọn), và lối sang Việc, Chất lượng. Màn trống chỉ hiện ở Board và Danh sách, không lộ màn trống của Terminal bên dưới.
- Test e2e: `with no tab open, the Agents view shows only its own empty state, not the terminal one under it`

### FR-F. Flow của một session

**F1. Mở flow một session**

- Khi: Bấm card, dòng hoặc nút "Xem flow của …"
- Kết quả: Bấm card hoặc dòng (agent không chờ bạn), hoặc Xem flow trong pane câu hỏi, mở màn flow. Header: ← Tổng quan, tên, repo · worktree (khi khác nhánh) · nhánh, trạng thái, badge 1 prompt chờ có nút huỷ, số tác vụ nền, điều agent đang cần, nút quyền, Hội thoại, Dừng/Tiếp tục, Mở terminal.
- Test e2e: `a session's flow header names its worktree and cancels its queued prompt, as the card does`

**F2. Chọn nguồn của các cột**

- Khi: Nút Theo prompt / tên lần chạy quy trình
- Kết quả: Mặc định: lần chạy đang chạy, rồi lần mới nhất, rồi Theo prompt. Lần chạy do job ikeTerm sinh có tên "Job: \<workflow\> · giai đoạn N".
- Test e2e: `a session's flow follows its repo's Workflow run, else its prompts, and the side panel chats with the agent`

**F3. Cột phase và card agent**

- Khi: Màn flow có lần chạy
- Kết quả: Mỗi cột là một phase do script khai báo. Card là agent: loại, mô tả, trạng thái, token, thời gian, tool cuối. Rê chuột tô các cạnh nối.
- Test e2e: `a session's flow follows its repo's Workflow run, else its prompts, and the side panel chats with the agent`

**F4. Cột theo prompt**

- Khi: Màn flow không có workflow
- Kết quả: Mỗi cột là một prompt: card Agent chính và các subagent prompt đó khởi động.
- Test e2e: `a session's flow follows its repo's Workflow run, else its prompts, and the side panel chats with the agent`

**F5. Chọn card để xem chi tiết**

- Khi: Bấm một card trong flow
- Kết quả: Mở ngăn bên phải: loại, trạng thái, model, token, số tool, prompt, kết quả. Bấm lại để đóng; Esc hoặc bấm ngoài cũng đóng.
- Test e2e: `a session's monitors show as chips and in its Links strip; held events go out from the drawer, which shuts on Esc or a click outside`

**F6. Đường nối và chú giải**

- Khi: Màn flow có lần chạy
- Kết quả: Đường nối có màu: chuyển kết quả, thử lại sau lỗi, vòng lặp quay lại, đang chạy. Suy ra từ thứ tự agent trong run.
- Test e2e: `a session's flow follows its repo's Workflow run, else its prompts, and the side panel chats with the agent`

**F7. Dải Liên kết**

- Khi: Mục Liên kết trên màn flow
- Kết quả: Liệt kê monitor vào/ra và event 24 giờ. Chọn một liên kết mở ngăn chi tiết với các event.
- Test e2e: `a session's monitors show as chips and in its Links strip; held events go out from the drawer, which shuts on Esc or a click outside`

**F8. Gửi event đang giữ**

- Khi: Ngăn chi tiết của một liên kết
- Kết quả: Event giữ (monitor đặt chế độ inbox) chỉ gửi khi bạn bấm Gửi event giữ. Có nút bật hoặc tắt monitor.
- Test e2e: `a monitor set to the inbox holds its events until the user sends them`

**F9. Thêm Monitor cho session**

- Khi: Nút "Monitor cho session này"
- Kết quả: Mở trình tạo Monitor (issue, review, CI, agent → agent) cho repo của tab.
- Test e2e: `a repo with no issue or CI monitor offers to make one, and the Monitor wizard opens on that repo`

**F10. Quay về Tổng quan**

- Khi: ← Tổng quan
- Kết quả: Đóng flow, về Board hoặc Danh sách đang chọn.
- Test e2e: `the Agents overview lists Claude sessions by repo with waiting ones first, and opens, stops or shows the flow of a tab`

### FR-C. Hội thoại với agent

**C1. Mở ngăn Hội thoại**

- Khi: Nút Hội thoại ở header flow
- Kết quả: Ngăn bên phải có hai dạng Chat và CLI, nhớ lựa chọn cuối (iketerm.conversationMode). Kéo mép trái đổi độ rộng, lưu lại.
- Test e2e: `the conversation drawer reads like a chat: markdown, framed code with Copy, pictures, folded tool calls, and a width the user drags`

**C2. Gửi tin cho agent**

- Khi: Gõ trong ô nhập, Enter gửi, Shift+Enter xuống dòng
- Kết quả: Dán nội dung vào terminal của tab (bracketed paste). Tắt khi tab đã thoát hoặc là tab attach.
- Test e2e: `a session's flow follows its repo's Workflow run, else its prompts, and the side panel chats with the agent`

**C3. Đính kèm ảnh**

- Khi: Dán, kéo thả hoặc chọn file trong ô nhập
- Kết quả: Lưu ảnh vào thư mục paste như terminal rồi gửi kèm đường dẫn. Thumbnail bấm mở lớn.
- Test e2e: `the conversation drawer reads like a chat: markdown, framed code with Copy, pictures, folded tool calls, and a width the user drags`

**C4. Đọc tin kiểu chat**

- Khi: Ngăn ở dạng Chat
- Kết quả: Markdown, code có khung và nút Chép, tool call gập lại, giờ mỗi tin, dòng "đang làm…" khi agent bận. Phiên chưa có tin thì màn trống sạch.
- Test e2e: `the conversation drawer reads like a chat: markdown, framed code with Copy, pictures, folded tool calls, and a width the user drags`

**C5. Dạng CLI**

- Khi: Chuyển sang CLI trong ngăn
- Kết quả: Mượn đúng terminal xterm của tab vào ngăn, trả lại khi đóng hoặc đổi sang Chat.
- Test e2e: `the conversation drawer reads like a chat: markdown, framed code with Copy, pictures, folded tool calls, and a width the user drags`

### FR-J. Gate và Job (workflow của ikeTerm)

**J1. Gate: session chờ bạn duyệt**

- Khi: Run workflow trả về giá trị khớp luật gate (khai ở Thư viện)
- Kết quả: Session vào Cần bạn với nhãn gate. Nút hành động (tối đa 3) chỉ gõ sẵn prompt vào tab, không gửi. Gửi prompt mới thì gate hết.
- Test e2e: `a session at a gate waits in Cần bạn, its button types the prompt without sending it, and a newer prompt ends the gate`

**J2. Xem kết quả của gate**

- Khi: Nút Xem kết quả
- Kết quả: Mở ngăn Kết quả: nhãn luật, trường khớp, trích đoạn kết quả (cắt 4000 ký tự), chỉ để đọc trước khi duyệt.
- Test e2e: `a gate's flow view shows its card and result, and a run with no matching rule is just done`

**J3. Thanh tiến độ của job**

- Khi: Card hoặc dòng của tab chạy job
- Kết quả: Thanh các giai đoạn với màu theo trạng thái; nhãn mô tả giai đoạn hiện tại; chip mã ticket.
- Test e2e: `an ikeTerm workflow starts as a job: its first script is written, and the prompt that names it is typed, not sent`

**J4. Duyệt gate của job**

- Khi: Nút trên card job khi giai đoạn dừng ở gate
- Kết quả: Tùy trạng thái có: "Duyệt, chạy giai đoạn N…" (ghi script giai đoạn sau, chỉ gõ prompt), "Duyệt, nhờ tab Claude làm giai đoạn N…", "Duyệt, tôi tự làm giai đoạn N", "Duyệt, đóng job", "Chạy lại giai đoạn N…" (còn lỗi nặng), "Từ chối…".
- Test e2e: `a job at its gate waits in Cần bạn; approving writes the next stage's script with the earlier result, and only types the prompt`

**J5. Giai đoạn lỗi**

- Khi: Giai đoạn kết thúc FAILED
- Kết quả: Chỉ có nút "Chạy lại giai đoạn N…". Job tính là lỗi trong Chất lượng.
- Test e2e: `a job whose stage failed waits in Cần bạn with only Chạy lại giai đoạn N…, and it counts as failed in Chất lượng`

**J6. Giai đoạn thủ công**

- Khi: Giai đoạn khai là thủ công
- Kết quả: Nút "Nhờ tab Claude làm giai đoạn N…" và "Đánh dấu giai đoạn N xong".
- Test e2e: `a job's manual stage is marked done by the user, and the job's flow shows every stage`

**J7. Đóng job**

- Khi: Nút "Đóng job" khi mọi giai đoạn xong
- Kết quả: Đóng job, từ đó xem trong Chất lượng. Đóng ticket là việc riêng (Q7).
- Test e2e: `closing a ticket: the prompt is only typed; ikeTerm's own way needs a passing live test, shows the exact action, and runs nothing until confirmed`

**J8. Xem job**

- Khi: Nút Xem job
- Kết quả: Mở flow của tab với các giai đoạn của job làm cột.
- Test e2e: `a job's manual stage is marked done by the user, and the job's flow shows every stage`

### FR-W. Chạy quy trình

**W1. Mở hộp Chạy quy trình**

- Khi: Nút Chạy quy trình (thanh trên, Thư viện agent, Thao tác nhanh, New workspace)
- Kết quả: Mở hộp chọn workflow. Từ Agents view, repo mặc định theo phạm vi đang lọc.
- Test e2e: `the Agents view's Run workflow button opens the run dialog on the repo`

**W2. Chọn quy trình, nơi chạy, cách gửi**

- Khi: Trong hộp
- Kết quả: Chọn quy trình của repo hoặc của ikeTerm, tab mới (worktree) hay tab sẵn có, Gõ sẵn / Gửi luôn. Prompt luôn hiện để đọc.
- Test e2e: `the agent library lists a repo's workflows and runs one in a new worktree with the standard prompt`

**W3. Quy trình của ikeTerm chạy như job**

- Khi: Chọn quy trình trong thư viện ikeTerm
- Kết quả: Sinh script cho giai đoạn tự động (ike-\<job\>-\<n\>), gõ prompt tên script, không gửi. Repo tự điều phối nhận brief cho lead thay vì script.
- Test e2e: `an ikeTerm workflow starts as a job: its first script is written, and the prompt that names it is typed, not sent`

**W4. Nhúng skill của role**

- Khi: Trong hộp, mục "Skill sẽ nhúng theo role"
- Kết quả: Nhúng nội dung skill (tối đa 6000 ký tự mỗi skill, 12000 mỗi bước) vào prompt. Báo skill nào không đọc được.
- Test e2e: `a workflow run embeds the text of each role's skills read from their files, says which could not be read, and the job keeps the list`

**W5. Lấy ticket vào prompt**

- Khi: Ô Ticket trong hộp
- Kết quả: Ô Ticket trong hộp Chạy quy trình (khi giao từ Việc, hoặc workflow của ikeTerm): "Lấy từ ticket" tra bằng Tích hợp, điền tiêu đề và mô tả vào việc cần làm. Tra không ra thì báo đỏ "Không đọc được ticket này." (hoặc lỗi của lệnh). Mỗi lần tra mới xoá báo lỗi cũ.
- Test e2e: `in the run dialog a failed ticket lookup says so, and a later good one clears the message`

**W6. Chạy tiếp hoặc chạy lại lần chạy hỏng**

- Khi: Lần chạy hỏng hay đã hủy, trong Agents › Quy trình
- Kết quả: Hai nút cạnh "Xóa lần chạy". "Chạy tiếp từ bước hỏng" mở hộp xác nhận: giai đoạn chạy tiếp, các bước chạy lại, cách chạy (quyền, giới hạn, model), và nhắc rằng thay đổi của bước hỏng vẫn nằm trong thư mục, lần chạy khác dùng cùng thư mục có thể ghi đè. Bấm "Chạy tiếp" thì host chạy tiếp lần chạy cũ (FR-RT14). Nút này không hiện khi lần chạy bắt đầu với biến môi trường (đặt hay bỏ) hay account, còn blocker sau vòng sửa, hay host chưa ghi cách chạy. "Chạy lại từ đầu" mở hộp Chạy quy trình điền sẵn quy trình, việc, thư mục, ticket và cách chạy của lần chạy cũ; bấm Chạy thì tạo lần chạy mới. Quy trình cũ không còn trên host thì hộp không chọn quy trình nào thay, và báo người dùng chọn.
- Test e2e: `Agents, Quy trình: a failed run goes on from its failed step after a confirm, or starts again from the start filled in (IKE-233)`

**W7. Dừng và bật lại việc tự chạy**

- Khi: Nút Dừng hoặc Bật lại trong Runs view, Tasks view, Monitor panel, Settings › Agent
- Kết quả: Nút Dừng và Bật lại, hộp xác nhận mỗi nút, banner khi dừng (tiêu đề, khi nào, qua kênh nào, số lần chạy dừng được, không dừng được; dòng cuối cùng liệt kê những gì vẫn chạy và lần chạy nối với Việc). Danh sách những gì bị chặn nêu cả quy tắc cột, ở banner, hộp xác nhận và trang điện thoại. Dừng không yêu cầu chứng minh Desktop; bật lại chỉ cho Desktop đã được host chấp nhận.
- Test e2e: `a stopped host draws the banner with the title, since when, the channel, the counts and the re-arm button, and no stop button`; `re-arm asks one confirm, sends nothing on Hủy, and sends the command once on Bật lại, after which the banner goes and the stop button is back`

**W8. Lần chạy bị công tắc dừng**

- Khi: Lần chạy trong Runs view, có reason code "stop"
- Kết quả: Dòng Đã hủy; dòng bị công tắc dừng dưới nó (cả trên hàng dòng và trong trang chi tiết)
- Test e2e: `a run with the stop's reason code shows Đã hủy and, under it, bị công tắc dừng; a run without the code shows nothing extra`

**W9. Sơ đồ của một lần chạy**

- Khi: Agents › Quy trình, chọn một lần chạy, nút "Sơ đồ"
- Kết quả: Lần chạy vẽ thành sơ đồ: mỗi bước là một nút có tên, trạng thái, số lần và thời lượng; giai đoạn là khung quanh các nút. Phóng to, thu nhỏ, dời bằng chuột hay phím; Tab đi qua từng nút. Cửa sổ hẹp thì các bước song song xếp dọc. Host cũ thì nói chưa vẽ được và "Danh sách" vẫn dùng được.
- Test e2e: `AC17: a run is shown as a list or as a diagram, the list first`; `AC18: each node has its name, its state word, its attempts and its duration`; `AC23: Tab reaches the 200th node and brings it into view`; `AC25: a host that cannot draw a run says so, and the list still works`

**W10. Khung của một nút**

- Khi: Trong sơ đồ: bấm một nút, hoặc Enter; Escape đóng
- Kết quả: Khung nút cho biết trạng thái và lý do, giờ, từng lần chạy, chi phí, lượt, đầu vào, đầu ra, lỗi, ghi chú và lịch sử. Chữ chỉ đọc khi mở khung, hiện đúng như chữ thuần; "Xem toàn bộ" mới đọc cả prompt. Duyệt, Từ chối, Đã xong và xem push là đúng các nút của "Danh sách"; phía trên nút duyệt và push là các kiểm tra của giai đoạn cùng cảnh báo của chúng. Cửa sổ rộng thì khung đứng cạnh sơ đồ, hẹp hơn thì đứng dưới, hẹp nữa thì thay chỗ sơ đồ.
- Test e2e: `AC20: the panel of an agent says its state, its times, each lần chạy and its text as plain text`; `AC21: text is read when a panel opens, for its node, the whole prompt when pressed, and nothing is kept`; `AC24: Duyệt and Từ chối in the panel are the list's own command`; `AC59: the history of a node, in the order of the log, read once for the run and then what came since`; `AC60: the panel of a check: name, command, state, exit code, duration and kept output`; `AC24: beside the buttons of ${kind === "push" ? "a push" : "an approval"} the panel shows the stage's checks and their warnings`

**W11. Giai đoạn bị bỏ qua vì điều kiện**

- Khi: Agents › Quy trình, một lần chạy của quy trình có điều kiện
- Kết quả: Khi host xét được điều kiện: "Danh sách" ghi "Đã bỏ qua (điều kiện không đúng)" ở giai đoạn đó và vẫn tính nó là xong trong số giai đoạn. Trong sơ đồ, nút ghi "Đã bỏ qua" kèm "Điều kiện không đúng.". Khung của mọi nút thuộc giai đoạn có điều kiện nói điều kiện thành câu, rồi "Đúng" hay "Không đúng" và số đã đọc, hoặc "Chưa xét", hoặc vì sao không có số liệu nên giai đoạn vẫn chạy. "Chạy tiếp" không chạy lại giai đoạn đã bỏ qua. So sánh hai lần chạy nói lần nào bỏ qua, và không đưa số liệu cho lần đó.
- Test e2e: `AC31: the panel of a node says its stage's condition, whether it held and what was read`; `AC31: a condition with nothing to judge says why and that the stage ran, never that it held and never a count`; `AC32: a passed-over stage reads as skipped by its condition, and one skipped after a failure does not`; `AC32: the comparison of two runs says which run passed the stage over, and gives that run no figure for it`

**W12. Duyệt sau một giai đoạn bị bỏ qua**

- Khi: Nút Duyệt ở "Danh sách", khung của sơ đồ, hộp duyệt push hoặc danh sách Lượt giao
- Kết quả: Khi host xét được điều kiện: chỗ duyệt ghi "Đã bỏ qua: {giai đoạn} (điều kiện không đúng)", mỗi giai đoạn một dòng; giai đoạn bị bỏ qua theo số lỗi thì dòng ghi thêm "theo số lỗi agent tự báo", để người duyệt biết giai đoạn nào không chạy trước khi đồng ý. Không có giai đoạn nào bị bỏ qua thì không thêm gì.
- Test e2e: `AC69: an approval names each passed-over stage, in the list and in the panel of the diagram`; `AC69: an approval before which nothing was passed over says nothing about it`; `AC69: the dialog of a push approval names each passed-over stage`; `AC69: the approval of a step's result, in the list of Lượt giao, names each passed-over stage`

### FR-T. Việc: ticket và Bảng việc

**T1. Danh sách hoặc Bảng**

- Khi: Nút Danh sách / Bảng trong pane Việc
- Kết quả: Đổi cách xem, nhớ (iketerm.tasksLayout).
- Test e2e: `the Tasks board puts each ticket in a column by where giving it stands, filters what waits for the user, and links a loose session to a ticket`

**T2. Lọc và tìm ticket**

- Khi: Phạm vi (Giao cho tôi, Tôi tạo, Tất cả mở), nguồn Jira/GitHub/GitLab, repo, ô tìm
- Kết quả: Đọc ticket mở từ gh, glab, Jira. Tìm theo mã hoặc tiêu đề.
- Test e2e: `the Tasks pane lists tickets read with gh, shows the text, and giving one opens the dialog with its text and a worktree name from the ticket`

**T3. Tải thêm và tải lại**

- Khi: Cuộn tới cuối, nút Tải lại
- Kết quả: 50 ticket một trang, tối đa 10 trang. Tự đọc lại khi Monitor issue của repo chạy. Ô tìm dính trên khi cuộn.
- Test e2e: `the Tasks list loads the next page when its end comes into view, the toolbar and search stay in sight, and a Jira ticket with no repo says so`

**T4. Chi tiết ticket**

- Khi: Bấm một ticket
- Kết quả: Bấm một ticket: khung chi tiết (mã, trạng thái, nguồn, tiêu đề, repo, người được giao, nhãn, cảnh báo nội dung do người khác viết, mô tả, Mở link, Giao cho agent…) nằm cạnh danh sách từ bề rộng 1024px của vùng nội dung, dính khi cuộn. Hẹp hơn thì nằm dưới danh sách.
- Test e2e: `on a laptop-wide window a ticket's text sits beside the list, not below it`; `the Tasks pane lists tickets read with gh, shows the text, and giving one opens the dialog with its text and a worktree name from the ticket`

**T5. Giao ticket cho agent**

- Khi: Nút Giao…
- Kết quả: Mở hộp Chạy quy trình với ticket và tên worktree lấy từ ticket. Giao lần hai báo ticket đã giao. Nội dung ticket là chữ người ngoài: chế độ tay luôn hiện prompt, Gửi luôn chỉ khi chọn rõ.
- Test e2e: `a ticket already given says so when it is given again`

**T6. Giao từ Monitor issue**

- Khi: Thẻ issue trong inbox Monitor, hoặc Monitor đặt tự giao
- Kết quả: Giao tay từ thẻ, hoặc tự tạo worktree và ghi lại; vượt giới hạn thì issue nằm lại inbox.
- Test e2e: `an issue event in the Monitor inbox can be given to an agent from its card`; `a Monitor set to give new issues by itself makes a worktree and records it, and an issue over the cap stays in the inbox`

**T7. Bảng việc: xếp cột**

- Khi: Chế độ Bảng
- Kết quả: Cột Phiên chưa gắn việc, rồi Chưa giao, Đang làm, Chờ duyệt, Xong. Thứ tự đặt thẻ: bạn đặt tay, trạng thái tracker, trạng thái giao việc. Job lỗi ở Đang làm kèm nhãn Lỗi; ticket mất tab ở Chờ duyệt. Nút Cần bạn lọc thẻ chờ bạn.
- Test e2e: `the Tasks board puts each ticket in a column by where giving it stands, filters what waits for the user, and links a loose session to a ticket`

**T8. Gắn phiên lỏng với ticket**

- Khi: Nút trên card ở cột Phiên chưa gắn việc
- Kết quả: Tạo bản ghi gắn phiên (theo thư mục) với ticket; thẻ chuyển sang cột đúng trạng thái.
- Test e2e: `the Tasks board puts each ticket in a column by where giving it stands, filters what waits for the user, and links a loose session to a ticket`

**T9. Kéo thả thẻ sang cột**

- Khi: Kéo thẻ
- Kết quả: Cột có workflow: mở hộp Giao đúng workflow. Cột có lệnh: gõ lệnh vào tab của thẻ, không gửi. Cột có đặt trạng thái: hỏi trước, làm đúng một lần. Cột không có gì: chỉ đổi cột trong ikeTerm.
- Test e2e: `dropping a card on a column that carries a workflow opens the Give dialog on that workflow`; `a column that sets a status asks first, does exactly that once on confirmation, and a refusal leaves the card where it was`; `with writing to the tracker off, a column that sets a status only moves the card in ikeTerm and says so`

**T10. Khai cột theo repo**

- Khi: Nút Cột…
- Kết quả: Mỗi cột: tên, vai trò, trạng thái tracker, việc xử lý (workflow, lệnh, không), đặt trạng thái, Tự chạy, giới hạn. Lưu cùng framework ở thư mục dữ liệu ikeTerm. Không khai thì dùng bộ mẫu 4 cột.
- Test e2e: `the columns of a repo are edited in a dialog and kept in ikeTerm's own data`

**T11. Tự chạy theo trạng thái tracker**

- Khi: Cột bật Tự chạy
- Kết quả: Mỗi lần đọc ticket, so với trạng thái đã thấy; đổi sang trạng thái khớp thì đặt thẻ vào cột và chạy việc xử lý, trong giới hạn của cột. Host có cap quy tắc cột thì Desktop không chạy bộ đếm này nữa (T21).
- Test e2e: `a column set to run by itself acts when the tracker moves a ticket into its status, under its cap`

**T12. Ghi trạng thái lên tracker**

- Khi: Cột đặt trạng thái (Cài đặt › Tích hợp: Cho ikeTerm đặt trạng thái ticket, mặc định tắt)
- Kết quả: Hộp xác nhận cho thấy đúng việc sẽ làm. Tắt công tắc thì chỉ đổi cột trong ikeTerm và báo rõ.
- Test e2e: `a column that sets a status asks first, does exactly that once on confirmation, and a refusal leaves the card where it was`; `with writing to the tracker off, a column that sets a status only moves the card in ikeTerm and says so`

**T13. Bảng Việc của host**

- Khi: Pane Việc, chế độ Bảng, khi host có Việc
- Kết quả: Host có Việc thì bảng Việc thay bảng ticket: cột Chưa giao, Đang làm, Chờ duyệt, Xong dùng chung cho mọi repo (host có quy tắc cột thì mỗi repo có bộ cột riêng, xem T22), cột Chờ xếp bật tắt được, Việc đã hủy nằm sau bộ lọc Đã hủy. Phiên chưa gắn việc và nút Cần bạn chuyển sang bảng này. Thẻ hiện repo, chi phí, Lượt giao mới nhất và link pull request khi có. Dấu Cần bạn không đổi cột của thẻ. Chưa kéo thả: thả thẻ vào cột chưa chạy gì và chưa ghi trạng thái lên tracker (chờ V1-5 và V1-8).
- Test e2e: `each Việc sits in the column of its status`; `the Việc board takes the ticket board's place and keeps the loose sessions`; `the cần bạn mark is shown on the card and never moves it`

**T14. Danh sách, Chờ xếp và Cũ hơn**

- Khi: Nút Danh sách, cột Chờ xếp, nút Cũ hơn
- Kết quả: Danh sách liệt kê Việc theo trạng thái. Chờ xếp chỉ đọc khi cột hay danh sách của nó đang hiện. Xong và Đã hủy đọc khi bạn mở, mỗi trang 200 thẻ, Cũ hơn đọc trang kế; một trạng thái dài hơn các trang vẫn tới được từng trang một. Thẻ đã tải bằng Cũ hơn ở lại cho tới khi bạn tải lại bảng.
- Test e2e: `the list and the backlog show the Việc of their status`; `a status longer than the board's pages is reachable page by page from its list`

**T15. Trang chi tiết của một Việc**

- Khi: Bấm một thẻ Việc
- Kết quả: Hộp chi tiết cho thấy các trường, chi phí, mọi Lượt giao (mỗi Lượt giao có Bỏ nối), lần chạy, Plan, gate, dòng thời gian của Việc và nhật ký kiểm toán. Danh sách bị cắt thì nói rõ. Lần chạy không có chi phí thì không hiện số 0. Quyết định trước khi nối được đọc theo id của gate, Plan hay lần chạy. Host không có kiểm toán chống sửa thì trang nói vậy. Bấm một Lượt giao mở hộp xem thay đổi của nó.
- Test e2e: `the detail shows the chain of the Việc and names a cut list`; `the detail reads the audit trail by Việc and shows when it is not tamper-evident`; `the detail opens the review of the Lượt giao it points to`

**T16. Tạo, sửa, chuyển và chặn Việc**

- Khi: Nút Việc mới, menu thẻ, trang chi tiết
- Kết quả: Việc mới gửi host đúng những gì bạn điền. Sửa chỉ gửi trường đã đổi, bấm Lưu khi không đổi gì thì không gọi host. Chuyển và đóng gửi trạng thái và bản sửa trang đang hiện; bản của host khác thì host từ chối và thẻ ở lại, trang hiện lời của host. Một Việc bị chặn hiện lý do và giữ trạng thái.
- Test e2e: `a new Việc is created with only what the owner filled`; `an edit sends only what changed`; `a move and a close send the status and revision the page showed`

**T17. Nhập ticket thành Việc và nối Lượt giao**

- Khi: Nút Nhập thành Việc… trong chi tiết ticket; Nối vào Việc…
- Kết quả: Bạn chọn từng ticket (hoặc vài ticket) để nhập; Desktop chỉ gửi host mã, tiêu đề và link đã làm sạch. Thẻ đã giao từ trước nối với Việc khớp. Không tự nhập hàng loạt. Ticket đã nhập không nhập hai lần. Nối một Lượt giao vào Việc từ cả hai phía và bỏ nối ở trang chi tiết; host chỉ cho nối khi Việc có repo và ở Chưa giao, Đang làm hoặc Chờ duyệt.
- Test e2e: `an imported ticket sends the host only its key, title and link`; `a ticket already imported is not imported twice`; `a Lượt giao is linked from both sides and unlinked from the detail`

**T18. Host chưa có Việc hoặc chưa sẵn sàng**

- Khi: Mở pane Việc khi host cũ, đang bật lại, hoặc đã nhớ host có Việc
- Kết quả: Host không có khả năng Việc (đọc trả null hoặc ghi báo host cũ) thì bảng ticket cũ giữ nguyên, không có màn Việc. Đã từng thấy Việc ở lần chạy trước mà host chưa trả lời thì hiện màn Việc ở trạng thái chưa sẵn sàng, mọi thao tác ghi tắt, không bao giờ quay về bảng cũ. Lỗi nội bộ của host không bật lại bảng cũ. Vòng đọc hỏng giữa chừng giữ các thẻ đã có.
- Test e2e: `a host without the Việc caps keeps the old boards and shows no Việc screen`; `while the host is not ready the Việc board says so and sends no write`; `a Desktop that remembers a host with Việc shows the Việc screen as not ready, never the old board`

**T19. Giao một Việc từ bảng**

- Khi: Menu thẻ hoặc trang chi tiết của một Việc: nút Giao…
- Kết quả: Hộp giao đọc lại cả Việc (mô tả, tiêu chí) rồi cho thấy đúng chữ sẽ gửi: Việc nằm trong một khung có dấu riêng mỗi lần giao, kèm câu dặn cố định ngoài khung; ghi chú của bạn đi sau, luôn trống lúc mở và không được lưu. Mặc định là một worktree mới tên theo mã Việc (lệnh sau-khi-tạo của repo không chạy, hộp nói rõ), hoặc thư mục repo; mức quyền không mở sẵn ở "run", và ở "read" với Việc nhập từ ticket. Giao tạo một Lượt giao, nối nó vào Việc rồi chạy; xong thì Việc từ Chưa giao hoặc Chờ duyệt chuyển sang Đang làm. Một lệnh bị từ chối thì dừng, hủy Lượt giao đã tạo và hiện lời của host. Không giao khi Lượt giao mới nhất còn chạy. Việc đã đóng mà quy trình còn chạy thì trang chi tiết báo. Cũng giao được bằng một quy trình của host: chọn ở "Cách chạy" (không có quy trình của tiện ích; nhớ theo repo), một lệnh bắt đầu mang mã Việc để host kiểm và nối; bị từ chối thì không hủy gì và hộp đọc lại Việc trước khi cho giao lại. Host cũ chưa có cap thì chỉ giao được một Lượt giao và hộp nói vì sao. Host đang chạy đủ số lần chạy thì Lượt giao vào hàng chờ: không gì bị hủy, Việc vẫn chuyển sang Đang làm, hộp đóng và một thông báo nói Lượt giao đang chờ trên host nào. Host không có hàng rào thì thông báo nói thêm là lần chạy có thể bắt đầu khi bạn không ngồi máy. Việc đang có Lượt giao chờ thì nút Giao tắt và hộp nói vì sao; danh sách chờ được đọc khi mở hộp và đọc lại ngay trước khi gửi, không đọc được thì nút Giao vẫn tắt.
- Test e2e: `giving a Việc as one Lượt giao makes, links and starts it in that order`; `a refused link starts nothing and cancels the Lượt giao made`; `a given Việc moves to Đang làm and keeps the rest`; `a closed Việc whose workflow run is still going says so`; `AC140, AC141: a give that waits cancels nothing, moves the Việc to Đang làm, closes and says where it waits`; `AC145: a Việc with any Lượt giao that waits cannot be given again`; `AC145: a wait made after the dialog opened stops the send: an alert says why and nothing is made`

**T20. Quy tắc của cột**

- Khi: Tiêu đề cột Chưa giao, Đang làm hoặc Chờ duyệt của bảng Việc, khi host có cap quy tắc cột và bảng đang lọc một repo
- Kết quả: Hộp "Quy tắc của cột" có workflow của host, chỉ dẫn do bạn viết (gửi nguyên văn kèm khóa VIEC-n của Việc, không kèm tiêu đề hay mô tả), số lần chạy tối đa mỗi giờ (1 đến 20), quyền và giới hạn của lần chạy (bắt buộc đặt thời gian hoặc chi phí). Nút Lưu, Duyệt, Tắt, Xóa. Duyệt hỏi một lần và nói bốn điều: giới hạn áp cho từng bước; bấm dừng việc tự chạy thì lần chạy nối với Việc dừng ở ranh giới chứ không bị kết thúc; tệp agent của repo không nằm trong phần được duyệt và lần chạy làm trong thư mục chính; một Desktop bản cũ vẫn có thể gõ sẵn chỉ dẫn bằng bộ đếm cũ. Tắt rút lại việc duyệt, bật lại là một lần duyệt mới. Trạng thái bằng chữ: Chưa duyệt, Đang bật, Mất hiệu lực (kèm lý do: quy tắc đổi, workflow hoặc role đổi, host đã được rào) và Host đang dừng. Chỉ việc bạn tự chuyển một Việc vào cột trên Desktop mới bắt đầu một lần chạy; đóng từ điện thoại, đổi trạng thái trên tracker hay việc do quy tắc làm thì không. Việc vẫn chuyển dù quy tắc từ chối: thẻ và hộp hiện một dòng "Quy tắc không chạy: …" với lý do (quy tắc mất hiệu lực, chưa duyệt, host đang dừng, host chưa được rào, hết lượt trong giờ, Việc đang có lần chạy, thư mục đang có lần chạy khác, Việc vừa giao tay, Việc đổi repo); không xếp hàng, không chạy lại khi bật lại. Repo còn cột ticket cũ tự chạy thì ikeTerm tắt tự chạy của chúng trước rồi mới gửi lệnh duyệt; lưu hỏng thì không gửi gì. Ở "Mọi repo" tiêu đề chỉ đọc.
- Test e2e: `the rule box turns the old timer off before it sends the approval, shows the refusal, the fence void and a failed read, and writes no rule under Mọi repo`

**T21. Chuyển cột ticket cũ của một repo**

- Khi: Dòng mời chuyển đổi trên bảng Việc của repo còn bộ cột ticket cũ, khi host có cap quy tắc cột
- Kết quả: Chuyển đổi là một hành động rõ ràng cho mỗi repo, không bao giờ ngầm. Hộp cho thấy từng cột cũ sẽ thành gì: cột của bảng Việc theo vai trò (giữ tên và thứ tự; cột thứ hai cùng vai trò và cột không có vai trò chỉ được liệt kê; trạng thái còn thiếu thêm vào ở dạng ẩn), một quy tắc ứng viên khi cột tự chạy một workflow mà host biết (bạn viết chỉ dẫn, đặt quyền, giới hạn và số lần mỗi giờ, ikeTerm không đoán), hoặc bỏ kèm lý do (workflow host không có, tự chạy bằng lead hay bằng chỉ dẫn gõ vào tab, giai đoạn, số chạy cùng lúc, trạng thái tracker). Xác nhận thì lưu các quy tắc, rồi ghi bộ cột mới cùng việc tắt tự chạy của mọi cột cũ trong một lần lưu tệp, rồi mới gửi lệnh duyệt; lưu tệp hỏng thì không gửi lệnh duyệt nào. Đóng hộp hay từ chối không đổi gì: cấu hình cũ giữ nguyên từng byte. Host có cap thì Desktop không còn chạy bộ đếm cũ theo trạng thái tracker (cả khi host đang tắt hay vừa mất sau khi từng có cap), host không có cap thì bộ đếm cũ chạy như trước. Repo còn cột tự chạy cũ mà chưa có quy tắc được duyệt có một dòng nói bộ đếm cũ không còn chạy và nói nơi làm quy tắc.
- Test e2e: `the conversion dialog opens on the owner's action, changes nothing when closed, and on confirm saves the rules, the set and auto off in one file save before it approves`; `a host with column rules runs no tracker timer: no ticket read for it, no run, no typing, no worktree`; `a host that is down runs no tracker timer, not even after it once listed column rules`; `a host up without column rules still runs the tracker timer: one ticket moved into an auto column is acted on`

**T22. Cột của bảng Việc theo repo**

- Khi: Nút chỉnh cột cạnh ô chọn repo; "Cột ticket…" khi host có cap quy tắc cột
- Kết quả: Mỗi repo có bộ cột riêng của bảng Việc: sáu trạng thái, mỗi trạng thái nhiều nhất một cột với tên bạn đặt, thứ tự và dấu hiện hay ẩn; có nút khôi phục bộ mẫu, một hộp xác nhận khi lưu, dùng được bằng bàn phím. Chỉ ghi vào tệp riêng của Desktop, host không lưu cột; Desktop thứ hai của cùng host có bộ cột riêng và hộp nói vậy. Repo chưa có bộ, Việc không có repo và "Mọi repo" dùng bộ mẫu; ở "Mọi repo" nút chỉnh tắt và nói vì sao. Đổi tên, đổi thứ tự, ẩn hay hiện không đổi Việc, trạng thái hay quy tắc nào. Việc ở trạng thái không có cột không hiện trên bảng: một dòng "n Việc ở trạng thái không có cột" dẫn tới danh sách lọc theo trạng thái đó, menu thẻ vẫn cho chuyển tới trạng thái ấy. Quy tắc trên cột ẩn vẫn bật và hiện ở dải "Quy tắc của cột đã ẩn"; hộp lưu nói tên quy tắc trước khi ẩn cột. Trên host có cap, "Cột ticket…" mở hộp này cho repo đang chọn ở bảng Việc; host không có cap thì hộp cột cũ và bảng cũ như trước.
- Test e2e: `the board shows the picked repo's own column set, the sample set under Mọi repo, and a move by the menu writes the status and revision it showed`; `a hidden column moves no Việc and no rule: the board counts the Việc with no column, links to their list, and keeps the armed rule in a strip`; `the column editor writes only the Desktop's file after one confirm, names an armed rule it would hide, and Cột ticket… edits the repo picked on the board`; `a host without column rules shows no column set, no rule box and no offer`

**T23. Hai lý do mới trên thẻ: agent chưa Sẵn sàng, vượt trần của agent (IKE-346)**

- Khi: Việc bạn chuyển vào cột có quy tắc mà quy tắc không chạy vì agent của Role (thẻ và hộp "Quy tắc của cột")
- Kết quả: Thẻ và hộp hiện thêm hai dòng: "Quy tắc không chạy: agent chưa Sẵn sàng" và "Quy tắc không chạy: vượt trần của agent". Host ghi lý do vượt trần cả cho tệp agent của repo; thẻ nói cùng một câu. Một lý do Desktop không biết vẫn hiện dòng chung "host không bắt đầu được lần chạy". Hai câu không nêu tên agent nào. Việc vẫn chuyển; không xếp hàng, không chạy lại khi bật lại (như T20).
- Test e2e: không có riêng: lý do chỉ kiểm bằng check thuần columnRules.check.ts (mỗi lý do có chữ riêng, lý do lạ vẫn là dòng chung) và test Rust ac71\_ đọc danh sách lý do của Desktop như văn bản

**T24. Chọn người nhận có kiểu của một Việc**

- Khi: Hộp tạo hay sửa Việc ("Việc mới…" hoặc sửa): nhóm "Người nhận" thay ô chữ "Người làm", khi host có agent, Đội và cách dùng
- Kết quả: Chỉ khi host\_agent\_def\_list, host\_team\_list và host\_workflow\_use\_list đều đã trả về một danh sách thì hộp hiện nhóm "Người nhận" với bốn loại: "Người" (ô chữ cũ, cùng nhãn "Người làm", cùng luật), "Agent", "Đội", "Cách dùng quy trình" (không có phòng ban) và "Không giao" rõ ràng. Trong lúc các danh sách còn đang đọc hoặc khi một danh sách không trả về danh sách, hộp CHÍNH XÁC như hôm nay: một ô chữ, không thông báo; nếu bạn đã gõ trong ô đó thì bộ chọn đến sau mở ở "Người" và giữ chữ ấy. Agent: mọi định nghĩa kèm chữ trạng thái, chỉ agent Sẵn sàng chọn được; agent khác mờ và ghi "chưa Sẵn sàng" kèm trạng thái; một Role host có mà chưa có định nghĩa mờ ghi "chưa có định nghĩa". Đội: Đội nào cũng chọn được, dòng dưới ghi trưởng nhóm và trạng thái của họ (trưởng nhóm chưa Sẵn sàng được hiện, không phải lý do từ chối). Cách dùng: cách dùng riêng của repo và cách dùng của ikeTerm mà workflow còn đều chọn được; cái đã mất workflow mờ ghi "quy trình đã mất"; cái không đọc được vắng mặt. Sửa một Việc đã có người nhận có kiểu thì bộ chọn mở ở mục đó, kèm dấu như ở T26, và giữ nguyên nếu bạn không đổi. Bộ chọn chưa chạm thì không gửi khóa người nhận nào (sửa tiêu đề không đụng người nhận). Ô "Người" trống là lỗi và Lưu mờ ("Nhập tên người, hoặc chọn Không giao."); khi chuyển một Việc có kiểu sang Người, ô bắt đầu TRỐNG và tên trùng tên đã lưu bị chặn với dòng "Tên này trùng tên của mục đang giao; nhập tên khác để đổi sang người.".
- Test e2e: `the assignee is a picker when the host has agents, Đội and uses`; `the picker marks what cannot be taken`; `the picker of a typed Việc arrives on its stored target when the owner typed nothing`; `the assignee is a text box while the lists are being read, and the picker arrives on the text the owner typed`; `an empty Người box is an error and Save is off`; `a person's text equal to the stored name of a typed Việc is not sent`; `the assignee is picked by keyboard only`; `Enter in a text box of the picker sends nothing`

**T25. Host chưa có người nhận có kiểu: về ô chữ, bảng Việc vẫn chạy**

- Khi: Lưu một Việc với người nhận có kiểu lên host có Đội và cách dùng nhưng chưa có cap item\_assignee
- Kết quả: Host\_status nói ngay host có cap này không: không có thì ô chữ hiện từ lần mở đầu tiên. Khi app chưa biết (chưa có câu trả lời), bộ chọn hiện và Desktop biết từ câu trả lời của lần ghi có kiểu đầu tiên: host\_too\_old, và không frame nào được gửi. Tên đang gõ trong bộ chọn được giữ khi nó đổi thành ô chữ. Hộp hiện đúng một dòng "host này chưa có người nhận có kiểu; dừng các terminal rồi mở lại ikeTerm để chạy host mới" (lời của đường chuyển tiếp), trở về ô chữ "Người làm" đơn, giữ nguyên mọi giá trị khác bạn đã gõ (khi sửa, ô chữ giữ tên đã lưu để một lần Lưu sau không xóa người nhận), và không gửi lại. Bảng Việc, trang chi tiết và mọi lời gọi Việc khác vẫn chạy: câu trả lời này KHÔNG chuyển cap của Việc sang "không có" như một host\_too\_old thường. Bộ chọn tắt cho tới khi Desktop đọc lại host (host đi rồi quay lại sẵn sàng, hoặc thế hệ host đổi): lúc đó bộ chọn hiện lại. Host cũ hơn nữa (không có Đội hay cách dùng) chưa bao giờ có bộ chọn: hộp như hôm nay, không thông báo.
- Test e2e: `the assignee is a text box until the host has agents, Đội and uses: ${name}`; `a host without typed assignees falls back to the text box and the board stays`; `after a refused typed edit the text box holds the stored name and a Save sends no clear`; `the picker comes back after the host returns`; `the picker comes back when the generation changes`; `with itemAssignee false the assignee is the text box from the first opening: ${first}`; `a name typed in the picker is kept when host_status then says there is no typed assignee`

**T26. Người nhận có kiểu hiện trên chi tiết và hộp sửa Việc**

- Khi: Trang chi tiết của một Việc có người nhận có kiểu; hộp sửa Việc đó
- Kết quả: Chi tiết hiện chữ người nhận đã lưu làm tên (tên lúc giao), từ chỉ loại, và điều host nói BÂY GIỜ về giá trị có kiểu: agent thì chữ trạng thái của nó (Tạm dừng, Chấm dứt, ... ; agent không Sẵn sàng không bao giờ hiện như bình thường); "không còn trên host" khi bản ghi đã mất; "quy trình đã mất" khi workflow của cách dùng đã mất; "không đọc được" (ở cả hai dạng host trả về) kèm chữ đã lưu như đã lưu. Việc không có giá trị có kiểu hiện chữ hay "—" đúng như hôm nay; Việc cũ trả về không có khóa này vẫn đọc và hiện như trước. Thẻ trên bảng không đổi. Hộp sửa Việc mở bộ chọn ở mục đã lưu, đánh dấu như trên, và giữ nó nếu bạn không đổi.
- Test e2e: `a Việc whose assignee is ${name} shows what the host says now`; `a Việc with no assignee shows a dash, as before`; `the dialog of a Việc opens its picker on the stored target, marked, and keeps it`; `a Việc answered with no typed value is read and shown as before`

**T27. Gửi người nhận có kiểu: một người ghi, lời từ chối, giao không bắt đầu gì**

- Khi: Lưu hộp Việc có chọn người nhận (tạo hoặc sửa)
- Kết quả: Một lần lưu chỉ có MỘT người ghi: chọn có kiểu thì gửi assigneeTarget {kind, id} và không bao giờ gửi chữ assignee hay xóa assignee; chọn Người thì gửi chữ như hôm nay; "Không giao" khi sửa thì gửi một mình xóa assignee (xóa cả chữ lẫn giá trị có kiểu), khi tạo thì không gửi khóa người nhận; không đổi thì không gửi khóa nào, nên sửa tiêu đề giữ cả hai. Không có nút "gửi lại cùng mục để làm tươi tên". Host từ chối (invalid\_args hay not\_found: agent vừa Tạm dừng, Đội vừa bị xoá, workflow mất) thì lời của host hiện một lần gần nút Lưu, giữ ô đã gõ, ba danh sách được đọc lại để bộ chọn hiện trạng thái mới, và không gửi lại. Chọn, lưu hay xóa người nhận chỉ gọi host\_item\_create hoặc host\_item\_edit cùng các lần đọc của hộp: không chuyển cột, không bắt đầu, không nối, không Plan. Chữ người nhận hiện như chữ thường.
- Test e2e: `a Việc is created with ${name} as one writer`; `a Việc created with none or an untouched picker sends no assignee key`; `an edit sends one writer: ${name}`; `a typed Việc whose title changes keeps its typed value and sends no assignee key`; `a refused assignee shows the host's words and reads the lists again`; `assigning calls only item.create or item.edit`; `Đội, use and assignee text renders as text`; `assignee text renders as text`

**T28. Mở Bảng agent và các trạng thái của nó**

- Khi: Agents › Cách xem › "Bảng agent" (nằm sau "Board"), khi host của máy này có cap agent\_defs
- Kết quả: Chọn "Bảng agent" thì Desktop đọc một lần danh sách agent, Đội, phòng ban, cách dùng, số liệu và các Việc. Desktop quyết theo MÃ lỗi của lần đọc đầu danh sách agent, không theo câu chữ: host cũ chưa có cap hoặc host của máy khác (host\_too\_old, not\_local) thì màn Agents như hôm nay, không tab mới, không thông báo. Trong lúc lần đọc đầu đang chạy chưa có tab. forbidden (host chưa nhận Desktop này, hay gặp ở bản Dev): hiện câu của host, chỉ sang Cài đặt › Agent › "Desktop được nhận" và có Thử lại. Mã khác (no\_host, proto\_mismatch, internal): một dòng và Thử lại, không có nhóm nào. Lần đọc đang chạy hiện dòng đang tải, dữ liệu cũ vẫn giữ. Host có agent mà chưa có Đội thì chỉ có một nhóm "Chưa thuộc Đội", không báo lỗi, kể cả sau Làm mới. Bố cục đã nhớ là "Bảng agent" mà tab chưa hiện thì màn hiện bố cục "Board" và không đổi chỗ đã nhớ. Bảng chỉ đọc: không sửa định nghĩa, Đội hay cách dùng, không đưa agent sang Sẵn sàng, Tạm dừng hay Chấm dứt, và không mở form nào của V2-6 hay V2-7.
- Test e2e: `the Agent Board follows the host's cap: ${code} (${message}) gives the Agents view as it is`; `the Agent Board follows the host's cap: ${code} shows one line with a retry and no groups`; `the Agent Board follows the host's cap: no layout while the first read is going`; `the Agent Board follows the host's cap: forbidden shows the host's text, where to accept the Desktop, and a retry`; `a host with agent definitions and no Đội shows one group, Chưa thuộc Đội, and no error, even after Làm mới`

**T29. Nhóm, hàng agent, từ trạng thái, trưởng nhóm**

- Khi: Bảng agent: phần nhóm và hàng của từng agent
- Kết quả: Nhóm theo thứ tự host liệt kê: phòng ban, rồi các Đội của nó, rồi các agent của Đội; Đội không có phòng ban (hoặc phòng ban không còn) nằm dưới "Ngoài phòng ban"; agent không thuộc Đội nào nằm dưới "Chưa thuộc Đội". Mỗi hàng hiện TÊN Role của host (mã khi chưa đọc được Role của host hay không có Role đó; không bao giờ tên từ bản Role của Desktop), từ trạng thái host trả về (Nháp, Đã cấu hình, Sẵn sàng, Tạm dừng, Chấm dứt, "không đọc được" cho chữ lạ), bằng chữ chứ không chỉ bằng màu; Desktop không tự tính trạng thái nào. Trưởng nhóm có dấu "Trưởng nhóm" (người đứng đầu phòng ban: "Người đứng đầu") kèm trạng thái; không câu nào nói họ duyệt, bắt đầu, giao, đề xuất hay quyết định gì. Một agent thuộc nhiều Đội hiện dưới từng Đội đó với cùng trạng thái, số liệu và Việc, kèm "còn thuộc {n} Đội khác"; số tổng ở tiêu đề tính mỗi agent một lần. Bản ghi không đọc được hiện Role, phiên bản và "không đọc được", không có nút. Thành viên hay trưởng nhóm không có trong danh sách agent hiện bằng mã và "không đọc được".
- Test e2e: `groups follow the host: departments in its order, then Ngoài phòng ban, then Chưa thuộc Đội`; `an agent shows the host's Role name, never the Desktop's own copy of the Role`; `an agent is shown by its id when the host's Roles cannot be read`; `an agent in two Đội appears under each, counts once, and says it belongs to another`; `an agent that is not available says so: ${word}`; `a state the Desktop does not know reads không đọc được, and nothing computes a state`; `unreadable and unnamed agents are shown, not hidden`; `a lead is marked with its state and no line of the board gives a lead a power`

**T30. Số liệu của agent và dòng hoạt động**

- Khi: Bảng agent: ô chọn cửa sổ 7, 30 hay 90 ngày và dòng hoạt động của mỗi agent
- Kết quả: Với mỗi agent có nhóm số liệu cùng mã Role trong câu trả lời eval.stats (theo Vai) của host, bảng hiện số lần chạy, số lần xong tốt, số lần hỏng và chi phí đúng như host gửi, trong cửa sổ bạn chọn (mặc định 30 ngày, nhớ lại lần sau); chi phí là "-" khi host chưa có số nào. Số lần chạy và chi phí bằng hàng Vai của Agents › Đánh giá cùng cửa sổ. Bảng không cộng, không chia, không lấy trung bình. Một dòng nói rõ "Số liệu cộng dồn của lần chạy headless." kèm cửa sổ. Host chưa có eval.stats (câu trả lời rỗng) hoặc agent chưa có nhóm thì ghi "chưa có số liệu", không lỗi; đọc số liệu lỗi bằng chuỗi thường thì hiện chữ đó một lần kèm Thử lại và phần còn lại của bảng vẫn dùng được. Dòng hoạt động nói agent đang làm gì theo lời host: "Không chạy gì", "Đang khởi động", "Đang chạy", "Đang chờ" hoặc "Không đọc được"; thêm thời gian từ lần chạy cũ nhất, số lần chạy khi có từ hai, và "Lần gần nhất" kèm kết quả và bao lâu trước. Chưa có câu trả lời thì "Đang đọc…"; đọc lỗi thì "Chưa đọc được hoạt động"; Vai không có trong câu trả lời thì "Chưa biết hoạt động"; host cũ thì "host này chưa báo hoạt động". Bảng không suy ra hoạt động từ Việc, tab hay phiên.
- Test e2e: `the board's figures equal Đánh giá's for each window`; `an agent with no figures, and a host without eval.stats, say chưa có số liệu and no error`; `a host that does not hold eval.stats answers null and every agent says chưa có số liệu`; `a figures read that fails with a plain string is shown once with a retry and leaves the board`; `a board that cannot say what an agent runs says so`; `the board never works out what an agent runs`; `each agent's activity line says what its own Role runs now and how the last lần chạy ended`; `the activity line says it is reading, then that it could not read, never the answer before, and the rest of the Board stays`

**T31. Việc mỗi agent hoặc Đội đang giữ**

- Khi: Bảng agent: dưới hàng agent, tiêu đề Đội và phòng ban
- Kết quả: Dưới agent là các Việc mở (Chưa giao, Đang làm, Chờ duyệt) mà người nhận có kiểu là agent đó; dưới tiêu đề Đội là các Việc giao cho Đội; Việc giao cho một cách dùng nằm dưới Đội của cách dùng, không có Đội thì dưới phòng ban. Mỗi dòng hiện mã, tiêu đề, trạng thái, chữ lần chạy mới nhất và dấu "cần bạn" như thẻ nói. Việc ở Chờ xếp chỉ được đếm ("n đang chờ xếp"); Việc Xong và Đã hủy không hiện; tối đa năm dòng mỗi hàng rồi "và {n} Việc nữa"; Việc mà host không tìm thấy mục người nhận nằm dưới "Không rõ người nhận". Các thẻ được đọc theo từng trạng thái, tối đa 5 trang mỗi trạng thái và 20 giây một lần đọc; trạng thái dừng sớm ghi "Danh sách chưa đủ: mới đọc {n} Việc.". Danh sách ghi "theo lần đọc lúc mở" và không bao giờ nói là đủ.
- Test e2e: `the board lists the Việc each target holds`; `at most five Việc show under a row, then how many more, and a status read that stopped early says so`; `a status the pass could not read to the end says Danh sách chưa đủ and never claims to be complete`

**T32. Khi nào Bảng agent đọc**

- Khi: Mở layout, bấm "Làm mới", đổi cửa sổ số liệu, hoặc sau một lần ghi của chính bảng
- Kết quả: Đọc một lượt khi layout mở, một lượt khi bấm Làm mới và một lượt sau mỗi lần ghi của bảng; không có đọc tự động, trừ một lệnh: hoạt động của agent (agent.activity) được đọc lại mỗi 10 giây khi bảng đang hiện và cửa sổ đang thấy. Mỗi lượt và mỗi danh sách trong lượt có số thứ tự; câu trả lời đến muộn mà cũ hơn câu đã áp dụng thì bị bỏ (ví dụ số liệu của cửa sổ cũ đến sau cửa sổ mới). Mọi câu trả lời được điền ở biên hook; không lời gọi nào mang hostId; chỉ host của máy này. Đọc Việc lỗi một trạng thái thì "Giao Việc…" tắt cho tới Làm mới.
- Test e2e: `the Agent Board reads on open and on click, and never by itself`; `the Agent Board reads again after a write it makes, and that write is the only one`; `an older answer never replaces a newer one: a late figures answer arrives after the newer window's`; `the activity is read again every 10 s while Bảng agent is shown in a visible window, and nothing else is`

**T33. Giao một Việc cho agent hoặc Đội từ bảng**

- Khi: Nút "Giao Việc…" trên hàng agent hoặc tiêu đề Đội của Bảng agent
- Kết quả: Mở một danh sách các Việc nhận được người nhận (Chờ xếp, Chưa giao, Đang làm, Chờ duyệt; không Xong, không Đã hủy), đọc khi bạn bấm "Đọc danh sách" (bấm lại thì đọc lại và làm tươi dấu), có ô tìm theo mã và tiêu đề; Việc đã giao cho mục này được đánh dấu. Chọn một Việc rồi "Giao": Desktop đọc lại Việc đó trước, rồi gửi ĐÚNG MỘT host\_item\_edit gồm id và assigneeTarget {kind, id}, không gì khác, và nói "Đã giao cho {tên}. Chưa chạy gì.". Giao chỉ ghi người nhận, KHÔNG bắt đầu gì. Việc đã giao đúng mục đó thì nói đã giao và không gửi gì. Việc đã có người nhận (chữ hay mục có kiểu) thì hỏi trước, nêu ai bị thay ("Việc này đang giao cho {tên}; giao lại sẽ thay người đó.", Hủy đứng đầu, Enter không xác nhận). Agent chưa Sẵn sàng: nút tắt, kèm từ trạng thái làm lý do bằng chữ; Đội luôn giao được, kèm dòng trưởng nhóm và trạng thái. Nhấp hàng khác khi đang giao thì bị bỏ qua; chọn hàng khác ẩn kết quả lần giao trước. Ô tìm có câu "Đừng dán khóa API, mật khẩu hay token vào đây." và Enter trong ô không gửi gì.
- Test e2e: `giving a Việc from the board only writes the assignee`; `giving a Việc to an Đội writes the Đội and nothing starts`; `an agent that is not available cannot be given a Việc, with the reason in text`; `giving a Việc that has an assignee asks first, Hủy is first and Enter never confirms`; `giving a Việc already given to the same target asks nothing and sends nothing`; `"Đọc danh sách" is always there: pressing it again reads again and refreshes the marks`; `picking another row hides "Giao để chạy…" and the result of the last give`; `a row click is ignored while a give is going`

**T34. Giao bị từ chối, và host chưa có người nhận có kiểu**

- Khi: "Giao" trong hộp "Giao Việc…" khi host từ chối hoặc chưa có cap item\_assignee
- Kết quả: invalid\_args hoặc not\_found (agent vừa Tạm dừng, Đội vừa bị xoá...) hiện đúng lời của host một lần, giữ lựa chọn của bạn, đọc lại các danh sách và không tự gửi lại. host\_too\_old (host chưa có cap item\_assignee): hiện lời của đường chuyển tiếp, nút "Giao Việc…" tắt cho tới khi Desktop đọc lại host; bảng Việc vẫn chạy.
- Test e2e: `a refused give shows the host's words and reads again: ${code}`; `a host without typed assignees refuses the give with its words and the button stays off`

**T35. "Giao để chạy…" là một cú bấm thứ hai**

- Khi: Sau khi giao xong ở hộp "Giao Việc…": nút "Giao để chạy…"
- Kết quả: Sau lần ghi, nếu Việc giao để chạy được (Chưa giao, Đang làm hoặc Chờ duyệt, có repo, không đang chạy, host sẵn sàng) thì hộp có nút "Giao để chạy…"; nút này đọc lại Việc rồi mở hộp Giao có sẵn của V1-5 cho đúng Việc đó, và KHÔNG làm gì cho tới khi bạn bấm Giao ở hộp đó. Việc ở Chờ xếp: hộp nói "Việc đang ở Chờ xếp: chưa chạy gì cho đến khi bạn chuyển nó ra." và không có nút. Khi host giờ giữ Việc ở dạng không giao được thì nút nói vì sao. Sau lần ghi chưa có task\_create, execution\_run hay wfrun\_start nào.
- Test e2e: `giving to run is a second click, and Chờ xếp offers none`; `a Việc in Chờ xếp is given a label and nothing else: the board says it stays parked`; `picking another row hides "Giao để chạy…" and the result of the last give`; `"Giao để chạy…" says why it cannot go when the host now holds the Việc as ${label}`

**T36. Hộp Giao của V1-5 nói các Role và câu bắt buộc**

- Khi: Hộp Giao ("Giao…" của một Việc) khi Việc có người nhận có kiểu
- Kết quả: Với Việc có người nhận là agent hay Đội, hộp có một dòng: mục đó, loại và trạng thái bây giờ (Đội: trưởng nhóm và thành viên kèm trạng thái); mỗi workflow trong danh sách hiện thêm các Role mà các bước của nó dùng, kèm từ trạng thái (Role không có định nghĩa: "chưa có định nghĩa"; Role chưa Sẵn sàng: "chưa Sẵn sàng"), và đánh dấu workflow nào dùng Role của người nhận (hay của một thành viên). Các Role được đọc từng workflow một, tối đa 20 workflow mỗi lần mở, một workflow lỗi là một dòng riêng và hộp không dừng; khi danh sách agent chưa đọc xong thì chỉ hiện Role, không báo sai là thiếu định nghĩa. Ở lựa chọn "Không dùng quy trình" câu "Lượt giao này không có Role, nên không chạy dưới giới hạn của agent." LUÔN hiện, không gập được, cho mọi Việc có người nhận có kiểu (agent, Đội, cách dùng, hay mục host trả không đọc được); Việc không có người nhận có kiểu hoặc người nhận là chữ mở hộp ĐÚNG NHƯ HÔM NAY. Hộp không chặn gì bằng phán đoán của Desktop: nút Giao vẫn bật dù Role chưa Sẵn sàng, host quyết và lời từ chối của host hiện như chữ. Hộp gửi đúng các lời gọi và khóa của V1-5 (tuyến A: task\_create, item\_link, execution\_run; tuyến B: wfrun\_start), không thêm agent, role, assignee hay workflowUse.
- Test e2e: `the give dialog shows the Roles of each workflow and their states`; `the Role lines show the Role alone until the agent list is ready, never a false missing definition`; `the give dialog names an Đội's lead and members with their states, and the mandatory sentence stays`; `the sentence of the route with no workflow is mandatory for a typed assignee: ${label}`; `the dialog reads at most 20 workflows, one failure is its own line, and Giao stays on`; `the give dialog sends what it sent before: route A has the keys of V1-5 and no Role`; `the give dialog sends what it sent before: route B has the keys of V1-5 and no Role`

**T37. Câu hỏi khi chuyển Việc ra khỏi Chờ xếp**

- Khi: Menu thẻ (và phím của nó): "Chuyển sang Chưa giao" cho một Việc ở Chờ xếp có người nhận có kiểu
- Kết quả: Hỏi một lần, trước khi chuyển, chỉ khi Việc có người nhận là agent, Đội, cách dùng (hoặc mục có kiểu mà host trả không đọc được): "Chuyển {key} ra khỏi Chờ xếp?" kèm mục đó, loại và trạng thái bây giờ, câu "Chuyển sang Chưa giao không tự giao Việc cho agent. Chỉ một quy tắc cột bạn đã duyệt mới có thể bắt đầu một lần chạy." Ba nút: "Hủy" (có tiêu điểm, Enter không xác nhận), "Chuyển" và "Chuyển và giao…". Việc không có người nhận hay người nhận là chữ, Hủy, và mọi lần chuyển khác không hỏi; không có "đừng hỏi lại". "Chuyển" chỉ gửi một host\_item\_move sang Chưa giao với trạng thái và bản sửa đang hiện. "Chuyển và giao…" gửi cùng lệnh chuyển và, chỉ SAU KHI chuyển thành công và Việc giao được, mở hộp Giao của V1-5, nơi nút Giao là cú bấm của bạn. Câu hỏi đóng sau mọi câu trả lời. Nếu lệnh chuyển bị host từ chối thì lời của host hiện ở dòng báo của bảng Việc, Việc vẫn ở Chờ xếp, hộp Giao không mở và không lời gọi giao nào được gửi.
- Test e2e: `leaving Chờ xếp does not ask for a move that is not the one out of Chờ xếp, nor for Hủy`; `the question names the target and what the move does, has Hủy first and focused, and Enter never confirms`; `the question's buttons move, or move and open the give dialog`; `Chuyển và giao… moves, then opens the V1-5 dialog whose Giao is the owner's own click`; `a refused move leaves the Việc in Chờ xếp with the host's words, and opens no give dialog: ${button}`; `the question on leaving Chờ xếp is used by keyboard only, with Hủy first`

**T38. "Chuyển và giao…" tắt khi nào, và dòng nói về quy tắc cột**

- Khi: Câu hỏi ở T37 khi cột Chưa giao của repo có quy tắc, hoặc quy tắc chưa đọc được, hoặc mục người nhận không nhận được
- Kết quả: Mỗi lần câu hỏi mở, Desktop đọc lại các quy tắc cột. Có quy tắc đã duyệt và đang bật cho cột Chưa giao của repo của Việc thì câu hỏi thêm "Cột Chưa giao có quy tắc đã duyệt: chuyển có thể bắt đầu một lần chạy."; có quy tắc ở trạng thái khác (chờ, mất hiệu lực, đã dừng) thì thêm "Cột Chưa giao có quy tắc (chưa bật lúc này): chuyển có thể bắt đầu một lần chạy khi quy tắc bật."; không có quy tắc hay không đọc được thì không có dòng này nhưng câu của T37 vẫn đứng, và Desktop không bao giờ nói rằng không gì có thể bắt đầu. "Chuyển và giao…" chỉ bật khi lần đọc quy tắc mới đã xong và KHÔNG có quy tắc nào cho cột đó (hoặc Việc không có repo) và mục người nhận nhận được; nó tắt, kèm lý do bằng chữ, khi có một hàng quy tắc ở bất kỳ trạng thái nào, khi lần đọc quy tắc chưa xong, đang tải lại hoặc lỗi ("Chưa đọc được các quy tắc cột: chuyển trước, rồi giao từ thẻ."), khi host báo có cap quy tắc cột nhưng lệnh đọc quy tắc trả null, tức host chưa có quy tắc cột (trạng thái noCap, "Host này chưa có quy tắc cột: chuyển trước, rồi giao từ thẻ."), khi cờ cap chưa đọc được, và khi mục không nhận được (agent chưa Sẵn sàng; Đội hay cách dùng đã mất hay không đọc được; cách dùng mất workflow). Lúc đó bạn chuyển trước rồi giao từ thẻ sau khi thấy quy tắc đã làm gì, vì một quy tắc cột chạy sau lệnh chuyển ở luồng riêng và host không từ chối lần bắt đầu thứ hai khi một lần chạy đang đi.
- Test e2e: `"Chuyển và giao…" is off with its reason when a rule row of the Chưa giao column exists: ${state}`; `"Chuyển và giao…" is on and no rule line shows when the read finds ${label}`; `the rules are read again when the question opens, and "Chuyển và giao…" is off while that read is in flight`; `"Chuyển và giao…" is off when the rule read failed, and the line of a rule is absent`; `"Chuyển và giao…" is off on a host that has the column-rule cap and no rules, with its own sentence`; `"Chuyển và giao…" is off on a host that reports no column-rule cap, and says the rules are not read`; `"Chuyển và giao…" is off with its reason for a target that cannot take it: ${label}`

**T39. Dấu trên thẻ khi người nhận không còn dùng được**

- Khi: Thẻ Việc trên bảng Việc có người nhận có kiểu mà host nói không dùng được
- Kết quả: Thẻ có một dòng nhỏ "{tên} · {từ của host}" bằng chữ khi agent không Sẵn sàng (Nháp, Đã cấu hình, Tạm dừng, Chấm dứt), mục đã mất ("không còn trên host"), cách dùng mất quy trình ("quy trình đã mất") hoặc mục không đọc được (khi host chỉ trả không đọc được thì "Người nhận · không đọc được"). Tên là chữ người nhận đã lưu (tên lúc giao), không thì mã. Thẻ không có người nhận có kiểu, người nhận là chữ, agent Sẵn sàng, Đội hay cách dùng còn đủ, hoặc thẻ từ host cũ không có khóa này thì KHÔNG đổi. Dấu không thêm lần đọc nào: nó dùng điều câu trả lời của bảng đã mang.
- Test e2e: `a card says its agent is paused, gone or unreadable in text, and says nothing for a target that is fine`

**T40. Màn Agents giữ quy trình riêng của repo, một câu**

- Khi: Màn Agents, bố cục danh sách hoặc Board
- Kết quả: Quy trình riêng của repo và các giai đoạn của nó hiện đúng như trước (đầu ra của agentFlow không đổi). Trên các bố cục danh sách và Board có một câu bằng lời của ikeTerm: "Quy trình riêng của repo hiện đúng như repo định nghĩa; ikeTerm không ép trình tự.". Không màn nào của bước này nêu một đường ống cố định, gom lần chạy của host theo phòng ban hay Đội, hay ghép một lần chạy của Claude Code với một cách dùng. Trạng thái trống của hai bố cục này không có câu đó. Luật "không ép trình tự" của 2026-11-25 đã ở PLAN.md mục 6 (dòng 389); bước này không thêm lời nào khác cho luật.
- Test e2e: `the Agents view keeps each repo's own workflow and says so: ${layout}`

**T41. Không gì khởi chạy từ Bảng agent, không có đọc ngầm**

- Khi: Dùng Bảng agent, hộp "Giao Việc…", câu hỏi khi rời Chờ xếp và dấu trên thẻ
- Kết quả: Chọn, ghi, thay người nhận từ bảng, bấm "Chuyển" ở câu hỏi và dấu trên thẻ không gọi gì ngoài host\_item\_edit, host\_item\_move và các lần đọc của chúng (host\_agent\_def\_list, host\_agent\_activity, role\_list, host\_team\_list, host\_department\_list, host\_workflow\_use\_list, eval\_stats, host\_item\_board, host\_item\_list, host\_item\_get, host\_item\_detail, host\_column\_rule\_list, workflow\_get, workflow\_list, host\_status) ở mọi trạng thái Việc; không gọi remote\_hosts hay host\_connect; không có nút nào bắt đầu một lần chạy ngoài nút Giao có sẵn của V1-5; không khóa workflowUse ở bất kỳ đâu trong src/; không tên file của một cách dùng vào hàm đường dẫn. Một phép quét trong test đọc các file mới và nhận ra lời gọi lệnh ngoài danh sách cho phép, import ngoài danh sách, số lần gọi của mỗi lệnh trong ViecGive, console và dangerouslySetInnerHTML, hostId (có tự kiểm tra bằng một dòng xấu cho mỗi luật).
- Test e2e: `assigning, moving and marking start nothing, in Chờ xếp, Đang làm and Xong`; `the board never works out what an agent runs`

**T42. Chữ, bàn phím và Enter của Bảng agent**

- Khi: Gõ vào ô tìm, dùng bàn phím trên bảng, hộp giao và câu hỏi
- Kết quả: Tên Role, phòng ban, Đội, tiêu đề Việc và tên file của một cách dùng hiện như chữ thường, không HTML, không Markdown, không {{...}}. Bảng không có ô chữ nào ngoài ô tìm của danh sách Việc, và ô đó có câu "Đừng dán khóa API, mật khẩu hay token vào đây."; không ô mật khẩu, không ô cho khóa, token, biến môi trường hay cổng; đường dẫn máy bạn không vào log, toast hay sự kiện. Mọi nút của các file mới có type="button" nên Enter trong ô tìm không gửi gì. Chọn bố cục, nhóm, agent, "Giao Việc…", danh sách Việc và ô tìm, chọn, các xác nhận (Hủy đứng đầu), ba nút của câu hỏi và "Làm mới" dùng được chỉ bằng bàn phím, đúng thứ tự đọc, mỗi ô có tên cho trình đọc màn hình (mỗi nút giao tên "Giao Việc cho {tên}", mỗi phòng ban là một vùng, mỗi Đội một danh sách).
- Test e2e: `board text renders as text, and the board has no text control but the search`; `the Agent Board and the question are used by keyboard only`; `the question on leaving Chờ xếp is used by keyboard only, with Hủy first`

### FR-Q. Chất lượng và trace

**Q1. Cửa sổ và repo**

- Khi: 7 / 30 / 90 ngày, chọn repo
- Kết quả: Tính tỷ lệ lỗi = job lỗi / job đã đóng trong cửa sổ. Mục tiêu dưới 1%, cần ít nhất 100 job đã đóng mới đủ mẫu.
- Test e2e: `the Chất lượng tab shows failed jobs over closed jobs in the window, by cause and repo, and says when there are too few jobs`

**Q2. Theo nguyên nhân và theo repo**

- Khi: Hai bảng trong tab
- Kết quả: Nguyên nhân: ticket mở lại, test live thất bại, giai đoạn FAILED hoặc còn lỗi nặng, bạn từ chối ở gate. Mỗi job tính một lần, ghi nguyên nhân nặng nhất.
- Test e2e: `the Chất lượng tab shows failed jobs over closed jobs in the window, by cause and repo, and says when there are too few jobs`

**Q3. Job lỗi gần đây và danh sách Job**

- Khi: Bấm một job
- Kết quả: Mở trace của job, kể cả job không còn tab. Job lỗi chưa đóng nằm ngoài tỷ lệ cho tới khi đóng.
- Test e2e: `a failed job in the list opens its trace, and the Monitors' snapshots stand in when a lookup says nothing`; `a job whose tab is gone is still reachable from Chất lượng: a reopened ticket can be recorded there, and it joins the failures`

**Q4. Chuỗi trace 6 mắt**

- Khi: Trong trace của job
- Kết quả: Ticket, Nhánh/commit, MR, Merge, Test live, Đóng ticket. Mỗi mắt ghi nguồn: giai đoạn báo (result), Monitor tra, hoặc tay.
- Test e2e: `a job's trace shows what the stages reported and what the lookups found, each with its source, and a failed live test counts once`

**Q5. Điền tay khi tra không ra**

- Khi: Nút Dán… và Hỏi tab Claude
- Kết quả: Dán ticket, MR (số hoặc link) hoặc nhánh khi mắt trống; giá trị dán được kiểm như giá trị giai đoạn báo; MR dán tay thắng MR giai đoạn báo. Hỏi tab Claude gõ sẵn prompt đọc ticket bằng MCP.
- Test e2e: `what a lookup cannot find is filled in by hand: a pasted merge request, a question to the Claude tab, and the ticket's state`

**Q6. Test live**

- Khi: Nút Đạt / Không đạt
- Kết quả: Ghi kết quả test live bằng tay. Không đạt tính job lỗi, mỗi job chỉ một lần.
- Test e2e: `a job's trace shows what the stages reported and what the lookups found, each with its source, and a failed live test counts once`

**Q7. Đóng ticket**

- Khi: Nút Đóng ticket… và "Ticket đã đóng: đóng job"
- Kết quả: Hai cách: A gõ sẵn prompt vào tab Claude; B ikeTerm đóng qua Tích hợp, cần test live đạt, hiện đúng hành động và chạy sau khi bạn xác nhận. Cách mặc định theo repo (Framework.closeVia).
- Test e2e: `closing a ticket: the prompt is only typed; ikeTerm's own way needs a passing live test, shows the exact action, and runs nothing until confirmed`; `the way a repo closes tickets by default is kept with ikeTerm's own data`

**Q8. Ghi nhận ticket bị mở lại**

- Khi: Nút "Ghi nhận: ticket bị mở lại"
- Kết quả: Job tính lỗi vì ticket mở lại, kể cả job đã mất tab.
- Test e2e: `a job whose tab is gone is still reachable from Chất lượng: a reopened ticket can be recorded there, and it joins the failures`

**Q9. Monitor chạy thì tra lại**

- Khi: Tự động khi Monitor của repo chạy
- Kết quả: Ticket và MR của job được tra lại; ảnh chụp của Monitor thay thế khi tra không ra.
- Test e2e: `a Monitor run of the job's repo makes the job's ticket and merge request be looked at again`

**Q10. Biến việc đã xong thành skill**

- Khi: Thao tác nhanh, trace của job đã xong, Thư viện
- Kết quả: Hộp tạo skill; chỗ lưu chọn mỗi lần: thư viện ikeTerm hoặc ~/.claude/skills, không bao giờ vào repo. Ghi nhận skill đã tạo bằng cách chọn file thật. Job đang làm chưa mời tạo.
- Test e2e: `a finished job's prompt carries the job, and the user records the skill by picking a real file`

### FR-L. Host: dòng thời gian và hàng chờ

**L1. Dòng thời gian của host, kèm chi phí**

- Khi: Agents › Dòng thời gian
- Kết quả: Nhật ký sự kiện của host đang chọn, mới nhất ở trên, chia theo ngày; đầu mỗi ngày là tổng USD của các lần chạy kết thúc trong ngày (host tính trên cả ngày). Lọc theo loại và tìm theo giá trị (id, tên) ở host, trước khi chia trang 100. Tải cũ hơn ở cuối. Sự kiện mới: ngay khi host đẩy thay đổi task/lần chạy/quy trình/plan/cổng duyệt, các loại khác sau tối đa 5 giây. Host cũ không có events.page thì báo. Hàng chờ chỗ chạy hiện bằng chữ: "Chờ chỗ chạy", "Không chạy" kèm lý do, "Đã hủy lệnh chờ" và "Giới hạn lần chạy", chỉ với mã Task, không có mã lệnh chờ hay mã Desktop; bộ lọc "Task và lần chạy" giữ cả các dòng này.
- Test e2e: `Agents, Dòng thời gian: the host's events newest first under their day with its cost, filtered on the host, older ones loaded, and a new one shown live`; `AC156: the timeline and its Task filter say what waited, what was dropped and the limit, with the Task's id and no request or Desktop id`

**L2. Một hàng chờ đề xuất cho mọi host**

- Khi: Agents › Task, mục đề xuất chờ duyệt
- Kết quả: Hàng chờ gộp đề xuất từ token API, điện thoại và monitor của mọi host: host của máy này luôn được hỏi, host xa chỉ khi đang kết nối (hàng chờ không tự kết nối lại host bạn đã ngắt). Mỗi dòng nói nguồn (token, điện thoại, monitor tên gì) và host. Duyệt, từ chối, xem chi tiết đều gửi tới host giữ đề xuất; duyệt mở hộp chạy quy trình trên đúng host đó. Host không trả lời thì giữ các dòng cũ. Đề xuất mới có thông báo; quy tắc của monitor mở lần chạy và monitor bắt đầu lỗi cũng có thông báo (xem monitor.html H5).
- Test e2e: `Agents, Task: a remote host's monitor proposal waits in the same queue, names its host and is decided on that host`

**L3. Xem thay đổi của task rồi tạo PR**

- Khi: Agents › Task, nút "Xem thay đổi" ở task không đang chạy
- Kết quả: Host giữ task đọc thư mục của nó như một PR: nhánh so với nhánh gốc (origin/HEAD, hoặc chọn một nhánh của origin), số commit, mọi file từ điểm rẽ nhánh tới cây làm việc kể cả file mới; file chưa commit có nhãn, file nhị phân không có số dòng; bấm file xem diff. "Tạo PR…" mở hộp xác nhận: nhánh mới (khi đang ở nhánh gốc), tiêu đề và mô tả lấy từ task, và nói rõ PR gồm cả nhánh, thư mục ở lại nhánh mới hoặc commit đẩy thẳng lên nhánh đang ở, các file sẽ commit, cách bỏ một file, và đăng nhập gh/glab của host nào. Host tự tạo nhánh, commit, push, mở PR rồi trả link; lỗi thì đọc lại thư mục trước khi hỏi lại. Chạy được trên host máy này và host xa.
- Test e2e: `Agents, Task: a Task's changes are reviewed as its pull request would hold them, and the PR is made only after the user confirms`

**L4. Agent đề xuất task con**

- Khi: Agents › Task, mục đề xuất chờ duyệt
- Kết quả: Lần chạy headless thành công (task thường hay bước của quy trình) đề xuất tối đa 5 task con lúc kết thúc (FR-RT15). Mỗi đề xuất là một dòng "Task con" từ agent của task cha. Xem cho biết một agent viết lời này, hiện toàn bộ prompt, mức trần (model, chế độ, công cụ, giới hạn của lần chạy cha) và nhắc rằng quy trình cha có thể vẫn đang làm trong thư mục. Duyệt mở hộp "Tạo và chạy task con": chọn Chỉ đọc, hạ số lượt hay ngân sách; bấm Tạo và chạy thì host tạo Task dưới trần và chạy ngay. Chỉ duyệt trên Desktop.
- Test e2e: `Agents, Task: a sub-task an agent proposed says an agent wrote it, shows its ceiling and runs read only and lower when approved (IKE-234)`

**L5. Đánh giá agent từ lần chạy thật**

- Khi: Agents › Đánh giá
- Kết quả: Bảng số liệu các lần chạy headless mà host còn giữ (FR-RT16): chọn host, khoảng 7, 30 hay 90 ngày (mặc định 30), nhóm theo quy trình, vai hay model. Mỗi dòng: số lần chạy, tỷ lệ xong (thành công trên số đã kết thúc, kể cả mất), chi phí tổng và trung bình, lượt và thời gian trung bình, số lần fixer, số lần chạy lại task, findings theo mức (mọi vòng), công cụ bị từ chối nhiều nhất; nhóm theo quy trình có số lần chạy quy trình đã xong. Task thường là một nhóm. Bảng ghi ngày của lần chạy cũ nhất được tính, và nhắc host chỉ giữ 200 lần chạy quy trình mới nhất. Host cũ chưa có số liệu thì bảng báo dùng host mới.
- Test e2e: `Agents, Đánh giá: a host's runs are counted by workflow, role or model, with the share finished over the runs that ended (IKE-241)`

**L6. Ghi chú theo repo**

- Khi: Agents › Ghi chú; Agents › Task, mục đề xuất chờ duyệt
- Kết quả: Host giữ ghi chú cho mỗi repo (FR-RT17); mọi lần chạy headless trong repo đọc chúng sau prompt, sửa gần nhất trước, tối đa 8 KB. Cách xem Ghi chú: chọn host, chọn repo (repo có ghi chú, repo gần đây của máy này, hay gõ thư mục), thêm, sửa, xóa; đếm n/50; ghi chú vượt 8 KB có nhãn. Agent đề xuất tối đa 3 ghi chú lúc kết thúc lần chạy; mỗi đề xuất là một dòng "Ghi chú" trong hàng chờ, Duyệt mở toàn văn và nói mọi lần chạy headless sau này trong repo sẽ đọc nó. Host cũ chưa giữ ghi chú thì báo dùng host mới.
- Test e2e: `Agents, Ghi chú: an agent's note waits in the queue with its whole text, and the repo's notes are added, edited and deleted (IKE-242)`

**L7. Host rảnh nhất**

- Khi: Hộp Chạy quy trình (ô Chạy ở) và hộp Task mới (Chạy ở)
- Kết quả: Khi có hơn một host, chọn "Host rảnh nhất": Desktop hỏi máy này và các host đang nối số lần chạy headless đang chạy, bỏ host cũ, host không có thư mục hay quy trình, rồi chọn host còn chỗ chạy trước host đã đủ giới hạn hay đang có lệnh chờ, trong đó host ít lần chạy nhất (bằng nhau thì máy này trước). Không đọc được giới hạn thì tính là còn chỗ. Thư mục là một đường dẫn chung. Hộp hiện host đã chọn với số lần chạy và cảnh báo của host đó; bấm Chạy thì hỏi lại, host đổi thì hộp chuyển host và chờ bấm lần nữa. Task mới tới host khác thì cách xem Task theo sang.
- Test e2e: `Agents, Task: a new Task goes to the least busy host when the user picks it, and the view follows it there (IKE-243)`

**L8. Task chờ chỗ chạy, và giới hạn số lần chạy**

- Khi: Agents › Task; Cài đặt, phần của host
- Kết quả: Trong Cài đặt, mỗi host có ô "Số lần chạy không giao diện cùng lúc": số nguyên từ 1 đến 64, để trống là không giới hạn; giá trị khác thì báo và không gửi. Khi host đã đủ, Chạy, Chạy lại và Task mới không báo lỗi: lệnh chạy vào hàng chờ, hộp đóng và một thông báo nói đang chờ trên host nào. Trong cách xem Task, Task đang chờ có nhãn "Chờ chỗ chạy" kèm giờ xin, nút "Hủy lệnh chờ" thay cho Chạy; nút này không hỏi lại, và Task giữ nguyên. Danh sách chờ được đọc khi mở, sau mỗi thao tác và mỗi 10 giây khi đang hiện; host chưa nối thì không đọc và không tự nối. Host cũ chưa có giới hạn thì ô tắt và nói phải làm gì, còn Task như trước.
- Test e2e: `AC136, AC138: the card shows the limit of the picked host and what goes, read when it opens, on a change of host and after a save`; `AC137: a whole number from 1 to 64 is saved, an empty field sends null, and anything else says so and sends nothing`; `AC139, AC157: on a host without the limit the field is off and says what to do`; `AC140, AC142: Chạy, Chạy lại and Task mới send canWait; a start that waits closes the dialog with a message and no error`; `AC146, AC160: a Task that waits says so with since when, has Hủy lệnh chờ and no Chạy, and the keyboard cancels it with no question`; `AC147: the list is read when Task opens, after its own actions and every 10 s while shown, and not when the window is hidden`

**L9. Đọc bản ghi của một lần chạy, và công tắc lưu bản ghi**

- Khi: Trang Việc, Agents › Task, Agents › Quy trình: nút "Bản ghi"; Cài đặt › Agent, phần của host
- Kết quả: Lần chạy không có terminal, và mỗi bước của Plan hay quy trình đã có Task, có nút "Bản ghi". Nút mở một hộp thoại: lời của agent, từng lệnh công cụ với kết quả gập bên dưới, công cụ bị từ chối, chỗ thiếu kèm lý do và cách lần chạy kết thúc. Bước mở lần chạy mới nhất và cho chọn các lần khác. Trong Quy trình, giai đoạn có vòng sửa lỗi còn hiện hàng "Người sửa" của vòng đang chạy, và phần gập "Các vòng trước" gồm các bước và người sửa của những vòng đã qua; mỗi hàng mở bản ghi của chính nó. Lần chạy đang đi thì mục mới tự hiện mỗi 3 giây khi hộp đang mở; người đọc ở cuối thì cuộn theo, còn không thì có nút "Có mục mới". Không có bản ghi thì nói lý do. Mọi chữ hiện đúng như agent viết: không thành liên kết, không thành định dạng, ký tự ẩn hiện bằng mã. Hộp luôn nói bản ghi không phải bằng chứng, và nói thêm khi lần chạy không có hàng rào. Trong Cài đặt, mỗi host có công tắc "Lưu bản ghi lần chạy", mặc định bật; tắt thì hỏi trước vì mọi bản ghi trên host đó bị xóa, bật lại không lấy lại được. Lần đầu máy này lưu bản ghi, một thông báo nói điều đó và có lối sang Cài đặt.
- Test e2e: `AC203: in Task a run without a terminal has Bản ghi; a terminal, an interactive or a run with no mode has none`; `AC203: on the Việc page only a run without a terminal has Bản ghi`; `AC204, AC205: a Plan step reads nothing before the press, then opens its newest run without a terminal and offers each of them`; `AC204: a step of a workflow run opens its record, and the dialog keeps it when the step gets another Task under it`; `AC206: entries show in the order read, each result under its own call, and a kind the app does not know says so`; `AC207: a call's input and result are folded and open to the whole text; an error says Lỗi; a result with no call shows alone`; `AC213: a record of three pages shows every entry with no press, one read out at a time`; `AC214: while the record goes it is read every 3 s after the last entry, past the end of the run, until the state changes`; `AC215: the first read moves nothing; a new entry comes into view only for a reader at the end, else a button goes there`; `AC216, AC217: each state and a reason read as written, and a state the app does not know is not read again`; `AC219: an error on the second page keeps the first, nothing is read until Thử lại, which asks after the last entry`; `AC220: markup, links, addresses, colour sequences and direction characters of a record show as written, and make nothing`; `AC222: a record whose run cannot be read says nothing of the fence`; `AC223: the card shows the picked host's setting as answered, read when it opens and when the host changes`; `AC225: turning records off asks first; Enter, Esc and Không send nothing; confirmed, one keep false goes and the switch waits`; `AC226: an off answered with left does not claim all are gone, one without does, and Xóa lại sends keep false with no question`; `AC230: the first time this machine keeps records one notice says so, takes no focus, and Đã hiểu ends it for good`; `AC231: the button and a fold are reached and pressed by keyboard, and closing returns the focus to the button`; `AC244: while the fixer of a stage works, its row is under the steps and outside the fold, and Bản ghi opens the fixer's record`; `AC245: the rounds before are in a closed fold, each row names the Role or Người sửa and its round and opens its own Task, and nothing is read before a press`; `AC246: a fix loop row of a run on a remote host reads from that host`; `AC247: a round that begins changes neither a closed fold, nor an open one, nor the dialog open on a row, and closing gives the focus back`; `AC247: the fold and its rows work with the keyboard alone`; `AC248: a run with no loopTasks, as an old host answers, shows the stage as before: its steps, no fixer row and no fold`

### FR-H. Trang chủ

**H1. Mở Trang chủ**

- Khi: Nút "Trang chủ" trên thanh trên, trước Terminal và Agents
- Kết quả: Cửa sổ hiện bốn phần theo thứ tự: Cần bạn, Đang chạy, Việc bị kẹt, Vừa xong. App vẫn mở vào Terminal. Khi xem Trang chủ hoặc Agents, phím bấm và phím Tab không vào terminal bị che; bấm vào terminal, ⌘1 hoặc mở tab mới thì gõ lại được.
- Test e2e: `AC1: the view switch offers Trang chủ, Terminal, Agents in this order, and the app starts on Terminal`; `AC2: the keyboard reaches Trang chủ and opens it, and nothing typed then reaches a terminal`; `AC3: Home shows Cần bạn, Đang chạy, Việc bị kẹt, Vừa xong in this order`; `AC6: in English the four headings and the four empty texts are English`; `4.5.3 The view: Tab on Home reaches a row's Mở and never goes into the terminal under Home`; `4.5.3 The view: Tab on Agents never goes into the terminal under it, and Terminal can be typed in again`

**H2. Cần bạn**

- Khi: Xem phần Cần bạn
- Kết quả: Mỗi thứ chờ bạn là một hàng: tab mà Board xếp vào Cần bạn, số việc của Monitor, cổng chờ duyệt, Plan chờ duyệt, đề xuất chờ duyệt, lần chạy quy trình có giai đoạn chờ bạn làm hoặc có lượt đẩy code bị chặn, hỏng hay chưa xong. Một lần chạy quy trình chỉ có một hàng và không lặp ở Đang chạy. Hàng của host ghi tên host và hàng rào: có, không có, hoặc chưa đọc được. Host đang dừng việc tự chạy là một hàng chữ, không có nút bật lại.
- Test e2e: `AC7: the tab rows are the tabs of the Board's Cần bạn column, each with its title, repo and why it waits`; `AC8: the Monitor count is one row with the top bar's number, and its Mở opens the Monitor panel`; `AC9: each pending gate is a row; the gates of a run's stages are one row of the run with everything it waits for`; `AC10: each proposed Plan is a row with its Task's title, or its id, and its host`; `AC11: each pending proposal is a row with its origin and host`; `AC12: gate, waiting run, Plan and proposal rows say their host's fence`; `AC12: a fenced host whose next read fails no longer says Có hàng rào`; `AC32: a host whose automatic starts are stopped has a text row under Cần bạn, with Mở and no other button`; `AC39: a run whose manual stage waits is one row of Cần bạn, not also of Đang chạy, and Mở opens it`; `AC40: a run with a push gate blocked, failed or unfinished is under Cần bạn, and back in Đang chạy once pushed`

**H3. Đang chạy, Việc bị kẹt, Vừa xong**

- Khi: Xem ba phần còn lại
- Kết quả: Đang chạy: tab có agent đang làm, lần chạy quy trình, Plan và Task đang chạy; bước của một quy trình hay Plan không có hàng riêng. Mỗi hàng hiện thêm thư mục và, với việc của máy này, tên Việc và tên các agent đang làm; đọc agent lỗi thì hàng vẫn còn và dòng của máy này nói "đọc thiếu agent". Việc bị kẹt: Việc còn mở bị chặn (kèm lý do) hoặc có Lượt giao mới nhất hỏng. Vừa xong: những gì xong hoặc hỏng trong 24 giờ qua, mới nhất trước, tối đa 20 hàng. Danh sách của host dài quá phần đã đọc thì có một câu nói rõ chỉ xét bao nhiêu mục. Lệnh chạy chờ chỗ đứng ở Đang chạy, sau các hàng đang chạy (H9). Một lần chạy quy trình hay Plan mà bước tiếp chưa có chỗ thì ghi "bước tiếp chờ chỗ chạy", bước không có hàng riêng. Lệnh chờ bị bỏ là một hàng của Vừa xong, ghi "Không chạy" và lý do; lệnh bạn tự hủy thì không ghi. Các lệnh bị bỏ vì dừng mọi việc tự động gộp thành một hàng cho mỗi host.
- Test e2e: `AC13: each busy Claude tab that is not under Cần bạn is a row of Đang chạy`; `AC14: a running run that waits for nothing and a running Plan are one row each; their steps and roots are not rows`; `AC15: every other running Task is a row, and the running ones are asked for by themselves`; `AC21: Việc bị kẹt lists the open Việc that are blocked, with the reason, or whose newest Lượt giao failed`; `AC23: Vừa xong lists what succeeded or failed in 24 hours, newest first, at most 20`; `AC24: when a host gives as many Tasks as were asked, Vừa xong says only the 200 newest were looked at`; `AC75: when the activity cannot be read the rows stay without agent names, and Home says so`; `AC94: when the Roles are refused the row shows the agent's id`; `AC149: a run and a Plan whose next step waits say so, and the step has no row`; `AC154: a dropped start is a row of Vừa xong marked Không chạy with the Task and the reason; one the owner cancelled is not`

**H4. Host chưa nối, không đọc được, đọc thiếu**

- Khi: Một host chậm, lỗi, cũ hoặc chưa nối
- Kết quả: Host có vấn đề có một dòng ghi tên và lý do; hàng của host khác không bị ảnh hưởng, hàng đã đọc được giữ lại. Đọc thiếu một phần thì nêu phần đó. Host từ xa chưa nối chỉ được ghi là chưa nối: Trang chủ không tự nối và không đọc nó. Host cũ chưa có Task thì nói vậy, phần terminal vẫn hiện. Khi còn phần chưa đọc được, không phần nào nói là trống.
- Test e2e: `AC5: while a host has not answered, its sections read Đang đọc… and not the empty text`; `AC25: a remote host that is not connected says so, and gets no connect and no read`; `AC26: a host whose read fails says why, keeps the rows it gave, and leaves the other hosts alone`; `AC27: a host that never answers, a slow one and a failing one do not hold back the others`; `AC28: with the local host down Home shows the tab rows and why; while it starts the host sections read Đang đọc…`; `AC30: an old local host gives the tab rows and one line saying so, with no error`; `AC38: a host that answers its Tasks but not another read says which part is missing and shows the rest`

**H5. Không có gì để hiện**

- Khi: Mọi host đã trả lời và một phần không có gì
- Kết quả: Mỗi phần có câu trống của riêng nó: "Không có gì chờ bạn", "Không có gì đang chạy", "Không có Việc nào bị kẹt", "Chưa có gì xong trong 24 giờ qua".
- Test e2e: `AC4: with nothing to show, each section says so in its own words`; `AC5, AC21: after the Việc board, Việc bị kẹt reads Đang đọc… until its own read ends, never the empty text`

**H6. Mở đúng mục**

- Khi: Nút "Mở" trên một hàng
- Kết quả: Tab thì về Terminal ở đúng tab; Monitor thì mở panel Monitor; cổng, Plan, đề xuất, Task, lần chạy quy trình và Việc thì mở màn Agents ở đúng mục trên đúng host. Thẻ được cuộn tới và nhận con trỏ bàn phím một lần; con trỏ không bao giờ đứng ở nút duyệt, từ chối hay đánh dấu xong. Bố cục Agents bạn đã chọn không bị đổi.
- Test e2e: `AC16: Mở on a tab row shows Terminal with that tab selected`; `AC17: Mở on a gate, Plan, proposal or Task row shows that item of that host, on this machine and a remote one`; `AC17, AC37: the opened gate, Plan and proposal card is scrolled to and takes the focus itself, on this machine and a remote one`; `AC18: Mở on a run's row, waiting, running or ended, shows Quy trình with that run open`; `AC19: Mở on a Việc row shows Việc with that Việc's detail open`; `AC36: Mở to Agents saves no layout, and the item is not opened again after leaving`; `AC36: a gate or a proposal opened from Home does not take the focus again when its card leaves and comes back`; `AC37: after Mở, no button that approves, rejects or marks a stage done has the focus`

**H7. Trang chủ chỉ xem, mở và dừng**

- Khi: Khi Trang chủ đang hiện
- Kết quả: Không duyệt, từ chối, đẩy hay bắt đầu gì; không gõ chữ vào tab nào. Lệnh ghi duy nhất là bốn lệnh hủy (Task, lần chạy, Plan, lệnh chờ) và một phím Esc cho tab có agent, chỉ khi bạn bấm (H8, H9). Danh sách chờ của mỗi host được đọc nhiều nhất một lần trong 10 giây; host không có giới hạn thì không bị hỏi lại. Đọc lại mỗi 10 giây khi đang hiện và cửa sổ đang thấy; mỗi host không có hai lượt đọc cùng lúc, hoạt động của agent cũng vậy; rời Trang chủ thì ngừng đọc. Chữ từ host luôn hiện như chữ thường.
- Test e2e: `AC29: the host reads repeat while Home is shown, one wfrun_get for each running run, and stop on Terminal`; `AC29: a hidden window is read from no more until it is shown again`; `AC29: leaving Home while a read is out, no wfrun_get follows`; `AC29: leaving Home and coming back while a host is slow starts no second set of reads beside the first`; `AC31: with no Việc on the local host, Việc bị kẹt says so`; `AC33: markup in a title or in any text of a host shows as written`; `AC94: a hidden window asks for no activity until it is shown again`; `AC94: with an activity read that never answers, coming back to Trang chủ or opening Bảng agent sends no second one`; `AC159: Home reads each host's list at most once in 10 s, and not again while one is unanswered`; `AC157: a host without the limit adds no row and no error, and is asked for the list no more while Home is shown`

**H8. Dừng một thứ đang chạy**

- Khi: Nút ở cuối một hàng của phần Đang chạy: "Dừng agent", "Hủy Task", "Hủy lần chạy" hoặc "Hủy Plan"
- Kết quả: "Dừng agent" gửi ngay một phím Esc vào đúng tab đó, không hỏi, tab vẫn mở, và nút tắt 5 giây. Ba nút hủy hỏi trước: câu hỏi có tên của hàng và tên máy, và nói điều sẽ xảy ra: Task đã hủy thì không chạy lại được, bước đang chạy của một lần chạy hay Plan được yêu cầu dừng. Chọn "Không", Esc hay bấm ra ngoài thì không gửi gì và con trỏ về lại nút. Đồng ý thì gửi đúng một lệnh, theo mã và máy của hàng lúc bấm. Task được đọc lại ngay trước khi hủy: đã kết thúc thì không gửi và app nói vậy. Máy từ xa đang mất kết nối thì không gửi và không tự nối lại. Sau đó host được đọc lại ngay. Host từ chối thì hiện lời của host và hàng còn chạy giữ nút. Hàng của host đọc lỗi, và tab đang hỏi quyền, không có nút. Hàng của lệnh chờ có nút riêng "Hủy lệnh chờ" (H9).
- Test e2e: `AC76: each running row has one stop button by its kind; no row that waits or has finished has one, and a tab at a permission prompt has none`; `AC77: Dừng agent sends one Esc with no question, keeps the tab, and is off for 5 seconds, also on Trang chủ opened again`; `AC78: a title with line breaks and control characters is one line of at most 120 characters in the question`; `AC80: two presses before the page draws again make one question; yes pressed twice sends one command`; `AC81: a Task that ended while the question was open is not cancelled, and the app says so`; `AC82, AC85: a refused stop shows the host's words, and the row that is still there keeps its button and the focus`; `AC80: a remote host disconnected while the question was open gets nothing, and Trang chủ does not connect it`; `AC84: the rows of a host whose last read failed have no stop button`

**H9. Lệnh chờ chỗ chạy trên Trang chủ**

- Khi: Host đang chạy đủ số lần chạy và có lệnh chạy đang chờ
- Kết quả: Mỗi lệnh chờ là một hàng của Đang chạy, sau các hàng đang chạy, lệnh xin trước đứng trước: nhãn "Chờ chỗ chạy", tên Task (hoặc mã nếu chưa đọc được Task), host, đã chờ bao lâu, và mã Việc, thư mục, hàng rào khi biết. Host có lệnh chờ có một dòng nói đang chạy bao nhiêu trên giới hạn. "Hủy lệnh chờ" hỏi trước, có tên Task và host: lệnh chờ bị bỏ, Task giữ nguyên. "Không", Esc và Enter không gửi gì. Đồng ý thì gửi đúng một lệnh với mã và host của hàng đã bấm; host không còn nối thì không gửi. Lệnh đã bắt đầu hoặc đã bị bỏ thì app nói vậy. Tới lượt thì host tự chạy.
- Test e2e: `AC148, AC150: a waiting start is a row of Đang chạy after the running ones, oldest first, and of no other section; a line says how full each host is`; `AC151, AC160: Hủy lệnh chờ is a waiting row's one stop; it asks by title and host, sends nothing on no, and one cancel with that host on yes`; `AC151: the button of a wait is off until its cancel has answered`; `AC152: a wait that is over says so, another refusal shows the host's words, and a host that is gone gets nothing`; `AC158: a list read that fails keeps the rows read before and says so, and a host that is not connected is not read`

<!-- flows:end -->

## Giới hạn

- Phần "Kiểm tra" (FR-AH2) chưa hiện trong app thật: host chưa có lệnh chạy kiểm tra (IKE-412, R5 đến R7), nên `host_status` chưa gửi `checksRun` và trang không vẽ gì. Các test của nó chạy với host giả.
- Phiên nền không có tab: bấm mở trong tab bằng `claude attach` tự chạy.
- Workflow run của repo chỉ được xem ở Agents › Quy trình, chưa có panel riêng.
- Quy tắc cột (flow T20 đến T22): bộ cột theo repo nằm trong tệp của Desktop, nên Desktop thứ hai của cùng host có bộ cột riêng. Chưa thử trên máy thật: lần chạy thật do quy tắc bắt đầu, chuyển đổi một repo thật có cột tự chạy cũ, hai repo thật với bộ cột riêng (QA-1, QA-3, QA-4, QA-7, QA-8 của spec V1-8).

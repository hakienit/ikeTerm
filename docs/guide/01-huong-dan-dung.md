# Hướng dẫn dùng ikeTerm

ikeTerm là terminal desktop cho việc lập trình cùng agent Claude Code. Mỗi task một git worktree, mỗi worktree một agent. Một cửa sổ cho bạn thấy agent nào đang chạy và agent nào đang chờ bạn.

Trang này đi qua các việc thường làm. Chi tiết từng module nằm trong FRD của module đó, ở nhóm FRD bên trái.

## Trước khi bắt đầu

- Cài `claude` CLI và đăng nhập nó. ikeTerm chạy chính `claude` bạn đang dùng, không cần API key riêng.
- Bản macOS và Windows chưa được ký số. Lần mở đầu, hệ điều hành cảnh báo; chọn mở tiếp.
- Cấu hình nằm ở `~/.iketerm/config.json`. Sửa trong Cài đặt thì lưu và áp dụng ngay.
- App theo ngôn ngữ của hệ thống cho tới khi bạn chọn tiếng Việt hoặc tiếng Anh trong Cài đặt › Giao diện.

## Host chạy nền

Terminal và agent không chạy trong cửa sổ app. Chúng chạy trong host, một tiến trình nền của ikeTerm.

- Đóng app thì terminal, agent và workflow vẫn chạy. Mở lại app thì mọi tab quay về.
- Host tự tắt sau 10 phút không có việc. Bật "chạy cùng đăng nhập" thì host luôn chạy, kể cả sau khi máy khởi động lại.
- Host chưa chạy được thì app báo lý do và có nút thử lại.

Xem FRD Host.

## Terminal, tab và pane

- `⌘T` mở tab nhanh. Nút "Mở pane" mở dialog: chọn repo, worktree, preset (Shell, Claude) và prompt đầu.
- `⌘D` chia pane. Lưới tối đa 4×4. Kéo thanh tiêu đề pane thả lên pane khác để đổi chỗ.
- Sidebar xếp tab theo repo và worktree. Mỗi worktree hiện branch, số file đổi, ahead và behind.
- Tab Claude lấy tên theo task. Bấm đúp vào tab để đặt tên riêng; để trống để quay về tên tự động.
- `⌘J` nhảy tới tab, worktree hoặc nội dung phiên Claude.
- Trên Windows, dùng `Ctrl+Shift` thay cho `⌘`.

Xem FRD Terminal.

## Biết agent nào cần bạn

- Hàng "Cần bạn" nằm trên đầu sidebar, xếp theo thời gian chờ. `⌘⇧N` nhảy tới agent chờ kế tiếp.
- Mỗi tab hiện trạng thái: cần bạn, đang chạy, lệnh nền, rảnh, và thời gian ở trạng thái đó.
- App gửi thông báo khi agent xong hoặc xin quyền lúc cửa sổ không được chọn.
- Nút Dừng gửi Esc để ngắt agent đang bận và giữ nguyên tab.

## Agents

Nút Terminal | Agents trên thanh trên mở trang Agents.

- Board xếp mọi session Claude theo cột trạng thái. Danh sách xếp theo repo.
- Bấm một session để xem flow của nó: các bước, ai gửi gì cho ai, vòng sửa và kiểm.
- Task là việc giao cho host. Một task chạy một workflow; cổng duyệt giữa các giai đoạn chờ bạn quyết định.
- Dòng thời gian của host liệt kê mọi sự kiện, kèm chi phí theo ngày.

Từ ngữ (bảng đầy đủ ở phần "Từ vựng" của trang Kiến trúc):

- **Việc** là đơn vị việc bạn theo dõi, hôm nay là phiếu và thẻ trên board. **Lượt giao** là một lần giao việc cho agent, trong một thư mục, với một trần quyền; giao diện hôm nay còn ghi nó là "Task".
- Một lượt giao gồm các **lần chạy**, đánh số lần 1, 2, 3. Terminal do host giữ là **phiên terminal**; cuộc trò chuyện Claude là **phiên Claude**.
- **Đội** (nhóm agent) và **Giao lại** (agent giao việc cho agent khác) chưa có trong app; chúng đến ở các phase sau.

Xem FRD Agents và FRD Runtime và điều phối.

## Framework: workflow, role, cổng duyệt

Cài đặt › Framework là nơi tạo workflow.

- Workflow gồm các giai đoạn. Mỗi giai đoạn có bước chạy lần lượt hoặc song song, có thể có vòng sửa.
- Role là vai của agent: tên và chỉ dẫn. Mỗi bước gán một role.
- Cổng duyệt dừng workflow giữa hai giai đoạn cho tới khi bạn duyệt.
- Thư viện chứa workflow, role, skill và rule của ikeTerm, của repo và của máy.

### Khi một bước hỏng: tự thử lại

Mặc định, bước hỏng thì lần chạy dừng ở đó và bạn bấm "Chạy tiếp". Với một bước của quy trình, bạn có thể đặt ikeTerm tự thử lại.

- **Cách đặt.** Cài đặt › Framework, mở quy trình, tìm bước cần thử lại. Dưới bước có mục "Khi bước hỏng": chọn "Tự thử lại" thay cho "Dừng lần chạy". Chọn "Số lần thử lại" (1, 2 hoặc 3 lần nữa) và số giây chờ giữa hai lần (0 đến 600). Lưu quy trình lên host bằng "Lưu lên host". Chính sách này chỉ dùng trên host, không dùng ở tab Claude.
- **Giá phải trả.** Mỗi lần thử lại chạy lại cả bước, với giới hạn lượt, tiền và thời gian như cũ. Một bước đặt "3 lần nữa" có thể tốn gấp bốn. Mỗi lần chạy có tối đa 10 lần tự thử lại, cộng mọi bước. Các nơi bạn duyệt một quy trình chạy không cần bấm (quy tắc monitor, quy tắc cột, thẻ do bot đề xuất) đều ghi dòng "Có bước tự thử lại: một lần chạy có thể tốn gấp tới {n} lần", hoặc "Chưa biết quy trình có bước tự thử lại hay không" khi chưa đọc được quy trình.
- **Thư mục giữ nguyên.** Lần thử lại làm việc trong thư mục như lần trước để lại. ikeTerm không dọn, không hoàn tác gì. Agent được báo rằng lần trước có thể đã đổi tệp, nên nó xem lại trước khi làm tiếp.
- **Chờ trên màn hình.** Bước đang chờ hiện "Chờ thử lại" kèm "còn mm:ss"; hết giờ mà chưa có chỗ chạy thì hiện "chờ tới lượt". Lần chạy vẫn đang chạy và bước đó không chiếm chỗ của giới hạn lần chạy cùng lúc. Thẻ của bước hiện "Lần n/m", ví dụ "Lần 2/3". Bấm "Dừng" ở lần chạy thì bước đang chờ hiện "Hỏng" và không có lần thử nào bắt đầu.
- **Khi nào không thử lại.** Không thử lại khi bước chạm giới hạn của chính nó (số lượt, tiền hay thời gian), khi đăng nhập Claude đã hết hạn, khi bạn dừng nó, hay khi nó bị từ chối ngay từ đầu. Nút kiểm tra và giai đoạn chờ người cũng không tự thử lại. Hết số lần đã đặt, hoặc hết 10 lần của lần chạy, thì bước hiện "Hỏng" và bạn bấm "Chạy tiếp"; "Chạy tiếp" cho bước đủ số lần thử mới, còn 10 lần của cả lần chạy thì không được trả lại.
- **Chỉ thử lại khi chắc.** Trước mỗi lần thử, ikeTerm tắt agent của lần trước và mọi chương trình nó mở ra, rồi kiểm lại. Không chắc đã tắt hết, ví dụ còn một chương trình chạy nền do ikeTerm mở, thì không thử lại: bước báo "Hỏng", câu báo nêu số tiến trình để bạn tắt, rồi bạn bấm "Chạy tiếp". Việc agent đã giao cho thứ chạy sẵn trên máy (máy chủ build, tmux, dịch vụ) thì ikeTerm không tắt và không tính.
- **Chỉ macOS cho tới nay.** Trên Windows và Linux ikeTerm chưa xác nhận được chương trình cũ đã dừng, nên bộ soạn nói "Host này không tự thử lại được" và không cho đặt. Máy khác thì tùy host của nó.
- **Khởi động lại.** Nếu host bị tắt đột ngột (sập, mất điện) lúc bước đang chờ, lần chạy hỏng và bạn bấm "Chạy tiếp". Tự đi tiếp sau khi khởi động lại chưa có.

Xem FRD Framework, FRD Host (FR-H23) và FRD Agents (FR-AH3).

## Source Control

Panel Thay đổi (`⌘⇧G`) làm việc với git của worktree đang chọn.

- Stage, bỏ stage, commit. Diff tô màu; nhận xét từng dòng được gửi thẳng vào tab Claude của worktree đó.
- Sync kéo và đẩy nhánh. Nhánh lệch nhau thì app hỏi rebase hay merge.
- Nhánh, stash, lịch sử, so sánh, rebase, merge và giải conflict nằm trong cùng panel.
- Sau một lần chạy của agent, bạn xem thay đổi của nó và tạo pull request.

Xem FRD Source Control.

## Monitor

Panel Monitor (nút nhịp tim trên thanh trên) theo dõi CI, issue, lỗi, file log, URL, lịch hoặc một tab agent khác.

- Hộp thoại theo bước chọn repo, loại, công cụ, tham số, đích và cách gửi, rồi chạy thử một lần.
- Lần chạy đầu chỉ ghi mốc. Mỗi thay đổi sau đó thành một sự kiện.
- Sự kiện vào tab Claude, hoặc chờ trong hộp thư. Văn bản từ ngoài luôn được bọc như dữ liệu, không phải lệnh.
- Chọn "Chạy ở" một host để monitor chạy cả khi app đóng. Khi đó mỗi thay đổi thành một đề xuất chạy quy trình, hoặc chạy ngay theo quy tắc tự chạy bạn đã duyệt.
- Monitor trên host có thể được webhook của GitHub hoặc Linear đánh thức.

Xem FRD Monitor.

## Browser và xem file

- Bấm đường dẫn file trong terminal để xem file: mã, markdown, ảnh, media, JSON, CSV.
- Trình duyệt nhúng mở trang web cạnh terminal, ví dụ máy chủ dev của bạn.

Xem FRD Browser.

## Host từ xa

Cài đặt › Host từ xa thêm một máy khác, nối qua SSH.

- SSH lo xác thực và mã hóa. ikeTerm không mở cổng và không lưu mật khẩu hay khóa riêng.
- Khóa SSH phải dùng được không cần hỏi, ví dụ qua ssh-agent.
- Hộp thoại Chạy quy trình và form monitor chọn được host để chạy. Terminal chỉ chạy ở máy này.

Xem FRD Host từ xa.

## Duyệt từ điện thoại

- Bot Discord gửi thẻ đề xuất; bạn duyệt hoặc từ chối ngay trong Discord.
- Trang điện thoại cho bạn xem tổng quan, duyệt đề xuất và cổng duyệt từ trình duyệt của điện thoại.
- Khi host chạy agent không có hàng rào (sandbox), thẻ và trang điện thoại hiện cảnh báo.

Xem FRD API, bot và điện thoại.

## An toàn của lần chạy

- Khi máy có hàng rào, mỗi lần chạy agent của host nằm trong đó: agent không đọc được dữ liệu của host và chỉ gọi được các tên miền cho phép. Windows và Ubuntu 24.04 như lúc mới cài chưa rào được lần chạy agent; app báo điều này.
- Cài đặt › Agent cho bạn tắt hàng rào hoặc thêm tên miền.
- Bật "Chỉ chạy khi có hàng rào" thì host từ chối mọi lần chạy không có hàng rào, ví dụ trên Windows. Trên máy chưa rào được, hãy bật công tắc này; trên Ubuntu, khởi động lại xong hãy xem lại, vì giới hạn đã tắt bằng tay sẽ có hiệu lực trở lại.

Xem FRD Host.

### Rào lần chạy agent trên Ubuntu 24.04 trở lên

Khi máy có `bubblewrap` và profile AppArmor của nó, lệnh kiểm tra chạy trong hàng rào. Lần chạy agent thì chưa: AppArmor chặn user namespace lồng mà sandbox của Claude Code cần. Cách duy nhất đã biết là tắt giới hạn đó cho cả máy:

```
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
sudo apparmor_parser -R /etc/apparmor.d/bwrap-userns-restrict   # chỉ khi profile này đang được nạp
```

**Cái giá:** mọi chương trình của mọi người dùng trên máy đều tạo được user namespace với đủ quyền bên trong nó, nên nhân hệ điều hành dễ bị tấn công hơn. Đó là lý do Ubuntu đặt giới hạn này, và ikeTerm không khuyên tắt nó. Sau hai lệnh này, lệnh kiểm tra vẫn chạy trong hàng rào.

Hai thay đổi trên giữ tới lần khởi động lại máy. Hoàn tác sớm hơn:

```
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=1
sudo apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict   # chỉ khi bạn đã gỡ nó
```

Sau khi hoàn tác, lệnh kiểm tra cần profile này để chạy trong hàng rào.

## Extension và tích hợp

- Cài đặt › Tích hợp có các tab Tracker, Plugin, Marketplace và MCP.
- Token của tracker (Jira, Linear, Sentry) được giữ trong kho bí mật của máy, không bao giờ hiện trong log.
- Extension của host thêm panel và webhook ra.

Xem FRD Extension và tích hợp.

## Cài đặt khác

Giao diện (theme, ngôn ngữ), terminal, thông báo, phím tắt, tài khoản Claude, worktree, preset, snippet, usage và cập nhật đều nằm trong Cài đặt. Thanh tìm ở đầu Cài đặt lọc mọi mục.

Xem FRD Cài đặt.

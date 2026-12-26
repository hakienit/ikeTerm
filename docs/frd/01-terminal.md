# FRD: Terminal

Tab Shell và Claude chạy trong pane của grid. Tab mở, đóng, đổi tên, pane chia, sắp xếp, phiên khôi phục từ sidebar. Host giữ phiên sống khi app đóng.

## Mục đích

- Không bao giờ mất một phiên terminal hay Claude.
- Mỗi tab chạy trong một phiên riêng, có thể khôi phục sau khi app tắt.
- Gõ vào đúng tab không nhầm lẫn.
- Chuyển tab nhanh giữa nhiều repo và worktree.

## Phạm vi

Trong phạm vi:

- Mở, đóng, đổi tên tab, chọn từ sidebar.
- Mở pane mới (Shell hoặc Claude), chia pane, sắp xếp lưới.
- Phiên cũ: khôi phục từ panel hoặc sidebar.
- Sidebar: danh sách tab theo repo, worktree, nhánh.

Ngoài phạm vi:

- Xem file từ đường dẫn trong terminal. Xem FRD Browser.
- Vòng đời của host, giao thức và nhật ký. Xem FRD Host.
- Terminal trên host từ xa: không có. Xem FRD Host từ xa.

## Thuật ngữ

- **Phiên (session):** một PTY cùng child process. ID ổn định dùng làm tab id. Host nắm giữ.
- **Pane:** một viewport chứa một tab. Grid chứa nhiều pane.
- **Worktree:** một thư mục làm việc khác của cùng repo, thường ở branch khác.
- **Sidebar:** cột bên trái, liệt kê tab theo repo và worktree.

## Yêu cầu của host

Host (`iketerm-host`) giữ phiên sống khi app đóng. Desktop gọi các lệnh: `spawn` (tạo phiên), `write` (gửi dữ liệu), `resize` (đổi kích thước), `attach` (nối lại), `detach` (rút khỏi), `kill` (dừng), `list` (liệt kê).

### FR-TH1. Host nắm giữ phiên

- Host sở hữu PTY, child process, ring buffer (4 MB đầu ra). Desktop là máy khách.
- Giao thức: Unix socket (macOS, Linux) hoặc named pipe (Windows).
- Mỗi lệnh từ Desktop cơ bản: spawn, write, resize, attach, detach, kill, list.
- AC:
  - Phiên tạo bằng `spawn` được host giữ. Rust: `a_client_starts_a_host_process_that_keeps_a_session_after_the_client_is_gone`.
  - App đóng rồi mở lại, phiên vẫn chạy và output được đọc từ seq cũ. Rust: `the_app_closes_and_opens_again_and_finds_the_session_with_all_its_output_once`.
  - Desktop nối qua `attach` có phiên từ seq cơ bản, không mất chữ. e2e: `a closed tab with a running Shell can be reopened, with output from before the tab closed`.

### FR-TH2. Lệnh host cho terminal

- `spawn {session, cols, rows, argv, cwd, env, envRemove}`: tạo phiên mới hoặc dùng phiên cũ nếu có.
- `write {session, data}`: gửi dữ liệu vào pty.
- `resize {session, cols, rows}`: đổi kích thước pty.
- `attach {session, sinceSeq, answersQueries}`: nối lại, phát lại từ seq, flow output events.
- `detach {session}`: ngừng đẩy output, phiên vẫn chạy.
- `kill {session}`: dừng phiên (desired = stopped).
- `list {}`: liệt kê mọi phiên.

## Yêu cầu khi chương trình in nhiều

### FR-TH3. Output nhiều (IKE-415)

Spec: `docs/terminal-output-spec.md`, mục 3 (AC1 đến AC15) và phần "As built" của mục 5. Áp dụng cho terminal của máy này; sự kiện `pty-data` không đổi. Phần 3 (IKE-419) thêm vào giao thức: `attach` nhận `window`, lệnh `seen`, sự kiện `mark` và `skipped`; app cũ với host mới và host cũ với app mới vẫn chạy như trước (không có `window` thì không có giới hạn mới), nên Desktop mới chạy được với host cũ. Cỡ tính theo độ dài chuỗi ở trang.

- **Gom output trên đường tới trang.** Mẩu đầu tiên sau 8 ms im lặng của một phiên đi ngay; mẩu bị giữ đi muộn nhất 8 ms sau mẩu giữ đầu tiên (Windows có thể thêm vài ms). Một sự kiện không quá 256 KiB, trừ khi riêng một mẩu từ host đã lớn hơn. Chữ đang giữ đi trước sự kiện thoát, sự kiện trạng thái và `host-lost`. Phiên này không làm phiên khác phải chờ.
- **Trang đưa cho terminal từng khối một**, không quá 128 KiB khi cửa sổ hiện và 4 MiB khi ẩn. Chữ chờ từ 16 MB trở xuống thì không mất ký tự nào.
- **Quá 16 MB đang chờ** thì phần cũ nhất bị bỏ qua và ít nhất 4 MB mới nhất được giữ. Không bao giờ quá 32 MB đang chờ: nếu tới lúc đó vẫn không có chỗ cắt sạch thì bỏ hết phần đang chờ, và còn lại ít hơn 4 MB.
- **App nói bỏ bao nhiêu**, theo MB tròn, ít nhất 1: "[đã bỏ qua {size} MB đầu ra: chương trình in nhanh hơn terminal đọc kịp]". Trong tab Shell, ở màn hình thường và không có vùng cuộn, đó là một dòng ở hàng cuối của terminal. Trong tab mở bằng một lệnh (như Claude), hoặc khi chương trình chạy toàn màn hình hay đã đặt vùng cuộn, đó là một thẻ trong dải trên terminal, không ghi gì vào terminal.
- **Giữ từ phần bị bỏ:** màn hình thường hay toàn màn hình, bracketed paste, theo dõi chuột, phím con trỏ kiểu ứng dụng, con trỏ ẩn hay hiện, vùng cuộn, màu chữ và tiêu đề. Câu hỏi về con trỏ hay thiết bị vẫn được trả lời (câu giống nhau trả lời một lần). Không chuỗi điều khiển dở dang nào hiện ra thành chữ.
- **Không giữ:** ảnh bị bỏ không được vẽ (thông báo "quá lớn", "không giữ" vẫn hiện); vị trí con trỏ; con trỏ đã cất và các điểm tab. Hình của chương trình toàn màn hình có thể chưa đủ cho tới khi chương trình vẽ lại.
- `[Process đã thoát]` đến sau mọi output và không bao giờ bị bỏ. Thông báo không chen vào giữa một dòng còn đang đến. Đóng tab thì bỏ phần đang chờ.
- Đo trên app Dev (macOS, bản debug): AC14 đạt. AC15 **chưa đạt** khi cửa sổ ẩn: sau 30 giây in liên tục, terminal mất 76 tới 84 giây mới đọc hết (mục tiêu 15 giây).
- Chưa kiểm ở đây: Windows và Linux trên máy thật.

- AC:
  - Gom output (AC1 đến AC5). Rust: `a_flood_in_one_instant_leaves_as_few_events_with_the_same_text_in_order`, `a_piece_after_a_quiet_moment_leaves_at_once_and_a_held_one_after_8_ms_from_the_first`, `a_piece_longer_than_the_limit_goes_whole`, `held_text_leaves_before_every_other_event_and_one_session_does_not_delay_another`, `held_text_leaves_before_a_lost_host_is_told`, `the_output_of_a_program_reaches_the_page_whole_and_before_its_exit`.
  - Khối, giới hạn bỏ qua và đóng tab (AC6, AC7, AC8, AC13): `src/lib/termFeed.check.ts`.
  - Dưới giới hạn (AC7): `e2e: AC7, AC12: below the limit nothing is skipped or said, every query is answered, and the exit line is last`.
  - Dòng chữ và những gì được giữ (AC8 đến AC10): `e2e: AC9, AC10, AC12: past the limit a shell says in a line what was skipped, keeps the modes and colour, answers the query once`, `e2e: AC9, AC10: a full-screen program switched on in the skipped part is in its screen and region, and the words are a tile`, `e2e: AC9, AC12: in a tab started with a command the words are a tile, nothing is written, and the title of the skipped part is taken`, `e2e: AC9: a region set in a full screen that the skipped part left again does not stay on the normal screen`. Vùng cuộn trong tab Shell: `e2e/terminal-output.spec.ts`.
  - Ảnh, thông báo và dòng thoát (AC11, AC12): `e2e: AC11: a skipped picture is not drawn and shows no data, and the notices of the skipped text still appear`, `e2e: AC12: output and an exit that come while a resize holds the output end with the exit line`, `e2e: a notice does not split a line whose rest still waits in the feed`.

## Yêu cầu theo flow

Mỗi nhóm flow là một FR. Mỗi flow là một AC.

<!-- flows:start: generated by scripts/frd.mjs from docs/terminal.html, do not edit -->

### FR-A. Mở tab & pane

**A1. Mở Shell mới**

- Khi: "Mở pane" hoặc "New" hoặc Cmd+T rồi chọn preset Shell
- Kết quả: Mở dialog, chọn repo/worktree/preset, mở pane mới. Worktree mới thì đẩy sang NewTaskDialog.
- Test e2e: `a tab dragged from the sidebar onto the grid becomes a pane, and New pane opens a tab in the chosen worktree`

**A2. Mở Claude mới**

- Khi: "Mở pane" rồi chọn preset Claude
- Kết quả: Mở dialog, chọn repo/worktree, nhập prompt đầu (tuỳ chọn), mở pane mới. Claude sẵn sàng thì dán prompt.
- Test e2e: `a tab dragged from the sidebar onto the grid becomes a pane, and New pane opens a tab in the chosen worktree`

**A3. Mở tab từ sidebar**

- Khi: Bấm tab ở thanh bên
- Kết quả: Chọn tab, kích hoạt, focus terminal. Nếu grid thì tab này thay tab đã focus (pane cuối). Nếu không grid thì chỉ hiện tab này.
- Test e2e: `a tab dragged from the sidebar onto the grid becomes a pane, and New pane opens a tab in the chosen worktree`

**A4. Khôi phục phiên cũ**

- Khi: Sessions dialog › phiên cũ › Enter
- Kết quả: Tạo tab Claude mới với \`--resume \<sessionId\>\`, mở pane đó. Transcript từ phiên cũ.
- Test e2e: `an old session of a worktree resumes in a new Claude tab there`

**A5. Gắn phiên nền**

- Khi: Background work panel › session › Enter
- Kết quả: Tạo Shell tab mới (attach), gõ \`claude attach \<id\>\`, phiên kế tiếp hiện ở board.
- Test e2e: `a background session opens as a Shell tab that types claude attach, shows the session's own status, and no longer sits on the board as a card of its own`

### FR-B. Đóng & thoát

**B1. Đóng tab bận Claude**

- Khi: Tab header › X hoặc Cmd+W
- Kết quả: Hỏi "Agent trong tab \\"{title}\\" đang chạy. Đóng tab sẽ dừng agent." / "Không"; nếu OK thì đóng. Tab hoạt động khác chuyển focus.
- Test e2e: `closing a busy Claude tab asks first and keeps the tab on No`

**B2. Đóng Shell bận**

- Khi: Tab header › X hoặc Cmd+W
- Kết quả: Hỏi "Tab \\"{title}\\" đang chạy {command}. Đóng tab sẽ dừng lệnh này." / "Không"; nếu OK thì đóng. Lệnh nào (stdin đến pty\_write ở đâu)?
- Test e2e: `closing a Shell tab that runs a command asks first; an idle shell closes at once`

**B3. Đóng tab không hoạt động**

- Khi: Tab header › X hoặc Cmd+W
- Kết quả: Đóng ngay, không hỏi.
- Test e2e: `closing a Shell tab that runs a command asks first; an idle shell closes at once`

**B4. Process thoát (tab còn mở)**

- Khi: Event pty-exit nhận được
- Kết quả: Tab hiện "đã thoát", header có nút "Mở lại". Session lưu, có thể khôi phục. Phần terminal cuộn được nhưng không gõ được.
- Test e2e: `an exited process leaves the pane open with a reopen button that resumes its session`

**B5. Mở lại tab thoát**

- Khi: Nút "Mở lại" trên tab
- Kết quả: Mở lại tiến trình với \`--resume \<sessionId\>\` trong cùng tab. Terminal được làm mới, phiên Claude được khôi phục.
- Test e2e: `an exited process leaves the pane open with a reopen button that resumes its session`

### FR-C. Đổi tên tab

**C1. Đổi tên tab**

- Khi: Double-click tab row ở sidebar hoặc Pane context menu › Đổi tên tab
- Kết quả: Hộp nhập, nhập tên. Lưu (nút hoặc Enter), or bỏ trống để quay lại tên tự động.
- Test e2e: `right-click offers Rename, and the sidebar row renames on double-click`

### FR-D. Chia pane

**D1. Chia phải (Cmd+D)**

- Khi: Cmd+D hoặc Pane header › Columns icon
- Kết quả: Split pane này sang phải, shell preset. Pane mới (Shell 2) ở bên phải. Thêm vào pane tree, layout update.
- Test e2e: `Cmd+D splits the active terminal into a new Shell pane in the same grid`

**D2. Chia xuống (Cmd+E)**

- Khi: Cmd+E hoặc Pane header › Rows icon
- Kết quả: Split pane này xuống, shell preset. Pane mới (Shell 2) ở dưới. Thêm vào pane tree, layout update.
- Test e2e: `Cmd+E splits down, a pane dropped on another's edge goes beside it, and a closed pane's branch closes up`

**D3. Chia với preset (phải-click)**

- Khi: Phải-click pane › "Chia pane với {preset}"
- Kết quả: Split phải với preset chọn (Claude/Shell/Explorer). Pane mới chạy command của preset.
- Test e2e: `right-click a pane offers a split per preset, a grid toggle and close`

**D4. Chia xuống (menu)**

- Khi: Phải-click pane › "Chia xuống" › Preset
- Kết quả: Split xuống với preset. Các preset hiệu có (Claude, Shell, Explorer).
- Test e2e: `right-click a pane offers a split per preset, a grid toggle and close`

**D5. Giới hạn 16 pane (4x4)**

- Khi: Cmd+D lần thứ 17 khi đã 16 pane
- Kết quả: Thêm pane bị chặn. Toast "Tối đa 16 pane (4×4)."
- Test e2e: `splitting stops at 16 panes (4x4) and says so`

**D6. Kéo thay đổi kích cỡ divider**

- Khi: Kéo mép split (divider) giữa 2 pane
- Kết quả: Resize realtime khi kéo. Khi thả, pane fit cây để vừa. Tỉ lệ cũ nhớ khi window resize.
- Test e2e: `grid panes resize by dragging a divider, keep their ratio when the window resizes, and reset on double-click`

### FR-E. Sắp xếp pane

**E1. Hoán đổi pane (kéo lên center)**

- Khi: Kéo pane header lên pane khác, thả vào center
- Kết quả: Hai pane hoán đổi vị trí tree. Không spawn/kill tab nào.
- Test e2e: `dragging a pane header onto another pane swaps their places`

**E2. Đặt pane cạnh khác (kéo edge)**

- Khi: Kéo pane header lên edge (left/right/top/bottom) của pane khác
- Kết quả: Drop zone preview, pane này đi vào subtree cạnh nó. Tree update, layout reset.
- Test e2e: `Cmd+E splits down, a pane dropped on another's edge goes beside it, and a closed pane's branch closes up`

**E3. Đóng pane (nút X)**

- Khi: Pane header › X hoặc context menu › "Đóng pane"
- Kết quả: Xóa pane khỏi tree. Nếu pane cô lập (leaf) thì xóa. Nếu pair có một nhánh khác thì nhánh đó promote.
- Test e2e: `grid panes resize by dragging a divider, keep their ratio when the window resizes, and reset on double-click`

### FR-F. Phiên cũ

**F1. Xem phiên mở**

- Khi: Sessions dialog › "Mọi nơi"
- Kết quả: Liệt kê tab Claude đang mở, phân theo folder. Nhập để vào tab, không resume.
- Test e2e: `the Sessions dialog lists open and past sessions, filters them, jumps to an open tab, and resumes a past one`

**F2. Xem phiên cũ**

- Khi: Sessions dialog › "Phiên cũ" or scroll
- Kết quả: Liệt kê phiên Claude đã đóng (ngoài mở), phân theo folder và ngày (Hôm nay / Hôm qua / ngày/tháng). Nhập để khôi phục.
- Test e2e: `the Sessions dialog lists open and past sessions, filters them, jumps to an open tab, and resumes a past one`

**F3. Lọc theo repo**

- Khi: Sessions dialog › "Repo này"
- Kết quả: Chỉ hiện phiên của repo hiện tại (tab đang mở).
- Test e2e: không có riêng: lọc phiên theo repo của dòng đang chọn chưa được test; test chỉ lọc bằng ô tìm.

**F4. Lọc theo branch**

- Khi: Sessions dialog › "Branch này"
- Kết quả: Chỉ hiện phiên của folder hiện tại (branch của tab đang mở).
- Test e2e: không có riêng: lọc phiên theo branch của dòng đang chọn chưa được test; test chỉ lọc bằng ô tìm.

**F5. Tìm phiên**

- Khi: Sessions dialog › ô tìm
- Kết quả: Lọc theo title, path, branch, basename(repo). Match substring.
- Test e2e: `the Sessions dialog lists open and past sessions, filters them, jumps to an open tab, and resumes a past one`

**F6. Xóa phiên cũ**

- Khi: Sessions dialog › phiên cũ › phím Delete hoặc menu
- Kết quả: Hỏi xác nhận "Xóa session \\"{name}\\"? Transcript chuyển Thùng rác.", OK thì xóa, toast success.
- Test e2e: `a past session is deleted from the Sessions dialog only after a confirmation`

### FR-G. Thanh bên

**G1. Chọn repo ở sidebar**

- Khi: Bấm repo row ở thanh bên
- Kết quả: Tab đầu của repo đó được chọn. App chuyển sang repo. Khi không ở chế độ lưới, pane chỉ hiện tab đang chọn.
- Test e2e: `a repo moves to the top of the sidebar, and leaves it only once its tabs are closed`

**G2. Thu gọn/mở repo**

- Khi: Bấm mũi tên cạnh repo (nếu có worktrees)
- Kết quả: Toggle collapse state. Thanh bên nhớ state ở localStorage.
- Test e2e: `a project collapses from its chevron and the sidebar view menu, and stays collapsed after a reload`

**G3. Đánh dấu primary**

- Khi: Phải-click worktree ở sidebar › "Đánh dấu chính"
- Kết quả: worktree này là primary (main). Chip màu ở sidebar. Claude tab bấy giờ có hook path.
- Test e2e: `a worktree marked primary moves to the top, takes the badge, and stays primary after a reload`

**G4. Xóa repo khỏi sidebar**

- Khi: Phải-click repo › "Xóa"
- Kết quả: Hỏi, xóa. Các tab của repo vẫn mở. Repo không còn ở sidebar, nhưng có thể add lại.
- Test e2e: `a repo moves to the top of the sidebar, and leaves it only once its tabs are closed`

**G5. Xóa worktree**

- Khi: Phải-click worktree › "Xóa"
- Kết quả: Hỏi, xóa folder. Các tab ở worktree đó đóng. Có submodule đã tải về thì hộp thoại báo là phần bên trong submodule không được kiểm và sẽ mất. Worktree không còn ở sidebar.
- Test e2e: `removing a dirty worktree warns, forces, and kills its tabs`

**G6. Mở worktree (tab mới)**

- Khi: Phải-click worktree › "Mở"
- Kết quả: Tìm tab của repo+worktree này. Nếu có thì hiển thị. Nếu không thì tạo Claude tab mới (resume phiên cũ nếu có).
- Test e2e: `a worktree opened from the sidebar, worked in and closed with the pane's X, comes back as the same session on the next click`

**G7. Tùy chọn hiển thị sidebar**

- Khi: Menu góc trên bên phải của sidebar
- Kết quả: Bật tắt: gập repo trống, hiện thông tin git, hiện subagent. Sắp theo mức cần chú ý hoặc theo tên. Lựa chọn được nhớ.
- Test e2e: `a project collapses from its chevron and the sidebar view menu, and stays collapsed after a reload`

### FR-H. Chọn tab

**H1. Chọn tab Cmd+1–9**

- Khi: Cmd+1–9 (hay Ctrl+Shift+1–9 không phải Mac)
- Kết quả: Pick tab nth ở danh sách shown (repo hiện tại). Kích hoạt, focus terminal.
- Test e2e: không có riêng: phím ⌘1–9 chọn tab chưa được test; ⌘1 đã gặp trong test là thao tác nhanh, không phải chọn tab.

**H2. Chờ đợi tiếp theo (Cmd+Shift+N)**

- Khi: Cmd+Shift+N
- Kết quả: Tìm tab đầu tiên needsYou(agent) không phải active, kích hoạt. Wrap quanh.
- Test e2e: `the next-waiting shortcut focuses the tab that waits on the user and does nothing when none waits`

**H3. Quay lại lần cuối gửi (Cmd+Shift+B)**

- Khi: Cmd+Shift+B
- Kết quả: Tìm tab mà fan-out cuối gửi đến, kích hoạt.
- Test e2e: `Cmd+Shift+B returns to the tab the last fan-out sent to`

**H4. Nhảy dialog (Cmd+J)**

- Khi: Cmd+J
- Kết quả: Mở dialog, liệt kê tất cả tab (mọi repo). Search/filter, Enter kích hoạt.
- Test e2e: `Cmd+J jumps to a tab and opens a worktree that has no tab`

**H5. Tìm text terminal (Cmd+F)**

- Khi: Cmd+F khi terminal focus
- Kết quả: Mở ô search, tìm text ở scrollback, hiện kết quả, navigate. Báo miss.
- Test e2e: `search finds text in the scrollback and reports a miss`

### FR-I. Thêm

**I1. Dừng job (nút ◾)**

- Khi: Pane header › nút Square (khi agent busy/shell/waiting)
- Kết quả: Gửi Esc đến pty. Agent stop, session keep.
- Test e2e: `the pane header names the status, stops a busy agent from the pane, and says when the process exited`

**I2. Tắt/Bật thông báo**

- Khi: Context menu pane › "Tắt thông báo" or "Bật"
- Kết quả: Toggle muted. Tab kế tiếp không gửi notification.
- Test e2e: `a muted tab sends no notification, is saved muted, and notifies again once unmuted`

**I3. Context window (Claude)**

- Khi: Pane footer (Claude pane)
- Kết quả: Hiển thị tokens dùng/limit và %. Meter màu (đỏ nếu ≥80%). Double-click reset position.
- Test e2e: `a Claude pane header shows model and effort, and its footer shows the context window`

**I4. CPU/Memory usage**

- Khi: Pane header (ô thứ 2 phía phải)
- Kết quả: Hiển thị CPU% và memory MB của tab process (gồm con). Nếu narrow thì ẩn.
- Test e2e: `the pane header shows the tab's CPU and memory`

**I5. Bật tắt lưới**

- Khi: Phải-click pane › "Xem lưới" hay "Chỉ một pane", hoặc từ sidebar
- Kết quả: Bật: hiện mọi pane của repo (hoặc danh sách đã chọn). Tắt: chỉ hiện tab đang chọn.
- Test e2e: `the grid and Changes toggles show clearly when they are on`

**I6. Lưu layout khi restart**

- Khi: Mở lại app sau khi sắp xếp pane
- Kết quả: Lưới bật tắt, thứ tự pane và vị trí thanh chia được lưu, rồi khôi phục khi mở lại.
- Test e2e: `the split layout survives a restart: grid on, pane order, and divider position`

**I7. Chương trình in nhanh hơn terminal đọc**

- Khi: Hơn 16 MB đầu ra chờ hiển thị (ví dụ khi cửa sổ ẩn)
- Kết quả: Bỏ phần cũ nhất, giữ ít nhất 4 MB mới nhất, nói đã bỏ bao nhiêu MB: một dòng trong tab Shell, một thẻ trên terminal khi chương trình chạy toàn màn hình hoặc trong tab Claude. Chương trình không phải chờ trang.
- Test e2e: `AC9, AC10, AC12: past the limit a shell says in a line what was skipped, keeps the modes and colour, answers the query once`

### FR-J. Ảnh trong terminal

**J1. Chương trình vẽ ảnh**

- Khi: Chương trình trong tab gửi một ảnh theo dạng inline (OSC 1337, \`File=inline=1\` có \`size=\` đúng)
- Kết quả: Ảnh hiện đúng ô nó xin, giữ trong lịch sử cuộn, và bị bỏ khi cuộn khỏi lịch sử. Ảnh thiếu \`size=\`, sai cỡ, hỏng, nhiều phần, tên tệp hay URL thì không vẽ và tab báo một dòng. Kitty và SIXEL không hỗ trợ: không vẽ gì, không trả lời gì.
- Test e2e: `an inline image sequence is drawn over the cells it asks for`; `an inline image with no size or a wrong size is not drawn and the tab says so`; `a sequence that names a file, shared memory or a URL never makes the terminal read or fetch it`; `a SIXEL draws nothing, holds nothing and types nothing`; `a picture the browser cannot decode draws nothing, holds nothing, and the next picture draws`

**J2. Xem lớn, chép, lưu ảnh**

- Khi: Bấm vào ảnh trong terminal hoặc bấm ⌘⇧O
- Kết quả: Mở xem lớn ảnh đó (bấm không mở khi chương trình đang bắt chuột). Mũi tên chuyển giữa các ảnh. "Chép ảnh" đưa PNG của ảnh vào clipboard, "Lưu ảnh…" mở hộp chọn tệp rồi ghi PNG. Ảnh đã bị bỏ thì không mở gì và không xuất PNG trắng.
- Test e2e: `a click on a picture opens the larger view unless the program tracks the mouse`; `a click on a picture that is gone opens nothing and does not open the newest picture`; `the picture key opens the newest picture and the arrows move between pictures`; `Chép ảnh puts a PNG of the picture on the clipboard`; `Lưu ảnh… hands a PNG to save_picture and shows what came back`; `a picture opened from the conversation in the Agents drawer does not close the drawer when clicked`

**J3. Ảnh dán**

- Khi: Dán một ảnh từ clipboard vào tab
- Kết quả: Ảnh hiện trong pane (tối đa 20 cột x 6 hàng, giữ tỉ lệ) và ở dải ảnh dán; terminal nhận đường dẫn đã lưu, trong dấu nháy, rồi một dấu cách. Ảnh lớn hơn 6 triệu điểm ảnh không vẽ nhưng vẫn gõ đường dẫn; ảnh trên 50 MB không lưu, không gõ đường dẫn và báo lỗi. Bấm ảnh dán mở xem lớn có Chép và Lưu.
- Test e2e: `a pasted PNG is drawn in the pane and listed as pasted`; `a paste types only the quoted path and a space`; `a pasted picture is at most 20 columns by 6 rows and keeps its shape`; `a refused pasted picture still types its path`; `a pasted image over 50 MB types no path and shows the error`; `a click on a pasted picture opens the larger view with copy and save`; `a failed save draws no pasted picture and shows the error`

**J4. Giới hạn ảnh**

- Khi: Chương trình hoặc người dùng đưa nhiều ảnh, ảnh lớn, hoặc đổi cỡ chữ
- Kết quả: Mỗi tab giữ tối đa 64 MB và 256 ảnh, cả ứng dụng 192 MB; ảnh cũ nhất của cả ứng dụng bị bỏ trước, ô giữ mẫu và dải báo "ảnh cũ đã bỏ để giữ bộ nhớ". Quá 256 ảnh thì ảnh mới bị từ chối kèm một dòng báo. Đổi cỡ chữ hạ trước hạn mức để bộ nhớ không vọt lên trong một khung hình. Ảnh từ 6 triệu điểm ảnh hoặc cao hơn bốn pane không vẽ.
- Test e2e: `one terminal never holds more than 64 MB or 256 pictures and its oldest is evicted first`; `sixteen panes together never hold more than 192 MB and the oldest picture of the app is evicted first`; `a picture over 6 million pixels is not drawn and the tab says so`; `a flood of 400 tiny pictures leaves at most 256 in the addon and shows a notice for the surplus`; `a font zoom does not let the addon hold more than the budget in the frame after the zoom`; `a tab hidden while the font is zoomed in does not let its addon pass 192 MiB when it is shown`; `pasted and program pictures share one age order and the oldest is evicted in the terminal and in the app`

**J5. Nối lại: ảnh không giữ**

- Khi: Tải lại trang hoặc nối lại tab của host
- Kết quả: Chỗ ảnh cũ chỉ còn một dòng "\[ảnh: không giữ lại khi nối lại\]"; không có ảnh nào được giữ lại, kể cả ảnh dán.
- Test e2e: `a reload shows one line where pictures were and holds none`; `a reload after a paste draws no pasted picture`

**J6. Tắt ảnh**

- Khi: Tắt công tắc "Hiện ảnh trong terminal" trong Cài đặt
- Kết quả: Không giải mã ảnh nào nữa; ảnh đang giữ được giải phóng và bật lại không khôi phục gì. Chỗ ảnh chỉ có dòng "\[ảnh: đang tắt\]". Dán ảnh chỉ gõ đường dẫn.
- Test e2e: `with the setting off a picture draws nothing and says it is off`; `with the setting off a paste draws nothing and types the path`

<!-- flows:end -->

## Giới hạn

- Phiên không tự khôi phục khi host khởi động lại (không lưu vào SQLite).
- Ring buffer giữ 4 MB cuối cùng; nếu output lớn hơn thì mất phần đầu.
- Chương trình in nhanh hơn terminal đọc, quá 16 MB đang chờ, thì phần cũ nhất bị bỏ qua và app nói bỏ bao nhiêu (FR-TH3). Chương trình không bị bắt chờ trang: cửa sổ ẩn, chậm hay treo không làm nó chậm lại. Khi nó in nhanh hơn chính host nhận kịp (thường là output nhiều màu), nó chạy theo tốc độ của host (FR-TH3).
- Windows ConPTY có hành vi khác (ống giữ mở sau exit), cần thăm dò.
- Khôi phục phiên Claude chỉ hoạt động với `--resume <sessionId>`, không tự làm.

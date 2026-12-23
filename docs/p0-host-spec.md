# P0 – ikeTerm Host: đặc tả chi tiết

Ngày: 2026-12-02. Trạng thái: **đặc tả để duyệt, chưa có mã**. Căn cứ: `docs/product-goal-v2-discovery.md` (mục 4 và 6) và code hiện tại. Mọi gói việc W0 đến W10 bên dưới là một ticket Linear.

## 1. Mục tiêu và ngoài phạm vi

**Mục tiêu.** Agent (và mọi tab terminal) tiếp tục chạy khi cửa sổ ikeTerm đóng hoặc tải lại. Mở lại, app gắn vào đúng phiên, thấy trạng thái thực tế và phần đầu ra đã bỏ lỡ. Mọi sự kiện vòng đời ghi vào một nhật ký bền.

**Tiêu chí thoát (nguồn v2.0).** Giao task cho agent, đóng Desktop, agent chạy tiếp, mở lại Desktop xem được đầy đủ trạng thái, log, phiên và kết quả.

**Ngoài phạm vi P0:** remote host, bot, đa agent, orchestrator, workflow engine riêng, SDK plugin, dịch vụ hệ điều hành (LaunchAgent, Windows Service, systemd), giữ phiên qua reboot, SQLite.

## 2. Thuật ngữ

- **Host**: tiến trình `iketerm --host`, không có webview, sở hữu PTY, child và vòng đệm đầu ra.
- **Desktop**: tiến trình ikeTerm có cửa sổ. Là máy khách của host.
- **Phiên (session)**: một PTY cùng child của nó. `id` là id tab hiện có (chuỗi ổn định).
- **seq**: số thứ tự byte đầu ra của một phiên, tăng đơn điệu từ 0.
- **Desired state / observed state**: điều ta muốn (`running`, `stopped`) và điều đã xác nhận (`starting`, `running`, `exited`, `unknown`).

## 3. Hiện trạng cần thay đổi (đã kiểm trong code)

- `pty.rs`: `PtyState(Mutex<HashMap<String, Session>>)` nằm trong tiến trình Tauri; `Session { master, writer, child }` (portable-pty 0.9).
- Đầu ra: thread đọc PTY, `take_utf8`, rồi `app.emit("pty-data:<id>", text)`. Kết thúc: `app.emit("pty-exit:<id>")`. Rust không giữ bộ đệm.
- `TerminalView.tsx`: `listen("pty-data:<id>")`, `invoke("pty_spawn" | "pty_write" | "pty_resize")`; khi gỡ component gọi `pty_kill`.
- `main.tsx`: `pty_kill_all` lúc khởi động trang (sau Cmd+R).
- Windows: ConPTY giữ ống đầu ra mở sau khi child thoát; `pty.rs` có thread thăm dò `try_wait`.
- `useQueuedPrompts.ts`: ghi nhận ⌘Q trên macOS bỏ qua sự kiện đóng cửa sổ.
- Trạng thái Claude: `agent_status` đọc `~/.claude/sessions/<pid>.json` theo pid, không đổi khi pid thuộc host.

## 4. Kiến trúc

```
Webview ──Tauri invoke/event──▶ Desktop (Rust) ──socket/pipe──▶ Host (Rust, không webview)
                                                                   ├─ session table + PTY + child
                                                                   ├─ ring buffer mỗi phiên (4 MB)
                                                                   └─ event log JSONL
```

- Một file chạy, hai chế độ: `iketerm` (Desktop) và `iketerm --host` (Host). Không thêm artifact cho trình cập nhật. Tiền lệ: `--keep-primary-hook`.
- Webview **không** nối socket. Desktop giữ kết nối, chuyển lệnh và đẩy đầu ra thành sự kiện Tauri như hiện nay (`pty-data:<id>`), nên CSP và capabilities không đổi.
- Mỗi thư mục dữ liệu có đúng một host. Bản Dev (`~/.iketerm-dev`) và bản release (`~/.iketerm`) có host và socket riêng.

## 5. Giao thức host

### 5.1. Vận chuyển và xác thực

- macOS, Linux: Unix domain socket `<dữ liệu>/host.sock`, quyền `0600`. Windows: named pipe `\\.\pipe\iketerm-host-<hash của thư mục dữ liệu và tên người dùng>`.
- Token 16 byte ngẫu nhiên, ghi `<dữ liệu>/host.json` (`{ "proto", "pid", "token", "startedAt", "version" }`, quyền `0600`). Lệnh đầu tiên bắt buộc là `hello` kèm token; sai token đóng kết nối ngay.
- Chỉ chấp nhận cùng người dùng hệ điều hành. Không mở cổng TCP.

### 5.2. Khung dữ liệu

Mỗi khung: 4 byte độ dài (big endian) + JSON UTF-8. Tối đa 1 MiB một khung (đầu ra lớn chia nhiều khung).

```json
{ "t": "req", "id": 7, "cmd": "spawn", "args": { … } }
{ "t": "res", "id": 7, "ok": true, "data": { … } }
{ "t": "res", "id": 7, "ok": false, "error": { "code": "not_found", "message": "…" } }
{ "t": "evt", "type": "output", "session": "tab-1", "seq": 4096, "text": "…" }
```

`id` do máy khách đặt, host trả đúng `id`. Mọi khung có `proto` ngầm định từ `hello`.

### 5.3. Lệnh

| Lệnh | Args | Kết quả | Ghi chú |
| --- | --- | --- | --- |
| `hello` | `{ proto, token, client: "desktop", version }` | `{ proto, hostVersion, pid, sessions: [SessionInfo] }` | `proto` không tương thích: lỗi `proto_mismatch`, kèm `hostProto`. |
| `spawn` | `{ session, cols, rows, argv, cwd, env, envRemove }` | `{ pid }` | `argv`, `cwd` đã được Desktop dựng xong (giữ nguyên logic `pty_spawn` hiện nay). Host bắt đầu từ môi trường của chính nó, có thể cũ hơn của Desktop, nên cái cần khác được nêu rõ: `env` được đặt, `envRemove` bị xoá. Phiên đã có và còn chạy: `exists`, không tạo lại. |
| `write` | `{ session, data }` | `{}` | Trả lời nghĩa là "đã nhận": mỗi phiên có một luồng ghi và một hàng chờ riêng, nên chương trình không đọc bàn phím không giữ các phiên khác (IKE-367). Đã có hơn 1 MiB đang chờ thì từ chối ngay. Chữ còn chờ bị bỏ khi phiên đã kết thúc, và trên macOS, Linux là ngay khi được yêu cầu dừng; lần ghi hỏng sau khi đã nhận không được báo lại cho chính nó, các lần sau bị từ chối. |
| `resize` | `{ session, cols, rows }` | `{}` | |
| `attach` | `{ session, sinceSeq, answersQueries }` | `{ fromSeq, truncated, nextSeq }` rồi luồng `output` | Phát lại từ `sinceSeq`; thiếu thì `truncated: true` và bắt đầu từ phần cũ nhất còn giữ. |
| `detach` | `{ session }` | `{}` | Ngừng đẩy đầu ra; phiên vẫn chạy. |
| `kill` | `{ session }` | `{}` | Đặt desired = `stopped`. Trả về ngay; observed đổi khi xác nhận. |
| `list` | `{}` | `{ sessions: [SessionInfo] }` | |
| `events.tail` | `{ sinceSeq, limit }` | `{ events: [...] }` | Đọc nhật ký sự kiện. |
| `shutdown` | `{ mode: "graceful" \| "kill" }` | `{}` | `graceful`: dừng nhận phiên mới, đợi hoặc dừng phiên theo `mode`. |

`SessionInfo`: `{ session, pid, desired, observed, startedAt, exitedAt, exitCode, cols, rows, nextSeq, bufferBytes, argv0 }`.

### 5.4. Sự kiện đẩy về máy khách

- `output { session, seq, end, text }`: chỉ cho phiên đã `attach`. `seq` là chỗ đoạn này bắt đầu trong đầu ra của phiên, `end` là chỗ nó kết thúc. Máy khách giữ `end` làm điểm nối lại, vì văn bản của phần phát lại có thể ngắn hơn `end - seq` (các câu hỏi của terminal đã được bỏ khỏi đó).
- `exit { session, code, signal }`: phiên kết thúc (observed = `exited`).
- `state { session, desired, observed }`: đổi trạng thái.
- `host { state: "stopping" }`: host sắp thoát. (Trường là `state`, không phải `type`, vì `type` là khoá phân loại sự kiện.)

### 5.5. Mã lỗi

`bad_token`, `proto_mismatch`, `not_found`, `exists`, `invalid_args`, `spawn_failed`, `host_stopping`, `internal`. Lỗi luôn có `message` đọc được và không chứa bí mật.

### 5.6. Phiên bản

`proto` là số nguyên, bắt đầu 1. Thêm trường tuỳ chọn không đổi `proto`. Đổi nghĩa lệnh hay bỏ trường thì tăng `proto`. Hợp đồng kiểu nằm ở một module dùng chung `host_proto` cho host, Desktop và test.

## 6. Máy trạng thái của phiên

Observed: `starting → running → exited`; `unknown` khi host vừa khởi động lại chưa đối chiếu được.

| Từ | Sự kiện | Đến | Ghi sự kiện |
| --- | --- | --- | --- |
| (không có) | `spawn` ok | `starting` | `session.spawned` |
| `starting` | child có pid | `running` | `session.running` |
| `running` | `kill` | `running`, desired = `stopped` | `session.stop_requested` |
| `running` | child thoát | `exited` | `session.exited` |
| `running` | host khởi động lại, pid còn sống | `unknown` rồi `running` | `state.reconciled` |
| `running` | host khởi động lại, pid chết | `exited` (code `null`) | `state.reconciled` |

Quy tắc: **không coi là đã dừng cho tới khi xác nhận child đã thoát** (`try_wait`). Dừng: Unix gửi SIGHUP (như đóng terminal; shell tương tác bỏ qua SIGTERM) rồi SIGKILL sau một khoảng ngắn (do `portable-pty` làm), Windows `TerminateProcess`. Quá 5 giây vẫn chưa thoát thì giữ observed = `running` và ghi `session.stop_failed`.

## 7. Vòng đệm đầu ra

- Mỗi phiên một vòng đệm byte, mặc định **4 MB**. `seq` đếm byte UTF-8 đã phát từ lúc spawn; `nextSeq` là seq của byte kế tiếp.
- Ranh giới UTF-8: chỉ đẩy ra phần đã trọn ký tự (như `take_utf8` hiện nay), nên `seq` luôn rơi vào ranh giới ký tự khi phát lại.
- `attach(sinceSeq)`: nếu `sinceSeq` nhỏ hơn byte cũ nhất còn giữ thì `truncated: true`, phát từ byte cũ nhất (lùi tới ranh giới ký tự đầu tiên hợp lệ). Desktop báo "đã cắt phần đầu" và xterm hiển thị phần còn lại.
- Phát lại không được trùng hay mất: Desktop nhớ `nextSeq` đã nhận mỗi phiên; gắn lại dùng đúng giá trị đó. Đầu ra mới trong lúc phát lại xếp hàng theo seq.
- Phiên đã thoát: giữ vòng đệm tới khi Desktop đóng tab hoặc quá 24 giờ, để vẫn xem được kết quả.
- Đầu ra **không** ghi vào event log (tránh lưu bí mật).

## 8. Nhật ký sự kiện

- Thư mục `<dữ liệu>/events/`, một file `YYYY-MM-DD.jsonl` theo giờ địa phương; mỗi dòng một sự kiện, chỉ thêm vào cuối.
- Dòng: `{ "v": 1, "seq": 1234, "ts": "2026-12-02T09:00:00.123Z", "host": "<pid>", "session": "tab-1"|null, "type": "session.spawned", "data": { … } }`. `seq` là số thứ tự toàn cục của nhật ký, nối tiếp qua các lần khởi động (đọc dòng cuối khi mở).
- Loại sự kiện P0: `host.started`, `host.stopping`, `host.stopped`, `client.attached`, `client.detached`, `session.spawned`, `session.running`, `session.stop_requested`, `session.stop_failed`, `session.exited`, `state.reconciled`, `agent.status` (đổi trạng thái Claude: `idle`, `busy`, `waiting`).
- Không ghi: nội dung terminal, biến môi trường, đối số lệnh đầy đủ (chỉ `argv0`), token, đường dẫn tới secret.
- Độ bền: ghi một dòng bằng một `write` có xuống dòng cuối; `fsync` khi `host.stopping` và mỗi 1 giây. Dòng cuối bị cụt do sập máy thì bị bỏ qua khi đọc (kiểm JSON hợp lệ), không làm hỏng file.
- Giữ **30 ngày**: lúc khởi động và mỗi 24 giờ xoá file cũ hơn 30 ngày.
- Chỉ host ghi. Desktop đọc qua `events.tail`.

## 9. Vòng đời host

### 9.1. Tìm hoặc khởi động

1. Desktop đọc `host.json`, thử kết nối và `hello`.
2. Không được (không có file, socket chết, `bad_token`): coi là host chưa chạy hoặc cũ; xoá `host.json` và socket mồ côi nếu pid không sống.
3. Mở host mới tách khỏi Desktop, đợi tối đa 10 giây có `hello` thành công.
4. Đảm bảo một host duy nhất: host lấy **khoá độc quyền** trên `<dữ liệu>/host.lock` (khoá tệp của hệ điều hành) trước khi bind socket; không lấy được thì thoát.

### 9.2. Tách tiến trình theo hệ điều hành

- macOS, Linux: `setsid` (tiến trình mới là trưởng phiên); đóng stdin, chuyển stdout và stderr vào `<dữ liệu>/host.log` (xoay vòng 5 MB).
- Windows: `DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_BREAKAWAY_FROM_JOB`; nếu hệ thống từ chối breakaway thì thử lại không có cờ đó. **Đã kiểm ở W0, xem mục 17.**

### 9.3. Tự thoát

Host thoát khi không còn phiên `running` **và** không còn Desktop nào gắn trong **10 phút**. Ghi `host.stopping` rồi `host.stopped`, xoá `host.json` và socket.

### 9.4. Khởi động lại sau sập

Host chết đột ngột: lần mở Desktop sau thấy socket chết, dọn, mở host mới. Host mới **không** nhận lại các child cũ (không thể gắn lại PTY của tiến trình đã mất chủ). Các phiên cũ thành `exited` (code `null`), ghi `state.reconciled`. Desktop khôi phục phiên Claude bằng `--resume` như hiện nay. Phần này **không mất dữ liệu logic** nhưng mất tiến trình đang chạy; ghi rõ trong tiêu chí.

### 9.5. Nâng cấp

- `hello` trả `hostVersion` và `proto`. Cùng `proto`: dùng tiếp host cũ.
- Khác `proto` mà còn phiên đang chạy: Desktop hỏi người dùng "Giữ host cũ tới khi phiên xong" (Desktop mới chạy ở chế độ tương thích hẹp: chỉ xem và dừng) hoặc "Dừng hết và dùng bản mới". Không tự giết.
- Cập nhật app (`downloadAndInstall` rồi `relaunch`) trong lúc còn phiên: dùng lại hộp hỏi ở mục 10.3.

## 10. Thay đổi phía Desktop và giao diện

### 10.1. Lớp Tauri

- `pty_spawn`, `pty_write`, `pty_resize`, `pty_kill` giữ nguyên tên và tham số, đổi thân thành lời gọi host. `pty_spawn` vẫn dựng `argv`, `cwd`, `env`, tài khoản, cờ Claude như hiện nay (logic ở Desktop), rồi gửi `spawn` cho host.
- Thêm `pty_attach(id, sinceSeq)` và `pty_detach(id)`; đầu ra phát lại và mới đều đi qua sự kiện `pty-data:<id>` quen thuộc, kèm seq.
- `pty_kill_all` bỏ. Thay bằng "gắn lại phiên đã có" lúc khởi động trang.

### 10.2. Frontend (`TerminalView`, `main.tsx`)

- Id tab ổn định qua tải lại (đã có trong `session.json`).
- Khi gắn component: `pty_spawn` (nếu host báo `exists` thì chỉ `attach`). Nhớ `nextSeq` theo id trong bộ nhớ trang; trang mới (sau tải lại) đọc `list` để biết `nextSeq` của host và bắt đầu từ vòng đệm.
- Gỡ component **do đóng tab**: `pty_kill`. Gỡ component do **đổi chế độ xem** (lưới, Agents): `pty_detach`, không kill. Cần phân biệt rõ hai trường hợp; hiện cả hai đi qua cùng một cleanup.
- Tải lại cửa sổ: không giết; trang mới gắn lại bằng id tab.
- `truncated`: hiện dòng nhắc nhỏ "đã cắt phần đầu".

### 10.3. Đóng app khi còn phiên (quyết định: luôn hỏi)

- Thay mục `quit` có sẵn của menu bằng mục tuỳ biến, và chặn `RunEvent::ExitRequested` (`api.prevent_exit()`), vì ⌘Q macOS không đi qua sự kiện đóng cửa sổ (ghi chú `useQueuedPrompts.ts`).
- Còn phiên `running`: hộp hỏi **"Giữ chạy nền"** hoặc **"Dừng tất cả"** hoặc "Hủy", có ô "Nhớ lựa chọn này" (lưu trong cấu hình, đổi lại được ở Cài đặt › Agent).
- Không còn phiên: thoát luôn, host tự thoát theo 9.3.
- Đóng cửa sổ bằng nút đỏ: cùng hộp hỏi (macOS vẫn là thoát app hiện nay).

### 10.4. Trạng thái hiển thị

- Thẻ tab và bảng Agents hiện observed state thật. Khi người dùng dừng: hiện "đang dừng…" (desired = `stopped`, observed = `running`) cho tới khi xác nhận.
- Mất kết nối tới host: biểu ngữ "Mất kết nối tới host", thử nối lại; không giả định phiên đã chết.

### 10.5. Bản Dev và release

Host theo thư mục dữ liệu, nên hai bản không dùng chung. Cổng điều khiển Dev (`bridge.rs`) không đổi.

## 11. Bảo mật

- Socket và `host.json` quyền `0600`; named pipe ACL chỉ người dùng hiện tại.
- Token ngẫu nhiên từ nguồn của hệ điều hành; so sánh hằng thời gian.
- Host chỉ làm việc với phiên do chính nó tạo; `spawn` nhận `argv` dạng mảng, không đi qua shell.
- Log và sự kiện không chứa bí mật; lỗi trả về không kèm biến môi trường.
- Không cổng mạng; không tải dữ liệu từ ngoài.

## 12. Các chế độ lỗi

| Lỗi | Hành vi |
| --- | --- |
| Socket bị xoá khi host còn chạy | Host phát hiện (kiểm định kỳ) và bind lại; Desktop nối lại. |
| `host.json` thiếu hay hỏng | Coi như chưa có host; dọn rồi mở mới. Nếu host cũ còn chạy giữ khoá, host mới thoát; Desktop nối vào host cũ qua socket mặc định. |
| Hai Desktop cùng mở | Cho phép; mỗi nơi `attach` riêng, đầu ra tới cả hai; `write` từ cả hai hợp lệ. (Dev và release không chung host.) |
| Đĩa đầy | Ghi nhật ký lỗi vào `host.log`, bỏ sự kiện mới, phiên vẫn chạy; báo một lần ở Desktop. |
| Child bị giết ngoài ý muốn | Observed đổi `exited` với code từ `wait`, ghi `session.exited`. |
| Cổng nhận vượt 1 MiB | Chia khung ở phía gửi; khung quá lớn bị từ chối `invalid_args`. |

## 13. Kiểm thử và CI

Mọi tầng chạy trên macOS, Windows, Linux (CI hiện có ba job).

1. **Giao thức** (`host_proto`): mã hoá, giải mã, khung cắt vụn, `proto_mismatch`, token sai.
2. **Vòng đệm**: ghi vượt giới hạn, ranh giới UTF-8, `attach` với `sinceSeq` cũ hơn phần còn giữ, không trùng không mất.
3. **Nhật ký**: ghi, đọc lại, dòng cuối cụt, xoay ngày, xoá file quá 30 ngày, `seq` nối tiếp qua khởi động.
4. **Máy trạng thái và đối chiếu**: `kill` chỉ thành `exited` khi xác nhận; pid chết lúc khởi động.
5. **Tích hợp host thật, tiến trình giả** (`sleep` hoặc `cmd /c` in số đều đặn, không dùng Claude): dựng host, tạo phiên, ngắt máy khách, gắn lại với `sinceSeq`, kiểm đầu ra liên tục; kiểm host sống sau khi máy khách (tiến trình cha) thoát.
6. **Playwright (mock)**: gắn lại phiên sau tải lại, hộp hỏi khi thoát, biểu ngữ mất kết nối, dòng "đã cắt phần đầu".
7. **Bản Dev thật trên macOS** qua cổng điều khiển: đóng và mở lại cửa sổ với agent chạy.
8. **Claude thật**: đúng **một** test có tên, mô hình haiku, tài khoản hệ thống (nhớ: không đăng nhập lại được tài khoản). Chạy tay, không đưa vào CI.

## 14. Tiêu chí chấp nhận P0

| # | Tiêu chí | Gói việc |
| --- | --- | --- |
| AC1 | Giao việc cho agent trong một tab, đóng hẳn Desktop: host và agent vẫn chạy (kiểm bằng tiến trình, và agent vẫn ghi file). | W2, W4, W5, W6 |
| AC2 | Mở lại Desktop: thấy đúng phiên, trạng thái thật, phần đầu ra đã bỏ lỡ, kết quả. | W5, W6 |
| AC3 | Hủy phiên: desired = `stopped` ngay, observed chỉ thành `exited` sau khi xác nhận. | W2, W8 |
| AC4 | Giết host bằng tay: lần mở sau phát hiện, ghi sự kiện, khôi phục phiên Claude bằng `--resume`. | W4, W8 |
| AC5 | Nhật ký đọc lại được toàn bộ vòng đời, không có nội dung terminal, giữ 30 ngày. | W3 |
| AC6 | CI xanh trên ba hệ điều hành, gồm tích hợp host thật. | W0, W9 |
| AC7 | ⌘Q khi còn phiên: hiện hộp hỏi; lựa chọn được nhớ nếu chọn. | W7 |
| AC8 | Dữ liệu cũ (`session.json`) vẫn mở được, không mất tab. | W10 |

## 15. Gói việc (mỗi gói là một ticket Linear)

Thứ tự theo lát cắt dọc, kiểm rủi ro lớn trước.

| Gói | Tên | Phụ thuộc | Cỡ | Nội dung | Xong khi |
| --- | --- | --- | --- | --- | --- |
| W0 | Spike: host tách tiến trình sống sau khi app thoát (3 hệ) | none | M | Chứng minh bằng một chương trình nhỏ trên CI ba hệ: tiến trình cha tạo con tách khỏi nó, cha thoát, con giữ PTY và vẫn chạy. Windows: job object và ConPTY. | Kết quả ghi lại; quyết định cách tách cho từng hệ. |
| W1 | `host_proto`: hợp đồng, khung, `hello`, token | W0 | M | Kiểu, mã hoá khung, phiên bản, lỗi, xác thực, test. | Test giao thức qua ở ba hệ. |
| W2 | Lõi host: bảng phiên, spawn, write, resize, kill, vòng đệm | W1 | L | Chuyển logic PTY hiện có sang host; reader thread; máy trạng thái; vòng đệm 4 MB. | Test vòng đệm và máy trạng thái; host chạy không đầu. |
| W3 | Nhật ký sự kiện JSONL | W1 | M | Ghi, đọc, xoay, giữ 30 ngày, `events.tail`. | Test nhật ký ba hệ. |
| W4 | Vòng đời host: khoá, tìm hoặc mở, tách tiến trình, tự thoát, dọn | W2, W3 | L | Đúng mục 9. | Mở và đóng Desktop không kéo host chết; host đơn nhất. |
| W5 | Máy khách Desktop và lớp Tauri | W4 | L | `pty_*` thành proxy, `pty_attach`, `pty_detach`, đẩy sự kiện `pty-data`, nối lại. | Terminal chạy qua host trong Dev. |
| W6 | Frontend: gắn lại, tách khỏi kill | W5 | L | Id ổn định, phân biệt đóng tab và detach, tải lại không giết, phát lại, `truncated`. | AC1 và AC2 trên Dev. |
| W7 | Luồng đóng app: hộp hỏi, nhớ lựa chọn | W5 | M | Mục `quit` tuỳ biến, `ExitRequested`, cài đặt. | AC7. |
| W8 | Đối chiếu và phục hồi, trạng thái hiển thị | W4, W6 | M | Phát hiện host chết, `--resume`, "đang dừng…", biểu ngữ mất kết nối. | AC3 và AC4. |
| W9 | Bộ kiểm thử CI ba hệ và e2e | W5 | L | Tích hợp host thật với tiến trình giả; Playwright; kiểm Dev thật. | AC6. |
| W10 | Di trú dữ liệu, tài liệu, sẵn sàng phát hành | W6, W8 | S | Đọc `session.json` cũ, HANDOFF, đường cập nhật và tương thích `proto`. | AC8; bản phát hành thử. |

Ước lượng tương đối (S nhỏ, M vừa, L lớn); chưa quy ra ngày. Có thể làm song song W1 với W0 sau khi W0 chọn cách tách, W2 với W3, và W7 với W6.

## 16. Rủi ro

- **Windows:** W0 đã chứng minh host tách tiến trình sống sau khi app thoát, kể cả khi app nằm trong job kill-on-close có cho breakaway (mục 17). Còn một trường hợp chưa kiểm và không tái tạo được trên CI: app nằm trong job kill-on-close **không** cho breakaway; khi đó host chết theo app. Ghi nhận là giới hạn đã biết; Desktop sẽ phát hiện host mất và khôi phục bằng `--resume`.
- **Tách "đóng tab" và "đổi chế độ xem":** cleanup hiện chung một đường; sai là mất terminal hoặc rò tiến trình. Phủ bằng e2e.
- **Phát lại đầu ra:** lệch seq làm xterm hiển thị sai (đặc biệt chuỗi điều khiển bị cắt giữa chừng). Giảm bằng ranh giới ký tự và, nếu cần, gửi tín hiệu vẽ lại (`SIGWINCH` qua `resize`).
- **Hai bản host khi cập nhật:** xử lý bằng `proto` và hộp hỏi; không tự giết.
- **Phạm vi phình:** giữ P0 ở một host cục bộ, không mạng, không dịch vụ hệ điều hành.
- **Tài khoản Claude không đăng nhập lại được:** chỉ chạy một test Claude thật có tên mỗi lần.

## 17. Kết quả W0 (IKE-87, 2026-12-02)

Spike: `spikes/host-detach/`, workflow `.github/workflows/host-spike.yml` (chạy tay hoặc khi spike đổi). Chương trình: tiến trình cha mở host tách khỏi nó, host mở PTY chạy lệnh in số đều đặn và ghi ra file, cha thoát, rồi một bước kiểm tra xác nhận host và con PTY còn sống và đầu ra vẫn tăng.

| Hệ điều hành | Cách tách | Kết quả |
| --- | --- | --- |
| macOS | `setsid` trong `pre_exec` | Đạt |
| Linux (ubuntu) | `setsid` trong `pre_exec` | Đạt |
| Windows, trường hợp thường | `DETACHED_PROCESS \| CREATE_NEW_PROCESS_GROUP`; runner từ chối breakaway nên chạy không có cờ đó | Đạt: host và con còn sống, đầu ra tăng |
| Windows, cha nằm trong job kill-on-close (cho breakaway) | thêm `CREATE_BREAKAWAY_FROM_JOB` | Đạt: host thoát khỏi job nên không bị giết khi cha thoát |

**Phát hiện cần đưa vào W2 (lõi host):**
- **ConPTY chặn đầu ra tới khi có ai trả lời truy vấn vị trí con trỏ `ESC [ 6 n`.** Lần chạy Windows đầu tiên, host sống nhưng đầu ra dừng ở đúng 4 byte (độ dài truy vấn này). Trong app, xterm.js trả lời; host chạy không cửa sổ phải tự trả lời (`ESC [ 1 ; 1 R`) cho tới khi có Desktop gắn vào. Cần quy tắc tránh trả lời hai lần: host chỉ trả lời khi phiên không có máy khách đang gắn.
- Tách tiến trình trên Windows chạy được cả khi breakaway bị từ chối, miễn là job không kill-on-close.

**Quyết định:** giữ nguyên phạm vi P0 trên cả ba hệ điều hành; không phải hạ Windows. Mục 16 đã cập nhật.

## 18. Kết quả W1 (IKE-88, 2026-12-02)

Mã: `src-tauri/src/host_proto/` (`msg.rs` thông điệp, `frame.rs` khung và chia đầu ra, `auth.rs` token, `host.json`, kiểm `hello`; `tests.rs` 12 test). Không có socket hay tiến trình: chỉ phần hai bên phải thống nhất, để host (W2), Desktop (W5) và test dùng chung một định nghĩa.

Điểm đã chốt khi viết:
- Tên trường trong dữ liệu là camelCase (`sinceSeq`, `envRemove`, `startedAt`, `hostProto`), tên lệnh và loại sự kiện là snake_case hoặc có dấu chấm (`events.tail`). `args` luôn có mặt, `{}` khi lệnh không có đối số.
- Một khung tối đa 1 MiB JSON, từ chối theo độ dài ở phần đầu (không giữ thân). Đầu ra chia thành sự kiện tối đa 128 KiB văn bản, đủ cho trường hợp xấu nhất khi mọi byte là ký tự điều khiển (JSON viết thành 6 byte).
- `hello` kiểm token trước giao thức: người lạ sai token không biết gì về giao thức; người quen sai phiên bản nhận `proto_mismatch` kèm `hostProto`. So sánh token theo thời gian không phụ thuộc nội dung.
- `host.json` ghi qua tệp tạm rồi đổi tên (người đọc không thấy nửa tệp), quyền `0600` trên Unix; trên Windows theo quyền của thư mục dữ liệu trong hồ sơ người dùng.

## 19. Kết quả W2 (IKE-89, 2026-12-02)

Mã: `src-tauri/src/host/` (`ring.rs` vòng đệm, `replay.rs` xử lý câu hỏi của terminal, `session.rs` một phiên, `mod.rs` bảng phiên và API, `time.rs`, `tests.rs`). Chưa có socket: gọi trực tiếp `Host`, máy khách là kênh (`mpsc`), `Observer` là chỗ nối nhật ký sự kiện (W3) và truyền tải (W4, W5). 16 test dùng PTY thật, chạy trên ba hệ.

Đã làm đúng đặc tả: spawn, write, resize, kill, list, attach và detach; máy trạng thái desired/observed (chỉ `exited` sau khi xác nhận tiến trình đã thoát và đầu ra cuối đã đọc); vòng đệm 4 MB có `seq` và cắt ở ranh giới ký tự; `exists` cho phiên đang chạy, phiên đã kết thúc được thay thế; lỗi có mã.

Hai điều mới so với đặc tả, cần ghi lại:
- **Phát lại không được chứa câu hỏi của terminal.** Chương trình hỏi terminal (vị trí con trỏ, thuộc tính thiết bị, màu nền...) và nhận câu trả lời như phím gõ. Phát lại đầu ra cũ cho một cửa sổ mới sẽ làm xterm.js trả lời lại những câu hỏi cũ và gõ ký tự lạ vào chương trình. `strip_queries` bỏ các câu hỏi đó khỏi phần phát lại (đầu ra trực tiếp giữ nguyên). Giới hạn: câu hỏi bị cắt đúng ở ranh giới 128 KiB của phát lại thì không nhận ra.
- **Quy tắc trả lời `ESC[6n`** đã làm và có test: host chỉ trả lời (`ESC[1;1R`) khi phiên không có máy khách nào gắn vào; trên Windows nếu thiếu thì phiên đứng ở dòng đầu.

Giới hạn đã biết: nếu chương trình con để lại tiến trình khác còn giữ terminal mở, luồng đọc còn sống tới khi tiến trình đó thoát; việc ghi nhận `exited` vẫn xảy ra sau tối đa 2,5 giây. Sự kiện `exit` và `state` hiện chỉ gửi cho máy khách đã gắn vào phiên; W5 sẽ phát cho mọi kết nối.

## 20. Quyết định và kết quả W3 (IKE-90, 2026-12-02)

Quyết định của người dùng trước khi làm:
- File chia theo **ngày giờ địa phương** (`YYYY-MM-DD.jsonl`); dấu thời gian `ts` trong dòng vẫn là UTC. Dùng `chrono` (đã có trong cây phụ thuộc).
- `fsync` **mỗi giây và khi host dừng**.
- Ghi **cả `cwd` và `agent.status`** (không ghi dòng lệnh đầy đủ, chỉ `argv0`).
- Giữ **30 ngày** và thêm **trần 200 MB** cho thư mục (quá trần thì xoá file cũ nhất, giữ file của hôm nay).

Mã: `src-tauri/src/host/eventlog.rs` (`EventLog`, cũng là `Observer` nên cắm thẳng vào `Host`), `agentwatch.rs` (`AgentWatcher`, `spawn_watch`); `agents::status_in` tách khỏi `agent_status` để host (không có `AppHandle`) hỏi cùng một câu. 10 test mới.

Hành vi đã chốt khi viết:
- Một dòng một lần `write`, nên sập máy để lại tối đa một dòng cụt ở cuối; khi mở lại, dòng cụt được thêm xuống dòng để sự kiện sau không dính vào, và khi đọc dòng cụt bị bỏ qua. `seq` nối tiếp từ dòng hợp lệ cuối cùng.
- `tail(since, limit)` đọc từ file mới nhất lùi lại và dừng ở file đầu tiên chạm tới `since`, nên không đọc cả 200 MB.
- Dọn file khi mở và mỗi khi đổi ngày. Lỗi ghi (đĩa đầy) không làm host dừng: đếm số sự kiện mất (`lost`) và báo một lần ra `host.log`.
- `agent.status` ghi một lần mỗi khi trạng thái đổi (kèm `waitingFor` và id phiên Claude), bỏ qua phiên không có file trạng thái của Claude Code, và quên phiên đã thoát để lần chạy sau cùng id được ghi lại.
- `host.started`, `host.stopping`, `host.stopped` có từ W4; `state.reconciled` thêm ở W8.

Sửa sau khi CI Windows báo lỗi ở W2 (2026-12-02): trên Windows, đoạn đầu của đầu ra có câu hỏi `ESC[6n` bị bỏ khỏi phần phát lại, nên độ dài văn bản không còn bằng độ dài byte; hai test dùng độ dài văn bản làm vị trí tiếp theo đã sai. Sửa gốc ở hợp đồng: sự kiện `output` có thêm `end`; máy khách (và test) dùng `end` làm vị trí tiếp theo.

## 21. Quyết định và kết quả W4 (IKE-91, 2026-12-02)

Quyết định của người dùng trước khi làm:
- Kênh nối cục bộ: thư viện **`interprocess`** (Unix socket trên macOS và Linux, named pipe trên Windows), không dùng TCP.
- Host tự thoát sau **10 phút** không còn phiên chạy và không còn client nối vào.
- Đường cũ (PTY trong app) **giữ làm dự phòng có công tắc**: cài đặt "Chạy terminal qua host (thử nghiệm)", mặc định tắt ở release, bật ở Dev. Việc này làm ở W5 và W6; khi người dùng duyệt P0 mới bật mặc định ở release và bỏ đường cũ.

Mã: `src-tauri/src/host/` gồm `transport.rs` (tên socket hoặc pipe), `server.rs` (một kết nối: `hello`, các lệnh, đẩy sự kiện), `lifecycle.rs` (khoá, nghe, tự thoát, `shutdown`, `run_cli`), `client.rs` (`HostClient`, `ensure_host`), `detach.rs` (tách tiến trình, đã kiểm ở W0). `iketerm --host --data-dir <thư mục>` chạy host (qua `cli()` đã có cho hook). 14 test mới, trong đó 3 test tiến trình thật (`tests/host_process.rs`) dùng chính file chạy `iketerm`.

Đã chốt khi viết:
- **Một host mỗi thư mục dữ liệu**, chứng minh bằng khoá tệp `host.lock` (std `File::try_lock`): host thứ hai thoát với mã 3 (không phải lỗi với người khởi động). Khoá còn là bằng chứng để dọn `host.json` và socket mồ côi của host đã chết.
- Thứ tự ghi: nghe xong mới ghi `host.json`, nên client không thấy thông tin của một host chưa nghe.
- `attach`: trả lời trước, rồi mới phát lại và các sự kiện sau (đã sắp xếp đúng thứ tự). Gắn lại cùng một phiên từ một client thay thế đăng ký cũ, không nhân đôi sự kiện.
- `shutdown`: `graceful` từ chối phiên mới (`host_stopping`) và kết thúc khi phiên cuối xong; `kill` dừng mọi phiên rồi kết thúc. Cả hai phát `host stopping` tới mọi client trước khi dừng.
- Hai Desktop khởi động cùng lúc cho kết quả một host (test với ba luồng).
- Host bị `kill -9`: lần `ensure_host` kế tiếp dọn và mở host mới.
- Tiến trình do `ensure_host` mở được thu dọn bằng một luồng chờ, để khi host thoát nó không thành zombie của Desktop.

Điểm khác đặc tả:
- Quyền socket: `interprocess` đặt quyền lúc bind bằng `fchmod`, macOS từ chối trên socket, nên quyền `0600` đặt theo đường dẫn ngay sau khi bind (token là lớp khoá thứ hai).
- Windows: pipe dùng tên theo băm của thư mục dữ liệu và quyền mặc định của pipe; chỉ token chắn người lạ. Chưa đặt ACL riêng (ghi nhận, làm khi cần).
- Giới hạn: một kết nối không gửi `hello` giữ một luồng cho tới khi phía kia đóng (pipe là của chính người dùng).

Sửa sau khi CI Windows chạy W4 (2026-12-02): `attach` có thêm `answersQueries` (mặc định `true`). Host chỉ tự trả lời câu hỏi `ESC[6n` của ConPTY khi **không có client nào gắn vào có terminal biết trả lời**. Client chỉ quan sát (không có terminal, như công cụ hay test) đặt `false`, nếu không phiên Windows đứng ở dòng đầu vì host im lặng chờ một terminal không bao giờ trả lời. Desktop (xterm.js) dùng giá trị mặc định.

## 22. Quyết định và kết quả W5 (IKE-92, 2026-12-02)

Quyết định của người dùng trước khi làm:
- Công tắc "Chạy terminal qua host (thử nghiệm)" có hiệu lực **sau khi khởi động lại app**.
- Công tắc bật mà host không khởi động được: **rơi về PTY trong app** và báo một dòng (kèm lý do).
- Host chết giữa chừng: **hiện biểu ngữ, người dùng bấm Khôi phục** (`--resume`). Biểu ngữ và nút làm ở W8; W5 chỉ phát sự kiện `host-lost`.
  - Từ IKE-173 (2026-12-06): biểu ngữ tự khôi phục sau 1 giây; khôi phục hỏng thì thử lại sau 2, 4… tối đa 30 giây. Host lại chết trong vòng 60 giây sau một lần tự khôi phục thì không tự làm nữa, chờ người dùng bấm Khôi phục. Host không khởi động được (`host-down`) vẫn chờ nút Thử lại.
  - Từ IKE-366 (2026-12-23, `docs/host-wait-spec.md`): host không khởi động được thì app tự thử lại ba lần (sau 1, 2, 4 giây) rồi mới chờ nút; host từ chối (khác giao thức, sai token) thì không tự thử. Cả lần khởi động có một hạn 30 giây, `host_status` trả lời khi khởi động xong, và sự kiện `host-down` không còn.
- Bản Dev mặc định bật, release mặc định tắt (`terminalsViaHost` trong `config.json`; không đặt thì theo loại app).

Mã: `src-tauri/src/pty_host.rs` (`LinkCore` nối với host và đẩy sự kiện về trang, `HostLink` trạng thái liên kết, lệnh `host_status`, `pty_attach`, `pty_detach`); `pty.rs` tách `build_launch` và `launch_env` (chung cho PTY trong app và host, có test cho phần môi trường); `pty_spawn`, `pty_write`, `pty_resize`, `pty_kill`, `pty_kill_all` đi qua host khi có; trang vẫn nghe `pty-data:<id>` và `pty-exit:<id>` như cũ, thêm `pty-state:<id>`, `host-lost`, `host-stopping`, `host-fallback`. Cài đặt có công tắc; thông báo một dòng khi rơi về cách cũ. Đã chạy thật trong bản Dev: app nối host, các phiên Claude và zsh chạy qua host, gõ lệnh qua `pty_write` làm bộ đếm đầu ra của host tăng.

Hành vi tạm thời, thay ở các gói sau (đã chủ ý, để bản Dev dùng hằng ngày không có tiến trình mồ côi):
- Khi app thoát, mọi phiên của host bị dừng (`on_exit`); W7 thay bằng hộp hỏi "Giữ chạy nền / Dừng tất cả".
- `pty_kill_all` lúc tải lại trang vẫn dừng hết phiên; W6 thay bằng gắn lại. Hiện `id` của tab không lưu qua lần mở lại app (`session.json` không có `id`), nên W6 phải lưu `id` để gắn lại đúng phiên.
- Gỡ component terminal vẫn gọi `pty_kill`; W6 tách đóng tab (kill) khỏi đổi chế độ xem (detach).

Spawn một `id` đang chạy thì chỉ gắn vào (cùng pid, phát lại từ đầu): đây là cơ sở cho việc tải lại trang không mất phiên.

## 23. Quyết định và kết quả W6 (IKE-93, 2026-12-02)

Quyết định của người dùng trước khi làm:
- Phiên đã kết thúc trong lúc app đóng: tab **hiện đầu ra cuối cùng kèm nút "Mở lại"** (mở lại chạy `--resume` với Claude).
- Phiên host đang chạy mà không tab đã lưu nào nhận: **tự mở thành tab mới**.

Mã:
- `session.json` lưu thêm `id` của tab (file cũ không có `id` vẫn đọc được, tab chạy như cũ). `useSessionStore` đọc `load_session` và `host_status` cùng lúc; tab có `id` khớp phiên của host thì gắn lại (`Tab.host = "live"`, hoặc `"ended"` nếu phiên đã thoát), không chạy lệnh mới.
- `SessionInfo` có thêm `argv` và `cwd` (mặc định rỗng khi đọc bản cũ) để tab mồ côi dựng lại được lệnh: lệnh là shell thì thành tab Shell, còn lại giữ nguyên `argv`.
- `TerminalView` nhận `host`: có thì gọi `pty_attach` (phát lại đầu ra, không `pty_spawn`), rồi `pty_resize` theo kích thước trang; phát lại bị cắt (`truncated`) thì báo một dòng "host chỉ giữ 4 MB".
- Tab đã kết thúc dùng `resumeCommand` ngay khi dựng lại, nên nút "Mở lại" chạy `claude --resume <session>`.
- Đóng tab vẫn gọi `pty_kill`; `pty_kill_all` lúc tải lại trang không làm gì khi chạy qua host. Component terminal luôn gắn cho mọi tab (đổi lưới/pane không gỡ), nên gỡ component chỉ xảy ra khi đóng tab hoặc mở lại.

Kiểm: 5 test e2e mới (gắn lại không spawn, phiên đã thoát + mở lại, phiên mồ côi thành tab, file cũ không có id, phát lại bị cắt), `session.check.ts` thêm ca `id`, `cargo test host` và clippy sạch.

## 24. Quyết định và kết quả W7 (IKE-94, 2026-12-02)

Quyết định của người dùng trước khi làm:
- Hộp thoát có **3 nút** (Hủy / Dừng tất cả / Giữ chạy nền), danh sách terminal đang chạy và ô "Nhớ lựa chọn này".
- Lựa chọn nhớ được lưu ở cài đặt **"Khi thoát app mà terminal còn chạy"** (Hỏi / Giữ chạy nền / Dừng tất cả; `quitAction` trong `config.json`, mặc định `ask`). Không còn phiên đang chạy thì thoát luôn, không hỏi.
- Chỉ áp dụng khi terminal chạy **qua host**; đường PTY trong app giữ hành vi cũ (thoát là dừng hết, không hỏi).

Mã: `RunEvent::ExitRequested { code: None }` (⌘Q, đóng cửa sổ cuối) gọi `pty_host::quit_step(quitAction, số phiên chạy)`: `Quit{keep}` thì cho thoát, `Ask` thì `prevent_exit` và phát `quit-requested` (id các phiên) tới trang. `QuitDialog` trả lời bằng lệnh `quit_app(keep)` (đặt cờ giữ rồi `app.exit(0)`, mang mã nên không hỏi lại); ô nhớ ghi `quitAction` qua `save_config` trước. `on_exit` chỉ dừng phiên khi không có cờ giữ; thay hành vi tạm của W5. Phiên được giữ thì host sống tiếp (tự thoát sau 10 phút khi không còn phiên), mở lại app gắn vào như W6.

Kiểm: test đơn vị `quit_step`, e2e hộp thoát (Hủy không thoát, Dừng tất cả, Giữ chạy nền + nhớ ghi `quitAction`) và công tắc Settings; clippy sạch. Chưa kiểm ⌘Q trong app Dev thật.

## 25. Quyết định và kết quả W8 (IKE-95, 2026-12-02)

Quyết định của người dùng trước khi làm:
- Host chết giữa chừng: **biểu ngữ + nút Khôi phục**, không tự chạy gì khi chưa bấm.
- Đang dừng: **nhãn "Đang dừng…" trên tab**; quá vài giây mà chưa thoát thì hiện "Chưa dừng được" kèm nút dừng cưỡng bức.
- Nhật ký: ghi thêm **`state.reconciled`** (các sự kiện `host.started`, `host.stopping`, `host.stopped` đã có từ W4).

Mã:
- Host: `EventLog::reconcile` đọc 20 000 sự kiện cuối; phiên có `session.spawned` mà không có `session.exited` hay `state.reconciled` sau đó là phiên chết cùng host trước, nên ghi `state.reconciled { was: "running", observed: "exited", reason: "host_restarted" }` rồi mới ghi `host.started` (có thêm `reconciled: <số phiên>`). Phiên cũ hơn 20 000 sự kiện bị bỏ sót (ghi chú `ponytail:` trong mã).
- Desktop: `pty_host::recover` + lệnh `host_recover` nối lại host (mở host mới khi không có; host còn sống thì chỉ nối, phiên cùng `id` được gắn lại khi spawn). Test tiến trình thật: giết host bằng `kill -9`, `recover` cho host mới, spawn lại cùng `id`, nhật ký có `state.reconciled`.
- Trang: `HostLostBanner` nghe `host-lost`; Khôi phục gọi `host_recover` rồi `recoverTabs` chạy lại mọi tab (Claude `--resume`, shell mới). Tab dựng lại từ `session.json` giờ giữ `sessionId` (trước đó mất khi gắn vào phiên host đang chạy).
- Tab nghe `pty-state:<id>`: `desired=stopped` mà chưa `exited` thì `Tab.stopping`, hiện nhãn `Đang dừng…`; sau 6 giây hiện nút dừng cưỡng bức (gửi lại `pty_kill`); `pty-exit` xóa nhãn.

Kiểm: test đơn vị `reconcile`, test tiến trình thật khôi phục, 2 e2e mới (biểu ngữ + khôi phục, nhãn dừng + dừng cưỡng bức); clippy sạch.

## 26. Quyết định và kết quả W9 (IKE-96, 2026-12-02)

Quyết định của người dùng trước khi làm: thêm **test host thật đủ kịch bản**, chạy cùng một bộ trên Linux, macOS và Windows (AC6). Không làm app Dev thật trên CI (tauri-driver) và không chạy lặp để đo độ chập chờn; câu hỏi "OS nào" cho app thật được trả lời "cả 3 OS" nhưng lựa chọn app thật không được chọn, nên coi như để sau.

Test mới trong `src-tauri/tests/host_process.rs` (tiến trình host thật, `LinkCore` như Desktop):
- App đóng rồi mở lại: phiên vẫn chạy; kết nối mới gắn từ đầu nhận `line1…line40` đúng thứ tự, không thiếu không lặp; gắn tiếp từ vị trí đã có thì không nhận lại gì.
- Phiên phớt lờ hangup vẫn bị dừng, nhật ký có `session.stop_requested` và `session.exited`.
- Nhật ký kể đúng thứ tự `host.started` → `session.spawned` → `session.running` → `session.exited` → `host.stopping` → `host.stopped`.
- (Từ W8) host bị `kill -9`, `recover` mở host mới, `state.reconciled` trong nhật ký.

Lỗi tìm ra nhờ test: trên Unix `kill` của host chỉ gửi SIGHUP (portable-pty), không leo thang; chương trình bỏ qua SIGHUP không bao giờ thoát, chỉ có `session.stop_failed` sau 5 giây. Sửa: sau `HANGUP_GRACE` (2 giây) host gửi SIGKILL tới cả nhóm tiến trình; `stop_failed` chỉ còn khi SIGKILL cũng không làm phiên thoát trong 5 giây. Windows vẫn dùng `TerminateProcess` ngay.

## 27. Quyết định và kết quả W10 (IKE-97, 2026-12-02)

Quyết định của người dùng trước khi làm:
- Host của bản cũ (khác `proto`) còn chạy: **giữ nguyên host cũ, báo một dòng**; terminal chạy bằng PTY trong app. Host cũ tự thoát 10 phút sau phiên cuối.
- Bản release **vẫn tắt** mặc định, bản thử bật tay trong Settings; bật mặc định khi người dùng duyệt P0.
- **Phát hành 0.0.8** ngay sau W10.

Làm: `pty_host::failed` đổi lỗi `ProtoMismatch` thành câu dễ hiểu (host bản cũ, giao thức N, cách xử lý) có test; HANDOFF ghi P0 và 0.0.8; `session.json` cũ (không có `id`) đã được kiểm ở W6 (e2e "saved file from before has no ids"), nên AC8 đạt. Phiên bản 0.0.8 ở `package.json`, `Cargo.toml`, `tauri.conf.json`.

Còn lại sau P0 (ngoài phạm vi, chờ người dùng): app thật trên CI (tauri-driver), bật host mặc định ở release rồi bỏ đường PTY cũ, host sống qua khởi động lại máy, kiểm ⌘Q và Khôi phục trong Dev thật.

## 28. Duyệt P0 và thử Dev thật (2026-12-02)

Người dùng duyệt P0 và chọn: thử app Dev thật trước, rồi bật host mặc định ở release (đường PTY trong app và công tắc vẫn giữ làm dự phòng; chưa bỏ).

Thử trong app Dev thật qua cổng điều khiển:
- Hộp thoát hiện đủ ("Còn 3 terminal đang chạy", danh sách tab); Hủy giữ app; Giữ chạy nền thoát app mà host và 3 phiên còn sống (nhật ký không có `session.exited`).
- Mở lại app: cùng host, cùng pid phiên, nhật ký chỉ có `client.attached`, không có `session.spawned`.
- `kill -9` host: biểu ngữ hiện; Khôi phục: host mới, nhật ký có `state.reconciled` cho các phiên cũ rồi `host.started`, 2 tab Claude chạy lại với `--resume <session>`, shell mới.

Lỗi tìm ra: mục Quit có sẵn của menu macOS (`PredefinedMenuItem::quit`) kết thúc tiến trình thẳng, không qua `RunEvent::ExitRequested`, nên lần thử đầu app thoát mà không hỏi và dừng cả 3 phiên. Test e2e với backend giả không thể bắt được. Sửa: mục Quit riêng (⌘Q / Ctrl+Q) gọi `pty_host::request_quit`; `ExitRequested` (đóng cửa sổ cuối trên Windows/Linux) gọi cùng hàm; lệnh `quit_request` cho trang và cổng Dev. Thoát từ hệ thống (Dock, `osascript`, tắt máy) vẫn không chặn được (tao 0.37 không có `applicationShouldTerminate`): lúc đó cài đặt quyết định, `ask` giữ chạy nền (mở lại gắn lại, không mất gì), `stop` dừng hết.

Chưa kiểm bằng tay: bấm ⌘Q thật trong Dev (`osascript` không có quyền Accessibility để bấm mục menu).

Mặc định: `terminalsViaHost` không đặt trong `config.json` thì **bật** (cả release); bản 0.0.8 đã phát hành với mặc định tắt.

## 29. Dọn P0, bước 1: bỏ đường PTY trong app (2026-12-02)

Người dùng chọn dọn P0 gồm ba việc, làm lần lượt: (1) bỏ đường PTY trong app, (2) test app thật trên CI, (3) host sống qua khởi động lại máy. Mục này là bước 1. Quyết định:
- Host là cách duy nhất chạy terminal. Host không khởi động được thì terminal báo lỗi kèm lý do, không rơi về PTY trong app.
- Biểu ngữ trên đầu app ("Host không chạy, terminal không mở được: <lý do>" hoặc "Host mất kết nối, các terminal đã dừng.") có nút "Thử lại" (host chưa từng chạy) hoặc "Khôi phục" (host đã mất); cả hai gọi `host_recover` rồi chạy lại các tab.
- Công tắc `terminalsViaHost` bị bỏ khỏi Settings và config; giá trị cũ trong `config.json` bị bỏ qua, không báo gì.

Mã: `pty.rs` chỉ còn lệnh `pty_spawn/write/resize/kill` đi qua `HostLink::connected()` (lỗi kèm lý do) cùng phần dựng `Launch` và `login_path`; `PtyState`, `pty_kill_all` và nhánh PTY trong app đã xóa. `HostLink` có trạng thái `Down(lý do)` thay cho `App`; `host_status` trả `mode: "host" | "down"` và `reason`; sự kiện `host-fallback` đổi thành `host-down`. Frontend: `main.tsx` không gọi `pty_kill_all` nữa (terminal sống qua tải lại trang, trang mới gắn lại).

Kiểm: clippy sạch, test `pty`/`pty_host` (gồm `no_host_to_be_had_fails_the_terminals_with_the_reason_and_tells_the_page_once`), 16 e2e liên quan (biểu ngữ host, Thử lại chạy lại tab, Settings không còn công tắc).

## 30. Dọn P0, bước 2: test app thật trên CI (2026-12-02)

Quyết định của người dùng: bốn kịch bản về host; workflow `real-app-e2e.yml` vẫn chạy tay (`workflow_dispatch`), tôi chạy trước mỗi lần phát hành và khi sửa host; chỉ Linux + Windows (tauri-driver không hỗ trợ macOS; macOS giữ test tiến trình host trong CI chính).

`e2e-real/host.spec.ts` (app thật, host thật, thư mục dữ liệu `~/.iketerm-dev` được dọn trước mỗi test):
1. Đóng app bằng "Giữ chạy nền": host và shell còn sống; mở app lại thì cùng host, cùng session, cùng pid; nhật ký có đúng 1 `session.spawned` và có `client.attached`.
2. Hộp thoát: Hủy giữ app và terminal; Dừng tất cả làm shell chết, nhật ký có `session.exited`.
3. `kill -9` host: biểu ngữ hiện; Khôi phục cho host mới, tab chạy lại, nhật ký có `state.reconciled`.
4. Host không khởi động được (một thư mục nằm ở chỗ `host.lock`): biểu ngữ báo lý do; gỡ nguyên nhân rồi Thử lại thì chạy.

`e2e-real/session.ts` gom phần dùng chung (mở app, gọi lệnh Tauri từ trang, đọc `host.json` và nhật ký, dọn dữ liệu). `.mocharc.json` chạy mọi `e2e-real/*.spec.ts`.

Chạy trên CI mất 4 lần dispatch. Bài học:
- Hộp thoại phóng to khi mở, bấm bằng vị trí có thể trượt ("click intercepted"/"not interactable"): bấm bằng script. Nút của hộp thoại tìm trong `[role=dialog]`.
- Bấm "Giữ chạy nền" làm app thoát ngay khi click, driver trả "invalid session id": bỏ qua lỗi đó.
- Driver Linux bỏ phím thứ hai khi gõ hai phím giống nhau liền nhau ("1722" thành "172"), nên tên file của test shell cũ (có `Date.now()`) không khớp: dùng tên cố định không có ký tự lặp.
- Khi test shell đỏ, thông báo lỗi kèm trạng thái host, nhật ký và phần terminal đã hiện, để phân biệt "terminal không chạy" với "phím không tới".

Kết quả: Windows và Linux xanh 8/8 (run 46912882732).

## 31. Dọn P0, bước 3: host tự bật khi đăng nhập (2026-12-02; IKE-100, IKE-109 đến IKE-112)

Quyết định của người dùng: nghiệm thu là "host tự bật khi đăng nhập, phiên cũ khôi phục"; cơ chế mức người dùng (LaunchAgent, Windows Run key của người dùng, systemd user); bật tắt ở Settings, mặc định tắt. Terminal đang chạy mất khi tắt máy (không giữ được); sau khởi động lại, host ghi `state.reconciled` cho phiên cũ, app mở lên gắn vào host sẵn, tab Claude chạy lại bằng `--resume`. Host không tự resume agent (phương án lớn hơn, không chọn).

Hành vi:
- `iketerm --host --data-dir <dir> --resident`: không có thời hạn rảnh. Không có cờ thì host tự thoát sau 10 phút không phiên và không máy khách, như cũ.
- Công tắc Settings "Host tự chạy khi đăng nhập" (`hostAutostart` trong `config.json`, mặc định tắt). `save_config` đăng ký hoặc gỡ đăng ký trước, ghi tệp sau: hệ thống từ chối thì lỗi hiện ra ở Settings và không lưu gì. Mỗi lần app khởi động với công tắc bật, đăng ký được ghi lại để đúng đường dẫn sau khi app cập nhật hoặc đổi chỗ.
- Đăng ký (`host/autostart.rs`): macOS `~/Library/LaunchAgents/com.iketerm.host.plist` (`RunAtLoad`, không `KeepAlive`); Linux `~/.config/systemd/user/iketerm-host.service` và `systemctl --user enable`; Windows tác vụ `ikeTerm Host` qua `schtasks /Create /SC ONLOGON /RL LIMITED`. Bản debug (Dev) dùng tên có hậu tố `dev`. Có hiệu lực từ lần đăng nhập sau; host đang chạy giữ nguyên.
- Nhường chỗ cho host khác giao thức: host (token đúng) nhận `hello` khác giao thức mà không có phiên nào chạy thì tự kết thúc; máy khách (`ensure_host`) chờ tối đa 5 giây cho nó biến mất rồi khởi động host của mình. Có phiên chạy thì host ở lại và máy khách báo như cũ. Cần thiết vì host thường trú không tự thoát và đường PTY trong app đã bỏ (mục 29).

Kiểm:
- Test Rust: nội dung plist (thoát XML), unit systemd (trích dẫn, `%%`), đối số `schtasks`, ghi và xóa tệp theo OS (kể cả gỡ hai lần), tên riêng của bản debug; host khác giao thức rảnh thì kết thúc và có phiên thì ở lại; host thường trú không kết thúc vì rảnh; `hostAutostart` trong config.
- `real_registration_round_trip` (`cargo test real_registration -- --ignored --nocapture`): đăng ký và gỡ thật trên máy này, `plutil -lint` đạt, không để lại tệp. Chạy trên macOS.
- e2e Playwright: công tắc mặc định tắt và được lưu; hệ thống từ chối thì hiện lý do và không lưu.

Không kiểm được: khởi động lại máy thật; Linux systemd chỉ kiểm nội dung (CI ba hệ), chưa đăng ký thật.

### Sửa sau QA (2026-12-03, IKE-120)

- **Windows: Run key thay Task Scheduler.** Agent review chỉ ra trigger `schtasks /SC ONLOGON` thường cần quyền admin, nên người dùng thường sẽ gặp "Access is denied"; runner CI chạy bằng admin nên không bắt được. Người dùng chọn đổi sang giá trị trong `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` (không cần admin). Tên giá trị `ikeTerm Host` (bản Dev: `ikeTerm Host (dev)`), dữ liệu `"<exe>" --host --data-dir "<dir>" --resident`; cài và gỡ bằng `reg.exe`. Có test thật trên Windows (không cần admin) chạy trong CI.
- Khi Lưu Settings, chỉ đăng ký lại khi công tắc đổi giá trị (trang gửi mọi trường mỗi lần Lưu); app vẫn ghi lại đăng ký mỗi lần khởi động khi công tắc đang bật (để đường dẫn đúng sau khi cập nhật); `reg`, `schtasks`, `systemctl` chạy không hiện cửa sổ console; `$` trong đường dẫn được nhân đôi trong unit systemd.
- Thay đổi này **chưa chạy trên máy Windows thật** của người dùng.


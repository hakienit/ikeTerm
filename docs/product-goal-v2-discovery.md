# Product Goal v2.0: báo cáo khám phá và đề xuất P0

Ngày: 2026-12-02. Trạng thái: **chỉ lập kế hoạch**. Chưa có dòng code nào được sửa theo tài liệu này. Mọi việc triển khai chờ người dùng duyệt từng bước.

Nguồn: "Agentic Development Desktop – Product Goal v2.0" (người dùng dán vào phiên, không lưu nguyên văn ở đây). Mục 13 của nguồn yêu cầu: khám phá repo, ánh xạ với mục tiêu, đề xuất kiến trúc, rồi dừng chờ duyệt.

## 1. Quyết định của người dùng (2026-12-02)

| Câu hỏi | Quyết định | Ghi chú |
| --- | --- | --- |
| Hướng của ikeTerm | **Orchestrator riêng của ikeTerm** | Thay quyết định cũ "PM/Orchestrator là tab Claude của người dùng, không phải role" (framework 3c1, 2026-11-26). Người dùng chọn khác đề xuất ban đầu (buồng lái quanh Claude Code). |
| Phạm vi P0 | **Host + nhật ký sự kiện bền** | Agent sống sau khi đóng app, kèm event log append-only. |
| Nền tảng | **macOS, Windows, Linux đều có test trên CI** | Dùng thật chỉ trên macOS (không có máy Windows hay Linux để thử tay). |
| Lưu báo cáo | Có, file này | |

## 2. Hiện trạng đã kiểm trong code

Các điểm dưới đây đọc từ code, không suy từ ghi chú.

- **PTY nằm trong tiến trình Tauri.** `src-tauri/src/pty.rs` giữ `PtyState(Mutex<HashMap<String, Session>>)`; mỗi `Session` có `master`, `writer`, `child` (crate `portable-pty 0.9`). Thoát app là các child chết theo.
- **Đầu ra đi thẳng vào webview.** Một thread đọc PTY rồi `app.emit("pty-data:<id>", text)`. Rust không giữ bộ đệm cuộn: scrollback chỉ có trong xterm.js của webview. Không có gì để phát lại khi gắn lại.
- **Tải lại cửa sổ giết hết terminal.** `main.tsx` gọi `pty_kill_all` lúc khởi động (ghi chú: "After Cmd+R the old page's terminals still run in the backend").
- **Khôi phục phiên là `--resume`, không phải tiếp tục tiến trình.** `session.json` lưu tab (tiêu đề, lệnh, cwd, `sessionId`); mở lại app thì chạy `claude --resume <id>`. Lệnh đang chạy giữa chừng mất.
- **Trạng thái Claude đọc ngoài app.** `agent_status` đọc `~/.claude/sessions/<pid>.json` theo pid. Cách này vẫn đúng nếu pid thuộc về một host riêng.
- **Lưu trữ là các file JSON** trong `~/.iketerm` (`session`, `jobs`, `framework`, `monitors`, `assignments`, `config`), có lớp kiểm hình dạng khi đọc (`readSaved`, `isFramework`, `readSession`, `isJob`). Không có DB, không có event store.
- **Điều phối do Claude Code làm.** ikeTerm sinh script Workflow cho từng chặng (`stageScript.ts`), đọc bản ghi run để biết trạng thái, gate do người duyệt. Subagent và SendMessage chỉ được quan sát qua transcript.
- **Tiền lệ "cùng một file chạy, nhiều chế độ":** hook của ikeTerm chạy `iketerm --keep-primary-hook …`. Cổng điều khiển Dev (`bridge.rs`) đã có mẫu socket cục bộ, token ngẫu nhiên, quyền 0600.

## 3. Ánh xạ với Product Goal v2.0

| Hạng mục v2.0 | Hiện có | Khoảng cách |
| --- | --- | --- |
| Background Daemon | Không | Lớn nhất; là P0 |
| Local host | Có (PTY, worktree, CLI) | Chưa có Host abstraction |
| Remote host | Không | Toàn bộ (Phase 5) |
| Central Orchestrator | Không do ikeTerm sở hữu | Toàn bộ (Phase 3); đã chọn hướng riêng |
| Agent delegation | Chỉ quan sát | Thiếu giao thức, thiếu cấp quyền |
| Workflow engine | Mô hình JSON, sơ đồ, script sinh | Một phần; chạy bằng Claude Code, chưa có engine riêng |
| Event store, persistence | JSON rời rạc | Thiếu; P0 |
| Agent Board | Kanban, danh sách, bảng Việc, tracker | Gần đủ cho task |
| Extensible platform | Plugin, Marketplace, MCP qua `claude` | Chưa có SDK, permission manifest |
| Internal Agent, Bot | Hộp hỏi Claude cơ bản | Gần như toàn bộ (Phase 7) |
| Observability | Usage, Monitor, digest, bảng Chất lượng | Chưa có trace thống nhất |
| Security, policy | Keychain, CSP, capabilities, hộp xác nhận | Chưa có mô hình policy và approval chung |

Dùng lại được: terminal grid, worktree và Git, Agent Board, framework (role, workflow, gate), job và trace, Monitor, tracker, đường cập nhật và phát hành, cổng điều khiển Dev để test.

## 4. Đề xuất P0: ikeTerm Host và nhật ký sự kiện

Mục tiêu (theo nguồn): giao task cho agent, đóng Desktop, agent chạy tiếp, mở lại Desktop thấy đủ trạng thái, log, phiên và kết quả.

Không làm trong P0: remote host, bot, đa agent, orchestrator, workflow engine riêng, SDK plugin, đăng ký dịch vụ hệ điều hành.

### 4.1. Mô hình tiến trình

- Hai vai trò, một file chạy: `iketerm --host` chạy không có webview; app mở bình thường là Desktop. Cùng gói cập nhật, không thêm artifact. (Tiền lệ: `--keep-primary-hook`.)
- Desktop tìm host qua socket trong thư mục dữ liệu; không thấy thì mở host tách khỏi app (macOS, Linux: `setsid`; Windows: tiến trình tách khỏi job object của app).
- Host sở hữu PTY, child và bộ đệm đầu ra. Desktop chỉ là máy khách; webview không nối socket, mà đi qua lệnh Tauri của tiến trình Desktop (giữ CSP và capabilities như hiện nay).
- Bản Dev và bản release dùng hai thư mục dữ liệu (`~/.iketerm-dev`, `~/.iketerm`) nên có hai host riêng, hai socket riêng.

### 4.2. IPC

- macOS, Linux: Unix domain socket trong thư mục dữ liệu, quyền 0600. Windows: named pipe theo người dùng. Cả hai thêm token ngẫu nhiên (theo mẫu `bridge.rs`), chỉ nhận cùng người dùng.
- Khung dữ liệu: độ dài + JSON, có trường `proto` (số phiên bản giao thức). Lệnh: `hello`, `spawn`, `write`, `resize`, `kill`, `attach(id, sinceSeq)`, `detach`, `list`, `events.tail`, `shutdown`. Luồng sự kiện đẩy từ host về máy khách.
- Hợp đồng kiểu: một crate hoặc module `host_proto` dùng chung cho host, Desktop và test, để không lệch.

### 4.3. Vòng đời phiên và trạng thái

- Mỗi phiên có **desired state** (`running` hoặc `stopped`) và **observed state** (`starting`, `running`, `exited`, `unknown`). Không coi phiên đã dừng cho tới khi xác nhận tiến trình đã kết thúc.
- Khi host khởi động và khi Desktop gắn vào, host đối chiếu (reconcile): pid còn sống không, ghi lại sự kiện chênh lệch.
- Bộ đệm đầu ra: vòng đệm theo phiên (mặc định 4 MB, có số thứ tự byte). `attach(sinceSeq)` phát lại phần còn thiếu; xterm.js dựng lại màn hình từ đó. Quá giới hạn thì báo "đã cắt phần đầu".

### 4.4. Nhật ký sự kiện (event log)

- Append-only, mỗi dòng một sự kiện JSON: `seq`, `ts`, `host`, `session`, `type`, `data`, `v` (phiên bản schema).
- Chỉ ghi sự kiện vòng đời và trạng thái (`host.started`, `session.spawned`, `session.exited`, `client.attached`, `client.detached`, `state.reconciled`, `agent.status`), **không** ghi toàn bộ đầu ra terminal, để không lưu nhầm bí mật. Đầu ra nằm trong vòng đệm (và tuỳ chọn một file log của phiên, có giới hạn).
- Định dạng đề xuất cho P0: file JSONL theo ngày trong `<dữ liệu>/events/`, không thêm phụ thuộc. Cân nhắc SQLite từ P1 khi cần truy vấn. **Chưa chốt** (xem mục 6).

### 4.5. Vòng đời host và nâng cấp

- Host chạy khi còn phiên đang chạy; không còn phiên và không có Desktop trong N phút thì tự thoát.
- P0 **không** đăng ký LaunchAgent, Windows Service hay systemd. Host không sống qua đăng xuất hay khởi động lại máy; sau đó phiên Claude vẫn khôi phục bằng `--resume` như hiện nay. Host sống qua khởi động lại là việc của một phase sau.
- Nâng cấp app: Desktop mới gặp host cũ thì so `proto`. Tương thích thì dùng tiếp. Không tương thích mà còn phiên đang chạy thì hỏi người dùng (giữ host cũ cho tới khi phiên xong, hoặc dừng hết); không tự giết.
- Đóng app (⌘Q) khi còn phiên: hỏi "Giữ chạy nền" hoặc "Dừng tất cả". Mặc định chưa chốt (xem mục 6).

### 4.6. Thay đổi ở phía Desktop

- `pty_*` thành lớp mỏng chuyển lệnh sang host; `pty_kill_all` lúc khởi động đổi thành "gắn lại phiên đã có", không giết.
- Tab giữ `id` ổn định qua lần tải lại cửa sổ, để gắn lại đúng phiên.
- Trạng thái Claude (`agent_status`) đọc theo pid không đổi.

### 4.7. Bảo mật

- Quyền tối thiểu: socket và pipe chỉ của người dùng hiện tại; token ngẫu nhiên; không mở cổng mạng.
- Host không ghi biến môi trường hay bí mật vào log; đầu ra không vào event log.
- Các lệnh chỉ làm việc với phiên do chính host tạo.

### 4.8. Kiểm thử và CI (macOS, Windows, Linux)

- Rust: test giao thức, vòng đệm, đối chiếu trạng thái; tiến trình giả (`sleep`, `cmd /c`) để không phụ thuộc Claude.
- Tích hợp trên CI cả ba hệ: dựng host, tạo phiên chạy lệnh in số đều đặn, ngắt máy khách, gắn lại với `sinceSeq`, kiểm tra phát lại không mất hay trùng; kiểm host sống sau khi máy khách thoát.
- E2E Playwright (mock) cho giao diện gắn lại; kiểm thật trên macOS bằng bản Dev và cổng điều khiển.
- Test Claude thật: chỉ một test có tên, mô hình haiku, tài khoản hệ thống; không đăng nhập lại.
- Rủi ro riêng Windows: ConPTY (đã có xử lý "output pipe không đóng"), tiến trình tách khỏi job object; chỉ kiểm được bằng CI.

### 4.9. Tiêu chí hoàn thành P0

1. Giao một việc cho agent trong một tab; đóng hoàn toàn Desktop; host và agent vẫn chạy (kiểm bằng tiến trình, và agent vẫn ghi file).
2. Mở lại Desktop: thấy đúng phiên, trạng thái thực tế, phần đầu ra đã bỏ lỡ, và kết quả.
3. Hủy phiên từ Desktop: desired = `stopped` ngay, observed chỉ về `exited` sau khi xác nhận tiến trình đã dừng.
4. Giết host bằng tay: lần mở Desktop sau phát hiện, ghi sự kiện, khôi phục phiên bằng `--resume`.
5. Event log đọc lại được toàn bộ vòng đời, không có nội dung terminal.
6. CI xanh trên ba hệ điều hành.

## 5. Các phase sau P0 (đã điều chỉnh theo quyết định "Orchestrator riêng")

| Phase | Nội dung chính | Lưu ý riêng của ikeTerm |
| --- | --- | --- |
| 1 | Agent Operations: Task và Execution là thực thể do host và control plane sở hữu | Nối với Agent Board và job hiện có |
| 2 | Hợp đồng Runtime Adapter | Adapter đầu tiên là Claude Code; xem rủi ro điều khiển |
| 3 | Orchestrator, delegation contract, placement | Cần chốt cách điều khiển agent (mục 7) |
| 4 | Workflow Platform: schema chuẩn, engine riêng | Hợp nhất với mô hình framework hiện có |
| 5 | Remote host | Cùng giao thức host, thêm transport an toàn |
| 6 | SDK mở rộng | Có permission manifest |
| 7 | Internal Agent, Bot, API, webhook | |
| 8 | Tối ưu và tự chủ nâng cao | |

Đo tiến độ theo capability milestone M1 đến M9 của nguồn, không theo số module. M1 là "agent chạy sau khi đóng Desktop", đúng P0.

## 6. Quyết định của P0 (người dùng chốt 2026-12-02)

1. Đóng app (⌘Q) khi còn phiên đang chạy: **luôn hỏi** ("Giữ chạy nền" hoặc "Dừng tất cả"), có ô nhớ lựa chọn trong Cài đặt.
2. Event log: **JSONL theo ngày**. Chuyển sang SQLite khi cần truy vấn (từ P1).
3. Giữ phiên qua khởi động lại máy (dịch vụ hệ điều hành): **để sau P0**. P0 chỉ sống qua việc đóng app.
4. Giới hạn: bộ đệm đầu ra **4 MB mỗi phiên**, event log **giữ 30 ngày**.

Cả bốn khớp với đề xuất ở mục 4. Không còn quyết định mở nào chặn việc thiết kế chi tiết P0.

## 7. Rủi ro

- **Xung đột với quyết định cũ.** Orchestrator riêng thay quyết định "PM/Orchestrator là tab Claude". Nguyên tắc "lời duyệt gate phải là lời của người dùng" (3b) và "ikeTerm không ghi file agent vào repo" cần được xét lại khi tới Phase 3.
- **Điều khiển agent tương tác.** Claude Code chạy dạng TUI trong PTY; điều phối chắc chắn cần giao diện có cấu trúc (chế độ không tương tác, công cụ Workflow, hay SDK), không nên dựa vào gõ phím. Cần nghiên cứu riêng trước Phase 2 và 3. Đồng thời tránh làm lại những gì Claude Code đã có.
- **Tách tiến trình ở ba hệ điều hành** khác nhau về dịch vụ nền, PTY và job object. Chỉ macOS thử tay được.
- **Dữ liệu cũ.** Host mới phải đọc được `session.json` hiện có; không làm hỏng tab khôi phục.
- **Tải lại cửa sổ đổi nghĩa:** từ chỗ giết terminal thành gắn lại. Cần kiểm kỹ xterm dựng lại không lệch.
- **Phạm vi phình.** Nguồn tự cảnh báo: không dựng microservice sớm, không làm plugin quá tự do. P0 giữ một host cục bộ, không mạng.
- **Tài khoản Claude không đăng nhập lại được:** mọi thử nghiệm với Claude thật phải một test có tên một lần.

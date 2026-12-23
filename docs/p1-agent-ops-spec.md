# Phase 1: Agent Operations, Task và Execution do host sở hữu

Linear: IKE-101 (epic) và các gói W1 đến W7 (con của IKE-101). Nguồn: `docs/product-goal-v2-discovery.md` mục 3, 4.4, 5 và 7; nền: `docs/p0-host-spec.md`.

## 1. Mục tiêu và ngoài phạm vi

Mục tiêu: host biết **việc cần làm** (Task) và **mỗi lần agent chạy cho việc đó** (Execution) như thực thể có id, trạng thái muốn và quan sát, lịch sử và khôi phục sau khi host hoặc máy khởi động lại. Desktop chỉ hỏi và ra lệnh, không giữ sự thật.

Ngoài phạm vi Phase 1: giao diện mới cho Task (Agent Board vẫn như cũ), adapter cho agent khác ngoài Claude Code (Phase 2), orchestrator và giao việc tự động (Phase 3), workflow (Phase 4), host từ xa (Phase 5). Không di chuyển dữ liệu cũ.

## 2. Quyết định đã chốt (hỏi người dùng 2026-12-03)

| Câu hỏi | Quyết định |
| --- | --- |
| Lưu ở đâu | **SQLite ngay từ Phase 1.** Tệp `<dữ liệu>/host.db`, chỉ host mở. Nguồn sự thật của Task và Execution. Event log JSONL giữ nguyên làm nhật ký kiểm toán và nhận thêm sự kiện `task.*`, `execution.*`. |
| Execution chạy thế nào | **Một phiên terminal của host chạy Claude.** Execution chạy trên một phiên host **mới** do `execution.start` tạo (vòng đệm, resume và khôi phục dùng lại cơ chế phiên của host). Một Task có nhiều Execution (thử lại). |
| Dữ liệu cũ (Agent Board, job trong JSON của Desktop) | **Giữ nguyên.** Task mới sống song song, có trường `legacy` tuỳ chọn để nối dần. Không nhập, không sửa dữ liệu cũ. |
| Cỡ lát | **Lõi host trước**: mô hình, lưu trữ, lệnh, sự kiện, chạy, nối Desktop (lệnh Tauri). Chưa có UI mới. |

Quyết định phụ (đề xuất của tôi, đổi được trước W1):

- **Không tăng `PROTO`.** Lệnh mới là thêm vào, nên `hello` trả thêm `caps: ["tasks"]`. Desktop chỉ bật tính năng Task khi host có `tasks`. Lý do: host thường trú (autostart) có thể đang giữ phiên cũ; tăng `PROTO` làm app mới từ chối host đó (xem P0 mục 31).
- **`rusqlite` với `bundled`** (SQLite biên dịch cùng binary): không phụ thuộc thư viện hệ thống, chạy giống nhau trên 3 OS. Đổi lại cần trình biên dịch C trên CI (đã có sẵn).
- Id Task, Execution: chuỗi 12 ký tự hex ngẫu nhiên có tiền tố (`tk-…`, `ex-…`), do host cấp.

## 3. Hiện trạng đã kiểm

Host chỉ có phiên terminal, vòng đệm đầu ra và event log vòng đời. Agent Board, job, trace nằm trong JSON của Desktop (`jobs`, `assignments`). Chưa có thực thể Task/Execution do host quản lý. `src-tauri/Cargo.toml` chưa có SQLite.

## 4. Mô hình

### 4.1. Task

`{ id, title, prompt, cwd, repo, desired, observed, createdAt, updatedAt, legacy }`

- `desired`: `active` | `cancelled`.
- `observed` (suy ra từ Execution, không do máy khách đặt): `new` (chưa có Execution) · `running` (có Execution đang chạy) · `succeeded` · `failed` · `cancelled`.
- `legacy`: `null` hoặc `{ kind: "card" | "job", id }` trỏ tới dữ liệu cũ của Desktop.
- `prompt` có thể chứa thông tin riêng: không ghi vào event log; nằm trong `host.db` (quyền `0600`) và chỉ đi qua dây trong `task.get` và kết quả `task.create`, không có trong `task.list` và `task_event` (mục 16). Ngoại lệ đã biết: khi Desktop dựng `argv` có prompt cho `execution.start` (mục 12), prompt nằm trong lệnh của phiên; `hello` và `list` chỉ báo mỗi đối số tối đa 512 byte (mục 18).

### 4.2. Execution

`{ id, taskId, attempt, session, desired, observed, claudeSession, startedAt, endedAt, exitCode }`

- `desired`: `running` | `stopped`. `observed`: `starting` | `running` | `exited` | `lost`.
- `session`: id phiên host; `claudeSession`: id phiên Claude (để `--resume`), điền khi biết.
- `lost`: host khởi động lại, phiên đã mất và không đối chiếu được (cùng tinh thần `state.reconciled` của phiên).
- Kết quả Task: Execution `exited` với code 0 thì Task `succeeded`; code khác 0 thì `failed`; người dùng huỷ thì `cancelled`. Một Claude tương tác thoát code 0 khi người dùng đóng nó, nên "xong thật" là điều người dùng xác nhận (xem câu hỏi mở).

### 4.3. Máy trạng thái Execution

| Từ | Sự kiện | Đến | Ghi sự kiện |
| --- | --- | --- | --- |
| (không có) | `execution.start` ok | `starting` | `execution.started` |
| `starting` | phiên chạy | `running` | `execution.running` |
| `running` | `execution.cancel` | `running`, desired = `stopped` | `execution.stop_requested` |
| `running` | phiên thoát | `exited` | `execution.exited` |
| `running`/`starting` | host khởi động lại, phiên còn | giữ nguyên | `state.reconciled` |
| `running`/`starting` | host khởi động lại, phiên mất | `lost` | `execution.lost` |

Quy tắc giống phiên: không coi là đã dừng cho tới khi phiên xác nhận thoát.

## 5. Lưu trữ

- Tệp `<dữ liệu>/host.db`, WAL, chỉ host mở (một host một thư mục dữ liệu, đã có `host.lock`).
- Phiên bản schema nằm ở `PRAGMA user_version`; di chuyển (migration) đánh số, chạy khi mở, trong giao dịch. Không có đường lùi: bản host cũ gặp DB mới hơn thì từ chối mở và báo lý do.
- Bảng `tasks`, `executions` (khoá ngoại, chỉ mục `executions(task_id)`, `tasks(observed)`).
- Mỗi thay đổi ghi DB **trước**, rồi ghi event log. DB lỗi thì lệnh lỗi `internal`; event log lỗi không làm lệnh lỗi (như hiện nay).
- Giữ: Task không tự xoá. Execution đã `exited` giữ vô thời hạn (nhỏ); vòng đệm đầu ra vẫn theo quy tắc P0 mục 7.

## 6. Lệnh mới (cộng thêm, `caps: ["tasks"]`)

| Lệnh | Args | Kết quả |
| --- | --- | --- |
| `task.create` | `{ title, prompt, cwd, repo?, legacy? }` | `{ task }` |
| `task.get` | `{ id }` | `{ task, executions }` |
| `task.list` | `{ observed?, limit?, before? }` | `{ tasks }` |
| `task.cancel` | `{ id }` | `{}`; desired = `cancelled`, dừng Execution đang chạy. Task mà lần chạy mới nhất đã thành công thì không hủy được (`exists`, không đổi gì, không có sự kiện; IKE-377). |
| `execution.start` | `{ task, session, cols, rows, argv, cwd, env, envRemove }` | `{ execution }`; host gọi `spawn` nội bộ như lệnh `spawn` |
| `execution.cancel` | `{ id }` | `{}` |
| `task.watch` | `{}` | `{}` rồi luồng sự kiện `task_event` |

Sự kiện đẩy: `{ "type": "task_event", "kind": "task.created" | "execution.exited" | …, "task": Task, "execution": Execution|null }` cho mọi thay đổi (`kind` là tên trong event log; `execution` có khi `kind` bắt đầu bằng `execution.`). Kết quả: `task.create` trả `{ task }`, `task.get` trả `{ task, executions }`, `task.list` trả `{ tasks }`, `execution.start` trả `{ execution }`. `hello` trả thêm `caps` (host cũ không có trường này, đọc ra rỗng). Mã lỗi thêm: không có mã mới ngoài `not_found`, `exists`, `invalid_args`, `internal`; Task đã `cancelled` mà `execution.start` thì `invalid_args`.

Desktop dựng `argv`, `cwd`, `env` như `pty_spawn` hiện nay (host không biết Claude là gì ở Phase 1; Phase 2 mới có adapter).

## 7. Tính tương thích

- Host cũ (không có `tasks`) với app mới: tính năng Task tắt, terminal chạy như cũ.
- App cũ với host mới: bỏ qua lệnh mới, không ảnh hưởng.
- Nhập dữ liệu cũ: không làm. `legacy` chỉ để người dùng nối tay hoặc gói sau nối.

## 8. Kế hoạch (gói việc, mỗi gói một ticket con của IKE-101)

| Gói | Việc | Xong khi |
| --- | --- | --- |
| W1 | Lưu trữ: `rusqlite` bundled, mở `host.db`, migration, kiểu `Task`/`Execution`, kho (CRUD), test bằng DB tạm | clippy sạch, test kho xanh, CI 3 OS biên dịch được SQLite |
| W2 | Giao thức: kiểu lệnh và sự kiện trong `host_proto`, `caps` trong `hello`, test tuần tự hoá | test `host_proto` xanh, host cũ vẫn bắt tay được |
| W3 | Lệnh host: `task.*`, `execution.cancel` và máy trạng thái, sự kiện vào event log | test host (không PTY thật) xanh |
| W4 | Chạy: `execution.start` nối phiên, theo dõi thoát, đối chiếu khi khởi động (`lost`), Task suy ra trạng thái | test tiến trình `host_process` thật xanh gồm sập và khởi động lại |
| W5 | Desktop: lệnh Tauri và sự kiện `task-event`, bật theo `caps` | test link xanh, host cũ không lỗi |
| W6 | Nối Board (chỉ dữ liệu): lệnh Tauri trả Task cùng dạng thẻ cũ để UI sau này dùng; chưa đổi giao diện | test có dữ liệu cũ và mới cùng lúc |
| W7 | Kiểm thật và tài liệu: test app thật, HANDOFF, spec này cập nhật | CI 3 OS xanh, tài liệu khớp code |

Thứ tự: W1 → W2 → W3 → W4 → W5 → W6 → W7. Mỗi gói: tạo ticket trước, commit có mã ticket, đóng ticket khi CI xanh.

## 9. Rủi ro

- SQLite bundled tăng thời gian biên dịch và cỡ binary (đo ở W1; chấp nhận nếu dưới vài MB).
- Hai nguồn (DB và event log) có thể lệch: DB là sự thật, log để kiểm toán; lệch không sửa tự động.
- DB hỏng: host báo lỗi rõ khi mở, không tự xoá. Sao lưu: dừng host rồi chép `host.db` cùng `host.db-wal` và `host.db-shm` (nếu có) trong thư mục dữ liệu (`~/.iketerm`, bản Dev `~/.iketerm-dev`).
- Windows: khoá tệp khi `host.db` bị mở hai lần; đã có `host.lock` chặn host thứ hai, test ở W1.

## 10. Câu hỏi mở: đã chốt (hỏi người dùng 2026-12-03, trước W3)

- **"Xong" của Task:** suy từ mã thoát (0 là `succeeded`, khác 0 là `failed`). Xác nhận tay để phase sau nếu cần.
- **Đồng thời:** một Execution đang chạy mỗi Task. `execution.start` khi còn một cái `starting` hoặc `running` thì lỗi `exists`.
- **Xoá:** Phase 1 không có lệnh xoá Task; chỉ huỷ (`cancelled`).

## 11. Quyết định thêm khi làm W3 (hỏi người dùng 2026-12-03)

- **Huỷ Task** (`task.cancel`): Task thành `cancelled` ngay. Execution đang chạy nhận `desired = stopped` và host kill phiên; Execution vẫn `running` cho tới khi phiên được xác nhận thoát (W4 báo). Huỷ lần hai không làm gì. Task mà lần chạy mới nhất đã thành công thì không hủy được (`exists`, không đổi gì, không có sự kiện; IKE-377). Task đã `cancelled` thì Execution thoát sau đó không đổi Task.
- **Chạy lại** (W4): Task `failed` hoặc `succeeded` vẫn `execution.start` được (Execution mới, `attempt` tăng, Task về `running`). Chỉ Task `cancelled` bị chặn.
- **Event log:** `task.*` và `execution.*` ghi id, trạng thái, tiêu đề; không ghi `prompt`. Loại: `task.created`, `task.updated` (observed đổi), `task.cancelled`, `execution.stop_requested`, và (W4) `execution.started/running/exited/lost`.
- **DB không mở được** (host mới hơn tạo, tệp hỏng): host vẫn chạy terminal, ghi `host.db_failed` vào log, mọi lệnh Task trả `invalid_args` kèm lý do.
- **`caps: ["tasks"]`** bật ở W4, cùng lúc `execution.start` chạy được. Từ W5, cap nghĩa là "host hiểu các lệnh Task", không phụ thuộc DB: host có DB không mở được vẫn liệt kê cap, và lệnh Task trả lý do (xem mục 13). Lý do: host cũ (0.0.9) bỏ kết nối khi gặp lệnh lạ, nên Desktop chỉ gửi lệnh khi thấy cap.

## 12. Quyết định thêm khi làm W4 (hỏi người dùng 2026-12-03)

- **Đưa prompt tới Claude:** Desktop dựng `argv` (claude kèm prompt), chạy tương tác như tab thường. Host không biết Claude là gì. Vì vậy "xong" suy từ mã thoát chỉ gần đúng: Claude tương tác thoát 0 khi người dùng đóng nó.
- **Phiên bị kill tay** (đóng tab) không qua `execution.cancel`: Execution `exited` với mã thoát của phiên, Task theo luật mã thoát (khác 0 là `failed`).
- **Host khởi động lại:** mọi Execution còn `starting` hay `running` thành `lost` (ghi `execution.lost`), Task `failed`, chạy lại được. Host dừng êm làm phiên chết, nên Execution đó thường được ghi `exited` kèm mã thoát, không phải `lost`; `lost` chỉ cho host sập.
- **`execution.start`:** từ chối khi Task đã `cancelled` (`invalid_args`), khi Task còn Execution chưa kết thúc hoặc phiên cùng tên đang chạy (`exists`), khi id phiên sai hay `argv` rỗng (`invalid_args`). Từ chối thì không để lại Execution nào. Nếu host không dựng được phiên (`spawn_failed`), Execution kết thúc không mã thoát và Task `failed`.
- **`claudeSession`** (tuỳ chọn) trong `execution.start`: Desktop gửi id phiên Claude, host giữ trên Execution để `--resume` sau này.

## 13. Quyết định thêm khi làm W5 (hỏi người dùng 2026-12-03)

- **`execution_start` (lệnh Tauri):** tham số như `pty_spawn` (`id` phiên, `cols`, `rows`, `command`, `cwd`, `configDir`, `primary`) cộng `task` và `claudeSession`. Rust dùng lại `build_launch` để dựng `argv`/`env`; một đường dựng lệnh duy nhất. Trang gắn vào phiên bằng `pty_attach` để xem.
- **Lệnh Tauri khác:** `task_create`, `task_get`, `task_list`, `task_cancel`, `execution_cancel`.
- **Sự kiện:** một sự kiện Tauri `task-event` `{ kind, task, execution }`, trang tự lọc. Desktop gửi `task.watch` khi nối host có cap `tasks`, kể cả sau `host_recover` (nối mới thì gửi lại).
- **Host cũ hoặc DB lỗi:** lệnh Task trả lỗi có lý do; terminal chạy như thường. Host không có cap thì Desktop không gửi lệnh nào (host cũ sẽ bỏ kết nối). Host có cap nhưng DB lỗi thì lý do của host đến thẳng trang. `host_status` thêm `tasks: bool`.

## 14. Quyết định thêm khi làm W6 (hỏi người dùng 2026-12-03)

- **Phạm vi:** hàm thuần phía trang (`src/lib/tasks.ts`: kiểu, cột Board của Task, tham số `task_create` cho một ticket được giao) có test `tasks.check.ts` chạy bằng node, cộng việc **tự tạo Task cho mỗi lần giao ticket** (`giveRecord` trong `App.tsx`, nơi mọi đường giao ticket đi qua, kể cả `autoGive`; sau QA 2026-12-03 `autoGive` không tự tạo nữa), kèm `legacy`. Board và dữ liệu cũ không đổi, không đọc Task.
- **Ánh xạ cột** (bốn cột Board hiện có): `new` Cần bạn, `running` Đang chạy, `succeeded` Chờ review, `failed` Cần bạn, `cancelled` Xong.
- **`legacy`:** ticket giao có job thì `{ kind: "job", id: jobId }`; không có thì `{ kind: "card", id: <key giao> }` (key `repo|ticket`). Host tạo Task một lần cho mỗi liên kết: gọi `task.create` lần nữa với cùng `legacy` trả Task đã có, không tạo Task thứ hai và không phát sự kiện. Giao lại cùng ticket (không job) là cùng một Task; mỗi job mới là một Task mới.
- **Best effort:** host cũ, không có host hay DB lỗi thì việc tạo Task thất bại im lặng (chỉ `console.warn`); việc giao ticket không bị ảnh hưởng.
- **Giới hạn đã biết:** tab đang chạy ticket là luồng cũ, không phải Execution của host, nên Task tạo ra từ giao ticket ở `new` (Cần bạn) mãi cho tới khi Phase 3 nối tab với Execution. Vì vậy W6 chưa cho Board đọc Task.
- **Chưa làm (cố ý):** kho/hook phía trang nạp `task_list` rồi theo dõi `task-event`. Nó chưa có chỗ dùng, sẽ thêm cùng giao diện Task. Hàm `applyTaskEvent` đã sẵn và có test.

## 15. Trạng thái các gói và chỗ khác bản đầu (W7, 2026-12-03)

| Gói | Ticket | Commit | Ghi chú |
| --- | --- | --- | --- |
| W1 kho SQLite | IKE-113 | 6140351 | Xong, CI xanh 3 OS. |
| W2 giao thức | IKE-114 | 3e450a9 | Xong. Sự kiện là `task_event` (không phải `task.event`). |
| W3 lệnh host | IKE-115 | 1e68e3c, 5840968 | Xong. |
| W4 chạy Execution | IKE-116 | 5c3e176, 5840968 | Xong. |
| W5 Desktop | IKE-117 | 789d9c4 | Xong. |
| W6 nối Board (dữ liệu) | IKE-118 | 53111f2 | Xong; phạm vi khác bản đầu, xem dưới. |
| W7 kiểm thật + tài liệu | IKE-119 | f73181c | Xong; `real-app-e2e.yml` chạy tay run 47024135801 xanh 11/11 trên Linux và Windows. |
| QA một lần | IKE-120 | | Sau W7, trước khi hỏi phát hành. |

Khác với bản đầu (mục 1 đến 8):

- **`caps`** nghĩa là "host hiểu các lệnh Task", không phụ thuộc DB (mục 13). Bản đầu: chỉ bật khi DB mở được.
- **`execution.start`** nhận thêm `claudeSession`; `task.create` với cùng `legacy` trả Task đã có (mục 14).
- **W6 không nối Board đọc Task.** Nó tạo Task khi giao ticket và cho trang hàm thuần; kho Task phía trang để cùng giao diện Task (mục 14).
- **Không có `task.delete`, không chạy song song, "xong" suy từ mã thoát** (mục 10).
- **Test app thật** `e2e-real/tasks.spec.ts` (Linux và Windows, chạy tay `real-app-e2e.yml`): Task chạy tới khi thoát kèm sự kiện đến trang; đóng app giữ chạy nền rồi mở lại, Task còn `running`, huỷ được; host chết rồi Khôi phục, Execution `lost`, Task `failed`, chạy lại được. **Chưa có** kịch bản "giao ticket trong UI app thật thì có Task kèm legacy": nó cần repo git và nguồn ticket thật trên runner; phần đó đã có test Playwright với dữ liệu giả (W6). Để vòng QA kiểm tay bằng app Dev.

## 16. Sửa sau QA (2026-12-03, IKE-120)

Agent review độc lập (`les-review`) đọc `9714611..f73181c` và nêu 9 phát hiện; mỗi cái đã kiểm lại trên code trước khi sửa.

| # | Phát hiện | Xử lý |
| --- | --- | --- |
| 1 | Một câu trả lời lớn hơn 1 MiB làm luồng ghi của kết nối chết trong im lặng; máy khách đợi 20 giây mỗi lệnh. `task.list` 50 Task × prompt 25 KB đã vượt. | `task.list` và mọi `task_event` **không mang `prompt`** (rỗng); `task.get` và kết quả `task.create` có. Prompt tối đa **128 KiB** (JSON viết một byte điều khiển thành 6 ký tự, nên 128 KiB vẫn lọt một khung). Khung quá lớn không còn giết kết nối: câu trả lời đổi thành lỗi `internal` nói rõ, một push bị bỏ. |
| 2 | Giao ticket tự động tạo Task hai lần (từ `autoGive` và từ `giveRecord`): một Task theo thẻ, một theo job. | Bỏ lần gọi trong `autoGive`; `giveRecord` là nơi mọi đường giao ticket đi qua, có prompt và worktree thật. |
| 3 | Huỷ Task đúng lúc một run kết thúc có thể để `desired = cancelled` mà `observed = succeeded`. | Ghi `observed` theo run chỉ khi `desired = active` (một câu lệnh SQL có điều kiện). |
| 4 | `e2e-real` xoá `~/.iketerm-dev` và giết host của nó: một nhà phát triển chạy `npx mocha` trên máy mình mất dữ liệu app Dev. | `reset()`, `stopHost()` và `before` của `app.spec` từ chối động vào dữ liệu thật trừ khi có `CI`, `HOME` riêng, hoặc `IKETERM_E2E_RESET=1` (mục 18, D1: hook `afterEach` của mocha vẫn chạy sau khi `beforeEach` từ chối). |
| 5 | Windows: `schtasks /SC ONLOGON` có thể cần admin; mỗi lần Lưu Settings chạy `schtasks`; không ẩn cửa sổ. | Xem `docs/p0-host-spec.md` mục 31, "Sửa sau QA". |
| 6 | Lỗi DB sau khi tạo Execution để Execution kẹt `starting`, Task `running` mãi. | Mọi lỗi sau khi tạo Execution đi qua cùng đường với spawn lỗi: Execution kết thúc không mã thoát. |
| 7 | `task.cancel` không giữ khoá `starting`: một `start` từ kết nối khác có thể spawn sau khi huỷ. | `task.cancel` giữ khoá (hook không bao giờ gọi nó nên không bế tắc). |
| 8 | Hook thoát tìm run theo tên phiên: phiên đã thoát nhưng run chưa ghi, phiên cùng tên có thể bị chiếm. | `execution.start` từ chối (`exists`) khi còn run mở trên id phiên đó. |
| 9 | Hai máy khách có thể tạo hai Task cho một liên kết; `$` trong unit systemd. | Chỉ mục UNIQUE `(legacy_kind, legacy_id)` (migration 2); bên thua trả Task đã có. `$` nhân đôi. |

**Chưa sửa (đã biết, mức thấp), sau lần QA thứ hai (mục 18):** push `task_event` có thể lỗi thời nếu huỷ Task rơi giữa lúc đọc và thông báo (kho đúng; chưa có nơi dùng); lỗi ghi DB trên đường lỗi của `execution.start` bị bỏ qua; `stopHost` trên Windows không có `shutdown` (đợi 20 giây rồi kill); trong 200 ms sau `shutdown` êm, một `spawn` giữ host sống.

Phát hiện khác của vòng QA: test `tasks_are_made_...` và `a_host_that_starts_again_...` từng đỏ trên Windows vì tên pipe còn bị giữ (lỗi test, đã sửa ở `5840968`); một host test bị bỏ rơi chạy hơn một ngày vì test bị ngắt giữa chừng (chưa có cơ chế tự dọn khi lỗi).

### Phát hiện của QA độc lập (`les-qa`, 2026-12-03) và xử lý

| # | Phát hiện | Xử lý |
| --- | --- | --- |
| F1 | **Host 0.0.9 cùng `PROTO`** do bản phát hành trước để lại được app mới nối vào, không có Task; host đó không bao giờ rảnh vì app đang nối; lời khuyên "dừng terminal rồi mở lại" không có tác dụng. Đây là đường nâng cấp thật. | `ensure_host`: host cùng `PROTO` không có cap `tasks` **và không chạy phiên nào** thì được yêu cầu kết thúc (`shutdown` êm) và app bật host mới; còn phiên thì nối như cũ, Task tắt tới khi host đó hết phiên. Kiểm với host 0.0.9 thật (`OLD_HOST_EXE`, test bị `ignore`): host rảnh bị thay (pid khác, có cap), host có một terminal được giữ (pid cũ, không cap). |
| F2 | Host không khởi động được: biểu ngữ ghi `no host.json` thay vì nguyên nhân. | Lỗi trả về kèm dòng cuối `host: ...` trong `host.log` nếu host tự nói lý do. |
| F3 | Quy tắc "đợi host khác giao thức kết thúc" không có test (test có tên đó không gọi hàm). | Thay bằng test gọi `wait_until_gone`: host rảnh kết thúc thì trả `Ok`; host có phiên thì chờ rồi trả lỗi từ chối. |
| F4, F6, F8 | Đua huỷ/bắt đầu; đăng ký lại mỗi lần Lưu; hai Task cho một liên kết. | Đã sửa ở mục này (#7, #5, #9). |
| F5 | Test app thật nuốt lỗi bấm "Giữ chạy nền": nếu bấm trượt thì app vẫn bị đóng và kịch bản vẫn đạt. | `clickAndQuit`: chỉ nhận lỗi "driver mất phiên", rồi đợi tới khi driver không trả lời nữa (`getTitle` lỗi); còn trả lời nghĩa là bấm trượt và test đỏ. Nó không kiểm tiến trình app đã thoát. |
| F7 | Ghi không nguyên tử: sập giữa hai lần ghi để Task `running` mà không còn run. | Khi host khởi động, Task `running` được đồng bộ lại theo các run của nó (test). Execution kẹt do lỗi DB đã sửa ở #6. |
| F9 | Test `echo_output_reaches_reader` kiểm `portable_pty` chứ không phải mã của app, sót lại từ đường PTY đã bỏ. | Đã xoá; phiên thật được kiểm bởi test host. |
| F10 | Tài liệu lệch mã (HANDOFF, spec). | Đã sửa các dòng nêu trên và HANDOFF. |
| F11 | Test host 0.0.9 thật chưa có trong HEAD. | Đã thêm hai test `ignore` (`pty_host.rs`, `host_process.rs`), chạy tay với `OLD_HOST_EXE`. |

## 17. Phần còn lại của QA (IKE-122, IKE-123, IKE-124; 2026-12-03)

**IKE-122, gõ nhanh vào hộp thoại Đổi tên bị mất chữ.** Nguyên nhân đã đo (không còn là giả thuyết): menu chuột phải trả focus cho ô vừa mở, rồi bẫy focus của hộp thoại (Radix) lấy lại focus và **chọn hết ô**; ký tự kế tiếp thay thế những gì vừa gõ ("typed at once" thành "ce"). Sửa: sau khi người dùng đã gõ, lần chọn hết đến ngay sau một sự kiện focus bị hoàn lại; tên cũ vẫn được chọn sẵn lúc mở. Test mới tái hiện tất định (blur, focus, select giữa chừng): đỏ khi bỏ bản sửa, xanh khi có; test cũ chạy lặp 40 lần song song 4 luồng không lỗi (trước đó 4/15 lỗi).

**IKE-123, mức thấp còn lại.** Luồng theo dõi của kết nối đã đóng kết thúc cùng kết nối (test dùng kết nối thô, vì `HostClient` giữ luồng mở sau khi bị bỏ); `task.list` với `before` không tồn tại trả `not_found`; lỗi tạo id ngẫu nhiên là `internal`; test host (`host_process.rs`) có lớp bảo vệ dừng host và terminal của nó khi test kết thúc dù lỗi hay không (một test cũ còn để host sống vì xoá thư mục trước khi bảo vệ chạy, đã sửa). **"Hộp thoại thoát tự hiện" trong app Dev là báo động giả:** nút "Keep running in the background" tôi thấy là một lựa chọn của mục Settings "Khi thoát app mà terminal còn chạy" (Hỏi / Giữ chạy nền / Dừng tất cả), khi trang Settings đang mở.

**Chưa kiểm được, và vì sao.** Giao ticket trong giao diện app thật rồi thấy Task kèm `legacy`: luồng này tạo worktree và mở tab chạy `claude`; chạy nó trên app thật sẽ khởi động một phiên Claude thật (và trên CI không có `claude`). Hai nửa đã kiểm riêng: giao diện gọi `task_create` kèm `legacy` (Playwright), host tạo Task một lần cho mỗi `legacy` (test Rust, và trên app Dev thật qua cổng điều khiển). Khởi động lại máy, đăng xuất rồi đăng nhập, máy Windows thật: không làm được (xem mục 16).

**IKE-124, e2e app thật trên macOS.** Dùng plugin `tauri-plugin-webdriver` (0.2.4) trong app, sau feature Cargo `webdriver`; chỉ build e2e macOS bật nó (`npx tauri build --debug --no-bundle --config src-tauri/tauri.e2e.conf.json -- --features webdriver`, bundle id `vn.ikeha.iketerm.e2e`). CI có bước kiểm `cargo tree` rằng plugin không nằm trong build mặc định (mọi bản phát hành). Chạy không giao diện: cửa sổ đặt ngoài màn hình (`x`, `y` = -30000), không lấy focus, và chính sách kích hoạt `Accessory` (không có biểu tượng Dock, không thành app đang hoạt động). `e2e-real/session.ts` tự khởi chạy app (cổng 4445), đợi trang chạy (trang lưu `session.json` ngay khi chạy; một lệnh tới cửa sổ chưa có trang làm app thoát vì wry đọc URL rỗng), tắt app khi `closeApp`. Chạy cục bộ không đụng dữ liệu của người dùng: `HOME=$(mktemp -d) APP_BINARY_PATH=src-tauri/target-e2e/debug/iketerm ./node_modules/.bin/mocha` (hook `stopHost` dừng host và terminal của nó sau mỗi kịch bản). Kết quả cục bộ: **11/11 xanh, 59 giây**; host của app Dev của người dùng giữ nguyên pid trước và sau.

Giới hạn của driver nhúng đã gặp và cách vòng qua, trong `session.ts`: (1) mỗi phím tới xterm hai lần ("echo" thành "eechhoo"): trên macOS dòng lệnh được ghi vào phiên qua `pty_write` (`typeLine`); (2) `isDisplayed` của nó coi phần tử `position: fixed` là ẩn (dựa vào `offsetParent`): kiểm hiển thị ngay trong trang (`shown`); (3) phím tắt Settings trên macOS là mục menu, nên gửi một sự kiện `menu`.

## 18. QA lần hai trên bản đã commit `5fa4f9d` (2026-12-03) và xử lý

Agent `les-qa` kiểm lại bản `git archive` của `5fa4f9d`: 243 test lib và 7 test host thật pass trên bản xuất; CI ba hệ xanh. Phát hiện và xử lý (mỗi cái đã kiểm lại trên code):

| # | Phát hiện | Xử lý |
| --- | --- | --- |
| D1 (cao) | `stopHost` và `app.spec` không có lớp bảo vệ dữ liệu như `reset()`; hook `afterEach` của mocha chạy cả khi `beforeEach` từ chối, nên chạy `npx mocha` không có `HOME` riêng sẽ giết host của app Dev. | Một hàm `dataIsSafeToWipe`: `reset()` và `before` của `app.spec` từ chối với lỗi rõ, `stopHost()` không làm gì khi dữ liệu không an toàn. Kiểm: chạy mocha không `HOME` riêng thì lỗi ngay, host Dev giữ nguyên pid. |
| D2 | Prompt đi vào `argv` của phiên, và `argv` nằm trong `hello`, `list`, `host_status`: nhiều phiên với prompt lớn làm `hello` vượt 1 MiB. | `SessionInfo` chỉ báo mỗi đối số tối đa 512 byte (cắt ở ranh giới ký tự, kết bằng `…`). Lệnh đầy đủ ở lại trong phiên. Nhật ký sự kiện vốn sạch. |
| D5 | Migration 2 hỏng nếu DB đã có hai Task cùng liên kết, host mất Task. | Trước khi tạo chỉ mục, Task sau được gỡ liên kết (không xoá). Test. |
| D13 | `start_failure` có thể trích dòng cũ của `host.log` (tệp chỉ nối thêm). | Chỉ dùng dòng nếu tệp được ghi sau lúc bắt đầu. Test. |
| D15 | `cwd`, `repo`, `legacy.id`, `claudeSession` không giới hạn độ dài. | 4096, 4096, 512, 128 byte. Test. |
| D17 | Chưa có test cho `task.get` với prompt tối đa và ký tự thoát tệ nhất. | Test: 128 KiB byte điều khiển vẫn vào một khung (create và get). |
| D6 đến D10 | Tài liệu lệch mã. | Đã sửa (mục 14, mục 5, mục 16, HANDOFF, p0 mục 31). |
| D3, D4, D11, D12, D14, D16, D18, D19 | Thấp. | Ghi ở mục 16 "Chưa sửa". D19: plugin WebDriver nghe `127.0.0.1` không xác thực; chỉ có trong build `--features webdriver` (không có trong đường phát hành nào), nên tệp trong `src-tauri/target-e2e` không nên đem cho ai. |

Agent cũng nêu: bằng chứng e2e app thật (run `47040516003`) là của `59dad61`, không phải `5fa4f9d`; chạy lại trên bản mới sau khi push các sửa này.


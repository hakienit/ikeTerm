# Kiến trúc ikeTerm

Trang này cho người phát triển ikeTerm. Nó nói app gồm những phần nào, chúng nói chuyện với nhau ra sao, dữ liệu nằm ở đâu, và cách kiểm một thay đổi.

## Hai tiến trình

ikeTerm có hai tiến trình:

- **Desktop:** cửa sổ app, viết bằng Tauri 2. Desktop chỉ hiển thị và hỏi người dùng.
- **Host:** tiến trình nền `iketerm-host`. Host chạy terminal, agent, workflow, monitor và API. Host vẫn chạy khi Desktop đóng.

Desktop không chạy terminal hay agent. Không có host thì terminal không mở được; app báo lý do và cho thử lại.

Một Desktop nói chuyện được với nhiều host: host của máy này, và host trên máy khác qua SSH.

## Desktop

- `src/`: giao diện React 19, Tailwind CSS v4 và xterm.js, dựng bằng Vite.
- `src/components/ui/`: component của design system. Mọi màn hình dùng component và token ở đây. Cài đặt › Design system vẽ chúng bằng chính component thật.
- Chữ trong mã là tiếng Việt. `tr()` dịch sang tiếng Anh theo bảng `src/lib/en.ts`.
- `src-tauri/src/`: phần Rust của app (feature `gui`). Các lệnh Tauri nằm ở đây.
- `src-tauri/src/pty_host.rs`: phía Desktop của host. Lệnh terminal của trang được host trả lời. Output về trang qua sự kiện `pty-data:<id>` và `pty-exit:<id>`.

## Host

- Mã ở `src-tauri/src/host/`. Binary ở `src-tauri/src/bin/iketerm-host.rs`.
- Host build được không cần thư viện giao diện: `cargo build --no-default-features --bin iketerm-host`. Nhờ vậy host chạy được trên server.
- Mỗi thư mục dữ liệu chỉ có một host, giữ bằng tệp khóa `host.lock`.
- Host của máy này tự tắt sau 10 phút không có session, không có client và không có trang điện thoại. Chế độ `--resident` (chạy cùng đăng nhập) không tự tắt.

### Đường nối

- macOS và Linux: Unix domain socket trong thư mục dữ liệu, mode 0600. Windows: named pipe.
- Host từ xa: Desktop chạy `ssh … iketerm-host proxy`. Giao thức đi qua stdin và stdout của ssh. Host không mở cổng; ikeTerm không giữ mật khẩu hay khóa.

### Giao thức

- Mã ở `src-tauri/src/host_proto/`. Mỗi frame là JSON, tối đa 1 MiB.
- Lệnh đầu tiên là `hello`. Host trả về các khả năng (cap) nó có, để Desktop biết host cũ thiếu gì.
- Mọi lệnh nằm trong enum `Command` của `msg.rs`. Mỗi lệnh có tên như `task.create` hay `monitor.save`.
- Host đẩy sự kiện về client: output terminal, trạng thái session, thay đổi của task và lần chạy.
- Desktop chứng minh danh tính bằng khóa riêng của nó. Lệnh mở việc cho agent chỉ nhận từ Desktop đã chứng minh.

### Dữ liệu của host

- `host.db` (SQLite): task, lần chạy, plan, workflow, role, monitor, hàng chờ đề xuất. Đây là nguồn sự thật.
- `events/YYYY-MM-DD.jsonl`: nhật ký sự kiện, chỉ ghi thêm. Host ghi cơ sở dữ liệu trước, rồi ghi nhật ký.
- Nhật ký không bao giờ chứa nội dung terminal, biến môi trường, token hay dòng lệnh đầy đủ.
- Bí mật (token tracker, token bot, secret webhook): `secrets.json` mode 600 trong thư mục dữ liệu trên macOS và Linux; Credential Manager trên Windows.
- Thư mục dữ liệu là `~/.iketerm`. Bản debug dùng thư mục riêng `~/.iketerm-dev`, nên bản đang phát triển không đụng dữ liệu thật.

### Lần chạy của agent

- `src-tauri/src/host/runtime/` chạy `claude` CLI, có hoặc không có terminal.
- Khi máy có hàng rào (sandbox) của Claude Code, mỗi lần chạy nằm trong đó. Hàng rào chặn đọc và sửa tệp của host, và chỉ cho gọi tên miền được phép.
- Trên Windows, chỉ quy tắc Read và Edit của Claude Code có hiệu lực; Bash không bị rào. Người dùng có thể bắt host từ chối mọi lần chạy không có hàng rào.
- `src-tauri/src/host/tasks/`: task, lần chạy, plan, workflow nhiều giai đoạn, cổng duyệt, monitor, webhook, API, bot và trang điện thoại.

### Mặt ra ngoài

- API HTTP cục bộ với token, cho công cụ khác gửi đề xuất vào hàng chờ.
- Bot Discord và trang điện thoại (`src-tauri/phone-web/`) để duyệt đề xuất từ xa.
- Cổng webhook 47824 ở 127.0.0.1 để GitHub và Linear đánh thức monitor, qua Tailscale Funnel do người dùng tự bật.

## Một lần mở terminal

1. Người dùng mở tab. Trang gọi lệnh Tauri mở terminal.
2. `pty_host.rs` bảo đảm host đang chạy, rồi gửi `spawn` cho host.
3. Host mở PTY và giữ bộ đệm output của session.
4. Output về Desktop qua sự kiện; xterm.js vẽ nó.
5. Desktop đóng thì session vẫn sống. Desktop mở lại thì gửi `attach` và nhận lại bộ đệm.

## Một lần chạy quy trình

1. Desktop gửi `wfrun.start` với workflow, thư mục và việc cần làm.
2. Host tạo một task gốc và một lần chạy quy trình. Lần chạy giữ bản chụp của workflow và các role lúc bắt đầu, nên sửa workflow sau đó không đổi lần chạy này.
3. Host chạy từng giai đoạn. Mỗi bước là một lần chạy `claude` trong hàng rào.
4. Cổng duyệt giữa hai giai đoạn chờ người dùng: Desktop gửi `gate.decide`, hoặc người dùng duyệt trên trang điện thoại.
5. Mọi bước ghi vào `host.db` và nhật ký. Trang Agents đọc chúng để vẽ flow và dòng thời gian.

## Từ vựng

Mỗi từ dưới đây có một nghĩa, kèm tên trong code mà nó chỉ tới. Cột "Khớp với code hôm nay" ghi "chưa có" khi code chưa có thứ đó. Chữ ở cột cuối do chủ sản phẩm chốt ngày 2026-12-11. Chữ trên UI chỉ đổi ở phase dựng thứ đó: Việc ở V1, Đội ở V2, Giao lại ở V9.

Tên lệnh, sự kiện, trường, cap và bảng không đổi, kể cả khi chữ ở đây gọi khác: `task.*` là tên wire của execution (lượt giao), `execution.*` là tên wire của attempt (lần chạy), và `PROTO` vẫn là 1.

Cách viết: kiểu Rust và TypeScript là `Tên` kèm tệp; các thứ khác có tiền tố: `table:` trước tên bảng, `wire:` trước tên lệnh, `event:` trước tên sự kiện, `cap:` trước tên cap. Đường dẫn Rust tính từ `src-tauri/src/`. `node scripts/glossary.check.mjs` (trong `npm run check`) báo lỗi khi một tên không còn trong code.

### Bảng từ

| Từ | Tên v3.0 | Nghĩa | Khớp với code hôm nay | Chữ trên UI hôm nay | Chữ chốt |
| -- | -------- | ----- | --------------------- | ------------------- | -------- |
| **work item** | Task | Đơn vị việc người dùng theo dõi: có tiêu đề, trạng thái, việc cha (nếu có), người nhận (một agent, một Đội hoặc một cách dùng quy trình của phòng ban; một người là tên gõ tay) và tiêu chí nghiệm thu; một hay nhiều execution làm nó. | **Có trên host từ V1-1** (`WorkItem`, `host_proto/item.rs`; `table:work_items`; `wire:item.create`, `wire:item.get`, `wire:item.list`, `wire:item.edit`, `wire:item.move`, `wire:item.close`, `wire:item.block`, `wire:item.link`, `wire:item.unlink`; từ V1-3 thêm `wire:item.board` (thẻ của cả bảng), `wire:item.detail` (chi tiết một Việc), `wire:item.events` (sự kiện theo `corr`), `cap:item.view`, `table:item_costs`; `cap:work_items`; `event:item.created`, `event:item.edited`, `event:item.moved`, `event:item.cancelled`, `event:item.reopened`, `event:item.blocked`, `event:item.unblocked`, `event:item.linked`, `event:item.unlinked`, `event:review.pr_not_kept`, `event:push.url_not_kept`; từ V1-5 `wire:wfrun.start` mang thêm mã Việc khi host có `cap:wfrun.item`: host kiểm Việc và nối gốc của lần chạy vào nó trong cùng lệnh). Từ V2-5 một Việc có thể nêu người nhận có kiểu (`cap:item_assignee`, khóa `assigneeTarget` của `wire:item.create` và `wire:item.edit`; hai cột trống ở bước lưu 37): host kiểm mục tồn tại, ghi tên lúc giao vào chữ người nhận cũ để Desktop cũ vẫn đọc được, tính trạng thái mục lúc đọc, và không cho phép xóa Đội hay cách dùng còn Việc giao tới; giao Việc không bắt đầu gì. Từ V1-3 Desktop đọc nó qua 14 lệnh Tauri (`host_item_*`, `host_audit_*`); từ V1-4 màn Việc vẽ bảng, danh sách, backlog và trang chi tiết (`src/components/viec/`, `src/lib/useViec.ts`), thay bảng ticket khi host có Việc. Thẻ có dấu "cần bạn" (cổng chờ, Plan chờ duyệt, Lượt giao mới nhất hỏng, lần chạy chờ bạn: tính lúc đọc, không bao giờ lưu hay thành trạng thái), tổng chi phí (host giữ bản ghi chi phí theo từng lần chạy ở bước lưu 30, nên Việc không mất chi phí khi lần chạy bị dọn; gỡ nối một Lượt giao thì chi phí của nó rời Việc) và địa chỉ pull request (Việc giữ địa chỉ đã làm sạch kể cả khi lần chạy bị dọn). Gần nhất ở Desktop, không cùng một thứ: `Ticket` (`src/lib/tickets.ts`) và `Card` (`src/lib/taskBoard.ts`). | "Việc" (board phiếu và thẻ) | **Việc** |
| **execution** | Execution | Một phần việc giao cho agent: mục tiêu, thư mục, trần quyền, và các lần chạy nó. | `Task` (`host_proto/task.rs`); `table:tasks`; `wire:task.create`, `wire:task.get`, `wire:task.list`, `wire:task.cancel`, `wire:task.watch`; `event:task.created`, `event:task.updated`; `cap:tasks`; trường `Execution.task_id`, `WorkflowRun.task_id`, `Plan.task_id`. | "Task" | **Lượt giao** (UI vẫn ghi "Task" cho tới khi V1 dựng Việc) |
| **attempt** | Execution Attempt | Một lần chạy của một execution, đánh số 1, 2, 3; là cả hàng `Execution` hôm nay, không chỉ trường `Execution.attempt`. | `Execution` (`host_proto/task.rs`); `table:executions`; `wire:execution.start`, `wire:execution.cancel`; `event:execution.started`, `event:execution.running`, `event:execution.exited`, `event:execution.lost`. | "lần chạy" | **lần chạy**, hiện kèm số (lần 1, 2, 3) |
| **session** | Runtime Session | Một terminal (PTY và tiến trình con) do host giữ, sống lâu hơn cửa sổ; một attempt chạy trên một session, và runtime (Claude) giữ id riêng của nó cho `--resume`. | `Session` (`host/session.rs`); `SessionInfo` (`host_proto/msg.rs`); `Execution.session`; `Execution.runtime_session`; `Execution.claude_session` (cũ hơn); `event:session.spawned`, `event:session.exited`. Không có bảng. | "phiên" (hôm nay) | **phiên terminal**; cuộc trò chuyện Claude là **phiên Claude**; phiên `--bg` là **phiên nền** |
| **agent definition** | Agent Definition | Mô tả có tên, dùng lại được, của một agent: chỉ dẫn, model, effort, skill, đầu vào, đầu ra và khi nào được báo là xong. | `Role` (`host_proto/workflow.rs`); `table:wf_roles`; `wire:role.save`, `wire:role.list`, `wire:role.delete`; bản TypeScript `Role` (`src/lib/framework.ts`). Mới có một phần các trường của v3.0 mục 6.2. | "Role" | **Role** (giữ; tài liệu viết "agent definition" cho cùng thứ cho tới khi V2 thêm trường, lúc đó có thể xem lại) |
| **team** | Team | Nhóm agent definition có tên, có một trưởng nhóm (một trong các thành viên); một agent thuộc nhiều Đội được. Trưởng nhóm chỉ đề xuất: không có quyền nào trên host hay trên màn hình. | **Có trên host từ V2-3** (`Team`, `host_proto/team.rs`; `table:teams`; `wire:team.list`, `wire:team.save`, `wire:team.delete`; `cap:teams`). Từ V2-7 Desktop tạo, sửa và xoá Đội ở Cài đặt › Framework › "Đội và phòng ban" (`src/components/settings/TeamsPart.tsx`), cạnh nó là **phòng ban**. | "Đội" (Cài đặt › Framework) | **Đội** |
| **department** | Department | Nhóm Đội có tên, có một người đứng đầu (bắt buộc, không cần là thành viên của Đội nào); chỉ để gom và gắn nhãn, không cấp quyền. Các Đội của một phòng ban là các Đội nêu nó, chỉ đọc trên phòng ban. | **Có trên host từ V2-3** (`Department`, `host_proto/team.rs`; `table:departments`; `wire:department.list`, `wire:department.save`, `wire:department.delete`; cùng `cap:teams`). Từ V2-7 sửa ở cùng phần với Đội (`src/components/settings/TeamsPart.tsx`). | "Phòng ban" | **Phòng ban** (chữ của người đứng đầu: "người đứng đầu"; của Đội: "trưởng nhóm") |
| **workflow use** | Workflow Use | Cách một phòng ban (và tùy chọn một Đội của nó) dùng một quy trình: hoặc một quy trình của ikeTerm kèm 1 đến 4 thư mục đã duyệt chỉ để THU HẸP một lần chạy bắt đầu từ cách dùng đó, hoặc quy trình riêng của một repo, chỉ là NHÃN (mã repo và tên file: host không bao giờ chạy hay đọc nó). Không có tên riêng; không cấp thư mục hay quyền cho lần chạy; không tự bắt đầu gì. | **Có trên host từ V2-4** (`WorkflowUse`, `host_proto/workflow_use.rs`; `table:workflow_uses`; `wire:workflow_use.list`, `wire:workflow_use.save`, `wire:workflow_use.delete`; `cap:workflow_uses`). Từ V2-7 Desktop tạo, sửa và xoá ở Cài đặt › Framework › "Cách dùng quy trình" (`src/components/settings/UsesPart.tsx`); từ cách dùng, Desktop chưa bắt đầu lần chạy nào. | "Cách dùng quy trình", hai loại "Quy trình của ikeTerm" và "Quy trình riêng của repo" | **Cách dùng quy trình** (quyết định V2-7 Q31 a, advisor theo ủy quyền của PM, 2026-12-21, PM có thể đổi; cùng chữ với lời từ chối của host) |
| **agent board** | Agent Board | Một layout của màn Agents cho thấy, với mỗi agent có định nghĩa, nhóm theo phòng ban và Đội, điều HOST nói: trạng thái, số liệu cộng dồn host giữ, các Việc nó giữ và dấu trên thẻ khi người nhận không còn dùng được. Chỉ đọc (không sửa định nghĩa, Đội hay cách dùng, không đổi trạng thái agent); giao một Việc cho agent hay Đội từ đây chỉ ghi người nhận và không bắt đầu gì. Dòng hoạt động của agent là chữ cố định "host này chưa báo hoạt động" cho tới khi host có lệnh trả nó. | **Chưa có kiểu riêng trên host**: bảng dựng ở Desktop từ `cap:agent_defs`, `cap:teams`, `cap:workflow_uses` và `cap:eval.stats`; từ V2-8 ở `src/components/agents/AgentBoard.tsx`, `src/lib/agentBoard.ts` và `src/lib/leaveBacklog.ts`. | "Bảng agent" (Agents › Cách xem) | **Bảng agent** (quyết định V2-8 D104, advisor theo ủy quyền của PM, 2026-12-21, PM có thể đổi) |
| **delegation** | Delegation | Một agent giao một phần việc của nó cho agent khác, trong giới hạn agent cha đặt: phạm vi, cap, ngân sách, hạn, quy tắc xong. | **Chưa có** bản ghi riêng. Ba dạng một phần: bước của plan (`Step`, `PlanLink`, trong `host_proto/task.rs`); bước của workflow (`RunLink`); việc con do agent đề xuất (`host/tasks/subtask.rs`, trường `Task.origin`). `cap:delegation` phủ cổng duyệt và plan: xem bảng xung đột. | "Task con"; "Plan" | **Giao lại** |
| **host** | Host (và Daemon: cùng một thứ ở đây) | Tiến trình `iketerm-host` của một thư mục dữ liệu, trên máy này hoặc máy khác, chạy terminal và attempt khi cửa sổ đóng. | `HostInfo` (`host_proto/auth.rs`); `RemoteHost` (`remote_hosts.rs`); `HostStatus` (`src/types.ts`); `HostRuntime` (`host/lifecycle.rs`); `Hello` (`host_proto/msg.rs`), `wire:hello`. Không có bảng. | "Host", "Host từ xa" | **Host** (giữ) |
| **host id (ổn định)** | không có | Id của một host, tạo một lần cho mỗi thư mục dữ liệu, giữ qua các lần khởi động. Chỉ để nhận ra host trong nhật ký; không phải bí mật và không hiện trên UI. | `host_uid` ở `HostInfo.host_uid` (`host_proto/auth.rs`), `EventLog.host_uid` (`host/eventlog.rs`); tên trong `host.json` và dòng nhật ký là `field:hostUid`; tệp `host.uid` (`UID_FILE` trong `host/lifecycle.rs`); `Hello.host_uid` (`host_proto/msg.rs`). Không có bảng. | không có | **host id**; viết `host_uid`, không viết `host` hay `hostId` (xem bảng xung đột) |
| **repo id** | không có | Id ổn định của một repo: URL của `origin` đã chuẩn hóa; không có `origin` thì đường dẫn của worktree chính. Tính mỗi lần cần, không lưu. Từ V1-1 một Việc trả nó như nhãn (`WorkItem.repo_id`, tính lúc đọc từ đường dẫn của worktree chính); không bao giờ là phạm vi quyền. | `fn:repo_id` (`host/repoid.rs`). Không có bảng, không có trường, không có lệnh wire. | "repo" | **repo id** (UI vẫn gọi là "repo") |
| **audit record** | không có | Bản ghi chỉ thêm, không sửa, của các quyết định (Việc, cổng duyệt, Plan, quyết định của lần chạy quy trình): mỗi dòng nối với dòng trước bằng một mã ký bằng khóa trong Keychain đăng nhập (chỉ macOS trong V1-2), ghi cùng giao dịch với trạng thái nó đổi. Không có chữ của Việc, không có bí mật. Giữ một năm, tách khỏi nhật ký sự kiện (30 ngày). Máy không có kho khóa vẫn ghi, đánh dấu không chống sửa. | `table:audit_log` (`host/store/audit.rs`); `wire:audit.list`, `wire:audit.verify`; `cap:audit`; `event:audit.head`, `event:audit.prune_refused`; kiểu `AuditEntry`, `AuditList`, `AuditVerifyOk` (`host_proto/audit.rs`). | không có | **nhật ký kiểm toán** (UI chưa có; V1-4 vẽ màn hình) |
| workflow run (từ phụ) | Workflow Execution | Một lần chạy của một workflow: các giai đoạn, bước và cổng duyệt; nó giữ một execution làm gốc. | `WorkflowRun` (`host_proto/workflow.rs`); `table:wf_runs`, `table:wf_run_stages`, `table:wf_run_steps`; `wire:wfrun.start`; `RunLink`. | "Quy trình {id}", "lần chạy quy trình" | **lần chạy quy trình** (giữ) |
| run (từ phụ) | không có | Không phải từ được định nghĩa. Ở đây "run" chỉ là động từ hoặc một phần của "workflow run"; danh từ cho một đơn vị việc của agent là **attempt**. | `RunMode`, `RunState`, `RunOutcome`, `RunPhase`, `RunStage`, `RunStep`, `RunTrace` đặt tên cho các phần của một attempt hay của một workflow run, và giữ tên. | "lần chạy" | **lần chạy** chỉ cho attempt; workflow run là "lần chạy quy trình" |
| task (từ phụ) | không có | Viết hoa "Task" chỉ cho `Task` của host; Task của v3.0 luôn là "work item". | xem bảng xung đột | "Task", "Việc" | work item là **Việc**, `Task` của host là **Lượt giao** |

### Bảng xung đột

Một từ đang chỉ nhiều thứ trong code hay UI hôm nay. Cột cuối ghi nghĩa duy nhất glossary giữ.

| Từ | Nghĩa hôm nay | Bằng chứng | Quy tắc |
| -- | ------------- | ---------- | ------- |
| Task | (1) `Task` của host, v3.0 gọi là Execution | `Task` (`host_proto/task.rs`); UI "Task" ở `src/components/AgentsBoard.tsx` | tài liệu tiếng Anh viết "execution", tiếng Việt viết "lượt giao"; tên Rust vẫn là `Task` |
| Task | (2) Task của v3.0, tức work item | `docs/product-goal-v3.0.md` mục 13.1; không có trong code | tiếng Anh viết "work item", tiếng Việt viết "Việc" |
| Task | (3) UI tiếng Anh dịch "Việc" (phiếu hoặc thẻ) thành "Task" | `src/lib/en.ts` | "Việc" là chữ của work item; bản dịch "Task" cho "Việc" sửa khi V1 dựng work item |
| Task | (4) văn bản người dùng gõ, `{{task}}` trong bước workflow | `src/lib/stageScript.ts` | "văn bản của bước"; không đổi |
| Task | (5) lệnh nền của Claude, `BackgroundTask` (UI "Tác vụ nền") | `BackgroundTask` (`src/types.ts`); `src/components/TasksPanel.tsx` | không bao giờ gọi là "task": gọi "lệnh nền" |
| Task | (6) công cụ `Task` của Claude Code, một lệnh gọi mở subagent | `src/lib/chatMessages.check.ts` | không phải chữ của ikeTerm; viết "Task tool" |
| Run, "lần chạy" | một attempt (`Execution`) và một workflow run (`WorkflowRun`); `docs/guide/02-kien-truc.md` ở trên gọi cả hai là "lần chạy" | `src/components/HostTasksView.tsx`; `src/lib/en.ts` | "lần chạy", kèm số, là attempt; "lần chạy quy trình" là workflow run |
| Session ("phiên" hôm nay) | (1) `Session`, một PTY của host; (2) cuộc trò chuyện Claude, có id (`AgentInfo.sessionId`, `PastSession`, `Execution.claude_session`); (3) `SavedSession`, bố cục tab đã lưu; (4) phiên `--bg` của Claude, `BackgroundSession` (UI "Phiên nền", hôm nay) | `Session` (`host/session.rs`); `AgentInfo` (`src/types.ts`); `PastSession` (`src/types.ts`); `SavedSession` (`src/lib/session.ts`); `BackgroundSession` (`src/types.ts`) | "session" chỉ nghĩa (1), viết **phiên terminal**; (2) là "runtime session", **phiên Claude**; (3) là "saved layout"; (4) là "background session", **phiên nền**. Văn bản và chữ UI mới không viết "phiên" đứng một mình |
| Agent | (1) một Claude đang chạy trong tab (`AgentInfo`, UI "Agent cần bạn"); (2) tệp `.claude/agents` của repo (UI "Agent của repo"); (3) một `Role`; (4) một subagent (`Subagent`) | `AgentInfo` (`src/types.ts`); `Subagent` (`src/types.ts`); `src/lib/en.ts` | "agent" đứng một mình được dùng trong văn xuôi; một định nghĩa là "agent definition"; một agent đang chạy là "agent session", hoặc "agent instance" khi nó có (còn mở, D3) |
| Role | (1) `Role` của workflow, tức cả Agent Definition của v3.0; (2) ở v3.0 mục 6.2, "Role" chỉ là một trường của Agent Definition; (3) vai của một cột board (UI "Vai trò"); (4) kiểu của chính host, có chạy thường trực hay không (UI "chưa có vai trò") | `Role` (`host_proto/workflow.rs`); `src/lib/en.ts` | "Role" là agent definition của hôm nay cho tới V2; (3) là "vai của cột"; (4) là "chế độ host" trong văn xuôi |
| Team | (1) nhóm agent của v3.0; (2) chú thích gọi tập role của workflow là "team" (`host_proto/workflow.rs`, `src/lib/framework.ts`); (3) "team" của một issue ở tracker (`src/lib/linear.ts`); (4) đội phát triển của `.claude/agents` và CLAUDE.md | như đã nêu | "team", tức **Đội**, chỉ nghĩa (1); (3) là "team của tracker"; (4) là "đội dev" |
| Delegation | (1) `cap:delegation` và chú thích "The delegation contract" trên `Grant` (`host_proto/task.rs`): trần quyền chủ sản phẩm cho một lần chạy, cộng plan và cổng duyệt; (2) v3.0 mục 7.3: agent giao việc cho agent khác | `Grant` (`host_proto/task.rs`); `Hello` (`host_proto/msg.rs`) | "delegation", tức **Giao lại**, chỉ nghĩa (2). Nghĩa (1) là "grant" trong văn xuôi; cap vẫn tên `delegation` trên wire |
| Host | (1) tiến trình; (2) máy nó chạy trên; (3) `EventLog.host`, số tiến trình ghi là `host` trong phong bì sự kiện; (4) `Placement.host` (`local` hoặc một tên); (5) id Desktop tự đặt cho một host (`RemoteHost.id`, `hostId` ở sự kiện `task-event` và `host-lost`); (6) id ổn định của host, `host_uid` | `EventLog` (`host/eventlog.rs`); `Placement` (`host_proto/task.rs`); `RemoteHost.id` (`remote_hosts.rs`); `HostInfo.host_uid` (`host_proto/auth.rs`) | "host" chỉ nghĩa (1); (2) là "máy"; (3) là "pid của host"; (5) là "id host của Desktop", và nó **không phải** host id ổn định; (6) là **host id**, viết `host_uid`, không viết `host` hay `hostId` |

## Sự kiện của host

Bảng này đặt 17 tên sự kiện của `docs/product-goal-v3.0.md` mục 13.2 cạnh các kind mà host ghi vào nhật ký hôm nay (khảo sát: `docs/product-goal-v3-discovery.md` mục 4.3). Cột giữa dùng cách viết `event:` của mục trên, nên `node scripts/glossary.check.mjs` báo lỗi khi một kind không còn trong code. Kind dựng từ tham số (`wfrun.<trạng thái>`, `plan.<trạng thái>`) được kiểm ở chỗ dựng; `event:monitor.*` là cả họ. Tên v3.0 chưa phải tên wire: tên hôm nay không đổi.

Mỗi dòng nhật ký mới là `{ v, id, seq, ts, host, hostUid, session, type, data }`, thêm `corr` và `cause` khi có. Từ V1-1 host điền `corr` bằng id của Việc trên các sự kiện `item.*` và trên `task.*`, `execution.*` của một Lượt giao đã liên kết với Việc, từ V1-3 cả `gate.*`, `plan.*`, `wfrun.*` của chuỗi đó (trừ `wfrun.pruned`, `push.done`, `push.failed`, `review.pr_created`); `cause` chưa ai điền. `id` là id của dòng; `hostUid` là host id ổn định; `host` vẫn là pid, một số. Dòng cũ không có `id` và `hostUid`, và vẫn đọc được. Nhật ký không chứa nội dung terminal.

| Tên v3.0 | Kind host ghi hôm nay | Ghi chú |
| -------- | --------------------- | ------- |
| `task.created` | `event:item.created`, `event:task.created` | `event:item.created` là Việc được tạo (V1-1); `event:task.created` vẫn là Lượt giao được tạo. |
| `task.assigned` | `event:item.linked`, `event:item.unlinked` | Một Lượt giao được nối với Việc hay gỡ ra; chưa có người nhận là agent. |
| `task.started` | `event:item.moved`, `event:task.updated` | `event:item.moved` là Việc đổi trạng thái; `event:task.updated` là Lượt giao, một kind cho mọi đổi trạng thái. |
| `agent.spawned` | chưa có | `event:agent.status` là trạng thái một phiên Claude trong terminal, không phải danh tính agent. |
| `agent.delegated` | `event:subtask.proposed`, `event:plan.step` | Một đề xuất và một bước, chưa phải Giao lại có agent cha và con. |
| `execution.dispatched` | chưa có | Host tự bắt đầu lần chạy; không có bước giao riêng. |
| `execution.started` | `event:execution.started`, `event:execution.running` | |
| `execution.output` | chưa có, cố ý | Nhật ký không bao giờ chứa output; output nằm ở bộ đệm của phiên terminal. |
| `execution.waiting` | `event:execution.state` | Với trạng thái `waiting`; chỉ lần chạy có terminal hoặc hook báo. |
| `execution.failed` | `event:execution.exited`, `event:execution.lost` | Một kind kết thúc, kết quả nằm trong `data`. |
| `execution.completed` | `event:execution.exited` | Như trên. |
| `workflow.node.started` | `event:wfrun.step` | Một kind, trạng thái nằm trong `data`. |
| `workflow.node.completed` | `event:wfrun.step` | Như trên. |
| `host.connected` | `event:host.started`, `event:client.attached` | |
| `host.disconnected` | `event:host.stopping`, `event:host.stopped`, `event:client.detached` | |
| `approval.requested` | `event:gate.created`, `event:api.requested`, `event:monitor.proposed`, `event:phone.proposed`, `event:plan.proposed`, `event:subtask.proposed`, `event:note.proposed` | Bảy kind, chưa có kind chung. |
| `approval.granted` | `event:gate.decided`, `event:api.approved`, `event:plan.approved`, `event:phone.decided`, `event:phone.web_decided`, `event:monitor.rule_approved` | Như trên. |

Kind host ghi mà v3.0 không liệt kê:

- `event:item.edited`, `event:item.cancelled`, `event:item.reopened`, `event:item.blocked`, `event:item.unblocked`: các đổi của Việc (V1-1). `data` chỉ có id và tên trường đổi, không bao giờ nội dung Việc.
- `event:audit.head`: mỗi dòng kiểm toán mới ghi một sự kiện `{ n, link }` (số dòng và mã liên kết, không phải khóa) để phát hiện cắt đuôi trong 30 ngày của nhật ký; `event:audit.prune_refused`: lần cắt bớt bị từ chối vì chuỗi có chỗ hỏng, chỉ `{ n }`. Nội dung quyết định không vào sự kiện.
- `event:host.uid_renewed`: host làm lại host id vì tệp `host.uid` có nhưng rỗng, cụt hay không phải id. `data` luôn là `{}`; nội dung tệp không vào sự kiện.
- `event:sandbox.set`, `event:desktop.key_added`, `event:desktop.key_accepted`, `event:desktop.key_removed`.
- `event:execution.tool_denied`, `event:execution.usage`, `event:execution.limit`.
- `event:wfrun.resumed`, `event:wfrun.round`, `event:state.reconciled`, `event:review.pr_created`.
- `event:session.spawned`, `event:session.exited`.
- Cả họ: `event:monitor.*`, `event:webhook.*`, `event:phone.*`, `event:ext.*`, `event:note.*`.

## Kiểm một thay đổi

- Kiểu TypeScript: `npx tsc --noEmit`.
- Kiểm đơn vị và tài liệu: `npm run check`. Lệnh này chạy các tệp `src/lib/*.check.ts` và các script kiểm trong `scripts/`.
- Rust: `cargo test` và `cargo clippy --all-targets -- -D warnings` trong `src-tauri`. Kiểm thêm bản host không giao diện: `cargo clippy --no-default-features --lib --bin iketerm-host -- -D warnings`.
- Tiến trình host thật: `cargo test --test host_process`.
- e2e giao diện: Playwright trong `e2e/`. Giao diện React chạy trong Chromium; phía Rust được giả bằng `e2e/mock.ts`. Chạy một test: `npx playwright test e2e/app.spec.ts -g "<tên test>" --workers=1`.
- e2e app thật: `e2e-real/`, WebdriverIO với tauri-driver, trên macOS, Windows và Linux. Workflow `real-app-e2e.yml` chạy tay, mỗi phase một lần.
- Test với Claude thật là test Rust bị `ignore`. Chỉ chạy tay, từng test một, với model nhỏ nhất.
- CI (`ci.yml`) chạy kiểu, kiểm, clippy, test Rust trên ba hệ điều hành, và e2e giao diện.

## Tài liệu

- `docs/<module>.html`: trang flow của từng module. Mỗi flow có cách kích hoạt, kết quả, test e2e và quyết định.
- `docs/p*-spec.md` và các spec khác: thiết kế và quyết định của từng phase.
- `docs/frd/`: FRD của từng module, đọc ở Cài đặt › Tài liệu.
- Phần "Yêu cầu theo flow" của FRD được `node scripts/frd.mjs` chép từ trang flow. Sửa trang flow rồi chạy lệnh đó; đừng sửa phần chép tay.
- `node scripts/frd.mjs --check` (trong `npm run check`) báo lỗi khi:
  - FRD chậm hơn trang flow của nó;
  - một lệnh của host chưa có trong FRD nào;
  - FRD nêu test e2e hay test Rust không có thật;
  - FRD có liên kết tương đối, vì liên kết đó không dẫn tới đâu trong app.
- Thêm một lệnh host thì thêm nó vào FRD của module, kèm test kiểm nó.

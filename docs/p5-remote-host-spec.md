# Phase 5: Remote host (spec)

Ticket: IKE-155 (W0). Epic: IKE-105. Ngày: 2026-12-05. Trạng thái: spec đã chốt với người dùng, chưa có code.

## 1. Mục tiêu và ngoài phạm vi

**Mục tiêu.** Agent chạy trên một máy khác (server, máy build, máy ở nhà) trong khi Desktop ở máy này điều khiển: giao Task, chạy workflow, xem kết quả, duyệt gate, hủy. Cùng giao thức host của Phase 0 đến 4; chỉ thêm đường vận chuyển và việc chọn host.

**Ngoài phạm vi.** Terminal tương tác (PTY) từ xa, bot, API và webhook (Phase 7), SDK (Phase 6), host nhận kết nối từ nhiều người dùng, tự cài hay tự cập nhật host trên máy từ xa, mở cổng mạng.

## 2. Quyết định của người dùng (2026-12-05)

| Câu hỏi | Quyết định |
| --- | --- |
| Đường vận chuyển | **SSH + cầu stdio.** Desktop chạy `ssh user@máy iketerm-host proxy`; lệnh `proxy` nối stdio vào socket cục bộ của host trên máy đó. Host không mở cổng mạng. |
| Ai cài host trên máy từ xa | **Người dùng tự cài.** Desktop chỉ nối, chào `hello`, kiểm phiên bản, và báo cách cài nếu không khớp. |
| Host từ xa chạy gì | **Agent headless và workflow** (Task, Execution, Plan, workflow, gate). Không có terminal tương tác từ xa. |
| Chọn host ở đâu | **Danh sách host trong Settings** (thêm, thử kết nối, xóa) và **ô chọn host** trong hộp thoại Chạy quy trình và tạo Task; mặc định là máy này. |

## 3. Hiện trạng đã kiểm

- Host là tiến trình của chính ứng dụng: `iketerm --host --data-dir <dir>` (`src-tauri/src/lib.rs`, `host/lifecycle.rs`). Nghe trên socket Unix `<dữ liệu>/host.sock` (macOS, Linux, quyền `0600`) hoặc named pipe (Windows, tên băm từ thư mục dữ liệu), qua `interprocess` (`host/transport.rs`).
- Xác thực: token 16 byte trong `<dữ liệu>/host.json` (`0600`); lệnh đầu tiên phải là `hello` kèm token (`docs/p0-host-spec.md` 5.1, 11). Không có cổng TCP.
- Desktop giữ **một** kết nối (`HostLink` trong `pty_host.rs`) và nhận push `task-event`, `host-lost`.
- `Placement` là `{ host, cwd }`, hiện chỉ nhận `host: "local"` (`docs/p3-orchestrator-spec.md`): trường `host` có sẵn cho phase này.
- Gate và Plan chỉ được quyết định bởi máy khách tự xưng `desktop` (tên khai trong `hello`), lệnh ghi role và workflow cũng vậy.
- Mỗi host có `host.db` và nhật ký sự kiện riêng; Task id, run id sinh cục bộ nên **không duy nhất giữa các host**.

**Phát hiện quan trọng:** host chạy bằng chính tệp thực thi của ứng dụng Tauri, nên máy chủ không có màn hình phải có thư viện giao diện (webkit2gtk, GTK trên Linux) mới chạy được, hoặc cả ứng dụng 100 MB chỉ để lấy host. Cần một tệp `iketerm-host` nhỏ, không phụ thuộc giao diện (W1).

## 4. Thiết kế

### 4.1. `iketerm-host`: tệp thực thi độc lập

- Một target `bin` riêng, link thư viện host nhưng không link Tauri (tách bằng feature hoặc crate nhỏ). Lệnh con: `run` (giống `--host` hiện nay), `proxy`, `version`.
- `proxy` đọc `host.json` **trên máy từ xa**, nối vào socket cục bộ, gửi token ở phía đó, rồi chuyển byte giữa stdio và socket. **Token không bao giờ đi qua mạng**: ai vào được qua SSH (khóa SSH) là người dùng của máy đó, đúng mô hình quyền hiện nay (cùng người dùng hệ điều hành).
- Nếu host chưa chạy, `proxy` khởi động nó (như Desktop làm ở 9.1 của spec P0) rồi nối.
- Ba hệ điều hành: macOS, Linux, Windows; tệp cho CI tải về như artifact.

### 4.2. Vận chuyển ở Desktop

- Một `Transport` có hai kiểu: cục bộ (như nay) và SSH (tiến trình con `ssh -T -o BatchMode=yes -o ServerAliveInterval=15 ... iketerm-host proxy`). Khung dữ liệu giữ nguyên (`docs/p0-host-spec.md` 5.2); `hello` do Desktop gửi như cũ, token để trống ở kiểu SSH vì `proxy` đã làm.
- `BatchMode=yes`: không hỏi mật khẩu; chỉ khóa (ssh-agent hoặc tệp khóa). Kiểm tra khóa máy chủ nghiêm (`StrictHostKeyChecking` mặc định của người dùng, không bao giờ `no`). Lỗi ssh được trả nguyên văn đã lọc, không kèm biến môi trường.
- Mất kết nối (mạng rớt, ssh chết): host từ xa **vẫn chạy**, agent chạy tiếp; Desktop báo mất kết nối riêng cho host đó, nối lại theo bước lùi, và đồng bộ lại từ `task.list` và nhật ký sự kiện khi nối được.
- Phiên bản: `hello` trả `proto` và `version` của host; khác `proto` thì từ chối nối và báo "cài `iketerm-host` bản X trên máy đó".

### 4.3. Nhiều host

- `HostLink` thành một tập kết nối, khóa theo `hostId` (`local` hoặc id của host đã thêm). Mọi lệnh và push mang `hostId`.
- Id Task, run, gate chỉ duy nhất trong một host: phía Desktop khóa mọi thứ bằng `(hostId, id)`.
- Danh sách host lưu trong cấu hình Desktop: `{ id, tên, destination (user@máy), port, tệp khóa (đường dẫn, tùy chọn), đường dẫn iketerm-host (tùy chọn) }`. **Không lưu mật khẩu hay khóa riêng.**
- Màn hình Agents và Quy trình gộp mọi host, mỗi dòng có nhãn host; hộp thoại Chạy quy trình và tạo Task có ô chọn host.

### 4.4. Đặt chỗ chạy (`Placement`)

- `Placement.host` nhận id host. `cwd` là đường dẫn **trên máy từ xa**: Desktop không kiểm tra thư mục cục bộ, để người dùng gõ; host kiểm tra thư mục tồn tại và nằm trong `dirs` của Grant.
- Danh sách repo và agent của repo (`.claude/agents`) đọc **ở máy từ xa**; ở W4 chưa làm chọn thư mục từ xa bằng cửa sổ, chỉ nhập đường dẫn.
- Claude trên máy từ xa dùng tài khoản đã đăng nhập ở đó; Desktop không gửi khóa hay token của máy này.

### 4.5. Bảo mật

- Không cổng mạng mới; toàn bộ xác thực và mã hóa do SSH. Host từ xa vẫn chỉ nhận máy khách cục bộ (qua `proxy`).
- Danh tính `desktop` tự khai: qua SSH, người nối được đã có quyền của người dùng trên máy đó, nên không thêm quyền mới; ghi vào spec như ở Phase 3.
- Biến môi trường (`env`, `envRemove`) và tài khoản không gửi sang host từ xa mặc định; `account` là đường dẫn cục bộ nên bị bỏ ở host từ xa.
- Nhật ký và push không chứa bí mật (như P0); thêm: nhật ký của Desktop ghi `hostId` và lỗi ssh đã lọc, không ghi lệnh ssh đầy đủ.
- Quyền ghi role, workflow, Framework, `gate_decide`: vẫn chỉ máy khách `desktop`; mỗi host từ xa có workflow và role riêng, nhập từ Framework khi chọn host lần đầu (như `framework_import` hôm nay, cho từng host).

### 4.6. Kiểm thử

- Đơn vị và CI ba hệ điều hành: `proxy` (nối, chuyển byte, host chưa chạy thì khởi động), `Transport` với tiến trình con giả, nối lại, kiểm `proto`.
- Không cần sshd thật trong CI: cấu hình `sshCommand` cho phép thay `ssh` bằng một tệp lệnh chạy thẳng `iketerm-host proxy` ở máy này ("host vòng"). Kiểm bằng sshd thật chỉ làm tay một lần ở QA (Linux hoặc macOS vào chính máy này qua `ssh localhost`), và **ghi rõ là chưa kiểm** cho Windows tới khi có máy thật.

## 5. Gói công việc

| Gói | Nội dung | Phụ thuộc |
| --- | --- | --- |
| W1 | `iketerm-host` độc lập (không Tauri), lệnh `run`, `proxy`, `version`; artifact CI ba hệ điều hành | |
| W2 | Transport SSH ở Desktop: tiến trình con, `hello`, kiểm `proto`, mất và nối lại, `sshCommand` cho test | W1 |
| W3 | Danh sách host trong Settings: thêm, thử kết nối, xóa; lưu cấu hình; không lưu bí mật | W2 |
| W4 | Nhiều host trong `HostLink`, `hostId` trong lệnh và push, `Placement.host`, ô chọn host ở hộp thoại, nhãn host trong Agents và Quy trình | W2, W3 |
| W5 | Bảo mật và chính sách: env và account không sang host từ xa, nhập Framework theo host, ghi rõ danh tính | W4 |
| W6 | Kiểm ba hệ điều hành: `e2e-real` với host vòng, tài liệu, HANDOFF | W5 |
| QA | Một vòng: xem xét độc lập, bảo mật, một lần ssh thật qua `localhost`, một lần chạy Claude thật qua host vòng | W6 |

## 5b. W1 đã làm (IKE-156, 2026-12-05)

- Cách tách: feature `gui` (mặc định bật) trong `src-tauri/Cargo.toml` đặt `tauri` và các plugin thành phụ thuộc tùy chọn; mô-đun giao diện (`pty_host`, `claude`, `git`, `monitor`, `browser`, `usage`...) và các hàm nhận `AppHandle` nằm sau `#[cfg(feature = "gui")]`. Host (`host`, `host_proto`) không đổi. Build host: `cargo build --release --no-default-features --bin iketerm-host`; bản ứng dụng (`iketerm`) có `required-features = ["gui"]`.
- `iketerm-host run [--data-dir D] [--resident]` (cũng nhận `--host` để `ensure_host` khởi động được), `proxy [--data-dir D]`, `version`. Thư mục dữ liệu mặc định: `~/.iketerm`.
- `proxy`: `ensure_host` (khởi động host nếu chưa chạy), đọc khung đầu từ stdin (phải là `hello`), **thay token bằng token của `host.json` trên máy này**, rồi chép byte hai chiều; một bên đóng thì tiến trình thoát, host vẫn chạy. Mã nguồn: `src/host/proxy.rs`.
- Không có trong `iketerm-host`: hook tương tác của Claude (`adapter_hook`, `primary`) vì host từ xa chỉ chạy agent headless.
- CI: job `host-binary` trên ba hệ điều hành (clippy `--no-default-features`, build release, chạy `version`, Linux kiểm `ldd` không có webkit/gtk, tải artifact `iketerm-host-<OS>`). Runner Linux của job này **không** cài thư viện giao diện.
- Kiểm: `tests/host_process.rs` (`the_host_only_binary_is_started_by_a_client_and_answers_as_a_whole_host`, `the_proxy_joins_stdio_to_the_host_and_adds_the_token_itself`).

## 5c. W2 đã làm (IKE-157, 2026-12-05)

Quyết định của người dùng: W2 chỉ làm lõi Rust (chưa nối Tauri, HostLink hay giao diện: W3, W4); mất kết nối thì nối lại bước lùi 1s đến 30s, không bỏ cuộc, trừ lỗi dứt khoát.

- `HostClient::over(reader, writer, guard, token, ...)` (`host/client.rs`): máy khách trên bất kỳ cặp luồng byte nào; kiểu cục bộ (socket) và kiểu SSH dùng chung một đường code `hello`. `guard` bị hủy cùng máy khách (tiến trình `ssh` bị kết thúc).
- `host/remote.rs`: `HostSpec { destination, port, identity, host_path, ssh_command }` (không mật khẩu, không khóa riêng; `identity` là đường dẫn tệp khóa). `command()` dựng `ssh -T -o BatchMode=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=3 [-p] [-i ... -o IdentitiesOnly=yes] -- <đích> <iketerm-host> proxy`; **không bao giờ** có `StrictHostKeyChecking`. Đích có dạng tùy chọn (`-o...`), có khoảng trắng, `;`, `$(`... bị từ chối; đường dẫn `iketerm-host` chỉ nhận `A-Za-z0-9_./~-`.
- `ssh_command` thay **nguyên cả lệnh** (chương trình và đối số), nên test chạy "host vòng" `iketerm-host proxy --data-dir D` giống nhau trên cả ba hệ điều hành, không cần sshd.
- `connect(spec)`: `hello` không token (proxy điền). Lỗi dứt khoát (không thử lại): chương trình không chạy được, `proto` khác (báo "cài iketerm-host bản X ở máy đó"), `hello` bị từ chối, ssh nói `Permission denied`, `Host key verification failed`, `REMOTE HOST IDENTIFICATION HAS CHANGED`, `not found`. Còn lại (mạng rớt, hết thời gian) thì thử lại. Lỗi ssh trả về là 5 dòng stderr cuối, bỏ ký tự điều khiển, mỗi dòng tối đa 300 ký tự; không kèm lệnh hay biến môi trường.
- `Remote::start(spec, on)`: vòng nối: `Connected` (rồi `Remote::client()` có máy khách để chủ xin `task.list`), `Host(event)` cho mọi push, `Lost`, `Retrying { attempt, seconds, error }`, `Failed(message)` khi dứt khoát. Chờ 1, 2, 4, 8, 16, 30, 30... giây. `stop()` kết thúc trong 0,5 giây; host từ xa vẫn chạy.
- Kiểm: 7 test đơn vị (`host::remote`), 3 test tiến trình (`a_client_reaches_a_host_through_the_ssh_transport...`, `a_remote_connects_loses_the_host_and_connects_again`, `a_key_that_ssh_refuses_ends_the_tries...`).
- Chưa làm (W4): đồng bộ lại thật từ `task.list` ở phía dùng; mất kết nối không có ở `LinkCore` cục bộ hôm nay (host cục bộ mất thì không nối lại).

## 5d. W3 đã làm (IKE-158, 2026-12-05)

Quyết định của người dùng: lần đầu nối mà khóa máy chủ SSH chưa biết thì hiện lệnh để chạy tay (có nút Sao chép), không bao giờ tắt kiểm tra khóa; form có Tên và `user@máy`, mục Nâng cao có cổng, tệp khóa, đường dẫn `iketerm-host`.

- Mục Settings "Host từ xa" (`components/settings/RemoteHosts.tsx`, nhóm Agent và worktree): thêm, sửa, xóa (hỏi trước), "Thử kết nối". Dùng component của design system (Card/SettingRow, Dialog, Field, Collapsible, Alert, CodeBlock, Badge, Button).
- Lưu ở `<dữ liệu>/remote-hosts.json` (`src/remote_hosts.rs`), tệp riêng, ghi nguyên tử; tệp hỏng thì danh sách rỗng, không sập. Mỗi host: `id`, `name`, `destination`, `port`, `identity` (đường dẫn tệp khóa), `hostPath`. Không có trường mật khẩu, khóa hay lệnh.
- `sshCommand` (thay cả lệnh) **không** nằm trong `RemoteHost`: trang không thể đặt chương trình để chạy; test đã kiểm một trường `sshCommand` gửi lên bị bỏ.
- Lệnh Tauri: `remote_hosts`, `remote_host_save` (kiểm lại bằng chính `remote::command`), `remote_host_delete`, `remote_host_probe` (chờ tối đa 15 giây, ngoài luồng trang).
- Kết quả thử: `kind` = `ok`, `hostkey`, `auth`, `missing`, `proto`, `network`, `invalid` (`remote::kind`). `hostkey` hiện dòng `ssh [-p] [-i] user@máy true` để chạy một lần; `auth` bảo dùng ssh-agent hoặc tệp khóa; `missing` bảo cài `iketerm-host`; `proto` hiện câu "cài iketerm-host bản X". Thử kết nối khởi động `iketerm-host` trên máy đó nếu chưa chạy (việc của `proxy`).
- Kiểm: 4 test Rust (`remote_hosts`) và 1 test `remote::kind`; `remoteHosts.check.ts`; e2e "Settings > Remote hosts" (thêm có kiểm lỗi, thử kết nối ba kiểu, dòng khóa lần đầu, sửa giữ id, xóa có hỏi).
- Chưa kiểm: thử kết nối với `ssh` thật (QA); chưa có chỗ chọn host khi chạy (W4).

## 5e. W4a đã làm (IKE-159, 2026-12-05)

Quyết định của người dùng: tách W4 làm hai (W4a lõi Rust, W4b giao diện, IKE-163); trang khóa mọi thứ bằng `(hostId, id)`, không dùng tiền tố id.

- `HostLink` giữ máy này và một tập host từ xa (`Slot` mỗi host: `Remote` của W2, `LinkCore` dựng trên kết nối đang có, trạng thái). `core_for(Some(id))` kết nối lần đầu khi cần (chờ tối đa 30 giây), `None` hoặc `local` là máy này. Trạng thái `RemoteState`: `connecting`, `connected`, `retrying`, `lost`, `failed`.
- 31 lệnh Tauri của Task, workflow, gate, plan, role, runtime nhận thêm `hostId` (tùy chọn; bỏ trống là máy này, nên trang hiện tại chạy như cũ). Terminal (`pty_*`, `execution_start`) vẫn chỉ máy này. Hai lệnh mới: `host_connect(hostId)` (nối và trả trạng thái; gọi lại sau lỗi dứt khoát thì thử lại từ đầu) và `host_disconnect(hostId)`.
- Mọi push mang `hostId`: `task-event` và `host-lost` (máy này là `local`); sự kiện mới `host-state` `{ hostId, state, ... }` cho host từ xa (kết nối, mất, thử lại, hỏng). Mất kết nối chỉ báo cho đúng host đó. Host từ xa tắt không phát `host-stopping`; kết nối đứt là tín hiệu.
- `LinkCore` giữ `Arc<HostClient>` và nhận push qua `handle()`; host cục bộ vẫn tự đọc (`pump`), host từ xa do `Remote` đọc rồi gọi `handle()`.
- **`Placement.host` không đổi trên host từ xa**: ở phía nó, host đó là `local`. Máy Desktop gọi host bằng `hostId`, nên Task, run, gate trả về không cần thêm trường: trang biết mình hỏi host nào, và push mang `hostId`.
- **Chính sách đã làm luôn (W5 còn lại phần nhập Framework và tài liệu)**: tới host từ xa, `env`, `envRemove` và `account` luôn bị bỏ (`without_local`) trong `wfrun_start`, `plan_propose`, `plan_decide`, `execution_run`; run tương tác hoặc có `argv` bị từ chối ("host từ xa không có terminal tương tác").
- Kết thúc ứng dụng: `on_exit` ngắt mọi kết nối từ xa; host từ xa vẫn chạy.
- Kiểm: `the_link_keeps_a_remote_host_next_to_this_one_and_tells_each_apart` (hai host, Task chỉ có ở host được gọi, `task-event` mang `hostId`, từ chối run tương tác, host từ xa tắt thì báo `lost` rồi nối lại host mới, máy này không bị đụng), hai test đơn vị (`without_local`, dạng `host-state`).
- Chưa kiểm: nối lại bằng `ssh` thật; hợp nhất danh sách hai host ở trang (W4b); đồng bộ lại `task.list` từ trang sau `host-state connected` (W4b làm: trang tải lại khi nhận `connected` sau `lost`).

## 5f. W4b đã làm (IKE-163, 2026-12-05)

Quyết định của người dùng: ô chọn host chỉ ở hộp thoại Chạy quy trình (Tạo Task giữ nguyên, chỉ máy này, vì nó mở terminal tương tác mà host từ xa không có); host từ xa chưa có workflow thì **hỏi** rồi nhập Framework (không tự động).

- `useWorkflowRuns` giữ dữ liệu theo host (`runsBy`, `workflowsBy`, `gatesBy`, `conn`); mọi lệnh có `hostId` (máy này: không gửi). Run chọn được khóa bằng `(hostId, id)` (`runKey`); danh sách gộp mọi host, mới nhất trước (`mergeRuns`); sự kiện chỉ đổi danh sách của host mang nó (`applyHostRunEvent`); gate theo host (`gatesOf`).
- Mở màn hình: mọi host trong Settings được nối ở nền (`host_connect`); nối được thì đọc workflow, run, gate. `host-state connected` sau khi mất thì đọc lại (đồng bộ lại). Bỏ một host khỏi danh sách thì `remote_host_delete` ngắt nối (Rust, không phụ thuộc màn hình nào đang mở) và trang bỏ dữ liệu của nó; sửa một host (`remote_host_save`) cũng ngắt nối cũ rồi trang nối lại. Settings báo đổi danh sách bằng sự kiện `iketerm:hosts-changed`.
- Thanh trên: một chip mỗi host từ xa ("Build box: nối được / đang nối / mất kết nối, đang nối lại / chưa nối được, thử lại sau N giây / không nối được") và nút "Nối lại". Mỗi dòng run và tiêu đề chi tiết có nhãn host khi có từ hai host.
- Hộp thoại Chạy quy trình: ô "Chạy ở" khi có host từ xa (máy chưa nối được thì không chạy được); thư mục của host từ xa là **ô nhập đường dẫn** (không chọn repo của máy này, không gán agent repo); host chưa có quy trình hiện cảnh báo + nút "Nhập Framework vào host này" (`framework_import` cho host đó), không chạy được tới khi nhập xong.
- Kiểm: `workflows.check.ts` (khóa theo host, gộp, sự kiện), e2e "two hosts" (cùng id `wr-1` trên hai host là hai dòng, `wfrun_get` gửi `hostId`, push từ host từ xa chỉ đổi dòng của nó, nhập Framework một lần, `wfrun_start` có `hostId` và cwd gõ tay, không `agents`/`env`/`account`, mất rồi nối lại thì đọc lại run, thử lại sau N giây + nút Nối lại).
- Chưa kiểm: một host từ xa thật qua ssh; gate quyết định trên host từ xa từ giao diện (đường `decide(hostId, ...)` có, e2e chưa có); màn Agents/Task board vẫn chỉ máy này.

## 5g. W5 đã làm (IKE-160, 2026-12-05)

Phần lớn chính sách đã nằm trong W4a và W4b; W5 gom lại, thêm nhật ký và viết rõ danh tính.

- **Môi trường và tài khoản của máy này không sang host từ xa.** `without_local` (W4a) bỏ `env`, `envRemove`, `account` trong `wfrun_start`, `plan_propose`, `plan_decide`, `execution_run` khi `hostId` là host từ xa; run tương tác hoặc có `argv` bị từ chối. Claude trên máy kia dùng tài khoản đã đăng nhập ở đó. Đường dẫn trong Grant (`dirs`) và `cwd` là đường dẫn **trên máy từ xa**; host kiểm tra, Desktop không.
- **Framework nhập theo từng host, có hỏi** (W4b): nút "Nhập Framework vào host này"; host đã có workflow thì từ chối (`exists`), không phải lỗi. Mỗi host từ xa có role và workflow riêng; không đồng bộ hai chiều.
- **Nhật ký của Desktop** `<dữ liệu>/desktop.log` (`host::remote::log_event`): mỗi dòng `thời-điểm host=<id> <sự-kiện> [chi tiết]` cho `connecting`, `connected`, `lost`, `retrying` (kèm lần thử và điều ssh nói, đã lọc), `failed`. Không có dòng lệnh ssh, môi trường, đường dẫn khóa hay thứ người dùng gõ cho một lần chạy; bỏ ký tự điều khiển, tối đa 400 ký tự mỗi chi tiết; vượt 1 MiB thì cắt bỏ nửa cũ.
- **Danh tính `desktop` qua SSH.** Host cho `gate_decide`, quyết định Plan, ghi role, workflow và Framework, và xóa run chỉ với máy khách khai tên `desktop` trong `hello`; tên này **tự khai**, không phải bằng chứng. Qua SSH điều đó không thêm quyền: ai chạy được `ssh user@máy iketerm-host proxy` đã là người dùng đó trên máy đó (khóa SSH), tức đã đọc được `host.json` và socket, và vốn làm được mọi lệnh. `proxy` điền token của máy đó; token không đi qua mạng. Muốn phân quyền giữa nhiều người dùng, cần mô hình khác (không nằm trong Phase 5).
- Kiểm: `the_log_has_the_host_and_what_ssh_said_in_one_clean_line_and_stays_small`; `the_link_keeps_a_remote_host_next_to_this_one...` giờ đọc `desktop.log` (có `host=r1 connected` và `lost`, không có dòng lệnh, đường dẫn tệp thực thi hay `--data-dir`).
- Chưa kiểm: không kiểm được "không gửi env" từ phía host (host không ghi lại), chỉ ở đơn vị `without_local`; kiểm bằng ssh thật ở QA.

## 5h. W6 đã làm (IKE-161, 2026-12-06)

Quyết định của người dùng: cửa cho test là biến môi trường chỉ đọc ở bản debug; `RemoteHost` (và trang) vẫn không có trường lệnh.

- `IKETERM_TEST_SSH` (mảng JSON: chương trình và đối số) thay **cả lệnh ssh** khi nối (`RemoteHost::run_spec`), chỉ trong bản debug (`cfg(debug_assertions)`); bản release không đọc nó. Phần kiểm và lưu (`check`, `spec`) không bao giờ thấy nó. Dạng không đọc được, rỗng, hay không phải mảng chuỗi thì coi như không có.
- `e2e-real/remote.spec.ts` (workflow `real-app-e2e`, ba hệ điều hành; build thêm `iketerm-host` debug, `HOST_BINARY_PATH`): ứng dụng thật thêm host vào danh sách (tệp `remote-hosts.json` không có trường lệnh hay mật khẩu), "Thử kết nối" khởi động host bên kia, nối, nhập Framework theo `hostId`, chạy workflow runtime `fake` ở host đó (cwd là đường dẫn bên đó; `env` và `account` gửi thử và không sang), run chỉ có ở host kia, host kia bị kill thì ứng dụng nối lại tới host mới và đọc được run cũ, `desktop.log` có `host=<id> connected` và `lost` mà không có lệnh, đường dẫn hay thư mục dữ liệu; id lạ trả lý do; xóa host.
- Tài liệu: README (mục Remote hosts, mục Remote machine: cài `iketerm-host`, đăng nhập `claude` bên đó, chạy `ssh user@máy true` một lần), HANDOFF.
- Chưa kiểm: một `ssh` thật (QA, một lần `ssh localhost` trên macOS hoặc Linux); Windows với OpenSSH Server thật (chưa có máy).

### 5i. Task board, gói A: xem Task theo host (IKE-168, 2026-12-06)

Trước gói này Agents không có màn Task của host (chỉ `task_create` ngầm cho thẻ và job, và màn Quy trình). Người dùng chọn dựng màn mới cho cả máy này lẫn host từ xa, chia ba gói: **A xem** (đây), **B tạo + chạy + hủy** (IKE-169), **C gate + Plan** (IKE-170). Quyết định: cách xem thứ sáu "Task" cạnh "Quy trình" ở Agents; một ô chọn host ở đầu màn (hiện khi có host từ xa); tạo Task chỉ có tiêu đề + yêu cầu + thư mục, chạy headless ngay, mặc định chỉ đọc (gói B).

- `useHostTasks` (hook), `HostTasksView`, `lib/hostTasks.ts` (thuần, có `hostTasks.check.ts` trong `npm run check`). Mỗi lần xem một host: `task_list {limit: 200}` (kèm `hostId` nếu host từ xa) và `wfrun_list` để biết Task gốc của các run; `task_get` khi chọn một Task (kết quả cuối chỉ có ở đây, push không mang).
- Danh sách chỉ giữ Task của người dùng, mới đổi trước. Bước của Plan (`plan`), bước của run (`run`) và Task gốc của run không hiện: chúng thuộc màn Quy trình. Push `task-event` có `hostId`; cái của host khác bị bỏ; `wfrun.*` chỉ thêm Task gốc vào tập ẩn.
- Mỗi host được nối nền như ở màn Quy trình (`host_connect`, `host-state`); chưa nối được thì màn nói lý do và có nút "Nối lại" (chip chung `HostChip`). Chỉ đọc: không nút nào ghi vào host.
- Kiểm: `e2e/app.spec.ts` "Agents, Task:" (hai host cùng id Task, danh sách và lệnh tách theo `hostId`, push của host này không đụng danh sách host kia, Task bước và Task gốc ẩn, mất kết nối). Chưa kiểm với host thật (e2e-real chưa có ca này).

### 5j. Task board, gói B: tạo, chạy, hủy (IKE-169, 2026-12-06)

- "Task mới" ở đầu màn Task (tắt khi host chưa nối): hộp thoại Tiêu đề + Yêu cầu + Thư mục (máy này: chọn trong repo gần đây; host từ xa: gõ đường dẫn, host kiểm tra) và mức quyền/giới hạn/model. Mức quyền, lệnh, lượt, giây, model dùng chung `RunSettingsFields` với hộp thoại Chạy quy trình (rút ra từ đó; Task không có effort và không có "mỗi bước"). Lựa chọn lần trước nhớ riêng (`iketerm.taskRunSettings`), mặc định chỉ đọc.
- Gửi: `task_create` (tiêu đề, yêu cầu, thư mục: không Grant, không env, không account) rồi `execution_run` headless, `runtime: claude`, `permissions`, `limits`, `model` (`newTaskArgs`, có kiểm trong `hostTasks.check.ts`). Có `hostId` khi host từ xa. Task tạo xong mà lần chạy không bắt đầu thì Task còn đó và lỗi hiện trên trang.
- Trên trang một Task: "Chạy" (hoặc "Chạy lại" khi đã có lần chạy; cùng hộp thoại mức quyền, dùng lời của Task) khi Task không chạy; "Hủy" (`task_cancel`) khi đang chạy.
- Kiểm: `e2e/app.spec.ts` "Agents, Task:" (tạo Task trên host từ xa: đúng `hostId`, không env hay account; chạy lại từ trang Task). Chưa kiểm: nút Hủy bằng e2e (mock `task_get` không đổi theo push), lần chạy thật trên host thật.

### 5k. Task board, gói C: gate và Plan (IKE-170, 2026-12-06)

- Cổng đang chờ của host đang xem (`gate_list {state: "pending"}`) hiện thành thẻ ở đầu màn Task, mỗi thẻ có tên Task và nút Từ chối/Duyệt (`gate_decide`, có `hostId` khi host từ xa). Cổng `stage` là của lần chạy quy trình, ở màn Quy trình, nên không hiện ở đây. Push `gate.created` thêm một thẻ, `gate.decided` bỏ nó (`applyGateEvent`, có kiểm). Tên Task của cổng tìm trong mọi Task host gửi, kể cả bước của Plan đang bị ẩn khỏi danh sách.
- Trang một Task có mục Plan: "Đề xuất Plan" (`plan_propose {task}`, chỉ `task` và `hostId`: không env, không account; Plan về bằng push `plan.*`), các Plan của Task (`plan_list` rồi `plan_get` để có bước) với trạng thái và bước (khoá, tên, "cần bạn duyệt", "sau a"), Từ chối/Duyệt khi Plan mới đề xuất, Hủy Plan khi đã duyệt hoặc đang chạy. Duyệt mở hộp thoại mức quyền, giới hạn, model (`RunSettingsFields`) rồi `plan_decide` với `permissions`, `limits`, `model` cho mọi bước (`planApproveArgs`, có kiểm); không `placement` (chỉ máy này, mặc định), không env, không account.
- Host cũ không có cap `delegation` từ chối các lệnh này ở lớp link; lỗi hiện trên màn.
- Kiểm: `e2e/app.spec.ts` "Agents, Task:" (hai host cùng id cổng và id Plan, gate và Plan quyết đúng host, cổng `stage` không hiện, gate push thêm và bỏ). Chưa kiểm: Plan thật của một agent trên host thật; hủy Plan bằng e2e.

### 5l. Dọn backlog sau Phase 5 (IKE-174, IKE-175, 2026-12-06)

- IKE-174: push `wfrun.*` không còn mang `trace` (báo cáo, tên nhánh do agent viết), giống như đã bỏ `stages`. Trang đọc `trace` qua `wfrun_get` khi mở chi tiết lần chạy; mỗi push của lần chạy đang mở tải lại chi tiết. Tên Task vẫn đi theo push. Kiểm trong `engine_tests.rs`.
- IKE-175: hộp Duyệt Plan có ô Thư mục, mặc định là thư mục của Task. Máy này chọn trong thư mục của Task và các repo gần đây; host từ xa gõ đường dẫn. Đổi thư mục thì `plan_decide` gửi `placement: {cwd}`; giữ nguyên thì không gửi `placement`, host dùng thư mục của Task. Grant vẫn giới hạn thư mục. Kiểm trong `hostTasks.check.ts` và e2e "Agents, Task: a gate and a Plan of a remote host…".

## 6. Rủi ro và điều chưa biết

- Tách host khỏi Tauri: đã đo (2026-12-05): `src/host` và `src/host_proto` không gọi `tauri` trực tiếp, chỉ dùng năm mô-đun còn lại của ứng dụng (`platform`, `pty`, `agents`, `accounts`, `adapter_hook`, tổng cộng khoảng 12 chỗ). Vì cùng một crate và `tauri` là phụ thuộc bắt buộc, một target `bin` link `iketerm_lib` vẫn kéo Tauri vào; cách rẻ nhất là một feature (`gui`, mặc định bật) đặt `tauri` và các mô-đun giao diện sau `cfg`, rồi build `iketerm-host` với `--no-default-features`. Chưa thử biên dịch: W1 bắt đầu bằng việc đó, và nếu một trong năm mô-đun kéo giao diện vào thì chia W1.
- OpenSSH trên Windows: có sẵn từ Windows 10, nhưng máy Windows làm host từ xa phải bật OpenSSH Server; chưa có máy để kiểm.
- Mất mạng giữa chừng: Execution trên host từ xa vẫn chạy, nhưng gate chờ người duyệt sẽ chờ tới khi nối lại; lần chạy có `maxSeconds` vẫn tính giờ ở host.
- Id không duy nhất giữa các host: mọi chỗ ở Desktop đang khóa bằng id Task phải đổi (W4 lớn hơn tưởng nếu có nhiều chỗ).
- Đồng hồ và múi giờ hai máy khác nhau: dấu thời gian hiển thị là của host từ xa.
- Khóa máy chủ SSH lần đầu cần người dùng xác nhận: ở `BatchMode` lần nối đầu sẽ lỗi; hướng dẫn người dùng chạy `ssh` một lần bằng tay (hoặc nút "Thử kết nối" mở một terminal tab để làm việc đó, quyết định ở W3).

## 7. Không làm trong Phase 5

Terminal tương tác từ xa, tự cài hoặc tự cập nhật host từ xa, TCP + TLS, nhiều người dùng trên một host, chọn thư mục từ xa bằng cửa sổ, đồng bộ Framework hai chiều, bot và API (Phase 7).

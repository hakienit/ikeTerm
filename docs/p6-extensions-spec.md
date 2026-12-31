# Phase 6: Phần mở rộng (spec)

Epic: IKE-106. Ngày: 2026-12-06. Trạng thái: spec đã chốt với người dùng; G1 đã làm (IKE-176), G2 đến G4 chưa làm.

## 1. Mục tiêu và ngoài phạm vi

**Mục tiêu.** Người khác (hoặc chính người dùng) đóng gói thứ ikeTerm dùng được thành một **phần mở rộng**: quy trình và role, MCP server, đoạn code phản ứng sự kiện của host, và panel giao diện. Mỗi phần mở rộng khai báo quyền trong một **manifest**. Người dùng xem và duyệt quyền trước khi cài, và duyệt lại khi bản mới đổi quyền. Host giữ quyền đã duyệt và từ chối mọi thứ vượt quá.

**Ngoài phạm vi.** Chợ phần mở rộng riêng của ikeTerm, ký số hay xác minh người phát hành, phần mở rộng sửa giao diện tự do (HTML, JS của nó), API và webhook (Phase 7).

## 2. Quyết định của người dùng (2026-12-06)

| Câu hỏi | Quyết định |
| --- | --- |
| Phần mở rộng thêm được gì | Cả bốn: **workflow và role**, **MCP server**, **phản ứng sự kiện của host**, **panel giao diện**. |
| Code của phần mở rộng chạy thế nào | **WASM trong host**, runtime **wasmtime** (giới hạn fuel và bộ nhớ). |
| Quyền khai báo và duyệt | **Thư mục** (mức Chỉ đọc, Cho sửa, Cho chạy lệnh), **lệnh được chạy** (mẫu `Bash(...)`), **mạng** (tên miền; mặc định không có mạng), **biến môi trường** (chỉ tên; giá trị không rời máy này). |
| Nguồn | **Thư mục hoặc repo git**, và **marketplace có sẵn của Claude Code** (plugin có thêm manifest của ikeTerm). |
| Gói đầu | **Manifest, cài, duyệt quyền**; phần mở rộng chỉ góp workflow và role. Chưa có WASM. |
| Panel | **Khai báo UI**: phần mở rộng mô tả panel bằng JSON (danh sách, nút, form); ikeTerm vẽ bằng design system (`src/components/ui`). Không chạy HTML hay JS của phần mở rộng. |

## 3. Hiện trạng đã kiểm

- Host đã có `workflow.export` và `workflow.import` với `WorkflowBundle { version, workflow, roles }` (`src-tauri/src/host_proto/workflow.rs`, `host/tasks/workflows.rs`). Import đổi id của role trùng mà khác nội dung, và giới hạn số role.
- `Role.mcp` và `Role.avoid_mcp` hiện chỉ là gợi ý viết vào prompt; host không sửa cấu hình MCP.
- Một lần chạy quy trình nhận `permissions` và `limits` từ Desktop (`RunSettingsFields`). Grant của Task giữ giới hạn thư mục.
- Màn Tích hợp đã có tab Plugin và Marketplace, đi qua CLI `claude` (PLAN §13).

## 4. Manifest

Tệp `iketerm-extension.json` ở gốc thư mục phần mở rộng:

```json
{
  "schema": 1,
  "id": "acme.release-flow",
  "name": "Release flow",
  "version": "1.2.0",
  "description": "Quy trình phát hành có QA và changelog.",
  "contributes": {
    "workflows": ["workflows/release.json"]
  },
  "permissions": {
    "level": "edit",
    "commands": ["Bash(npm test)", "Bash(git status)"],
    "network": [],
    "env": []
  }
}
```

- `id`: chữ thường, số, `.` và `-`, tối đa 64 ký tự. Duy nhất trên một host.
- `contributes.workflows`: đường dẫn tương đối, mỗi tệp là một `WorkflowBundle` (định dạng `workflow.export` đang có). Không được trỏ ra ngoài thư mục phần mở rộng (chặn `..` và symlink ra ngoài).
- `permissions.level`: `read`, `edit` hoặc `run`, như mức trong `RunSettingsFields`. `commands` chỉ có nghĩa khi `level` là `run`.
- `network` và `env` được khai báo, hiện và duyệt từ G1. Chúng chỉ được thực thi khi có code chạy (G3). Trước đó, các bước của quy trình chạy Claude như hiện nay.
- Trường lạ bị từ chối (`deny_unknown_fields`), để bản manifest sau không bị hiểu sai.

## 5. Chia gói

| Gói | Nội dung |
| --- | --- |
| **G1** | Manifest. Cài từ thư mục hoặc URL git (clone nông). Màn duyệt quyền. Phần mở rộng góp workflow và role. Danh sách, gỡ, cập nhật; quyền đổi thì duyệt lại. Host thực thi quyền đã duyệt khi chạy quy trình của phần mở rộng. |
| **G2** | MCP server: manifest khai báo server; bước của role dùng nó chạy với `--mcp-config` riêng của bước. Nguồn marketplace của Claude Code: plugin có `iketerm-extension.json`. |
| **G3** | wasmtime trong host: module WASM phản ứng sự kiện `task.*`, `gate.*`, `wfrun.*`; khả năng giới hạn (tạo Task chờ duyệt, ghi thông báo); mạng và env theo manifest; fuel, bộ nhớ, thời gian. |
| **G4** | Panel khai báo: JSON mô tả danh sách, nút, form; dữ liệu và hành động đi qua lệnh của module WASM đã được duyệt. |

## 6. G1: thiết kế

### 6.1. Cài ở đâu

Quy trình nằm trên host. Phần mở rộng được cài **cho một host** (máy này hoặc host từ xa), như quy trình.

1. Desktop đọc thư mục phần mở rộng (hoặc clone nông URL git vào thư mục tạm của máy này), đọc manifest và các bundle.
2. Desktop hiện màn duyệt: tên, phiên bản, mô tả, nguồn, quyền, các quy trình và role sẽ thêm.
3. Người dùng bấm Cài. Desktop gửi `extension.install { manifest, bundles, source }` tới host đã chọn.

Host không tự tải gì từ mạng, và host từ xa không cần git.

### 6.2. Host giữ gì

- Bảng `extensions`: `id`, `name`, `version`, `source`, `permissions` (đã duyệt), `installed_at`.
- Quy trình và role do phần mở rộng góp có trường `extension: <id>`. Màn Framework hiện nguồn của chúng. Người dùng không sửa được chúng; muốn sửa thì nhân bản thành quy trình của mình.
- `extension.list`, `extension.remove` (gỡ quy trình và role của nó; lần chạy cũ giữ nguyên), `extension.install` cho cùng `id` là cập nhật.

### 6.3. Duyệt quyền

- Lần cài đầu: mọi quyền được hiện. Không có quyền thì ghi rõ "Chỉ đọc, không chạy lệnh, không mạng, không biến môi trường".
- Cập nhật: Desktop so sánh quyền mới với quyền đã duyệt. Quyền rộng hơn (mức cao hơn, lệnh mới, tên miền mới, biến mới) thì hiện phần khác và cần duyệt lại. Quyền hẹp hơn hoặc bằng thì chỉ hiện phiên bản mới.
- Chỉ Desktop (`hello` tự xưng `desktop`) được gọi `extension.install` và `extension.remove`, như lệnh ghi workflow.

### 6.4. Thực thi

`wfrun.start` cho quy trình có `extension` kiểm `permissions` gửi đến không vượt quyền đã duyệt:

- mức không cao hơn `level`;
- mỗi mẫu trong `allow` nằm trong `commands`;
- vượt thì từ chối, kèm lý do.

Hộp Chạy quy trình giới hạn lựa chọn theo quyền đó. Host vẫn tự kiểm, vì lệnh có thể đến từ máy khách khác.

### 6.5. Kiểm

- Rust: đọc manifest (trường lạ, `id` sai, đường dẫn ra ngoài), so sánh quyền rộng hay hẹp, `wfrun.start` từ chối quyền vượt, gỡ thì quy trình và role mất.
- TS: một tệp `.check.ts` cho so sánh quyền phía Desktop.
- e2e (mock): cài từ thư mục, màn duyệt quyền, cập nhật đổi quyền thì phải duyệt lại, gỡ.

### 6.6. Đã làm (IKE-176, 2026-12-06)

- Host: `extension.install`, `extension.list`, `extension.remove` (`host/tasks/workflows.rs`), bảng `extensions` (migration 13). `workflow.list` ghi `extension` cho quy trình của phần mở rộng. Lưu, xoá quy trình hay role của phần mở rộng bị từ chối. `wfrun.start` kiểm quyền (`within_extension`), từ chối Grant và biến môi trường không xin.
- Desktop: `extension_read` (thư mục; đường dẫn và symlink ra ngoài bị từ chối), `extension_clone` (`git clone --depth 1`, không hỏi mật khẩu, chỉ `https://`, `ssh://`, `git@`) trong `src-tauri/src/extensions.rs`. Từ 2026-12-31 (IKE-495) lệnh clone dùng chung các thiết lập cố định với git của host: tải trước, ghi tệp sau; không hook, filter hay submodule; mỗi bước tối đa 5 phút; tệp LFS không được tải và ikeTerm nói rõ tên tệp đó. Cài đặt › Tích hợp › Phần mở rộng: chọn host, danh sách, đọc nguồn, hộp duyệt quyền (bản cập nhật đánh dấu quyền mới), cập nhật, gỡ. Hộp Chạy quy trình tắt mức cao hơn quyền đã duyệt.
- Kiểm: `engine_tests.rs` (cài, chạy trong quyền, cập nhật, gỡ), `workflow.rs` (manifest, `within_extension`), `extensions.rs` (đọc thư mục), `extensions.check.ts`, e2e "Settings, Integrations, Extensions…" và "Agents, Quy trình: a workflow of an extension…".
- Sửa sau review:
  - Quy trình của phần mở rộng không tính là quy trình của người dùng: host chỉ có chúng vẫn nhận Framework (host và trang).
  - Hộp Chạy không ghi đè cài đặt người dùng đã lưu; mức và lệnh theo quyền đã duyệt chỉ áp cho lần chạy đó.
  - URL có mật khẩu hay token bị từ chối, cả trên Desktop và host; bản clone bị xoá ngay sau khi đọc.
  - `wfrun.start` không có `permissions` bị từ chối với quy trình của phần mở rộng.
  - Cap `extensions` trong `hello`: host cũ (v0.0.13) đóng kết nối khi gặp lệnh lạ, nên Desktop không gửi `extension.*` tới host không có cap này và nói lý do.
- Chưa làm (so với 6.2): role không mang trường `extension`, và màn Framework chưa hiện nguồn của quy trình. Quy trình của phần mở rộng hiện chỉ mang nguồn trong `workflow.list`.
- Chưa kiểm: clone git thật (e2e dùng mock), cài lên host từ xa thật.

## 7. G2: MCP server và nguồn plugin (spec chốt 2026-12-06)

| Câu hỏi | Quyết định |
| --- | --- |
| MCP chạy thế nào | **`--mcp-config` riêng mỗi bước**, kèm `--strict-mcp-config`: bước chỉ thấy server đã khai báo. Không sửa cấu hình MCP của người dùng. |
| Loại server | **Chỉ HTTP và SSE**, tới tên miền có trong `permissions.network`. Không chạy tiến trình nào trên máy. |
| Nguồn marketplace | **Plugin Claude đã cài có `iketerm-extension.json`**: tab Phần mở rộng liệt kê chúng; Cài thì mở hộp duyệt quyền như nguồn thư mục. |

### 7.1. Manifest

```json
"contributes": {
  "workflows": ["workflows/release.json"],
  "mcp": [
    { "name": "tracker", "type": "http", "url": "https://mcp.example.com/v1", "headers": { "Authorization": "Bearer ${TRACKER_TOKEN}" } }
  ]
}
```

- `name`: chữ thường, số, `-` và `_`, duy nhất trong phần mở rộng. Tối đa 8 server.
- `type`: `http` hoặc `sse`. `url` là `https://`, và tên máy của nó phải nằm trong `permissions.network`.
- `headers`: giá trị chỉ được tham chiếu biến bằng `${TÊN}`, và mỗi tên phải nằm trong `permissions.env`. Không có bí mật nào nằm trong manifest hay trong cơ sở dữ liệu. Claude Code tự mở rộng biến lúc chạy, từ môi trường của host.

### 7.2. Bước nào dùng server nào

Một bước của quy trình do phần mở rộng thêm dùng server có tên nằm trong `role.mcp` của role chạy bước đó. Host ghi cấu hình MCP của bước vào lệnh (`--mcp-config <json>`, `--strict-mcp-config`). Bước của role không xin server nào thì không có `--mcp-config`, như hiện nay. Quy trình không phải của phần mở rộng không đổi gì.

### 7.3. Nguồn plugin

Desktop đọc `installed_plugins.json` của tài khoản đang dùng, lọc plugin có `iketerm-extension.json` trong `installPath`. Nguồn được ghi là `plugin:<id>`. Cập nhật thì đọc lại `installPath` của plugin; cập nhật plugin vẫn qua tab Plugin.

### 7.4. Kiểm

- Rust: manifest có `mcp` (URL ngoài `network`, header có chữ thường không phải `${…}`, biến không xin, `type` lạ); bước của role xin server thì có `--mcp-config` đúng và `--strict-mcp-config`; bước khác thì không.
- e2e: màn duyệt hiện server MCP; danh sách plugin có manifest, cài từ đó.

### 7.5. Đã làm (IKE-177)

- Host: `contributes.mcp` được kiểm khi cài (chỉ `http`/`sse`, URL `https` tới tên miền trong `network`, header chỉ là `${BIẾN}` đã xin trong `env`, tên không trùng). Bước của role có `mcp` nhận `--mcp-config` riêng với đúng các server đó, `--strict-mcp-config`, và `mcp__<tên>` trong danh sách công cụ được phép. Bước khác không có.
- Desktop: `extension_plugins` đọc `plugins/installed_plugins.json` của tài khoản đang dùng; thẻ "Plugin Claude có phần mở rộng" mở màn duyệt; nguồn ghi `plugin:<id>`, cập nhật đọc lại thư mục cài của plugin.
- Màn duyệt có mục "Máy chủ MCP cho các bước", có cả header (biến nào gửi tới server nào); một bản cập nhật thêm server, đổi URL hay đổi header thì phải duyệt lại.
- Kiểm: test Rust cho manifest, cấu hình MCP của bước, lệnh của adapter Claude; e2e cho màn duyệt MCP và cài từ plugin.

Chưa kiểm: một bước thật gọi một server MCP thật qua Claude (chạy tay với haiku sau): Claude có thay `${BIẾN}` trong `--mcp-config` viết thẳng trên lệnh không, và biến được cấp có nằm trong env của bước không. Một task con của bước mà người dùng chạy lại bằng tay từ màn Task thì không có `--mcp-config` của phần mở rộng.

## 8. G3: phản ứng với sự kiện chạy quy trình (spec chốt 2026-12-06, IKE-178)

Người dùng chọn: sự kiện của lần chạy quy trình; mã WASM được gọi mạng và ghi nhật ký, tạo task và chạy quy trình, đọc và ghi tệp.

### 8.1. Manifest

```json
"contributes": { "reactions": { "module": "reactions.wasm", "on": ["wfrun.started", "wfrun.step", "wfrun.done", "wfrun.failed", "wfrun.cancelled", "wfrun.gate"] } },
"permissions": { "level": "edit", "network": ["hooks.example.com"], "env": ["HOOK_TOKEN"], "actions": ["task", "run"] }
```

- `module`: một tệp WASM (lõi, không WASI) trong thư mục của phần mở rộng, tối đa 512 KiB (khung giao thức là 1 MiB, mô-đun đi dạng base64). Host biên dịch nó lúc cài; mô-đun không biên dịch được, nhập gì khác `iketerm.call`, hoặc thiếu `memory`, `alloc`, `react` thì bị từ chối.
- `on`: các sự kiện ở trên. `wfrun.gate` là lúc một giai đoạn chờ người duyệt.
- `permissions.actions` (mới): `task` cho phép tạo task, `run` cho phép chạy quy trình. Màn duyệt hiện hai quyền này; bản cập nhật thêm quyền thì phải duyệt lại.

### 8.2. ABI

- Mô-đun xuất `memory`, `alloc(len: i32) -> i32` và `react(ptr: i32, len: i32)`.
- Host gọi `react` với JSON của sự kiện: `{kind, run, task, workflow, state, stage?, step?, at?, own}`. Chỉ id và trạng thái, như nhật ký sự kiện; không có lời người dùng, không có trace. `own` là đúng khi quy trình của lần chạy là của chính phần mở rộng.
- Mô-đun gọi `iketerm.call(ptr, len) -> i64` với một JSON `{op, …}`. Host trả `(ptr << 32) | len` của JSON trả lời, viết vào bộ nhớ do `alloc` của mô-đun cấp; `{"error": "…"}` khi bị từ chối.
- Mỗi sự kiện chạy trên một instance mới: tối đa 32 MiB bộ nhớ, một lượng fuel cố định, 32 lần gọi `iketerm.call`. Phản ứng chạy trên một luồng riêng của host, lần lượt, không bao giờ trên luồng của engine; hàng đợi có giới hạn, sự kiện thừa bị bỏ và ghi nhật ký.

### 8.3. Các `op`

| op | Cần | Làm |
|---|---|---|
| `log` `{text}` | — | ghi `ext.log` vào nhật ký sự kiện (tối đa 1000 ký tự) |
| `http` `{method, url, headers?, body?}` | `network` | chỉ `https://` tới tên miền đã xin; không theo chuyển hướng; từ chối địa chỉ loopback/riêng; 10 s; thân trả về tối đa 256 KiB. `${BIẾN}` trong header lấy từ env của lần chạy của chính nó, chỉ biến đã xin; không bao giờ lấy env của tiến trình host |
| `read` / `write` `{path, text?}` | `own`; `write` cần mức `edit` trở lên | đường dẫn tương đối trong thư mục của lần chạy, không `..`, không symlink ra ngoài; tối đa 256 KiB |
| `task` `{title, prompt}` | `own` + `actions: task` | tạo task (chưa chạy) trong thư mục của lần chạy |
| `run` `{workflow, task}` | `own` + `actions: run` | chạy một quy trình của chính phần mở rộng (gọi theo tên: id được tạo lúc cài), ở mức quyền đã duyệt, trong thư mục và trên runtime của lần chạy đã gây ra sự kiện; tối đa 10 lần mỗi giờ; sự kiện của lần chạy này không đưa lại cho chính phần mở rộng đó |

Đọc/ghi tệp, tạo task và chạy quy trình chỉ dùng được cho sự kiện của lần chạy quy trình của chính phần mở rộng (`own`). Một mô-đun có mạng mà đọc được thư mục của mọi lần chạy thì đọc được mọi repo.

### 8.4. Làm theo thứ tự

1. Manifest, cài mô-đun, luồng phản ứng, sự kiện, `log`.
2. `http`.
3. `read`/`write`.
4. `task`/`run`, màn duyệt hiện `actions` và `on`.

Kiểm: test Rust với mô-đun viết bằng WAT (vòng lặp vô hạn, con trỏ sai, gọi tên miền không xin, op không được phép); e2e cho màn duyệt.

### 8.5. Đã làm (IKE-178)

- Host: wasmtime 51 (cranelift, không WASI), mô-đun được biên dịch và kiểm lúc cài, lưu riêng (cột `module`, migration 14), không gửi trong `extension.list`. Một luồng `reactions` chạy lần lượt; hàng đợi 64, sự kiện thừa ghi `ext.dropped`; lỗi của mô-đun ghi `ext.failed`.
- `log`, `http` (ureq + rustls với ring), `read`/`write`, `task`, `run` như bảng 8.3. Biến của lần chạy được giữ từ lúc nó bắt đầu tới sự kiện cuối, chỉ trong bộ nhớ.
- Desktop: đọc mô-đun cùng manifest (tối đa 512 KiB, base64); màn duyệt hiện các sự kiện và quyền `actions`.
- Kiểm: test Rust với mô-đun WAT (cài, sự kiện, vòng lặp vô hạn, con trỏ sai, quá số lần gọi, bộ nhớ), `http` (https, tên miền, địa chỉ riêng, biến), tệp (trong thư mục, symlink, mức `read`), task/run (một lần, không phản ứng lại lần chạy nó tạo, runtime của lần chạy gây ra); e2e cho màn duyệt.

Sau review:

- Lần chạy do `run` tạo được bắt đầu như lần chạy đã gây ra sự kiện (quyền, giới hạn lượt/tiền/thời gian, tài khoản, model, effort, runtime, biến), không phải một bộ quyền tự dựng; những thứ này đã qua kiểm quyền của phần mở rộng khi lần chạy đó bắt đầu.
- Một bản cập nhật thêm sự kiện (hoặc thêm mô-đun cho phần mở rộng chưa có) thì phải duyệt lại; sự kiện mới được đánh dấu "mới".
- Bộ nhớ: một memory, một table tối đa 10 000 phần tử.
- `read`/`write` không chạm tệp trong `.git` (ghi config hay hook là chạy được lệnh, hơn mức `edit`).
- Mô-đun được biên dịch lại khi bytes của nó đổi (băm SHA-256), không theo thời điểm cài.
- `http` kiểm phương thức, header, thân trước khi tra DNS.
- Đã kiểm thêm: một mô-đun 490 KB đi qua socket thật; gói lớn hơn một khung thì lỗi rõ và kết nối vẫn còn; một yêu cầu HTTPS thật (test `#[ignore]`, chạy tay `cargo test --lib real_https -- --ignored`, đã chạy 2026-12-06).

Giới hạn biết trước: `task` không có trần mỗi giờ; một phản ứng có thể giữ luồng phản ứng tới 32 × 10 s, các sự kiện sau chờ hoặc bị bỏ khi hàng đợi đầy.

Chưa kiểm: một mô-đun viết bằng Rust biên dịch ra `wasm32-unknown-unknown` (máy này chưa có target đó; test dùng WAT); host trên Windows và Linux chỉ được kiểm qua CI.

## 9. G4: panel khai báo (spec chốt 2026-12-06, IKE-179)

Người dùng chọn: panel hiện cả ở màn chi tiết lần chạy và ở một tab riêng trong Agents; nội dung do mã WASM trả về.

### 9.1. Manifest

```json
"contributes": { "panels": [{ "id": "status", "title": "Trạng thái phát hành", "places": ["run", "tab"] }] }
```

- Tối đa 4 panel; `id` là chữ, số, `-`, `_`; `title` một dòng, tối đa 80 ký tự; `places` là `run` và/hoặc `tab`.
- Panel cần mô-đun (`contributes.reactions.module`), và mô-đun xuất thêm `render(ptr, len) -> i64`. Phần mở rộng chỉ có panel mà không cần phản ứng thì để `on` rỗng không được: `on` vẫn cần ít nhất một sự kiện. (Đơn giản: một mô-đun cho cả hai.)

### 9.2. Vẽ

- Desktop gửi `extension.panel {extension, panel, run?, action?}` (chỉ Desktop). Host gọi `render` với `{panel, run?, task?, workflow?, own, action?}` trên một instance mới, cùng giới hạn và cùng các `op` như phản ứng (`own` chỉ đúng với lần chạy quy trình của chính nó). `render` trả `(ptr << 32) | len` của JSON nội dung.
- Nội dung là một nút hoặc một mảng nút, tối đa 64 KiB, 500 nút, sâu 6 tầng:
  - `{type: "text", text, tone?: "muted" | "warning"}`
  - `{type: "list", items: [text]}`
  - `{type: "table", columns: [text], rows: [[text]]}`
  - `{type: "button", label, action}`: bấm thì Desktop gọi lại `extension.panel` với `action`, và vẽ nội dung mới.
  - `{type: "stack", children: [nút]}`
- Host kiểm nội dung; Desktop vẽ bằng component của design system, chỉ chữ thuần. Không có HTML, không có URL, không có mã nào chạy ở Desktop.

### 9.3. Nơi hiện

- `run`: trong màn chi tiết lần chạy của một quy trình của phần mở rộng đó.
- `tab`: Agents có view "Phần mở rộng", mỗi panel `tab` là một thẻ.

### 9.4. Kiểm

Rust: manifest, `render` với nội dung đúng/sai (loại lạ, quá sâu, quá lớn), `action`, `own`. e2e: panel ở chi tiết lần chạy và ở view Phần mở rộng, bấm nút.

### 9.5. Đã làm (IKE-179)

- Host: `contributes.panels` được kiểm lúc cài (tối đa 4, id, tiêu đề, nơi hiện; mô-đun phải xuất `render`). Lệnh `extension.panel` (chỉ Desktop) gọi `render` trên một instance mới với cùng giới hạn và cùng các `op` như phản ứng; panel trong lần chạy chỉ cho lần chạy quy trình của chính phần mở rộng (`own`), và lấy biến của lần chạy khi nó còn chạy. Nội dung được kiểm trước khi gửi: chỉ `text`, `list`, `table`, `button`, `stack`, tối đa 64 KiB, 500 nút, sâu 6.
- Desktop: `ExtensionPanel` vẽ nội dung bằng `Card`, `Table`, `Button` của design system, chỉ chữ thuần; nút gửi lại `action`. Panel `run` hiện dưới "Cách chạy" ở chi tiết lần chạy; view "Phần mở rộng" trong Agents hiện các panel `tab` của host trên máy này.
- Kiểm: test Rust cho nội dung (loại lạ, sai dạng, quá sâu, quá nhiều, không phải JSON, thiếu `render`) và cho `extension.panel` (tab, run của chính nó, run của quy trình khác bị từ chối, panel chỉ-thẻ không ở trong run, `action` sai, các `op` của `render`); e2e cho panel trong lần chạy, bấm nút và view Phần mở rộng.

Đã làm sau (IKE-181): view Phần mở rộng hiện cả panel của từng host ở xa trả lời được, có tên host khi có nhiều host; panel trong lần chạy được vẽ lại khi lần chạy hay một bước của nó đổi trạng thái; một phần mở rộng tạo tối đa 20 task mỗi giờ (như 10 lần chạy mỗi giờ). Mẫu `examples/extension-release-notes` có mô-đun Rust biên dịch ra wasm32, được test của host cài và chạy (IKE-180).

Sau review:

- `extension.panel` được vẽ trên một luồng riêng, không giữ các lệnh khác của Desktop; một lần vẽ có tối đa 15 s (Desktop chờ 20 s), một phản ứng tối đa 60 s, tính cả các lần gọi host; mỗi `http` lấy phần thời gian còn lại, tối đa 10 s.
- Mở panel chỉ để xem: không `write`, không `task`, không `run`. Ba việc đó chỉ khi bấm nút (`action`).
- `run` từ nút của panel được đánh dấu trước khi sự kiện đầu của nó tới luồng phản ứng, nên phần mở rộng không phản ứng với lần chạy chính nó tạo.
- Giá trị `render` trả về (âm, quá 64 KiB, ngoài bộ nhớ) bị từ chối, không làm host dừng.
- `.git` bị từ chối cả khi viết khác đi: chữ hoa, dấu chấm hay khoảng trắng ở cuối, tên ngắn kiểu `GIT~1`, và đường dẫn có `:`.
- Màn duyệt hiện các panel và nơi hiện; bản cập nhật thêm panel hay thêm nơi hiện thì phải duyệt lại.

Mặc định đã chọn (người dùng có thể đổi): tệp, `task`, `run` chỉ cho lần chạy của chính phần mở rộng; `run` gọi quy trình theo tên; phần mở rộng chỉ có panel vẫn cần một sự kiện trong `on`; view Phần mở rộng chỉ hiện host trên máy này.

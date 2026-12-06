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
- Desktop: `extension_read` (thư mục; đường dẫn và symlink ra ngoài bị từ chối), `extension_clone` (`git clone --depth 1`, không hỏi mật khẩu, chỉ `https://`, `ssh://`, `git@`) trong `src-tauri/src/extensions.rs`. Cài đặt › Tích hợp › Phần mở rộng: chọn host, danh sách, đọc nguồn, hộp duyệt quyền (bản cập nhật đánh dấu quyền mới), cập nhật, gỡ. Hộp Chạy quy trình tắt mức cao hơn quyền đã duyệt.
- Kiểm: `engine_tests.rs` (cài, chạy trong quyền, cập nhật, gỡ), `workflow.rs` (manifest, `within_extension`), `extensions.rs` (đọc thư mục), `extensions.check.ts`, e2e "Settings, Integrations, Extensions…" và "Agents, Quy trình: a workflow of an extension…".
- Sửa sau review:
  - Quy trình của phần mở rộng không tính là quy trình của người dùng: host chỉ có chúng vẫn nhận Framework (host và trang).
  - Hộp Chạy không ghi đè cài đặt người dùng đã lưu; mức và lệnh theo quyền đã duyệt chỉ áp cho lần chạy đó.
  - URL có mật khẩu hay token bị từ chối, cả trên Desktop và host; bản clone bị xoá ngay sau khi đọc.
  - `wfrun.start` không có `permissions` bị từ chối với quy trình của phần mở rộng.
  - Cap `extensions` trong `hello`: host cũ (v0.0.13) đóng kết nối khi gặp lệnh lạ, nên Desktop không gửi `extension.*` tới host không có cap này và nói lý do.
- Chưa làm (so với 6.2): role không mang trường `extension`, và màn Framework chưa hiện nguồn của quy trình. Quy trình của phần mở rộng hiện chỉ mang nguồn trong `workflow.list`.
- Chưa kiểm: clone git thật (e2e dùng mock), cài lên host từ xa thật. `git clone` không có giới hạn thời gian.

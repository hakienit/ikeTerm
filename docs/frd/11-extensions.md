# FRD: Extension và tích hợp

Phần mở rộng giúp người dùng cài quy trình, MCP server và phản ứng sự kiện từ ngoài. Hub Tích hợp trong Cài đặt cho phép quản lý plugin, chợ, MCP và tracker.

## Mục đích

- Cài phần mở rộng mà không sửa repo ikeTerm.
- Phần mở rộng khai báo quyền; người dùng duyệt trước khi cài.
- Host thực thi quyền đã duyệt khi chạy quy trình của phần mở rộng.
- Người dùng quản lý plugin Claude, chợ, MCP server từ một chỗ.

## Phạm vi

Trong phạm vi:

- Cài phần mở rộng từ thư mục hoặc URL git: `extension.install`, `extension.list`, `extension.remove`.
- Panel khai báo: gửi `extension.panel` để vẽ nội dung từ mã WASM của phần mở rộng.
- Hub Tích hợp: tab Phần mở rộng, Plugin, Chợ, MCP, Tracker ở Cài đặt.

Ngoài phạm vi:

- Chợ phần mở rộng riêng của ikeTerm và việc ký số phần mở rộng: chưa có.
- Sửa giao diện app bằng HTML hay JS của phần mở rộng: không có.
- Chạy quy trình của phần mở rộng. Xem FRD Runtime và điều phối.
- Token của tracker cho monitor. Xem FRD Monitor.

## Thuật ngữ

- **Phần mở rộng:** một thư mục chứa `iketerm-extension.json` và các quy trình, MCP, mã WASM.
- **Manifest:** tệp `iketerm-extension.json` khai báo tên, phiên bản, quyền, quy trình, MCP, phản ứng, panel.
- **Quyền:** mức truy cập thư mục (Chỉ đọc/Cho sửa), danh sách lệnh được phép, tên miền mạng, biến môi trường.
- **Quy trình của phần mở rộng:** quy trình do phần mở rộng thêm, có trường `extension: <id>`. Người dùng không sửa được; muốn sửa thì nhân bản.

## Yêu cầu

### FR-X1. Cài phần mở rộng

- Người dùng chọn host, rồi chọn thư mục phần mở rộng hoặc URL git. Desktop đọc manifest và hiện các quyền để người dùng duyệt.
- Manifest khai báo `id` (duy nhất trên host), tên, phiên bản, `contributes` (quy trình, MCP, phản ứng, panel), `permissions` (mức, lệnh, tên miền mạng, biến).
- Lần cài đầu hiện mọi quyền. Bản cập nhật hiện quyền mới hoặc rộng hơn.
- Chỉ Desktop đã chứng minh được gọi `extension.install` và `extension.remove`.
- AC:
  - Quy trình và role của phần mở rộng có trường `extension`, không được sửa trong app. Rust: `an_extension_adds_workflows_and_roles_that_run_within_its_permissions_and_go_with_it`.
  - e2e: `e2e: Settings, Integrations, Extensions: reading one shows its permissions; installing, an update that asks for more, and removing`.

### FR-X2. Danh sách và gỡ

- Mọi client gọi được `extension.list`. Chỉ Desktop đã chứng minh gọi được `extension.remove`.
- Gỡ phần mở rộng thì quy trình và role của nó đi theo.
- AC:
  - Quy trình và role của phần mở rộng đi theo nó khi gỡ. Rust: `an_extension_adds_workflows_and_roles_that_run_within_its_permissions_and_go_with_it`.
  - Gỡ trong Cài đặt. e2e: `e2e: Settings, Integrations, Extensions: reading one shows its permissions; installing, an update that asks for more, and removing`.

### FR-X3. Panel khai báo

- Phần mở rộng khai báo tối đa 4 panel. Mỗi panel có `id`, tiêu đề, nơi hiện (`run` ở chi tiết lần chạy, `tab` trong Agents). `render` của mô-đun WASM trả nội dung: nút, danh sách, bảng, chữ, xếp chồng.
- Mở panel chỉ xem; không `write`, không `task`, không `run`. Ba việc đó chỉ khi bấm nút.
- AC:
  - Panel `run` chỉ hiện cho lần chạy quy trình của chính phần mở rộng. Rust: `the_sample_extension_built_for_wasm32_installs_reacts_and_draws_its_panel`.
  - e2e: `e2e: Agents: an extension's panels show in a run of its workflow and as cards of their own, on every host, drawn again on a button and when the run changes`.

### FR-X4. Hub Tích hợp

#### Thẻ Plugin

- Danh sách plugin đã cài và Có sẵn từ `claude plugin`. Chi tiết từ `claude plugin details` hiện nội dòng: skill, agent, hook, MCP, LSP, token ước tính.
- Người dùng bật, tắt, cập nhật, gỡ plugin. Lệnh hiện nguyên văn trước khi chạy; người dùng bấm "Chạy lệnh" mới thực thi.
- AC:
  - `e2e: Settings › Integrations › Plugin shows details, toggles without asking, keeps data on uninstall, and accepts a marketplace command before installing`.

#### Thẻ Chợ

- Danh sách chợ plugin (Marketplace). Thêm (GitHub repo, URL git, đường dẫn), cập nhật một hay tất cả, xóa.
- Mỗi chợ hiện tên, nguồn, số plugin.
- AC:
  - `e2e: Settings › Integrations › Marketplace lists sources, adds one after showing the exact command, and names installed plugins before removing`.

#### Thẻ MCP

- Danh sách MCP server từ `claude mcp list`. Server của người dùng (scope `user`) có nút Xóa; server từ connector Claude, plugin, repo chỉ xem.
- Thêm: chọn kiểu (HTTP, stdio), gõ cấu hình. Đăng nhập cho connector claudeai.
- AC:
  - `e2e: Settings › Integrations › MCP lists servers by source and status without their targets, adds one with secrets hidden in the confirm, and removes only the user's own`.

#### Thẻ Tracker

- Mỗi tracker hiện trạng thái kết nối theo tên của nó. GitHub và GitLab dùng đăng nhập của `gh` và `glab`.
- Bitbucket, Datadog và Slack hiện "Sắp có", không có cách kết nối.
- AC:
  - `e2e: Settings › Integrations › Tracker shows each tracker's state by its title and announces the coming ones with no way to connect`.

### FR-X5. Lệnh `claude` trong hộp xác nhận

- Người dùng mở hub, bấm nút (Cài, Gỡ, Bật, Tắt, Cập nhật, Thêm, Xóa), hộp hiện lệnh sẽ chạy nguyên văn từ cwd của user.
- Chỉ cho phép lệnh từ danh sách: `plugin list|details|install|uninstall|enable|disable|update`, `plugin marketplace list|add|remove|update`, `mcp list|get|add|add-json|remove|login|logout`.
- Mọi lệnh ghi thêm `--scope user` ở chỗ có; lệnh không được phép bị từ chối.
- AC:
  - Chỉ lệnh trong danh sách, không `-s`, không `-y`, không `--scope=`. TS: `integrationsAdmin.check.ts`. Chưa có test Rust.

## Giới hạn

- Người dùng phải cài Claude Code bản hỗ trợ `claude plugin` và `claude mcp` để dùng Hub.
- Phần mở rộng chỉ góp quy trình, MCP, phản ứng, panel; không sửa giao diện app.
- Danh sách Có sẵn không cache; mở thẻ mỗi lần đọc từ máy chủ.
- Chưa kiểm: clone git thật, cài lên host từ xa, Windows.

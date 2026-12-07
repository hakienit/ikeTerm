# P9: spec từng việc

P9 (IKE-222) gồm 13 việc, người dùng duyệt ngày 2026-12-07. Nguồn của từng việc: `docs/goal-v2.1-check.md` mục 7. Mỗi việc có spec riêng, hỏi người dùng trước khi làm.

## A1. Task và Execution ghi người quyết định (IKE-223)

Lỗ hổng 4a (điều 4): bảng `tasks` và `executions` không có người quyết định, nên một Task hay một Execution không truy được về lần duyệt nào.

### Quyết định của người dùng (2026-12-07)

1. **Kế thừa theo nguồn.**
   - Task gốc và Task của từng bước trong một lần chạy quy trình lấy `decided_by` của lần chạy đó: `desktop`, `rule:<id>`, `discord`, `phone:<tên>` hoặc `extension:<id>`.
   - Task của một bước trong Plan ghi `plan:<id>`.
   - Task do Desktop tạo trực tiếp ghi `desktop`. Task từ một đề xuất được duyệt ghi người duyệt: `desktop`, `discord` hoặc `phone:<tên>`. Task do reaction của extension tạo ghi `extension:<id>`.
2. **Ghi thêm nguồn.** Khi duyệt một đề xuất trong hàng chờ, `decided_by` vẫn là người bấm duyệt. Một trường `origin` mới ghi nơi đề xuất đến:
   - `api:<tên token>` cho yêu cầu từ API cục bộ;
   - `monitor:<id>` cho đề xuất của monitor;
   - `phone-bot` cho đề xuất của bot Discord;
   - `phone-web:<id máy>` cho đề xuất từ trang điện thoại.

   Lần chạy quy trình cũng có `origin`, và Task của nó kế thừa `origin` đó.
3. **Giao diện.** Chi tiết Task trên Board có dòng "Duyệt bởi …", kèm nguồn nếu có. Mỗi lần chạy trong danh sách cũng có dòng này, vì một Task tạo từ điện thoại hay API có thể được chạy sau đó từ Desktop. Sự kiện `task.created` và `execution.started` mang các trường này, nên dòng thời gian cũng có. Task cũ hiện "không rõ".

### Cách làm

- **Migration mới:** `tasks.decided_by`, `tasks.origin`, `executions.decided_by`, `wf_runs.origin`. Tất cả là `TEXT` và có thể rỗng. Dòng cũ để rỗng.
- **Execution:**
  - Execution của một Task thuộc bước (của lần chạy hay của Plan) lấy `decided_by` của Task đó.
  - Mọi Execution khác ghi `desktop`, vì chỉ Desktop bắt đầu được một Task không thuộc bước nào.
- **Ai được gọi lệnh:** `task.create`, `execution.start` và `plan.propose` chỉ dành cho Desktop đã chứng minh (`desktop_only`). Hiện chỉ Desktop gọi ba lệnh này (`pty_host.rs`). Một Desktop chưa được host nhận khóa, hay Desktop cũ chưa biết chứng minh, sẽ không tạo hay chạy được Task nữa, giống `wfrun.start` từ trước. Lỗi trả về nói cần nhận khóa trong Cài đặt › Agent.
- **Ai đặt giá trị:** client không gửi được `decided_by` hay `origin`. Host tự đặt hai trường này theo đường đi của lệnh.
- **Giao thức:** `Task` có thêm `decidedBy` và `origin`, `Execution` có thêm `decidedBy`, `WorkflowRun` có thêm `origin`. Cả bốn trường là tùy chọn, nên Desktop cũ và host cũ vẫn đọc được.
- **Nhật ký:** sự kiện `task.created` và `execution.started` trong nhật ký có `decidedBy` và `origin`. Dòng thời gian hiện chúng thành chữ. API cục bộ, trang điện thoại và bot tự dựng JSON riêng, không gửi hai trường này ra ngoài.

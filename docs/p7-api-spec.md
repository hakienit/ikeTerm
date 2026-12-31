# Phase 7, gói A: API HTTP cục bộ có token (IKE-107)

Spec chốt 2026-12-06. Người dùng chọn:

- gói đầu là API HTTP cục bộ;
- mỗi token có phạm vi chọn lúc tạo;
- mọi việc từ API chờ người dùng duyệt, qua thông báo và hàng chờ trong app.

## 1. Mục tiêu

Một script hay một bot trên chính máy này đọc được trạng thái ikeTerm (quy trình, lần chạy, task). Nó cũng xin được việc: tạo task, chạy quy trình. Không việc nào chạy trước khi người dùng duyệt trong app.

## 2. Host

- Host mở HTTP trên `127.0.0.1`, chỉ khi có ít nhất một token. Cổng mặc định là 47821; cổng đó bận thì dùng một cổng trống. Cổng thật được ghi vào `api.json` trong thư mục dữ liệu của host (`{"port": 47821}`).
- Xác thực bằng `Authorization: Bearer ikt_…`. Host chỉ giữ SHA-256 của token. Token thật chỉ hiện một lần lúc tạo.
- Request có header `Origin` thì bị từ chối, để chặn trình duyệt. Request có `Host` khác `127.0.0.1:<port>` và `localhost:<port>` cũng bị từ chối, để chặn DNS rebinding.
- Thân request tối đa 64 KiB, chỉ JSON.
- Mỗi lần gọi được ghi `api.call` vào nhật ký sự kiện: token nào, đường dẫn nào, mã trả về. Không ghi thân request.
- Host chỉ chạy khi có Desktop hay việc đang chạy, như hiện nay. API không giữ host sống.

## 3. Phạm vi và đường dẫn

| Phạm vi | Đường dẫn |
|---|---|
| `read` | `GET /v1/workflows`, `GET /v1/runs`, `GET /v1/runs/{id}`, `GET /v1/tasks` |
| `task` | `POST /v1/tasks` `{title, prompt, cwd}`: trả `202` với một yêu cầu đang chờ |
| `run` | `POST /v1/runs` `{workflow, task, ticket?, cwd}`: trả `202` với một yêu cầu đang chờ |
| bất kỳ | `GET /v1/requests/{id}`: một yêu cầu của chính token đó, gồm trạng thái và kết quả (id task hay id lần chạy) |

- `GET /v1/runs/{id}` không trả trace và lời của agent, như một push: chỉ id, trạng thái và tiến độ.
- Một token có `run` không chạy được quy trình của phần mở rộng ngoài quyền đã duyệt cho nó. Người dùng chọn quyền lúc duyệt.

## 4. Yêu cầu và duyệt

- Yêu cầu nằm ở `api_requests` trong `host.db` với trạng thái `pending`, `approved`, `rejected` hay `failed`. Chúng giữ qua lần host khởi động lại.
- Sau khi lần chạy mà một yêu cầu tạo ra bị xóa, token đã gửi yêu cầu đọc `GET /v1/requests/{id}` sẽ thấy `body: {}`; trạng thái và kết quả giữ nguyên. Với các yêu cầu đã quyết định mà không tạo ra lần chạy nào (bị từ chối, bị lỗi, hay đã duyệt để tạo task hoặc ghi chú), host giữ 200 yêu cầu mới nhất; yêu cầu cũ hơn bị xóa và `GET /v1/requests/{id}` trả `404`.
- Desktop hỏi hàng chờ 10 giây một lần (mục 6) và hiện thông báo hệ thống khi có yêu cầu mới. Hàng chờ nằm trong view Task của Agents, ở mục "Yêu cầu từ API".
- Duyệt yêu cầu tạo task: host tạo task (chưa chạy). Duyệt yêu cầu chạy quy trình: mở hộp Chạy quy trình đã điền sẵn; bấm Chạy mới là duyệt, với quyền và giới hạn người dùng chọn ở đó. Từ chối: yêu cầu ghi `rejected`.
- Một token có tối đa 20 yêu cầu đang chờ. Yêu cầu thứ 21 bị trả `429`.
- Host từ chối cách chạy người dùng chọn (`invalid_args`, ví dụ thư mục không còn): yêu cầu quay lại `pending`, có lý do, để duyệt lại hay từ chối. Lỗi khác làm yêu cầu thành `failed`.
- `api.request_list` cắt mỗi chữ của yêu cầu còn 300 ký tự, để danh sách luôn vừa một frame. `api.request_get` trả một yêu cầu đầy đủ.

## 5. Token

- Desktop tạo, liệt kê và thu hồi token ở Cài đặt › Tích hợp › API. Mỗi token có tên và phạm vi. Danh sách hiện lần dùng cuối.
- Thu hồi xong thì token không dùng được nữa. Các yêu cầu đang chờ của nó bị từ chối.

## 6. Quyết định sau review

- **Cổng:** client đọc cổng từ `api.json`, không gõ cứng. Bản dev và bản release cùng chạy trên một máy, nên một host luôn phải dùng cổng khác 47821.
- **Cap và hàng chờ:** host nói cap `api` trong `hello`. Desktop chỉ gửi lệnh `api.*` tới host có cap đó: host v0.0.13 cắt kết nối khi gặp lệnh lạ. Desktop hỏi hàng chờ 10 giây một lần, không dùng push mới. Một `Event` lạ làm client cũ cắt kết nối.
- **Duyệt:** một bước nguyên tử trong host. Host chỉ đổi `pending` sang `approved` khi yêu cầu còn `pending`, nên bấm hai lần hay hai Desktop không chạy hai lần. Host chạy đúng quy trình, việc và thư mục đã lưu trong yêu cầu; Desktop chỉ gửi cài đặt (quyền, giới hạn, model, effort, runtime). Bắt đầu chạy mà lỗi thì yêu cầu thành `failed`, có lý do.
- **`GET /v1/tasks`:** id, tiêu đề, trạng thái, thời điểm tạo. Không có prompt.
- **Nhật ký:** lần gọi không xác thực được không được ghi từng lần. Một tiến trình bất kỳ trên máy có thể gửi rất nhiều.
- **Host ở xa:** chỉ host của máy này (`iketerm --host`) mở API. `iketerm-host` trên máy khác không mở: loopback của một máy chủ dùng chung mở cho mọi người dùng trên đó.
- **Máy chủ HTTP:** viết bằng std, không thêm thư viện. Mỗi kết nối có thời hạn đọc 5 s. Tối đa 16 kết nối cùng lúc, 8 KiB header, 64 KiB thân, đếm theo byte đọc được chứ không theo `Content-Length`. Không đường nào trong đó được panic: bản release dừng cả host khi panic.

## 7. Làm theo thứ tự

1. **A1, host** (IKE-182): bảng token và yêu cầu, lệnh Desktop (`api.token_*`, `api.request_*`), máy chủ HTTP, các đường dẫn ở mục 3, nhật ký.
2. **A2, Desktop** (IKE-183): Cài đặt › API, hàng chờ, thông báo, duyệt và từ chối.

Kiểm:

- Rust: token và phạm vi, `Origin` và `Host`, giới hạn kích thước, `429`, duyệt và từ chối, thu hồi.
- Gọi thật qua TCP trong test.
- e2e cho phần Desktop.

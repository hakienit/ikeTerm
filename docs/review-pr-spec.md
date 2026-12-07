# Xem thay đổi của task rồi tạo PR (IKE-199)

Nguồn: `docs/product-goal-v2.1.md`, P8, mission 9: xem kết quả trước khi nhận.

## 1. Quyết định của người dùng (2026-12-07)

- **Diff:** như một PR. Diff gồm nhánh hiện tại so với nhánh gốc (cả commit và file), cộng phần chưa commit.
- **Host:** cả host của máy này và host từ xa. Host đọc diff và tạo PR ngay trên máy đó, bằng đăng nhập `gh` hoặc `glab` của máy đó.
- **Tạo PR:** ikeTerm tự làm, sau một hộp xác nhận. Hộp xác nhận hiện nhánh, tiêu đề và mô tả; tiêu đề và mô tả lấy từ task, sửa được. Đang ở nhánh mặc định thì ikeTerm tạo nhánh mới. Sau đó ikeTerm commit phần chưa commit, push, chạy `gh pr create` hoặc `glab mr create`, rồi trả về link PR.

## 2. Điều đã kiểm trong code

- Task của host chạy thẳng trong `cwd`. Mỗi task không có worktree riêng.
- Source Control có `git_compare` (`other...HEAD`) và diff từng file. Đó là lệnh Tauri, chỉ chạy trên máy này, và không gồm phần chưa commit.
- Trong `src/` và `src-tauri/src` chưa có chỗ nào tạo PR.
- Client của host chờ mỗi câu trả lời tối đa 20 giây.

## 3. Thiết kế

- **Một đường cho mọi host.** Host có lệnh `review.read`, `review.diff` và `review.pr_create`, sau cap `review`.
  - Chỉ Desktop đã chứng minh mới gọi được. Điện thoại hay token API không bao giờ làm host push.
  - Host chưa có cap thì hộp báo lý do (dừng terminal của host rồi mở lại ikeTerm).
- **Task chọn thư mục.** Desktop gửi id của task, không gửi đường dẫn.
- **Mọi đường dẫn tính từ gốc repo**, kể cả khi task chạy trong một thư mục con.
- **Code git.** Module `git` build được khi không có `gui`. Host chỉ dùng bộ chạy lệnh, `diff` và `review`.
- **`review.read`** trả về:
  - nhánh, hoặc không có nếu HEAD tách khỏi nhánh;
  - nhánh gốc và các nhánh của origin;
  - thư mục có đang ở chính nhánh gốc không;
  - lý do không tạo PR được (HEAD tách khỏi nhánh, đang merge hoặc rebase dở);
  - số commit đi trước;
  - forge (`github` hay `gitlab`, theo URL của origin; origin khác thì chỉ xem diff);
  - danh sách file;
  - một dấu (stamp).
- **Nhánh gốc.** Nhánh gốc là `origin/HEAD`. Origin không chỉ nhánh mặc định thì người dùng chọn một nhánh của origin; ikeTerm không đoán.
- **File.** Danh sách file là cây làm việc so với merge-base với nhánh gốc, cộng file chưa track.
  - Mỗi file ghi đã commit trên nhánh, chưa commit, hay cả hai.
  - Mỗi file có số dòng thêm và bớt. File nhị phân, hoặc repo lồng bên trong, thì không có số dòng.
  - Số dòng của file chưa track được đếm từ chính file đó, không chạy git cho từng file.
- **Dấu.** Dấu là hash của HEAD, nhánh gốc, `git status` và nội dung mọi file đã đổi (`hash-object --no-filters`).
- **`review.diff`** trả patch của một file, từ merge-base tới cây làm việc. File chưa track thì so với rỗng. Patch dài thì cắt ở 200 000 ký tự.
- **Lệnh chậm.** Hai lệnh đọc chạy ngoài luồng của kết nối.
- **`review.pr_create` (R2).**
  - Host đọc lại thư mục. Dấu khác thì từ chối. Sau đó host stage các đường dẫn trong `status` của chính nó.
  - Từ chối khi: đang có lần chạy hay task chạy ở bất kỳ đâu trong repo; HEAD tách khỏi nhánh; đang merge hoặc rebase dở; không có gì để gửi; origin không phải GitHub hay GitLab; quá 2000 đường dẫn thay đổi (thêm thư mục không cần vào .gitignore).
  - Đang ở nhánh gốc, hoặc ở nhánh mặc định của origin khi chọn nhánh gốc khác, thì bắt buộc tạo nhánh mới: không bao giờ commit thẳng lên nhánh đó.
  - Mỗi tiến trình con chạy trong nhóm tiến trình riêng; quá giờ thì giết cả nhóm (unix).
  - Mỗi bước chỉ chạy khi cần: tạo nhánh, commit, push, mở PR. Thử lại sau một lần push lỗi sẽ làm nốt; PR đã có thì trả về link của nó.
  - Tiêu đề và mô tả đi qua argv, không qua shell. Tên nhánh được kiểm bằng `git check-ref-format`.
  - Mỗi tiến trình con có giới hạn thời gian. Client chờ lâu hơn 20 giây cho riêng lệnh này.
  - Host ghi sự kiện `review.pr_created` (task, nhánh, URL; không ghi tiêu đề và mô tả).
- **Hộp xác nhận (R3)** nói rõ:
  - diff là cả nhánh, không chỉ phần việc của task này;
  - sau đó thư mục ở lại nhánh mới;
  - các file sẽ commit, nhánh gốc, và host nào dùng đăng nhập của nó để tạo PR.

## 4. Các gói

| Gói | Việc | Ticket |
|---|---|---|
| R1 | `review.read` và `review.diff` trên host, cùng lệnh của Desktop | IKE-212 |
| R2 | `review.pr_create` | IKE-213 |
| R3 | Giao diện trong Agents › Task: xem thay đổi, rồi hộp Tạo PR | IKE-214 |

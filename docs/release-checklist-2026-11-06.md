# Checklist release ikeTerm v0.1.7 (12:00 ngày 6/11/2026)

Quyết định: dùng bản v0.1.7 đã phát hành, không tag bản mới. Từ `v0.1.7` tới `83bcb55` chỉ có commit tài liệu (`docs/competitors/`).

## Đã kiểm tự động (10:52, macOS, `claude` 2.1.301)

- [x] `npx tsc --noEmit` sạch
- [x] `npm run check` đạt
- [x] `cargo clippy --all-targets -- -D warnings` sạch
- [x] `cargo test`: 38 test đạt, 6 bị bỏ qua (ignored)
- [x] `npx playwright test`: 80 test đạt, 3 bị bỏ qua (skipped)
- [x] `cargo test real_claude -- --ignored --test-threads=1`: 4/4 đạt, dùng `claude` thật với haiku
- [x] CI trên `main` xanh
- [x] GitHub Release v0.1.7 có đủ dmg, exe, các file `.sig` và `latest.json` (macOS và Windows)

## Kiểm thủ công trong app thật (trước 12:00)

Dùng preset `claude --model claude-haiku-5-5` cho mọi tab Claude.

- [x] ~~**10:55 Cập nhật qua banner.**~~ Không làm được: repo `hakienit/ikeTerm` để private, nên URL `latest.json` trả 404 cho updater. `check()` trong `UpdateBanner.tsx` nuốt lỗi này, nên banner không hiện.
- [x] **Cài 0.1.7 bằng tay** (đã làm). App trong `/Applications` giống hệt app trong dmg (`diff -rq`), bản `0.1.7`, mở được. Thoát ikeTerm, rồi chạy:
  ```sh
  gh release download v0.1.7 -R hakienit/ikeTerm -p '*.dmg' -D /tmp/iketerm
  hdiutil attach /tmp/iketerm/ikeTerm_0.1.7_aarch64.dmg
  ditto /Volumes/ikeTerm/ikeTerm.app /Applications/ikeTerm.app
  hdiutil detach /Volumes/ikeTerm
  xattr -cr /Applications/ikeTerm.app
  ```
  Đạt khi: lệnh `defaults read /Applications/ikeTerm.app/Contents/Info.plist CFBundleShortVersionString` in ra `0.1.7`.
- [ ] **11:00 Tìm thấy `claude`.** Mở app từ Finder (không mở từ terminal), mở tab Claude.
  Đạt khi: trong 5 giây sidebar hiện trạng thái `rảnh`.
- [ ] **11:05 Gửi prompt.** Gửi `Reply with exactly the word ONE` qua hộp thoại gửi nhiều agent.
  Đạt khi: trạng thái chuyển `busy` rồi về `idle`, và tab hiện chữ ONE.
- [ ] **11:10 Hàng đợi.** Khi agent đang `busy`, gửi thêm một prompt nhưng không bật steer.
  Đạt khi: chip hiện "1 prompt chờ", và prompt chỉ gửi đi đúng một lần, lúc agent về `idle`.
- [ ] **11:15 Cần bạn.** Bảo Claude chạy một lệnh cần xin quyền.
  Đạt khi: tab nằm trong nhóm "Cần bạn" và `⌘⇧N` chọn đúng tab đó. Thông báo hiện khi cửa sổ không được focus.
- [ ] **11:18 Dừng.** Khi agent đang `busy`, bấm nút Dừng.
  Đạt khi: lượt bị ngắt, còn tab và phiên vẫn giữ.
- [ ] **11:20 Đóng cửa sổ.** Xếp một prompt, rồi đóng cửa sổ bằng nút đỏ.
  Đạt khi: hộp thoại cảnh báo prompt sẽ mất. Chọn **No** thì cửa sổ ở lại, chọn **Yes** thì cửa sổ đóng.
- [ ] **11:25 Khôi phục phiên.** Mở lại app.
  Đạt khi: tab Claude chạy `claude --resume` trên phiên cũ và bố cục pane được khôi phục.
- [ ] **11:30 Worktree.** Tạo task mới có worktree. Sửa một file, mở panel Thay đổi.
  Đạt khi: thư mục worktree tồn tại, diff có màu hiện đúng, và nhận xét theo dòng được gửi vào tab Claude.
- [ ] **11:35 Bảng Agents.** Mở bảng Agents từ thanh trên.
  Đạt khi: mỗi tab có một thẻ ở đúng cột, và nút Mở, nút Dừng đều hoạt động.
  **Trượt ở 0.1.7:** canvas `.xterm-link-layer` của WebGL nằm đè lên bảng và nuốt click. Đã sửa (`isolate` trên lưới pane trong `src/App.tsx`, test `e2e/webgl.spec.ts`), nhưng chưa có trong bản build. Tạm thời, mở tab bằng cách bấm vào hàng của nó ở sidebar.

## Dự phòng (11:40 đến 12:00)

- [ ] Nếu cập nhật qua banner lỗi: tải `ikeTerm_0.1.7_aarch64.dmg` từ GitHub Releases, cài đè, rồi chạy `xattr -cr /Applications/ikeTerm.app`.
- [ ] Nếu 0.1.7 có lỗi chặn: cài lại dmg v0.1.6 từ GitHub Releases.
- [ ] Ghi kết quả smoke (ngày, OS, `claude --version`, bản ikeTerm) vào cuối `HANDOFF.md`.

## Lưu ý khi dùng thật

- Thoát bằng nút đóng cửa sổ. `Cmd+Q` không hỏi trước, nên prompt đang xếp hàng sẽ mất.
- Hàng đợi prompt chỉ nằm trong bộ nhớ, nên mất khi khởi động lại app.
- Khi agent ở trạng thái `shell` (còn lệnh nền chạy), prompt xếp hàng sẽ không gửi đi.
- App chỉ được ký ad-hoc, chưa notarize. Nếu đưa cho người khác dùng, họ sẽ gặp Gatekeeper (macOS) hoặc SmartScreen (Windows) chặn.
- Cập nhật trong app không hoạt động khi repo còn private. Muốn sửa sau release: công khai repo, hoặc đặt `latest.json` và các bản build ở một host công khai.
- Windows chưa từng được chạy bằng app thật. Muốn dùng trên Windows thì chạy `docs/smoke.md` mục 3 trước.

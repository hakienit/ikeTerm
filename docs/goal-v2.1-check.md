# Kiểm chứng Product Goal v2.1

Ngày 2026-12-07. Ticket IKE-221. So `docs/product-goal-v2.1.md` với code hiện tại, sau khi P7, P8 và IKE-195 đã xong.

## Mốc kiểm

- Code: `main` ở 469cfa1.
- CI `ci.yml` xanh trên 469cfa1: run 47828196571. Job `test` chạy `cargo test` trên macOS, Windows và Ubuntu. Lint và e2e Playwright chỉ chạy trên macOS (`ci.yml` dòng 41 và 57).
- `real-app-e2e.yml` chỉ chạy khi gọi tay (`on: workflow_dispatch`). Lần xanh gần nhất là run 47624405904, ngày 2026-12-06, trên 598d8ba. Run này có sau D1 bước 1 (211d292) nhưng trước D2, D3, toàn bộ P8 và IKE-195, và chưa chạy lại từ đó.
- QA P8 trên app thật: `docs/qa-p8.html`, IKE-218.

## Cách làm

Bốn agent phụ đọc code theo bốn câu hỏi. Chúng đọc riêng, không sửa gì và không chạy test. Mỗi kết luận của chúng phải có file, dòng và câu trích.

Kết quả của agent chỉ là đầu mối. Những dòng làm căn cứ cho một lỗ hổng hay cho một việc P9 thì tôi đã mở lại đúng chỗ trong code. Dòng nào chỉ dựa vào ticket thì ghi rõ "(theo ticket)".

Ngoài ra tôi gom các dòng "Not verified" trong comment đóng ticket, từ IKE-182 tới IKE-219, cùng các chú thích `ponytail:` trong code.

## 1. Bốn quyết định của v2.1

| Quyết định | Trạng thái | Bằng chứng |
| --- | --- | --- |
| 1. Lịch và trigger: hàng chờ hoặc quy tắc đã duyệt | Một phần: đạt cho monitor trên host, không đạt cho monitor trong app (lỗ hổng 2a) | Không có quy tắc thì monitor tạo đề xuất (`monitors.rs` dòng 321). Đề xuất đó chỉ Desktop duyệt được. Quy tắc ghi `decided_by` là `rule:<id>` (`monitors.rs` dòng 350). Quy tắc chạy chỉ khi nó đã được duyệt (dòng 344), sandbox đang bật (dòng 347) và chưa quá số lần mỗi giờ (dòng 353). Reaction của extension không đi qua hàng chờ: nó chạy theo quyền `actions` đã duyệt lúc cài, và ghi `extension:<id>` (`reactions.rs` dòng 476). |
| 2. Webhook vào thuộc P8 | Đạt | IKE-200. QA thật qua ngrok: GitHub (mục 6, 7) và Linear (mục 8). Webhook chỉ đánh thức monitor (`webhook.rs` dòng 142), không tự bắt đầu việc gì. |
| 3. P8 gồm bốn việc | Đạt, còn QA Funnel | IKE-197 đến IKE-200 đã xong. Phần Funnel của mục 6 và mục 9 trong QA chờ tailnet. |
| 4. Duyệt từ điện thoại: Tailscale và PIN, WiFi tắt mặc định | Đạt | `phone_web_decide` từ chối đường WiFi khi công tắc tắt, từ chối khi chưa có PIN, và khóa sau nhiều lần sai (`phone_web.rs` dòng 375 đến 383). |

## 2. Bốn điều cốt lõi

### Điều 1. Điều phối tập trung, thực thi phân tán

Đạt.
- Plan có schema riêng (`host/plan.rs` dòng 24), được gửi cho Claude bằng `--json-schema` (`runtime/claude.rs` dòng 224).
- Orchestrator duyệt Plan, xếp lịch các bước và giữ gate (`tasks/orchestrator.rs` dòng 83, 206, 321).
- Test chạy một Plan từ đầu tới cuối, nhưng với runtime giả. Test unit là `an_approved_plan_runs_its_steps_after_the_steps_they_wait_for_and_ends_done`, test e2e là `e2e-real/delegation.spec.ts` dòng 88. Bản chạy với Claude thật (`real_claude_whole_plan_haiku`) có `#[ignore]` và chỉ chạy tay.

### Điều 2. Thực thi không phụ thuộc UI

Một phần.
- **Đạt.**
  - Host sống tiếp khi app đóng (`pty_host.rs` dòng 1575 đến 1587, `e2e-real/host.spec.ts` dòng 33).
  - Monitor trên host chạy khi app đóng. QA P8 mục 2 đã thử trên app thật.
  - Khi host khởi động lại, các lần chạy dở được đánh dấu `lost` hoặc failed (`tasks.rs` dòng 846, `engine.rs` dòng 671).
- **Lỗ hổng 2a. Monitor của Desktop vẫn là mặc định.**
  - Hộp tạo monitor có lựa chọn "Trong app: gửi vào tab Claude" và chọn nó sẵn (`monitor-dialog/steps.tsx` dòng 51 và 54: `m.host?.hostId ?? "app"`). Ô chọn chỉ ẩn khi danh sách host rỗng. Điều này không xảy ra từ App, vì `useHostMonitors` luôn có host của máy này (sửa ngày 2026-12-07, IKE-226).
  - Monitor trong app chạy bằng timer của React (`useMonitors.ts` dòng 206). Nó tự giao issue và mở worktree qua `runWorkflow` (`App.tsx` dòng 837 đến 870). Đóng app thì tất cả dừng.
  - Hàng đợi prompt chỉ nằm trong bộ nhớ (`useQueuedPrompts.ts` dòng 13).
  - Lỗ hổng này chạm cả quyết định 1 và điều 4. Monitor mới trong app mặc định `deliver: "auto"` (`monitor-dialog/MonitorDialog.tsx` dòng 152). Chữ lấy từ tracker được gõ thẳng vào tab Claude khi tab rảnh (`useMonitorBridge.ts` dòng 70 đến 72). Tab đó là tab tương tác, không có sandbox. Không có hàng chờ, không có quy tắc, không ghi `decided_by`. Lần duyệt duy nhất là lúc người dùng tạo monitor.
- **Lỗ hổng 2b. Một số thay đổi trạng thái không thành sự kiện.** Dòng thời gian không thấy chúng:
  - **Tắt sandbox hoặc đổi danh sách domain.** Toàn bộ `sandbox_set` (`tasks.rs` dòng 458 đến 461) chỉ kiểm Desktop rồi ghi tệp, không ghi sự kiện. Grep `"sandbox.` trong `host` không thấy kiểu sự kiện nào. Đây là thay đổi quan trọng nhất về an toàn.
  - **Nhận hay gỡ khóa của một Desktop.** `desktops_change` (`server.rs` dòng 105 đến 111) cũng chỉ kiểm Desktop rồi ghi tệp. Grep `"desktop.` không thấy kiểu sự kiện nào.
  - **Ghép tài khoản Discord, bật hay tắt bot, gỡ ghép** (`phone.rs` dòng 607, 536, 551).
  - **Hồ sơ chạy của điện thoại** (`phone_ops.rs` dòng 255). Bật hay tắt trang điện thoại, và tạo mã ghép (`phone_web.rs` dòng 249, 272).
  - **Webhook bị từ chối.** Chỉ tăng bộ đếm (`webhook.rs` dòng 123 và 136).
  - **Đề xuất hết hạn** (`phone_ops.rs` dòng 207).

### Điều 3. Chạy trên macOS, Windows và Linux, có test trên CI

Một phần.
- **Đạt.** `cargo test` chạy trên cả ba OS. Binary của host được build trên cả ba OS (`ci.yml`, job `host-binary`).
- **Lỗ hổng 3a. Windows không có hàng rào nào cho lần chạy.**
  - Không có sandbox (`sandbox.rs` dòng 75).
  - Luật chặn công cụ Read và Edit cũng bị bỏ trên Windows (`sandbox.rs` dòng 135: `if !cfg!(windows)`). Chú thích ở dòng 7 lại nói luật quyền vẫn giữ. Spec đã ghi điều này (`desktop-identity-spec.md` dòng 113).
  - Người dùng đã chọn điều này: trên Windows vẫn chạy, và Cài đặt cùng hộp Chạy quy trình nói rõ cổng duyệt không chặn được tác tử (`desktop-identity-spec.md` dòng 69). Đây là giới hạn đã chấp nhận, không phải lỗi mới.
  - Suy ra, chưa thử: trên Windows, một lần chạy đọc được `host.json` và khóa riêng của Desktop, nên có thể tự duyệt gate của nó.
  - **Xử lý một phần ở IKE-227 (P9 A5).** Luật Read và Edit được viết cho Windows (chưa thử với Claude thật). Công tắc "Chỉ chạy khi có hàng rào" cho host từ chối mọi lần chạy không có hàng rào. Bash trên Windows vẫn không bị rào. Xem `p9-spec.md` mục A5.
- **Lỗ hổng 3b. Linux chưa từng chạy hàng rào thật.**
  - Code dò `bwrap` và `socat` (`sandbox.rs` dòng 80 đến 88).
  - Unix socket chỉ bị chặn khi có seccomp (spec dòng 112).
  - Test hàng rào với Claude thật chỉ chạy tay, và chỉ trên macOS.
  - **Xử lý ở IKE-230 (P9 B2).** Luật hàng rào của host chạy qua sandbox-runtime trên CI Linux. Trên Ubuntu 24.04 nguyên bản, host từng báo có hàng rào dù sandbox không khởi động được; nay host báo `userns` kèm cách mở. Socket của host vẫn ngoài tầm khi không có seccomp. Chưa thử Claude Code thật trên Linux. Xem `p9-spec.md` mục B2.
- **Lỗ hổng 3c. Quy tắc monitor không bao giờ chạy trên Windows.** `rule_start` từ chối khi không có sandbox (`monitors.rs` dòng 347). Cách này an toàn, nhưng trên Windows, monitor chỉ tạo được đề xuất.
- **Lỗ hổng 3d. Test của P7 và P8 chỉ chạy trên Unix.**
  - Test webhook và monitor có `#[cfg(unix)]` (`monitors.rs` dòng 549, 642, 758, 799, 889).
  - Test giọng nói cũng vậy (`phone.rs` dòng 1564 đến 1632, `voice.rs` dòng 251).
  - Test tệp secrets cũng vậy (`keychain.rs` dòng 116). Không có test nào cho `wincred`.
  - e2e Playwright chỉ chạy trên macOS.
  - IKE-229 (P9 B1): test monitor, webhook và giọng nói nay chạy cả trên Windows, thay `/bin/cat` và `sh` bằng `node`. Có thêm test `wincred` chỉ chạy trên Windows. Test tệp secrets vẫn chỉ cho Unix, vì Windows giữ token trong Credential Manager. `real-app-e2e` có thêm `monitors.spec.ts`. e2e Playwright vẫn chỉ chạy trên macOS. Xem `p9-spec.md` mục B1.
- **Chưa thử: `gh_env` chỉ có trên macOS.** Đó là token gh do host đưa cho lần chạy (`sandbox.rs` dòng 99). Trên Linux `gh` không cần Keychain nên có thể không cần nó, nhưng `gh` trong sandbox Linux chưa được thử.

### Điều 4. Người dùng kiểm soát

Phần lớn đạt. Bảng các đường bắt đầu việc:

| Đường | `decided_by` | Lần duyệt |
| --- | --- | --- |
| Desktop chạy quy trình (`engine.rs` dòng 140) | `desktop` | Desktop đã chứng minh bằng khóa (IKE-203) |
| API cục bộ (`api.rs` dòng 470) | `desktop` | Người dùng duyệt yêu cầu trên Desktop |
| Đề xuất của monitor | `desktop` | Như API |
| Quy tắc monitor (`monitors.rs` dòng 341) | `rule:<id>` | Quy tắc đã duyệt, sandbox bật, giới hạn mỗi giờ |
| Discord (`phone_ops.rs` dòng 355) | `discord` | Tài khoản đã ghép gõ mã hoặc bấm nút |
| Trang điện thoại (`phone_web.rs` dòng 396) | `phone:<tên máy>` | PIN, qua Tailscale |
| Reaction của extension (`reactions.rs` dòng 476) | `extension:<id>` | Quyền `actions` đã duyệt lúc cài |
| Các bước của Plan và vòng sửa | theo lần chạy hoặc Plan | Lần duyệt Plan hoặc lần chạy |

- **Lỗ hổng 4a. Task và Execution không ghi ai bắt đầu chúng.**
  - Bảng `tasks` và `executions` không có cột người quyết định. Chỉ lần chạy quy trình, gate và Plan có `decided_by`.
  - Ba lệnh `task.create`, `execution.start` và `plan.propose` cũng không kiểm `desktop_only` (`server.rs` dòng 245, 250, 253). Gate `before_run` chỉ có khi người gọi gửi kèm grant (`tasks.rs` dòng 418).
  - Hiện chỉ Desktop gọi ba lệnh này (`pty_host.rs` dòng 609, 628, 695, 726).
  - Thêm `desktop_only` gần như không chặn thêm ai. Token và khóa riêng của Desktop cùng nằm trong thư mục dữ liệu (spec dòng 75, 167). Tiến trình nào đọc được token thì cũng đọc được khóa. Spec cũng để tiến trình cùng tài khoản ngoài sandbox ra ngoài phạm vi (spec dòng 17, 47, 48).
  - Vì vậy chỗ thiếu thật là bản ghi: Task và Execution không truy được về lần duyệt nào.
  - `spawn` là mở terminal, không phải bắt đầu việc của agent. Nó không thuộc lỗ hổng này.
- **Lỗ hổng 4b. Quy tắc gắn với id của quy trình, không gắn với nội dung.**
  - Mã băm của quy tắc chỉ gồm các trường của monitor (`monitors.rs` dòng 204 đến 214).
  - Sửa quy trình hay vai trò thì quy tắc đã duyệt chạy nội dung mới mà không hỏi lại.
  - IKE-210 ghi rõ đây là quyết định chưa được người dùng chốt.
- **Lỗ hổng 4c. Duyệt qua hàng chờ đều ghi `desktop`.** Nguồn gốc (token API hay monitor) chỉ còn trong dòng `api_requests` và nhật ký.
- **Lỗ hổng 4d. Thẻ duyệt trên điện thoại không cảnh báo khi host chạy không có sandbox.** Spec ghi "chưa làm" (`desktop-identity-spec.md` dòng 140). Ticket IKE-204 cũng ghi như vậy. **Đã xử lý ở IKE-228 (P9 A6).**
- **Lỗ hổng 4e. Gỡ khóa của một Desktop không cắt kết nối đã chứng minh bằng khóa đó.** Đây là giới hạn đã biết, ghi trong spec mục 9.
- **Lỗ hổng 4f. Giới hạn mỗi giờ của reaction chỉ nằm trong bộ nhớ** (`reactions.rs` dòng 437, agent báo, chưa mở lại). Host khởi động lại thì bộ đếm về 0.
- **Giới hạn đã biết, ghi lại cho đủ:**
  - Host từ xa chưa có khóa nào thì Desktop chứng minh trước được nhận (IKE-203: "otherwise first connect (first come)").
  - Đóng một chặng làm tay chỉ Desktop làm được, nhưng không ghi người quyết định, chỉ ghi chú thích (`engine.rs` dòng 616 đến 620).
  - `decided_by` của trang điện thoại là `phone:<tên>`, và tên do điện thoại tự đặt lúc ghép (`phone_web.rs` dòng 551). Tên có thể trùng. Id của thiết bị chỉ nằm trong nhật ký. Đã sửa 2026-12-31 (IKE-317): ghi mã thiết bị.

## 3. Mốc M1 đến M9

| Mốc | v2.1 ghi | Nay | Ghi chú |
| --- | --- | --- | --- |
| M1 Persistent Execution | Đạt | Đạt | Host tách riêng. QA P8 mục 2: monitor chạy khi app đóng. |
| M2 Agent Operations | Đạt | Đạt | Board có Task, Execution và Plan, cùng Xem thay đổi và Tạo PR (IKE-199). |
| M3 Multi-Agent | Đạt | **Một phần** | Agent chỉ đề xuất Plan. Host chạy các bước sau khi người dùng duyệt. Agent đang chạy không tự tạo task hay agent con trên host, và đó là cố ý, vì sandbox chặn nó khỏi host (`sandbox.rs` dòng 1 và 176). v2.1 ghi "Đạt" là dựa vào Plan. |
| M4 Parallel Engineering | Đạt | Đạt (chưa mở lại) | `max_parallel`, worktree (theo ticket). |
| M5 Workflow Observability | Một phần | Đạt trong code, còn lỗ hổng 2b | Dòng thời gian của host có chi phí theo lần chạy và theo ngày (`HostTimelineView.tsx` dòng 50 và 235). QA P8 mục 1 đã thử. |
| M6 Remote Execution | Một phần | Một phần | Chưa từng SSH thật tới máy khác. e2e dùng proxy trên cùng máy (`remote_hosts.rs` dòng 34). |
| M7 Extensibility | Đạt | Đạt (chưa mở lại) | Không đổi. |
| M8 Anywhere Operations | Một phần | Một phần: đủ trong code trừ Telegram, chưa chạy thật | Discord C1 đến C4, trang điện thoại D1 đến D3, webhook vào. Không có Telegram. Phần lớn chưa thử trên máy thật (mục 5). |
| M9 Autonomous Engineering | Chưa | Một phần | Đã có monitor trên host kèm quy tắc, chi phí và webhook. Chưa có: Agent Evaluations, Memory Management, Advanced Recovery (host chỉ đánh dấu `lost`, không chạy tiếp), Multi-Host Load Balancing, Plugin Ecosystem Expansion. |

## 4. Mười hai hạng mục

| Hạng mục | Trạng thái | Thay đổi so với v2.1 |
| --- | --- | --- |
| Background daemon | Đạt | Đã mở lại code. Đăng ký lúc đăng nhập có trên cả ba OS (`autostart.rs`). Trên macOS, chỉ ghi plist mà không gọi `launchctl`, nên phải chờ lần đăng nhập sau (dòng 3). Tùy chọn này mặc định tắt (`config.rs` dòng 213). Chưa có test nào đăng nhập lại để thấy host tự chạy. |
| Local host | Đạt | Đã mở lại code. Host tự thoát khi rảnh (`lifecycle.rs` dòng 167), mặc định sau 10 phút. Bản `--resident` không thoát. Có test trong `host/tests.rs`. |
| Remote host | Một phần | Không đổi, đã mở lại code: e2e đi qua proxy trên cùng máy. |
| Central orchestrator | Đạt | Đã mở lại code, xem điều 1. |
| Agent delegation | Đạt | Đã mở lại code. Runtime chỉ có Claude, và một runtime giả trong bản debug (`runtime/mod.rs` dòng 294). Adapter interactive chưa từng chạy với Claude thật, kể cả test chạy tay (`e2e-real/runtime.spec.ts` dòng 7). |
| Workflow engine | Đạt (chưa mở lại) | Không đổi. |
| Event store | Đạt | `events.tail` đã có màn hình (IKE-197). Còn lỗ hổng 2b. |
| Agent Board | Đạt | Đã có diff và tạo PR (IKE-199). |
| Extensible platform | Đạt (chưa mở lại) | Không đổi. |
| Internal agent, bot | Đạt trong code, chưa chạy thật | B1, B2, C1 đến C4, D1 đến D3 đã xong. Webhook ra qua extension, webhook vào ở P8. Chưa thử bot Discord thật hay điện thoại thật (mục 5). |
| Observability | Đạt | Chi phí theo lần chạy và theo ngày. |
| Security, policy | Đạt, có rủi ro | Danh tính `desktop` đã được chứng minh bằng Ed25519 (IKE-203). Lần chạy có sandbox trên macOS (IKE-202 đến IKE-205). Còn các lỗ hổng 3a, 4a, 4b và 4d. |

## 5. Chưa chạy thật

Các dòng dưới đây gom từ comment đóng ticket và QA P8.

- **Hàng rào của lần chạy.** Linux (bubblewrap, seccomp) và Windows chưa chạy tay. git qua ssh bị chặn theo thiết kế. Remote HTTPS ngoài GitHub, như GitLab, chưa thử. (IKE-202, IKE-205)
- **Khóa Desktop.** Chưa thử host từ xa với hai Desktop. Quyền của tệp khóa trên Windows chưa kiểm. (IKE-203)
- **Xóa mục Keychain cũ.** Việc này chỉ chạy trong bản release, nên cần kiểm ở lần phát hành tới. (IKE-204)
- **Bot Discord.** Chưa thử bot thật bằng tay, chưa thử tin nhắn thoại thật. whisper.cpp và ffmpeg thật chưa thử, kể cả với tiếng Việt. Settings chưa tự tìm `whisper-cli`. (IKE-186 đến IKE-189)
- **Trang điện thoại.** Chưa thử trên host thật và điện thoại thật. Chưa thử Tailscale thật, WiFi thật, hộp hỏi của tường lửa macOS, hay máy ngủ rồi thức. Duyệt đề xuất chạy quy trình qua `/v1/decide` chưa có test. (IKE-191 đến IKE-193, IKE-201)
- **Monitor trên host.**
  - Chưa thử host Windows hay host từ xa.
  - Gate của một chặng bên trong lần chạy theo quy tắc chưa thử.
  - Lưu hay xóa monitor đúng lúc nó đang fetch chưa thử.
  - Hỏi lại khi token bị mất (`tokensLost`) chưa có e2e.
  - Fixture chỉ chứng minh code Rust đọc giống code TS. Chưa đối chiếu với output thật của Jira, GitLab, Sentry hay GitHub.
  - Monitor đang bật thì host không bao giờ rảnh, nên host chỉ nhận binary mới khi được khởi động lại.
  - (IKE-208 đến IKE-211)
- **Xem thay đổi và tạo PR.** Đường glab chưa có test. Chưa thử host từ xa hay Windows. Trên Windows, khi hết giờ chỉ tiến trình con trực tiếp bị dừng. (IKE-212 đến IKE-214)
- **Webhook.** Chưa thử qua Tailscale Funnel thật, và chưa thử cảnh báo Funnel của trang điện thoại (QA P8 mục 6 phần Funnel, mục 9).
- **Từ trước, vẫn còn.**
  - Adapter interactive với Claude thật.
  - `claude.cmd` thật trên Windows.
  - SSH thật tới máy khác.
  - Đăng ký lúc đăng nhập trên Windows, thử bằng tay.
- **`real-app-e2e.yml`.** Chưa chạy lại từ 2026-12-06. P7 D, P8 và IKE-195 chưa đi qua workflow này.

## 6. Nợ khác

- **Ô model trong form quy tắc.** Form quy tắc chưa có ô này. QA P8 phải gửi model bằng lệnh. `DEFAULT_RUN_SETTINGS.model` là chuỗi rỗng.
- **Nhóm sự kiện trên dòng thời gian.** `role.*`, `workflow.*` và `extension.*` không thuộc nhóm lọc nào, nên chỉ hiện ở "Tất cả" (`HostTimelineView.tsx` dòng 23 đến 31).
- **Nhật ký sự kiện của API.** `api.call` được ghi cho mọi lần gọi API, nên một script hỏi liên tục sẽ làm đầy nhật ký. (IKE-182)
- **Thông báo yêu cầu API.** Thông báo vẫn hiện khi cửa sổ đang được chọn, khác các thông báo khác. (IKE-183)
- **Monitor chạy lần lượt.** Một luồng chạy mọi monitor tới hạn, nên một fetch chậm, tối đa 60 giây, giữ chân các monitor khác (`monitors.rs` dòng 240).
- **Đọc nhật ký.** Mỗi lần hỏi đều đọc lại cả tệp nhật ký của ngày (`hostMonitors.ts` dòng 168).

## 7. Đề xuất P9

Theo luật của v2.1, lỗ hổng của bốn điều cốt lõi làm trước, sau đó là phần chưa chạy thật, cuối cùng là tính năng mới. Mỗi việc chờ người dùng duyệt riêng. Chưa tạo ticket hay spec cho việc nào.

**Nhóm A: vá điều cốt lõi**

1. **A1. Task và Execution ghi người quyết định (điều 4, lỗ hổng 4a).** Thêm `decided_by` cho hai bảng này, giống lần chạy quy trình. Kèm `desktop_only` cho `task.create`, `execution.start` và `plan.propose`, cho nhất quán, vì hiện chỉ Desktop gọi chúng.
2. **A2. Sự kiện cho các thay đổi về an toàn (điều 2 và 4, lỗ hổng 2b).** Ghi sự kiện khi đổi sandbox, khi nhận hay gỡ khóa Desktop, khi ghép hay gỡ Discord, khi bật trang điện thoại, khi webhook bị từ chối và khi đề xuất hết hạn. Dòng thời gian hiện chúng.
3. **A3. Quy tắc gắn với nội dung quy trình (điều 4, lỗ hổng 4b).** Mã băm của quy tắc gồm cả nội dung quy trình và vai trò. Sửa quy trình thì quy tắc phải được duyệt lại. Đây là quyết định IKE-210 để mở.
4. **A4. Monitor trong app theo quyết định 1 (điều 2 và 4, lỗ hổng 2a).** Monitor mới mặc định chạy trên host khi có host. Monitor trong app mặc định vào hộp thư (`inbox`) thay vì tự gửi. Monitor trong app vẫn giữ cho ai cần.
5. **A5. Mở lại giới hạn đã chấp nhận trên Windows (điều 3 và 4, lỗ hổng 3a).** Người dùng đã chọn "vẫn chạy, có cảnh báo". Câu hỏi mới: có nên viết luật Read và Edit bằng đường dẫn Windows rồi thử, hay thêm lựa chọn từ chối chạy khi không có hàng rào? Dù chọn gì, chú thích ở `sandbox.rs` dòng 7 phải sửa cho đúng.
6. **A6. Thẻ duyệt trên điện thoại cảnh báo khi host không có sandbox (điều 4, lỗ hổng 4d).**

**Nhóm B: chạy thật**

7. **B1. Chạy lại `real-app-e2e.yml` trên ba OS sau P7 và P8 (điều 3).** Thêm vào đó các test monitor, webhook và secrets cho Windows (lỗ hổng 3d).
8. **B2. QA hàng rào trên Linux (điều 3, lỗ hổng 3b).** Dùng runner Ubuntu, hoặc một máy ảo có bubblewrap. Chạy `a_real_claude_takes_the_fence` với haiku.
9. **B3. QA tay phần chờ người dùng.** Gồm Funnel (QA P8 mục 6 và 9), bot Discord thật, trang điện thoại trên điện thoại thật, và SSH thật tới máy khác.

**Nhóm C: tính năng (Phase 8 của nguồn, sau A và B)**

10. **C1. Ô model trong form quy tắc** (nợ nhỏ, từ QA P8).
11. **C2. Advanced Recovery.** Lần chạy bị `lost` có thể chạy tiếp hoặc chạy lại từ bước hỏng, sau khi người dùng duyệt.
12. **C3. Agent con qua host (M3).** Agent đề xuất task con và host xếp chúng vào hàng chờ duyệt, không cho agent nối thẳng vào host.
13. **C4. Agent Evaluations, Memory Management, Multi-Host Load Balancing.** Để sau, chỉ khi người dùng chọn.

## 8. Quyết định của người dùng (2026-12-07)

Người dùng duyệt cả 13 việc vào P9: A1 đến A6, B1 đến B3, C1 đến C4. Em đã khuyên để C4 sau P9, nhưng người dùng vẫn chọn đưa vào.

Ticket: IKE-222 (P9), con IKE-223 (A1) đến IKE-235 (C4), đúng thứ tự ở mục 7. Thứ tự làm: nhóm A, rồi nhóm B, rồi nhóm C. Trước khi làm mỗi việc, em hỏi spec của việc đó bằng tiếng Việt.

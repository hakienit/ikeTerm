# Product Goal v2.1

Ngày 2026-12-06. Người dùng đã trả lời bốn câu hỏi ở mục 5, cùng ngày.

## Quyết định

1. Mỗi lịch và mỗi trigger tự chọn một trong hai cách duyệt: tạo đề xuất vào hàng chờ, hoặc chạy theo một quy tắc đã duyệt sẵn. Mặc định là hàng chờ. Lần chạy theo quy tắc ghi `decided_by` là quy tắc đó.
2. Webhook ra đã có qua extension. Webhook được bỏ khỏi P7. Webhook vào chuyển sang P8.
3. P8 gồm cả bốn việc của mục 4: dòng thời gian của host kèm chi phí, Monitor chạy trên host, xem diff trên Board và tạo PR, webhook vào.
4. Duyệt từ điện thoại: mặc định chỉ duyệt được qua Tailscale (cổng loopback) và cần PIN. Cài đặt có một công tắc, mặc định tắt, cho phép duyệt cả qua WiFi, vẫn cần PIN. Khi bật công tắc này, app hiện cảnh báo.

Cách làm: hai agent phụ chạy riêng, một kiểm repo, một tìm hiểu đối thủ. Kết quả của chúng chỉ là đầu mối. Hai báo cáo đó không có trong repo. Dòng nào có ghi bằng chứng (file, dòng, commit, run CI) là dòng đã được kiểm lại. Dòng có nhãn "(theo spec, chưa mở lại)" chỉ dựa vào spec hoặc ticket, code chưa được đọc lại. Đây không phải một lần kiểm độc lập.

Nguồn của Goal v2.0: văn bản "Agentic Development Desktop – Product Goal v2.0", người dùng dán vào phiên ngày 2026-12-02. Văn bản này không lưu trong repo. Các trích dẫn ở mục 0 lấy nguyên văn từ transcript của phiên đó.

## 0. Goal cốt lõi không đổi

v2.1 không thay goal của v2.0.

Mission của nguồn (mục 2.1) là: "Cho phép một Developer vận hành một đội ngũ AI Engineering Agents như đang quản lý một Engineering Team thực thụ."

Bốn điều dưới đây được rút ra từ nguyên tắc của nguồn (mục 2.2) và từ quyết định trong `docs/product-goal-v2-discovery.md`. Bốn điều này là cách đọc của tài liệu này, không phải câu chữ của nguồn.

1. **Điều phối tập trung, thực thi phân tán.** Nguồn viết: "Central Governance, Distributed Execution". ikeTerm có orchestrator riêng, không phải một tab Claude (discovery).
2. **Thực thi không phụ thuộc UI.** Nguồn viết: "UI không sở hữu vòng đời execution" và "Recoverable Execution". Mọi trạng thái quan trọng là một event ("Event-driven Everything").
3. **Chạy được trên macOS, Windows và Linux, có test trên CI.** Đây là quyết định của người dùng (discovery). Nguồn còn viết: "Local và Remote là hai execution targets bình đẳng".
4. **Người dùng kiểm soát.** Nguồn liệt kê: "Kiểm soát quyền hạn, approval và execution", và "Agent Autonomy with Boundaries". Mỗi lần bắt đầu việc phải truy về một lần duyệt của người dùng, hoặc từng lần, hoặc qua một quy tắc hay một quyền đã duyệt. `decided_by` phải ghi đúng lần duyệt đó.

Luật cho v2.1: một việc mới vào kế hoạch chỉ khi nó giữ được bốn điều trên. Lỗ hổng của chính bốn điều này được làm trước mọi tính năng mới. Mỗi việc ở mục 6 ghi nó phục vụ điều nào.

### Mốc M1 đến M9 của nguồn (mục 7.1)

| Mốc | Nguồn yêu cầu | Hiện trạng |
| --- | --- | --- |
| M1 Persistent Execution | Agent chạy sau khi đóng Desktop | Đạt (P0). |
| M2 Agent Operations | Tạo task, assign và theo dõi Agent | Đạt (P1, Board). |
| M3 Multi-Agent | Main Agent spawn và quản lý Subagents | Đạt (P3, Plan và delegation, theo ticket, chưa mở lại). |
| M4 Parallel Engineering | Nhiều Agent làm việc trên nhiều Worktrees | Đạt (`max_parallel`, worktree). |
| M5 Workflow Observability | Quan sát runtime thực tế | Một phần. Có trace của lần chạy, nhưng không có dòng thời gian của host (IKE-197). |
| M6 Remote Execution | Chạy Agent trên Host khác | Một phần. Chưa chạy SSH thật tới một máy khác. |
| M7 Extensibility | Cài đặt và chạy Extension | Đạt (P6). |
| M8 Anywhere Operations | Giao việc từ Telegram/Discord | Một phần. Discord C1 và C2 xong. Trang điện thoại D đang làm. Chưa có Telegram. |
| M9 Autonomous Engineering | Tự điều phối, thực thi, xác minh và báo cáo | Chưa. Phase 8 của nguồn: "Advanced Agent Scheduling", "Performance Analytics", "Cost Optimization", "Advanced Autonomy Policies" và các mục khác. |

Bốn việc P8 đã chọn gắn với nguồn như sau:

- Dòng thời gian kèm chi phí: "Performance Analytics" và "Cost Optimization".
- Monitor trên host: "Advanced Agent Scheduling" và "Advanced Autonomy Policies".
- Xem diff rồi tạo PR: mission 9, "Review kết quả và xác minh đầu ra".
- Webhook vào: mission 10 và M8.

Phase 8 của nguồn còn các mục chưa chọn: Agent Evaluations, Memory Management, Advanced Recovery, Multi-Host Load Balancing, Plugin Ecosystem Expansion.

### Lỗ hổng của goal cốt lõi

Bản kiểm này tìm thấy bốn lỗ hổng:

- **Điều 4.** Lần chạy do extension bắt đầu ghi `decided_by: desktop`. Bản thân lần chạy đó có quyền: người dùng đã duyệt `actions: run` lúc cài (spec P6 dòng 196). Chỗ sai là nhãn: `decided_by` phải ghi tên extension. Ngoài ra, danh tính `desktop` là tự khai.
- **Điều 3.** Đường `--json-schema` qua `claude.cmd` trên Windows chưa có test. Plan, tức orchestrator (điều 1), đi qua đường này.
- **Điều 2.** Monitor, gồm lịch và tự giao issue, chạy trong Desktop. Đóng app thì Monitor dừng.
- **Điều 2.** Nhật ký sự kiện có, nhưng người dùng không xem được: `events.tail` chưa có màn hình nào dùng.

## 1. Hiện trạng theo 12 hạng mục

| Hạng mục | Trạng thái | Bằng chứng | Còn thiếu |
| --- | --- | --- | --- |
| Background daemon | Đạt | Host tách khỏi Desktop (P0, theo spec, chưa mở lại). `real-app-e2e.yml` có bước đăng ký lúc đăng nhập trên macOS và Windows. Bước Linux có `continue-on-error`. | Bước Linux có thể bỏ qua khi runner không có systemd user. Chưa thử tay trên Windows. |
| Local host | Đạt | Giao thức host, nhật ký, tự thoát khi rảnh (P0, theo spec, chưa mở lại). | |
| Remote host | Một phần | `real-app-e2e.yml` đặt `IKETERM_TEST_SSH` là lệnh `iketerm-host proxy` chạy trên cùng máy, trên Linux và Windows. | Chưa đi qua SSH thật tới một máy khác. |
| Central orchestrator | Đạt | Plan, orchestrator, gate (IKE-168 đến IKE-170, theo ticket, chưa mở lại). | Plan dùng `--json-schema`. Đường này chưa chạy qua `claude.cmd` trên Windows (mục 2). |
| Agent delegation | Đạt | Task, Execution, adapter Claude headless và interactive (P1, P2, theo spec, chưa mở lại). | Adapter interactive chưa chạy một phiên thật. Chỉ có một runtime là Claude. |
| Workflow engine | Đạt | Chặng song song (`max_parallel`), vòng sửa, gate (P4). | |
| Event store | Đạt | `host.db` SQLite (migration 1 đến 17). Nhật ký sự kiện ở `host/eventlog.rs`. Lệnh `events.tail` có trong `host_proto/msg.rs`. | Không file nào trong `src/` gọi `events.tail`. Không có màn hình xem nhật ký của host. |
| Agent Board | Đạt | Board hiện Task, Execution và Plan (`PlanCard` trong `HostTasksView.tsx`). Báo cáo agent ghi "không có Plan" là sai. | `HostTasksView.tsx` không có diff hay merge. Diff và so nhánh nằm ở module Source Control (`changes/CompareDialog.tsx`), không nối từ Board. |
| Extensible platform | Đạt | Manifest, cài đặt, reaction, panel (P6). Test chạy wasmtime thật với module WAT viết trong test (`reactions.rs`, `wat_tests`). Mẫu `examples/extension-release-notes` có module Rust build ra wasm32, được test của host cài và chạy (spec P6 dòng 269, IKE-180). | |
| Internal agent, bot | Một phần | Bot trong app (B1, B2). Bot Discord C1, C2 xong (IKE-186, IKE-187). D1 bước 1 đã push (211d292), CI đang chạy. | C3, C4, phần còn lại của D1, D2, D3. Webhook vào chưa có ticket. |
| Observability | Một phần | Usage theo tab (`TasksPanel.tsx`). Cột `cost_usd` có trong bảng `executions`. Monitor có dòng thời gian của sự kiện từ tracker (`MonitorPanel.tsx`). | `costUsd` được lấy về `src/lib/tasks.ts` nhưng không màn hình nào hiện. Không có dòng thời gian của host. |
| Security, policy | Đạt, có một rủi ro | Grant, gate, duyệt quyền khi cài extension (P6 spec dòng 75 đến 89), token API băm SHA-256, mã duyệt của bot. | Danh tính `desktop` tự khai qua socket cục bộ (P3 spec dòng 77). Mọi tiến trình của người dùng đều có thể khai là `desktop`. Lần chạy do extension bắt đầu đi qua `wfrun_start(&a, CLIENT_DESKTOP)`, nên `decided_by` ghi `desktop` dù không người nào bấm. |

Báo cáo agent có các lỗi sau. Bảng trên đã sửa:

- Bot không đi qua adapter interactive. Bot gọi thẳng `claude -p`.
- Không có cờ `--discord-token`. Token nằm trong Keychain, mục `discord:bot`.
- Board có Plan.
- Hai trong mười rủi ro của báo cáo đã được sửa từ trước.
- Remote host vừa ghi "Đạt" trong bảng, vừa ghi "một phần" trong phần chữ. Đúng là "một phần".
- Báo cáo nói WASM chỉ chạy "adapter giả". Thực ra runtime là thật, và có cả một module Rust build ra wasm32 (IKE-180).

## 2. Phần còn lại của v2.0

| Việc | Ticket | Ghi chú |
| --- | --- | --- |
| D1: cổng điện thoại, gắn máy, trang chat và xem | IKE-191 | Đang làm. |
| D2: duyệt bằng nút và PIN | IKE-192 | Đã chốt: quyết định 4. |
| D3: cài như app, hướng dẫn Tailscale | IKE-193 | |
| C3: tin nhắn thoại | IKE-188 | |
| C4: nút Discord | IKE-189 | Hỏi trước khi thêm thư viện websocket. |
| Test chập chờn | IKE-190 | Đang mở. |
| Webhook (bảng 12 hạng mục có tên ở P7) | IKE-200 | Webhook vào chuyển sang P8 (quyết định 2). |
| IKE-104 | | Trùng IKE-143. Đã đóng (Canceled). |
| Rủi ro danh tính `desktop`, gồm cả `decided_by` của lần chạy do extension bắt đầu | IKE-194, IKE-195 | |

### Chưa chạy thật

`real-app-e2e.yml` chỉ chạy khi gọi tay (`workflow_dispatch`). Lần gần nhất xanh vào hôm nay (run 47624405904). Bài test chạy app thật với host build debug, tức là runtime giả.

- Adapter interactive với một phiên Claude thật.
- `--json-schema` qua `claude.cmd` trên Windows.
  - `find_claude` thử `.exe` trước, nên chỉ máy không có `claude.exe` mới đi qua `.cmd`.
  - Rust có thể bọc hoặc từ chối một số tham số khi chạy file `.cmd`. Schema của Plan và của bot là JSON có dấu ngoặc kép (chưa kiểm).
  - Chưa có test nào thử đường này.
  - Đề xuất: thêm một test trên CI Windows. Test dùng một `claude.cmd` giả, in lại các tham số nó nhận. Test không cần đăng nhập và không cần một máy Windows riêng.
- SSH tới một máy khác thật.
- Đăng ký lúc đăng nhập trên Windows, thử bằng tay.

## 3. Những gì ikeTerm đã có gần với "chạy tự động"

Báo cáo đối thủ không đọc được repo, nên các mục dưới đây không có trong báo cáo.

- **Monitor (Desktop).** Monitor theo dõi Jira, GitLab, GitHub, Sentry, lệnh hoặc URL, theo chu kỳ hoặc theo `cron` (`src/lib/monitor.ts`).
  - Với `deliver: "auto"`, sự kiện được gửi thẳng vào một tab Claude.
  - Với `assign`, mỗi issue mới tự được giao cho agent, có worktree và tab riêng, và có giới hạn `max`. Tùy chọn này mặc định tắt.
  - Monitor chạy trong Desktop, không chạy trên host. Đóng app thì Monitor dừng.
- **Reaction của extension (host).** Khi một lần chạy phát sự kiện, extension có thể tạo task hoặc chạy tiếp workflow của chính nó, tối đa 10 lần chạy và 20 task mỗi giờ (`reactions.rs`, `reaction_run`). Lần chạy sau dùng cùng quyền với lần chạy đầu.
- **HTTP ra của extension.** Extension gửi được HTTPS tới tên miền nó đã khai báo, không theo redirect, có giới hạn thời gian và kích thước (`reactions.rs`, hàm `http`). Đây chính là webhook ra.
- **API cục bộ.** API chỉ nghe 127.0.0.1. Mọi việc xin qua API chờ người dùng duyệt (`docs/p7-api-spec.md` dòng 7 và 11).

## 4. Cải tiến từ đối thủ

Chỉ lấy ý. Giao diện, tên gọi và câu chữ của ikeTerm là của ikeTerm.

Các trang dưới đây được mở ngày 2026-12-06. Câu trích đi qua một bộ tóm tắt, nên có thể không đúng từng chữ. Chưa so lại với trang gốc.

- [GitHub Copilot cloud agent](https://docs.github.com/en/copilot/concepts/agents/cloud-agent/about-cloud-agent)
- [Warp local agents](https://docs.warp.dev/agents/local-agents/overview/)
- [OpenHands](https://docs.openhands.dev/overview/introduction)

Các ý ikeTerm đã có, nên không đưa vào danh sách: chạy song song, API HTTP, worktree, chọn host, nút trên Discord (C4), webhook ra (mục 3), giao issue tự động (Monitor `assign`).

| Ý | Nguồn | ikeTerm hiện có | Phase đề xuất |
| --- | --- | --- | --- |
| Chạy theo lịch hoặc theo sự kiện khi app đóng | Copilot: "on a schedule or in response to repository events". Warp: "Runs start from schedules, connected tools, or API requests". OpenHands: "Run agents on a schedule or in response to events". | Monitor có lịch và tự giao việc, nhưng chỉ chạy khi Desktop mở. | P8. Đưa Monitor sang host, theo câu hỏi 1. |
| Webhook vào | OpenHands Cloud: "public webhook URLs for event automations". | Chưa có. | Theo câu hỏi 2. |
| Xem diff rồi mới nhận | Warp: "reviewing diffs before anything lands". Copilot: xem thay đổi trước khi tạo PR. | Source Control có diff và so nhánh, nhưng Board không nối tới. | P8. |
| Từ ticket tới PR | Copilot: mỗi task mở một PR. Warp liệt kê Linear là một nguồn kích hoạt. | Đã có giao ticket thành task. Grep không thấy lệnh tạo PR (`gh pr create`) trong `src/` hay `src-tauri/src`. | P8. |
| Chi phí của mỗi task và mỗi lần chạy | Không có nguồn: ba trang trên không hiện chi phí theo task. | `cost_usd` đã lưu, chưa hiện. | P8, việc nhỏ. |
| Dòng thời gian của host | Không có nguồn. | `events.tail` có trong giao thức, chưa có màn hình. | P8. |

Lỗi nguồn trong báo cáo đối thủ:

- "Conductor" trong báo cáo là Netflix Conductor, một engine workflow. Đó là sai sản phẩm.
- Hai báo cáo ghi chủ repo của Claude Squad khác nhau.
- Phần Devin lấy từ Wikipedia.
- Các nhận định về Factory và Vibe Kanban chưa được kiểm.

Tài liệu này không giữ nhận định nào của báo cáo nói một sản phẩm đã ngừng hay không tồn tại.

## 5. Câu hỏi cho người dùng

1. **Chạy theo lịch hoặc sự kiện khi app đóng: duyệt thế nào?**
   - Spec P7 API yêu cầu duyệt từng việc.
   - Monitor `assign` và reaction của extension thì đã chạy khi người dùng duyệt trước, một lần.

   Có hai cách:

   - Mỗi lần chỉ tạo một đề xuất vào hàng chờ duyệt.
   - Người dùng duyệt sẵn một quy tắc, như Monitor `assign` hiện nay. Quy tắc gồm workflow, thư mục, mức quyền và số lần mỗi giờ.
2. **Webhook ở P7 nghĩa là gì?**
   - Webhook ra đã có qua extension.
   - Webhook vào thì cần nhận từ Internet. Nó cần một đường như Tailscale Funnel, hoặc chỉ nhận trong mạng nhà.
   - Phương án còn lại: bỏ webhook khỏi P7.
3. **P8 gồm những việc nào trong mục 4?**
4. **Cách hiểu "cả 2, security hơn" (spec D mục 8) có đúng không?** Trang dùng được qua cả WiFi lẫn Tailscale. Chỉ duyệt được qua cổng loopback (Tailscale), và mỗi lần duyệt cần PIN.

## 6. Thứ tự đề xuất

1. **Vá goal cốt lõi trước.** Việc này chạy song song với D1. Ticket: IKE-194, IKE-195, IKE-196.
   - Lần chạy do extension bắt đầu ghi `decided_by` là `extension:<id>`, không ghi `desktop`. Bản thân hành vi đã được duyệt lúc cài, nên chỉ cần sửa nhãn. Mở ticket cho danh tính `desktop` tự khai. (Điều 4)
   - Thêm test `claude.cmd` giả trên CI Windows. (Điều 1 và 3)
   - Sửa IKE-190, để CI trên 3 OS đáng tin. (Điều 3)
   - Đóng IKE-104.
2. **Làm xong P7:** D1, D2, D3, rồi C3, C4. Mọi lệnh duyệt từ điện thoại và từ Discord đều do người dùng gõ hoặc bấm. (Điều 4)
3. **P8 (IKE-108):** IKE-197, IKE-198, IKE-199, IKE-200.
   1. Màn hình dòng thời gian của host, đọc từ `events.tail`, có chi phí của mỗi lần chạy. (Điều 2)
   2. Đưa Monitor sang host, theo câu hỏi 1, để lịch vẫn chạy khi app đóng. (Điều 2 và 4)
   3. Xem diff trên Board, rồi tạo PR. (Điều 4: người dùng xem trước khi nhận)
   4. Webhook vào, theo câu hỏi 2.

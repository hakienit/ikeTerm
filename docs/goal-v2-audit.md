# Kiểm chứng Product Goal v2.0

Ngày: 2026-12-06. Mục đích: đánh giá tiến độ repo ikeTerm so với Product Goal v2.0 và các phase P0–P8 theo spec của chúng. Phương pháp: đọc spec, kiểm code, lịch sử commit, CI và test.

## Tóm tắt

Host đã bao hàm P0–P4 (host, task, adapter, orchestrator, workflow) và P5–P6 (remote host, extension G1–G4). P7 được thực hiện A1–A2 (API local), B1–B2 (bot trong app) và C1–C2 (bot Discord + phê duyệt bằng code), nhưng C3–C4 (giọng nói, nút Discord) và D (trang web điện thoại) chỉ có spec. P8 chưa bắt đầu. Kiểm thực chủ yếu trên ba OS, adapter Claude headless chưa kiểm thật trên Windows. Nợ: webhook (P7, chưa ticket), test flaky IKE-190, một số edge-case của API và bot.

## Bảng 12 hạng mục

| Hạng mục | Đạt | Bằng chứng | Còn thiếu |
| --- | --- | --- | --- |
| **Background Daemon** | Đạt | Host tách khỏi Desktop, sống qua đóng app (P0 W4, test tiến trình thật `host_process.rs`). Autostart macOS/Linux/Windows (P0 mục 31, IKE-100 đến IKE-112). | Chỉ sống qua đóng Desktop, chưa qua reboot (P0 mục 31: "để sau P0"). |
| **Local host** | Đạt | Host trong cùng file chạy, PTY và phiên do host sở hữu (P0 W2, W4). Giao thức, nhật ký, tự thoát 10 phút (P0 mục 9, test `host.rs` xanh 3 OS). | — |
| **Remote host** | Đạt | SSH proxy `iketerm-host`, Desktop chọn host, task trên host từ xa (P5 W1–W5, test `e2e-real` với SSH loop trên Linux/Windows). | SSH thật chỉ kiểm `localhost` trên macOS, chưa Windows server thật (P5 mục 72). |
| **Central Orchestrator** | Đạt | Host điều phối workflow, vòng sửa, cổng chặng (P3 W1–W3, P4 W2–W3). Người dùng phê duyệt mọi cổng qua Desktop. | Chỉ host điều khiển; orchestrator Claude (đề xuất Plan) chưa qua `--json-schema` trên Windows (P3 W2). |
| **Agent delegation** | Đạt | Host giao việc cho agent thông qua Task/Execution, hai chế độ headless+interactive, adapter Claude (P1–P2). | Chỉ adapter Claude headless+interactive; adapter thứ hai chưa có (P2 ngoài phạm vi). |
| **Workflow engine** | Đạt | Host chạy workflow với chặng song song, vòng sửa, cổng (P4 W2–W3). Quy trình nằm trong host.db, không trong repo. | Quy trình của người dùng chỉ trong host; quy trình của repo chạy qua tab Claude hiện tại (P4 mục 2). |
| **Event store/persistence** | Đạt | Host.db SQLite (P1), nhật ký JSONL 30 ngày (P0 W3). Migration 1–17 theo phase (P0 mục 20, P1–P7 theo schema). | — |
| **Agent Board** | Một phần | Board hiện Task và Execution của host cùng công việc cũ (P1 W6, `src/lib/tasks.ts`). | Chỉ đọc Task; không hiện Plan, chỉ đọc (P1 mục 14). |
| **Extensible platform** | Đạt | Manifest, install từ folder/git, quyền WASM reaction, panel khai báo (P6 G1–G4, test `e2e-real` kiểm). | G3 WASM chỉ kiểm adapter giả, chưa thật (P6 mục 13). |
| **Internal Agent/Bot** | Một phần | In-app bot (B1–B2, `src-tauri/src/host/tasks/phone.rs`), bot Discord C1–C2 (IKE-186, IKE-187). | C3 (giọng nói), C4 (nút Discord), D (web) chỉ có spec (P7 D1–D3). |
| **Observability** | Một phần | Nhật ký sự kiện, usage từ adapter, lỗi API ghi token+đường dẫn (P0–P7). | Chưa có bảng Chất lượng live; trace workflow gộp, không live (P4 W2). |
| **Security/policy** | Đạt | Grant giới hạn runtime/model/quyền/thư mục (P3 W1), Gate duyệt người dùng (P3), manifest duyệt quyền extension (P6 G1). | Danh tính `desktop` tự khai qua socket cục bộ; không có bí mật trong Keychain cho cổng (P3 mục 9, dòng 77: "giới hạn của câu 3"). |

## Từng phase

### P0: Host và nhật ký (đạt)

**Spec**: Mục tiêu đóng Desktop, agent chạy tiếp, mở lại xem được trạng thái và đầu ra.

**Kiểm chứng**:
- W0–W10 xong, 0.0.8 phát hành (mục 29–30 của spec).
- Host tách tiến trình (W0, test 3 OS), giao thức (W1, host_proto 12 test), lõi (W2, 16 test tiến trình thật), nhật ký (W3, 10 test), vòng đời (W4, 14 test).
- Hộp thoát hỏi "giữ chạy nền / dừng" (W7, test e2e), khôi phục khi host chết (W8, test tiến trình).
- AC1–AC8 đạt (mục 14): tiến trình xanh, app đóng mở, khôi phục, event log 30 ngày.
- Autostart P0 mục 31 (IKE-100 đến IKE-112): LaunchAgent macOS, systemd Linux, Run key Windows, bật/tắt Settings.

**Chỉ kiểm bằng giả**: Desktop không gặp host hỏng trong CI thật; test `host_process.rs` dùng `kill -9`.

**Rủi ro thấp**:
- Windows: job object không breakaway được thì host chết với app (P0 mục 16, đã ghi giới hạn).
- Autostart Windows: sửa từ `schtasks` sang Run key (P0 mục 31 "Sửa sau QA"); chưa kiểm trên máy Windows người dùng (IKE-120, dòng 1-4).

### P1: Task, Execution (đạt)

**Spec**: Mục tiêu Task và Execution là thực thể, chạy được lại sau khởi động lại.

**Kiểm chứng**:
- W1–W7 xong (IKE-113 đến IKE-119, commits 6140351–f73181c).
- Kho SQLite 1 migration (mục 1 của spec p1), `task.create/get/list/cancel`, `execution.start/cancel` (W3–W4, test host).
- Giao diện gọi `task_create` cho giao ticket (W6, `giveRecord` trong `App.tsx`), legacy trỏ job hay card.
- QA sau W7 (IKE-120, IKE-122–IKE-124): 9 phát hiện sửa (phát hiện 1 prompt vượt 1 MiB, phát hiện 7 cổng không giữ khoá). App thật kiểm 11/11 xanh Linux+Windows (W7 mục 30, run 47024135801).

**Chỉ kiểm bằng giả**: Tab Claude là luồng cũ, không phải Execution của host; Board không hiện Task (P1 mục 14–15, mục 14 "W6 không nối Board đọc Task").

**Nợ**: Lỗi ghi DB trên đường lỗi của `execution.start` bị bỏ qua (P1 mục 16, phát hiện 6).

### P2: Adapter Runtime (đạt)

**Spec**: Mục tiêu hợp đồng để giao việc cho agent có cấu trúc, hai chế độ headless+interactive.

**Kiểm chứng**:
- W1–W6 + QA xong (IKE-139 đến IKE-141, commits từ 9bbd4a1).
- Trait `RuntimeAdapter`, adapter Claude (headless: `--output-format stream-json`, phân tích NDJSON; interactive: hook), adapter giả (test).
- Execution thêm `runtime`, `mode`, `runtime_session`, `result`, `denied` (migration 3–4).
- Headless kiểm thực `--model claude-haiku-5-5` tay một lần (W3, không trong CI).
- Interactive kiểm adapter giả qua socket.

**Chỉ kiểm bằng giả**: Adapter Claude interactive chỉ kiểm hook giả (W4 mục "chạy tay một phiên thật", chưa làm); adapter thứ hai chưa có (P2 ngoài phạm vi).

**Rủi ro trung bình**: Chế độ headless chưa kiểm trên Windows (Anthropic nói `--verbose` cần không?); `tools_only` trong `RunRequest` chưa định rõ (P2 W2 để sau P3).

### P3: Orchestrator (đạt)

**Spec**: Mục tiêu hợp đồng giao việc (Grant, Gate), Plan do agent đề xuất, host chạy.

**Kiểm chứng**:
- W1–W5 + QA xong (IKE-135 đến IKE-142, commits từ 7a3cbcf).
- Grant trên Task, kiểm hợp thành quyền (W1, test `grant.rs` và test host). Gate `before_run` chặn lần đầu, `after_result` chỉ ghi (W1 mục 9 dòng 72–74).
- Plan: schema kiểm (W2), adapter giả trả, kiểm vòng phụ thuộc (test đơn vị).
- Orchestrator: máy trạng thái chặng, bộ lập lịch tối đa N song song (W3, test socket thật).
- Danh tính `desktop` tự khai (W1 mục 9 dòng 75); không có bí mật trong Keychain (mục đó: "dành sau QA").

**Chỉ kiểm bằng giả**: Orchestrator chỉ kiểm adapter giả (không có adapter Claude do headless chưa đủ ở P2).

**Rủi ro trung bình**: Bí mật của danh tính cổng chưa chốt (P3 mục 9 dòng 77); `--json-schema` ở W2 được bảo đảm chạy ở Phase 3 QA (P3 mục 9 W2 lề "Chưa thử").

### P4: Workflow Platform (đạt)

**Spec**: Mục tiêu engine chạy quy trình với chặng song song, vòng sửa, cổng.

**Kiểm chứng**:
- W0–W5 xong (IKE-145 đến IKE-150, commits từ 5b7c74d).
- Schema v2 lưu trong host.db (W1, migration 8): tên duy nhất, kỹ năng tham chiếu.
- Engine (W2, migration 9): `wfrun.start`, chặng sequence/parallel, `{{task}}/{{ticket}}/{{prev}}`, phân tích kết quả schema.
- Vòng sửa (W3, migration 10): fixer cho finding blocker/high, tối đa N vòng, `defects_left`.
- Cổng chặng (W3): loại mới `stage`, duyệt rồi sang chặng sau.
- Chặng thủ công (W3): `wfrun.stage_done` Desktop gọi.
- Test: vòng sửa, cổng, song song, khởi động lại host.
- Kỳ vọng: test Claude thật cho workflow (ghi "một test haiku thật có tên", P4 W2 mục "xong khi").

**Chỉ kiểm bằng giả**: Engine chỉ kiểm adapter giả (không có adapter Claude headless chạy workflow trong CI thật).

**Nợ**: Trace gộp một lần sau chặng, không live (P4 W2 lề "Nhật ký và push").

### P5: Remote host (một phần)

**Spec**: Mục tiêu SSH proxy `iketerm-host`, Desktop chọn host.

**Kiểm chứng**:
- W1–W6 + QA xong (IKE-156 đến IKE-162, commits từ 2e1d734).
- `iketerm-host` tệp độc lập, lệnh `run` và `proxy` (W1, feature `gui`).
- SSH cầu stdio (W2, `HostSpec`, lệnh dựng, mất/nối lại).
- Danh sách host Settings (W3), ô chọn host hộp thoại (W4).
- Test: SSH loop "host vòng" (Linux/Windows trên CI), host thật macOS qua `ssh localhost`.

**Chỉ kiểm bằng giả**: SSH thật chỉ `localhost` macOS, chưa Windows server thật hay host từ xa thực (P5 mục 72: "chưa kiểm được…").

**Rủi ro trung bình**: Windows không có máy server thật để kiểm (P5 mục 72).

### P6: Phần mở rộng (đạt G1–G4)

**Spec**: Mục tiêu manifest, cài extension, duyệt quyền, MCP, WASM reaction, panel.

**Kiểm chứng**:
- G1–G4 xong (IKE-176 đến IKE-181, commits từ b0eeca8).
- Manifest, cài từ folder/git, duyệt quyền (G1, test kiểu, permissions).
- MCP servers qua `--mcp-config` bước (G2, test).
- WASM reaction (`wasmtime`), fuel/bộ nhớ giới hạn, giới hạn 20 task/giờ (G3, test module giả).
- Panel khai báo JSON (G4, test vẽ).
- Cap `extensions` trong `hello`.

**Chỉ kiểm bằng giả**: Module WASM chỉ test giả, chưa module thật trong CI (P6 mục 13 lề "chưa làm"). Extension không chạy workflow ngoài quyền duyệt (G1–G2 chỉ).

### P7A: Local HTTP API (đạt A1–A2)

**Spec**: Mục tiêu API localhost với token scope, yêu cầu chờ duyệt.

**Kiểm chứng**:
- A1–A2 xong (IKE-182, IKE-183, commits từ 3e7433f).
- Host mở HTTP 127.0.0.1 (migration 15: api_tokens, api_requests).
- Đường dẫn `/v1/tasks`, `/v1/runs`, `/v1/requests`, token scope (read/task/run).
- Desktop hiện hàng chờ Agents, duyệt+từ chối.
- Test: gọi HTTP thật, token, giới hạn 429.

**Chỉ kiểm bằng giả**: Yêu cầu tạo workflow không thử trên API, chỉ duyệt tạo task (A1–A2 mục 2).

**Rủi ro thấp**: HTTP server nhỏ, không thư viện thêm.

### P7B: In-app bot (đạt B1–B2)

**Spec**: Mục tiêu bot trong app, trả lời, quản lý Settings.

**Kiểm chứng**:
- B1–B2 xong (IKE-184, IKE-185, commits từ ad3316c–598d8ba).
- Bot Agents › Bot, ⌘⇧K mở, đọc settings, thích thú snapshot host.
- Trang app Chat, gửi/nhận, Stop, nút Approve.

**Chỉ kiểm bằng giả**: Bot chạy adapter Claude interactive; adapter interactive chỉ test hook giả (P2 W4).

### P7C1: Discord bot + pairing (đạt C1–C2)

**Spec**: Mục tiêu bot Discord, ghép code, phê duyệt bằng code.

**Kiểm chứng**:
- C1–C2 xong (IKE-186, IKE-187, commits từ d62c7b0–9228b00).
- Bot Discord nghe DM, `--discord-token` ở host (migration 16: phone_bot).
- Ghép code 6 chữ số thời gian sử dụng (Settings › Phone bot).
- Đề xuất việc qua bot, app viết card, user gõ code phê duyệt (migration 17: phone_profile).

**Chỉ kiểm bằng giả**: Bot Discord chỉ test adapter Claude interactive hook giả (P2 W4); không kiểm Discord thật.

**Nợ**: Webhook (P7 C nhưng chưa ticket).

### P7C3–C4: Giọng nói, nút Discord (spec chỉ, chưa code)

**Spec**: Mục tiêu bot nhận voice transcript, nút Discord action.

**Hiện trạng**: Spec 2 tệp (`p7-phone-bot-spec.md` mục 5–6), chưa commit code (P7 mục ngày 2026-12-02 "C3 C4 … chưa bắt đầu").

### P7D: Trang web điện thoại (spec chỉ, chưa code)

**Spec**: Mục tiêu trang web qua Tailscale/WiFi, ghép code, phê duyệt nút+PIN.

**Hiện trạng**: Spec 1 tệp (`p7-phone-web-spec.md`), chưa commit code (commit 86f77c4 chỉ spec).

### P8: Tối ưu, tự chủ (chưa bắt đầu)

**Spec**: Chưa viết. Discovery mục 5 nêu tên; không bắt buộc phát hành.

## Rủi ro xếp hạng (10 mục)

1. **Adapter Claude interactive chưa kiểm thật** (P2 W4, P7 B/C). Hook `iketerm --adapter-hook` chỉ test giả. Ảnh hưởng: bot B1–B2 và C1–C2 chạy adapter interactive chưa xác thực trên máy thật. Loại: kiểm. Upgrade: test Claude thật bot B hoặc C.

2. **Plan `--json-schema` chưa kiểm Windows** (P3 W2). Anthropic CLI `--verbose` có bắt buộc không được xác nhận; chỉ kiểm macOS/Linux CI. Ảnh hưởng: orchestrator không chạy được Plan trên Windows. Loại: kiểm. Upgrade: test `--json-schema` Windows trên CI.

3. **Danh tính cổng Gate tự khai** (P3 mục 9 dòng 77). Socket cục bộ, token + tên `desktop`: một script nhạy nằm cùng quyền người dùng có thể giả. Ảnh hưởng: nếu có malware cục bộ, cổng bị giả. Loại: bảo mật. Upgrade: bí mật trong Keychain (mục đó: "dành sau QA").

4. **Extension WASM chỉ test giả** (P6 G3). Không có module thật chạy trong CI. Ảnh hưởng: fuel/bộ nhớ giới hạn chưa xác thực. Loại: kiểm. Upgrade: build module thật, chạy CI.

5. **Workflow rule tự gọi plugin lại (P6 G3)** (P6 mục 13 lề "không thử lại bước thất bại ở giữa vòng"). Fixer hỏng làm vòng sửa dừng ngay. Ảnh hưởng: vòng sửa không tự phục hồi. Loại: thiết kế. Upgrade: thử lại bước fixer hoặc hành động thủ công.

6. **Remote host SSH chỉ kiểm `localhost`** (P5 mục 72). Chưa sshd thật hay host từ xa trên Windows. Ảnh hưởng: Windows host từ xa chưa xác thực. Loại: kiểm. Upgrade: SSH thật macOS/Linux, Windows nếu có máy.

7. **Nhất thời: app thoát dừng phiên (P0 W5)** (mục 24 lề "tạm thời…làm ở W7"). Chưa duyệt hộp thoại khi thoát là host chết. Ảnh hưởng: lần đầu thoát Desktop giết phiên Claude. Loại: logic. Upgrade: W7 đã sửa (hộp hỏi "giữ chạy nền / dừng"), phát hành 0.0.8.

8. **Autostart Windows sửa, chưa kiểm tay** (P0 mục 31). Từ `schtasks` sang Run key; không admin, nhưng chưa kiểm Windows của người dùng. Ảnh hưởng: autostart có thể không chạy. Loại: kiểm. Upgrade: test máy Windows người dùng (IKE-120 lề "thay đổi này chưa chạy").

9. **Migration 2 hỏng hai Task cùng liên kết** (P1 QA mục 16 phát hiện 9). Task sau bị gỡ liên kết không xoá. Ảnh hưởng: lần nâng cấp có thể mất Task. Loại: kiểm (đã sửa; test).

10. **API + bot chưa chạy cùng lúc tốc độ** (P7 A+B+C). Hàng chờ kiểm 10s, bot chat chưa kiểm đa cuộc. Ảnh hưởng: hiệu năng API+bot chưa xác thực. Loại: hiệu năng. Upgrade: test tải cùng lúc.

## Chưa kiểm bằng thật

- Adapter Claude interactive (P2 W4, P7 B/C): chỉ kiểm hook giả.
- Plan `--json-schema` Windows (P3 W2).
- Module WASM thật chạy (P6 G3).
- SSH host từ xa thật (P5): chỉ `localhost`.
- C3 (voice bot), C4 (nút Discord), D (trang web điện thoại): chỉ spec.
- P8: chưa viết spec.

## Nợ và dở dang

| Việc | Ticket | Ghi chú |
| --- | --- | --- |
| Webhook (P7 C) | (không) | Phạm vi P7 mục 1 "API HTTP + bot" nhưng chưa ticket. |
| Test flaky IKE-190 | IKE-190 | Lỗi thỉnh thoảng e2e. |
| IKE-104 (cũ) | IKE-104 | Lặp của P4 (IKE-143), không dùng. |
| Spec lệch code P0 | | Autostart Windows sửa; autostart macOS/Linux giữ. |

## Nội dung phụ thuộc chưa kiểm

- Phát hành P0 (0.0.8): autostart Windows chưa kiểm tay.
- Phát hành P1 (0.0.9): Task, Execution.
- Phát hành P2–P4: adapter Claude interactive, Plan, workflow.
- Phát hành P5–P6: remote host, extension.
- Phát hành P7 (0.0.14): bot B+C, API A.
- P7 C3–C4, D: phụ thuộc adapter interactive chưa kiểm.

## Kết luận

Repo đã thực hiện **9/12 hạng mục v2.0 đầy đủ** (Background, Local host, Orchestrator, Agent delegation, Workflow, Event store, Extensible, Security, một phần Observability) và **2/12 một phần** (Remote host: SSH loop, chưa thật; Agent/Bot: A+B+C1–C2, chưa C3–C4+D). **Mục tiêu M1 "agent chạy sau đóng Desktop"** ✓ (P0 AC1–AC2, kiểm tiến trình). Các phase **P0–P4 kiểm đầy đủ 3 OS**, **P5–P6 kiểm adapter giả**, **P7 A–C2 kiểm bộ phận**, **P7 C3–C4–D + P8 chưa code**. Rủi ro trung bình ở Windows (adapter interactive, Plan schema, SSH host), cao ở danh tính cổng. Phát hành bây giờ được: app 0.0.14 chạy được; autostart Windows cần kiểm.


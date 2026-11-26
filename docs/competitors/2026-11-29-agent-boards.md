# Agent trên bảng việc: ý tưởng tham khảo (2026-11-29)

Mục đích: tìm **ý tưởng** (hành vi, mô hình trạng thái) từ các nền tảng đưa agent vào công cụ quản lý việc, để ikeTerm làm bản **riêng của mình**. Quy tắc của người dùng (2026-11-29): tôn trọng bản quyền. Vì vậy tài liệu này chỉ ghi ý và nguồn, bằng lời của ikeTerm; không chép giao diện, câu chữ, biểu tượng, màu hay ảnh chụp của ai. Tên khái niệm trong ikeTerm do ikeTerm đặt.

Độ tin: ĐÃ ĐỌC = đọc ở tài liệu chính thức; CHƯA XÁC MINH = nguồn phụ hoặc quảng cáo.

## Điều các nền tảng làm giống nhau

| Ý | Ai làm | Độ tin | Nguồn |
|---|---|---|---|
| Trạng thái của agent hiện ngay trên thẻ việc (đang làm, cần người, xong), không phải mở chỗ khác | Atlassian (Jira), GitHub (phiên agent trong issue và project), Linear (phiên agent trong issue) | ĐÃ ĐỌC | [Jira](https://support.atlassian.com/jira-software-cloud/docs/collaborate-on-work-items-with-ai-agents/), [GitHub](https://github.blog/changelog/2026-03-26-agent-activity-in-github-issues-and-projects/), [Linear](https://linear.app/developers/agents) |
| Phiên agent chưa gắn việc nào có chỗ riêng để gắn sau | Atlassian (AMP, tuyên bố ở Team '26 Europe) | CHƯA XÁC MINH (chưa đọc được trang chính, chỉ qua tin và bài tổng hợp) | [trang AMP](https://www.atlassian.com/platform/agentic-multiplayer-protocol) |
| Giao việc bằng cách "ủy quyền", người vẫn là chủ việc | Linear (delegate, không đổi assignee) | ĐÃ ĐỌC | [Linear](https://linear.app/developers/agents) |
| Gắn agent vào một cột hoặc một bước chuyển trạng thái: ai đó chuyển việc sang đó thì agent bắt đầu | Atlassian (Jira), ClickUp (Autopilot) | ĐÃ ĐỌC (Jira); CHƯA XÁC MINH (ClickUp) | [Jira](https://support.atlassian.com/jira-software-cloud/docs/collaborate-on-work-items-with-ai-agents/), [ClickUp](https://clickup.com/blog/ai-agentic-workflows/) |
| Bộ lọc "việc nào cần tôi" theo trạng thái agent | Atlassian (Jira) | ĐÃ ĐỌC | [Jira](https://support.atlassian.com/jira-software-cloud/docs/collaborate-on-work-items-with-ai-agents/) |
| Nhật ký hành động của agent trên việc, để truy trách nhiệm | Atlassian (AMP), Linear (hoạt động của phiên) | CHƯA XÁC MINH (AMP), ĐÃ ĐỌC (Linear) | [Linear](https://linear.app/developers/agents) |
| Gán agent cho việc ở Asana, monday.com, Notion qua API hoặc giao diện của họ | Asana, monday.com, Notion | CHƯA XÁC MINH | [Asana](https://asana.com/product/ai/ai-teammates), [monday](https://monday.com/blog/ai-agents/everything-monday-ai-can-do/), [Notion](https://www.notion.com/blog/introducing-notion-3-0) |

## Giao thức mở mà công cụ chạy cục bộ có thể dùng

- **MCP**: đọc và ghi việc trên Jira, Linear, GitHub qua máy chủ MCP có sẵn. ikeTerm không chạy MCP riêng, nhưng tab Claude của người dùng dùng được (đã có "Hỏi tab Claude" ở mục 3c3).
- **API phiên agent của Linear**: mature nhất, nhưng cần ikeTerm là một ứng dụng đứng sau máy chủ nhận webhook. Trái với việc ikeTerm chạy cục bộ, không máy chủ (PLAN §11.5). Không làm.
- **AMP của Atlassian**: chưa đọc được đặc tả công khai. Không cài đặt; chỉ theo dõi.
- **A2A**: giao tiếp agent với agent, không phải để vẽ bảng việc.

## Ý đưa vào ikeTerm, diễn đạt theo cách của ikeTerm

1. **Dải agent trên thẻ việc**: mỗi việc đã giao có một dải hiện job của chính ikeTerm (các chặng, chặng nào chờ bạn). Dùng lại `JobBar` và trace đã có. Không vay giao diện của ai.
2. **"Phiên chưa gắn việc"**: danh sách tab và phiên nền chưa liên kết với ticket nào, kèm hành động "gắn vào việc…" (ghi một liên kết vào job hoặc bản ghi giao). Phiên mà ikeTerm đã biết rõ, nên làm được ngay.
3. **Bộ lọc "Cần bạn"** trên bảng việc, theo trạng thái job và agent (đã có logic `needsYou`).
4. **Cột theo trạng thái việc của ikeTerm**, không theo trạng thái của tracker: Chưa giao, Đang làm, Chờ duyệt, Xong. Lấy từ bản ghi giao, job và trace. Chạy được với mọi tracker, kể cả khi tracker không có cột.
5. **Giao khi việc chuyển trạng thái** (ý của Jira, ClickUp): Monitor issue đã thấy đổi trạng thái; có thể thêm "giao khi chuyển sang trạng thái X". Làm sau, nếu người dùng muốn.
6. **Ghi vết ai giao gì lúc nào**: đã có trong bản ghi giao (`assignments.json`); thêm một nhật ký đọc được nếu cần.

## Chưa xác minh được

- Đặc tả công khai của AMP và quy tắc bên thứ ba triển khai.
- Cách Devin, Factory, Codex cloud nhận việc từ tracker ở mức API (chỉ thấy trang sản phẩm hoặc issue).
- Một số ngày phát hành (ClickUp Brain, Jules) vì hai nguồn mâu thuẫn.

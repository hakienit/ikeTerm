# GDD v0.2 — Detailed Gameplay Design

Hybrid AI Company Simulator — Version 0.2 — Gameplay Design — Single-player direction.

Source: a ChatGPT conversation the user shared on 2026-11-21
(https://chatgpt.com/s/t_6b0094eaa274819182f2c94b70143ad1). Transcribed here as written; lists that the source
laid out one item per line are joined with "·". Builds on [gdd-v0.1.md](gdd-v0.1.md). For how this applies to
ikeTerm Office, see [iketerm-office-fit.md](iketerm-office-fit.md).

Phiên bản này chuyển các ý tưởng trong GDD v0.1 thành cơ chế gameplay cụ thể: người chơi làm gì, hệ thống phản hồi thế
nào, AI Agent hoạt động ra sao và những quyết định nào ảnh hưởng đến sự phát triển của công ty.

## 1. Core Gameplay Loop — Company Management Loop

1. **Discover Opportunity** — Tìm kiếm khách hàng, hợp đồng, dự án và cơ hội kinh doanh.
2. **Analyze & Plan** — Phân tích yêu cầu, đánh giá nguồn lực, lập kế hoạch dự án.
3. **Build Organization** — Tuyển dụng nhân sự, cấu hình Agent, thành lập phòng ban và đội dự án.
4. **Assign & Orchestrate** — Giao nhiệm vụ, phân bổ Agent, tạo Subagent và thiết lập quy trình thực thi.
5. **Execute & Monitor** — Theo dõi tiến độ, chi phí, trạng thái Agent và kết quả thực thi thực tế.
6. **Intervene & Resolve** — Xử lý lỗi, thay đổi kế hoạch, phê duyệt, điều phối lại nguồn lực.
7. **Review & Deliver** — Kiểm tra chất lượng, nghiệm thu và bàn giao sản phẩm.
8. **Earn & Expand** — Thu doanh thu, phát triển danh tiếng, mở rộng nhân sự, văn phòng và thị trường.

## 2. Gameplay Modes

Hai chế độ có cùng hệ thống mô phỏng nhưng khác nhau về cách người chơi tiếp cận.

| Thành phần | Free Management | Mission |
| --- | --- | --- |
| Mục tiêu | Tự phát triển công ty | Hoàn thành mục tiêu |
| Dự án | Tự tìm kiếm | Theo kịch bản |
| Tài chính | Tự quản lý | Có thể có giới hạn |
| Sự kiện | Dynamic Events | Scripted + Dynamic |
| Tiến trình | Không giới hạn cố định | Theo nhiệm vụ |
| Thất bại | Tùy Difficulty | Theo điều kiện Mission |

Nguyên tắc: Mission không phải một gameplay riêng biệt. Nó sử dụng các hệ thống quản lý công ty giống Free
Management, nhưng bổ sung mục tiêu và điều kiện hoàn thành.

## 3. CEO Gameplay — Điều khiển người chơi

CEO là trung tâm ra quyết định và điều phối công ty, không chỉ là một nhân vật di chuyển trong văn phòng.

### 3.1. Hành động trực tiếp

Walk / Run / Sprint · Interact với nhân viên · Talk / Negotiate · Inspect Employee / Agent · Assign Task · Give
Instructions · Approve / Reject · Start Meeting · Review Deliverables · Use Computer · Visit Departments · Visit
Clients · Attend Events · Drive Vehicle · Explore City

### 3.2. Hành động quản lý

| Hành động | Kết quả |
| --- | --- |
| Assign Task | Giao nhiệm vụ |
| Delegate | Ủy quyền cho Manager Agent |
| Approve Plan | Phê duyệt kế hoạch |
| Reject Plan | Yêu cầu lập lại kế hoạch |
| Reassign | Điều phối lại công việc |
| Escalate | Chuyển vấn đề lên cấp quản lý |
| Set Priority | Thay đổi mức ưu tiên |
| Approve Budget | Phê duyệt ngân sách |
| Approve Delivery | Phê duyệt bàn giao |

### 3.3. CEO Skill Tree

- **Leadership:** Quản trị nhân sự, năng suất, tinh thần và tổ chức.
- **Technology:** Hiểu công nghệ, Agent, Runtime và kiến trúc.
- **Business:** Đàm phán, khách hàng, hợp đồng và thị trường.
- **Finance:** Tài chính, đầu tư, ngân sách và lợi nhuận.
- **Operations:** Quy trình, vận hành và tối ưu nguồn lực.
- **Strategy:** Định hướng, R&D và mở rộng doanh nghiệp.

Skill Tree nên tạo lợi thế chiến lược, không khóa những chức năng quản lý thiết yếu.

## 4. Employee & AI Agent Gameplay

Đây là hệ thống gameplay quan trọng nhất và cũng là điểm khác biệt cốt lõi của sản phẩm.

### 4.1. Employee Interaction

View Profile · View Department · View Skills · View Performance · View Workload · View Assigned Projects · View Current
Activities · Give Instructions · Assign / Reassign Work · Promote / Demote · Train · Change Position · Terminate

### 4.2. Agent Interaction

Khi tương tác với một nhân viên đại diện cho AI Agent, người chơi có thêm:

View Agent Configuration · View Model Provider · View Skills · View Instructions · View Context / Memory · View Tools &
Permissions · View Runtime Status · View Execution Logs · View Token Usage · View Execution Cost · Pause / Cancel
Execution · Retry Failed Execution · Spawn Subagent · Inspect Artifacts · Review Results

### 4.3. Agent Behavior

Agent không nên chỉ có trạng thái Working hoặc Idle. Cần mô phỏng hành vi và trạng thái thực thi có thể quan sát được.

| State | Hành vi hiển thị |
| --- | --- |
| Idle | Không có nhiệm vụ |
| Planning | Phân tích và lập kế hoạch |
| Working | Đang thực thi |
| Delegating | Phân công Subagent |
| Waiting | Chờ kết quả hoặc tài nguyên |
| Reviewing | Kiểm tra kết quả |
| Blocked | Bị chặn |
| Failed | Thực thi thất bại |
| Completed | Hoàn thành |
| Awaiting Approval | Chờ người phê duyệt |

Quy tắc quan trọng: Animation và trạng thái trong game phải phản ánh trạng thái thực tế từ Runtime khi Agent thực thi
công việc thật. Không được tự chuyển sang Completed chỉ vì thời gian mô phỏng đã trôi qua.

### 4.4. Agent Performance

Success Rate · Execution Time · Average Cost · Failure Rate · Retry Rate · Task Completion · Quality Score · Resource
Consumption · Availability · Reliability

Quality Score phải dựa trên kết quả review hoặc tiêu chí đánh giá có căn cứ, không được tự giả lập thành chất lượng
thực tế.

## 5. Project & Task Orchestration

### 5.1. Project Creation

- **Manual:** CEO tự tạo và thiết lập.
- **Delegated:** CEO giao Manager Agent phân tích và đề xuất kế hoạch.

Quy trình Delegated:

1. **CEO** — Giao yêu cầu dự án cho Project Manager Agent.
2. **Project Manager Agent** — Phân tích Requirements, Scope, Risks, Timeline và Resources.
3. **Orchestrator** — Breakdown Tasks, xác định Dependencies và đề xuất Agent Assignment.
4. **Human Approval** — CEO xem xét và phê duyệt kế hoạch.
5. **Execution** — Agent và Subagent thực thi công việc thông qua Runtime.

### 5.2. Task Management

Mỗi Task cần có: Task ID · Title / Description · Acceptance Criteria · Priority · Dependencies · Assigned Agent ·
Execution Mode · Required Skills · Estimated Cost · Actual Cost · Deadline · Status · Result · Artifacts · Review Status

### 5.3. Execution Modes

| Mode | Mô tả |
| --- | --- |
| Sequential | Thực thi tuần tự |
| Parallel | Nhiều Agent thực thi song song |
| Delegated | Manager Agent phân công |
| Background | Chạy nền độc lập |
| Manual | CEO trực tiếp quản lý |
| Hybrid | Kết hợp nhiều phương thức |

### 5.4. Subagent Orchestration

Ví dụ dự án Web Application:

- **Project Manager Agent** — Quản lý dự án và điều phối
- **BA Agent** — Requirements
- **Architect Agent** — Architecture
- **FE Agent** — Frontend
- **BE Agent** — Backend
- **QA Agent** — Testing
- **Reviewer Agent** — Code Review

Các Agent có thể chạy song song hoặc tuần tự tùy thuộc vào Dependencies. Việc tạo Subagent phải chịu giới hạn về
quyền, ngân sách và tài nguyên.

## 6. CEO – Employee – Agent Interaction

| Tình huống | Cách tương tác |
| --- | --- |
| Muốn giao việc | Đến bàn nhân viên hoặc dùng Management UI |
| Muốn xem tiến độ | Agent Workstation / Dashboard |
| Muốn họp | Meeting Room |
| Muốn xử lý sự cố | Incident Center |
| Muốn phê duyệt | CEO Office / Approval UI |
| Muốn xem kết quả | Project War Room |
| Muốn theo dõi Runtime | AI Operations Center |

Các chức năng quản lý không được bắt buộc người chơi phải đi bộ đến từng địa điểm. Người chơi có thể quản lý qua UI ở
bất kỳ đâu; khám phá thế giới là một lựa chọn gameplay, không phải thao tác hành chính bắt buộc.

## 7. Dynamic Events & Incidents

Sự kiện phải tạo ra tình huống buộc CEO đưa ra quyết định.

**Ví dụ — Agent Execution Failure (Critical):** Một Agent quan trọng thất bại khi thực thi nhiệm vụ của dự án
Enterprise. Lựa chọn của CEO:

- **Retry:** Thực thi lại, phát sinh thêm chi phí.
- **Reassign:** Chuyển cho Agent khác.
- **Escalate:** Giao Manager Agent điều tra.
- **Manual Intervention:** CEO trực tiếp xử lý.
- **Cancel:** Hủy nhiệm vụ và đánh giá ảnh hưởng.

Hậu quả: chi phí, tiến độ, chất lượng và sự hài lòng của khách hàng có thể bị ảnh hưởng.

Các nhóm Event: Agent · Project · Client · Employee · Financial · Infrastructure · Security · Market · Competitor ·
World

## 8. Business & Economy Gameplay

| Chỉ số | Ý nghĩa |
| --- | --- |
| Revenue | Doanh thu |
| Operating Cost | Chi phí vận hành |
| Payroll | Lương nhân viên |
| AI Cost | Chi phí AI Runtime |
| Infrastructure Cost | Hạ tầng |
| Project Profit | Lợi nhuận dự án |
| Cash Flow | Dòng tiền |
| Reputation | Danh tiếng |
| Client Satisfaction | Mức độ hài lòng |
| Market Position | Vị thế thị trường |

AI Cost cần phản ánh chi phí thực tế từ Runtime nếu có dữ liệu. Chi phí mô phỏng phải được phân biệt với chi phí thực
tế.

## 9. Gameplay Progression

1. **Startup Founder** — Văn phòng nhỏ, ít nhân sự, tự quản lý hầu hết công việc.
2. **Growing Startup** — Có phòng ban, Manager Agent, nhiều dự án và khách hàng.
3. **Established IT Company** — Có quy trình vận hành, nhiều đội dự án, khách hàng Enterprise.
4. **Technology Corporation** — Có nhiều chi nhánh, R&D, hạ tầng lớn và hệ thống quản trị phức tạp.
5. **Global Technology Empire** — Hoạt động đa quốc gia, nhiều thị trường, hệ sinh thái sản phẩm và dịch vụ.

Tiến trình không chỉ tăng số lượng nhân viên. Người chơi cần phát triển đồng thời: Organizational Maturity · Agent
Capability · Technology Capability · Operational Efficiency · Financial Strength · Market Reputation · Global Presence

## 10. Vertical Slice — Gameplay cần chứng minh

Trước khi xây dựng toàn bộ thế giới mở, cần chứng minh được một vòng gameplay hoàn chỉnh.

**Target:** First Playable. **Kịch bản:** First Enterprise Project.

1. CEO nhận một hợp đồng phát triển Web Application.
2. CEO đến Project Management Department.
3. Giao Project Manager Agent phân tích yêu cầu.
4. PM Agent tạo kế hoạch và đề xuất Task Breakdown.
5. CEO phê duyệt.
6. Orchestrator tạo và phân công Subagents.
7. Các Agent thực thi công việc thật qua Local CLI Runtime.
8. CEO theo dõi tiến độ tại AI Operations Center.
9. Một Agent gặp lỗi, hệ thống phát sinh Incident.
10. CEO quyết định Retry hoặc Reassign.
11. QA Agent thực hiện kiểm thử.
12. Reviewer Agent đánh giá kết quả.
13. CEO phê duyệt Deliverables.
14. Project hoàn thành, hệ thống ghi nhận doanh thu và chi phí.
15. Công ty nhận được Reputation và mở khóa cơ hội tiếp theo.

Điều kiện thành công: Đây phải là một vòng chơi thực sự có thể trải nghiệm, không phải một màn hình Dashboard giả lập.

## 11. Những quyết định cần chốt trước GDD v0.3

1. **Game Engine:** Unreal Engine 5 (ưu tiên AAA photorealistic) · Unity (linh hoạt, hệ sinh thái rộng) · Chưa quyết
   định.
2. **Target Platform:** PC – Windows (ưu tiên) · PC + Console · PC + Console + Cloud.
3. **Multiplayer:** Single-player · Co-op (nhiều người cùng quản lý một công ty) · Single-player trước, Multiplayer
   trong tương lai.
4. **AI Runtime Provider Strategy:** Một Local CLI Runtime · Nhiều Local CLI Runtime / Provider · Local + Cloud
   Runtime · Chưa quyết định.

Sau khi chốt, bước tiếp theo là GDD v0.3 – Complete Game Systems Design: thiết kế chi tiết từng hệ thống, luật
gameplay, dữ liệu, state transition, tương tác và acceptance criteria, làm cơ sở để chuyển sang Game Architecture và
Technical Design.

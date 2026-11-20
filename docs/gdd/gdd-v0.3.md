# GDD v0.3 — Complete Game Systems Design

Hybrid AI Company Simulator — Game Design Document — Version 0.3 — System Design.

Source: a ChatGPT conversation the user shared on 2026-11-21
(https://chatgpt.com/s/t_6b0096268eac8191b9ac9a2944d0dfe2). Transcribed here as written; lists that the source
laid out one item per line are joined with "·". Builds on [gdd-v0.1.md](gdd-v0.1.md) and [gdd-v0.2.md](gdd-v0.2.md).
For how this applies to ikeTerm Office, see [iketerm-office-fit.md](iketerm-office-fit.md).

GDD v0.3 chuyển từ thiết kế gameplay sang Complete Game Systems Design. Mục tiêu là xác định cách từng hệ thống vận
hành, quy tắc tương tác, dữ liệu quản lý, trạng thái và điều kiện nghiệm thu.

## 1. Product Direction – Các quyết định đã chốt

- **Game Engine — Undecided.** Chưa chọn Unreal Engine, Unity hay engine khác. Thiết kế gameplay và hệ thống phải tránh
  phụ thuộc engine.
- **Target Platform — Multi-platform.** Định hướng PC + Console + Cloud. PC là nền tảng phát triển và kiểm chứng đầu
  tiên theo đề xuất, chưa phải quyết định loại trừ nền tảng khác.
- **Multiplayer — Future.** Single-player là trải nghiệm ban đầu. Multiplayer chưa thuộc phạm vi hiện tại, nhưng không
  được thiết kế hệ thống theo cách khiến việc mở rộng sau này phải viết lại toàn bộ.
- **AI Runtime Provider — Undecided.** Chưa chọn một CLI Agent hoặc Provider cụ thể. Game sử dụng Runtime Abstraction
  Layer để hỗ trợ tích hợp nhiều Runtime về sau.

### 1.1. Hệ quả đối với thiết kế

| Quyết định | Nguyên tắc thiết kế |
| --- | --- |
| Engine chưa chọn | Engine-independent gameplay rules |
| Multi-platform | Input abstraction, UI scaling, performance tiers |
| Multiplayer tương lai | Stable IDs, ownership, event-driven systems |
| Runtime chưa chọn | Provider-independent Runtime Adapter |
| Single-player ban đầu | Local-first gameplay và save system |

Nguyên tắc quan trọng: Không xây dựng một hệ thống phụ thuộc vào một engine, một thiết bị nhập liệu hoặc một AI
Provider cụ thể nếu không thực sự cần thiết.

## 2. System Architecture – Phân chia hệ thống theo góc nhìn Game Design

GDD không quyết định công nghệ triển khai, nhưng cần xác định ranh giới trách nhiệm của các hệ thống.

- **Player Experience:** CEO · Camera · World · Interaction · HUD · Missions
- **Gameplay Systems:** Company · Workforce · Agent · Project · Economy · Events
- **Game Simulation:** NPC · World Clock · Market · Business Simulation
- **AI Runtime Bridge:** Execution · Events · Permissions · Artifacts
- **Persistence & Event History:** Game Save · Runtime References · Audit · Knowledge

### 2.1. System ownership

| System | Trách nhiệm chính |
| --- | --- |
| Player System | Điều khiển CEO |
| World System | Thành phố, văn phòng, môi trường |
| Interaction System | Tương tác đối tượng và NPC |
| Company System | Tổ chức, phòng ban, nhân sự |
| Employee System | Hồ sơ và hoạt động nhân viên |
| Agent System | Agent configuration và lifecycle |
| Runtime Bridge | Kết nối AI execution thực tế |
| Project System | Dự án, milestones, deliverables |
| Task System | Task breakdown và assignment |
| Orchestration System | Điều phối Agent/Subagent |
| Economy System | Doanh thu, chi phí, lợi nhuận |
| Business System | Khách hàng, hợp đồng, thị trường |
| Simulation System | NPC và sự kiện mô phỏng |
| Mission System | Objectives và progression |
| Incident System | Phát hiện và xử lý sự cố |
| Knowledge System | Tài liệu, quy trình, tri thức |
| Save System | Lưu và phục hồi trạng thái |

Các hệ thống phải giao tiếp thông qua các sự kiện và giao diện dữ liệu có hợp đồng rõ ràng, không phụ thuộc trực tiếp
vào UI hoặc animation.

## 3. Company System – Quản lý doanh nghiệp

### 3.1. Company lifecycle

Founded (thành lập) → Startup (bắt đầu hoạt động, tìm khách hàng) → Growing (mở rộng đội ngũ và dự án) → Established
(nhiều phòng ban và dự án) → Enterprise (quy mô lớn, nhiều đơn vị kinh doanh) → Global (thị trường quốc tế).

Đây là các mốc progression, không phải trạng thái bắt buộc phải đi qua theo thứ tự. Người chơi có thể tăng trưởng
nhanh, chậm hoặc tái cấu trúc công ty.

### 3.2. Company data

| Attribute | Mô tả |
| --- | --- |
| Company ID | Định danh |
| Name | Tên công ty |
| Level | Cấp độ công ty |
| Founded Date | Ngày thành lập trong game |
| Headquarters | Trụ sở |
| Departments | Danh sách phòng ban |
| Employees | Nhân sự |
| Projects | Dự án |
| Clients | Khách hàng |
| Financial Status | Tình hình tài chính |
| Reputation | Danh tiếng |
| Technology Level | Năng lực công nghệ |
| Organization Level | Mức độ trưởng thành tổ chức |

### 3.3. Organization hierarchy

- **CEO** → Executive Management: COO · CTO · CFO · CPO
- **Department** → Department Manager → Team Manager → Employees → Agent Representatives
- **Project** → Project Manager → Orchestrator → Specialist Agents → Subagents → Background Tasks

Business Rules:

- Một nhân viên có thể thuộc một phòng ban chính và tham gia nhiều dự án.
- Một Agent có thể được sử dụng trong nhiều nhiệm vụ theo giới hạn concurrency và permission.
- Employee và Runtime Agent là hai thực thể độc lập.
- Một Employee có thể đại diện cho một Agent, nhiều Agent hoặc một nhóm Background Tasks.
- Việc thay đổi cơ cấu tổ chức không tự động thay đổi cấu hình Runtime Agent.

### 3.4. Acceptance Criteria

Tạo và quản lý được Company · Tạo, chỉnh sửa, đóng hoặc tái cấu trúc Department · Quản lý được cấp quản lý và quan hệ
báo cáo · Chuyển nhân viên giữa các phòng ban · Một nhân viên tham gia nhiều dự án · Hiển thị được Org Chart và
Workforce Overview · Không mất lịch sử khi nhân viên thay đổi phòng ban hoặc vị trí.

## 4. Employee System – Nhân sự

### 4.1. Employee categories

| Category | Vai trò |
| --- | --- |
| Executive | Điều hành |
| Manager | Quản lý phòng ban/đội |
| Specialist | Chuyên môn |
| AI Representative | Đại diện cho Agent |
| Support | Hỗ trợ vận hành |
| NPC Employee | Nhân viên mô phỏng |

### 4.2. Employee attributes

- **Identity:** ID, Name, Avatar, Age (nếu có trong game).
- **Organization:** Position, Department, Manager.
- **Skills:** Technical, Business, Communication, Management.
- **Performance:** Productivity, Quality, Reliability.
- **Workforce:** Workload, Availability, Work Schedule.
- **Economy:** Salary, Benefits, Recruitment Cost.
- **Social:** Relationship, Satisfaction, Morale.
- **History:** Experience, Promotions, Projects, Events.

### 4.3. Employee lifecycle

Candidate → Hired → Onboarding → Active → On Leave / Suspended → Resigned / Terminated → Archived

### 4.4. Workforce mechanics

Người chơi có thể: mở vị trí tuyển dụng · đánh giá ứng viên · phỏng vấn · tuyển dụng hoặc từ chối · phân công phòng ban
· đào tạo và phát triển kỹ năng · đánh giá hiệu suất · thăng chức hoặc điều chuyển · xử lý nghỉ việc và chấm dứt hợp
đồng.

Business Rules:

- Employee satisfaction ảnh hưởng đến retention và hiệu suất mô phỏng.
- Workload vượt ngưỡng có thể tăng nguy cơ chậm trễ và sai sót.
- Không được tự động áp dụng các chỉ số tâm lý giả lập cho Agent Runtime thật.
- AI Agent không có lương nhân viên theo nghĩa truyền thống; chi phí của Agent được quản lý trong AI Economy.

## 5. AI Agent System – Hệ thống nhân sự AI

Đây là hệ thống trọng tâm của Hybrid AI Company Simulator.

### 5.1. Entity separation

| Entity | Ý nghĩa |
| --- | --- |
| Employee | Nhân vật trong công ty |
| Agent | Danh tính và cấu hình AI |
| Runtime Instance | Tiến trình thực thi thực tế |
| Execution | Một lần thực hiện công việc |

Ví dụ: Employee: Frontend Developer #01. Agent: FE Specialist Agent. Runtime Instance: Process đang chạy trên máy
local. Execution: Task FE-102 đang được thực thi.

Một Agent có thể có nhiều Execution, và một Execution có thể tạo ra nhiều Subagent Execution.

### 5.2. Agent configuration

| Nhóm | Thuộc tính |
| --- | --- |
| Identity | Agent ID, Name, Type |
| Model | Provider, Model, Configuration |
| Instruction | System Instructions, Role |
| Capability | Skills, Tools |
| Context | Project Context, Knowledge |
| Memory | Persistent / Session Memory |
| Permission | File, Network, Shell, Tool Access |
| Execution | Runtime Adapter, Environment |
| Budget | Token, Time, Cost Limits |
| Concurrency | Max Active Executions |
| Governance | Approval Requirements |
| Monitoring | Logs, Metrics, Events |

Provider và Model là cấu hình có thể thay đổi. GDD không mặc định một nhà cung cấp cụ thể.

### 5.3. Agent lifecycle

Created → Configured → Available → Assigned → Executing → Completed / Failed / Cancelled / Blocked

Completed, Failed, Cancelled và Blocked không đồng nghĩa với trạng thái Agent Available. Việc giải phóng Agent phụ
thuộc trạng thái Execution và chính sách Runtime.

### 5.4. Agent behavior rules

- Agent chỉ được nhận Task nếu thỏa mãn capability và permission.
- Agent chỉ được thực thi khi Runtime xác nhận đã khởi chạy.
- Agent có thể tạo Subagent nếu được cấp quyền.
- Agent không được vượt ngân sách đã cấu hình mà không có chính sách cho phép.
- Agent có thể yêu cầu Human Approval khi gặp thao tác nhạy cảm.
- Agent có thể thất bại, timeout hoặc mất kết nối.
- Agent không được tự báo Completed nếu Runtime chưa xác nhận kết quả.
- Kết quả thực thi phải có Execution ID và Artifact Reference nếu có sản phẩm đầu ra.

### 5.5. Agent performance scoring

- **Runtime Metrics – dữ liệu thực tế:** Execution Duration · Token Usage · Actual Cost · Success / Failure · Retry
  Count · Tool Calls · Resource Usage (nếu có)
- **Game Evaluation – đánh giá trong gameplay:** Task Quality · Review Result · Reliability Score · Role Suitability ·
  Business Impact

Không được trộn chỉ số mô phỏng với telemetry thật mà không đánh dấu nguồn dữ liệu.

### 5.6. Acceptance Criteria

Tạo và cấu hình Agent · Liên kết Agent với Employee · Cấu hình Skill, Instruction, Context và Permission · Khởi chạy
Execution qua Runtime · Theo dõi trạng thái và log · Tạo và quản lý Subagent · Hủy, retry hoặc điều phối lại Execution ·
Thu thập Artifact · Phân biệt dữ liệu thực tế và dữ liệu mô phỏng.

## 6. Agent Runtime Integration – Tích hợp AI thật

### 6.1. Provider-independent design

Game Agent System → **Runtime Abstraction Layer** (Execution Contract · Lifecycle · Event Mapping · Permissions) →
Runtime Adapter A · Runtime Adapter B · Runtime Adapter C · Future Adapters

### 6.2. Runtime capabilities

Mỗi Adapter cần công bố khả năng hỗ trợ, thay vì giả định tất cả Runtime đều giống nhau.

| Capability | Ý nghĩa |
| --- | --- |
| Start Execution | Khởi chạy |
| Stop Execution | Dừng |
| Stream Events | Nhận sự kiện trực tiếp |
| Get Status | Kiểm tra trạng thái |
| Get Logs | Lấy log |
| Get Artifacts | Lấy kết quả |
| Spawn Subagent | Tạo Subagent |
| Background Execution | Chạy nền |
| Resume Execution | Khôi phục |
| Permission Control | Kiểm soát quyền |

Nếu Runtime không hỗ trợ một capability, Game phải hiển thị rõ giới hạn. Không được giả lập rằng tính năng đó đã hoạt
động.

### 6.3. Execution lifecycle

Created → Queued → Starting → Running → Waiting → Reviewing → Succeeded / Failed / Cancelled / Timed Out / Interrupted

- Waiting có thể là chờ approval, input hoặc dependency.
- Interrupted là trạng thái không thể xác định tiến trình còn hoạt động hay không.
- Succeeded chỉ khi có xác nhận thành công từ Runtime.
- Reviewing là bước đánh giá kết quả, không đồng nghĩa Runtime vẫn đang chạy.

### 6.4. Runtime event contract

Các nhóm event tối thiểu: ExecutionCreated · ExecutionStarted · ExecutionProgress · ExecutionWaiting ·
ExecutionCompleted · ExecutionFailed · ExecutionCancelled · ExecutionInterrupted · SubagentSpawned · ArtifactCreated ·
ApprovalRequested · PermissionDenied · RuntimeDisconnected · RuntimeReconnected

Mỗi event nên có: Event ID · Event Type · Execution ID · Agent ID · Timestamp · Sequence Number (nếu có) · Correlation
ID · Payload · Source Runtime · Schema Version

### 6.5. Permission model

| Permission | Ví dụ |
| --- | --- |
| Read Files | Đọc source code |
| Write Files | Tạo/chỉnh sửa file |
| Execute Shell | Chạy command |
| Network Access | Truy cập mạng |
| External Tools | Dùng công cụ bên ngoài |
| Spawn Subagent | Tạo Agent con |
| Access Secrets | Truy cập dữ liệu nhạy cảm |
| Delete Files | Xóa dữ liệu |

Các permission có thể phân loại: Allowed · Denied · Requires Approval.

Mặc định an toàn: quyền nhạy cảm không tự động được cấp chỉ vì Agent được giao Task.

### 6.6. Runtime acceptance criteria

- Game khởi chạy được Runtime Adapter.
- Có thể theo dõi Execution theo ID.
- Event được đồng bộ vào Game.
- Trạng thái không bị suy diễn từ animation hoặc thời gian.
- Có thể phát hiện Runtime mất kết nối.
- Có thể reconcile trạng thái sau khi mở lại Game.
- Có thể thu thập Artifact và chi phí thực tế nếu Runtime cung cấp.
- Không thể thực thi vượt permission.
- Runtime không hỗ trợ Resume thì Game không được tự khẳng định có thể Resume.

## 7. Project & Task System

### 7.1. Project lifecycle

Lead → Proposal → Negotiation → Approved → Planning → Active → Testing → Review → Delivered → Maintenance

Các trạng thái ngoại lệ: On Hold · At Risk · Blocked · Cancelled · Failed

### 7.2. Project data

| Attribute | Mô tả |
| --- | --- |
| Project ID | Định danh |
| Client ID | Khách hàng |
| Scope | Phạm vi |
| Requirements | Yêu cầu |
| Budget | Ngân sách |
| Deadline | Hạn hoàn thành |
| Milestones | Mốc tiến độ |
| Tasks | Danh sách Task |
| Dependencies | Quan hệ phụ thuộc |
| Team | Nhóm thực hiện |
| Risks | Rủi ro |
| Deliverables | Sản phẩm bàn giao |
| Quality Criteria | Tiêu chí chất lượng |
| Actual Cost | Chi phí thực tế |

### 7.3. Task lifecycle

Backlog → Ready → Assigned → Queued → In Progress → Review → Done

Exception states: Blocked · Failed · Cancelled · Waiting for Approval · Reopened

### 7.4. Task assignment rules

Một Task chỉ được giao cho Agent khi: Agent đáp ứng Required Skills · Agent có permission phù hợp · Agent còn capacity
· Dependency đã thỏa mãn · Budget còn khả dụng · Runtime sẵn sàng.

Nếu không có Agent phù hợp, Task phải chuyển thành Unassigned hoặc Blocked, không tự chọn Agent không đủ năng lực.

### 7.5. Dependency management

Hỗ trợ: Finish-to-Start · Start-to-Start · Finish-to-Finish · Blocking Dependency.

Ví dụ: Backend API phải hoàn thành trước khi FE Integration bắt đầu. Unit Test có thể chạy song song với một số tác vụ
phát triển. QA Integration cần các thành phần liên quan hoàn thành.

### 7.6. Review & Delivery

Một Deliverable cần có: Artifact Reference · Version · Source Execution · Created At · Validation Status · Reviewer ·
Review Notes · Approval Status.

Game không được coi Task Done đồng nghĩa với Project Delivered. Bàn giao cần thỏa mãn acceptance criteria của dự án và
có phê duyệt phù hợp.

### 7.7. Acceptance Criteria

Tạo Project và Task · Thiết lập Dependency · Phân công Agent · Thực thi tuần tự và song song · Theo dõi tiến độ theo dữ
liệu thực tế · Xử lý Task Blocked và Failed · Thu thập Deliverables · Review và Approve · Ghi nhận kết quả bàn giao.

## 8. Orchestration System – Điều phối công việc

Orchestration là lớp quản lý quan hệ giữa Project, Task, Agent và Runtime Execution.

### 8.1. Orchestration responsibilities

Phân rã yêu cầu thành Task · Xác định Dependencies · Chọn Agent phù hợp · Tạo Subagent · Quản lý Execution Graph · Điều
phối Parallel / Sequential Execution · Theo dõi ngân sách và giới hạn · Xử lý lỗi và Retry · Tổng hợp kết quả · Chuyển
kết quả cho Reviewer · Báo cáo trạng thái lên Project Manager và CEO.

### 8.2. Orchestration modes

| Mode | Cách hoạt động |
| --- | --- |
| Manual | CEO tự phân công |
| Manager-led | Manager Agent điều phối |
| Central Orchestrator | Một Orchestrator quản lý toàn bộ |
| Hierarchical | Orchestrator → Manager → Specialist |
| Hybrid | Kết hợp các mô hình |

### 8.3. Subagent rules

- Subagent phải có Parent Execution hoặc Parent Agent.
- Subagent có phạm vi nhiệm vụ riêng.
- Subagent kế thừa giới hạn bảo mật theo chính sách, không tự động kế thừa mọi quyền.
- Parent Agent chịu trách nhiệm tổng hợp kết quả.
- Hủy Parent Execution phải xử lý các Subagent theo chính sách cancellation.
- Không tạo Subagent vô hạn.
- Phải có giới hạn số lượng, độ sâu và ngân sách.

### 8.4. Failure handling

| Tình huống | Hành vi hệ thống |
| --- | --- |
| Agent Failed | Báo lỗi, cho phép Retry hoặc Reassign |
| Runtime Timeout | Đánh dấu Timeout khi được xác nhận |
| Runtime Disconnected | Đánh dấu trạng thái chưa xác định |
| Subagent Failed | Parent xử lý hoặc yêu cầu can thiệp |
| Budget Exceeded | Dừng hoặc yêu cầu phê duyệt |
| Dependency Failed | Block các Task phụ thuộc |
| Artifact Missing | Không cho phép hoàn tất bước review |

Nguyên tắc: Retry phải tạo Execution Attempt mới hoặc một định danh Attempt rõ ràng; không ghi đè lịch sử lần chạy cũ.

## 9. Economy System – Kinh tế doanh nghiệp

### 9.1. Financial model

- **Revenue:** Project Payments · Retainers · Product Sales · Investment
- **Expenses:** Payroll · Rent · Infrastructure · AI Runtime · Marketing · R&D · Taxes
- **Net Cash Flow** = Revenue − Expenses

### 9.2. Economy categories

- **Revenue:** Fixed-price projects · Time-and-material contracts · Monthly maintenance · SaaS subscriptions · Software
  licensing · Consulting · Investments
- **Expenses:** Employee payroll · Office rent and maintenance · Hardware and infrastructure · AI model/API/Runtime
  usage · Cloud and network · Recruitment · Marketing · Research and development · Legal and administrative costs

### 9.3. AI Economy

AI Economy là một lớp tài chính riêng:

| Metric | Ý nghĩa |
| --- | --- |
| Token Cost | Chi phí token |
| Execution Cost | Chi phí mỗi lần chạy |
| Successful Task Cost | Chi phí cho Task thành công |
| Retry Cost | Chi phí thực thi lại |
| Model Cost | Chi phí theo Model |
| Provider Cost | Chi phí theo Provider |
| Cost per Project | Chi phí AI của dự án |

Nếu Runtime không cung cấp dữ liệu chi phí chính xác, Game phải đánh dấu đó là Estimated Cost thay vì Actual Cost.

### 9.4. Business rules

- Doanh thu được ghi nhận theo điều kiện thanh toán hợp đồng.
- Chi phí phát sinh phải có nguồn gốc.
- Hủy Execution không đồng nghĩa được hoàn lại toàn bộ chi phí.
- Retry có thể làm tăng chi phí.
- Dự án có thể có doanh thu nhưng vẫn lỗ.
- Đầu tư có thể làm tăng tiền mặt nhưng không được tính là doanh thu hoạt động.
- Phân biệt Profit, Cash Flow và Available Cash.

### 9.5. Financial failure

Các mức rủi ro: Cash Flow Warning · Budget Overrun · Payroll Risk · Debt Pressure · Insolvency · Bankruptcy.

Người chơi có thể phục hồi bằng cách giảm chi phí, tái cấu trúc, thương lượng với khách hàng, huy động vốn hoặc bán tài
sản.

## 10. Business & Client System

### 10.1. Client attributes

Client ID · Company Name · Industry · Company Size · Contact Person · Relationship Level · Reputation · Budget ·
Requirements · Contract History · Satisfaction · Payment Reliability · Current Projects

### 10.2. Client lifecycle

Lead → Contacted → Qualified → Proposal → Negotiation → Contracted → Active Client → Retained / Lost

### 10.3. Business development gameplay

Người chơi có thể: tìm kiếm khách hàng · tham dự hội nghị · networking · gửi Proposal · đàm phán hợp đồng · ký hợp đồng
· xây dựng quan hệ đối tác · chăm sóc khách hàng · gia hạn hợp đồng · mở rộng thị trường.

### 10.4. Contract system

| Attribute | Mô tả |
| --- | --- |
| Contract ID | Định danh |
| Client | Khách hàng |
| Scope | Phạm vi |
| Contract Value | Giá trị |
| Payment Terms | Điều khoản thanh toán |
| Deadline | Thời hạn |
| SLA | Cam kết dịch vụ |
| Quality Requirements | Yêu cầu chất lượng |
| Penalty | Điều khoản phạt |
| Change Request | Thay đổi phạm vi |
| Maintenance | Bảo trì |

Business Rule: Người chơi không thể chỉ nhận hợp đồng để kiếm tiền; phải cân nhắc năng lực thực thi, chi phí, rủi ro và
khả năng giao hàng.

## 11. Simulation System – Thế giới và NPC

### 11.1. Simulation entities

CEO Player · Employee NPC · Client NPC · Competitor NPC · Investor NPC · Business Partner NPC · City Citizen NPC ·
Service NPC

### 11.2. NPC behavior

NPC có thể có: Daily Schedule · Work Routine · Location · Current Activity · Social Relationship · Personality Profile ·
Role-based Behavior · Event Response.

Ví dụ, một nhân viên mô phỏng có thể đến văn phòng, làm việc tại bàn, tham dự họp, nghỉ giải lao và rời công ty.

Một Agent đang thực thi thật có thể được thể hiện bằng hoạt động tại workstation, nhưng animation chỉ là cách trình
bày. Trạng thái thực thi phải lấy từ Runtime.

### 11.3. Simulation levels

| Level | Mô tả |
| --- | --- |
| L0 | Không mô phỏng chi tiết |
| L1 | Event-based simulation |
| L2 | Background schedule |
| L3 | Active nearby NPC |
| L4 | Full interaction simulation |

Không phải mọi NPC trong thành phố đều cần chạy AI chi tiết. NPC ở xa có thể được mô phỏng bằng lịch trình và sự kiện
để tiết kiệm tài nguyên.

### 11.4. World simulation rules

- NPC hoạt động theo World Clock.
- Agent Execution theo Runtime Clock.
- Business Simulation có chu kỳ riêng.
- Sự kiện quan trọng phải được lưu vào Event History.
- Khi người chơi rời khu vực, simulation giảm độ chi tiết nhưng không làm sai lệch các kết quả quan trọng.

## 12. Time & Scheduler System

| Clock | Sử dụng |
| --- | --- |
| World Clock | NPC, ngày/đêm, lịch trình |
| Game Calendar | Deadline, hợp đồng, tài chính |
| Runtime Clock | AI Execution thực tế |

### 12.1. Time rules

- World Clock có thể được điều chỉnh tốc độ trong gameplay.
- Deadline trong game sử dụng Game Calendar.
- Runtime Execution sử dụng thời gian thực.
- Tạm dừng Game không có nghĩa Runtime tự dừng.
- Khi người chơi thoát game, Runtime có thể tiếp tục hoặc bị gián đoạn tùy cấu hình.
- Khi load lại, Game phải đối soát Execution ID với Runtime.

### 12.2. Scheduler priorities

1. Player and Camera.
2. Nearby Interactive Objects.
3. Active NPCs.
4. Background NPCs.
5. Business and Economy.
6. World Events.
7. Runtime Event Synchronization.

Runtime Synchronization là event-driven, không nên phụ thuộc vào chu kỳ cập nhật animation.

## 13. Incident & Crisis Management

### 13.1. Incident categories

| Category | Ví dụ |
| --- | --- |
| Agent | Agent Failure, Timeout |
| Runtime | Crash, Disconnect |
| Project | Delay, Blocked |
| Infrastructure | Server Outage |
| Security | Unauthorized Access |
| Workforce | Key Employee Unavailable |
| Client | Complaint, Contract Dispute |
| Finance | Budget Overrun |
| Market | Competitor Threat |

### 13.2. Incident lifecycle

Detected → Investigating → Impact Assessment → Assigned → Mitigating → Resolved → Verified → Closed

Một Incident có thể mở Postmortem sau khi đóng để tạo bài học cho Knowledge System.

### 13.3. Severity levels

Informational · Low · Medium · High · Critical

### 13.4. Incident management actions

Assign Incident Owner · Investigate · Pause affected work · Retry · Reassign · Escalate · Rollback (nếu có khả năng) ·
Notify Client · Approve Recovery Plan · Close Incident

### 13.5. Acceptance Criteria

Phát hiện và ghi nhận Incident · Liên kết Incident với Agent, Task, Project hoặc Infrastructure · Đánh giá Impact ·
Phân công người chịu trách nhiệm · Ghi nhận hành động xử lý · Theo dõi Resolution · Lưu lịch sử và Postmortem.

## 14. Mission & Progression System

### 14.1. Mission categories

Main Story · Business · Project · Agent · Technical · Workforce · Finance · Exploration · Research · Expansion ·
Challenge

### 14.2. Mission structure

| Field | Ý nghĩa |
| --- | --- |
| Mission ID | Định danh |
| Title | Tên |
| Description | Mô tả |
| Prerequisites | Điều kiện mở |
| Objectives | Mục tiêu |
| Optional Objectives | Mục tiêu phụ |
| Constraints | Giới hạn |
| Rewards | Phần thưởng |
| Failure Conditions | Điều kiện thất bại |
| Completion Conditions | Điều kiện hoàn thành |

### 14.3. Progression systems

- **Company Progression:** Company Level · Organization Maturity · Reputation · Financial Strength · Market Position
- **Technology Progression:** Agent Capability · Runtime Capacity · Technology Research · Knowledge Maturity ·
  Automation Capability
- **Player Progression:** Leadership · Business · Technology · Finance · Operations · Strategy

### 14.4. Unlocks

New Departments · New Agent Roles · Advanced Runtime Capabilities · Larger Offices · New Business Opportunities ·
Enterprise Contracts · Research Projects · International Markets · New Infrastructure

Progression nên mở ra lựa chọn mới, không chỉ tăng các chỉ số.

## 15. Open World & Interaction System

### 15.1. World locations

| District | Chức năng gameplay |
| --- | --- |
| Startup District | Startup, networking |
| Business District | Khách hàng, hợp đồng |
| Technology Park | Công nghệ, R&D |
| Financial District | Ngân hàng, đầu tư |
| Innovation Hub | Nghiên cứu, hội thảo |
| Commercial District | Dịch vụ và mua sắm |
| Residential Area | Sinh hoạt và nhà ở |
| Industrial Zone | Hạ tầng, Data Center |
| Convention Center | Hội nghị, triển lãm |
| University District | Tuyển dụng, đào tạo |

### 15.2. Office interaction points

Reception · CEO Office · Meeting Room · Project War Room · Engineering Workstation · QA Lab · UI/UX Design Studio ·
DevOps Room · Security Center · AI Operations Center · Server Room · Cafeteria · Training Room

### 15.3. Interaction model

Mỗi đối tượng có thể khai báo: Object ID · Interaction Type · Interaction Range · Available Actions · Required
Conditions · Interaction Result · UI Context · Feedback.

| Object | Available actions |
| --- | --- |
| Employee | Talk, Inspect, Assign |
| Agent Workstation | Monitor, Control |
| Meeting Room | Start Meeting |
| Project Board | View Project |
| Computer | Open Dashboard |
| Office Door | Enter / Exit |
| Vehicle | Enter / Drive |
| Client NPC | Talk / Negotiate |

### 15.4. World design rule

Không biến mọi hoạt động quản lý thành nhiệm vụ đi bộ đến đúng địa điểm.

- Đi đến phòng họp để trải nghiệm meeting.
- Đến AI Operations Center để trải nghiệm giám sát Agent.
- Nhưng người chơi vẫn có thể sử dụng UI quản lý từ xa.
- Những hành động cần phê duyệt vẫn phải được kiểm soát theo Governance.

## 16. UI/UX & Player Interface

### 16.1. Interface categories

| UI | Chức năng |
| --- | --- |
| HUD | Thông tin trong thế giới |
| Interaction UI | Hành động với đối tượng |
| Company Dashboard | Tổng quan công ty |
| Org Chart | Cơ cấu tổ chức |
| Workforce | Quản lý nhân viên |
| Agent Management | Quản lý Agent |
| Runtime Monitor | Theo dõi Execution |
| Project Portfolio | Danh sách dự án |
| Task Manager | Quản lý Task |
| Finance Dashboard | Tài chính |
| Client Management | Khách hàng |
| Business Development | Cơ hội kinh doanh |
| Infrastructure | Hạ tầng |
| Knowledge | Tri thức |
| Incident Center | Sự cố |
| Mission UI | Nhiệm vụ |
| Settings | Cài đặt và Governance |

### 16.2. HUD elements

Player Status · Location · Interaction Prompt · Mission Tracker · Notifications · Agent Alerts · Project Alerts · Date /
Time · Financial Summary · Minimap · Objective Markers

### 16.3. Multi-platform UX rules

- **PC:** Keyboard & Mouse · Hotkeys · Multi-panel management · Detailed monitoring
- **Console:** Controller-first navigation · Focus management · Radial / contextual menus · Reduced nested navigation ·
  Readable typography at TV distance
- **Cloud:** Streaming-friendly UI · Reconnection handling · Input latency tolerance · Save synchronization · Runtime
  connection status

Các nền tảng dùng chung gameplay rules nhưng không bắt buộc có cùng cách bố trí UI.

## 17. Save, Persistence & Recovery

### 17.1. Persistence domains

| Domain | Dữ liệu |
| --- | --- |
| Player Save | Nhân vật, kỹ năng, tiến trình |
| Company Save | Tổ chức, nhân sự |
| Project Save | Project, Task, Milestones |
| Economy Save | Tài chính |
| World Save | World, NPC, lịch trình |
| Mission Save | Objectives, rewards |
| Agent Configuration | Cấu hình Agent |
| Runtime References | Execution IDs, Runtime IDs |
| Event History | Lịch sử hoạt động |
| Artifact References | Sản phẩm thực thi |

### 17.2. Save rules

- Game Save không thay thế Runtime State.
- Runtime process có thể tiếp tục sau khi Game thoát.
- Game phải lưu Execution ID để đối soát.
- Khi load, Game phải kiểm tra trạng thái Execution.
- Nếu không thể xác minh, phải đánh dấu Unknown/Interrupted.
- Không được tự tạo kết quả thành công để khôi phục tiến độ.
- Artifact phải có tham chiếu và nguồn gốc.

### 17.3. Recovery scenarios

| Scenario | Expected behavior |
| --- | --- |
| Game closed, Runtime running | Reconnect và reconcile |
| Game closed, Runtime stopped | Đánh dấu Interrupted |
| Runtime disconnected | Chờ kiểm tra trạng thái |
| Game crash | Load save và reconcile |
| Missing Artifact | Báo thiếu kết quả |
| Duplicate Events | Chống xử lý lặp |
| Unknown Execution | Không suy diễn trạng thái |

## 18. Difficulty & Game Balancing

### 18.1. Difficulty levels

| Level | Đặc điểm |
| --- | --- |
| Casual | Áp lực tài chính thấp, phục hồi dễ |
| Standard | Cân bằng giữa kinh doanh và vận hành |
| Advanced | Nhiều rủi ro, yêu cầu quản lý tốt |
| Enterprise | Dự án phức tạp, khách hàng khó tính |
| Hardcore | Nguồn lực hạn chế, hậu quả nghiêm trọng |

### 18.2. Balancing variables

Starting Capital · Employee Salary · Office Rent · AI Execution Budget · Project Complexity · Client Expectations ·
Deadline Pressure · Competitor Strength · Incident Frequency · Recovery Opportunities

### 18.3. Gameplay trade-offs

| Quyết định | Lợi ích | Rủi ro |
| --- | --- | --- |
| Hire more employees | Tăng năng lực | Tăng payroll |
| Use premium models | Có thể cải thiện kết quả | Tăng AI cost |
| Run parallel agents | Tăng throughput | Tăng resource usage |
| Accept more projects | Tăng doanh thu tiềm năng | Tăng delivery risk |
| Delegate management | Giảm việc điều hành trực tiếp | Giảm kiểm soát |
| Expand office | Tăng capacity | Tăng operating cost |
| Invest in R&D | Mở năng lực mới | Tốn chi phí trước mắt |

Không được điều chỉnh difficulty bằng cách giả lập chất lượng AI tốt hơn hoặc tệ hơn kết quả Runtime thực tế.
Difficulty chỉ điều chỉnh điều kiện kinh doanh, nguồn lực và độ phức tạp mô phỏng.

## 19. Multiplayer Future Readiness

Future scope – not in current implementation. Game ban đầu là Single-player, nhưng cần tránh thiết kế gây khó khăn khi
bổ sung Multiplayer.

### 19.1. Potential multiplayer model

- **Co-op:** Nhiều người cùng quản lý một công ty.
- **Shared Company:** Một công ty có nhiều CEO/Executive.
- **Role-based:** Mỗi người quản lý một bộ phận.
- **Competitive:** Các công ty cạnh tranh trên cùng thị trường.

Chưa lựa chọn mô hình nào.

### 19.2. Design preparation

| Concern | Nguyên tắc |
| --- | --- |
| Identity | Entity có ID ổn định |
| Ownership | Phân biệt Owner và Controller |
| Permissions | Role-based permissions |
| Events | Event có ID và nguồn phát |
| Data | Có schema version |
| Time | Phân biệt World Clock và Runtime Clock |
| Save | Không phụ thuộc duy nhất vào local save |
| Concurrency | Xác định quy tắc cập nhật dữ liệu |

Không cần xây dựng networking, replication hoặc server-authoritative simulation ngay từ đầu. Chỉ cần giữ các ranh giới
hệ thống đủ rõ để có thể thiết kế lại có kiểm soát khi Multiplayer trở thành mục tiêu thật.

## 20. Non-functional Game Requirements

| Category | Requirement |
| --- | --- |
| Graphics | AAA photorealistic target |
| Animation | Natural character animation |
| Camera | Dynamic cinematic third-person |
| Audio | Spatial audio, ambient, interaction feedback |
| Performance | Có scalability theo thiết bị |
| Accessibility | Remappable controls, subtitles, UI scaling |
| Localization | Hỗ trợ nhiều ngôn ngữ |
| Reliability | Save recovery, error handling |
| Security | Runtime permission, secret protection |
| Observability | Runtime logs, execution history |
| Usability | Quản lý công ty không phụ thuộc di chuyển vật lý |

Các chỉ tiêu định lượng như FPS, độ phân giải, thời gian tải, dung lượng bộ nhớ và giới hạn NPC chưa chốt. Chúng cần
được xác định sau khi chọn Engine, Platform và cấu hình phần cứng mục tiêu.

## 21. First Playable – Vertical Slice Specification (P0)

### 21.1. Scope

| Component | Scope |
| --- | --- |
| Player | 1 CEO |
| Camera | Dynamic Third-Person |
| World | 1 Office |
| Departments | 3 |
| Employees | 8–12 |
| Real AI Agents | 3–5 |
| Subagents | Có hỗ trợ |
| Background Tasks | Có hỗ trợ |
| Projects | 1 |
| Tasks | 5–10 |
| Clients | 1 |
| Missions | 3 |
| Economy | Basic |
| Management UI | Basic |
| Runtime | Local CLI, adapter chưa chọn |

### 21.2. Vertical Slice gameplay

Người chơi phải có thể: điều khiển CEO đi lại trong văn phòng · tương tác với nhân viên · xem Employee và Agent Profile ·
tạo hoặc cấu hình Agent · tạo Project và Task · giao Task cho Agent · khởi chạy AI Runtime thực tế · quan sát Execution ·
tạo và theo dõi Subagent · chạy Background Task · nhận Incident · can thiệp và điều phối lại · thu thập Artifact · review
kết quả · hoàn thành Project · ghi nhận chi phí và doanh thu · Save và Load · reconcile trạng thái Runtime.

### 21.3. Vertical Slice Acceptance Criteria

- **Gameplay:** CEO di chuyển và tương tác ổn định · Có thể xem và quản lý Employee · Có thể tạo Project và Task · Có
  thể giao và điều phối Agent · Có thể hoàn thành một vòng Project.
- **Real AI Runtime:** Execution phải thực sự chạy qua Runtime · Có thể theo dõi trạng thái và log · Có thể kiểm tra
  Subagent và Background Task · Không giả mạo trạng thái hoàn thành · Có Artifact và nguồn gốc thực thi.
- **Reliability:** Game có thể Save/Load · Runtime disconnect được xử lý · Có thể reconcile Execution · Không mất lịch
  sử các lần thực thi · Permission được kiểm soát.
- **Business:** Có chi phí và doanh thu · Có Project Delivery · Có Client Satisfaction · Có Company Progression cơ bản.

## 22. Development Roadmap – Điều chỉnh theo GDD v0.3

Roadmap thể hiện dependency và phạm vi sản phẩm, chưa phải kế hoạch nhân lực hoặc timeline.

| Phase | Tên | Kết quả chính |
| --- | --- | --- |
| P0 | Core Foundation | Player, Camera, Office, Data Model |
| P1 | Company Simulation | Organization, Employee, Project, Economy |
| P2 | AI Runtime Foundation | Runtime Adapter, Execution, Events, Permissions |
| P3 | Agent Orchestration | Subagents, Background Tasks, Workflow |
| P4 | Core Gameplay | Missions, Clients, Business, Incidents |
| P5 | Open World | City, Districts, NPCs, Exploration |
| P6 | Advanced Simulation | Market, Competitors, Knowledge, Progression |
| P7 | AAA Production | Graphics, Animation, Audio, Optimization |
| P8 | Multi-platform Release | Platform Integration, Certification, QA |

- P0–P4 là phần cốt lõi để chứng minh sản phẩm.
- P5–P6 mở rộng chiều sâu và quy mô gameplay.
- P7 có thể triển khai song song từ sớm ở mức prototype và vertical slice.
- P8 cần được xem xét từ giai đoạn lựa chọn Engine và Platform, không nên đợi đến cuối mới đánh giá.
- Multiplayer vẫn nằm ngoài roadmap hiện tại.

## 23. Những vấn đề chưa được GDD v0.3 quyết định

| Open Decision | Tình trạng | Ảnh hưởng |
| --- | --- | --- |
| Game Engine | Chưa chọn | Rendering, Physics, Tooling |
| Art Direction | Chưa chốt chi tiết | Visual production |
| Target Hardware | Chưa chốt | Performance budget |
| Runtime Provider | Chưa chọn | Adapter implementation |
| Runtime Deployment | Local/Cloud chưa chốt cho sản phẩm cuối | Execution infrastructure |
| Game Economy Formula | Chưa có số liệu | Balancing |
| World Scale | Chưa chốt | Open-world architecture |
| NPC Population | Chưa chốt | Simulation performance |
| Mission Narrative | Chưa viết kịch bản đầy đủ | Story production |
| Multiplayer Model | Future | Chưa cần triển khai |

## 24. GDD v0.3 – Definition of Done

GDD v0.3 hoàn thành ở mức System Design khi đã xác định: Product Direction và phạm vi · Company System · Employee System
· AI Agent System · Runtime Integration · Project & Task System · Orchestration System · Economy System · Business &
Client System · Simulation System · Time & Scheduler System · Incident System · Mission & Progression · Open World &
Interaction · UI/UX · Save & Recovery · Multi-platform direction · Multiplayer future readiness · First Playable scope và
acceptance criteria.

## 25. Đề xuất bước tiếp theo

Không đi thẳng vào Game Architecture. Lớp thiết kế cần hoàn thành trước: **GDD v0.4 – Gameplay Rules, Mechanics &
Balancing Specification**, xác định cụ thể:

- Công thức tính năng suất, workload và performance.
- Cơ chế tuyển dụng, kỹ năng và phát triển nhân viên.
- Công thức AI Economy và chi phí Runtime.
- Cơ chế tính Project Progress và Delivery Quality.
- Agent Selection và Orchestration Rules.
- Company Growth và Unlock Conditions.
- Business Simulation và Market Competition.
- Incident Impact và Recovery Mechanics.
- Mission Objectives và Win/Lose Conditions.
- Economy Balancing và Difficulty Curves.

Sau GDD v0.4: GDD Final → Game Technical Architecture → Engine Evaluation → Technical Prototype → Vertical Slice →
Production.

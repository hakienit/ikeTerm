# GDD v0.1 — Hybrid AI Company Simulator

Gameplay Foundation — Confirmed GDD — Version 0.1.

Source: a ChatGPT conversation the user shared on 2026-11-21
(https://chatgpt.com/s/t_6b0093b024ac8191975e1aee282634ef). Transcribed here as written; lists that the source
laid out one item per line are joined with "·". For how this applies to ikeTerm Office, see
[iketerm-office-fit.md](iketerm-office-fit.md).

**Product vision:** Một tựa game AAA Third-Person Open-World, nơi người chơi nhập vai CEO, xây dựng và điều hành một
công ty IT có lực lượng lao động là AI Agents thực sự.

**Điểm đặc biệt:** Người chơi không chỉ quản lý những con số trên dashboard. Họ sống trong thế giới của công ty, trực
tiếp tương tác với nhân viên, điều hành dự án, xây dựng tổ chức và chứng kiến AI Agents thực thi công việc thực tế.

## Part I — Game Design Foundation

### 1. Design Decisions

| Decision | Choice |
| --- | --- |
| Camera | Dynamic Cinematic |
| Time Simulation | Real-Time |
| Player Control | Hybrid Control |
| World Scope | Open World |
| Management Mode | Free + Mission |
| Gameplay Focus | Management + AI Orchestration |
| Company Scale | Startup → Global Corporation |
| Execution Model | Hybrid Real + Simulation |

### 2. Genre & Game Identity

| Category | Definition |
| --- | --- |
| Primary Genre | Company Management Simulator |
| Secondary Genre | Life Simulation |
| Third Genre | Strategy & Business Simulation |
| Perspective | Third-Person |
| World | Open World |
| Environment | Modern Technology City |
| Gameplay | Real-Time |
| Interaction | Physical + Management UI |
| AI Integration | Real AI Agent Runtime |
| Progression | Company Growth |
| Narrative | Dynamic Business Narrative |

### 3. Core Gameplay Pillars

Company Building · Company Management · AI Agent Management · AI Agent Orchestration · Project Management · Real
Project Execution · Business Development · Financial Management · Workforce Simulation · Open-World Exploration ·
Dynamic Events · Company Progression

### 4. Core Player Fantasy

Người chơi cần cảm nhận được 5 vai trò:

- **Founder:** Xây dựng công ty từ con số 0.
- **CEO:** Đưa ra quyết định chiến lược.
- **Project Director:** Điều hành các dự án.
- **AI Architect:** Thiết kế hệ thống Agent.
- **Business Owner:** Tạo doanh thu và phát triển doanh nghiệp.

Không bắt buộc người chơi phải trực tiếp thực hiện mọi công việc. Khả năng xây dựng một tổ chức có thể tự vận hành
chính là mục tiêu lớn nhất.

## Part II — Open World Design

### 5. World Concept

Một thành phố công nghệ hiện đại, có các khu vực kinh tế và doanh nghiệp khác nhau. Thành phố không chỉ là background:
nó là một hệ sinh thái kinh doanh mà người chơi có thể khám phá và tương tác.

### 6. World Zones

| Zone | Chức năng |
| --- | --- |
| Startup District | Công ty nhỏ, startup |
| Business District | Tập đoàn lớn |
| Technology Park | Công ty công nghệ |
| Financial District | Ngân hàng, đầu tư |
| Innovation Hub | R&D, AI Research |
| Commercial District | Khách hàng, đối tác |
| Residential Area | Đời sống NPC |
| Industrial Zone | Hạ tầng, Data Center |
| Convention Center | Hội nghị, sự kiện |
| University District | Tuyển dụng, đào tạo |

### 7. Open World Activities

Visit Client Offices · Attend Business Meetings · Negotiate Contracts · Visit Competitors · Recruit Talent · Attend
Technology Conferences · Visit Universities · Explore Business Districts · Acquire Office Buildings · Visit Data
Centers · Attend Networking Events · Discover Business Opportunities · Participate in Industry Events

### 8. Company Office as a Persistent World

Văn phòng là trung tâm hoạt động của người chơi. Các khu vực cần có:

Reception · CEO Office · Executive Floor · Project Management Department · Engineering Department · UI/UX Design
Studio · QA Laboratory · DevOps Department · Security Department · R&D Laboratory · AI Operations Center · Meeting
Rooms · Project War Rooms · Cafeteria · Recreation Area · Training Center · Server Room · Employee Lounge

Mỗi khu vực có nhân viên, hoạt động, trạng thái và tương tác riêng.

## Part III — Gameplay Systems

### 9. Player System

- **Player Identity:** Character Creation · Appearance Customization · Clothing & Accessories · Character Animation
- **Character Attributes:** Reputation · Leadership Skills · Business Skills · Technical Knowledge · Negotiation Skills
- **Player Actions:** Walk · Run · Sprint · Interact · Talk · Inspect · Sit · Use Computer · Attend Meeting · Make
  Decisions · Give Orders · Delegate Authority · Approve / Reject · Open Management Interface
- **Dynamic Camera:** Exploration Camera · Indoor Camera · Outdoor Camera · Interaction Camera · Meeting Camera ·
  Cinematic Camera · Contextual Camera · Camera Collision · Camera Obstruction · Smooth Camera Transition

### 10. Company Management System

| Module | Features |
| --- | --- |
| Organization | Company Structure |
| Department | Department Management |
| Workforce | Employee Management |
| Recruitment | Hiring & Selection |
| Performance | Performance Evaluation |
| Finance | Revenue & Expenses |
| Infrastructure | Hardware & Runtime |
| Strategy | Business Strategy |
| Knowledge | Company Knowledge |
| Operations | Daily Operations |
| Governance | Policies & Permissions |
| Expansion | Office & Business Expansion |

### 11. AI Agent System

Đây là hệ thống trung tâm của gameplay.

**Agent Classification**

| Type | Responsibility |
| --- | --- |
| Executive Agent | Điều hành cấp cao |
| Manager Agent | Quản lý đội ngũ |
| Orchestrator Agent | Điều phối công việc |
| Specialist Agent | Thực hiện chuyên môn |
| Subagent | Công việc được phân rã |
| Background Agent | Thực thi nền |
| Reviewer Agent | Đánh giá kết quả |
| Monitor Agent | Giám sát hoạt động |

**Agent Attributes:** Identity · Role · Model Provider · Model Configuration · Skills · Instructions · Context ·
Memory · Tools · Permissions · Execution Environment · Cost Profile · Performance · Reliability · Availability

**Agent Lifecycle:** Created → Configured → Available → Assigned → Executing → Delegating / Waiting / Reviewing →
Completed / Failed / Cancelled → Archived or Available Again

**Agent Runtime Integration:** CLI Runtime · CLI Authentication · Local Execution · Process Lifecycle · Agent
Orchestration · Subagent Spawning · Background Task Execution · Event Streaming · Permission Enforcement · Artifact
Management · Execution Logs · Error Recovery

> Quan trọng: Game Employee và Runtime Agent phải là hai thực thể khác nhau có liên kết với nhau. Một Employee có thể
> đại diện cho một Agent, nhiều Agent hoặc một nhóm Background Tasks. Không nên đồng nhất NPC với process thực thi.

### 12. Employee & Workforce System

Ngoài Agent thực tế, game cần có mô phỏng nhân sự để tạo chiều sâu tổ chức.

Employee Profile · Job Position · Department Assignment · Skill Development · Experience · Performance · Workload ·
Salary / Operating Cost · Productivity · Availability · Work Schedule · Career Progression · Promotion · Recruitment ·
Termination · Team Relationship · Employee Satisfaction

### 13. Project Management System

- **Project Types:** Web Application · Mobile Application · Enterprise Software · E-commerce Platform · AI
  Application · Backend System · Infrastructure Project · Data Platform · SaaS Product · Research Project
- **Project Attributes:** Project ID · Client · Scope · Requirements · Budget · Timeline · Milestones · Team · Tasks ·
  Dependencies · Risks · Deliverables · Quality · Progress · Profitability
- **Project States:** Proposed · Negotiation · Approved · Planning · Active · On Hold · At Risk · Blocked · Testing ·
  Completed · Delivered · Maintenance · Cancelled

### 14. Task Management & Orchestration

Task Creation · Task Breakdown · Task Dependency · Task Assignment · Agent Selection · Priority Management · Parallel
Execution · Sequential Execution · Task Delegation · Subagent Creation · Background Execution · Task Monitoring ·
Retry · Cancellation · Review · Approval · Artifact Collection

Một task có thể chứa nhiều Subtasks và nhiều Agent cùng tham gia.

### 15. Real-Time Simulation System

Phân biệt:

- **Game Clock:** Thời gian trong game.
- **Real Clock:** Thời gian thực tế.
- **Runtime Clock:** Thời gian thực thi AI.

Ví dụ: một Agent thực thi task trong 15 phút thực tế. Game phải phản ánh đúng trạng thái đó, không tự động tuyên bố
hoàn thành chỉ vì đã qua 15 phút trong game.

Các hệ thống mô phỏng khác: NPC Daily Schedule · Office Working Hours · Employee Activities · Project Deadline ·
Business Events · Financial Simulation · Client Behavior · Market Changes · Company Operations · Background Simulation

## Part IV — Advanced Gameplay Systems

### 16. NPC Intelligence & Behavior

NPC không chỉ là nhân vật trang trí. Họ tạo nên cảm giác một công ty và thành phố đang thực sự sống.

- **NPC Categories:** Employee · Client · Business Partner · Competitor · Recruiter · Investor · Vendor · Government ·
  University · General Citizen
- **NPC Behavior:** Daily Routine · Work Schedule · Social Interaction · Conversation · Workplace Activities ·
  Autonomous Movement · Task-Based Behavior · Contextual Reactions · Relationship Development · Dynamic Decision
  Making · Environmental Awareness
- **Employee Behavior:** Working at Desk · Attending Meetings · Discussing Tasks · Reviewing Documents · Taking
  Breaks · Moving Between Departments · Responding to CEO · Collaborating with Teams · Reacting to Incidents

Hoạt động của Agent cần được chuyển thành hành vi trực quan có ý nghĩa. Ví dụ, Agent đang review có thể ngồi tại
workstation với giao diện review; Agent đang blocked có thể hiển thị trạng thái cần hỗ trợ.

### 17. Business & Client System

- **Client Management:** Client Profile · Reputation · Relationship · Requirements · Contracts · Budget ·
  Expectations · Satisfaction · Communication · Retention
- **Business Development:** Lead Generation · Opportunity Discovery · Business Networking · Proposal Creation ·
  Contract Negotiation · Contract Signing · Partnership · Market Expansion · Competitive Analysis · Customer
  Acquisition
- **Contract System** — mỗi hợp đồng cần có: Contract Value · Scope of Work · Delivery Deadline · Payment Milestones ·
  Quality Requirements · Service Level Agreement · Penalty Conditions · Change Request · Maintenance Agreement

### 18. Economy & Financial System

- **Financial Management:** Cash Flow · Revenue · Profit · Operating Expenses · Payroll · Infrastructure Cost · AI
  Token Cost · API Usage Cost · Cloud / Compute Cost · Office Rent · Equipment Cost · Recruitment Cost · Marketing Cost
  · Research Budget · Investment · Debt & Loans · Taxation
- **Business Economics:** Market Demand · Competitor Pricing · Service Pricing · Project Profitability · Operating
  Margin · Customer Acquisition Cost · Return on Investment · Resource Utilization · Cost Optimization
- **AI Economy:** Token Consumption · Model Pricing · Model Performance · Cost Per Execution · Cost Per Successful Task
  · Retry Cost · Context Usage · Compute Utilization · Provider Availability

Một điểm gameplay thú vị: người chơi phải quyết định nên sử dụng model nào cho từng loại công việc, cân bằng giữa chất
lượng, chi phí và tốc độ.

### 19. Infrastructure & Technology System

Local Workstation · Developer Workstation · Execution Environment · Runtime Environment · Server Infrastructure · Data
Center · Network Infrastructure · Storage Management · CPU Allocation · RAM Allocation · GPU Allocation · Model
Provider Integration · CLI Management · Tool Integration · Security Policies · Backup & Recovery · Infrastructure
Scaling · Environment Isolation

**Infrastructure Progression:** 1 Basic Workstation → 2 Advanced Workstations → 3 Local Execution Server → 4 Dedicated
AI Infrastructure → 5 Enterprise Infrastructure → 6 Global Distributed Infrastructure

### 20. Knowledge & Company Memory System

Company Knowledge Base · Project Knowledge Base · Agent Memory · Team Knowledge · Technical Documentation · Engineering
Standards · Standard Operating Procedures · Architecture Decisions · Lessons Learned · Reusable Skills · Prompt
Templates · Workflow Templates · Knowledge Sharing · Knowledge Versioning

Knowledge có thể trở thành tài sản tích lũy của công ty, giúp những Agent mới kế thừa kinh nghiệm và giảm chi phí thực
thi.

### 21. Quality Assurance & Governance

Code Review · Automated Testing · Manual Testing · Security Review · Performance Testing · Architecture Review ·
Requirements Validation · Deliverable Validation · Approval Workflow · Quality Gates · Agent Permission Control · Human
Approval · Audit Trail · Compliance · Risk Assessment · Execution Isolation

Nguyên tắc: Agent có quyền thực thi đến đâu phải phụ thuộc vào quyền được cấp, không phải cấp bậc của nhân viên trong
game.

### 22. Dynamic Events & Incident System

- **Technical Incidents:** Agent Execution Failure · Agent Timeout · Subagent Failure · Model Provider Outage · API
  Rate Limit · Runtime Crash · Network Failure · Security Breach · Data Corruption · Infrastructure Outage
- **Business Incidents:** Client Complaint · Project Delay · Budget Overrun · Contract Dispute · Employee Conflict ·
  Key Employee Unavailable · Competitor Price War · Investor Pressure · Reputation Crisis · Business Opportunity Loss
- **Incident Response:** Detect → Investigate → Assess Impact → Assign Incident Owner → Escalate → Resolve → Verify →
  Close → Postmortem

Các incident phát sinh từ Runtime thật phải được phân biệt với incident do game simulation tạo ra.

## Part V — Mission, Progression & Narrative

### 23. Mission System

Mission là phương tiện hướng dẫn người chơi khám phá các hệ thống của game và tạo ra mục tiêu dài hạn.

| Category | Ví dụ |
| --- | --- |
| Main Story | Xây dựng công ty |
| Business | Ký hợp đồng |
| Project | Bàn giao dự án |
| Agent | Tạo AI Agent |
| Technical | Nâng cấp Runtime |
| Workforce | Tuyển dụng |
| Exploration | Khám phá thành phố |
| Challenge | Xử lý khủng hoảng |
| Research | Nghiên cứu công nghệ |
| Expansion | Mở rộng công ty |

**Mission Structure:** Mission ID · Title · Description · Prerequisites · Objectives · Optional Objectives ·
Constraints · Rewards · Failure Conditions · Completion Conditions

**Mission Examples**

- **Mission 01 — The Beginning** (Tutorial): Thành lập công ty, thuê văn phòng đầu tiên và tạo đội ngũ Agent đầu tiên.
- **Mission 02 — First Delivery:** Nhận dự án đầu tiên, phân công Agent và bàn giao sản phẩm.
- **Mission 03 — Enterprise Contract:** Tiếp cận khách hàng doanh nghiệp và ký hợp đồng lớn.
- **Mission 04 — Global Expansion:** Mở chi nhánh, mở rộng đội ngũ và tiến vào thị trường quốc tế.

### 24. Narrative & Story System

Không sử dụng một câu chuyện tuyến tính hoàn toàn. Hai lớp narrative:

- **Main Narrative:** Founder Journey · Startup Survival · First Major Success · Company Growth · Industry
  Competition · Global Expansion
- **Emergent Narrative:** Agent bất ngờ thất bại trong dự án quan trọng · Một khách hàng lớn muốn chấm dứt hợp đồng ·
  Một Manager Agent đề xuất tái cấu trúc công ty · Công ty gặp khủng hoảng tài chính · Một đối thủ cạnh tranh chiếm
  mất khách hàng · Một dự án nghiên cứu tạo ra cơ hội kinh doanh mới

Emergent Narrative giúp mỗi lần chơi có thể hình thành một câu chuyện khác nhau từ những quyết định của người chơi.

### 25. Company Progression & Unlock System

- **Company Progression:** Company Level · Business Reputation · Technology Capability · Operational Maturity · Market
  Position · Client Portfolio · Financial Strength · Organizational Maturity
- **Unlockable Systems:** New Departments · New Agent Types · Advanced Models · Advanced Runtime · More Execution
  Capacity · New Office Buildings · New Business Opportunities · Advanced Research · International Markets

**Player Skill Tree**

| Branch | Specialization |
| --- | --- |
| Leadership | Quản lý và ủy quyền |
| Technology | Công nghệ và AI |
| Business | Kinh doanh và đàm phán |
| Finance | Tài chính và đầu tư |
| Operations | Tối ưu vận hành |
| Strategy | Chiến lược phát triển |

## Part VI — Player Experience & Interface

### 26. Interaction System

| Object | Interaction |
| --- | --- |
| Employee | Talk / Assign / Inspect |
| Agent Workstation | Monitor / Control |
| Manager | Delegate / Approve |
| Meeting Room | Start Meeting |
| Computer | Open Dashboard |
| Project Board | Inspect Project |
| Office Door | Enter / Exit |
| Vehicle | Drive |
| Client NPC | Talk / Negotiate |
| Office Building | Upgrade / Expand |

### 27. Management UI System

Company Overview · Organization Chart · Employee Management · Agent Management · Agent Runtime Monitor · Project
Portfolio · Project Detail · Task Management · Execution Monitor · Background Task Monitor · Financial Dashboard ·
Business Development · Client Management · Infrastructure Management · Knowledge Management · Incident Management ·
Research & Development · Settings & Governance

### 28. HUD System

Player Status · Current Location · Interaction Prompt · Mission Tracker · Company Alerts · Agent Notifications · Active
Project Indicators · Time & Date · Financial Summary · Mini Map · Objective Markers

HUD phải tối giản khi khám phá thế giới và mở rộng thông tin khi người chơi bước vào chế độ quản lý.

### 29. Feedback System

Visual Feedback · Audio Feedback · Animation Feedback · Notification System · Event Feed · Progress Indicators ·
Execution Status · Success / Failure Feedback · Haptic Feedback · Cinematic Event Presentation

## Part VII — Time, World & Simulation Rules

### 30. Real-Time Clock System

| Clock | Chức năng |
| --- | --- |
| World Clock | Thời gian thế giới game |
| Real Clock | Thời gian thực của hệ thống |
| Runtime Clock | Thời gian thực thi của AI Agent |

**Time Rules**

- NPC có lịch làm việc theo World Clock.
- Dự án có deadline theo Game Calendar.
- AI Agent thực thi theo Real Clock.
- Background Task tiếp tục chạy khi người chơi di chuyển hoặc khám phá.
- Game không được tự động đánh dấu Agent hoàn thành khi chưa nhận Execution Result.
- Game Simulation có thể được tạm dừng theo thiết kế, nhưng không được giả định rằng Runtime Process cũng đã dừng.
- Khi người chơi thoát game, các tiến trình Runtime phải có chính sách xử lý riêng.
- Khi mở game lại, trạng thái phải được đồng bộ từ Runtime và dữ liệu đã lưu.

**Offline Behavior**

- **Runtime Persistent:** Process tiếp tục chạy ngoài game.
- **Runtime Interrupted:** Process bị gián đoạn.
- **Runtime Recoverable:** Có thể khôi phục hoặc tiếp tục từ checkpoint nếu công cụ hỗ trợ.

Không nên mặc định mọi CLI Agent đều có thể resume một cách an toàn. Khả năng này phụ thuộc vào Runtime và công cụ cụ
thể.

### 31. Simulation Scheduler

Không nên cập nhật mọi NPC và hệ thống với cùng một tần suất.

| Simulation Level | Đối tượng | Cách cập nhật |
| --- | --- | --- |
| High Frequency | Player, gần Player | Liên tục |
| Active Simulation | NPC gần Player | Thường xuyên |
| Background Simulation | NPC ở xa | Theo sự kiện |
| Business Simulation | Finance, market | Theo chu kỳ |
| Runtime Synchronization | AI Agents | Theo event |
| Long-Term Simulation | Company progression | Theo mốc thời gian |

Mục tiêu là giữ hiệu suất tốt ngay cả khi công ty có hàng trăm nhân viên và nhiều dự án.

### 32. Open World Activity System

- **City Activities:** Business Networking · Technology Exhibition · Industry Conference · Job Fair · University
  Recruitment · Startup Competition · Investor Meeting · Client Visit · Competitor Visit · Corporate Event · Technology
  Research · Business Negotiation
- **Dynamic City Simulation:** Businesses open and close · Companies expand or downsize · Competitors enter the market
  · New clients appear · Market demand changes · Technology trends evolve · New opportunities emerge · Economic
  conditions change

Không cần mô phỏng mọi công ty trong thành phố với độ chi tiết như công ty của người chơi. Những công ty bên ngoài có
thể sử dụng simulation đơn giản hơn.

## Part VIII — Game Balance & Failure Design

### 33. Core Balancing Factors

| Decision | Trade-off |
| --- | --- |
| Hire more Agents | Năng lực tăng / Chi phí tăng |
| Use Premium Models | Chất lượng / Chi phí |
| Parallel Execution | Tốc độ / Compute Cost |
| Increase Workload | Năng suất / Độ ổn định |
| Accept More Projects | Doanh thu / Rủi ro |
| Delegate More | Tự động hóa / Kiểm soát |
| Expand Office | Quy mô / Chi phí |
| Invest in R&D | Chi phí hiện tại / Lợi ích tương lai |

### 34. Failure Conditions

Không Game Over chỉ vì một Agent thất bại. Nhiều cấp độ thất bại: Task Failure · Agent Failure · Team Failure ·
Project Failure · Contract Failure · Financial Crisis · Reputation Crisis · Company Bankruptcy.

Cơ hội phục hồi: Reassign Tasks · Replace Agents · Hire Specialists · Renegotiate Contracts · Reduce Operating Costs ·
Secure Investment · Restructure Departments · Change Business Strategy.

Company Bankruptcy có thể là điều kiện kết thúc một lượt chơi trong chế độ Career, nhưng nên có tùy chọn Sandbox không
giới hạn.

### 35. Difficulty System

Casual Management · Standard Management · Advanced Management · Enterprise Management · Hardcore Business Simulation

Có thể điều chỉnh: Financial Pressure · Client Expectations · Project Complexity · Market Competition · Incident
Frequency · AI Execution Budget · Resource Availability · Recovery Opportunities.

Không nên làm giả chất lượng AI theo độ khó. Độ khó chỉ điều chỉnh các điều kiện quản lý và thử thách xung quanh
Runtime thật.

### 36. Save & Persistence System

Dữ liệu cần lưu: Player State · Company State · Organization Structure · Employee Data · Agent Configuration · Project
Data · Task Data · Mission Progress · Financial Records · World State · NPC State · Runtime Execution References · Event
History · Knowledge Base References.

Cần phân biệt: Game Save State · Runtime State · Execution Artifacts · Event History.

Game Save không thể thay thế Runtime State. Khi load game, phải đối chiếu các Execution ID để xác định task nào vẫn
đang chạy, đã kết thúc hay mất liên lạc.

## Part IX — Game Development Roadmap

### 37. Proposed Development Phases

- **P0 — Core Foundation** (First Priority): Player Controller · Third-Person Camera · Basic Office Environment ·
  Interaction System · Game Clock · Basic Company Data Model · Runtime Bridge Foundation
- **P1 — Company Simulation:** Organization Management · Employee System · Department System · Project Management ·
  Task Management · Basic Economy · NPC Simulation
- **P2 — Real AI Integration:** Agent Runtime · Agent Lifecycle · Subagent Orchestration · Background Tasks · Event
  Synchronization · Permission System · Artifact Management
- **P3 — Core Gameplay:** Free Management · Mission System · Dynamic Events · Client System · Business Development ·
  Financial Simulation
- **P4 — Open World:** City Environment · World Streaming · Vehicles · City NPCs · Business Districts · Exploration
  Activities
- **P5 — Advanced Simulation:** Advanced AI Behavior · Company Progression · Market Simulation · Competitor Simulation
  · Knowledge System · Advanced Economy
- **P6 — AAA Polish:** Photorealistic Graphics · Advanced Animation · Cinematic Presentation · Spatial Audio ·
  Performance Optimization · Accessibility · Quality Assurance

Đây là roadmap theo dependency logic, không phải cam kết tuần tự tuyệt đối. Đồ họa, animation và audio có thể phát
triển song song với gameplay.

### 38. Vertical Slice — First Playable Version

| Component | Target |
| --- | --- |
| Playable Character | 1 CEO |
| Camera | Dynamic Third-Person |
| Environment | 1 Office |
| Departments | 3 |
| Employees | 8–12 |
| Real AI Agents | 3–5 |
| Subagent | Có |
| Background Tasks | Có |
| Projects | 1 |
| Tasks | 5–10 |
| Clients | 1 |
| Missions | 3 |
| Economy | Basic |
| Management UI | Basic |
| Runtime | Local CLI |

**Vertical Slice Acceptance Criteria**

1. Người chơi có thể di chuyển tự do trong văn phòng 3D.
2. Camera chuyển đổi hợp lý giữa khám phá và tương tác.
3. Có thể tương tác với nhân viên.
4. Có thể tạo và cấu hình Agent.
5. Có thể tạo dự án và phân công task.
6. Agent thực thi công việc thực tế thông qua Runtime.
7. Subagent có thể được khởi tạo và theo dõi.
8. Background Task có thể chạy độc lập.
9. Game hiển thị chính xác trạng thái thực thi.
10. Có thể thu thập và xem kết quả thực tế.
11. Có thể review và bàn giao dự án.
12. Finance ghi nhận chi phí và doanh thu.
13. Save/Load không làm sai lệch trạng thái Runtime.

## Part X — Design Principles & Product Boundaries

### 39. Non-Negotiable Design Principles

1. **Real AI Execution** – AI task phải được thực thi thật.
2. **Simulation Independence** – Game vẫn hoạt động khi AI Runtime offline.
3. **Event-Driven Architecture** – Hoạt động được đồng bộ bằng events.
4. **Observable Agents** – Theo dõi được từng Agent và Subagent.
5. **Human-in-the-Loop** – Người chơi có quyền kiểm soát.
6. **Permission-Based Execution** – Agent chỉ được thực thi trong phạm vi quyền hạn.
7. **Persistent Company World** – Công ty có trạng thái lâu dài.
8. **Scalable Organization** – Hỗ trợ công ty từ nhỏ đến lớn.
9. **Open-World Freedom** – Không ép người chơi theo một tuyến nhiệm vụ.
10. **Meaningful Decisions** – Mỗi quyết định quản lý phải có tác động.
11. **Realistic Economics** – Chi phí và lợi nhuận phải có ý nghĩa.
12. **Performance First** – Không hy sinh hiệu năng để mô phỏng mọi thứ liên tục.

### 40. Những gì không nên đưa vào giai đoạn đầu

Multiplayer · PvP · Combat System · Weapons · Survival Mechanics · Fantasy Elements · Unrealistic Superpowers · Full
City Simulation · Hundreds of Real Agents · Autonomous Unlimited Agent Creation · Multiple Runtime Providers
Simultaneously

Những tính năng này không đóng góp trực tiếp vào Core Gameplay Foundation.

### 41. Tổng kết GDD v0.1 — AI IT Company Simulator

| Dimension | Decision |
| --- | --- |
| Genre | Company Management Simulator |
| Perspective | Third-Person |
| Camera | Dynamic Cinematic |
| World | Open World |
| Time | Real-Time |
| Management | Free + Mission |
| Control | Hybrid |
| Gameplay | Management + AI Orchestration |
| AI | Real + Simulated |
| Progression | Startup → Global Corporation |
| Runtime | Local CLI |
| Execution | Real AI Agents |
| Initial Scope | Vertical Slice |

### 42. Những quyết định sản phẩm còn chưa chốt

| Decision | Trạng thái |
| --- | --- |
| Gameplay Foundation | Locked |
| Camera & Perspective | Locked |
| World Scope | Locked |
| Real vs Simulation | Locked |
| Gameplay Systems | Defined |
| Vertical Slice Scope | Proposed |
| Game Engine | Open |
| Target Platform | Open |
| Art Direction | Open |
| Multiplayer | Open |
| Runtime Provider Strategy | Open |

### 43. Đề xuất bước phát triển tiếp theo

Chưa thiết kế chi tiết code architecture. Hoàn thiện 3 tài liệu theo thứ tự:

1. **Detailed Game Design Document (GDD)** — gameplay mechanics, game loops, player interaction, Agent behaviors,
   mission logic, economy, progression và game balancing.
2. **Visual & World Design Document** — phong cách đồ họa AAA photorealistic, character, animation, office, city,
   environment, lighting, camera và UI/UX.
3. **Technical Game Architecture** — Game Engine, Simulation Engine, Agent Runtime Bridge, persistence, event protocol,
   process management và security.

Lưu ý chiến lược: Open World AAA + Real AI Runtime là tổ hợp có phạm vi rất lớn. Nên xây dựng một văn phòng 3D hoàn
chỉnh với một dự án AI thực thi thật trước, sau đó mới mở rộng thành thành phố. Điều này giúp chứng minh gameplay cốt
lõi trước khi đầu tư lớn vào thế giới và đồ họa.

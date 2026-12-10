<!-- Source: the user's Master Product Goal v3.0, pasted on 2026-12-09. Kept as written; do not edit the text below. -->

Tôi sẽ nâng cấp **Master Product Goal v2.0 lên v3.0**, không chỉ bổ sung thêm modules mà nâng cấp cả định hướng sản phẩm, capability model và tiêu chuẩn kiến trúc.

Tôi muốn đưa sản phẩm đến một cấp độ cao hơn:

# **Agentic Development Operating System – Product Goal v3.0**

**Từ Desktop Coding Environment → Agentic Engineering Operating System → Autonomous AI Engineering Organization.**

Sản phẩm không đơn thuần là nơi quản lý các AI Agents. Nó phải là một hệ thống mà Developer có thể xây dựng, vận hành và quản trị một đội ngũ AI Engineering có khả năng thực hiện công việc đầu cuối.

Có 5 chuyển đổi quan trọng trong phiên bản này:

1. **Task-centric → Outcome-centric:** Không chỉ giao task, mà giao mục tiêu và quản lý kết quả cuối cùng.
2. **Agent Manager → Agent Organization:** Quản lý Agent theo vai trò, đội nhóm, cấp bậc, năng lực và trách nhiệm.
3. **Workflow Runner → Autonomous Execution System:** Agent có thể lập kế hoạch, thực thi, phối hợp, xử lý lỗi và tự xác minh.
4. **Desktop-only → Anywhere Operations:** Desktop, Bot, API và các giao diện tương lai cùng điều khiển một hệ thống.
5. **Agent Framework → Agentic Platform Ecosystem:** Cho phép xây dựng, tái sử dụng, mở rộng và chia sẻ các năng lực AI.

# MASTER PRODUCT GOAL v3.0

# AGENTIC DEVELOPMENT OPERATING SYSTEM

**Product Category:** AI-Native Engineering Operating System\
**Product Vision:** Autonomous AI Engineering Organization\
**Architecture:** Hybrid, Event-driven, Extensible Platform\
**Execution:** Local + Remote Background Execution\
**Orchestration:** Central Governance + Hierarchical Agent Delegation\
**Workflow:** Visual + Code-defined Hybrid Engine\
**Interface:** Desktop-first, Multi-channel Operations\
**Platform Strategy:** Extensible Agentic Ecosystem

---

# 1. PRODUCT DEFINITION

## 1.1 Product Vision

Transform the existing Desktop Terminal Desk Grid application into a comprehensive Agentic Development Operating System (ADOS).

The platform enables developers to operate an AI-powered engineering organization through a unified environment.

Instead of interacting with individual AI coding sessions, users can manage an entire ecosystem of:

- Projects and repositories.
- Engineering tasks and objectives.
- AI Agents and Agent Teams.
- Subagents and autonomous workers.
- Execution sessions and worktrees.
- Workflows and automation pipelines.
- Agentic frameworks and reusable capabilities.
- Local and remote execution infrastructure.
- Internal AI assistants and external Agent Bots.

The platform must enable AI Agents to work independently, collaboratively and continuously while maintaining centralized governance, visibility, security and human control.

## 1.2 Product Mission

Build an operating system where one developer can manage and operate an AI Engineering Organization.

The developer defines WHAT needs to be achieved and WHY.

The system determines HOW to organize, delegate, execute, verify and deliver the outcome within authorized boundaries.

## 1.3 Product North Star

**One Human. Multiple AI Engineering Teams. Unlimited Projects. Continuous Execution.**

The platform should progressively increase the amount of engineering work that can be completed autonomously without sacrificing quality, traceability, security or human control.

## 1.4 Core Product Principles

1. Outcome-driven rather than prompt-driven.
2. Human-directed, AI-executed.
3. Central governance, hierarchical autonomy.
4. Multi-project and multi-repository by design.
5. Local-first with hybrid remote execution.
6. Persistent execution independent of UI lifecycle.
7. Event-driven and fully observable.
8. Reusable and composable Agentic capabilities.
9. Secure by default.
10. Extensible without coupling core platform to specific AI providers.
11. Recoverable execution rather than fragile long-running sessions.
12. Every important operation must be auditable.

---

# 2. PRODUCT OPERATING MODEL

The platform operates through six interconnected layers.

## Layer 1 – Human Command

The user defines objectives, assigns work, sets priorities, configures policies and approves critical operations.

Interaction channels:

- Desktop UI.
- Internal Agent.
- Terminal Command Palette.
- Telegram Bot.
- Discord Bot.
- External API.
- Future mobile interface.

## Layer 2 – Intelligence

The platform interprets objectives, retrieves context, creates plans, selects appropriate Agents and determines execution strategies.

Components:

- Internal Agent.
- Planning Engine.
- Context Engine.
- Agent Selector.
- Task Decomposition Engine.
- Decision Engine.
- Evaluation Engine.

## Layer 3 – Organization

The platform organizes Agents into teams and manages their responsibilities.

Components:

- Agent Registry.
- Agent Organization.
- Team Manager.
- Agent Assignment.
- Delegation Manager.
- Capability Registry.
- Agent Lifecycle Manager.

## Layer 4 – Execution

The platform executes tasks through Agents, workflows and runtime sessions.

Components:

- Orchestrator.
- Workflow Engine.
- Session Manager.
- Runtime Adapters.
- Execution Dispatcher.
- Worktree Manager.
- Background Daemon.

## Layer 5 – Infrastructure

The platform manages execution environments.

Components:

- Local Host.
- Remote Hosts.
- Host Daemons.
- Resource Scheduler.
- Process Supervisor.
- Storage.
- Event Infrastructure.

## Layer 6 – Governance & Intelligence Feedback

The platform evaluates execution, monitors quality and improves operational efficiency.

Components:

- Permission Engine.
- Approval Engine.
- Audit System.
- Agent Evaluations.
- Execution Analytics.
- Cost Analytics.
- Quality Metrics.
- Learning and Memory Management.

---

# 3. PRODUCT EXPERIENCE ARCHITECTURE

The existing Terminal Desk Grid remains the foundation of the Desktop Application.

However, the application must evolve into a multi-view operating environment.

## 3.1 Desktop Navigation

The proposed primary navigation:

1. **Home / Command Center**
2. **Desk / Terminal Workspace**
3. **Tasks / Agent Board**
4. **Agents / Organization**
5. **Orchestrator / Operations**
6. **Workflows / Studio**
7. **Framework / Libraries**
8. **Internal Agent**
9. **Hosts / Infrastructure**
10. **Analytics / Observability**
11. **Settings / Governance**

Navigation must be modular and extensible.

Users should be able to customize their workspace, pin views, open multiple panels and switch between projects without losing execution context.

## 3.2 Home – Command Center

The Home screen is the global operational dashboard.

It should answer:

- What is happening now?
- Which Agents are working?
- Which tasks are blocked?
- Which workflows are running?
- Which executions require my approval?
- Which projects have active work?
- Are any Hosts unhealthy?
- What has been completed?
- What needs my attention?

Required widgets:

- Active Projects.
- Active Tasks.
- Running Agents.
- Running Workflows.
- Execution Queue.
- Pending Approvals.
- Failed Executions.
- Host Health.
- Recent Activities.
- Resource Consumption.
- Token Usage and Cost.
- Daily/Weekly Engineering Summary.

Provide customizable dashboards and operational notifications.

---

# 4. DESK – TERMINAL DEVELOPMENT ENVIRONMENT

Preserve the existing Desk Grid as the primary developer workspace.

Extend it to become an Agent-aware development environment.

## 4.1 Core Capabilities

- Multiple terminal panels.
- Flexible desk grid layout.
- Multiple projects.
- Multiple repositories.
- Multiple terminal sessions.
- Persistent workspace layouts.
- Session naming and grouping.
- Project context switching.
- Git operations.
- Worktree management.
- File explorer.
- Editor integration.
- Agent-to-terminal binding.
- Agent execution inspection.
- Session recovery.

## 4.2 Agent-aware Terminal

Each terminal session should expose:

- Associated Project.
- Repository.
- Worktree.
- Branch.
- Agent ID.
- Execution ID.
- Runtime Provider.
- Current Task.
- Session Status.
- Process Status.
- Token Usage.
- Execution Logs.

Users can jump from a terminal to its associated Task, Agent or Workflow.

## 4.3 Workspace Persistence

Support:

- Saved workspace layouts.
- Project-specific desk configurations.
- Multiple named workspaces.
- Restore previous sessions.
- Restore terminal arrangements.
- Reconnect to background executions.

---

# 5. TASK MANAGEMENT – JIRA-LIKE ENGINEERING BOARD

The Task Management system is the central work management layer.

It must provide a comprehensive task management experience comparable to Jira while being natively integrated with AI Agent execution.

## 5.1 Views

- Kanban Board.
- List View.
- Backlog.
- Timeline / Gantt.
- Calendar.
- Task Detail.
- Dependency Graph.
- My Work.
- Agent Work.
- Team Work.
- Global Project Overview.

## 5.2 Task Hierarchy

Support:

- Initiative.
- Epic.
- Story.
- Task.
- Subtask.
- Bug.
- Technical Debt.
- Research.
- Incident.
- Custom Issue Types.

Support configurable hierarchy and project-specific workflows.

## 5.3 Task Fields

- Task ID.
- Title.
- Description.
- Acceptance Criteria.
- Type.
- Priority.
- Status.
- Labels.
- Components.
- Project.
- Repository.
- Assignee.
- Reporter.
- Due Date.
- Dependencies.
- Parent Task.
- Sprint / Milestone.
- Estimate.
- Attachments.
- Comments.
- Activity History.

## 5.4 AI-native Task Management

A task can be assigned to:

- Human.
- Individual Agent.
- Agent Team.
- Orchestrator.
- Workflow.

The system must support:

- AI task generation.
- Task decomposition.
- Acceptance Criteria generation.
- Task estimation.
- Agent recommendation.
- Automatic assignment.
- Dependency detection.
- Execution progress synchronization.
- Automated completion reporting.
- Result verification.

## 5.5 Task State vs Execution State

Task status and Agent execution status must be independent.

Example:

A Task may be `IN_PROGRESS` while its Agent execution is `WAITING_FOR_APPROVAL`.

A Task may be `BLOCKED` while its Agent is `RUNNING` on an independent investigation.

The system must never blindly map one status to another.

---

# 6. AGENT ORGANIZATION – AI ENGINEERING TEAM

This is a major product capability.

Do not treat Agents merely as individual AI sessions.

Treat them as members of an AI Engineering Organization.

## 6.1 Agent Organization Structure

Support hierarchical organization:

- Organization.
- Department.
- Team.
- Team Lead.
- Main Agent.
- Specialist Agent.
- Subagent.
- Background Worker.

Example departments:

- Product & Business Analysis.
- Software Architecture.
- Frontend Engineering.
- Backend Engineering.
- Mobile Engineering.
- DevOps & Infrastructure.
- QA & Testing.
- Security.
- Research.
- Documentation.

These are configurable organizational concepts, not mandatory hardcoded roles.

## 6.2 Agent Definition

Each Agent Definition must include:

- Identity.
- Name.
- Description.
- Role.
- Responsibilities.
- Instructions.
- System Prompt.
- Model Configuration.
- Runtime Configuration.
- Skills.
- Rules.
- Tools.
- MCP Integrations.
- Memory Configuration.
- Permissions.
- Resource Budget.
- Delegation Policy.
- Output Contract.
- Evaluation Criteria.

## 6.3 Agent Instance

An Agent Definition describes what an Agent is.

An Agent Instance represents an actual running or available Agent.

Track:

- Agent Instance ID.
- Definition Version.
- Parent Agent.
- Team.
- Assigned Task.
- Execution.
- Runtime Session.
- Host.
- Worktree.
- Status.
- Current Activity.
- Resource Usage.
- Last Heartbeat.
- Output.
- Error State.

## 6.4 Agent Lifecycle

Support:

- Draft.
- Configured.
- Available.
- Assigned.
- Starting.
- Running.
- Waiting.
- Delegating.
- Paused.
- Completed.
- Failed.
- Cancelled.
- Terminated.

The system must distinguish Agent availability from Agent execution status.

## 6.5 Agent Board

Provide an operational Agent Board where users can:

- See all Agents.
- Group by team, role or project.
- See active assignments.
- Inspect current work.
- Monitor Agent health.
- View Parent/Child relationships.
- Inspect delegation trees.
- Pause, resume or terminate authorized executions.
- Reassign tasks.
- Open associated terminal sessions.
- Inspect Agent output and logs.

## 6.6 Agent Capability Matching

The Orchestrator should select Agents based on:

- Required skills.
- Supported runtimes.
- Project context.
- Tool availability.
- Permission scope.
- Previous evaluation results.
- Resource availability.
- Cost constraints.
- User preferences.

Do not select Agents based only on their names or descriptions.

---

# 7. AGENTIC ORCHESTRATION – CENTRAL OPERATING ENGINE

The Orchestrator is responsible for coordinating the entire Agentic Organization.

## 7.1 Orchestration Modes

Support:

1. Single Agent Execution.
2. Sequential Agent Execution.
3. Parallel Agent Execution.
4. Hierarchical Delegation.
5. Collaborative Execution.
6. Workflow-driven Execution.
7. Event-driven Execution.
8. Scheduled Execution.
9. Human-in-the-loop Execution.
10. Autonomous Execution within approved policies.

## 7.2 Central Orchestrator Responsibilities

- Objective interpretation.
- Task planning.
- Task decomposition.
- Agent selection.
- Agent assignment.
- Delegation governance.
- Dependency management.
- Execution placement.
- Resource scheduling.
- Approval management.
- Progress monitoring.
- Result aggregation.
- Verification.
- Recovery.
- Final reporting.

## 7.3 Agent-to-Agent Delegation

Agents can delegate work within authorized boundaries.

Every delegation must contain:

- Parent Agent.
- Child Agent.
- Delegation ID.
- Task Scope.
- Input Context.
- Allowed Capabilities.
- Permissions.
- Resource Budget.
- Deadline.
- Completion Criteria.
- Output Contract.

The Orchestrator must maintain global visibility of all delegation relationships.

## 7.4 Multi-session Orchestration

Support multiple simultaneous sessions across:

- Multiple Projects.
- Multiple Repositories.
- Multiple Agents.
- Multiple Worktrees.
- Multiple Hosts.
- Multiple Runtime Providers.
- Multiple Workflows.

Each execution must have an independent lifecycle.

## 7.5 Worktree Orchestration

Worktree management must support:

- Automatic provisioning.
- Branch creation.
- Agent-to-worktree binding.
- Parallel work isolation.
- Conflict detection.
- Change inspection.
- Commit management.
- Merge preparation.
- Cleanup policies.

Git operations with destructive consequences require appropriate authorization.

## 7.6 Execution Control Center

Provide a global operations view displaying:

- All active executions.
- Agent hierarchy.
- Execution dependencies.
- Execution queues.
- Host assignments.
- Workflow relationships.
- Running processes.
- Blocked tasks.
- Errors.
- Approval checkpoints.

Users must be able to navigate from global execution to individual Agent, Session, Workflow and Task details.

---

# 8. WORKFLOW STUDIO – VISUAL & CODE-BASED WORKFLOW ENGINE

Workflow is a first-class platform capability.

## 8.1 Workflow Authoring

Support:

- Visual Node-based Designer.
- Code-defined Workflows.
- YAML/JSON configuration where appropriate.
- Workflow Templates.
- Workflow Libraries.
- Workflow Versioning.
- Reusable Subworkflows.

All authoring methods must use a shared canonical workflow contract.

## 8.2 Workflow Node Categories

### Control Nodes

- Start.
- End.
- Condition.
- Switch.
- Loop.
- Parallel.
- Join.
- Wait.
- Retry.
- Checkpoint.

### Agent Nodes

- Invoke Agent.
- Spawn Subagent.
- Delegate Task.
- Agent Group.
- Agent Handoff.
- Agent Review.

### Engineering Nodes

- Git Operation.
- Code Execution.
- File Operation.
- Test Execution.
- Build.
- Deployment.
- API Request.

### Integration Nodes

- MCP Tool.
- External API.
- Webhook.
- Notification.
- Approval.
- Schedule.
- Event Trigger.

## 8.3 Workflow Execution Engine

Support:

- Sequential.
- Parallel.
- Conditional.
- Branching.
- Looping.
- Retry.
- Timeout.
- Cancellation.
- Compensation.
- Checkpoint.
- Resume.

Execution semantics must be explicit and deterministic where applicable.

## 8.4 Workflow Runtime View – 2D Visualization

Provide a dedicated 2D runtime canvas to observe an actual Workflow execution.

The canvas must visualize:

- Workflow Nodes.
- Connections.
- Execution Order.
- Active Nodes.
- Completed Nodes.
- Failed Nodes.
- Waiting Nodes.
- Skipped Nodes.
- Agent Assignments.
- Subagent Delegation.
- Node Inputs.
- Node Outputs.
- Execution Duration.
- Retry Count.
- Errors.
- Logs.
- Resource Usage.

Users must be able to:

- Zoom.
- Pan.
- Select Nodes.
- Inspect Node Details.
- Follow execution paths.
- View live events.
- Navigate execution history.
- Compare executions.
- Inspect failures.
- Trigger authorized retry or resume actions.

Runtime visualization must be based on actual execution events, not simulated UI animation.

## 8.5 Workflow Debugging

Support:

- Execution Trace.
- Node-level Input/Output.
- Failure Inspection.
- Retry Inspection.
- Checkpoint Inspection.
- Execution Replay.
- Historical Comparison.

Replay must not repeat real-world side effects unless explicitly authorized.

---

# 9. INTERNAL AGENT – PLATFORM INTELLIGENCE

The Internal Agent is the primary natural-language interface to the entire application.

It is not just a chatbot.

It acts as an intelligent operations assistant that understands platform state and can initiate authorized actions.

## 9.1 Application Understanding

The Internal Agent should understand:

- Application architecture.
- Projects.
- Repositories.
- Tasks.
- Agents.
- Agent Teams.
- Workflows.
- Executions.
- Hosts.
- Sessions.
- Framework Assets.
- System Configuration.
- Historical Activity.
- Operational Metrics.

Use structured context retrieval and permission-aware access rather than relying solely on a large static prompt.

## 9.2 Internal Agent Capabilities

### Ask

- Explain application functionality.
- Explain architecture.
- Search tasks and projects.
- Inspect Agent status.
- Explain execution failures.
- Find workflow definitions.
- Summarize recent activities.

### Analyze

- Analyze task requirements.
- Identify missing acceptance criteria.
- Analyze dependencies.
- Evaluate Agent performance.
- Investigate execution errors.
- Identify bottlenecks.

### Create

- Create tasks.
- Create Agents.
- Create Workflows.
- Create execution plans.
- Generate Agent configurations.
- Generate reusable Skills and Rules.

### Operate

- Assign tasks.
- Start Agents.
- Trigger Workflows.
- Delegate work.
- Monitor execution.
- Request approvals.
- Stop or cancel authorized executions.

### Report

- Summarize task progress.
- Generate engineering reports.
- Explain completed work.
- Report failures.
- Summarize Agent activities.
- Report resource consumption.

## 9.3 Internal Agent Interaction

Example:

User:

"Implement authentication for Project A."

Internal Agent:

1. Understands Project A.
2. Inspects project context.
3. Identifies requirements.
4. Creates an implementation plan.
5. Creates or updates Tasks.
6. Selects suitable Agents.
7. Requests approval if required.
8. Assigns execution.
9. Monitors progress.
10. Reports final results.

The user must be able to inspect the generated plan before approving high-impact execution.

---

# 10. AGENT BOTS – ANYWHERE OPERATIONS

The platform must support remote interaction through external Bots.

Initial integrations:

- Telegram.
- Discord.

Future integrations:

- Slack.
- Other messaging platforms.
- Mobile application.
- External API clients.

## 10.1 Bot Capabilities

Users can:

- Submit tasks.
- Assign tasks.
- Ask Internal Agent questions.
- Start Workflows.
- Inspect Agent status.
- Monitor executions.
- Receive notifications.
- Review results.
- Approve authorized operations.
- Stop executions.

## 10.2 Remote Interaction Principles

All Bots are interaction adapters.

They must not implement independent orchestration logic.

All requests must pass through:

Bot Gateway → Authentication → Application API → Task Engine → Orchestrator.

## 10.3 Remote Security

- User Authentication.
- Channel Authorization.
- Project Access Control.
- Command Permissions.
- Approval Policies.
- Audit Logs.
- Sensitive Information Filtering.
- Rate Limiting.

High-risk operations must not be executed solely because a message was received from a Bot.

---

# 11. AGENTIC FRAMEWORK – EXTENSIBLE ECOSYSTEM

The Framework is the foundation for reusable AI Engineering capabilities.

## 11.1 Framework Components

### Agents

Agent definitions, templates, roles and configurations.

### Skills

Reusable operational capabilities and specialized instructions.

### Rules

Engineering standards, policies and execution constraints.

### Workflows

Reusable orchestration and automation definitions.

### Hooks

Lifecycle-triggered automation.

### Tools

Native and external tools.

### MCP

MCP server definitions and integrations.

### Hosts

Execution environment adapters.

### Runtimes

CLI and API execution adapters.

### Providers

AI model provider integrations.

### Libraries

Reusable collections of Agents, Skills, Rules, Workflows and Tools.

### Templates

Preconfigured engineering setups.

### Evaluations

Agent and Workflow quality evaluation suites.

## 11.2 Framework Manager

Provide a centralized interface to:

- Browse.
- Search.
- Create.
- Edit.
- Validate.
- Package.
- Install.
- Configure.
- Enable.
- Disable.
- Update.
- Version.
- Uninstall.

## 11.3 Extension SDK

Third-party and custom developers must be able to create extensions using documented contracts.

Every extension must declare:

- Identity.
- Version.
- Compatibility.
- Dependencies.
- Required Capabilities.
- Permissions.
- Configuration.
- Entry Points.
- Lifecycle.
- Integrity Metadata.

Support signed packages, trusted publishers, compatibility validation and permission isolation.

## 11.4 Agentic Resource Composition

Agents should be composable from reusable resources.

Example:

Agent Definition =\
Base Instructions + Role + Skills + Rules + Tools + MCP + Runtime + Memory + Permission Policy.

The resolved configuration must be versioned and traceable for every execution.

---

# 12. HYBRID EXECUTION INFRASTRUCTURE

## 12.1 Execution Architecture

Confirmed decision: Hybrid.

Support:

- Local Execution Host.
- Remote Execution Host.
- Multiple Hosts.
- Multiple Sessions.
- Multiple Runtime Providers.

## 12.2 Background Daemon

The Background Daemon is the persistent execution supervisor.

Responsibilities:

- Process Management.
- Session Management.
- Execution Queue.
- Runtime Lifecycle.
- Event Persistence.
- Host Communication.
- Recovery.
- Notifications.
- Resource Monitoring.
- IPC.

Desktop and Daemon must have independent lifecycles.

## 12.3 Remote Host

Each Remote Host must support:

- Secure Registration.
- Authentication.
- Heartbeat.
- Capability Discovery.
- Resource Monitoring.
- Execution Dispatch.
- Process Supervision.
- Artifact Transfer.
- Event Relay.
- Recovery.

## 12.4 Execution Placement

The Orchestrator selects execution targets based on:

- Project Availability.
- Repository Access.
- Runtime Compatibility.
- Required Capabilities.
- Resource Availability.
- Security Policy.
- Network Requirements.
- Cost Constraints.
- User Preferences.

## 12.5 Execution Reliability

Support:

- Durable Execution State.
- Desired/Observed State Reconciliation.
- Idempotent Dispatch.
- Duplicate Execution Prevention.
- Retry Policy.
- Checkpoint.
- Recovery.
- Graceful Shutdown.
- Process Isolation.
- Resource Quotas.

Do not assume that an AI model conversation itself is resumable after process failure. Recovery must distinguish process recovery, session reconstruction and task-level re-execution.

---

# 13. DATA, EVENTS AND OBSERVABILITY

## 13.1 Core Domains

- Workspace.
- Project.
- Repository.
- Task.
- Agent Definition.
- Agent Instance.
- Team.
- Delegation.
- Execution.
- Execution Attempt.
- Runtime Session.
- Host.
- Daemon.
- Worktree.
- Workflow Definition.
- Workflow Execution.
- Node Execution.
- Framework Asset.
- Extension.
- Permission.
- Approval.
- Artifact.
- Event.
- Audit Record.

## 13.2 Event-driven Architecture

Every important lifecycle transition must generate a structured event.

Examples:

- task.created
- task.assigned
- task.started
- agent.spawned
- agent.delegated
- execution.dispatched
- execution.started
- execution.output
- execution.waiting
- execution.failed
- execution.completed
- workflow\.node.started
- workflow\.node.completed
- host.connected
- host.disconnected
- approval.requested
- approval.granted

Events must include identifiers, timestamps, correlation context, causation context and schema versions.

## 13.3 Observability

Provide:

- Live Logs.
- Structured Events.
- Distributed Traces.
- Execution Timeline.
- Agent Activity.
- Workflow Runtime.
- Host Metrics.
- Daemon Health.
- Resource Usage.
- Token Usage.
- Cost Analytics.
- Error Analytics.
- Audit Logs.

All views must support navigation across Task → Agent → Execution → Session → Host → Workflow.

---

# 14. SECURITY, GOVERNANCE AND HUMAN CONTROL

Security is a platform-level capability.

## 14.1 Permission Model

Implement capability-based permissions.

Control access to:

- Projects.
- Repositories.
- Files.
- Shell.
- Git.
- Network.
- Tools.
- MCP.
- Secrets.
- Hosts.
- Extensions.
- Deployment.
- External Integrations.

## 14.2 Approval Model

Define configurable approval policies by risk.

Examples:

- Read-only inspection: autonomous.
- Local code changes: authorized Agent execution.
- Dependency installation: policy-based approval.
- Destructive Git operations: explicit authorization.
- Production deployment: mandatory approval.
- Secrets and external data access: restricted authorization.

## 14.3 Governance Modes

Support:

1. Manual Mode.
2. Assisted Mode.
3. Supervised Autonomous Mode.
4. Policy-controlled Autonomous Mode.

Users can define different autonomy levels for different projects, Agents, tools and operations.

## 14.4 Auditability

Every sensitive action must record:

- Actor.
- Agent.
- Task.
- Execution.
- Host.
- Operation.
- Permission Context.
- Approval.
- Timestamp.
- Outcome.

---

# 15. AUTONOMOUS ENGINEERING CAPABILITIES

This is the long-term differentiation of the platform.

The system should progressively support complete engineering objectives.

Example objective:

"Build a new customer management feature."

The platform should be able to:

1. Understand the objective.
2. Inspect the project.
3. Identify existing architecture.
4. Generate requirements.
5. Create tasks.
6. Design an implementation plan.
7. Select an Agent Team.
8. Provision Worktrees.
9. Execute tasks in parallel.
10. Delegate specialized work.
11. Run tests.
12. Review code.
13. Detect failures.
14. Request human approval where necessary.
15. Prepare Git changes.
16. Generate delivery documentation.
17. Report the final outcome.

## 15.1 Autonomous Quality Gates

Autonomous completion must not mean simply that the Agent says it has finished.

The system must verify configured completion criteria.

Possible verification:

- Acceptance Criteria.
- Typecheck.
- Lint.
- Unit Tests.
- Integration Tests.
- Build.
- Security Checks.
- Git Diff Review.
- Artifact Validation.
- Human Review.

## 15.2 Continuous Improvement

The platform should collect evaluation data to improve:

- Agent Selection.
- Workflow Efficiency.
- Prompt and Skill Quality.
- Execution Reliability.
- Cost Efficiency.
- Task Decomposition.
- Engineering Quality.

Changes to shared Agent resources or governance rules must follow controlled versioning and approval.

---

# 16. NON-FUNCTIONAL REQUIREMENTS

## Reliability

- Desktop crash must not automatically terminate background execution.
- Daemon restart must reconcile execution state.
- Event persistence must prevent silent state loss.
- Failed Hosts must be detectable.
- Duplicate execution must be controlled.

## Performance

- UI must remain responsive during large-scale execution.
- Logs and events must support streaming.
- Agent and Task Boards must support pagination and filtering.
- Workflow canvases must support large graphs.
- Resource-intensive operations must run outside the UI thread.

## Scalability

The architecture should progressively support:

- Multiple Projects.
- Hundreds of Agent Definitions.
- Multiple concurrent Agent Instances.
- Multiple Runtime Sessions.
- Multiple Hosts.
- Large Workflow Graphs.
- High-volume Event Streams.

These are architectural design targets, not initial release commitments. Concrete throughput and concurrency targets must be established through performance testing.

## Maintainability

- Modular architecture.
- Versioned contracts.
- Explicit module boundaries.
- Testable components.
- Provider-independent interfaces.
- Extension compatibility.
- Backward-compatible migrations where possible.

## Portability

Preserve cross-platform Desktop support where feasible.

Support platform-specific Host Service Adapters for Windows, macOS and Linux.

---

# 17. PRODUCT ROADMAP

## P0 – Platform Foundation

Establish core domain contracts, persistence, event protocol, IPC, security and runtime abstraction.

## P1 – Persistent Agent Runtime

Implement Background Daemon, Process Supervisor, Local Host, Session Manager, Runtime Adapter and Recovery.

**Milestone:** Agent continues execution after Desktop closes.

## P2 – Agent Operations Center

Implement Agent Board, Task Management, Agent Registry, Agent Center, Terminal Integration and Worktree Management.

**Milestone:** Developer can manage real Agents and tasks.

## P3 – Multi-Agent Organization

Implement Central Orchestrator, Agent Teams, Hierarchical Delegation, Parallel Execution, Dependency Graph and Multi-session Management.

**Milestone:** Multiple Agents can collaborate on engineering objectives.

## P4 – Workflow Studio

Implement Workflow Schema, Code-defined Workflow, Visual Designer, Execution Engine, Runtime Canvas and Debugging.

**Milestone:** Design and inspect complete workflow executions.

## P5 – Remote Execution Infrastructure

Implement Remote Host Daemon, Secure Transport, Host Registry, Capability Discovery, Resource Scheduling and Artifact Transfer.

**Milestone:** Multiple Hosts execute work through one Control Plane.

## P6 – Extensible Agentic Framework

Implement Extension SDK, Libraries, Skills, Rules, Hooks, Tools, MCP, Runtime and Provider Plugins.

**Milestone:** Custom capabilities can be installed and reused.

## P7 – Internal Agent & Anywhere Operations

Implement Application Intelligence, Natural Language Operations, Telegram, Discord, External API and Remote Approval.

**Milestone:** Manage the engineering organization from anywhere.

## P8 – Autonomous Engineering Organization

Implement Advanced Planning, Agent Evaluation, Quality Gates, Autonomous Recovery, Performance Optimization and Continuous Improvement.

**Milestone:** Complete engineering objectives with minimal human intervention within defined policies.

---

# 18. PRODUCT SUCCESS METRICS

Measure product success through actual engineering outcomes.

### Operational Metrics

- Active Projects.
- Active Agents.
- Concurrent Executions.
- Tasks Completed.
- Workflow Success Rate.
- Execution Recovery Rate.
- Host Availability.
- Average Execution Duration.

### Engineering Quality Metrics

- Acceptance Criteria Pass Rate.
- Test Pass Rate.
- Defect Rate.
- Rework Rate.
- Review Findings.
- Delivery Quality.

### Autonomy Metrics

- Percentage of tasks completed without intervention.
- Human Approval Frequency.
- Successful Agent Delegation Rate.
- Autonomous Recovery Rate.
- Agent-to-Agent Collaboration Success.

### Efficiency Metrics

- Cost per Completed Task.
- Token Usage.
- Execution Resource Consumption.
- Time Saved.
- Agent Utilization.
- Parallel Execution Efficiency.

Metrics must be interpreted with quality and task complexity, not optimized in isolation.

---

# 19. PRODUCT BOUNDARIES

The product is an Agentic Development Operating System, not:

- Merely a terminal emulator.
- Merely an AI chat interface.
- Merely a Kanban application.
- Merely an Agent launcher.
- Merely a visual workflow builder.
- Merely a collection of CLI integrations.
- A replacement for Git hosting or existing engineering platforms.

The platform integrates these capabilities into one unified operational environment.

Initial focus remains individual developers and personal AI Engineering Organizations, with architecture designed to support future teams and shared environments.

---

# 20. INITIAL IMPLEMENTATION STRATEGY

Before implementation, perform repository discovery and establish the actual technical baseline.

The existing Desktop application must be treated as an existing product, not discarded automatically.

Required discovery:

1. Inspect existing architecture and technology stack.
2. Inspect Terminal Desk Grid implementation.
3. Inspect current process and IPC architecture.
4. Inspect existing CLI/Agent integrations.
5. Inspect existing persistence and session management.
6. Inspect current project and repository integration.
7. Identify reusable components.
8. Identify architectural gaps.
9. Map existing capabilities against this Product Goal.
10. Define target architecture and migration strategy.
11. Define P0 component boundaries.
12. Define contracts, events and state machines.
13. Define security and recovery requirements.
14. Define test strategy and P0 acceptance criteria.

### Implementation Governance

- Follow the repository's Engineering Standard and governance instructions.
- Preserve existing functionality unless a change is approved.
- Do not introduce unnecessary dependencies.
- Do not over-engineer future distributed capabilities into the initial implementation.
- Keep architectural contracts extensible.
- Implement in independently verifiable phases.
- Do not automatically proceed from planning to implementation.
- Require human/Architect approval at defined gates.

**Initial execution mode: PLAN-ONLY.**

Deliver a Discovery Report, Architecture Proposal, Gap Analysis, P0 Technical Specification and Implementation Plan.

Stop for human/Architect review before modifying source code.

---

# FINAL PRODUCT DEFINITION

The Agentic Development Operating System is a unified platform that enables a human developer to create, organize, command, orchestrate, observe and continuously improve an autonomous AI Engineering Organization.

It combines the development environment, task management, multi-agent organization, orchestration, workflow execution, hybrid infrastructure, internal intelligence, remote operations and extensible Agentic Framework into one coherent operating system.

**The ultimate goal is not to help developers run more AI Agents.**

**The ultimate goal is to enable developers to operate an entire AI Engineering Organization through one unified system.**

## **Những điểm tôi muốn bạn chú ý khi chốt v3.0**

Tôi đã nâng Goal theo hướng sản phẩm dài hạn, nhưng có 3 quyết định chiến lược cần giữ rõ:

| Quyết định        | Định hướng                                           |
| ----------------- | ---------------------------------------------------- |
| Product identity  | Agentic Development OS, không phải Agent Manager     |
| Core value        | Outcome-driven autonomous engineering                |
| Initial execution | Single-user, local-first; kiến trúc sẵn sàng mở rộng |

### **Kiến trúc sản phẩm sau nâng cấp**

## **Agentic Development OS**

**Experience**

Desk · Board · Agent View · Workflow Studio · Internal Agent · Bots

**Intelligence**

Planning · Reasoning · Context · Agent Selection · Evaluation

**Organization**

Agents · Teams · Delegation · Roles · Responsibilities

**Execution**

Orchestration · Workflows · Sessions · Worktrees · Runtime

**Infrastructure & Governance**

Daemon · Local/Remote Hosts · Events · Persistence · Security · Observability · Extensions

**Khuyến nghị:** Chốt v3.0 làm Master Product Goal, nhưng không implement toàn bộ Goal cùng lúc. Bước tiếp theo nên là thiết kế **P0 Technical Architecture v2** thật sâu, đặc biệt là Desktop–Daemon–Agent Runtime–Session–Execution–Event Protocol. Đây là nền móng quyết định toàn bộ khả năng phát triển các phase còn lại.

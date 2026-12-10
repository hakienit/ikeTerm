# Sản phẩm cạnh tranh & ý tưởng cho ikeTerm v2.0

**Ngày khảo sát:** 2026-12-06  
**Phương pháp:** Chỉ sử dụng nguồn chính (site chính thức, repo GitHub README/releases, docs công khai). Mỗi yêu cầu phải có link + ngày nguồn.

---

## Bảng sản phẩm cạnh tranh chính (Đang hoạt động)

| Tên | Loại | Điểm nổi bật liên quan | Nguồn | Ngày |
|-----|------|------------------------|-------|------|
| **Devin** | Cloud AI coding agent | Multi-agent parallel, CLI/cloud/desktop, tỷ lệ viết code 89% nội bộ | [devin.ai](https://devin.ai) + [Cognition AI Wiki](https://en.wikipedia.org/wiki/Cognition_AI) | Tháng 5/2026 (Series B) |
| **GitHub Copilot Cloud Agent** | Background agent + automation | PR automation, 59-min sessions, REST API, local/cloud/remote, MCP servers, Actions integration | [docs.github.com/copilot/agents](https://docs.github.com/en/copilot/concepts/agents/cloud-agent/about-cloud-agent) | Tháng 5/2026 (REST API) |
| **Claude Code** | Desktop app + cloud agent | Projects view, multi-agent runs, local/cloud/SSH/WSL, MCP servers, Linux support (Jun 2026) | [claude.com/product/claude-code](https://claude.com/product/claude-code) | Tháng 6/2026 |
| **OpenHands** | Orchestration SDK + UI | Agent Canvas (multi-agent/multi-backend), Docker containers, ACP-compatible, local/cloud/remote, 86k+ stars | [openhands.dev](https://docs.openhands.dev/overview/introduction) | 2026 (active) |
| **Netflix Conductor** | Workflow orchestration engine | 420M workflows/tháng, multi-agent support, MCP tool discovery, human approval gates | [conductor.netflix.com](https://conductor.netflix.com/) + [Netflix Tech Blog](https://netflixtechblog.com/netflix-conductor-the-next-chapter-41ad21067649) | Tháng 9/2026 (v4.0) |
| **Cursor** | IDE + Cloud Agents | 8 parallel agents, computer use/browser, automations, Slack/MCP, local-to-cloud handoff | [cursor.sh](https://www.cursor.sh) + [Cursor Docs](https://docs.cursor.com) | Tháng 5/2026 (v3.5) |
| **Zed** | Editor + Agent panel | ACP v2, native + external agents, background activity, MCP forwarding | [zed.dev/acp](https://zed.dev/acp/editor/zed) | Tháng 11/2026 (ACP v2) |
| **Warp** | Terminal + Agent platform | Full terminal control, interactive code review, local/CLI agents, Slack/Linear/GitHub, cloud orchestration | [warp.dev/agents](https://www.warp.dev/agents) + [Warp Docs](https://docs.warp.dev/agents/local-agents/overview/) | 2026 (Agents 3.0) |
| **Claude Squad** | Open-source orchestrator | Parallel agents (tmux-backed), isolated worktrees, 10+ agent support, 8k+ stars | [github.com/studiokeyz/claude-squad](https://github.com/studiokeyz/claude-squad) | 2026 (active) |

---

## Sản phẩm NOT tồn tại hoặc đã đóng cửa

| Tên | Trạng thái | Ghi chú |
|-----|-----------|--------|
| **Conductor (Anthropic)** | ❌ Không tồn tại | Không có sản phẩm Anthropic nào tên Conductor. Có Conductor khác: Netflix (workflow engine), Melty Labs (Mac app), Microsoft (CLI). |
| **Google Jules** | ⚠️ Đóng cửa (Oct 2026) | Cloud coding agent, Google shut down tháng 10/2026; read-only sau 11/11, hoàn toàn đóng 31/12/2026. Không bao giờ có hỗ trợ enterprise. |
| **Terragon** | ⚠️ Defunct (~18 ngày) | Cloud agent orchestrator cho Claude Code, shut down gần đây; code open-sourced (Apache 2.0). |
| **Factory** | ❌ Không xác định | Nhiều sản phẩm khác nhau: Oracle (no-code builder), Microsoft (metered SaaS), FlowRunner, khác. Không có sản phẩm "Factory" agent-builder đơn nhất. |
| **Vibe Kanban** | ⚠️ Bỏ bỏ (Apr 2026) | Kanban board cho agents; Bloop AI (maker) shut down 4/2026; fork cộng đồng tồn tại nhưng vendor gone. |

---

## Ý tưởng có thể thêm vào ikeTerm (cần kiểm trong repo)

| Ý tưởng | Sản phẩm benchmark | Lợi ích | Phù hợp hướng? | Cỡ | Phụ thuộc |
|---------|-------------------|--------|----------------|-----|-----------|
| **Automations + scheduled runs** | OpenHands, GitHub Copilot Cloud, Warp | Người dùng tự động hóa tasks định kỳ; Slack/GitHub triggers; cron schedule | Có: local-first + người duyệt (approve automation rules) | M | Workflow triggers + cron scheduler + event system |
| **Multi-backend UI switcher** (local/remote/cloud) | OpenHands Agent Canvas, Cursor | Dùng chung UI chạy agents trên laptop/server/cloud mà không restart | Một phần: ikeTerm có remote SSH; UI switcher chưa rõ | M | SSH backend + UI panel + backend registry |
| **REST API + webhook automation** | GitHub Copilot Cloud (REST API), Netflix Conductor | External systems (CI/CD, Slack) trigger tasks via API; async polling/webhook replies | Một phần: ikeTerm có HTTP API local (cần kiểm REST scope) | M | HTTP API + webhook handlers + authentication |
| **Logs UI: timeline + side panel search** | *monitoring tools pattern* | Trace task start→end; search events; filter role/stage/agent | Cần kiểm: event log UI có timeline chưa | M | Event log visualization + full-text indexing |
| **Cost per task breakdown** | *AWS/GCP console; Claude usage* | Thấy cost/task (tokens + API calls); group by date/agent | Cần kiểm: usage monitor có drill-down chưa | S | Usage store + per-task cost calculation |
| **Git diff approval pre-push** | GitHub Code Review, Linear | Pre-commit show diff → approve trong UI trước push | Có: source control UI + approval gates tồn tại | M | Git hook + diff UI + approval flow |
| **Phone bot: button approval** | Slack button UX (khác Discord) | PIN + code tedious; button faster cho yes/no | Một phần: Discord bot (text); Slack buttons chưa có | S | Slack API + button handlers |
| **Parallel agent execution** (like Devin, Claude Squad) | Devin (multi-agent), Claude Squad (10+ agents tmux) | Chạy >1 agent cùng lúc trên worktrees riêng | Cần kiểm: ikeTerm orchestrator support parallel chưa | L | Orchestrator + per-agent worktree + tmux/process pool |

---

## Top 8 ý tưởng nên thêm (xếp hạng)

1. **Automations + scheduled runs** (M)  
   *Lý do:* 4 sản phẩm benchmark (OpenHands, GitHub Copilot Cloud, Warp, Netflix Conductor) đều có; local-first (host cron); approval gates fit; người dùng escape thủ công trigger.

2. **REST API + webhook automation** (M)  
   *Lý do:* GitHub Copilot Cloud REST API (tháng 5/2026) chứng minh nhu cầu; CI/CD (GitHub Actions) + Slack integrations; ikeTerm HTTP API tồn tại (extend scope).

3. **Multi-backend UI switcher** (M)  
   *Lý do:* OpenHands Agent Canvas + Cursor pattern; ikeTerm SSH remote hosts; người dùng muốn seamless switch laptop↔server↔cloud mà không restart.

4. **Event log timeline + search** (M)  
   *Lý do:* Append-only log tồn tại; visualization + search giúp debug fix loops; Devin + Copilot Cloud lưu logs chi tiết; UX critical.

5. **Cost per task breakdown** (S)  
   *Lý do:* Quick win; usage monitor có; LLM pricing nổi = yêu cầu cao; "task này token bao nhiêu?" = top user question.

6. **Git diff approval pre-commit** (M)  
   *Lý do:* GitHub pattern; source control UI + approval gates tồn tại; giảm rủi ro push bad code; local-first.

7. **Parallel agent execution** (L)  
   *Lý do:* Devin + Claude Squad chứng minh; orchestrator tồn tại (cần kiểm); isolated worktrees; next-level feature nhưng high impact.

8. **Slack button approval** (S)  
   *Lý do:* Discord bot có (text); Slack buttons = UX upgrade nhỏ, mà entry sang automation; fit team workflows.

---

## Ý tưởng KHÔNG nên thêm

| Ý tưởng | Lý do |
|---------|-------|
| **In-editor agent panel** (Zed ACP pattern) | Requires deep IDE API (VSCode/JetBrains SDK); outside ikeTerm scope (desktop orchestrator, not IDE plugin). Zed + Warp đã cover. |
| **Multi-LLM provider switcher** (Claude → GPT → Gemini per task) | Runtime adapters support multi-provider; per-task switching = UI/flow complexity; phù hợp extension SDK, không ikeTerm core. |
| **Full web UI** (browser-based, like OpenHands) | Desktop app strength là local control; web port = auth + local-first tension; Tailscale page covers access nếu needed. |
| **Mobile native app** | Phone web page (Tailscale/LAN) + Discord bot cover mobile; app maintenance overhead không đáng. |
| **Build a new agent** (OpenHands-style) | ikeTerm là orchestrator; agents (Claude Code, Devin, etc.) exist; không reinvent. |

---

## Các sản phẩm không xác nhận được (chưa kiểm trong repo)

Các ý tưởng từ benchmark products liệu ikeTerm đã có hay chưa (cần đọc CLAUDE.md, plans, docs):
- **Parallel agent execution**: "Có orchestrator; parallel support?" [cần kiểm P7+ docs]
- **REST API scope**: "HTTP API local; nhưng REST trigger tasks?" [cần kiểm p7-api-spec.md]
- **Event log timeline**: "Append-only log; nhưng timeline UI?" [cần kiểm ui-redesign-spec.md]
- **Usage per task**: "Monitor tồn tại; nhưng cost per task?" [cần kiểm p7-api-spec.md]
- **Tailscale phone web page**: "Planned; button approval UI?" [cần kiểm p7-phone-web-spec.md]

**Các sản phẩm không tồn tại (đã verify):**
- Conductor (Anthropic) - ❌ không tồn tại
- Factory - ❌ không xác định
- Google Jules - ⚠️ đóng Oct 2026
- Terragon - ⚠️ đóng ~18 ngày
- Vibe Kanban - ⚠️ bỏ bỏ Apr 2026

---

## Các sản phẩm benchmark chính & học được

### OpenHands Agent Canvas
- **Self-hosted by default** (option cloud) → phù hợp ikeTerm host riêng
- **Multi-backend switcher:** local/Docker/VM/cloud UI (ikeTerm remote SSH + UI?)
- **Automations:** Slack/GitHub triggers + cron schedule
- **ACP-compatible:** "Any agent" (Claude Code, Codex, Gemini, Pi, OpenCode)
- **Local-first:** Backend tùy, frontend on machine

### GitHub Copilot Cloud Agent
- **REST API** (May 2026 launch) → trigger tasks từ CI/CD
- **59-min sessions** (time gate) → ikeTerm Gates pattern?
- **Background PR automation** → workflow automation use case

### Netflix Conductor
- **420M workflows/tháng** → scale proof
- **Multi-agent support** + **MCP tool discovery** → ACP variant?
- **Human approval gates** → ikeTerm Gates pattern fit

### Devin & Claude Squad
- **Parallel agent execution** (multi-agent runs) → orchestrator next level
- **Isolated worktrees per agent** → ikeTerm git worktree support apply

### Cursor & Warp
- **Cloud agents** (8 parallel) + **local agents** hybrid
- **Terminal control** (Warp) + **computer use** (Cursor) → ikeTerm extend to system-level automation?

**Điểm khác ikeTerm:**
- OpenHands = web UI; ikeTerm = desktop app
- Devin = cloud-first; ikeTerm = local-first
- Cursor/Warp = IDE/terminal extensions; ikeTerm = standalone orchestrator
- Copilot Cloud = GitHub Actions; ikeTerm = Grants + Gates + Plans (richer approval)


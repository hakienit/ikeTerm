# GDD v0.6 — Section 16: Multiplayer System (later extension)

Source: a ChatGPT conversation the user shared on 2026-11-23
(https://chatgpt.com/s/t_6b03acd79e308191b9de0a79f54ff890). The user marked it as an extension for later ("phần này là
mục mở rộng sau này"): not in scope of the first playable. Transcribed as written; image credits left out.

Section 16 for GDD v0.6: **Shared Open World + Cooperative Company Simulation**, not just several players on one map.
Future feature, single-player first.

## 16.1. Vision

Several players share one technology world, working in the same company or across companies. Each player can: have
their own character, role and abilities; own or join a company; connect their own AI runtime and repositories; work on
real projects; use their own AI agents; collaborate with other players; trade and sign contracts between companies;
take part in open world activities.

## 16.2. Modes

1. **Co-op Company** — several players in one company (one CTO, one Tech Lead, one Developer, one in AI Operations),
   managing projects, agents and business together.
2. **Cross-Company Collaboration** — companies working together: A hires B, shared projects, partnerships, delivering
   deliverables, review and acceptance.
3. **Shared Open World** — players explore one city: meet, meetups, networking, conferences, finding partners,
   recruiting.
4. **Competitive Business** — companies compete for customers, contracts, staff, reputation, speed and quality of
   delivery.

## 16.3. Roles & Permissions

| Role | Permissions |
| --- | --- |
| Owner | Full control of the company |
| CTO | Technology, architecture, AI runtime |
| Engineering Manager | Team, projects, delivery |
| Tech Lead | Tasks, review, agent orchestration |
| Developer | Development, Git, testing |
| AI Operations | Agents, sessions, monitoring |
| Finance Manager | Finance, contracts, budget |
| Guest / Partner | Limited access |

The owner can customise roles and permissions.

## 16.4. Shared Project & Development Collaboration

The most important part for the game's identity. Example, three players on one project:

```text
Company A
│
└── Project: HBA Nexus
    │
    ├── Player 1: Tech Lead
    │   ├── Architecture
    │   ├── Task Planning
    │   └── Code Review
    │
    ├── Player 2: Frontend Developer
    │   ├── Frontend Repository
    │   └── Claude Session
    │
    └── Player 3: Backend Developer
        ├── Backend Repository
        └── AI Agent Team
```

Features: shared project board, task assignment, shared mission, team communication, activity feed, shared
deliverables, review & approval, project progress, team performance.

Multiplayer does not mean players share their AI runtime or access to each other's computers. Each uses their own
runtime, credentials and repositories; collaboration shares only what is permitted: tasks, status, artefacts or Git
references.

## 16.5. Real Runtime & Multiplayer Security

Required principles:

- No sharing of API keys, OAuth tokens or credentials between players.
- Each player has their own runtime identity.
- Company permission does not grant access to a local repository.
- Sharing a project does not share all source code.
- Commit, push, merge and deploy follow granted permissions.
- An audit log for important actions.
- Access can be revoked.
- No player controls another's local runtime without consent.

Concurrent development on one repository needs: Git branch isolation, Git worktrees, conflict detection, change
ownership, a review workflow, shared execution status. Several players must not write to the same working tree at once
by default.

## 16.6. World Simulation

| System | Multiplayer behaviour |
| --- | --- |
| Player character | Position and animation synced |
| NPC | Shared world state |
| Office | Shared company environment |
| Company | Shared organisation state |
| Projects | Shared or permission-based |
| AI agents | State shown by permission |
| Sessions | Owner controls |
| Missions | Individual or cooperative |
| Economy | Company-based or individual |
| Partnerships | Cross-company |
| World events | Shared events |

## 16.7. Progression & Economy

Two layers: **personal progression** (career, skills, reputation, player assets) and **company progression** (finance,
workforce, office, projects, partnerships, market position). A developer can work at several companies and keep their
career profile; a company can grow while a member is offline through its AI agents and simulation. Game simulation is
not real runtime: real AI processes are never assumed to keep running while a player is offline.

## 16.8. Roadmap

Not in P0, but the architecture should not need a rewrite later.

| Phase | Scope |
| --- | --- |
| P0 — Single Player | Open world and real AI development |
| P1 — Multiplayer Foundation | Player identity, company membership, permissions |
| P2 — Co-op | Shared office, project, task, communication |
| P3 — Cross-Company | Partnerships, contracts, shared projects |
| P4 — Shared World | Persistent multiplayer city, events |
| P5 — Competitive | Company competition, market simulation |

## 16.9. Principles

1. Single-player stays a complete experience without multiplayer.
2. Multiplayer extends the open world; it does not replace current gameplay.
3. A player can own a company or join another.
4. Real runtime and local environment always have their own ownership.
5. Collaboration needs permission and audit.
6. Multiplayer must not take away the open world sandbox's freedom.

Hybrid AI Company Simulator is a single-player-first open world sandbox, designed to extend into a shared multiplayer
technology world. Section 16 adds to v0.6 without changing earlier decisions: multiplayer stays future, outside the
first playable.

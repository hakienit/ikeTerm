# GDD v0.6 — Open World & Player Starting Experience

Hybrid AI Company Simulator — Game Design Document — Version 0.6.

Source: a ChatGPT conversation the user shared on 2026-11-23
(https://chatgpt.com/s/t_6b03ac6afbb481919ba06858f8426747). Transcribed here as written; image credits and the map
widget from the page are left out. Section 16 (multiplayer) is in [gdd-v0.6-multiplayer.md](gdd-v0.6-multiplayer.md):
the user marked it as a later extension.

Starting Company Model: **Locked — C, Established Company.** The player does not found a company from zero: they
join or take over an IT company that already runs, with an office, staff, customers, partners, projects and operating
systems. The player may already be very experienced in AI development while the company is small, medium or large.

## 1. Player Starting Fantasy

### 1.1. Setting

The player joins or takes over a technology company that already operates. The company has: a headquarters;
departments; employees and engineering teams; customers and contracts; projects in progress; technology partners;
IT systems and infrastructure; finance and business operations.

No tutorial from "how to open a terminal" or "how to write a prompt". The player picks their position in the company
and connects the AI development environment they already have.

The company is a base from which to explore the world, not a cage that only allows management work.

### 1.2. Player Role

Chosen at the start:

- **Senior Developer** — develops software directly, uses AI agents, works across repositories, helps other developers.
- **Software Architect** — designs architecture, owns engineering standards, review and technical decisions.
- **Tech Lead** — develops and coordinates team, agents, tasks and delivery.
- **Engineering Manager** — runs engineering teams: productivity, people, projects and quality.
- **CTO / Founder** — manages the whole organisation, technology strategy, customers and partners.

Design principle: a role is authority and a starting point, not a limit on activity. A CTO can still code; a Senior
Developer can still network, take personal contracts or build an agent system.

## 2. Player Starting Experience — New Game

Seven steps; optional ones can be skipped, and nothing already in the real environment is declared again.

1. **Choose Player Profile** — name, appearance, role, experience, play style.
2. **Select Company Profile** — an operating company: size, industry, organisation, business state.
3. **Connect Development Environment** — terminal, AI runtime, repositories, Git.
4. **Import Engineering Setup** — skills, rules, instructions, agents, MCP and tools, as permitted.
5. **Connect Business Partners** — GitLab, Jira, Figma, cloud providers and other services.
6. **Choose Gameplay Preferences** — freedom, economy difficulty, simulation depth, display.
7. **Enter the World** — start at the company headquarters and explore freely.

### 2.1. Company Profiles

The model is locked to Established Company; size and state still vary:

| Profile | Size |
| --- | --- |
| Small IT Company | 10–30 staff · one office · a few customers |
| Growing Tech Company | 30–100 staff · several departments · several projects |
| Enterprise IT Company | 100–500 staff · many enterprise customers |
| Global Technology Company | 500+ staff · several offices · international market |

These are gameplay presets, not limits on the number of agents or real staff.

### 2.2. Existing Development Environment

The most important step for someone with a personal setup. The game needs an **Environment Discovery Center** where
the player sees and chooses what to connect:

| Environment asset | Import behaviour |
| --- | --- |
| Terminal | Detect the execution environment |
| Claude Code / Codex CLI | Detect compatible runtimes |
| Local repositories | Discover and choose projects |
| Git configuration | Read configuration within allowed scope |
| Instructions | Import rules configuration |
| Skills | Import skill definitions |
| Agents | Import agent definitions |
| MCP servers | Discover connections |
| Hooks | Import automation configuration |
| Plugins / tools | Discover capabilities |

Each resource has its own state: Discovered, Imported, Connected, Permission Required, Unsupported, Error. Nothing is
imported automatically: the player chooses each group.

## 3. First Spawn

The player starts at the **Company Headquarters**, not at a menu that picks a mission. They appear in the main lobby
and can see: reception, staff walking about, departments, the lift, the visitor area, internal notice screens, the
company logo, staff at work. A receptionist greets the player, who can go straight to their office or explore.

**No forced tutorial.** Contextual discovery instead:

- Developer desk → introduces the development workspace.
- Agent Operations → introduces the agent monitor.
- Meeting room → introduces meetings.
- Reception → introduces customers and partners.
- Garage → introduces vehicles.
- City exit → explore the city.

## 4. Open World Map

A **Technology City** with the Company Headquarters at the centre of the player's activity (an orientation diagram,
not a real geography; the places are simulated gameplay areas).

### 4.1. World Layout

| District | Gameplay role |
| --- | --- |
| Company Headquarters | The player's company |
| Startup District | Startups, freelancers, networking |
| Enterprise District | Customers and large contracts |
| Technology Park | AI providers, tools, MCP partners |
| Infrastructure District | Cloud, data centre, hardware |
| Research Campus | R&D, education, recruitment |
| Convention Center | Conferences, exhibitions, hackathons |
| Commercial District | Shopping, restaurants, lifestyle |
| Residential District | Housing and personal life |

### 4.2. Not just buildings for decoration

Every place has one or more kinds of interaction: business, technology, social, development, exploration activity,
dynamic event. Example: visiting an AI provider's office is not just looking at a building; the player meets a
representative, learns about models, attends a workshop, tries the service and sets up a partnership.

## 5. Company Headquarters

The place the player returns to most. Four functional floors by default:

- **Floor 1 — Public & Business**: reception, waiting lounge, client meeting rooms, partner meeting rooms, business
  development, company exhibition, visitor management. Activities: receiving customers, meeting partners, negotiating
  and signing contracts, company tours, recruiting and interviews.
- **Floor 2 — Engineering Department**: frontend, backend, mobile, QA, DevOps and architecture teams; developer
  workstations. Activities: coding, code review, pair programming, technical discussion, team collaboration, project
  work.
- **Floor 3 — AI Operations & R&D**: AI operations centre, agent control room, runtime monitor, research lab, AI model
  evaluation, automation workshop, internal tools lab. Activities: managing sessions, watching agents, coordinating
  subagents, checking background tasks, researching AI providers, building skills, rules and workflows.
- **Floor 4 — Management & Executive**: CEO office, CTO office, executive meeting room, project portfolio, finance,
  strategy, operations management. Activities: running the company, tracking finance, managing the portfolio,
  approving contracts, strategy, directing departments.

These floors are the default; the player can move departments, expand floors or rent more space as the company grows.

## 6. Development Workstation

The deepest link between the game world and real work.

| Object | Interaction |
| --- | --- |
| Main monitor | Development workspace |
| Secondary monitor | Agent monitor |
| Terminal | Real CLI |
| Phone | Notifications |
| Notebook | Notes / planning |
| Desk | Workspace settings |
| Chair | Sit / stand |
| Storage | Personal items |

**Sitting at the desk** switches to Workstation Mode: open a project, pick a repository, pick a session, see the agent
tree, send an instruction, follow execution, see the Git diff, run tests, review results, commit / push as permitted.

Quick switches between **Immersive Mode** (control the character, watch the world), **Workspace Mode** (focus on real
work) and **Management Mode** (many projects and agents). The player must not have to walk in 3D to change repository
or read logs: Quick Access from the HUD.

## 7. External Organizations

### 7.1. Organization Types

- **Technology Partner** — GitLab, Jira, Figma, cloud providers, AI providers: tools, platforms, APIs, integration.
- **Customer Organization** — businesses that hire the player's company: requirements, contracts, revenue.
- **Infrastructure Vendor** — cloud, hosting, data centre, hardware, network: operating resources.
- **Competitor Organization** — other IT companies: compete for customers, staff, market and technology.
- **Community Organization** — developer communities, universities, research groups: knowledge, talent, connections.

### 7.2. Organization Relationship System

Each relationship can carry: relationship level, contract, access permission, available services, reputation,
financial terms, integration status, communication history, active issues.

Example with GitLab:

```text
Your Company
    │
    ├── Partnership Agreement
    │       ├── Service: Repository
    │       ├── Service: Merge Requests
    │       └── Service: CI/CD
    │
    └── Real Integration
            ├── GitLab MCP
            ├── Authentication
            ├── Permissions
            └── Connection Status
```

The in-game partnership agreement and real authentication / authorisation are two separate layers: a contract can be
signed in the game world and still need real authentication and permissions in the integration layer.

## 8. Open World Free Actions

### 8.1. Ambient Actions

Natural activities with no goal or reward: walking in the office, sitting at a desk, talking to colleagues, using the
lift, drinking coffee, going to eat, driving, walking in the city, sightseeing, resting.

### 8.2. Interactive Actions

Real value or a change of game state: open a repository, connect an MCP, create an agent, create a session, review an
MR, meet a customer, sign a contract, hire staff, buy equipment, rent an office, attend a conference, negotiate a
service.

### 8.3. Opportunity Actions

Free activities with a goal and a reward, chosen by the player: take a project contract, fix a client incident, join a
hackathon, seek investment, build a product, work with a partner, do research, enter a competition.

## 9. Dynamic Open World

If NPCs only stand still or walk back and forth, the world loses life. Each area has its own schedule and events.

| World entity | Behaviour |
| --- | --- |
| NPC developer | Comes to work, codes, meets, rests |
| NPC manager | Coordinates, meets, manages projects |
| Customer NPC | Comes to the company, discusses, negotiates |
| Partner NPC | Presents services, technical support |
| Vendor NPC | Sells equipment and services |
| Competitor NPC | Recruits, develops products |
| Event NPC | Runs events and conferences |

A day in the city (World Activity Schedule):

| Time | Activity |
| --- | --- |
| 08:00 | Office rush hour: staff arrive, offices start |
| 09:00 | Business meetings: customers and partners come to headquarters |
| 11:30 | Lunch time: restaurants and food areas busy |
| 14:00 | Technology events: workshops and technology showcases |
| 17:30 | Office closing: staff end their shift and leave |
| 19:00 | Networking & community: meetups, talks, community activity |
| 22:00 | Night city: the evening rhythm |

The schedule is background only; the player can work at night, stay in the office or explore at any time. **Game time
and real runtime time are separate**: the world can turn to night, but a real Claude session or background task is
never stopped by the game's clock.

## 10. Player HUD & Navigation

| HUD element | Information |
| --- | --- |
| Player status | Role, health / energy if any |
| World clock | Game time |
| Company status | Reputation, cash, company level |
| Active projects | Projects in progress |
| AI status | Active sessions, running agents |
| Notifications | Task, MR, incident, partner |
| Minimap | Position and nearby places |
| Quick Access | Workspace, project, agent monitor |
| Interaction prompt | Actions available |

**Quick Access is essential.** A player in a café gets a "background task finished" notification: Quick Access → agent
monitor → see the result → review the diff → approve or ask for changes, without going back to the office. This is one
thing that sets the game apart from ordinary life simulation.

## 11. Open World Activities & Rewards

Not every action makes money.

| Activity | Possible reward |
| --- | --- |
| Complete client contract | Money + reputation |
| Connect new partner | New capabilities |
| Attend conference | Knowledge + networking |
| Discover new tool | Technology progress |
| Recruit talent | Workforce capacity |
| Build engineering workflow | Productivity |
| Develop own product | Long-term revenue |
| Explore city | Discovery / world events |
| Social activities | Relationship / lifestyle |
| Improve delivery quality | Customer reputation |

Connecting a new MCP or tool can give capability value rather than a direct money reward. Example: connecting the
Figma MCP opens access to design assets and helps the company handle UI/UX projects.

## 12. First Playable — the first 30 minutes

Open, no forced tutorial:

| Time | Experience |
| --- | --- |
| 00–03 min | Appear at the company headquarters |
| 03–07 min | Explore the office, meet NPCs |
| 07–12 min | Go to a workstation, connect the environment |
| 12–17 min | Explore repositories, sessions and agents |
| 17–21 min | A notification from a partner or customer |
| 21–25 min | Go to the Technology District |
| 25–30 min | Freely choose to work, explore or take a contract |

The player can skip steps and go straight to the city. No mandatory mission; no tutorial required to unlock the open
world.

## 13. Systems and development order

| Priority | System | Scope |
| --- | --- | --- |
| P0 | Player Starting Profile | Role, experience, character |
| P0 | Established Company Setup | Company, departments, office |
| P0 | Open World Foundation | City, navigation, interaction |
| P0 | Development Workstation | Real runtime, repo, sessions |
| P0 | Quick Access HUD | Project, agent, notification |
| P1 | Company Headquarters | Multi-floor, office interaction |
| P1 | Organization System | Customer, partner, vendor |
| P1 | Partnership System | MCP / tool integration |
| P1 | Free Action System | Developer and lifestyle activities |
| P1 | Optional Mission System | Contracts and rewards |
| P2 | Dynamic NPC | Schedule and behaviour |
| P2 | City Events | Conferences, meetups, hackathons |
| P2 | Business Simulation | Competitor, market, reputation |
| P3 | Advanced Open World | Vehicles, multiple offices, city expansion |

### 13.1. First Playable Acceptance Criteria

The first playable must show that the player can:

- start at an operating company;
- choose a role and experience level;
- skip the tutorial;
- explore the office;
- move around one area of the city;
- interact with workstations;
- connect a real runtime;
- work on a real repository;
- open the agent monitor from any suitable place;
- see partner and customer organisations in the world;
- take or ignore an opportunity;
- play without finishing any mandatory mission.

## 14. Foundation decisions

| Decision | Status |
| --- | --- |
| Starting Company Model | Established Company |
| Player Experience Level | Player's choice |
| Player Role | Player's choice |
| Existing Environment | Import / Connect |
| Gameplay Structure | Open World Sandbox |
| Free Actions | Core gameplay |
| Missions | Optional |
| Mission Rewards | In-game economy |
| MCP / Tools / Plugins | Partner / vendor ecosystem |
| Real Development | Core gameplay |
| Company Management | Optional / progressive |
| Storyline | Optional |
| Multiplayer | Future |
| Game Engine | Undecided |
| Runtime Provider Strategy | Undecided |

## 15. Two worlds side by side

- **The Real Development World** — repositories, terminal, AI sessions, agents, Git, MCP, real projects, real
  deliverables.
- **The Simulated Company World** — player character, office, NPCs, customers, partners, business, economy, city,
  lifestyle.

The two are linked but not fully dependent on each other. The player can: only do real work on repositories and care
little about the company; only explore the city and grow the company; combine real coding with company management;
become an architect focused on technology; become a CTO running the whole organisation; or simply live in a technology
city, working at their own company. That is an open world sandbox: the player decides how to live and work, rather than
the game deciding which mission comes next.

## Next step proposed by the source

Before going deeper into the map and 3D environment, design **GDD v0.7 — Open World Gameplay Mechanics**: character
controller, camera and movement; interaction system (NPCs, computers, vehicles, buildings); world streaming (city
partitions and loading); NPC AI (behaviour, schedules, relationships); company office simulation (departments, staff,
activities); partner / customer interaction (meeting, negotiating, signing); real-time world simulation (game time in
sync with the real runtime).

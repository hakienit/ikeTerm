// The Agent Board on the Desktop (docs/v2-agent-definitions-spec.md 25 and 26, IKE-350): what the board shows of the agents, the Đội and the departments the host holds,
// the figures the host keeps for each agent, the Việc each target holds, the mark on a card, what a give from the board sends, and every sentence of the board. Pure code
// (no Tauri import, no React): src/lib/agentBoard.check.ts runs it under node. The host holds every record and every word; the Desktop never computes a state, never adds,
// divides or averages a figure of the host's, and says what an agent runs now or how its last run ended only from the host's own answer (V3-3). A lead is shown with its
// state and with no power: nothing here says a lead approves, starts, runs, assigns, proposes or decides anything (D6, V2 Q5). Text goes through `say`.
import {
  knownState,
  stateWord,
  type AgentActivity,
  type AgentDef,
  type AgentLastOutcome,
  type AgentNowWord,
  type AgentUnreadable,
  type Say,
} from "./agentDefs.ts";
import { targetWords } from "./assignee.ts";
import { agentName, stateOf, type Department, type Team } from "./teams.ts";
import type { AssigneeNow, AssigneeRef, ItemCard, ItemStatus, WorkItem } from "./viec.ts";
import type { WorkflowUse } from "./workflowUses.ts";

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const text = (x: unknown): string => (typeof x === "string" ? x : "");
const count = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : 0);

// ---- the tab (AC263) ----

/** The layout "Bảng agent" is offered once the first read answered a list, `forbidden` or another error; never while it is going and never for an old host. */
export const tabOffered = (phase: string): boolean => phase === "ready" || phase === "forbidden" || phase === "error";

/** The windows of the figures, in days, and the one that shows first. */
export const WINDOWS = [7, 30, 90] as const;
export type Window = (typeof WINDOWS)[number];
export const DEFAULT_DAYS: Window = 30;
/** The window a saved text names, or the default for anything else. */
export const daysOf = (raw: string | null): Window => WINDOWS.find((d) => String(d) === raw) ?? DEFAULT_DAYS;

// ---- the groups (AC265, AC266, AC268; decision 6) ----

/** One agent as the board shows it. `state` is the host's word (a word of `agentDefs.STATES` or one this Desktop does not know), never computed here. */
export type BoardAgent = {
  /** The Role id, which is the agent's id. */
  role: string;
  /** The host's Role name, else the id. */
  name: string;
  state: string;
  /** "team" when it is the lead of the Đội it sits under; "department" for the head of a department. */
  lead: "team" | "department" | null;
  /** How many other Đội list this agent (0 when it is in one). */
  elsewhere: number;
};
export type BoardTeam = { id: string; name: string; lead: string; leadName: string; leadState: string; members: BoardAgent[] };
/** `count` is the number of different agents under the group header: an agent in two Đội of the group counts once. */
export type BoardGroup =
  | { kind: "department"; id: string; name: string; head: BoardAgent; teams: BoardTeam[]; count: number }
  | { kind: "outside"; teams: BoardTeam[]; count: number }
  | { kind: "none"; agents: BoardAgent[]; count: number };
export type BoardView = { groups: BoardGroup[]; unreadable: AgentUnreadable[]; total: number };

/** The roles a Đội lists, in its order: the members, then its lead when the host's list leaves it out. */
const listed = (t: Team): string[] => (t.members.includes(t.lead) ? t.members : [...t.members, t.lead]);

/**
 * Departments in the host's order, each with its Đội in the host's order; then "outside" for the Đội with no department or one the list does not hold; then "none" for the
 * agents no Đội lists. A host without Đội gives the one group "none". Each `unreadable` entry of the agent answer is passed on, to be shown with no action.
 */
export function boardGroups(o: {
  defs: AgentDef[];
  unreadable: AgentUnreadable[];
  hostRoles: unknown[] | null;
  teams: Team[];
  departments: Department[];
}): BoardView {
  const inTeams = new Map<string, number>();
  for (const t of o.teams) for (const r of listed(t)) inTeams.set(r, (inTeams.get(r) ?? 0) + 1);
  const agent = (role: string, state: string, lead: BoardAgent["lead"]): BoardAgent => ({
    role,
    name: agentName(role, o.hostRoles),
    state,
    lead,
    elsewhere: Math.max((inTeams.get(role) ?? 1) - 1, 0),
  });
  const team = (t: Team): BoardTeam => ({
    id: t.id,
    name: t.name,
    lead: t.lead,
    leadName: agentName(t.lead, o.hostRoles),
    leadState: stateOf(t.lead, o.defs, t.states),
    members: listed(t).map((r) => agent(r, stateOf(r, o.defs, t.states), r === t.lead ? "team" : null)),
  });
  const distinct = (teams: BoardTeam[]): number => new Set(teams.flatMap((t) => t.members.map((m) => m.role))).size;
  const groups: BoardGroup[] = [];
  const known = new Set(o.departments.map((d) => d.id));
  for (const d of o.departments) {
    const teams = o.teams.filter((t) => t.department === d.id).map(team);
    groups.push({
      kind: "department",
      id: d.id,
      name: d.name,
      head: agent(d.lead, stateOf(d.lead, o.defs, d.states), "department"),
      teams,
      count: distinct(teams),
    });
  }
  const outside = o.teams.filter((t) => t.department === null || !known.has(t.department)).map(team);
  if (outside.length > 0) groups.push({ kind: "outside", teams: outside, count: distinct(outside) });
  const loose = o.defs.filter((d) => !inTeams.has(d.role)).map((d) => agent(d.role, d.state, null));
  if (loose.length > 0 || groups.length === 0) groups.push({ kind: "none", agents: loose, count: loose.length });
  const roles = new Set<string>();
  for (const g of groups) {
    if (g.kind === "none") g.agents.forEach((a) => roles.add(a.role));
    else g.teams.forEach((t) => t.members.forEach((m) => roles.add(m.role)));
    if (g.kind === "department") roles.add(g.head.role);
  }
  return { groups, unreadable: o.unreadable, total: roles.size };
}

/** Every agent id the board shows a row for (a Việc held by another id is "Không rõ người nhận"). */
export function agentIds(v: BoardView): string[] {
  const out = new Set<string>();
  for (const g of v.groups) {
    if (g.kind === "none") g.agents.forEach((a) => out.add(a.role));
    else {
      g.teams.forEach((t) => t.members.forEach((m) => out.add(m.role)));
      if (g.kind === "department") out.add(g.head.role);
    }
  }
  return [...out];
}

/** What an agent row says of its state: the host's word, or "không đọc được" for one this Desktop does not know; and the reason "Giao Việc…" is off (the same word) when it is not `available`. */
export function stateText(state: string, say: Say): { word: string; reason: string | null } {
  const word = knownState(state) ? stateWord(state, say) : say("không đọc được");
  return { word, reason: state === "available" ? null : word };
}

// ---- the figures (AC270, AC271; decision 7) ----

/** The fields of one group of `eval_stats` the board shows, each as the host sent it; `costUsd` is `null` when the host costed no run (shown "-"). */
export type Figures = { runs: number; succeeded: number; failed: number; costUsd: number | null };
/**
 * The group of `eval_stats { by: "role" }` whose `key` is the Role id, read field by field (an unknown field is dropped, a missing number is 0). `null` for a host that
 * answered no statistics, for an answer that is not a list of groups, and for an agent with no group: the board says "chưa có số liệu" and no error.
 */
export function statsOf(answer: unknown, role: string): Figures | null {
  const groups = obj(answer).groups;
  if (!Array.isArray(groups)) return null;
  const g = groups.map(obj).find((x) => x.key === role);
  if (!g) return null;
  return { runs: count(g.runs), succeeded: count(g.succeeded), failed: count(g.failed), costUsd: count(g.costed) > 0 ? count(g.costUsd) : null };
}

// ---- the Việc a target holds (AC274; decision 8) ----

export type Held = { open: ItemCard[]; waiting: number };
export type HeldMap = { agent: Map<string, Held>; team: Map<string, Held>; department: Map<string, Held>; unknown: Held };
const empty = (): Held => ({ open: [], waiting: 0 });
const slot = (m: Map<string, Held>, id: string): Held => {
  const h = m.get(id) ?? empty();
  m.set(id, h);
  return h;
};
/** A typed target is present when the host names a kind, or answers the pair `unreadable` alone. */
export const typedPresent = (now: AssigneeNow | undefined): boolean =>
  now !== undefined && (now.kind === "agent" || now.kind === "team" || now.kind === "use" || now.unreadable === true);

/**
 * Each card with a typed target goes under the one target the host names: the agent (`agent`), the Đội (`team`), the use's Đội else its department (`use`, D114). A target the
 * host cannot find (`missing`, `unreadable`), one the board shows no row for, and a pair answered `unreadable` alone go under `unknown`. Chưa giao, Đang làm and Chờ duyệt are
 * listed; Chờ xếp is only counted; Xong and Đã hủy are not shown. A card is in one place.
 */
export function heldBy(cards: ItemCard[], o: { agents: string[]; teams: Team[]; departments: Department[]; uses: WorkflowUse[] }): HeldMap {
  const out: HeldMap = { agent: new Map(), team: new Map(), department: new Map(), unknown: empty() };
  for (const c of cards) {
    const now = c.item.assigneeTarget;
    if (!typedPresent(now) || !now) continue;
    const s = c.item.status;
    if (s === "done" || s === "cancelled") continue;
    let target: Held = out.unknown;
    if (now.unreadable !== true && now.missing !== true) {
      if (now.kind === "agent" && o.agents.includes(now.id ?? "")) target = slot(out.agent, now.id ?? "");
      else if (now.kind === "team" && o.teams.some((t) => t.id === now.id)) target = slot(out.team, now.id ?? "");
      else if (now.kind === "use") {
        const u = o.uses.find((x) => x.id === now.id);
        if (u && u.team !== null && o.teams.some((t) => t.id === u.team)) target = slot(out.team, u.team);
        else if (u && o.departments.some((d) => d.id === u.department)) target = slot(out.department, u.department);
      }
    }
    if (s === "backlog") target.waiting += 1;
    else target.open.push(c);
  }
  return out;
}
/** At most `max` lines of a row; the rest is a number ("và {n} Việc nữa"). */
export const capLines = (h: Held, max = 5): { shown: ItemCard[]; more: number } => ({ shown: h.open.slice(0, max), more: Math.max(h.open.length - max, 0) });

/** The statuses whose Việc can take an assignee (AC276). */
export const takesAssignee = (s: ItemStatus): boolean => s === "backlog" || s === "todo" || s === "doing" || s === "review";
/** Whether the Việc already names exactly this target: no call and no question (D92). */
export const sameTarget = (item: Pick<WorkItem, "assigneeTarget">, t: AssigneeRef): boolean =>
  item.assigneeTarget?.kind === t.kind && item.assigneeTarget?.id === t.id;
/** The Việc of a list that can take an assignee, matching a search of its key or title; each with whether it is already given to this target. */
export function giveRows(items: WorkItem[], query: string, t: AssigneeRef): { item: WorkItem; given: boolean }[] {
  const q = query.trim().toLowerCase();
  return items
    .filter((i) => takesAssignee(i.status) && (q === "" || i.key.toLowerCase().includes(q) || i.title.toLowerCase().includes(q)))
    .map((i) => ({ item: i, given: sameTarget(i, t) }));
}
/** Who holds the Việc now, for the question before a replace: the name at assignment, else the id, else the plain word; `null` when nobody does. */
export function holderOf(item: Pick<WorkItem, "assignee" | "assigneeTarget">, say: Say): string | null {
  const name = (item.assignee ?? "").trim();
  if (name !== "") return name;
  const now = item.assigneeTarget;
  if (!typedPresent(now)) return null;
  return text(now?.id) !== "" ? text(now?.id) : say("Người nhận");
}
/** The arguments of the give: the id and the target, nothing else. Built by hand, never by `editArgs`, which could add a `title` (a title that starts with U+FEFF would be rewritten). */
export const giveArgs = (item: Pick<WorkItem, "id">, t: AssigneeRef): { id: string; assigneeTarget: AssigneeRef } => ({
  id: item.id,
  assigneeTarget: { kind: t.kind, id: t.id },
});

// ---- the mark on a card (AC275, decision 8) ----

/**
 * One line "{name} · {word}" for a card whose typed target the host says is not available (an agent that is not `available`), gone, without its workflow or unreadable; `null`
 * for every other card (no typed target, a person's text, an available agent, an Đội or a use that exists, an older host's card). The words are those of the detail (`targetWords`).
 * The name is the name at assignment, else the id, else "Người nhận" (the pair answered `unreadable` alone has neither).
 */
export function cardMark(item: Pick<WorkItem, "assignee" | "assigneeTarget">, say: Say): string | null {
  const now = item.assigneeTarget;
  const w = targetWords(now, say);
  if (!w || !w.note || !now) return null;
  const bad = now.unreadable === true || now.missing === true || now.workflowMissing === true || (now.kind === "agent" && now.state !== "available");
  if (!bad) return null;
  const name = (item.assignee ?? "").trim() || text(now.id) || say("Người nhận");
  return `${name} · ${w.note}`;
}

// ---- the Roles of a workflow (AC280, decision 15) ----

/** The Role ids a workflow names: each step's Role in order, then each fixer in order, each once. Anything else in the answer is ignored. */
export function workflowRoles(w: unknown): string[] {
  const stages = obj(w).stages;
  if (!Array.isArray(stages)) return [];
  const steps: string[] = [];
  const fixers: string[] = [];
  for (const st of stages.map(obj)) {
    if (Array.isArray(st.steps)) for (const s of st.steps) if (text(obj(s).role) !== "") steps.push(text(obj(s).role));
    const fixer = text(obj(st.fixLoop).fixer);
    if (fixer !== "") fixers.push(fixer);
  }
  return [...new Set([...steps, ...fixers])];
}
/** What a workflow Role is: "chưa có định nghĩa" with no definition (not "không đọc được"), "chưa Sẵn sàng: {word}" when it is not available, the state word when it is. */
export function roleWord(id: string, defs: AgentDef[], say: Say): string {
  const d = defs.find((x) => x.role === id);
  if (!d) return say("chưa có định nghĩa");
  return d.state === "available"
    ? stateWord(d.state, say)
    : say("chưa Sẵn sàng: {state}", { state: knownState(d.state) ? stateWord(d.state, say) : say("không đọc được") });
}
/** The Roles of a typed target: an agent's own, an Đội's members (its lead included). */
export function targetRoles(now: AssigneeNow | undefined, teams: Team[]): string[] {
  if (now?.kind === "agent" && text(now.id) !== "") return [text(now.id)];
  const t = now?.kind === "team" ? teams.find((x) => x.id === now.id) : undefined;
  return t ? listed(t) : [];
}
/** Whether a workflow uses a Role of the target (it is only marked; the dialog blocks nothing). */
export const usesTargetRole = (workflowRolesOf: string[], mine: string[]): boolean => workflowRolesOf.some((r) => mine.includes(r));

// ---- the words ----

/** Why "Giao…" is not offered (the union of `GiveBlock` in viecGive.ts, written out: a pure lib of the board imports no lib off its list) for a Việc (the five answers of `canGive`), each in one sentence; the board's give and the card menu's question say the same words. */
export function giveBlockWords(why: "parked" | "closed" | "no_repo" | "going" | "not_ready", say: Say): string {
  switch (why) {
    case "parked":
      return say("Việc đang ở Chờ xếp: chưa chạy gì cho đến khi bạn chuyển nó ra.");
    case "closed":
      return say("Việc này đã đóng: không giao được.");
    case "going":
      return say("Việc này đang có lần chạy đang diễn ra: chưa giao thêm được cho tới khi nó xong.");
    case "not_ready":
      return say("Host chưa sẵn sàng. Chưa giao được cho tới khi host trả lời.");
    default:
      return say("Mã Việc không hợp lệ hoặc Việc chưa có repo: không giao được.");
  }
}

const NOW_WORD: Record<AgentNowWord, string> = {
  idle: "Không chạy gì",
  starting: "Đang khởi động",
  running: "Đang chạy",
  waiting: "Đang chờ",
  unreadable: "Không đọc được",
};
const OUTCOME_WORD: Record<AgentLastOutcome, string> = {
  succeeded: "Xong",
  failed: "Lỗi",
  cancelled: "Đã hủy",
  limit_reached: "Chạm giới hạn",
  lost: "Mất liên lạc",
};

/** The activity line of one Role: the host's word, how long and how many are going, and how the last one ended. `since`: how long ago, "" under one minute. */
export function activityLine(
  read: { state: "reading" | "old" | "failed" | "ready"; agents: AgentActivity[] },
  role: string,
  since: (iso: string) => string,
  say: Say,
): string {
  if (read.state === "reading") return say("Đang đọc…");
  if (read.state === "old") return say("host này chưa báo hoạt động");
  if (read.state === "failed") return say("Chưa đọc được hoạt động");
  const a = read.agents.find((x) => x.role === role);
  if (!a) return say("Chưa biết hoạt động");
  const parts = [say(NOW_WORD[a.now])];
  if (a.going.length) {
    // oldest first, as the host answers
    const time = since(a.going[0].startedAt);
    if (time) parts.push(time);
    if (a.going.length > 1) parts.push(say("{count} lần chạy", { count: a.going.length }));
  }
  if (a.last) {
    const time = since(a.last.endedAt);
    const ago = time ? say("{time} trước", { time }) : say("vừa rồi");
    const what = a.last.outcome ? `${say(OUTCOME_WORD[a.last.outcome])}, ${ago}` : ago;
    parts.push(say("Lần gần nhất: {what}", { what }));
  }
  return parts.join(" · ");
}

/** Every sentence of the board, its two dialogs and the lines of the give dialog, through `say`. A lead is named with its state and nothing it may do. */
export function boardWords(say: Say) {
  return {
    layout: say("Bảng agent"),
    refresh: say("Làm mới"),
    readAt: say("theo lần đọc lúc mở"),
    loading: say("Đang đọc bảng agent…"),
    notRead: say("Không đọc được bảng agent."),
    // the host's own count of what it kept, and the one honest line about what it does not say
    figuresNote: say("Số liệu cộng dồn của lần chạy headless; chưa có kết quả gần nhất."),
    // on a host that says what runs now, the line beside the window speaks of the totals only
    figuresTotals: say("Số liệu cộng dồn của lần chạy headless."),
    window: (days: number) => say("{n} ngày gần nhất", { n: days }),
    noFigures: say("chưa có số liệu"),
    figuresFailed: (why: string) => say("Không đọc được số liệu: {why}", { why }),
    runs: say("Lần chạy"),
    succeeded: say("Thành công"),
    failed: say("Hỏng"),
    cost: say("Chi phí"),
    activity: say("host này chưa báo hoạt động"),
    outside: say("Ngoài phòng ban"),
    none: say("Chưa thuộc Đội"),
    unknownTarget: say("Không rõ người nhận"),
    head: say("Người đứng đầu"),
    teamLead: say("Trưởng nhóm"),
    leadLine: (name: string, state: string) => say("Trưởng nhóm: {name} ({state})", { name, state }),
    elsewhere: (n: number) => say("còn thuộc {n} Đội khác", { n }),
    agentCount: (n: number) => say("{n} agent", { n }),
    unreadable: say("không đọc được"),
    unreadableRow: (role: string, version: number) => say("{role} · phiên bản {n} · không đọc được", { role, n: version }),
    waiting: (n: number) => say("{n} đang chờ xếp", { n }),
    more: (n: number) => say("và {n} Việc nữa", { n }),
    partial: (n: number) => say("Danh sách chưa đủ: mới đọc {n} Việc.", { n }),
    // giving a Việc from the board
    give: say("Giao Việc…"),
    giveFor: (name: string) => say("Giao Việc cho {name}", { name }),
    readList: say("Đọc danh sách"),
    listLabel: say("Việc"),
    search: say("Tìm theo mã hoặc tiêu đề"),
    searchHint: say("Đừng dán khóa API, mật khẩu hay token vào đây."),
    readAtClick: say("theo lần đọc lúc bạn bấm"),
    given: say("đã giao cho mục này"),
    confirm: say("Giao"),
    cancel: say("Hủy"),
    close: say("Đóng"),
    replaces: (name: string) => say("Việc này đang giao cho {name}; giao lại sẽ thay người đó.", { name }),
    already: (name: string) => say("Việc này đã giao cho {name}.", { name }),
    done: (name: string) => say("Đã giao cho {name}. Chưa chạy gì.", { name }),
    giveToRun: say("Giao để chạy…"),
    parked: say("Việc đang ở Chờ xếp: chưa chạy gì cho đến khi bạn chuyển nó ra."),
    notReady: say("Host chưa sẵn sàng. Đợi host nối lại rồi thử lại."),
    typedOff: say("Host đang chạy là bản cũ, chưa nhận người nhận kiểu agent hay Đội."),
    runUnread: say("Không đọc được Việc này để mở hộp giao: thử lại sau."),
    windowLabel: say("Khoảng thời gian của số liệu"),
    empty: say("Host chưa có agent nào."),
    retry: say("Thử lại"),
    reading: say("Đang đọc…"),
    noBoard: say("Host này không có bảng Việc."),
    noRows: say("Chưa có."),
    readMore: say("Đọc tiếp"),
    needYou: say("Cần bạn"),
    noRun: say("Chưa có Lượt giao"),
    // forbidden: the host's text is followed by this pointer to the place that lets the host accept this Desktop
    forbiddenPointer: say("Hãy vào Cài đặt › Agent › {name} để nhận Desktop này.", { name: say("Desktop được nhận") }),
    // the lines of the give dialog (V1-5), for a Việc with a typed assignee
    noRole: say("Lượt giao này không có Role, nên không chạy dưới giới hạn của agent."),
    rolesOf: say("Role của quy trình"),
    roleLoading: say("Đang đọc Role của quy trình…"),
    roleFailed: say("không đọc được quy trình này"),
    usesAssigneeRole: say("dùng Role của người nhận"),
    // the Agents view (AC285)
    ownFlows: say("Quy trình riêng của repo hiện đúng như repo định nghĩa; ikeTerm không ép trình tự."),
  };
}

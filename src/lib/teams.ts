// The Đội and the departments of this machine's host on the Desktop (docs/v2-agent-definitions-spec.md 23 and 24, IKE-347): the shapes of
// host_proto/team.rs once `fillTeams` has put back what the host leaves out, the form of a record, what a save sends, the host's own form of a save (to see
// whether a refused save in fact went through), who may be picked, which repos can be named, and the sentences. Pure code (no Tauri import, no React):
// src/lib/teams.check.ts runs it under node. The host holds the records and judges every value; the Desktop never keeps a list of valid values, never
// computes a state, and never says a lead may do anything (D6, Q5).
import { nameNfc, stateWord, type AgentDef, type Say } from "./agentDefs.ts";

// ---- types: every key present once the `fill…` below has run ----

export type RecordRef = { id: string; version: number };
/** `states` is what each agent the record names is now, as the host answered it: a word of `agentDefs.STATES` or `unreadable`. */
export type Team = {
  id: string;
  version: number;
  name: string;
  description: string;
  lead: string;
  members: string[];
  repos: string[];
  department: string | null;
  createdAt: string;
  updatedAt: string;
  states: Record<string, string>;
};
export type Department = {
  id: string;
  version: number;
  name: string;
  description: string;
  lead: string;
  repos: string[];
  createdAt: string;
  updatedAt: string;
  states: Record<string, string>;
};
export type TeamsOk = { teams: Team[]; unreadable: RecordRef[] };
export type DepartmentsOk = { departments: Department[]; unreadable: RecordRef[] };

// ---- the fill: the host leaves out `department` when unset and `unreadable` when empty (team.rs); this puts them back ----

const rec = (x: unknown): Record<string, unknown> => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const num = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : 0);
const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);
const states = (x: unknown): Record<string, string> =>
  Object.fromEntries(Object.entries(rec(x)).filter((e): e is [string, string] => typeof e[1] === "string"));
const refs = (x: unknown): RecordRef[] => (Array.isArray(x) ? x.map((r) => ({ id: str(rec(r).id), version: num(rec(r).version) })) : []);

export const fillTeam = (x: unknown): Team => {
  const t = rec(x);
  return {
    id: str(t.id),
    version: num(t.version),
    name: str(t.name),
    description: str(t.description),
    lead: str(t.lead),
    members: strs(t.members),
    repos: strs(t.repos),
    department: typeof t.department === "string" ? t.department : null,
    createdAt: str(t.createdAt),
    updatedAt: str(t.updatedAt),
    states: states(t.states),
  };
};
export const fillDepartment = (x: unknown): Department => {
  const d = rec(x);
  return {
    id: str(d.id),
    version: num(d.version),
    name: str(d.name),
    description: str(d.description),
    lead: str(d.lead),
    repos: strs(d.repos),
    createdAt: str(d.createdAt),
    updatedAt: str(d.updatedAt),
    states: states(d.states),
  };
};
/** The answer of `host_team_list`. */
export const fillTeams = (answer: unknown): TeamsOk => ({
  teams: Array.isArray(rec(answer).teams) ? (rec(answer).teams as unknown[]).map(fillTeam) : [],
  unreadable: refs(rec(answer).unreadable),
});
/** The answer of `host_department_list`. */
export const fillDepartments = (answer: unknown): DepartmentsOk => ({
  departments: Array.isArray(rec(answer).departments) ? (rec(answer).departments as unknown[]).map(fillDepartment) : [],
  unreadable: refs(rec(answer).unreadable),
});
/** The answer of `host_team_save`. */
export const fillTeamOk = (answer: unknown): Team => fillTeam(rec(answer).team);
/** The answer of `host_department_save`. */
export const fillDepartmentOk = (answer: unknown): Department => fillDepartment(rec(answer).department);

// ---- forms: what the owner types. A list is in the order shown, which is the order sent (a refusal's "mục {n}" names the n-th shown) ----

export type TeamForm = { name: string; description: string; lead: string; members: string[]; repos: string[]; department: string };
export type DepartmentForm = { name: string; description: string; lead: string; repos: string[] };

/** The form of a record, or of a new one. `department` "" is none. A held list keeps the order the host answered it in. */
export const teamForm = (t: Team | null): TeamForm => ({
  name: t?.name ?? "",
  description: t?.description ?? "",
  lead: t?.lead ?? "",
  members: [...(t?.members ?? [])],
  repos: [...(t?.repos ?? [])],
  department: t?.department ?? "",
});
export const departmentForm = (d: Department | null): DepartmentForm => ({
  name: d?.name ?? "",
  description: d?.description ?? "",
  lead: d?.lead ?? "",
  repos: [...(d?.repos ?? [])],
});
export const sameForm = (a: TeamForm | DepartmentForm, b: TeamForm | DepartmentForm): boolean => JSON.stringify(a) === JSON.stringify(b);

// ---- what is sent: keys built by name (the host drops the connection on an unknown key) ----

export type TeamSave = {
  id?: string;
  version: number;
  name: string;
  description: string;
  lead: string;
  members: string[];
  repos: string[];
  department?: string;
};
export type DepartmentSave = { id?: string; version: number; name: string; description: string; lead: string; repos: string[] };

/**
 * `host_team_save`'s argument. `last` is the record as last answered (`null`: a new one, no `id`, version 0). The members and the lead are the form's: a form the
 * owner did not touch there holds them exactly as the host answered them, a paused or ended member included (AC229). The name goes through `nameNfc`; no
 * `department` key for none.
 */
export function teamSaveArgs(last: Team | null, f: TeamForm): TeamSave {
  const a: TeamSave = {
    ...(last ? { id: last.id } : {}),
    version: last?.version ?? 0,
    name: nameNfc(f.name),
    description: f.description,
    lead: f.lead,
    members: [...f.members],
    repos: [...f.repos],
  };
  if (f.department !== "") a.department = f.department;
  return a;
}
export const departmentSaveArgs = (last: Department | null, f: DepartmentForm): DepartmentSave => ({
  ...(last ? { id: last.id } : {}),
  version: last?.version ?? 0,
  name: nameNfc(f.name),
  description: f.description,
  lead: f.lead,
  repos: [...f.repos],
});
/** `host_team_delete` and `host_department_delete`: the id and the version last answered, nothing else. */
export const deleteArgs = (r: { id: string; version: number }): { id: string; version: number } => ({ id: r.id, version: r.version });

/** What the owner still has to fill before Save (the host judges every other value and the screen shows its refusal). */
export type FormErrors = { name?: string; lead?: string; members?: string };
export function teamErrors(f: TeamForm, say: Say): FormErrors {
  const e: FormErrors = {};
  if (f.name.trim() === "") e.name = say("Nhập tên.");
  if (f.members.length === 0) e.members = say("Chọn ít nhất một thành viên.");
  if (f.lead === "") e.lead = say("Chọn trưởng nhóm.");
  else if (!f.members.includes(f.lead)) e.lead = say("Trưởng nhóm phải là một thành viên.");
  return e;
}
export function departmentErrors(f: DepartmentForm, say: Say): FormErrors {
  const e: FormErrors = {};
  if (f.name.trim() === "") e.name = say("Nhập tên.");
  if (f.lead === "") e.lead = say("Chọn người đứng đầu.");
  return e;
}

// ---- the host's form: what it stores, to compare a re-read record with what was sent (the retried save, AC231) ----

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const uniq = (a: string[]): string[] => [...new Set(a)].sort(cmp);
const nameKey = (n: string): string => n.trim().toLowerCase();

export function hostFormTeam(s: TeamSave) {
  return {
    name: s.name.trim(),
    description: s.description.replaceAll("\r\n", "\n"),
    lead: s.lead,
    members: uniq(s.members),
    repos: uniq(s.repos),
    department: s.department ?? null,
  };
}
export function hostFormDepartment(s: DepartmentSave) {
  return { name: s.name.trim(), description: s.description.replaceAll("\r\n", "\n"), lead: s.lead, repos: uniq(s.repos) };
}
const sameList = (a: string[], b: string[]): boolean => JSON.stringify(uniq(a)) === JSON.stringify(uniq(b));
/** The record holds what the save asked for (version, `states` and the time stamps aside). */
export const sameTeamContent = (t: Team, h: ReturnType<typeof hostFormTeam>): boolean =>
  t.name === h.name &&
  t.description === h.description &&
  t.lead === h.lead &&
  sameList(t.members, h.members) &&
  sameList(t.repos, h.repos) &&
  t.department === h.department;
export const sameDepartmentContent = (d: Department, h: ReturnType<typeof hostFormDepartment>): boolean =>
  d.name === h.name && d.description === h.description && d.lead === h.lead && sameList(d.repos, h.repos);
/** The record a save was about: the one with its id, or for a new one the one that bears its name (the host refuses a second of the same name). */
export function findSent<T extends { id: string; name: string }>(rows: T[], s: { id?: string; name: string }): T | undefined {
  return s.id ? rows.find((r) => r.id === s.id) : rows.find((r) => nameKey(r.name) === nameKey(s.name));
}

/** What a read changed against the record the owner last saw, as the labels of the fields (never their values). */
export function teamChanged(a: Team, b: Team, say: Say): string[] {
  const out: string[] = [];
  if (a.name !== b.name) out.push(say("Tên"));
  if (a.description !== b.description) out.push(say("Mô tả"));
  if (a.lead !== b.lead) out.push(say("Trưởng nhóm"));
  if (!sameList(a.members, b.members)) out.push(say("Thành viên"));
  if (!sameList(a.repos, b.repos)) out.push(say("Repo"));
  if (a.department !== b.department) out.push(say("Phòng ban"));
  return out;
}
export function departmentChanged(a: Department, b: Department, say: Say): string[] {
  const out: string[] = [];
  if (a.name !== b.name) out.push(say("Tên"));
  if (a.description !== b.description) out.push(say("Mô tả"));
  if (a.lead !== b.lead) out.push(say("Người đứng đầu"));
  if (!sameList(a.repos, b.repos)) out.push(say("Repo"));
  return out;
}
/**
 * What a read does to a form: no unsaved change, or the record gone (`adopt`: the form becomes the answer); only the version or the states moved (`keep`: typed values
 * stay, the next save carries the new version); the content changed elsewhere (`elsewhere`: typed values stay, Save waits for the owner's pick).
 */
export function recordEffect<T>(dirty: boolean, base: T | null, next: T | null, same: (a: T, b: T) => boolean): "adopt" | "keep" | "elsewhere" {
  if (!dirty || !next) return "adopt";
  return base && same(base, next) ? "keep" : "elsewhere";
}

// ---- agents: shown by the host's Role name and the host's state ----

/** The host's Role name for an agent id, else the id (the host's Roles not read, or no such Role). */
export function agentName(id: string, hostRoles: unknown[] | null): string {
  const r = (hostRoles ?? []).find((x) => rec(x).id === id);
  const n = str(rec(r).name);
  return n === "" ? id : n;
}
/** The state word of an agent id: the host's definition list, else the record's own `states`, else `unreadable`. */
export const stateOf = (id: string, defs: AgentDef[], held?: Record<string, string>): string =>
  defs.find((d) => d.role === id)?.state ?? held?.[id] ?? "unreadable";

export type AgentChoice = { id: string; name: string; state: string; enabled: boolean };
/** A choice is enabled when the agent is `available` or the record already holds it (`keep`): a kept one is never checked again (D41, AC114). */
export function agentChoices(
  ids: string[],
  o: { defs: AgentDef[]; hostRoles: unknown[] | null; states?: Record<string, string>; keep: string[] },
): AgentChoice[] {
  return [...new Set(ids)].map((id) => {
    const state = stateOf(id, o.defs, o.states);
    return { id, name: agentName(id, o.hostRoles), state, enabled: state === "available" || o.keep.includes(id) };
  });
}
/** The agents a member can be picked from: the members the Đội holds first, in the order the host answered, then every other definition. */
export function memberChoices(defs: AgentDef[], team: Team | null, hostRoles: unknown[] | null): AgentChoice[] {
  const held = team?.members ?? [];
  return agentChoices([...held, ...defs.map((d) => d.role)], { defs, hostRoles, states: team?.states, keep: held });
}
/** The lead is one of the members shown; a member that is not available is disabled unless it is the lead the record already has. */
export function leadChoices(members: string[], defs: AgentDef[], team: Team | Department | null, hostRoles: unknown[] | null): AgentChoice[] {
  return agentChoices(members, { defs, hostRoles, states: team?.states, keep: team?.lead ? [team.lead] : [] });
}
/** A department's head needs no membership: every agent, the ones not available disabled unless it is the head the record has. */
export function headChoices(defs: AgentDef[], dept: Department | null, hostRoles: unknown[] | null): AgentChoice[] {
  return agentChoices([...(dept?.lead ? [dept.lead] : []), ...defs.map((d) => d.role)], {
    defs,
    hostRoles,
    states: dept?.states,
    keep: dept?.lead ? [dept.lead] : [],
  });
}
/** `order` is the order of the choices shown; the result keeps `current` in that order with `id` put in or out. */
export const pickInOrder = (order: string[], current: string[], id: string, on: boolean): string[] =>
  order.filter((x) => (x === id ? on : current.includes(x)));
/** Whether any agent can lead a new record. */
export const anyReady = (defs: AgentDef[]): boolean => defs.some((d) => d.state === "available");

// ---- repos (Q32, V3-2b): a label picked from the repos the Desktop has an id for, never typed; a folder's id is read by `repo_id_of_folder` ----

export type RepoChoice = { id: string; path: string; name: string };
/** The last part of a path, split at `/` or `\\`. */
export const folderName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
/** A folder of this machine (a sidebar repo or a chosen one) as a source of `repoChoices`, by its main worktree, so a worktree and its repo read as one. */
export const folderRepo = (path: string, repoId: string, main: string | null) => ({ repo: main || path, repoId });
export type FolderRepo = ReturnType<typeof folderRepo>;
/** Each distinct `repoId` of the Việc (and of the `folderRepo`s put after them) and of the folders of the uses already read, with the first path that names it, by folder name. `chosen` (the folders the
 * owner chose, latest first) is ahead of all of them: with two clones of one origin, the one chosen is the one named. */
export function repoChoices(
  items: { repo: string | null; repoId: string | null }[],
  uses: { folders: { path: string; repoId: string | null }[] }[],
  chosen: FolderRepo[] = [],
): RepoChoice[] {
  const byId = new Map<string, string>();
  for (const i of [...chosen, ...items]) if (i.repoId && !byId.has(i.repoId)) byId.set(i.repoId, i.repo ?? "");
  for (const u of uses) for (const f of u.folders) if (f.repoId && (!byId.has(f.repoId) || byId.get(f.repoId) === "")) byId.set(f.repoId, f.path);
  return [...byId].map(([id, path]) => ({ id, path, name: path === "" ? id : folderName(path) })).sort((a, b) => cmp(a.name, b.name) || cmp(a.id, b.id));
}
/** The choices plus every label the record already holds that no source names (shown by its id, kept, removable). */
export function repoOptions(choices: RepoChoice[], held: string[]): RepoChoice[] {
  const known = new Set(choices.map((c) => c.id));
  return [...choices, ...held.filter((id, i) => !known.has(id) && held.indexOf(id) === i).map((id) => ({ id, path: "", name: id }))];
}
/** Whether a shown record holds an id no source names: only then are the sidebar's repos read before the picker is opened (AC68). */
export const hasUnnamed = (ids: (string | null)[], names: RepoChoice[]): boolean => ids.some((id) => !!id && !names.some((c) => c.id === id));
/** A repo label by the folder name, else by its id. */
export const repoName = (id: string, choices: RepoChoice[]): string => choices.find((c) => c.id === id)?.name ?? id;

// ---- sentences (every one has an English line; none says a lead may do anything, AC234) ----

export function teamWords(say: Say) {
  return {
    leadNotReady: say("Trưởng nhóm này chưa Sẵn sàng."),
    headNotReady: say("Người đứng đầu này chưa Sẵn sàng."),
    usesName: say("Có cách dùng quy trình gắn mục này; xoá chúng trước."),
    noReady: say("Cần ít nhất một agent Sẵn sàng để làm trưởng nhóm hoặc người đứng đầu."),
    noRepo: say("Chưa có repo nào để chọn. Bấm “Chọn thư mục…” để thêm."),
    notRepo: say("Thư mục này không nằm trong một repo git."),
    held: say("đang giữ, vẫn giữ được"),
    notReady: say("chưa Sẵn sàng"),
    deleteGone: say("Mục này sẽ mất vĩnh viễn. Host từ chối nếu một cách dùng quy trình hoặc một Việc còn dùng nó."),
  };
}
/** The state shown beside an agent: the host's word. */
export const stateText = (s: string, say: Say): string => stateWord(s, say);
/** The words of a list read page by page on a click: it claims no completeness (the host's cursor can skip a row edited during the read). */
export function readWords(say: Say, n: number) {
  return { at: say("theo lần đọc lúc bạn bấm"), partial: say("Danh sách chưa đủ: mới đọc {n} Việc.", { n }), more: say("Đọc tiếp") };
}

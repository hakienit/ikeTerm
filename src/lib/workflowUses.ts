// The uses of a workflow by a department on the Desktop (docs/v2-agent-definitions-spec.md 23 and 24, IKE-347): the shapes of host_proto/workflow_use.rs once
// `fillUses` has put back what the host leaves out, the form of a use, what a save sends (the keys of one kind only), the row label, and the sentences. Pure code
// (no Tauri import, no React): src/lib/workflowUses.check.ts runs it under node and also holds the scans that keep these files from starting a run. A use is a
// label and a narrowing that nothing on the Desktop makes use of yet: it never says it starts, fences or confines anything.
import type { Say } from "./agentDefs.ts";
import type { Department, RecordRef, RepoChoice, Team } from "./teams.ts";

export type UseFolder = { path: string; repoId: string | null };
/** A use has no name (D43). An ikeTerm use has `workflow` and `folders`; a repo use has `repoId` and `fileName` (a label, never read from disk). */
export type WorkflowUse = {
  id: string;
  version: number;
  department: string;
  team: string | null;
  workflow: string | null;
  folders: UseFolder[];
  repoId: string | null;
  fileName: string | null;
  createdAt: string;
  updatedAt: string;
  workflowGone: boolean;
};
export type WorkflowUsesOk = { uses: WorkflowUse[]; unreadable: RecordRef[] };

// ---- the fill: the host leaves out `team`, `workflow`, `repoId`, `fileName` when unset, `workflowGone` when false and `unreadable` when empty ----

const rec = (x: unknown): Record<string, unknown> => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const strOrNull = (x: unknown): string | null => (typeof x === "string" ? x : null);
const num = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : 0);

export const fillUse = (x: unknown): WorkflowUse => {
  const u = rec(x);
  return {
    id: str(u.id),
    version: num(u.version),
    department: str(u.department),
    team: strOrNull(u.team),
    workflow: strOrNull(u.workflow),
    folders: Array.isArray(u.folders) ? u.folders.map((f) => ({ path: str(rec(f).path), repoId: strOrNull(rec(f).repoId) })) : [],
    repoId: strOrNull(u.repoId),
    fileName: strOrNull(u.fileName),
    createdAt: str(u.createdAt),
    updatedAt: str(u.updatedAt),
    workflowGone: u.workflowGone === true,
  };
};
/** The answer of `host_workflow_use_list`. */
export const fillUses = (answer: unknown): WorkflowUsesOk => ({
  uses: Array.isArray(rec(answer).uses) ? (rec(answer).uses as unknown[]).map(fillUse) : [],
  unreadable: Array.isArray(rec(answer).unreadable)
    ? (rec(answer).unreadable as unknown[]).map((r) => ({ id: str(rec(r).id), version: num(rec(r).version) }))
    : [],
});
/** The answer of `host_workflow_use_save`. */
export const fillUseOk = (answer: unknown): WorkflowUse => fillUse(rec(answer).workflowUse);
/** The names of the workflows in a repo's library (`library_list`): read as unknown, nothing else of it is used. */
export function workflowNames(lib: unknown): string[] {
  const items = rec(lib).items;
  return Array.isArray(items) ? items.filter((i) => rec(i).kind === "workflow" && typeof rec(i).name === "string").map((i) => str(rec(i).name)) : [];
}

// ---- the form ----

export type UseKind = "ikeTerm" | "repo";
export const FOLDERS_MAX = 4;
export type UseForm = { kind: UseKind; department: string; team: string; workflow: string; folders: string[]; repoId: string; fileName: string };
/** A record's form, or a new one. The folders are the host's answer (canonical); a new ikeTerm use starts with one empty folder box. */
export const useForm = (u: WorkflowUse | null): UseForm => ({
  kind: u && (u.repoId !== null || u.fileName !== null) ? "repo" : "ikeTerm",
  department: u?.department ?? "",
  team: u?.team ?? "",
  workflow: u?.workflow ?? "",
  folders: u ? u.folders.map((f) => f.path) : [""],
  repoId: u?.repoId ?? "",
  fileName: u?.fileName ?? "",
});
export const sameUseForm = (a: UseForm, b: UseForm): boolean => JSON.stringify(a) === JSON.stringify(b);
/** Choosing a kind clears the other kind's fields, so a mixed record is never built (AC238). */
export const withKind = (f: UseForm, kind: UseKind): UseForm =>
  kind === f.kind ? f : kind === "repo" ? { ...f, kind, workflow: "", folders: [] } : { ...f, kind, repoId: "", fileName: "", folders: [""] };
/** The Đội of a department. */
export const teamsOfDepartment = (teams: Team[], department: string): Team[] => teams.filter((t) => t.department === department);
/** Choosing another department clears an Đội that is not of it. */
export const withDepartment = (f: UseForm, department: string, teams: Team[]): UseForm => ({
  ...f,
  department,
  team: f.team !== "" && !teamsOfDepartment(teams, department).some((t) => t.id === f.team) ? "" : f.team,
});
/** The uses (and so the Việc-free records) that name an Đội or a department. */
export const usesNaming = (uses: WorkflowUse[], kind: "team" | "department", id: string): WorkflowUse[] =>
  uses.filter((u) => (kind === "team" ? u.team === id : u.department === id));

export type UseErrors = { department?: string; workflow?: string; folders?: string; repo?: string; fileName?: string };
/** What the owner still has to fill before Save (the host judges every other value, the folders included). */
export function useErrors(f: UseForm, say: Say): UseErrors {
  const e: UseErrors = {};
  if (f.department === "") e.department = say("Chọn phòng ban.");
  if (f.kind === "ikeTerm") {
    if (f.workflow === "") e.workflow = say("Chọn quy trình.");
    const n = f.folders.filter((p) => p.trim() !== "").length;
    if (n === 0) e.folders = say("Cần ít nhất một thư mục.");
    // a blank box before a filled one would move the host's "mục n" off the box it names, so it is not sent that way
    else if (
      f.folders
        .slice(
          0,
          f.folders.reduce((at, p, i) => (p.trim() !== "" ? i : at), -1),
        )
        .some((p) => p.trim() === "")
    )
      e.folders = say("Có ô thư mục trống nằm giữa các ô đã điền: điền hoặc bỏ ô đó.");
  } else {
    if (f.repoId === "") e.repo = say("Chọn repo.");
    if (f.fileName.trim() === "") e.fileName = say("Nhập tên file quy trình.");
  }
  return e;
}

// ---- what is sent ----

export type UseSave = {
  id?: string;
  version: number;
  department: string;
  team?: string;
  workflow?: string;
  folders?: string[];
  repoId?: string;
  fileName?: string;
};
/**
 * `host_workflow_use_save`'s argument: `id`, `version`, `department` and the keys of the chosen kind only (an ikeTerm use: `team`, `workflow`, `folders`; a repo use: `team`,
 * `repoId`, `fileName`), a key with no value left out. The folders are in the order shown, trimmed. The file name is trimmed and **not** normalised: it names a file and the
 * host compares it exactly (D91).
 */
export function useSaveArgs(last: WorkflowUse | null, f: UseForm): UseSave {
  const a: UseSave = { ...(last ? { id: last.id } : {}), version: last?.version ?? 0, department: f.department };
  if (f.team !== "") a.team = f.team;
  if (f.kind === "ikeTerm") {
    if (f.workflow !== "") a.workflow = f.workflow;
    const folders = f.folders.map((p) => p.trim()).filter((p) => p !== "");
    if (folders.length > 0) a.folders = folders;
  } else {
    if (f.repoId !== "") a.repoId = f.repoId;
    if (f.fileName.trim() !== "") a.fileName = f.fileName.trim();
  }
  return a;
}
export const deleteUseArgs = (u: { id: string; version: number }): { id: string; version: number } => ({ id: u.id, version: u.version });

/**
 * The record holds what the save asked for. The folders compare as a set of paths: the trimmed folders sent against the paths the re-read record holds. The host stores each
 * folder canonical, sorted and without duplicates; a path that is not already in that form does not match, and then the screen is not sure and shows the host's own message once
 * (decision 11). Never a count alone: a stale edit that changed /a to /b, or a create that met a use with the same key and other folders, must not close as a success.
 */
export function sameUseContent(u: WorkflowUse, s: UseSave): boolean {
  const sent = [...new Set((s.folders ?? []).map((p) => p.trim()).filter((p) => p !== ""))].sort();
  const held = [...new Set(u.folders.map((f) => f.path))].sort();
  return (
    u.department === s.department &&
    u.team === (s.team ?? null) &&
    u.workflow === (s.workflow ?? null) &&
    u.repoId === (s.repoId ?? null) &&
    u.fileName === (s.fileName ?? null) &&
    JSON.stringify(sent) === JSON.stringify(held)
  );
}
/** The record a save was about: the one with its id, or for a new one the one that holds the same department, Đội, workflow, repo and file name (the host's own duplicate rule). */
export function findSentUse(rows: WorkflowUse[], s: UseSave): WorkflowUse | undefined {
  return s.id
    ? rows.find((r) => r.id === s.id)
    : rows.find(
        (r) =>
          r.department === s.department &&
          r.team === (s.team ?? null) &&
          r.workflow === (s.workflow ?? null) &&
          r.repoId === (s.repoId ?? null) &&
          r.fileName === (s.fileName ?? null),
      );
}
/** What a read changed against the record the owner last saw: the labels of the fields, never their values; the folders compare by path. */
export function useChanged(a: WorkflowUse, b: WorkflowUse, say: Say): string[] {
  const out: string[] = [];
  if (a.department !== b.department) out.push(say("Phòng ban"));
  if (a.team !== b.team) out.push(say("Đội"));
  if (a.workflow !== b.workflow) out.push(say("Quy trình"));
  if (JSON.stringify(a.folders.map((f) => f.path)) !== JSON.stringify(b.folders.map((f) => f.path))) out.push(say("Thư mục"));
  if (a.repoId !== b.repoId) out.push(say("Repo"));
  if (a.fileName !== b.fileName) out.push(say("Tên file quy trình"));
  return out;
}
export const sameUseRecord = (a: WorkflowUse, b: WorkflowUse): boolean => useChanged(a, b, (k) => k).length === 0;

// ---- the row label (D93) ----

export type UseLists = { workflows: { id: string; name: string; stages?: number }[] | null; departments: Department[]; teams: Team[]; repos: RepoChoice[] };
/** The words that make a use's row: the workflow (or the file name), the repo of a repo use, the department, the Đội or "cả phòng ban"; an id the lists do not name is the id. */
export function useLabel(u: WorkflowUse, l: UseLists, say: Say): string {
  const dept = l.departments.find((d) => d.id === u.department)?.name ?? u.department;
  const team = u.team === null ? say("cả phòng ban") : (l.teams.find((t) => t.id === u.team)?.name ?? u.team);
  const parts: string[] = [];
  if (u.repoId !== null || u.fileName !== null) {
    parts.push(u.fileName ?? "", l.repos.find((r) => r.id === u.repoId)?.name ?? u.repoId ?? "");
  } else {
    const name = l.workflows?.find((w) => w.id === u.workflow)?.name ?? u.workflow ?? "";
    parts.push(u.workflowGone ? `${name} (${say("quy trình đã mất")})` : name);
  }
  parts.push(dept, team);
  return parts.filter((p) => p !== "").join(" · ");
}
/** The folders of a row: their paths as the host answered them. */
export const folderLine = (u: WorkflowUse): string => u.folders.map((f) => f.path).join(", ");

// ---- sentences: a folder narrows a start made from the use; it gives no run a folder or a right, and fences nothing (AC237) ----

export function useWords(say: Say) {
  return {
    folders: say("Một lần chạy làm từ cách dùng này bị từ chối nếu nằm ngoài các thư mục này."),
    noRights: say("Thư mục không cấp cho lần chạy nào thư mục hay quyền nào."),
    noStart: say("Không có gì bắt đầu từ màn hình này."),
    repoLabel: say("Đây chỉ là nhãn: host không bao giờ chạy quy trình riêng của repo và không đọc file của nó. Bạn tự chạy nó trong phiên Claude của mình."),
    gone: say("quy trình đã mất"),
    deleteGone: say("Cách dùng này sẽ mất vĩnh viễn. Các lần chạy đã làm từ nó không bị đụng tới."),
  };
}

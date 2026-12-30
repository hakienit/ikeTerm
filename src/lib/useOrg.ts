// The Đội, departments and workflow uses of this machine's host (docs/v2-agent-definitions-spec.md 24.1 decisions 4, 5 and 12, IKE-347): the one hook that reads and
// writes them, with the lists the screens pick from (agents, the host's Roles, workflows). Reads are numbered (an older answer never overwrites a newer one) and every answer
// goes through a `fill…` of the pure libs before anything reads it. No timer, no event, no write on mount; no call carries a `hostId`. Every command this file sends is
// a literal of `OrgCmd` below, through the one typed wrapper `ask` (src/lib/workflowUses.check.ts scans for it). Nothing here starts a run.
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { applies, capOf, fillDefs, type AgentDef } from "@/lib/agentDefs";
import {
  fillDepartmentOk,
  fillDepartments,
  fillTeamOk,
  fillTeams,
  findSent,
  hostFormDepartment,
  hostFormTeam,
  recordEffect,
  sameDepartmentContent,
  sameTeamContent,
  folderRepo,
  hasUnnamed,
  repoChoices,
  type Department,
  type DepartmentSave,
  type FolderRepo,
  type RepoChoice,
  type RecordRef,
  type Team,
  type TeamSave,
} from "@/lib/teams";
import { asHostError, type HostError, type WorkItem } from "@/lib/viec";
import { readItems, type ItemsRead } from "@/lib/viecPoll";
import { fillUseOk, fillUses, findSentUse, sameUseContent, workflowNames, type UseSave, type WorkflowUse } from "@/lib/workflowUses";
import { itemList } from "@/lib/useViec";
import { unreadable } from "./framework.ts";

/** Every command this file may send. The scan reads this union. */
type OrgCmd =
  | "host_team_list"
  | "host_team_save"
  | "host_team_delete"
  | "host_department_list"
  | "host_department_save"
  | "host_department_delete"
  | "host_workflow_use_list"
  | "host_workflow_use_save"
  | "host_workflow_use_delete"
  | "host_agent_def_list"
  | "role_list"
  | "workflow_list"
  | "library_list"
  | "recent_repos"
  | "repo_id_of_folder"
  | "repo_main_worktree";
/** The one place a command name is a variable. No `hostId` key is ever built. */
const ask = (cmd: OrgCmd, args?: Record<string, unknown>): Promise<unknown> => invoke<unknown>(cmd, args);

export type Phase = "off" | "loading" | "old" | "forbidden" | "error" | "ready";
type Slot<T> = { phase: Phase; error: HostError | null; data: T };
const loading = <T>(data: T): Slot<T> => ({ phase: "loading", error: null, data });
type TeamData = { rows: Team[]; unreadable: RecordRef[] };
type DepartmentData = { rows: Department[]; unreadable: RecordRef[] };
type UseData = { rows: WorkflowUse[]; unreadable: RecordRef[] };
const noTeams: TeamData = { rows: [], unreadable: [] };
const noDepartments: DepartmentData = { rows: [], unreadable: [] };
const noUses: UseData = { rows: [], unreadable: [] };
type Lookup<T> = { done: boolean; list: T | null; error: string | null };
/** `stages` is kept only when it is 0: the host lists a workflow that cannot be read so. */
export type Workflow = { id: string; name: string; stages?: number };

/** Which list a part's phase comes from, so a refusal is named by the list that was refused. */
export type PartList = "teams" | "departments" | "uses";
export type PartState = { phase: Phase; error: HostError | null; from: PartList | null };
/** The worst of the reads of a part: still reading, then "old", then `forbidden`, then another error. */
function worst(all: [PartList, Slot<unknown>][]): PartState {
  for (const p of ["loading", "old", "forbidden", "error"] as const) {
    const hit = all.find(([, s]) => s.phase === p);
    if (hit) return { phase: p, error: hit[1].error, from: hit[0] };
  }
  return { phase: "ready", error: null, from: null };
}

/** What a write came to: the host's words when it refused (shown once as text), and the record the form becomes (the answer, or the re-read record that equals what was sent). */
export type Write<T> = { error: string | null; record: T | null };
export type OrgNeed = "all" | "picker";

/**
 * `on`: the screen is open (the Framework section, or the Việc dialog). `need` "all": the three org lists are read at once (they decide the tabs) and the agent, Role and
 * workflow lists when `lookups` names a part that needs them. `need` "picker": the agent list first, then the three org lists after it answered a list, then the Roles and the
 * workflows.
 */
export function useOrg(on: boolean, need: OrgNeed, lookups: string | null = null) {
  const [teams, setTeams] = useState<Slot<TeamData>>(() => loading(noTeams));
  const [departments, setDepartments] = useState<Slot<DepartmentData>>(() => loading(noDepartments));
  const [uses, setUses] = useState<Slot<UseData>>(() => loading(noUses));
  const [agents, setAgents] = useState<Slot<AgentDef[]>>(() => loading([]));
  const [roles, setRoles] = useState<Lookup<unknown[]>>({ done: false, list: null, error: null });
  const [workflows, setWorkflows] = useState<Lookup<Workflow[]>>({ done: false, list: null, error: null });
  const [first, setFirst] = useState(false);
  const [busy, setBusy] = useState(false);
  // the failure of a read after a write, with the list it came from: only a good read of that list clears it
  const [readError, setReadError] = useState<{ key: string; message: string } | null>(null);
  // every read takes a number: an answer older than the last one applied is dropped (StrictMode runs an effect twice in a dev build)
  const seqs = useRef<Record<string, { taken: number; applied: number }>>({});
  const flying = useRef(false);
  // the sidebar's repos, for their names (AC68): read once while the screen is open, and only when a part asks
  const [sidebar, setSidebar] = useState<{ repos: FolderRepo[]; phase: "idle" | "loading" | "done" }>({ repos: [], phase: "idle" });
  const sidebarAsked = useRef(false);
  const readSidebar = useCallback(() => {
    if (sidebarAsked.current) return;
    sidebarAsked.current = true;
    setSidebar({ repos: [], phase: "loading" });
    void readSidebarRepos((repos) => setSidebar({ repos, phase: "loading" })).then(() => setSidebar((s) => ({ ...s, phase: "done" })));
  }, []);

  /** One numbered list read. A `first` read (the opening, Thử lại) moves the phase to an error; a read after a write keeps the data and says its failure in `readError`. */
  const run = useCallback(
    async <T>(key: string, cmd: OrgCmd, fill: (a: unknown) => T, put: (s: Slot<T>) => void, empty: T, firstRead: boolean): Promise<T | null> => {
      const s = (seqs.current[key] ??= { taken: 0, applied: 0 });
      const me = ++s.taken;
      try {
        const v = fill(await ask(cmd));
        if (!applies(s.applied, me)) return null;
        s.applied = me;
        put({ phase: "ready", error: null, data: v });
        setReadError((r) => (r?.key === key ? null : r));
        return v;
      } catch (e) {
        if (!applies(s.applied, me)) return null;
        s.applied = me;
        if (!firstRead) setReadError({ key, message: asHostError(e).message });
        else put({ phase: capOf(e), error: asHostError(e), data: empty });
        return null;
      }
    },
    [],
  );
  const readTeams = useCallback(
    (f: boolean) =>
      run(
        "teams",
        "host_team_list",
        (a) => {
          const r = fillTeams(a);
          return { rows: r.teams, unreadable: r.unreadable };
        },
        setTeams,
        noTeams,
        f,
      ),
    [run],
  );
  const readDepartments = useCallback(
    (f: boolean) =>
      run(
        "departments",
        "host_department_list",
        (a) => {
          const r = fillDepartments(a);
          return { rows: r.departments, unreadable: r.unreadable };
        },
        setDepartments,
        noDepartments,
        f,
      ),
    [run],
  );
  const readUses = useCallback(
    (f: boolean) =>
      run(
        "uses",
        "host_workflow_use_list",
        (a) => {
          const r = fillUses(a);
          return { rows: r.uses, unreadable: r.unreadable };
        },
        setUses,
        noUses,
        f,
      ),
    [run],
  );
  const readAgents = useCallback((f: boolean) => run("agents", "host_agent_def_list", (a) => fillDefs(a).agents, setAgents, [], f), [run]);
  const readRoles = useCallback(async () => {
    const s = (seqs.current.roles ??= { taken: 0, applied: 0 });
    const me = ++s.taken;
    let next: Lookup<unknown[]>;
    try {
      const got = await ask("role_list");
      next = { done: true, list: Array.isArray(got) ? got : [], error: null };
    } catch (e) {
      next = { done: true, list: null, error: String(e) };
    }
    if (applies(s.applied, me)) {
      s.applied = me;
      setRoles(next);
    }
  }, []);
  const readWorkflows = useCallback(async () => {
    const s = (seqs.current.workflows ??= { taken: 0, applied: 0 });
    const me = ++s.taken;
    let next: Lookup<Workflow[]>;
    try {
      const got = await ask("workflow_list");
      const list = Array.isArray(got)
        ? got
            .filter((w): w is Workflow => !!w && typeof (w as Workflow).id === "string" && typeof (w as Workflow).name === "string")
            .map((w) => ({ id: w.id, name: w.name, ...(unreadable(w) && { stages: 0 }) }))
        : [];
      next = { done: true, list, error: null };
    } catch (e) {
      next = { done: true, list: null, error: String(e) };
    }
    if (applies(s.applied, me)) {
      s.applied = me;
      setWorkflows(next);
    }
  }, []);

  const off = !on;
  const gone: PartState = { phase: "off", error: null, from: null };
  const teamPart = off
    ? gone
    : worst([
        ["teams", teams],
        ["departments", departments],
      ]);
  // a use names a department and an Đội, so it needs all three lists (AC224)
  const usePart = off
    ? gone
    : worst([
        ["uses", uses],
        ["teams", teams],
        ["departments", departments],
      ]);
  // a part that needs the agent, Role and workflow lists reads them once its own lists have answered and its cap is there: an old host sees the three org calls and nothing else
  const lookup = lookups === "team" ? teamPart.phase : lookups === "use" ? usePart.phase : null;
  const allowed = on && need === "all" && lookups !== null && first && lookup !== "old" && lookup !== "off";

  // the three org lists when the Framework section opens: they decide the tabs
  useEffect(() => {
    if (!on || need !== "all") return;
    void Promise.all([readTeams(true), readDepartments(true), readUses(true)]).then(() => setFirst(true));
  }, [on, need, readTeams, readDepartments, readUses]);
  // the agent, Role and workflow lists when a part that needs them opens
  useEffect(() => {
    if (!allowed) return;
    void readAgents(true);
    void readRoles();
    void readWorkflows();
  }, [allowed, lookups, readAgents, readRoles, readWorkflows]);
  // the Việc dialog: the agent list first, the other lists only after it answered a list
  useEffect(() => {
    if (!on || need !== "picker") return;
    let live = true;
    void readAgents(true).then(async (defs) => {
      if (!live || defs === null) return;
      await Promise.all([readTeams(true), readDepartments(true), readUses(true)]);
      if (live) await Promise.all([readRoles(), readWorkflows()]);
    });
    return () => {
      live = false;
    };
  }, [on, need, readAgents, readTeams, readDepartments, readUses, readRoles, readWorkflows]);

  const retry = useCallback(
    (part: "team" | "use" | "agents") => {
      setReadError(null);
      if (part === "team") {
        setTeams((s) => ({ ...s, phase: "loading" }));
        setDepartments((s) => ({ ...s, phase: "loading" }));
        void readTeams(true);
        void readDepartments(true);
      } else if (part === "use") {
        setUses((s) => ({ ...s, phase: "loading" }));
        setTeams((s) => ({ ...s, phase: "loading" }));
        setDepartments((s) => ({ ...s, phase: "loading" }));
        void readUses(true);
        void readTeams(true);
        void readDepartments(true);
      } else {
        setAgents((s) => ({ ...s, phase: "loading" }));
        void readAgents(true);
        void readRoles();
        void readWorkflows();
      }
    },
    [readTeams, readDepartments, readUses, readAgents, readRoles, readWorkflows],
  );
  /** The picker's lists again (AC246: after a refusal, an agent may have been paused meanwhile). Nothing is sent. */
  const again = useCallback(async () => {
    await Promise.all([readAgents(false), readTeams(false), readUses(false)]);
    await Promise.all([readRoles(), readWorkflows()]);
  }, [readAgents, readTeams, readUses, readRoles, readWorkflows]);

  /**
   * One write at a time: a second click while one is in flight sends nothing. Refused or not, the list of its own kind is read again. A save refused `exists` whose
   * re-read record now holds what was sent is no error (the retried save); the screen never matches the text of an `exists` and never sends again by itself.
   */
  const mutate = useCallback(
    async <R extends { id: string }>(o: {
      cmd: OrgCmd;
      args: object;
      fill: ((a: unknown) => R) | null;
      reread: () => Promise<R[] | null>;
      /** A refused write or delete reads the other lists too (a use may have been made elsewhere): the decision 5 "the lists". */
      alsoOnRefusal?: () => Promise<unknown>;
      nowHolds: ((rows: R[]) => R | null) | null;
    }): Promise<Write<R>> => {
      if (flying.current) return { error: null, record: null };
      flying.current = true;
      setBusy(true);
      let out: Write<R> = { error: null, record: null };
      let exists = false;
      try {
        const got = await ask(o.cmd, { args: o.args });
        out = { error: null, record: o.fill ? o.fill(got) : null };
      } catch (e) {
        const he = asHostError(e);
        out = { error: he.message, record: null };
        exists = he.code === "exists";
      }
      setReadError(null);
      const rows = await o.reread();
      if (out.error !== null && o.alsoOnRefusal) await o.alsoOnRefusal();
      if (exists && rows && o.nowHolds) {
        const now = o.nowHolds(rows);
        if (now) out = { error: null, record: now };
      }
      flying.current = false;
      setBusy(false);
      return out;
    },
    [],
  );
  const others = useCallback(
    async () => void (await Promise.all([readTeams(false), readDepartments(false), readUses(false)])),
    [readTeams, readDepartments, readUses],
  );
  const rowsOf = useCallback(async <R>(p: Promise<{ rows: R[] } | null>) => (await p)?.rows ?? null, []);

  const saveTeam = useCallback(
    (args: TeamSave) =>
      mutate<Team>({
        cmd: "host_team_save",
        args,
        fill: fillTeamOk,
        reread: () => rowsOf(readTeams(false)),
        nowHolds: (rows) => {
          const t = findSent(rows, args);
          return t && sameTeamContent(t, hostFormTeam(args)) ? t : null;
        },
      }),
    [mutate, rowsOf, readTeams],
  );
  const deleteTeam = useCallback(
    (args: { id: string; version: number }) =>
      mutate<Team>({ cmd: "host_team_delete", args, fill: null, reread: () => rowsOf(readTeams(false)), alsoOnRefusal: others, nowHolds: null }),
    [mutate, rowsOf, readTeams, others],
  );
  const saveDepartment = useCallback(
    (args: DepartmentSave) =>
      mutate<Department>({
        cmd: "host_department_save",
        args,
        fill: fillDepartmentOk,
        reread: () => rowsOf(readDepartments(false)),
        nowHolds: (rows) => {
          const d = findSent(rows, args);
          return d && sameDepartmentContent(d, hostFormDepartment(args)) ? d : null;
        },
      }),
    [mutate, rowsOf, readDepartments],
  );
  const deleteDepartment = useCallback(
    (args: { id: string; version: number }) =>
      mutate<Department>({
        cmd: "host_department_delete",
        args,
        fill: null,
        reread: () => rowsOf(readDepartments(false)),
        alsoOnRefusal: others,
        nowHolds: null,
      }),
    [mutate, rowsOf, readDepartments, others],
  );
  const saveUse = useCallback(
    (args: UseSave) =>
      mutate<WorkflowUse>({
        cmd: "host_workflow_use_save",
        args,
        fill: fillUseOk,
        reread: () => rowsOf(readUses(false)),
        nowHolds: (rows) => {
          const u = findSentUse(rows, args);
          return u && sameUseContent(u, args) ? u : null;
        },
      }),
    [mutate, rowsOf, readUses],
  );
  const deleteUse = useCallback(
    (args: { id: string; version: number }) =>
      mutate<WorkflowUse>({ cmd: "host_workflow_use_delete", args, fill: null, reread: () => rowsOf(readUses(false)), alsoOnRefusal: others, nowHolds: null }),
    [mutate, rowsOf, readUses, others],
  );

  const settled = roles.done && workflows.done;
  return {
    /** The three org lists have answered once: no tab shows before (decision 4). */
    first: on && need === "all" && first,
    teamPart,
    usePart,
    teams: teams.data.rows,
    teamsUnreadable: teams.data.unreadable,
    departments: departments.data.rows,
    departmentsUnreadable: departments.data.unreadable,
    uses: uses.data.rows,
    usesUnreadable: uses.data.unreadable,
    agents: { phase: off ? ("off" as Phase) : agents.phase, error: agents.error, defs: agents.data },
    hostRoles: roles.list,
    rolesError: roles.error,
    workflows: workflows.list,
    workflowsError: workflows.error,
    /** The Việc dialog offers the picker only when the agent, Đội and use lists have each answered a list (AC243). */
    picker: on && need === "picker" && agents.phase === "ready" && teams.phase === "ready" && uses.phase === "ready" && settled,
    busy,
    readError: readError?.message ?? null,
    sidebar: { ...sidebar, read: readSidebar },
    retry,
    again,
    saveTeam,
    deleteTeam,
    saveDepartment,
    deleteDepartment,
    saveUse,
    deleteUse,
  };
}
export type OrgApi = ReturnType<typeof useOrg>;

// ---- a form over a record the host holds (the rules of 22.1 decision 8, for each record) ----

/**
 * The state of one form: what the owner typed over the last answer. A read that lands while it is dirty keeps the typed values (`keep`) or, when the content changed elsewhere,
 * holds the new record in `pending` until the owner picks (`adopt` "Dùng bản trên host", `keepMine` "Giữ bản của tôi"). Not while the form's own save is going.
 */
export function useRecordDraft<T, F>(
  row: T | null,
  o: { toForm: (r: T | null) => F; same: (a: T, b: T) => boolean; eq: (a: F, b: F) => boolean; busy: boolean },
) {
  const [st, setSt] = useState(() => ({ form: o.toForm(row), base: row, pending: null as T | null }));
  const [seen, setSeen] = useState(row);
  const dirty = !o.eq(st.form, o.toForm(st.base));
  if (row !== seen && !o.busy) {
    setSeen(row);
    const eff = recordEffect(dirty, st.base, row, o.same);
    setSt(eff === "adopt" ? { form: o.toForm(row), base: row, pending: null } : eff === "keep" ? { ...st, base: row, pending: null } : { ...st, pending: row });
  }
  return {
    form: st.form,
    base: st.base,
    pending: st.pending,
    dirty,
    set: (p: Partial<F>) => setSt((s) => ({ ...s, form: { ...s.form, ...p } })),
    /** The form becomes this record (a save's answer, "Dùng bản trên host", Hủy sửa). */
    adopt: (r: T | null) => setSt({ form: o.toForm(r), base: r, pending: null }),
    /** "Giữ bản của tôi": the typed values stay and the next save carries the host's version. */
    keepMine: () => setSt((s) => ({ ...s, base: s.pending, pending: null })),
  };
}

/**
 * The record a form is editing, kept when a re-read drops it: the form stays open on the last answer (the host then refuses a save with its own words) and is never unmounted
 * with the owner's typing in it. `id`: the record under edit (`null` for none or a new one); `found`: the record the list holds for it now.
 */
export function useKeptRow<T extends { id: string }>(id: string | null, found: T | null): T | null {
  const [kept, setKept] = useState<T | null>(null);
  if (found && found !== kept) setKept(found);
  return found ?? (id !== null && kept?.id === id ? kept : null);
}

// ---- the Việc, read page by page on the owner's click ----

export type ItemRead = { phase: "idle" | "loading" | "done"; items: WorkItem[]; next: string | null; stopped: "cap" | "deadline" | null; error: string | null };
const noRead: ItemRead = { phase: "idle", items: [], next: null, stopped: null, error: null };
/**
 * `host_item_list`, no status, 200 a page, by the rule of 24.1 decision 3, only when `read` is called (a click): never at mount, never after a refusal by itself. `read(true)`
 * continues from where the last read stopped ("Đọc tiếp"). Each call takes a number and an older run's answer is dropped. The result never claims to be complete.
 */
export function useItemRead() {
  const [state, setState] = useState<ItemRead>(noRead);
  const taken = useRef(0);
  const last = useRef<ItemRead>(noRead);
  useEffect(
    () => () => {
      taken.current = -1; // the screen closed: no answer is used
    },
    [],
  );
  const read = useCallback((more: boolean) => {
    const me = ++taken.current;
    const from = more ? (last.current.next ?? undefined) : undefined;
    const kept = more ? last.current.items : [];
    setState({ ...(more ? last.current : noRead), phase: "loading", error: null });
    const done = (r: ItemsRead<WorkItem> | null) => {
      if (r === null || taken.current !== me) return;
      const seen = new Set(kept.map((i) => i.id));
      const next: ItemRead = {
        phase: "done",
        items: [...kept, ...r.items.filter((i) => !seen.has(i.id))],
        next: r.next ?? null,
        stopped: r.stopped ?? null,
        error: r.error ? r.error.message : null,
      };
      last.current = next;
      setState(next);
    };
    void readItems<WorkItem>((req) => itemList(req), { from, live: () => taken.current === me }).then(done);
  }, []);
  return { state, read };
}

/** The repo of a folder of this machine for the repo picker, or `null` outside a repo (a command that fails counts as that). No host is asked. */
export async function readFolderRepo(path: string) {
  const id = await ask("repo_id_of_folder", { path }).catch(() => null);
  if (typeof id !== "string") return null;
  const main = await ask("repo_main_worktree", { path }).catch(() => null);
  return folderRepo(path, id, typeof main === "string" ? main : null);
}
/** The sidebar's repos that have a repo id: `put` gets those answered so far, in the sidebar's order, so one on a dead mount does not hide the others. */
async function readSidebarRepos(put: (repos: FolderRepo[]) => void) {
  // it reads the app's own state file: if that fails there is no sidebar to offer
  const paths = await ask("recent_repos").catch(() => null);
  const slots: (FolderRepo | null)[] = [];
  await Promise.all(
    (Array.isArray(paths) ? (paths as string[]) : []).map(async (path, i) => {
      slots[i] = await readFolderRepo(path);
      put(slots.filter((r) => r !== null)); // `filter` passes over the answers not in yet
    }),
  );
}
/** The names of the repo ids a screen shows: the sidebar's repos, then the uses' folders. An id with no name asks for the sidebar (AC68). */
export function useRepoNames(org: OrgApi, shown: (string | null)[]): RepoChoice[] {
  const { repos, read } = org.sidebar;
  const names = repoChoices(repos, org.uses);
  // while the uses are on the way, one of them may still name the id
  const unnamed = org.usePart.phase !== "loading" && hasUnnamed(shown, names);
  useEffect(() => {
    if (unnamed) read();
  }, [unnamed, read]);
  return names;
}

/** The names of a repo's own workflows (`library_list`, read-only), read when a path is given. `null` path: nothing is read. */
export function useRepoWorkflowNames(path: string | null) {
  const [got, setGot] = useState<{ path: string; names: string[]; error: string | null } | null>(null);
  useEffect(() => {
    if (!path) return;
    let live = true;
    ask("library_list", { scope: "repo", repo: path }).then(
      (lib) => live && setGot({ path, names: workflowNames(lib), error: null }),
      (e) => live && setGot({ path, names: [], error: String(e) }),
    );
    return () => {
      live = false;
    };
  }, [path]);
  return path && got?.path === path ? got : null;
}

// The agent definitions of this machine's host (docs/v2-agent-definitions-spec.md 22.3, IKE-346). One read when the Roles part opens, on a retry and after
// each write of its own: no timer, no event. No call carries a `hostId`: the host is this machine's, and `host_agent_def_list` refuses any other.
// `role_list` is read only after the list answered, so an old or remote host sees the one call and nothing else. Nothing is sent by itself: a write is
// a call of the owner's button.
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  applies,
  capOf,
  fillDef,
  fillDefs,
  hostForm,
  roleDiff,
  roleSync,
  sameContent,
  sendableRole,
  secretField,
  type AgentDef,
  type AgentField,
  type AgentUnreadable,
  type MoveTarget,
  type RoleSync,
  type SaveArgs,
} from "@/lib/agentDefs";
import type { Role } from "@/lib/framework";
import { asHostError, type HostError } from "@/lib/viec";

export type Phase = "off" | "loading" | "old" | "forbidden" | "error" | "ready";
/** What a write came to: the host's words when it refused (shown as text), and the record the form becomes (the host's answer, or the re-read record that equals what was sent). */
export type Write = { error: string | null; agent: AgentDef | null };
export type PushStop = { secret: string } | { error: string } | { cancelled: true } | { same: true };
export type AgentDefsApi = {
  phase: Phase;
  /** The coded error of the list (`forbidden`, `no_host` ...), shown as text. */
  error: HostError | null;
  defs: AgentDef[];
  fields: AgentField[];
  unreadable: AgentUnreadable[];
  /** The host's Roles as it answered, `null` when `role_list` was refused or not read; `rolesError` is its text. */
  hostRoles: unknown[] | null;
  rolesError: string | null;
  /** The text of a read that failed after the screen was ready (the re-read after a write): the data stay, and the section's alert says it. */
  readError: string | null;
  /** A write is in flight: every write button waits. */
  busy: boolean;
  retry: () => void;
  save: (args: SaveArgs) => Promise<Write>;
  move: (args: { role: string; version: number; to: MoveTarget }) => Promise<Write>;
  /** Reads the host's Roles again and answers them (`null` when refused). */
  rolesAgain: () => Promise<unknown[] | null>;
  /**
   * The push of one saved Role (decision 6): the secret check, `role_list` again, the owner's confirmation chosen from that read, `role_save`, then both
   * lists again. `confirm` shows the owner what changes and answers whether to go on.
   */
  push: (role: Role, confirm: (sync: RoleSync, fields: string[]) => Promise<boolean>) => Promise<PushStop | null>;
};

type Fresh = { defs: AgentDef[]; roles: unknown[] | null };

/** `on` is whether the Roles part is shown; off, the hook calls nothing. */
export function useAgentDefs(on: boolean): AgentDefsApi {
  const [phase, setPhase] = useState<Phase>("loading");
  const [error, setError] = useState<HostError | null>(null);
  const [defs, setDefs] = useState<AgentDef[]>([]);
  const [fields, setFields] = useState<AgentField[]>([]);
  const [unreadable, setUnreadable] = useState<AgentUnreadable[]>([]);
  const [hostRoles, setHostRoles] = useState<unknown[] | null>(null);
  const [rolesError, setRolesError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // every read takes a number: an answer older than the last one applied is dropped (StrictMode runs an effect twice in a dev build)
  const taken = useRef(0);
  const applied = useRef(0);
  const rolesTaken = useRef(0);
  const rolesApplied = useRef(0);
  const flying = useRef(false);

  const readRoles = useCallback(async (): Promise<{ list: unknown[] | null; why: string | null }> => {
    const me = ++rolesTaken.current;
    let list: unknown[] | null = null;
    let why: string | null = null;
    try {
      const got = await invoke<unknown>("role_list", {});
      list = Array.isArray(got) ? got : [];
    } catch (e) {
      why = String(e);
    }
    if (applies(rolesApplied.current, me)) {
      rolesApplied.current = me;
      setHostRoles(list);
      setRolesError(why);
    }
    return { list, why };
  }, []);
  const rolesAgain = useCallback(async () => (await readRoles()).list, [readRoles]);

  /**
   * The list, then `role_list`. Resolves with what was read, or `null` when the list failed or a newer read took over. Only a `first` read (the opening, Thử lại)
   * may move the phase to an error: a read that follows a write keeps the phase and the last data, and says its failure in `readError`.
   */
  const read = useCallback(
    async (first = false): Promise<Fresh | null> => {
      const me = ++taken.current;
      try {
        const ok = fillDefs(await invoke<unknown>("host_agent_def_list", {}));
        if (!applies(applied.current, me)) return null;
        applied.current = me;
        setReadError(null);
        setDefs(ok.agents);
        setFields(ok.fields);
        setUnreadable(ok.unreadable);
        setError(null);
        setPhase("ready");
        const { list } = await readRoles();
        return { defs: ok.agents, roles: list };
      } catch (e) {
        if (!applies(applied.current, me)) return null;
        applied.current = me;
        if (!first) {
          setReadError(asHostError(e).message);
          return null;
        }
        const cap = capOf(e);
        setError(asHostError(e));
        setPhase(cap);
        return null;
      }
    },
    [readRoles],
  );

  useEffect(() => {
    if (on) void read(true);
  }, [on, read]);

  const retry = useCallback(() => (setPhase("loading"), void read(true)), [read]);

  /** One write at a time: a second click while one is in flight sends nothing. Refused or not, both lists are read again. */
  const write = useCallback(
    async (cmd: string, args: SaveArgs | { role: string; version: number; to: MoveTarget }): Promise<Write> => {
      if (flying.current) return { error: null, agent: null };
      flying.current = true;
      setBusy(true);
      let out: Write = { error: null, agent: null };
      let exists = false;
      try {
        out = { error: null, agent: fillDef(await invoke<unknown>(cmd, { args })).agent };
      } catch (e) {
        const he = asHostError(e);
        out = { error: he.message, agent: null };
        exists = he.code === "exists";
      }
      const fresh = await read();
      // a stale version or a definition already there (`exists`): when the host now holds what was sent, nothing went wrong (AC199)
      if (exists && cmd === "host_agent_def_save" && fresh) {
        const sent = args as SaveArgs;
        const now = fresh.defs.find((d) => d.role === sent.role);
        if (now && sameContent(now, hostForm(sent))) out = { error: null, agent: now };
      }
      flying.current = false;
      setBusy(false);
      return out;
    },
    [read],
  );

  const push = useCallback(
    async (role: Role, confirm: (sync: RoleSync, fields: string[]) => Promise<boolean>): Promise<PushStop | null> => {
      if (flying.current) return { cancelled: true };
      const sendable = sendableRole(role);
      const bad = secretField(sendable);
      if (bad) return { secret: bad };
      flying.current = true;
      setBusy(true);
      try {
        const got = await readRoles();
        if (got.list === null) return { error: got.why ?? "" };
        const sync = roleSync(role, got.list);
        if (sync === "same") return { same: true };
        if (!(await confirm(sync, roleDiff(role, got.list)))) return { cancelled: true };
        try {
          await invoke("role_save", { role: sendable });
          return null;
        } catch (e) {
          return { error: String(e) };
        }
      } finally {
        await read();
        flying.current = false;
        setBusy(false);
      }
    },
    [read, readRoles],
  );

  const save = useCallback((args: SaveArgs) => write("host_agent_def_save", args), [write]);
  const move = useCallback((args: { role: string; version: number; to: MoveTarget }) => write("host_agent_def_move", args), [write]);

  return {
    phase: on ? phase : "off",
    error,
    defs,
    fields,
    unreadable,
    hostRoles,
    rolesError,
    readError,
    busy,
    retry,
    save,
    move,
    rolesAgain,
    push,
  };
}

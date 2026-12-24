// The calls for the record of a run (docs/v3-home-operations-spec.md 4G.9, IKE-388): the only file that asks a host for one. Nothing here keeps a record
// past the screen it is on. Decisions and words are in transcript.ts.
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tr } from "@/lib/i18n";
import type { Task, Execution } from "@/lib/tasks";
import { badRecord, readRound, refusal, type TranscriptEntry, type TranscriptPage } from "@/lib/transcript";
import { createFlights, createPoller } from "@/lib/viecPoll";
import { LOCAL_HOST } from "@/lib/workflows";

const at = (hostId: string) => (hostId === LOCAL_HOST ? {} : { hostId });

function kept(answer: unknown): { keep: boolean; left: boolean } {
  const a = (answer ?? {}) as { keep?: unknown; left?: unknown };
  if (typeof a.keep !== "boolean") throw badRecord();
  // the host says how many it could not remove
  return { keep: a.keep, left: typeof a.left === "number" && a.left > 0 };
}

/** The setting of a host; sends no `keep` key. */
export async function readKeep(hostId: string): Promise<{ keep: boolean }> {
  return { keep: kept(await invoke("host_transcript_keep", at(hostId))).keep };
}

/** Sets it. The only place in `src/` that sends `keep`. */
export async function writeKeep(hostId: string, keep: boolean): Promise<{ keep: boolean; left: boolean }> {
  return kept(await invoke("host_transcript_keep", { ...at(hostId), keep }));
}

/**
 * Whether this host has records (the cap, on or off), asked once for a host, a `stamp` and a connection, while `on`. False before the answer, for a
 * host before records and for no host; any other refusal is true, so the button stays and the dialog says why.
 */
export function useHasRecords(hostId: string, on: boolean, stamp: number): boolean {
  const [has, setHas] = useState<Record<string, boolean>>({});
  const asked = useRef("");
  useEffect(() => {
    if (!on) {
      asked.current = "";
      return;
    }
    const key = `${hostId}|${stamp}`;
    if (asked.current === key) return;
    asked.current = key;
    const said = (v: boolean) => setHas((h) => ({ ...h, [hostId]: v }));
    readKeep(hostId).then(
      () => said(true),
      (e) => said(!["host_too_old", "no_host"].includes(refusal(tr, e).code)),
    );
  }, [hostId, on, stamp]);
  return has[hostId] ?? false;
}

type TaskRead = { task: Task; executions: Execution[] };
const tasks = createFlights<TaskRead>();

/** The Task of the dialog, read once (`task_get`). */
export function useRecordTask(hostId: string, task: string) {
  const [read, setRead] = useState<{ task: Task | null; executions: Execution[]; error: string | null; done: boolean }>({
    task: null,
    executions: [],
    error: null,
    done: false,
  });
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let live = true;
    tasks
      .run(`${hostId}|${task}`, turn, () => invoke<TaskRead>("task_get", { ...at(hostId), id: task }))
      .then(
        (d) => live && setRead({ task: d.task, executions: d.executions ?? [], error: null, done: true }),
        (e) => live && setRead({ task: null, executions: [], error: refusal(tr, e).message, done: true }),
      );
    return () => void (live = false);
  }, [hostId, task, turn]);
  const retry = () => {
    setRead((r) => ({ ...r, error: null, done: false }));
    setTurn((t) => t + 1);
  };
  return { ...read, retry };
}

export type Reading = {
  /** Null before the first answer; "not_found" for a run that is gone. */
  state: string | null;
  reason?: string;
  entries: TranscriptEntry[];
  /** The first round of pages is over: what comes after it is new to the reader. */
  settled: boolean;
  /** The host's words; nothing is read until `retry`. */
  error: string | null;
};

const EMPTY: Reading = { state: null, entries: [], settled: false, error: null };
const pages = createFlights<unknown>();

/** Reads the record of one run, and on while it goes; `execution` null reads nothing. Key the component by the execution. */
export function useTranscript({ hostId, hostName, execution }: { hostId: string; hostName: string; execution: string | null }) {
  const [read, setRead] = useState<Reading>(EMPTY);
  const [turn, setTurn] = useState(0);
  /** The `n` of the last entry held: a new reader goes on after it. */
  const held = useRef(0);
  const count = useRef(0);
  useEffect(() => {
    if (!execution) return;
    let stopped = false;
    /** The first round is a press (the dialog opened, or "Thử lại") and may connect a host; a timed one never does. */
    let pressed = true;
    const live = () => !stopped && !document.hidden;
    const take = (p: TranscriptPage) => {
      const gone = p.state === "none";
      held.current = gone ? 0 : (p.entries.at(-1)?.n ?? held.current);
      count.current = gone ? 0 : count.current + p.entries.length;
      setRead((r) => ({
        state: p.state,
        reason: p.reason,
        entries: gone ? [] : p.entries.length ? [...r.entries, ...p.entries] : r.entries,
        settled: r.settled,
        error: null,
      }));
      if (p.state !== "going" && p.next === undefined) poller.stop();
    };
    const poller = createPoller({
      every: 3000,
      setTimer: (f, ms) => setTimeout(f, ms),
      clearTimer: (h) => clearTimeout(h),
      run: async () => {
        const press = pressed;
        pressed = false;
        try {
          if (!press && hostId !== LOCAL_HOST && !(await invoke<string[]>("hosts_connected")).includes(hostId))
            throw { code: "no_host", message: tr("{name}: chưa nối", { name: hostName }) };
          await readRound({
            after: held.current,
            held: count.current,
            fetch: (after) => pages.run(`${hostId}|${execution}|${after}`, 0, () => invoke("host_transcript_get", { ...at(hostId), execution, after })),
            take,
            live,
          });
          if (live()) setRead((r) => (r.settled ? r : { ...r, settled: true }));
        } catch (e) {
          if (stopped) return;
          poller.stop();
          const { code, message } = refusal(tr, e);
          if (code === "not_found") {
            held.current = 0;
            count.current = 0;
            setRead({ ...EMPTY, state: "not_found", settled: true });
          } else setRead((r) => ({ ...r, error: message })); // a failed first round is not the first round: the pages after "Thử lại" move no reader
        }
      },
    });
    const seen = () => (document.hidden ? poller.hide() : poller.show());
    document.addEventListener("visibilitychange", seen);
    seen();
    return () => {
      stopped = true;
      poller.stop();
      document.removeEventListener("visibilitychange", seen);
    };
  }, [hostId, hostName, execution, turn]);
  const retry = () => {
    setRead((r) => ({ ...r, error: null }));
    setTurn((t) => t + 1);
  };
  return { ...read, retry };
}

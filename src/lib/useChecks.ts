// The "Kiểm tra" of one folder on one host (V4-3): read when it opens, when the host tells of a check or of an ended lần chạy there, and on
// "Làm mới" (AC27). No timer asks the host. Mounted again for another folder or host, so nothing of the last one is left.
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { checksGate, fillChecks, fillResults, gateOfError, isCheckEvent, isRunEnd, reader, SANDBOX_SAVED, withRuns, type ChecksGate } from "@/lib/checks";
import { hostArgs } from "@/lib/hostMonitors";
import type { Task, TaskEvent } from "@/lib/tasks";
import { asHostError } from "@/lib/viec";
import { LOCAL_HOST } from "@/lib/workflows";
import type { CheckEvent, CheckResults, CheckRun, HostStatus } from "@/types";

/** A Task view knows its folder; a Việc knows the Lượt giao whose folder it is. null: a Việc with none. */
export type ChecksSource = { folder: string } | { task: string } | null;

/** Whether the host fences the checks of the repo; null until it has said. Asked again each time `readAt` moves, so a failed read is not the last, and
 * when the window gets the focus or a sandbox is saved in Settings. The last answer stands until a newer one comes. */
export function useCanFence(hostId: string, repo: string | null, readAt: number): boolean | null {
  const [canFence, setCanFence] = useState<boolean | null>(null);
  // the questions are numbered: an answer counts unless a later one's is in, so reads faster than the host do not starve it
  const asked = useRef(0);
  const answered = useRef(0);
  useEffect(() => {
    if (!repo) return;
    const ask = () => {
      const n = ++asked.current;
      invoke("host_check_list", { ...hostArgs(hostId), args: { repo } }).then(
        (a) => {
          if (n < answered.current) return;
          answered.current = n;
          setCanFence(fillChecks(a).canFence);
        },
        () => {},
      );
    };
    ask();
    const again = ["focus", SANDBOX_SAVED];
    again.forEach((e) => window.addEventListener(e, ask));
    return () => again.forEach((e) => window.removeEventListener(e, ask));
  }, [hostId, repo, readAt]);
  return canFence;
}

export function useChecks(hostId: string, source: ChecksSource, off: boolean, item?: string) {
  const [gate, setGate] = useState<ChecksGate | null>(null);
  /** With `gate` "old": this machine's host's system, or what a refusal said (the app chose its words by the asked host's system). */
  const [old, setOld] = useState<{ os?: string | null; said?: string }>({});
  const [folder, setFolder] = useState<string | null>(null);
  const [results, setResults] = useState<CheckResults | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** A press the host refused. */
  const [problem, setProblem] = useState<{ stop: boolean; why: string } | null>(null);
  const [reading, setReading] = useState(false);
  const [sending, setSending] = useState(false);
  /** When `results` came: the screen's clock is at least this. */
  const [readAt, setReadAt] = useState(0);
  const busy = useRef(false);

  // the folder is found once, then kept for the pushes to be compared with
  const [{ read, folderOf }] = useState(() => {
    let at: string | null = null;
    const read = reader(async () => {
      setReading(true);
      try {
        const status = await invoke<HostStatus>("host_status").catch(() => null);
        const found = checksGate(status, hostId === LOCAL_HOST);
        setGate(found);
        if (found === "old") setOld({ os: status?.os });
        if (found !== "go" || !source) return;
        at ??= "folder" in source ? source.folder : (await invoke<{ task: Task }>("task_get", { ...hostArgs(hostId), id: source.task })).task.cwd;
        setFolder(at);
        setResults(fillResults(await invoke("host_check_results", { ...hostArgs(hostId), args: { folder: at } })));
        setReadAt(Date.now());
        setError(null);
      } catch (e) {
        const { code, message } = asHostError(e);
        const found = gateOfError(code);
        if (found) setGate(found);
        else setError(message);
        // a remote host's age is told only by the refusal: `os` of `host_status` is this machine's
        if (found === "old") setOld({ said: message });
      } finally {
        setReading(false);
      }
    });
    return { read, folderOf: () => at };
  });

  useEffect(() => {
    void read(false);
    const checks = listen<CheckEvent>("checks-changed", (e) => isCheckEvent(e.payload, hostId, folderOf()) && void read(true));
    const runs = listen<TaskEvent>("task-event", (e) => isRunEnd(e.payload, hostId, folderOf()) && void read(true));
    return () => {
      void checks.then((un) => un());
      void runs.then((un) => un());
    };
  }, [hostId, read, folderOf]);

  // the host is ready again: what was read may be old
  const wasOff = useRef(off);
  useEffect(() => {
    if (wasOff.current && !off) void read(true);
    wasOff.current = off;
  }, [off, read]);

  /** One press at a time; a refusal is said on the part. */
  async function press(stop: boolean, send: () => Promise<void>) {
    if (busy.current) return false;
    busy.current = true;
    setSending(true);
    setProblem(null);
    try {
      await send();
      return true;
    } catch (e) {
      setProblem({ stop, why: asHostError(e).message });
      return false;
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  return {
    gate: off && gate === "go" ? ("down" as const) : gate,
    old,
    folder,
    results,
    error,
    problem,
    reading,
    readAt,
    sending,
    refresh: () => {
      setProblem(null);
      void read(true);
    },
    /** Without `names` every check; `[""]` is the preparing command. True: the host took it. */
    run: (names?: string[]) =>
      press(false, async () => {
        const answer = await invoke<{ runs?: CheckRun[] }>("host_check_run", {
          ...hostArgs(hostId),
          args: { folder: folderOf(), ...(names && { names }), ...(item && { item }) },
        });
        setResults((r) => r && withRuns(r, answer?.runs ?? []));
      }),
    /** The row reads "Đã dừng" when the host tells so. */
    stop: (id: string) => void press(true, () => invoke("host_check_stop", { ...hostArgs(hostId), args: { id } })),
  };
}

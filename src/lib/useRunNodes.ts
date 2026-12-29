import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { gateOfError, reader } from "@/lib/checks";
import { textStamp, type NodeText, type RunLine, type RunNode, type RunNodes, type RunNodeText } from "@/lib/runGraph";
import { asHostError } from "@/lib/viec";
import { LOCAL_HOST, type WorkflowRun } from "@/lib/workflows";

/** `old`: the host has no `wfrun.nodes` yet. `down`: it is not ready. `error` or `down` beside `data`: the drawing is the one before. */
export type RunNodesRead = { data: RunNodes | null; error: string | null; old: boolean; down: boolean };

/**
 * The graph of one run, while its canvas is open (AC19): read on open, whenever the run itself was read anew (`useWorkflowRuns` does that on a
 * push about it and when its host is connected again) and on `refresh`, never on a timer. Mount one per run.
 */
export function useRunNodes(hostId: string, run: WorkflowRun): RunNodesRead & { refresh: () => void } {
  const [read, setRead] = useState<RunNodesRead>({ data: null, error: null, old: false, down: false });
  // one read at a time, so an older answer never overwrites a newer one
  const [ask] = useState(() =>
    reader(async () => {
      try {
        const data = await invoke<RunNodes>("host_wfrun_nodes", hostId === LOCAL_HOST ? { id: run.id } : { hostId, id: run.id });
        setRead({ data, error: null, old: false, down: false });
      } catch (e) {
        const { code, message } = asHostError(e);
        const old = code === "host_too_old";
        const down = gateOfError(code) === "down";
        setRead((r) => ({ data: old ? null : r.data, error: old || down ? null : message, old, down }));
      }
    }),
  );
  const seen = useRef(run);
  useEffect(() => {
    void ask(seen.current !== run);
    seen.current = run;
  }, [ask, run]);
  return { ...read, refresh: () => void ask(true) };
}

/** The most lines `events.page` gives at once. */
const PAGE = 1000;

/**
 * The lines of the run in its host's event log, for "Lịch sử" (14.6). Read when the first panel that wants them opens, and after that only what
 * came since, when the run was read anew. `lines` null: not read yet. Ids, states and times only; no text of a node is in them.
 */
export function useRunLines(
  hostId: string,
  run: WorkflowRun,
  wanted: boolean,
): { lines: RunLine[] | null; reading: boolean; error: string | null; retry: () => void } {
  const [read, setRead] = useState<{ lines: RunLine[] | null; reading: boolean; error: string | null }>({ lines: null, reading: false, error: null });
  const [ask] = useState(() => {
    // the last line of the log this page has seen
    let head: number | null = null;
    return reader(async () => {
      const page = (more: { after?: number; before?: number }) =>
        invoke<{ events: RunLine[]; head: number } | null>("events_page", {
          page: { kinds: ["wfrun."], search: run.id, limit: PAGE, ...more },
          ...(hostId === LOCAL_HOST ? {} : { hostId }),
        });
      setRead((r) => ({ ...r, reading: true }));
      try {
        const since = head;
        const got = await page(since === null ? {} : { after: since });
        let lines = got?.events ?? [];
        // a long run: one page more, back from the oldest of the first
        if (since === null && lines.length === PAGE) lines = lines.concat((await page({ before: Math.min(...lines.map((l) => l.seq)) }))?.events ?? []);
        head = got?.head ?? 0;
        setRead((r) => ({ lines: [...(r.lines ?? []), ...lines], reading: false, error: null }));
      } catch (e) {
        setRead((r) => ({ lines: r.lines, reading: false, error: asHostError(e).message }));
      }
    });
  });
  const seen = useRef<WorkflowRun | null>(null);
  useEffect(() => {
    if (!wanted || seen.current === run) return;
    seen.current = run;
    void ask(true);
  }, [ask, run, wanted]);
  return { ...read, retry: () => void ask(true) };
}

/** `answer` without `input`: the first read. `whole`: the prompt "Xem toàn bộ" asked for, shown in the input's place. */
export type NodeTextRead = { answer: RunNodeText | null; whole: NodeText | null; reading: boolean; error: string | null; down: boolean };
const NOTHING: NodeTextRead = { answer: null, whole: null, reading: false, error: null, down: false };

/**
 * The text of one node (AC21), for the panel that is open: read when it opens and when the node has something new, never before. It lives as long
 * as the panel does: nothing is kept after it closes. Mount one per node.
 */
export function useNodeText(hostId: string, run: string, node: RunNode): NodeTextRead & { readWhole: () => void; retry: () => void } {
  const [read, setRead] = useState<NodeTextRead>(NOTHING);
  // the newest ask: an older answer that comes after it is dropped
  const newest = useRef(0);
  const readable = node.kind !== "fork" && node.kind !== "join";

  /** `fresh`: the node has something new, so what stands there is of before and goes. */
  async function ask(whole: boolean, fresh = false) {
    const mine = ++newest.current;
    // every read says it is one: it can take as long as 90 s
    setRead((r) => ({ ...(fresh ? NOTHING : r), reading: true }));
    const args = { id: run, node: node.id, ...(whole ? { whole: true } : {}), ...(hostId === LOCAL_HOST ? {} : { hostId }) };
    try {
      const answer = await invoke<RunNodeText>("host_wfrun_node_text", args);
      if (mine !== newest.current) return;
      const shown = read.answer;
      if (!whole || answer.state !== "ok") return setRead({ ...NOTHING, answer });
      // a newer lần chạy began since the panel was read: what is on screen is read again (14.3)
      if (!shown || answer.execution !== shown.execution || answer.round !== shown.round || answer.attempt !== shown.attempt) return void ask(false, true);
      setRead({ ...NOTHING, answer: shown, whole: answer.input ?? null });
    } catch (e) {
      if (mine !== newest.current) return;
      const { code, message } = asHostError(e);
      const down = gateOfError(code) === "down";
      setRead((r) => ({ ...r, reading: false, error: down ? null : message, down }));
    }
  }

  const stamp = textStamp(node);
  const asked = useRef<string | null>(null);
  useEffect(() => {
    if (!readable || asked.current === stamp) return;
    asked.current = stamp;
    void ask(false, true);
  }, [readable, stamp]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...read, readWhole: () => void ask(true), retry: () => void ask(false) };
}

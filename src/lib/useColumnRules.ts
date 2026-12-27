// The column rules of the picked repo, read from the local host (docs/v1-8-column-rules-spec.md 12.10 F2). No timer: it reads on mount, when the repo changes,
// when the window takes focus, after its own writes and when the board asks (`reload`). The card's refusal line rides the board's own poll.
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { BoardColumn } from "@/lib/boardColumns";
import { matchBoards, type ColumnRule, type ColumnRulesOk, type RuleSave } from "@/lib/columnRules";
import { asHostError } from "@/lib/viec";
import { LOCAL_HOST, WORKFLOWS_CHANGED, type WorkflowSummary } from "@/lib/workflows";

// `tick` is the number of the read that was sent (the value of `reload`'s counter then), so a screen can tell the newest read from the one it kept while a reload is out
type Read = { repo: string; tick: number; rules: ColumnRule[] } | { repo: string; tick: number; error: string };

export type ColumnRulesApi = {
  /** `null` until the first read of this repo, and when the host answers that it has no column rules. */
  rules: ColumnRule[] | null;
  error: string | null;
  loading: boolean;
  /** The host answered that it holds no column rules (the cap went away): the screens hide. */
  noCap: boolean;
  /** The newest read of this repo has answered (a rule list or an error): false while a read sent by `reload` is out, though `rules` still holds the read before it. */
  settled: boolean;
  /** The host's workflows; `null` until read, and after a failed read (`flowsError`; the next reload reads again). */
  flows: WorkflowSummary[] | null;
  flowsError: boolean;
  /** Every folder of `framework.boards` has been asked which repo it is: until then `keys` and `old` may be short, so nothing that needs them goes ahead. */
  keysReady: boolean;
  /** The keys of `framework.boards` that are this repo, and their columns together (several keys may map to one repo). */
  keys: string[];
  old: BoardColumn[];
  reload: () => void;
  save: (a: RuleSave) => Promise<ColumnRule>;
  approve: (id: string, approvalHash: string) => Promise<ColumnRule>;
  disable: (id: string) => Promise<ColumnRule>;
  remove: (id: string) => Promise<void>;
};

/** A host call of the rule commands: `{ args }` and no `hostId` (the local host's). A rejection is always a `{ code, message }`. */
async function call<T>(cmd: string, args: object): Promise<T> {
  try {
    return await invoke<T>(cmd, { args });
  } catch (e) {
    throw asHostError(e);
  }
}

export function useColumnRules({ cap, repo, boards }: { cap: boolean; repo: string; boards: Record<string, BoardColumn[]> | undefined }): ColumnRulesApi {
  const [read, setRead] = useState<Read | null>(null);
  const [noCap, setNoCap] = useState(false);
  const [tick, setTick] = useState(0);
  const [flows, setFlows] = useState<WorkflowSummary[] | null>(null);
  const [flowsError, setFlowsError] = useState(false);
  const [mains, setMains] = useState<Record<string, string | null>>({});
  const seq = useRef(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (!cap) return;
    const me = ++seq.current;
    invoke<ColumnRulesOk | null>("host_column_rule_list", { args: repo ? { repo } : {} }).then(
      (r) => {
        if (me !== seq.current) return;
        setNoCap(r === null);
        setRead(r === null ? null : { repo, tick, rules: r.rules });
      },
      (e) => me === seq.current && setRead({ repo, tick, error: asHostError(e).message }),
    );
  }, [cap, repo, tick]);
  useEffect(() => {
    if (!cap) return;
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [cap, reload]);

  useEffect(() => {
    if (!cap || !repo || flows !== null) return;
    let live = true;
    setFlowsError(false);
    invoke<WorkflowSummary[]>("workflow_list").then(
      (w) => live && setFlows(w),
      () => live && setFlowsError(true),
    );
    return () => {
      live = false;
    };
  }, [cap, repo, flows, tick]);

  // a put wrote a workflow of this machine's host: the list is stale, and a rule that uses it waits for a new approval
  useEffect(() => {
    const stale = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== LOCAL_HOST) return;
      setFlows(null);
      reload();
    };
    window.addEventListener(WORKFLOWS_CHANGED, stale);
    return () => window.removeEventListener(WORKFLOWS_CHANGED, stale);
  }, [reload]);

  // the folders of the old set, asked once each: the host says which repo a folder is the main worktree of
  const folders = Object.keys(boards ?? {});
  const folderKey = folders.join("\n");
  useEffect(() => {
    if (!cap) return;
    let live = true;
    for (const path of folderKey ? folderKey.split("\n") : []) {
      if (path in mains) continue;
      invoke<string | null>("repo_main_worktree", { path }).then(
        (m) => live && setMains((x) => ({ ...x, [path]: m })),
        () => live && setMains((x) => ({ ...x, [path]: null })),
      );
    }
    return () => {
      live = false;
    };
    // `mains` is read to skip what is known; it must not restart the loop
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cap, folderKey]);
  const keys = matchBoards(
    folders,
    folders.map((k) => mains[k] ?? null),
    repo,
  );

  const mine = read && read.repo === repo ? read : null;
  const write = async <T>(f: () => Promise<T>) => {
    try {
      return await f();
    } finally {
      reload();
    }
  };
  return {
    rules: mine && "rules" in mine ? mine.rules : null,
    error: mine && "error" in mine ? mine.error : null,
    loading: cap && !noCap && mine === null,
    noCap,
    settled: read !== null && read.repo === repo && read.tick === tick,
    flows,
    flowsError,
    keysReady: folders.every((k) => k in mains),
    keys,
    old: keys.flatMap((k) => boards?.[k] ?? []),
    reload,
    save: (a) => write(() => call<{ rule: ColumnRule }>("host_column_rule_save", a).then((r) => r.rule)),
    approve: (id, approvalHash) => write(() => call<{ rule: ColumnRule }>("host_column_rule_approve", { id, approvalHash }).then((r) => r.rule)),
    disable: (id) => write(() => call<{ rule: ColumnRule }>("host_column_rule_disable", { id }).then((r) => r.rule)),
    remove: (id) => write(() => call<null>("host_column_rule_delete", { id }).then(() => undefined)),
  };
}

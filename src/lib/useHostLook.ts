// What the workflow editor reads of a host (V4-5, 13.6 and 13.7): its copy of one workflow, and the check names of this machine's lists.
// Read when asked for, after a put and on a retry: nothing polls.
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { fillChecks } from "./checks";
import { hostArgs } from "./hostMonitors";
import { asHostError } from "./viec";
import type { FrameworkWorkflow } from "./framework";
import { hostImport } from "./workflows";
import { fillLook, type HostLook } from "./workflowPut";

export type HostLookApi = { read: HostLook; again: () => Promise<HostLook>; retry: () => void };

/** `hostId` null reads nothing. */
export function useHostLook(hostId: string | null, id: string): HostLookApi {
  const key = `${hostId}\n${id}`;
  const [held, setHeld] = useState<{ key: string; read: HostLook }>({ key: "", read: null });
  // an answer to an older read must not replace a newer one
  const turn = useRef(0);
  const again = useCallback(async () => {
    if (!hostId) return null;
    const me = ++turn.current;
    const read = await invoke("host_workflow_look", { ...hostArgs(hostId), args: { id } }).then(
      (answer): HostLook => ({ look: fillLook(answer) }),
      (e): HostLook => asHostError(e),
    );
    if (me === turn.current) setHeld({ key: `${hostId}\n${id}`, read });
    return read;
  }, [hostId, id]);
  useEffect(() => void again(), [again]);
  const retry = () => (setHeld({ key: "", read: null }), void again());
  return { read: held.key === key ? held.read : null, again, retry };
}

/** The names of the checks of this machine's lists, for the field to offer. A read that fails offers none: any name can be typed. */
export function useCheckNames(on: boolean): string[] {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    if (!on) return;
    invoke("host_check_list", { args: {} }).then(
      (answer) => setNames(fillChecks(answer).lists.flatMap((l) => l.checks.map((c) => c.name))),
      () => {},
    );
  }, [on]);
  return names;
}

/** How many nodes the workflow's graph would have. Unknown while it is not asked, and when the command cannot read the draft. */
export function useNodeCount(workflow: FrameworkWorkflow, wanted: boolean): number | undefined {
  const [count, setCount] = useState<number>();
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    invoke<number>("workflow_nodes", { workflow: hostImport({ roles: [], workflows: [workflow] }).workflows[0] }).then(
      (n) => live && setCount(n),
      () => live && setCount(undefined),
    );
    return () => void (live = false);
  }, [workflow, wanted]);
  return wanted ? count : undefined;
}

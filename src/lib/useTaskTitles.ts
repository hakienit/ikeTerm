import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { lookedUp, NO_PHONES, toAsk, type Phones } from "@/lib/phoneDecider";
import { LOCAL_HOST } from "@/lib/workflows";

/**
 * The titles of the Tasks among `ids`, rows of `hostId` (IKE-492). Its list is read when an id shows that was not looked up yet: nothing polls.
 * ponytail: the 500 newest Tasks, the most a host lists; an older one reads by its short id. `task_get` per id if that is ever met.
 */
export function useTaskTitles(hostId: string, ids: readonly (string | undefined)[]): Phones {
  const [held, setHeld] = useState(NO_PHONES);
  const ask = toAsk(true, ids, held);
  useEffect(() => {
    if (!ask) return;
    invoke<{ id: string; title: string }[]>("task_list", hostId === LOCAL_HOST ? { limit: 500 } : { limit: 500, hostId }).then(
      (list) => {
        const rows = list.map((t) => ({ id: t.id, name: t.title }));
        setHeld((h) => new Map([...h, ...lookedUp(ask.split(" "), rows)]));
      },
      () => {},
    );
  }, [ask]); // eslint-disable-line react-hooks/exhaustive-deps
  return held;
}

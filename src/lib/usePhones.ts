import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { lookedUp, NO_PHONES, toAsk, type Phones } from "./phoneDecider";
import { LOCAL_HOST } from "./workflows";

/**
 * The names of the phones among `ids`, rows of `hostId`. Read when an id shows that was not looked up yet: nothing polls. `seen`: what the ids
 * came in; a read that failed is asked again when that is read again.
 */
export function usePhones(hostId: string, ids: readonly (string | undefined)[], seen?: unknown): Phones {
  const [held, setHeld] = useState(NO_PHONES);
  const local = hostId === LOCAL_HOST;
  const ask = toAsk(local, ids, held);
  useEffect(() => {
    if (!ask) return;
    invoke<{ devices?: { id: string; name: string }[] }>("phone_web_status").then(
      ({ devices }) => Array.isArray(devices) && setHeld((h) => new Map([...h, ...lookedUp(ask.split(" "), devices)])),
      () => {},
    );
  }, [ask, seen]);
  return local ? held : NO_PHONES;
}

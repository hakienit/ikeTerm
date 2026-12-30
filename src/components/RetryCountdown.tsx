import { useCallback, useSyncExternalStore } from "react";
import { tr } from "@/lib/i18n";
import { countdownWord, secondsLeft, untilDue, type RetryWait } from "@/lib/retry";

/** "còn mm:ss" of a step that waits. All on the page are told by one timer, which stops when no step has time left. */
export function RetryCountdown({ retry }: { retry: RetryWait }) {
  // every read of the run makes a new object: only its time and wait start the listening again
  const { at, wait } = retry;
  const subscribe = useCallback((told: () => void) => untilDue({ at, wait }, told), [at, wait]);
  const left = useSyncExternalStore(subscribe, () => secondsLeft(retry, Date.now()));
  return <>{countdownWord(tr, left)}</>;
}

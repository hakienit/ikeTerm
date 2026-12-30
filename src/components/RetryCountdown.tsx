import { useCallback, useSyncExternalStore } from "react";
import { tr } from "@/lib/i18n";
import { countdownWord, onSecond, secondsLeft, type RetryWait } from "@/lib/retry";

/** "còn mm:ss" of a step that waits. All on the page are told by one timer, which stops when no step has time left. */
export function RetryCountdown({ retry }: { retry: RetryWait }) {
  const subscribe = useCallback(
    (told: () => void) => {
      if (!secondsLeft(retry, Date.now())) return () => {};
      const stop = onSecond(() => {
        told();
        if (!secondsLeft(retry, Date.now())) stop();
      });
      return stop;
    },
    [retry],
  );
  const left = useSyncExternalStore(subscribe, () => secondsLeft(retry, Date.now()));
  return <>{countdownWord(tr, left)}</>;
}

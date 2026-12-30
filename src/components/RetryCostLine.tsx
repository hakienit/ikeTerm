import { useEffect, useRef } from "react";
import { tr } from "@/lib/i18n";
import { approvalCost } from "@/lib/retry";
import { useHostLook } from "@/lib/useHostLook";

/**
 * Where a person approves what starts a workflow: a step of it is tried again, and what that may cost (17). Read from the host's own copy, the
 * one the host runs. `seen`: the data of the row; a read that failed is asked again when that is refreshed, never on a timer of its own.
 */
export function RetryCostLine({ hostId, workflow, seen, className }: { hostId: string; workflow: string; seen?: unknown; className?: string }) {
  const { read, again } = useHostLook(hostId, workflow);
  const cost = approvalCost(read);
  const failed = read !== null && cost === "unknown";
  const last = useRef(seen);
  // a look of a slow host outlasts a refresh: asked again while one is out, it would supersede every answer
  const out = useRef(false);
  useEffect(() => {
    if (last.current === seen) return;
    last.current = seen;
    if (!failed || out.current) return;
    out.current = true;
    void again().finally(() => (out.current = false));
  }, [seen, failed, again]);
  if (cost === null) return null;
  return (
    <span data-testid="retry-cost" className={className}>
      {cost === "unknown"
        ? tr("Chưa biết quy trình có bước tự thử lại hay không.")
        : tr("Có bước tự thử lại: một lần chạy có thể tốn gấp tới {n} lần.", { n: cost })}
    </span>
  );
}

import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { confirmDialog } from "@/components/ConfirmHost";
import { tr } from "@/lib/i18n";
import { submitPrompt } from "@/lib/paste";
import type { AgentInfo } from "@/types";

/**
 * One prompt per tab, sent when its agent turns idle. ponytail: lives in memory, so a restart drops it. Persist if
 * people queue long jobs. Closing the window or reloading asks first while prompts wait.
 */
export function useQueuedPrompts(agents: Record<string, AgentInfo>, setError: (message: string | null) => void) {
  const [queued, setQueued] = useState<Record<string, string>>({});
  const dropQueued = (id: string) => setQueued(({ [id]: _, ...rest }) => rest);
  /** Tabs whose prompt is being typed now: the effect runs again on every agent change and must not send twice. */
  const sending = useRef(new Set<string>());
  useEffect(() => {
    for (const [id, prompt] of Object.entries(queued)) {
      if (agents[id]?.status !== "idle" || sending.current.has(id)) continue;
      // Leaves the queue only once sent; a failed send stays queued and says why.
      sending.current.add(id);
      submitPrompt(id, prompt)
        .then(
          () => dropQueued(id),
          (e) => setError(String(e)),
        )
        .finally(() => sending.current.delete(id));
    }
  }, [agents, queued]);

  // ponytail: Cmd+Q on macOS skips the close event and is not guarded.
  const queuedCount = useRef(0);
  queuedCount.current = Object.keys(queued).length;
  useEffect(() => {
    const unlisten = getCurrentWindow().onCloseRequested(async (e) => {
      const count = queuedCount.current;
      // Cancel takes focus, so Enter or Esc keeps the window and the prompts.
      const quit =
        count === 0 ||
        (await confirmDialog(tr("Còn {count} prompt xếp hàng chưa gửi. Thoát sẽ mất chúng.", { count }), {
          title: tr("Thoát ikeTerm"),
          kind: "warning",
          okLabel: tr("Thoát"),
          cancelLabel: tr("Ở lại"),
        }));
      if (!quit) e.preventDefault();
    });
    return () => void unlisten.then((off) => off());
  }, []);

  /** Cmd+R (Ctrl+Shift+R) reloads the page. The open tabs are saved on every change and come back; queued prompts do not. */
  async function reloadApp() {
    const count = queuedCount.current;
    const go =
      count === 0 ||
      (await confirmDialog(tr("Còn {count} prompt xếp hàng chưa gửi. Tải lại sẽ mất chúng.", { count }), {
        title: tr("Tải lại ikeTerm"),
        kind: "warning",
        okLabel: tr("Tải lại"),
        cancelLabel: tr("Ở lại"),
      }));
    if (go) location.reload();
  }
  return { queued, setQueued, dropQueued, reloadApp };
}

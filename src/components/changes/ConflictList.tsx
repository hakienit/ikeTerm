/** Conflicted files of an open merge, on top of the Changes list: settle one with a side whole, open it to edit by hand,
 * or ask the worktree's Claude tab to resolve them all. The merge itself finishes from the merge note in the branch bar. */
import { Bot } from "lucide-react";
import { Button } from "@/components/ui/button";
import { tr } from "@/lib/i18n";
import { conflictPrompt } from "@/lib/review";
import { toast } from "@/lib/toast";
import { basename } from "@/lib/worktrees";
import type { ChangesState } from "@/components/changes/ChangesPanel";
import { FileIcon } from "@/components/changes/common";

export function ConflictList({ c }: { c: ChangesState }) {
  const { act, branches, conflicted, onAskClaude, openFile, running, target } = c;
  if (conflicted.length === 0) return null;
  const side = (file: string, s: "ours" | "theirs") =>
    void act("resolve", "git_resolve", { file, side: s }, () =>
      toast.success(s === "ours" ? tr("Giữ bản của mình cho {file}.", { file }) : tr("Lấy bản của họ cho {file}.", { file })),
    );
  return (
    <section aria-label="Conflict" className="px-3 py-2">
      <div className="flex items-center gap-2 px-2 pb-1 text-(length:--text-2xs) font-semibold tracking-[0.07em] text-state-error uppercase">
        Conflict
        <span className="tabular-nums">{conflicted.length}</span>
        <Button
          variant="ghost"
          size="xs"
          className="ml-auto normal-case tracking-normal"
          title={
            target
              ? tr("Dán vào {label}, không tự nhấn Enter", { label: target.label })
              : tr("Mở tab Claude ở worktree này rồi dán prompt, không tự nhấn Enter")
          }
          onClick={() =>
            onAskClaude(
              conflictPrompt(
                conflicted.map((x) => x.path),
                branches?.current ?? null,
                null,
              ),
            )
          }
        >
          <Bot data-icon="inline-start" />
          {tr("Nhờ Claude gỡ")}
        </Button>
      </div>
      <ul className="flex flex-col gap-0.5">
        {conflicted.map((x) => (
          <li key={x.path} className="flex items-center gap-1 rounded-md text-xs hover:bg-sidebar-accent/50">
            <Button
              type="button"
              variant="ghost"
              size="default"
              aria-label={x.path}
              title={tr("Mở merge 3 cột: chọn từng đoạn hoặc sửa tay")}
              className="flex h-auto min-w-0 flex-1 items-center justify-start gap-2 p-1 text-left text-xs font-normal"
              onClick={() => openFile(x.path, "merge")}
            >
              <span className="w-3 shrink-0 font-mono text-state-error">U</span>
              <FileIcon name={basename(x.path)} />
              <span className="min-w-0 flex-1 truncate">{x.path}</span>
            </Button>
            <Button
              variant="ghost"
              size="xs"
              disabled={running !== null}
              title={tr("Giữ nguyên file như ở branch hiện tại")}
              onClick={() => side(x.path, "ours")}
            >
              {tr("Của mình")}
            </Button>
            <Button
              variant="ghost"
              size="xs"
              disabled={running !== null}
              title={tr("Lấy nguyên file từ branch đang merge vào")}
              onClick={() => side(x.path, "theirs")}
            >
              {tr("Của họ")}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

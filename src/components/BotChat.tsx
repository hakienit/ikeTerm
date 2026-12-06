import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { LoaderCircle } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CodeBlock } from "@/components/ui/code-block";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { StartDialog, type FixedRun } from "@/components/WorkflowRunsView";
import type { BotAction } from "@/lib/bot";
import type { Framework } from "@/lib/framework";
import { tr } from "@/lib/i18n";
import type { BotState } from "@/lib/useBot";
import { cn } from "@/lib/utils";
import { LOCAL_HOST, runArgs, type WorkflowSummary } from "@/lib/workflows";

/** One proposal of the bot: all it would do, and its button. A Task is made, not started; a run opens the Run workflow dialog. */
function ActionCard({ a, done, busy, onApprove }: { a: BotAction; done?: string; busy: boolean; onApprove: () => void }) {
  return (
    <div className="grid gap-1.5 rounded-lg border bg-card p-2.5 text-sm" data-testid="bot-action">
      <span className="flex items-center gap-2">
        <Badge variant="outline">{a.type === "run" ? tr("Chạy quy trình") : tr("Task")}</Badge>
        <span className="truncate font-semibold">{a.type === "run" ? a.workflow : a.title}</span>
        {done ? (
          <span className="ml-auto text-xs text-muted-foreground">{done}</span>
        ) : (
          <Button size="xs" className="ml-auto" disabled={busy} onClick={onApprove}>
            {tr("Duyệt")}
          </Button>
        )}
      </span>
      <span className="font-mono text-xs text-muted-foreground">
        {a.cwd}
        {a.type === "run" && a.ticket && ` · ${a.ticket}`}
      </span>
      <CodeBlock className="max-h-40">{a.type === "run" ? a.task : a.prompt}</CodeBlock>
    </div>
  );
}

/** The bot (Phase 7, B1): ask in plain words; what it proposes waits for the user's approval here. Its words are plain text. */
export function BotChat({ bot, fw, repos }: { bot: BotState; fw: Framework; repos: string[] }) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  /** The card whose approval is being made: it is not approved twice. */
  const [approving, setApproving] = useState<string | null>(null);
  const [running, setRunning] = useState<{ key: string; fixed: FixedRun; workflows: WorkflowSummary[] } | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [bot.turns.length, bot.busy]);
  const send = () => {
    if (bot.busy || !message.trim()) return;
    void bot.ask(message, repos);
    setMessage("");
  };
  async function approve(key: string, a: BotAction) {
    if (approving) return;
    setApproving(key);
    setError(null);
    try {
      if (a.type === "task") {
        const t = await invoke<{ id: string }>("task_create", { title: a.title, prompt: a.prompt, cwd: a.cwd });
        bot.markDone(key, tr("Đã tạo task {id}", { id: t.id }));
      } else {
        const workflows = await invoke<WorkflowSummary[]>("workflow_list");
        setRunning({ key, workflows, fixed: { workflow: a.workflow, task: a.task, ticket: a.ticket, cwd: a.cwd, from: tr("Bot") } });
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setApproving(null);
    }
  }
  return (
    <div className="flex h-full min-h-80 flex-col gap-3" data-testid="bot-chat">
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
        {bot.turns.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {tr("Hỏi về quy trình, lần chạy và task của máy này, hoặc nhờ tạo task, chạy quy trình. Bot đề xuất; bạn duyệt.")}
          </p>
        )}
        {bot.turns.map((t, i) => (
          <div key={i} className={cn("grid max-w-[85%] gap-2", t.from === "user" ? "self-end" : "self-start")} data-testid={`bot-turn-${t.from}`}>
            <p className={cn("rounded-lg px-3 py-2 text-sm whitespace-pre-wrap", t.from === "user" ? "bg-primary text-primary-foreground" : "border bg-card")}>
              {t.text}
            </p>
            {t.actions?.map((a, j) => (
              <ActionCard key={j} a={a} done={bot.done[`${i}:${j}`]} busy={approving !== null} onApprove={() => void approve(`${i}:${j}`, a)} />
            ))}
            {t.refused?.map((r, j) => (
              <span key={j} className="text-xs text-state-waiting">
                {tr("Bỏ một đề xuất: {why}", { why: tr(r.text, r.params) })}
              </span>
            ))}
          </div>
        ))}
        {bot.busy && <LoaderCircle className="size-4 animate-spin text-muted-foreground" />}
        <div ref={end} />
      </div>
      {(error ?? bot.error) && <Alert variant="destructive">{error ?? bot.error}</Alert>}
      <div className="flex items-end gap-2">
        <Textarea
          rows={2}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          placeholder={tr("Hỏi bot…")}
          aria-label={tr("Tin nhắn cho bot")}
        />
        {bot.turns.length > 0 && !bot.busy && (
          <Button variant="ghost" onClick={bot.clear}>
            {tr("Cuộc trò chuyện mới")}
          </Button>
        )}
        {bot.busy ? (
          <Button variant="outline" onClick={bot.cancel}>
            {tr("Dừng")}
          </Button>
        ) : (
          <Button disabled={!message.trim()} onClick={send}>
            {tr("Gửi")}
          </Button>
        )}
      </div>
      {running && (
        <StartDialog
          fixed={running.fixed}
          fw={fw}
          repos={repos}
          hosts={[{ id: LOCAL_HOST, name: tr("Máy này"), state: { state: "connected" } }]}
          workflowsOf={() => running.workflows}
          needsFramework={[]}
          onImport={async () => {}}
          error={error}
          onClose={() => setRunning(null)}
          onStart={async (_host, workflow, task, cwd, o) => {
            const w = fw.workflows.find((x) => x.id === workflow) ?? { id: workflow, stages: [] };
            try {
              const run = await invoke<{ id: string }>("wfrun_start", {
                ...runArgs(w, task, cwd, fw, cwd, { ...o, ticket: running.fixed.ticket || undefined }),
              });
              bot.markDone(running.key, tr("Đã chạy {id}", { id: run.id }));
              setRunning(null);
            } catch (e) {
              setError(String(e));
            }
          }}
        />
      )}
    </div>
  );
}

/** The bot over any screen (Phase 7, B2): ⌘⇧K. The same conversation as Agents › Bot. */
export function BotPanel({ bot, fw, repos, onClose }: { bot: BotState; fw: Framework; repos: string[]; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex h-[70vh] max-w-2xl flex-col" data-testid="bot-panel">
        <DialogHeader>
          <DialogTitle>{tr("Bot")}</DialogTitle>
          <DialogDescription>{tr("Cùng cuộc trò chuyện với Agents › Bot.")}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1">
          <BotChat bot={bot} fw={fw} repos={repos} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { tr } from "@/lib/i18n";
import { workflowPrompt } from "@/lib/workflowPrompt";
import { basename } from "@/lib/worktrees";
import { cn } from "@/lib/utils";
import type { Library, Tab } from "@/types";

/** What the dialog asks for: where the prompt goes and how. The prompt is already built. */
export type WorkflowRun = {
  repo: string;
  prompt: string;
  where: { kind: "new" } | { kind: "tab"; tabId: string };
  how: "fill" | "send";
  /** The workflow this run starts, so a new worktree can be checked for it (null: the task goes to the repo's lead). */
  workflow: string | null;
};

export type RunTarget = {
  repo: string | null;
  /** A workflow to start on (null: let the repo's lead pick, or the first one). */
  workflow?: string | null;
  /** An open Claude tab to run in. Without it the run opens a new worktree. */
  tabId?: string | null;
};

type Props = {
  /** Null closes the dialog. */
  target: RunTarget | null;
  repos: string[];
  /** Open Claude tabs, to run in one of them. */
  claudeTabs: Tab[];
  onClose: () => void;
  onRun: (run: WorkflowRun) => void;
};

const option = "flex cursor-pointer items-start gap-2.5 rounded-lg border px-2.5 py-2 has-checked:border-ring has-checked:bg-muted/50";

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="relative grid gap-1.5 pl-8">
      <span aria-hidden className="absolute top-0 left-0 grid size-5 place-items-center rounded-full border bg-card text-[11px] text-muted-foreground">
        {n}
      </span>
      <span className="text-[12.5px] font-medium">{title}</span>
      {children}
    </div>
  );
}

/**
 * Starts one of a repo's workflows, or sends a task to the lead of a repo that runs its agents itself. The prompt shown
 * is the prompt sent. The user picks where (a new worktree or an open Claude tab) and whether it is typed for them to
 * check or sent at once. ikeTerm never types an approval or a mode command for the user.
 */
export function RunWorkflowDialog({ target, repos, claudeTabs, onClose, onRun }: Props) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        {target && <Form key={`${target.repo}|${target.workflow}|${target.tabId}`} target={target} repos={repos} claudeTabs={claudeTabs} onClose={onClose} onRun={onRun} />}
      </DialogContent>
    </Dialog>
  );
}

function Form({ target, repos, claudeTabs, onClose, onRun }: Omit<Props, "target"> & { target: RunTarget }) {
  const [repo, setRepo] = useState(target.repo && repos.includes(target.repo) ? target.repo : (repos[0] ?? ""));
  const [lib, setLib] = useState<Library>({ items: [], orchestration: null });
  const [workflow, setWorkflow] = useState(target.workflow ?? "");
  const [task, setTask] = useState("");
  const tabsOfRepo = claudeTabs.filter((t) => t.repo === repo && !t.exited);
  const [where, setWhere] = useState<"new" | "tab">(target.tabId ? "tab" : "new");
  const [tabId, setTabId] = useState(target.tabId ?? "");
  const [how, setHow] = useState<"fill" | "send">("fill");
  /** Send the task as plain text to the repo's lead. Starts on when the repo seems to orchestrate itself; the user decides. */
  const [toLead, setToLead] = useState<boolean | null>(null);

  useEffect(() => {
    let live = true;
    invoke<Library>("library_list", { scope: "repo", repo }).then(
      (next) => live && setLib(next),
      () => live && setLib({ items: [], orchestration: null }),
    );
    return () => {
      live = false;
    };
  }, [repo]);

  const detected = lib.orchestration !== null;
  const lead = toLead ?? detected;
  const workflows = lib.items.filter((i) => i.kind === "workflow");
  const picked = workflows.find((w) => w.name === workflow) ?? workflows[0];
  const tab = tabsOfRepo.find((t) => t.id === tabId) ?? tabsOfRepo[0];
  const where2 = where === "tab" && tab ? "tab" : "new";
  const prompt = useMemo(
    () => (lead ? task.trim() : picked ? workflowPrompt(tr, { name: picked.name, whenToUse: picked.whenToUse }, task) : ""),
    [lead, picked, task],
  );
  const ready = prompt !== "" && task.trim() !== "" && !!repo;

  function submit() {
    if (!ready) return;
    onRun({ repo, prompt, where: where2 === "tab" && tab ? { kind: "tab", tabId: tab.id } : { kind: "new" }, how, workflow: lead ? null : (picked?.name ?? null) });
    onClose();
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{lead ? tr("Gửi việc cho lead") : tr("Chạy workflow")}</DialogTitle>
        <DialogDescription>{tr("Workflow của repo chạy trong Claude Code. ikeTerm chỉ soạn prompt, bạn quyết định gửi.")}</DialogDescription>
      </DialogHeader>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Step n={1} title={tr("Repo và workflow")}>
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label={tr("Repo")} value={repo} onChange={(e) => setRepo(e.target.value)} className="h-8 rounded-lg border bg-background px-2 text-xs">
              {repos.map((r) => (
                <option key={r} value={r}>
                  {basename(r)}
                </option>
              ))}
            </select>
            {!lead && workflows.length > 0 && (
              <select aria-label="Workflow" value={picked?.name ?? ""} onChange={(e) => setWorkflow(e.target.value)} className="h-8 rounded-lg border bg-background px-2 text-xs">
                {workflows.map((w) => (
                  <option key={w.name} value={w.name}>
                    {w.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          {!lead && picked?.whenToUse && <span className="text-[11.5px] text-muted-foreground">whenToUse: {picked.whenToUse}</span>}
          {!lead && workflows.length === 0 && <span className="text-xs text-state-error">{tr("Repo này chưa có workflow nào.")}</span>}
          {lib.orchestration && (
            <div role="note" className="rounded-lg border border-state-waiting/45 bg-state-waiting/8 px-2.5 py-2 text-xs leading-relaxed">
              <b className="text-state-waiting">{tr("Repo có vẻ tự điều phối.")}</b>{" "}
              {tr("Lead của repo tự chọn workflow: ikeTerm gợi ý gửi việc dạng văn bản thường, không gọi tên workflow, không gõ lệnh chế độ hay lời duyệt thay bạn.")}{" "}
              <span className="text-muted-foreground">{tr("Nhận ra từ: {signals}", { signals: lib.orchestration.signals.join(" · ") })}</span>
            </div>
          )}
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={lead} onChange={(e) => setToLead(e.target.checked)} />
            {tr("Gửi việc dạng văn bản thường cho lead của repo (không gọi tên workflow)")}
          </label>
        </Step>
        <Step n={2} title={tr("Việc cần làm")}>
          <Textarea autoFocus rows={3} value={task} onChange={(e) => setTask(e.target.value)} placeholder={tr("Việc agent cần làm")} />
        </Step>
        <Step n={3} title={tr("Chạy ở đâu")}>
          <label className={option}>
            <input type="radio" name="where" className="mt-1" checked={where2 === "new"} onChange={() => setWhere("new")} />
            <span className="grid text-[12.5px]">
              {tr("Worktree mới + tab Claude mới")}
              <span className="text-[11.5px] text-muted-foreground">{tr("Tách biệt với việc đang làm. Mặc định.")}</span>
            </span>
          </label>
          <label className={cn(option, tabsOfRepo.length === 0 && "pointer-events-none opacity-50")}>
            <input type="radio" name="where" className="mt-1" disabled={tabsOfRepo.length === 0} checked={where2 === "tab"} onChange={() => setWhere("tab")} />
            <span className="grid gap-1 text-[12.5px]">
              {tr("Tab Claude đang mở của repo")}
              <span className="text-[11.5px] text-muted-foreground">
                {tabsOfRepo.length === 0 ? tr("Repo này chưa có tab Claude nào đang mở.") : tr("Gửi ngay nếu tab rảnh, xếp hàng nếu tab đang bận.")}
              </span>
              {where2 === "tab" && tabsOfRepo.length > 0 && (
                <select aria-label={tr("Tab")} value={tab?.id ?? ""} onChange={(e) => setTabId(e.target.value)} className="h-8 rounded-lg border bg-background px-2 text-xs">
                  {tabsOfRepo.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>
              )}
            </span>
          </label>
        </Step>
        <Step n={4} title={tr("Cách gửi")}>
          <label className={option}>
            <input type="radio" name="how" className="mt-1" checked={how === "fill"} onChange={() => setHow("fill")} />
            <span className="grid text-[12.5px]">
              {tr("Điền vào ô nhập")}
              <span className="text-[11.5px] text-muted-foreground">{tr("Bạn đọc prompt rồi tự nhấn Enter.")}</span>
            </span>
          </label>
          <label className={option}>
            <input type="radio" name="how" className="mt-1" checked={how === "send"} onChange={() => setHow("send")} />
            <span className="grid text-[12.5px]">
              {tr("Gửi ngay")}
              <span className="text-[11.5px] text-muted-foreground">{tr("Prompt đi luôn. Dùng khi bạn đã biết prompt đúng.")}</span>
            </span>
          </label>
        </Step>
        <Step n={5} title={tr("Prompt sẽ gửi")}>
          <pre aria-label={tr("Prompt sẽ gửi")} className="max-h-40 overflow-auto rounded-lg border bg-background p-2.5 font-mono text-xs whitespace-pre-wrap">
            {prompt || tr("(nhập việc cần làm)")}
          </pre>
        </Step>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {tr("Hủy")}
          </Button>
          <Button type="submit" disabled={!ready}>
            {lead ? tr("Gửi cho lead") : tr("Chạy")}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}

import { PickSelect } from "@/components/PickSelect";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { jobStages, type Job, type RunLike } from "@/lib/jobs";
import { tr } from "@/lib/i18n";
import { skillPrompt, type SkillPlace } from "@/lib/skillPrompt";
import { cn } from "@/lib/utils";
import { basename } from "@/lib/worktrees";
import type { Tab } from "@/types";

type Props = {
  /** The job the skill comes from; none: the work of a tab. */
  job: Job | null;
  jobRuns: RunLike[];
  /** The tab the prompt goes to, when it is known (the active tab, the job's tab). */
  tab: Tab | null;
  /** Claude tabs to choose from when no tab is known (opened from the Library). */
  tabs: Tab[];
  onClose: () => void;
  /** Types the prompt into the tab, unsent. */
  onFill: (tab: Tab | null, job: Job | null, text: string) => void;
};

/**
 * "Turn this into a skill": where it goes (ikeTerm's library or the global `~/.claude/skills`, never a repo) and the prompt
 * that makes Claude propose it first. The prompt is only typed into the tab; Claude writes the file after the user agrees.
 */
export function SkillDialog({ job, jobRuns, tab, tabs, onClose, onFill }: Props) {
  const [place, setPlace] = useState<SkillPlace>("iketerm");
  const [dir, setDir] = useState("");
  const [picked, setPicked] = useState(tabs[0]?.id ?? "");
  useEffect(() => void invoke<string>("skills_dir").then(setDir, () => {}), []);
  const target = tab ?? tabs.find((t) => t.id === picked) ?? null;
  const text = skillPrompt(tr, { place, iketermDir: dir || "~/.iketerm/skills", job, stages: job ? jobStages(job, jobRuns) : [] });
  const options: { id: SkillPlace; name: string; path: string; note: string }[] = [
    {
      id: "iketerm",
      name: tr("Thư viện của ikeTerm"),
      path: `${dir || "~/.iketerm/skills"}/<tên>/SKILL.md`,
      note: tr("Dùng chung mọi repo của bạn, nằm trong thư mục dữ liệu của ikeTerm. Claude Code không tự nạp: nhắc tab đọc file khi cần."),
    },
    {
      id: "global",
      name: tr("Global của Claude Code"),
      path: "~/.claude/skills/<tên>/SKILL.md",
      note: tr("Claude Code tự nạp cho mọi repo trên máy bạn. Nằm ngoài repo."),
    },
  ];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{tr("Biến việc này thành skill")}</DialogTitle>
          <DialogDescription>{tr("Claude đề xuất trước. Chưa có file nào được ghi cho tới khi bạn duyệt trong tab.")}</DialogDescription>
        </DialogHeader>
        <section aria-label={tr("Nguồn")} className="grid gap-1 text-xs">
          <b className="text-sm">{tr("Nguồn")}</b>
          {job ? (
            <span className="text-muted-foreground">{tr("Job {id} · {task}", { id: job.id, task: job.task.slice(0, 80) })}</span>
          ) : tab ? (
            <span className="text-muted-foreground">{tr("Việc vừa làm của tab {name}", { name: tab.title })}</span>
          ) : (
            <label className="flex items-center gap-2">
              {tr("Việc vừa làm của tab")}
              <PickSelect
                label={tr("Việc vừa làm của tab")}
                className="w-64"
                value={picked}
                onChange={setPicked}
                options={tabs.map((t) => [t.id, `${t.repo ? `${basename(t.repo)} · ` : ""}${t.title}`] as const)}
              />
            </label>
          )}
        </section>
        <section className="grid gap-1.5 text-xs">
          <b className="text-sm">{tr("Skill lưu ở đâu")}</b>
          <RadioGroup value={place} onValueChange={(v) => setPlace(v as SkillPlace)} aria-label={tr("Skill lưu ở đâu")}>
            {options.map((o) => (
              <label key={o.id} className={cn("flex cursor-pointer items-start gap-2 rounded-xl border p-2.5", place === o.id && "border-ring bg-ring/8")}>
                <RadioGroupItem value={o.id} className="mt-0.5" />
                <span>
                  <b>{o.name}</b> <code className="break-all text-(length:--text-caption)">{o.path}</code>
                  <span className="block text-muted-foreground">{o.note}</span>
                </span>
              </label>
            ))}
          </RadioGroup>
          <span className="text-muted-foreground">
            {place === "iketerm"
              ? tr("Tab không bỏ qua quyền thì Claude Code hỏi quyền ghi ngoài thư mục làm việc, hoặc gõ /add-dir {dir} trong tab một lần.", {
                  dir: dir ? dir.replace(/\/skills$/, "") : "~/.iketerm",
                })
              : tr("Tab không bỏ qua quyền thì Claude Code hỏi quyền ghi vào ~/.claude.")}
          </span>
        </section>
        <section className="grid gap-1 text-xs">
          <b className="text-sm">{tr("Prompt sẽ điền vào tab")}</b>
          <pre aria-label={tr("Prompt sẽ điền vào tab")} className="max-h-56 overflow-auto rounded-lg border bg-background p-2 whitespace-pre-wrap">
            {text}
          </pre>
        </section>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tr("Hủy")}
          </Button>
          <Button disabled={!target && !job} onClick={() => (onFill(target, job, text), onClose())}>
            {tr("Điền vào tab…")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

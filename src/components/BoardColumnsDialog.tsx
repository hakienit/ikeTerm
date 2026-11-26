import { useState } from "react";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { columnProblems, defaultColumns, newColumn, type BoardColumn } from "@/lib/boardColumns";
import { newId, workflowProblems, type Framework } from "@/lib/framework";
import { tr } from "@/lib/i18n";
import type { Column } from "@/lib/taskBoard";
import { basename } from "@/lib/worktrees";

type Props = {
  repo: string;
  initial: BoardColumn[];
  framework: Framework;
  onClose: () => void;
  onSave: (columns: BoardColumn[]) => Promise<void>;
};

const ROLES: { id: Column; label: string }[] = [
  { id: "todo", label: "Chưa giao" },
  { id: "doing", label: "Đang làm" },
  { id: "review", label: "Chờ duyệt" },
  { id: "done", label: "Xong" },
];
const select = "h-8 w-full rounded-lg border bg-background px-2 text-xs";

/**
 * The columns of one repo's Tasks board, each with what dropping a card there does: run one of ikeTerm's workflows, type an
 * instruction into the card's tab, set a status on the tracker (after a confirmation each time), or nothing. A column may
 * also act by itself when the tracker moves a ticket into its statuses; that is off unless turned on. Kept in ikeTerm's
 * data folder, never in the repo.
 */
export function BoardColumnsDialog({ repo, initial, framework, onClose, onSave }: Props) {
  const [cols, setCols] = useState<BoardColumn[]>(initial.map((c) => ({ ...c })));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const workflows = framework.workflows.filter((w) => workflowProblems(w, framework.roles).length === 0);
  const problems = columnProblems(cols, tr);
  const set = (i: number, patch: Partial<BoardColumn>) => setCols((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const move = (i: number, d: -1 | 1) =>
    setCols((cs) => {
      const to = i + d;
      if (to < 0 || to >= cs.length) return cs;
      const next = [...cs];
      [next[i], next[to]] = [next[to], next[i]];
      return next;
    });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{tr("Cột của repo {name}", { name: basename(repo) })}</DialogTitle>
          <DialogDescription>{tr("Lưu ở thư mục dữ liệu của ikeTerm, theo từng repo. Không ghi vào repo.")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          {cols.map((c, i) => (
            <section key={c.id} aria-label={c.name || tr("Cột mới")} className="grid gap-2 rounded-xl border p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Input aria-label={tr("Tên cột")} className="h-8 w-44" value={c.name} onChange={(e) => set(i, { name: e.target.value })} />
                <select
                  aria-label={tr("Vai trò")}
                  className={`${select} !w-40`}
                  value={c.role ?? ""}
                  onChange={(e) => set(i, { role: (e.target.value || null) as Column | null })}
                >
                  <option value="">{tr("(không có vai trò)")}</option>
                  {ROLES.map((r) => (
                    <option key={r.id} value={r.id}>
                      {tr(r.label)}
                    </option>
                  ))}
                </select>
                <span className="flex-1" />
                <Button size="icon-xs" variant="ghost" aria-label={tr("Đưa cột lên")} disabled={i === 0} onClick={() => move(i, -1)}>
                  <ArrowUp />
                </Button>
                <Button size="icon-xs" variant="ghost" aria-label={tr("Đưa cột xuống")} disabled={i === cols.length - 1} onClick={() => move(i, 1)}>
                  <ArrowDown />
                </Button>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={tr("Xóa cột {name}", { name: c.name })}
                  onClick={() => setCols((cs) => cs.filter((_, j) => j !== i))}
                >
                  <Trash2 />
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
                <label className="grid gap-1">
                  {tr("Trạng thái tracker khớp (cách nhau bằng dấu phẩy)")}
                  <Input
                    aria-label={tr("Trạng thái khớp")}
                    value={c.statuses.join(", ")}
                    onChange={(e) =>
                      set(i, {
                        statuses: e.target.value
                          .split(",")
                          .map((x) => x.trim())
                          .filter(Boolean),
                      })
                    }
                    placeholder="In Progress, open"
                  />
                </label>
                <label className="grid gap-1">
                  {tr("Đặt trạng thái tracker khi thả thẻ vào (hỏi trước mỗi lần)")}
                  <Input
                    aria-label={tr("Đặt trạng thái")}
                    value={c.setStatus}
                    onChange={(e) => set(i, { setStatus: e.target.value })}
                    placeholder={tr("(không đặt)")}
                  />
                </label>
              </div>
              <div className="grid gap-2 rounded-lg border bg-background/40 p-2">
                <label className="grid gap-1">
                  {tr("Việc xử lý khi thả thẻ vào")}
                  <select
                    aria-label={tr("Việc xử lý")}
                    className={select}
                    value={c.handler.kind}
                    onChange={(e) =>
                      set(i, {
                        handler:
                          e.target.value === "workflow"
                            ? { kind: "workflow", choice: workflows[0] ? { source: "iketerm", id: workflows[0].id } : { source: "lead" }, stage: null }
                            : e.target.value === "prompt"
                              ? { kind: "prompt", text: "" }
                              : { kind: "none" },
                      })
                    }
                  >
                    <option value="none">{tr("Không")}</option>
                    <option value="workflow">{tr("Workflow của ikeTerm")}</option>
                    <option value="prompt">{tr("Chỉ dẫn gõ vào tab của thẻ")}</option>
                  </select>
                </label>
                {c.handler.kind === "workflow" && (
                  <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
                    <label className="grid gap-1">
                      {tr("Workflow")}
                      <select
                        aria-label={tr("Workflow của cột")}
                        className={select}
                        value={c.handler.choice.source === "iketerm" ? c.handler.choice.id : "lead"}
                        onChange={(e) =>
                          set(i, {
                            handler: {
                              kind: "workflow",
                              choice: e.target.value === "lead" ? { source: "lead" } : { source: "iketerm", id: e.target.value },
                              stage: null,
                            },
                          })
                        }
                      >
                        {workflows.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name}
                          </option>
                        ))}
                        <option value="lead">{tr("Gửi việc cho lead của repo")}</option>
                      </select>
                    </label>
                    {c.handler.choice.source === "iketerm" && (
                      <label className="grid gap-1">
                        {tr("Với thẻ đã có job")}
                        <select
                          aria-label={tr("Chặng cho thẻ đã có job")}
                          className={select}
                          value={c.handler.stage === null ? "" : String(c.handler.stage)}
                          onChange={(e) =>
                            set(i, {
                              handler: {
                                ...(c.handler as Extract<BoardColumn["handler"], { kind: "workflow" }>),
                                stage: e.target.value === "" ? null : Number(e.target.value),
                              },
                            })
                          }
                        >
                          <option value="">{tr("Giao lại từ đầu")}</option>
                          {(
                            workflows.find((w) => c.handler.kind === "workflow" && c.handler.choice.source === "iketerm" && w.id === c.handler.choice.id)
                              ?.stages ?? []
                          ).map((s, n) => (
                            <option key={s.id} value={n}>
                              {tr("Chạy chặng {n}: {name}", { n: n + 1, name: s.name })}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                )}
                {c.handler.kind === "prompt" && (
                  <Textarea
                    aria-label={tr("Chỉ dẫn của cột")}
                    rows={2}
                    value={c.handler.text}
                    onChange={(e) => set(i, { handler: { kind: "prompt", text: e.target.value } })}
                    placeholder={tr("Ví dụ: Review diff của nhánh này, trả lời bình luận MR.")}
                  />
                )}
                {c.handler.kind !== "none" && (
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={c.auto} onChange={(e) => set(i, { auto: e.target.checked })} />
                      {tr("Tự chạy khi tracker đổi ticket sang trạng thái khớp")}
                    </label>
                    {c.auto && (
                      <label className="flex items-center gap-2">
                        {tr("Tối đa")}
                        <Input
                          type="number"
                          min={1}
                          max={10}
                          className="h-7 w-16"
                          aria-label={tr("Số việc chạy cùng lúc")}
                          value={c.max}
                          onChange={(e) => set(i, { max: Number(e.target.value) || 1 })}
                        />
                        {tr("việc chạy cùng lúc")}
                      </label>
                    )}
                  </div>
                )}
              </div>
            </section>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setCols((cs) => [...cs, newColumn(newId(), "")])}>
              {tr("Thêm cột")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setCols(defaultColumns())}>
              {tr("Dùng bộ mẫu 4 cột")}
            </Button>
          </div>
          {problems.length > 0 && (
            <ul role="alert" className="grid gap-0.5 text-xs text-state-error">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          {error && <p className="text-xs text-state-error">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {tr("Hủy")}
          </Button>
          <Button
            disabled={problems.length > 0 || saving}
            onClick={() => {
              setSaving(true);
              onSave(cols.map((c) => ({ ...c, name: c.name.trim() }))).catch((e) => (setError(String(e)), setSaving(false)));
            }}
          >
            {tr("Lưu")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

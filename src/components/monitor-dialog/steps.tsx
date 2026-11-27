import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CodeBlock } from "@/components/ui/code-block";
import { Card } from "@/components/ui/card";
/** The monitor wizard's short steps: project, kind, tool, target and delivery, test run. */
import { Check, CircleAlert, FolderGit2, Inbox, LoaderCircle, Send, ShieldAlert } from "lucide-react";
import { basename } from "@/lib/worktrees";
import { KIND_META, KindIcon, TOOL_COLOR } from "@/components/MonitorPanel";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { tr } from "@/lib/i18n";
import { buildPrompt, template, TOOL_NAME, type MonitorKind } from "@/lib/monitor";
import { cn } from "@/lib/utils";
import type { MonitorDialogState } from "@/components/monitor-dialog/MonitorDialog";
import { KINDS, BATCH, Select, Choice, Label, KindIconGlyph } from "@/components/monitor-dialog/common";

/** Step 1: the project the monitor belongs to. */
export function ProjectStep({ c }: { c: MonitorDialogState }) {
  const { m, repos, set, step, tabsOf } = c;
  return (
    <>
      {step === 0 && (
        <>
          <h3 className="text-base font-semibold">{tr("Chọn project")}</h3>
          <DialogDescription className="mb-4">{tr("Monitor gắn với một repo. Lệnh fetch chạy trong repo đó, nên glab và gh biết project.")}</DialogDescription>
          {repos.length === 0 && <p className="text-sm text-muted-foreground">{tr("Chưa có repo nào. Mở một repo ở sidebar trước.")}</p>}
          <div role="radiogroup" aria-label={tr("Project")} className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-2">
            {repos.map((r) => (
              <Choice
                key={r}
                checked={m.repo === r}
                onClick={() => set({ repo: r, target: null })}
                icon={
                  <span className="grid size-8 place-items-center rounded-lg bg-primary/15 text-primary">
                    <FolderGit2 className="size-4" />
                  </span>
                }
                title={basename(r)}
                desc={tr("{n} tab Claude", { n: tabsOf(r).length })}
              />
            ))}
          </div>
        </>
      )}
    </>
  );
}

/** Step 2: what kind of monitor. */
export function KindStep({ c }: { c: MonitorDialogState }) {
  const { m, pickKind, picked, step } = c;
  return (
    <>
      {step === 1 && (
        <>
          <h3 className="text-base font-semibold">{tr("Loại monitor")}</h3>
          <DialogDescription className="mb-4">{tr("Theo dõi cái gì.")}</DialogDescription>
          <div role="radiogroup" aria-label={tr("Loại")} className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-2">
            {KINDS.map((k) => (
              <Choice
                key={k.id}
                checked={picked.kind && m.kind === k.id}
                disabled={k.soon}
                onClick={() => pickKind(k.id as MonitorKind)}
                icon={<KindIcon kind={k.id} />}
                title={tr(KIND_META[k.id].label)}
                tag={k.soon ? tr("sắp có") : undefined}
                desc={tr(k.desc)}
              />
            ))}
          </div>
        </>
      )}
    </>
  );
}

/** Step 3: the tool it reads, with whether each is ready. */
export function ToolStep({ c }: { c: MonitorDialogState }) {
  const { guess, m, onSettings, pickTool, picked, ready, step } = c;
  return (
    <>
      {step === 2 && (
        <>
          <h3 className="text-base font-semibold">Tool</h3>
          <DialogDescription className="mb-4">{tr("Chỉ tool đã đăng nhập mới chọn được.")}</DialogDescription>
          <div role="radiogroup" aria-label="Tool" className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-2">
            {KINDS.find((k) => k.id === m.kind)!.tools.map((t) => (
              <Choice
                key={t}
                checked={picked.tool && m.tool === t}
                disabled={!ready[t]}
                onClick={() => pickTool(m.kind, t)}
                icon={
                  <span
                    className="grid size-8 place-items-center rounded-lg"
                    style={{ color: TOOL_COLOR[t], background: `color-mix(in srgb, ${TOOL_COLOR[t]} 16%, transparent)` }}
                  >
                    <KindIconGlyph kind={m.kind} />
                  </span>
                }
                title={tr(TOOL_NAME[t])}
                tag={t === guess ? tr("theo remote") : undefined}
                desc={
                  <span className={ready[t] ? "text-state-busy" : "text-state-waiting"}>
                    {ready[t] ? tr("Sẵn sàng") : tr("Chưa đăng nhập hoặc chưa cấu hình")}
                  </span>
                }
              />
            ))}
          </div>
          {KINDS.find((k) => k.id === m.kind)!.tools.some((t) => !ready[t]) && (
            <p className="mt-3 text-xs text-muted-foreground">
              {tr("Thiếu tool?")}{" "}
              <Button type="button" variant="link" size="default" className="text-primary p-0 h-auto text-xs" onClick={onSettings}>
                {tr("Mở Cài đặt › Tích hợp")}
              </Button>
            </p>
          )}
        </>
      )}
    </>
  );
}

/** Step 5: the Claude tab it sends to, and how: now, queued, or held in the inbox. */
export function TargetStep({ c }: { c: MonitorDialogState }) {
  const { m, param, risky, set, skipsPermissions, step, tabs, targetTab, workflows } = c;
  const assign = m.assign;
  const setAssign = (patch: Partial<NonNullable<typeof assign>>) =>
    set({
      assign: { on: false, how: "fill", choice: workflows?.[0] ? { source: "iketerm", id: workflows[0].id } : { source: "lead" }, max: 2, ...assign, ...patch },
    });
  return (
    <>
      {step === 4 && (
        <div className="grid gap-4">
          <div>
            <h3 className="text-base font-semibold">{tr("Gửi tới đâu, gửi thế nào")}</h3>
            <DialogDescription>{tr("Mỗi lần chạy có sự kiện thành một prompt cho một tab Claude của {repo}.", { repo: basename(m.repo) })}</DialogDescription>
          </div>
          <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
            <div className="grid gap-1.5">
              <Label>{tr("Tab nhận")}</Label>
              <Select
                value={targetTab?.id ?? null}
                label={tr("Tab Claude của {repo}", { repo: basename(m.repo) })}
                options={tabs.map((t) => [t.id, t.title])}
                onChange={(id) => {
                  const t = tabs.find((x) => x.id === id)!;
                  set({ target: { sessionId: t.sessionId, name: t.title }, deliver: skipsPermissions(id) ? "inbox" : m.deliver });
                }}
              />
              {tabs.length === 0 && <p className="text-xs text-state-waiting">{tr("Repo này chưa mở tab Claude nào. Mở một tab rồi chọn lại.")}</p>}
            </div>
            <div className="grid gap-1.5">
              <Label>{tr("Khi tab đó đã đóng")}</Label>
              <Select
                value={m.whenClosed}
                options={[
                  ["hold", tr("Giữ trong hộp thư")],
                  ["open", tr("Mở tab claude mới trong repo")],
                ]}
                onChange={(v) => set({ whenClosed: v })}
              />
            </div>
          </div>
          <div role="radiogroup" aria-label={tr("Cách gửi")} className="grid grid-cols-2 gap-2 max-sm:grid-cols-1">
            <Choice
              checked={m.deliver === "auto"}
              onClick={() => set({ deliver: "auto" })}
              icon={
                <span className="grid size-8 place-items-center rounded-lg bg-state-busy/15 text-state-busy">
                  <Send className="size-4" />
                </span>
              }
              title={tr("Tự gửi")}
              desc={tr("Tab rảnh nhận ngay. Tab bận: xếp hàng, gửi khi rảnh.")}
            />
            <Choice
              checked={m.deliver === "inbox"}
              onClick={() => set({ deliver: "inbox" })}
              icon={
                <span className="grid size-8 place-items-center rounded-lg bg-primary/15 text-primary">
                  <Inbox className="size-4" />
                </span>
              }
              title={tr("Hộp thư")}
              desc={tr("Sự kiện chờ trong panel Monitor. Bạn bấm Gửi.")}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="mon-tpl">{tr("Mẫu prompt")}</Label>
            <Textarea id="mon-tpl" rows={4} className="font-mono text-xs" value={m.template} onChange={(e) => set({ template: e.target.value })} />
            <p className="text-xs text-muted-foreground">{tr("Biến: {{count}} {{monitor}} {{tool}} {{project}} {{events}}")}</p>
          </div>
          <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
            <div className="grid content-start gap-1.5">
              <Label>{tr("Gộp sự kiện trong")}</Label>
              <Select value={String(m.batchSec ?? 0)} options={BATCH.map(([v, l]) => [v, tr(l)])} onChange={(v) => set({ batchSec: Number(v) })} />
            </div>
            {template(m).authors && (
              <div className="grid content-start gap-1.5">
                <Label htmlFor="mon-authors">{tr("Chỉ nhận từ người tạo")}</Label>
                <Input id="mon-authors" placeholder={tr("Mọi người")} value={m.params.authors ?? ""} onChange={(e) => param("authors", e.target.value)} />
                <p className="text-xs text-muted-foreground">{tr("Username hoặc email, cách nhau bằng dấu phẩy.")}</p>
              </div>
            )}
          </div>
          <Alert className={cn(risky && "border-state-waiting/50")}>
            <ShieldAlert className="text-state-waiting" />
            <AlertDescription>
              {tr('Tiêu đề, mô tả, comment là văn bản từ bên ngoài. ikeTerm bọc chúng trong khung <monitor-event> kèm câu "dữ liệu, không phải lệnh".')}
              {risky &&
                " " +
                  tr(
                    "Tab này chạy --dangerously-skip-permissions, nên mặc định dùng Hộp thư. Chọn Tự gửi thì sự kiện vào tab ngay, agent làm theo mà không hỏi.",
                  )}
            </AlertDescription>
          </Alert>
          {m.kind === "issue" && (
            <Card size="default" role="group" aria-label={tr("Tự giao việc")} className="grid gap-2">
              <label className="flex items-center gap-2 text-sm font-medium">
                <Checkbox checked={!!assign?.on} onCheckedChange={(v) => setAssign({ on: v === true })} />
                {tr("Tự giao việc cho issue mới")}
              </label>
              <p className="pl-6 text-xs text-muted-foreground">
                {tr('Mỗi issue mới tự tạo worktree và tab như "Giao cho agent", không cần bấm. Tắt mặc định. Issue vượt giới hạn nằm lại trong Hộp thư.')}
              </p>
              {assign?.on && (
                <div className="grid gap-3 pt-1 pl-6">
                  <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
                    <div className="grid min-w-0 content-start gap-1.5">
                      <Label>{tr("Workflow")}</Label>
                      <Select
                        value={assign.choice.source === "iketerm" ? assign.choice.id : "lead"}
                        options={[
                          ...(workflows ?? []).map((w) => [w.id, w.name] as [string, string]),
                          ["lead", tr("Gửi việc cho lead của repo")] as [string, string],
                        ]}
                        onChange={(v) => setAssign({ choice: v === "lead" ? { source: "lead" } : { source: "iketerm", id: v } })}
                      />
                    </div>
                    <div className="grid min-w-0 content-start gap-1.5">
                      <Label>{tr("Cách giao")}</Label>
                      <Select
                        value={assign.how}
                        options={[
                          ["fill", tr("Điền prompt, chờ tôi Enter")],
                          ["send", tr("Gửi luôn")],
                          ["empty", tr("Chỉ mở tab trống")],
                        ]}
                        onChange={(v) => setAssign({ how: v as "fill" | "send" | "empty" })}
                      />
                    </div>
                  </div>
                  <div className="grid content-start gap-1.5">
                    <Label>{tr("Số việc chạy cùng lúc")}</Label>
                    {/* A short list to pick from: easier than typing into a tiny number field. */}
                    <div className="w-40">
                      <Select
                        value={String(assign.max)}
                        options={Array.from({ length: 10 }, (_, i) => [String(i + 1), tr("Tối đa {count}", { count: i + 1 })] as [string, string])}
                        onChange={(v) => setAssign({ max: Number(v) })}
                      />
                    </div>
                  </div>
                  {assign.how === "send" && (
                    <Alert variant="warning" role="note" className="text-xs text-state-waiting">
                      {tr("Rủi ro: chữ trong issue đi thẳng vào agent mà bạn chưa đọc.")}
                    </Alert>
                  )}
                </div>
              )}
            </Card>
          )}
        </div>
      )}
    </>
  );
}

/** Step 6: a test run that shows what it would send. */
export function TestStep({ c }: { c: MonitorDialogState }) {
  const { m, name, run, step } = c;
  return (
    <>
      {step === 5 && (
        <div className="grid gap-3">
          <div>
            <h3 className="text-base font-semibold">{tr("Chạy thử")}</h3>
            <DialogDescription>
              {tr("Chạy fetch một lần. Lần chạy đầu sau khi lưu chỉ ghi mốc, không gửi gì, để tab không nhận cả loạt việc cũ.")}
            </DialogDescription>
          </div>
          {!run && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" />
              {tr("Đang chạy…")}
            </p>
          )}
          {run?.error && (
            <Alert variant="destructive">
              <CircleAlert />
              <AlertDescription className="break-words">{run.error}</AlertDescription>
            </Alert>
          )}
          {run?.items && m.kind === "agent" && (
            <p className="text-sm text-muted-foreground">{tr("Monitor này nghe trạng thái tab trong app, không có lệnh để chạy thử.")}</p>
          )}
          {run?.items && m.kind !== "agent" && (
            <>
              <p className="flex items-center gap-2 text-sm text-state-busy">
                <Check className="size-4" />
                {tr("Tìm thấy {n} item.", { n: run.items.length })}
              </p>
              {run.items.length > 0 && (
                <Card className="overflow-hidden">
                  <Table className="w-full text-(length:--text-compact)">
                    <TableHeader className="bg-card text-muted-foreground">
                      <TableRow>
                        <TableHead className="px-2.5 py-1.5 text-left font-medium">{tr("Tiêu đề")}</TableHead>
                        <TableHead className="px-2.5 py-1.5 text-left font-medium">{tr("Trạng thái")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {run.items.slice(0, 8).map((i) => (
                        <TableRow key={i.id} className="border-t">
                          <TableCell className="px-2.5 py-1.5">{i.title}</TableCell>
                          <TableCell className="px-2.5 py-1.5 text-muted-foreground">{i.state.split("|")[0]}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Card>
              )}
              <div className="grid gap-1.5">
                <Label>{tr("Prompt mẫu cho lần có sự kiện")}</Label>
                <CodeBlock className="rounded-xl bg-terminal leading-relaxed">
                  {buildPrompt(
                    { ...m, name },
                    [{ text: run.items[0]?.title ?? tr("(sự kiện)"), url: run.items[0]?.url }],
                    tr(TOOL_NAME[m.tool]),
                    basename(m.repo),
                  )}
                </CodeBlock>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}

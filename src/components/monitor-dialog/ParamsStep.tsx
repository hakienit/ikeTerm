import { Card } from "@/components/ui/card";
/** The monitor wizard's params step: what to watch, per kind and tool, and how often. */
import { basename } from "@/lib/worktrees";
import { KIND_META } from "@/components/MonitorPanel";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { tr } from "@/lib/i18n";
import { TOOL_NAME } from "@/lib/monitor";
import type { MonitorDialogState } from "@/components/monitor-dialog/MonitorDialog";
import { eventChoices, JQL_PRESETS, EVERY, NO_EVENTS, Select, Label } from "@/components/monitor-dialog/common";

/** Step 4: what to watch and how often. */
export function ParamsStep({ c }: { c: MonitorDialogState }) {
  const { cfg, events, m, name, param, set, setM, step, tabs } = c;
  return (
    <>
      {step === 3 && (
        <div className="grid gap-4">
          <div>
            <h3 className="text-base font-semibold">Params · {tr(TOOL_NAME[m.tool])}</h3>
            <DialogDescription>{tr("{kind} cho {repo}.", { kind: tr(KIND_META[m.kind].label), repo: basename(m.repo) })}</DialogDescription>
          </div>
          <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
            <div className="grid gap-1.5">
              <Label htmlFor="mon-name">{tr("Tên monitor")}</Label>
              <Input id="mon-name" value={m.name} placeholder={name} onChange={(e) => set({ name: e.target.value })} />
            </div>
            {m.kind !== "cron" && m.kind !== "agent" && (
              <div className="grid gap-1.5">
                <Label>{tr("Chu kỳ")}</Label>
                <Select value={String(m.everySec)} options={EVERY.map(([s, l]) => [String(s), tr(l)])} onChange={(v) => set({ everySec: Number(v) })} />
              </div>
            )}
          </div>
          {m.tool === "jira" && (
            <div className="grid gap-1.5">
              <Label htmlFor="mon-jql">JQL</Label>
              <Textarea id="mon-jql" rows={3} className="font-mono text-xs" value={m.params.jql ?? ""} onChange={(e) => param("jql", e.target.value)} />
              <div className="flex flex-wrap gap-1.5">
                {JQL_PRESETS.map(([l, q]) => (
                  <Button key={l} type="button" variant="outline" size="xs" className="rounded-full" onClick={() => param("jql", q)}>
                    {tr(l)}
                  </Button>
                ))}
              </div>
              {!cfg.jira && <p className="text-xs text-state-waiting">{tr("Chưa cấu hình Jira.")}</p>}
            </div>
          )}
          {m.kind === "ci" && (
            <div className="grid gap-1.5">
              <Label htmlFor="mon-branch">{tr("Nhánh đích (pipeline sau merge)")}</Label>
              <Input id="mon-branch" value={m.params.branch ?? ""} onChange={(e) => param("branch", e.target.value)} />
            </div>
          )}
          {m.kind === "cron" && (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="mon-cron">{tr("Lịch (cron)")}</Label>
                <Input id="mon-cron" className="font-mono" value={m.params.cron ?? ""} onChange={(e) => param("cron", e.target.value)} />
                <p className="text-xs text-muted-foreground">{tr("phút giờ ngày tháng thứ, giờ máy. Ví dụ 30 8 * * 1-5 là 08:30 thứ Hai đến thứ Sáu.")}</p>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="mon-cmd">{tr("Lệnh chạy trước (tuỳ chọn)")}</Label>
                <Input
                  id="mon-cmd"
                  className="font-mono"
                  placeholder="npm audit --json"
                  value={m.params.command ?? ""}
                  onChange={(e) => param("command", e.target.value)}
                />
                <p className="text-xs text-muted-foreground">{tr("Output nối vào prompt. Máy ngủ lúc đến giờ thì lần đó bị bỏ qua.")}</p>
              </div>
            </>
          )}
          {m.kind === "custom" && (
            <div className="grid gap-1.5">
              <Label htmlFor="mon-cmd">{tr("Lệnh")}</Label>
              <Input
                id="mon-cmd"
                className="font-mono"
                placeholder="./scripts/check.sh --json"
                value={m.params.command ?? ""}
                onChange={(e) => param("command", e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                {tr("Chạy trong repo bằng login shell. In JSON array; mỗi item cần id và state, title và url tuỳ chọn.")}
              </p>
            </div>
          )}
          {m.kind === "error" && (
            <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
              <div className="grid gap-1.5">
                <Label htmlFor="mon-project">{tr("Project Sentry (slug)")}</Label>
                <Input
                  id="mon-project"
                  className="font-mono"
                  placeholder="web-app"
                  value={m.params.project ?? ""}
                  onChange={(e) => param("project", e.target.value)}
                />
                {!cfg.sentry && <p className="text-xs text-state-waiting">{tr("Chưa cấu hình Sentry.")}</p>}
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="mon-query">{tr("Truy vấn")}</Label>
                <Input id="mon-query" className="font-mono" value={m.params.query ?? ""} onChange={(e) => param("query", e.target.value)} />
              </div>
            </div>
          )}
          {m.kind === "local" && (
            <>
              <div className="grid gap-1.5">
                <Label>{tr("Theo dõi")}</Label>
                <Select
                  value={m.params.mode ?? "log"}
                  options={[
                    ["log", tr("Dòng log khớp mẫu")],
                    ["health", tr("URL health")],
                  ]}
                  onChange={(v) => param("mode", v)}
                />
              </div>
              {m.params.mode === "health" ? (
                <div className="grid gap-1.5">
                  <Label htmlFor="mon-url">URL</Label>
                  <Input
                    id="mon-url"
                    className="font-mono"
                    placeholder="http://localhost:3000/api/health"
                    value={m.params.url ?? ""}
                    onChange={(e) => param("url", e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">{tr("Báo khi URL thôi trả lời (không có mã 2xx hoặc 3xx trong 10 giây) và khi trả lời lại.")}</p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
                  <div className="grid gap-1.5">
                    <Label htmlFor="mon-file">{tr("File log")}</Label>
                    <Input
                      id="mon-file"
                      className="font-mono"
                      placeholder="logs/dev.log"
                      value={m.params.file ?? ""}
                      onChange={(e) => param("file", e.target.value)}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="mon-pattern">{tr("Mẫu (regex)")}</Label>
                    <Input id="mon-pattern" className="font-mono" value={m.params.pattern ?? ""} onChange={(e) => param("pattern", e.target.value)} />
                  </div>
                  <p className="col-span-2 text-xs text-muted-foreground max-sm:col-span-1">
                    {tr("Đường dẫn tính từ repo. Mỗi lần chạy đọc 500 dòng cuối; mỗi dòng khớp mới là một sự kiện.")}
                  </p>
                </div>
              )}
            </>
          )}
          {m.kind === "agent" && (
            <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
              <div className="grid gap-1.5">
                <Label>{tr("Khi tab")}</Label>
                <Select
                  value={tabs.find((t) => (t.sessionId && t.sessionId === m.params.source) || t.title === m.params.sourceName)?.id ?? null}
                  label={tr("Tab Claude của {repo}", { repo: basename(m.repo) })}
                  options={tabs.map((t) => [t.id, t.title])}
                  onChange={(id) => {
                    const t = tabs.find((x) => x.id === id)!;
                    setM((x) => ({ ...x, params: { ...x.params, source: t.sessionId ?? t.title, sourceName: t.title } }));
                  }}
                />
              </div>
              <div className="grid gap-1.5">
                <Label>{tr("Chuyển sang")}</Label>
                <Select
                  value={m.params.when ?? "idle"}
                  options={[
                    ["idle", tr("Xong lượt (rảnh)")],
                    ["waiting", tr("Cần bạn")],
                    ["stuck", tr("Có thể kẹt (10 phút)")],
                  ]}
                  onChange={(v) => param("when", v)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label>{tr("Kèm theo")}</Label>
                <Select
                  value={m.params.include ?? "last"}
                  options={[
                    ["last", tr("Câu trả lời cuối của tab đó")],
                    ["none", tr("Không kèm")],
                  ]}
                  onChange={(v) => param("include", v)}
                />
              </div>
            </div>
          )}
          {!NO_EVENTS.includes(m.kind) && (
            <fieldset className="grid gap-1.5">
              <legend className="mb-1.5 text-(length:--text-compact) font-medium">{tr("Báo khi")}</legend>
              <Card className="grid gap-0.5 p-1">
                {eventChoices(m.kind, m.tool).map(([key, label, hint]) => (
                  <label key={key} className="flex items-start gap-2.5 rounded-lg px-2 py-1.5 text-(length:--text-compact) hover:bg-muted">
                    <Checkbox
                      className="mt-0.5"
                      checked={events.has(key)}
                      onCheckedChange={(v) => {
                        const next = new Set(events);
                        if (v === true) next.add(key);
                        else next.delete(key);
                        param("events", [...next].join(","));
                      }}
                    />
                    <span>
                      {label}
                      {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
                    </span>
                  </label>
                ))}
              </Card>
            </fieldset>
          )}
        </div>
      )}
    </>
  );
}

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Check, ChevronDown, CircleAlert, FolderGit2, Inbox, LoaderCircle, Send, ShieldAlert } from "lucide-react";
import { basename } from "@/components/Sidebar";
import { KIND_META, KindIcon, TOOL_COLOR } from "@/components/MonitorPanel";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { tr } from "@/lib/i18n";
import {
  buildPrompt,
  defaultTemplate,
  template,
  TOOL_NAME,
  type Integrations,
  type Item,
  type Monitor,
  type MonitorKind,
  type MonitorTool,
} from "@/lib/monitor";
import { dryRun } from "@/lib/useMonitors";
import { cn } from "@/lib/utils";

/** Kinds in the order the dialog shows them; the last three come later. */
const KINDS: { id: MonitorKind | "error" | "local" | "agent"; desc: string; tools: MonitorTool[]; soon?: boolean }[] = [
  { id: "issue", desc: "Assign cho tôi, đổi status (Reopened, To Do), comment mới.", tools: ["jira", "gitlab", "github"] },
  { id: "review", desc: "Tôi được giao review, comment mới, approve hay yêu cầu sửa.", tools: ["gitlab", "github"] },
  { id: "ci", desc: "Pipeline MR fail/pass, MR merged, pipeline nhánh đích pass (đã deploy).", tools: ["gitlab", "github"] },
  { id: "cron", desc: "Gửi prompt cố định theo giờ, kèm output của một lệnh nếu muốn.", tools: ["cron"] },
  { id: "custom", desc: "Lệnh bất kỳ in JSON [{id, state, title, url}]. Item mới hoặc đổi state là sự kiện.", tools: ["shell"] },
  { id: "error", desc: "Issue Sentry mới, lỗi cũ quay lại.", tools: ["sentry"] },
  { id: "local", desc: "File log khớp mẫu, URL health không trả lời.", tools: ["shell"] },
  { id: "agent", desc: "Một tab xong, kẹt hoặc cần bạn thì báo tab khác.", tools: ["agent"] },
];

/** Event keys per template, with the label and whether a new monitor starts with it on. */
function eventChoices(kind: MonitorKind, tool: MonitorTool): [string, string, string, boolean][] {
  if (kind === "error")
    return [
      ["new", tr("Lỗi mới"), "", true],
      ["regressed", tr("Lỗi đã resolve quay lại"), "", true],
      ["escalating", tr("Lỗi tăng mạnh"), "", false],
    ];
  if (kind === "ci")
    return [
      ["fail", tr("Pipeline fail"), tr("pipeline của MR hoặc PR của tôi"), true],
      ["pass", tr("Pipeline pass"), "", false],
      ["merged", tr("MR/PR được merge"), "", true],
      ["deployed", tr("Pipeline nhánh đích pass"), tr("đã deploy: bắt đầu test và handback"), true],
    ];
  if (kind === "review")
    return [
      ["new", tr("Tôi được giao review"), "", true],
      ...(tool === "gitlab" ? ([["comment", tr("Comment mới"), "", true]] as [string, string, string, boolean][]) : []),
      ["status", tr("Đổi trạng thái review hoặc merge"), "", true],
    ];
  if (tool === "jira")
    return [
      ["new", tr("Item mới khớp JQL"), tr("ví dụ bug mới assign cho tôi"), true],
      ["status", tr("Đổi status"), tr("To Do → In Progress, In QA → Reopened…"), true],
    ];
  return [
    ["new", tr("Issue mới assign cho tôi"), "", true],
    ["status", tr("Đổi nhãn"), "", true],
    ["comment", tr("Comment mới"), "", false],
  ];
}

const JQL_PRESETS: [string, string][] = [
  ["Bug của tôi chưa xong", "assignee = currentUser() AND type = Bug AND statusCategory != Done"],
  ["Bug To Do / Reopened", 'assignee = currentUser() AND type = Bug AND status in ("To Do", Reopened)'],
  ["Mọi task của tôi", "assignee = currentUser() AND statusCategory != Done"],
];
const EVERY: [number, string][] = [
  [60, "1 phút"],
  [120, "2 phút"],
  [300, "5 phút"],
  [900, "15 phút"],
];
const STEPS = ["Project", "Loại", "Tool", "Params", "Đích & cách gửi", "Chạy thử"];
/** Kinds without event checkboxes: they report every change. */
const NO_EVENTS: MonitorKind[] = ["cron", "custom", "local", "agent"];
const BATCH: [string, string][] = [
  ["0", "Không gộp"],
  ["60", "1 phút"],
  ["300", "5 phút"],
  ["900", "15 phút"],
];

type TabChoice = { id: string; title: string; sessionId: string | null };
type Props = {
  repos: string[];
  edit: Monitor | null;
  cfg: Integrations;
  /** Signed-in state of each tool; Jira counts once a site and its token are saved. */
  ready: Record<MonitorTool, boolean>;
  tabsOf: (repo: string) => TabChoice[];
  /** Whether a tab runs with --dangerously-skip-permissions; such a target defaults to the inbox. */
  skipsPermissions: (tabId: string) => boolean;
  onSave: (m: Monitor) => void;
  onSettings: () => void;
  onClose: () => void;
};

function Select<T extends string>({
  value,
  options,
  onChange,
  label,
  id,
}: {
  value: T | null;
  options: [T, string, string?][];
  onChange: (v: T) => void;
  label?: string;
  id?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button id={id} variant="outline" className="w-full justify-between font-normal">
          <span className="truncate">{options.find(([v]) => v === value)?.[1] ?? tr("Chọn…")}</span>
          <ChevronDown className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-(--radix-dropdown-menu-trigger-width)">
        {label && <DropdownMenuLabel>{label}</DropdownMenuLabel>}
        <DropdownMenuRadioGroup value={value ?? ""} onValueChange={(v) => onChange(v as T)}>
          {options.map(([v, text, hint]) => (
            <DropdownMenuRadioItem key={v} value={v}>
              {text}
              {hint && <span className="ml-auto pl-4 text-xs text-muted-foreground">{hint}</span>}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Choice({
  checked,
  onClick,
  disabled,
  icon,
  title,
  desc,
  tag,
}: {
  checked: boolean;
  onClick: () => void;
  disabled?: boolean;
  icon: React.ReactNode;
  title: string;
  desc: React.ReactNode;
  tag?: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "grid grid-cols-[auto_1fr] items-start gap-x-2.5 gap-y-0.5 rounded-xl border bg-card p-3 text-left transition-colors outline-none hover:border-foreground/25 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-45",
        checked && "border-primary bg-primary/10 ring-1 ring-primary hover:border-primary",
      )}
    >
      <span className="row-span-2">{icon}</span>
      <span className="flex flex-wrap items-center gap-1.5 text-[13px] font-semibold">
        {title}
        {tag && <span className="rounded-[5px] bg-muted px-1.5 text-[10.5px] font-medium text-muted-foreground">{tag}</span>}
      </span>
      <span className="text-xs leading-snug text-muted-foreground">{desc}</span>
    </button>
  );
}

const Label = ({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) => (
  <label htmlFor={htmlFor} className="text-[12.5px] font-medium">
    {children}
  </label>
);

/** Six steps: project, kind, tool, params, target and delivery, dry run. Editing opens on the params. */
export function MonitorDialog({ repos, edit, cfg, ready, tabsOf, skipsPermissions, onSave, onSettings, onClose }: Props) {
  const [step, setStep] = useState(edit ? 3 : 0);
  const [m, setM] = useState<Monitor>(
    () =>
      edit ?? {
        id: crypto.randomUUID(),
        name: "",
        repo: repos.length === 1 ? repos[0] : "",
        kind: "issue",
        tool: "jira",
        params: {},
        everySec: 120,
        on: true,
        target: null,
        deliver: "auto",
        whenClosed: "hold",
        template: defaultTemplate("issue"),
      },
  );
  const [picked, setPicked] = useState({ kind: !!edit, tool: !!edit });
  const [remote, setRemote] = useState<string | null>(null);
  const [run, setRun] = useState<{ items?: Item[]; error?: string } | null>(null);
  const set = (patch: Partial<Monitor>) => setM((x) => ({ ...x, ...patch }));
  const param = (k: string, v: string) => setM((x) => ({ ...x, params: { ...x.params, [k]: v } }));
  const events = new Set((m.params.events ?? "").split(",").filter(Boolean));
  const tabs = m.repo ? tabsOf(m.repo) : [];

  // The repo's origin decides which tool the dialog suggests.
  useEffect(() => {
    if (!m.repo) return;
    invoke<{ code: number | null; stdout: string }>("monitor_exec", {
      cwd: m.repo,
      argv: ["git", "remote", "get-url", "origin"],
      stdin: null,
      secret: null,
      timeoutSecs: 5,
    })
      .then((o) => setRemote(o.code === 0 ? o.stdout.trim() : null))
      .catch(() => setRemote(null));
  }, [m.repo]);
  const guess: MonitorTool | null = remote ? (/github\.com/.test(remote) ? "github" : /gitlab/.test(remote) ? "gitlab" : null) : null;

  function pickKind(kind: MonitorKind) {
    const tools = KINDS.find((k) => k.id === kind)!.tools;
    const tool = (guess && tools.includes(guess) && ready[guess] ? guess : tools.find((t) => ready[t])) ?? tools[0];
    pickTool(kind, tool);
  }
  function pickTool(kind: MonitorKind, tool: MonitorTool) {
    const evs = NO_EVENTS.includes(kind)
      ? []
      : eventChoices(kind, tool)
          .filter((e) => e[3])
          .map((e) => e[0]);
    const params: Record<string, string> = { events: evs.join(",") };
    if (tool === "jira") params.jql = JQL_PRESETS[0][1];
    if (kind === "ci") params.branch = tool === "github" ? "main" : "develop";
    if (kind === "cron") params.cron = "30 8 * * 1-5";
    if (kind === "error") params.query = "is:unresolved";
    if (kind === "local") Object.assign(params, { mode: "log", pattern: "ERROR|panicked" });
    if (kind === "agent") Object.assign(params, { when: "idle", include: "last" });
    // Outside text that can reach agents unasked (Sentry events can be forged) starts in the inbox.
    const deliver = kind === "error" ? "inbox" : "auto";
    setM((x) => ({
      ...x,
      kind,
      tool,
      params,
      deliver,
      template: defaultTemplate(kind),
      name: "",
      everySec: kind === "cron" ? 60 : kind === "local" ? 60 : 120,
    }));
    setPicked({ kind: true, tool: true });
  }

  const name = m.name.trim() || `${tr(KIND_META[m.kind].label)} · ${tr(TOOL_NAME[m.tool])}`;
  const canNext = [!!m.repo, picked.kind, picked.tool && ready[m.tool], paramsOk(), !!m.target, !!run?.items][step];
  function paramsOk() {
    if (m.tool === "jira") return !!m.params.jql?.trim();
    if (m.kind === "cron") return (m.params.cron ?? "").trim().split(/\s+/).length === 5;
    if (m.kind === "custom") return !!m.params.command?.trim();
    if (m.kind === "error") return !!m.params.project?.trim() && events.size > 0;
    if (m.kind === "local") return m.params.mode === "health" ? /^https?:\/\//.test(m.params.url ?? "") : !!m.params.file?.trim() && !!m.params.pattern?.trim();
    if (m.kind === "agent") return !!m.params.source;
    return m.kind === "ci" ? !!m.params.branch?.trim() && events.size > 0 : events.size > 0;
  }

  useEffect(() => {
    if (step !== 5) return;
    setRun(null);
    let stale = false;
    dryRun({ ...m, name }, cfg).then(
      (items) => !stale && setRun({ items }),
      (e) => !stale && setRun({ error: e instanceof Error ? e.message : String(e) }),
    );
    return () => void (stale = true);
  }, [step]);

  const targetTab = tabs.find((t) => (m.target?.sessionId && t.sessionId === m.target.sessionId) || t.title === m.target?.name);
  const risky = targetTab ? skipsPermissions(targetTab.id) : false;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="grid h-[min(600px,calc(100vh-40px))] grid-cols-[200px_1fr] gap-0 overflow-hidden p-0 sm:max-w-3xl max-sm:grid-cols-1">
        <nav aria-label={tr("Các bước")} className="flex flex-col border-r bg-background p-3 pt-5 max-sm:hidden">
          <DialogTitle className="mx-2 mb-3.5 text-[15px]">{edit ? tr("Sửa monitor") : tr("Monitor mới")}</DialogTitle>
          <ol className="grid gap-0.5">
            {STEPS.map((s, i) => (
              <li key={s}>
                <button
                  type="button"
                  disabled={i > step}
                  aria-current={i === step ? "step" : undefined}
                  onClick={() => setStep(i)}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] text-muted-foreground enabled:hover:text-foreground disabled:opacity-70",
                    i === step && "bg-muted text-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "grid size-5 shrink-0 place-items-center rounded-full border text-[11px]",
                      i === step && "border-primary bg-primary text-primary-foreground",
                      i < step && "border-transparent bg-primary/20 text-primary",
                    )}
                  >
                    {i < step ? <Check className="size-3" /> : i + 1}
                  </span>
                  {tr(s)}
                </button>
              </li>
            ))}
          </ol>
          <dl className="mx-2 mt-auto grid gap-1 border-t pt-3.5 text-xs text-muted-foreground">
            {m.repo && (
              <div>
                {tr("Project")}: <b className="font-medium text-foreground">{basename(m.repo)}</b>
              </div>
            )}
            {picked.kind && (
              <div>
                {tr("Loại")}: <b className="font-medium text-foreground">{tr(KIND_META[m.kind].label)}</b>
              </div>
            )}
            {picked.tool && (
              <div>
                Tool: <b className="font-medium text-foreground">{tr(TOOL_NAME[m.tool])}</b>
              </div>
            )}
            {m.target && (
              <div>
                {tr("Gửi tới")}: <b className="font-medium text-foreground">{m.target.name}</b>
              </div>
            )}
          </dl>
        </nav>
        <div className="flex min-h-0 min-w-0 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto px-5.5 py-5">
            {step === 0 && (
              <>
                <h3 className="text-base font-semibold">{tr("Chọn project")}</h3>
                <DialogDescription className="mb-4">
                  {tr("Monitor gắn với một repo. Lệnh fetch chạy trong repo đó, nên glab và gh biết project.")}
                </DialogDescription>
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
                    <button type="button" className="text-primary underline-offset-4 hover:underline" onClick={onSettings}>
                      {tr("Mở Cài đặt › Tích hợp")}
                    </button>
                  </p>
                )}
              </>
            )}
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
                      <p className="text-xs text-muted-foreground">
                        {tr("phút giờ ngày tháng thứ, giờ máy. Ví dụ 30 8 * * 1-5 là 08:30 thứ Hai đến thứ Sáu.")}
                      </p>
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
                        <p className="text-xs text-muted-foreground">
                          {tr("Báo khi URL thôi trả lời (không có mã 2xx hoặc 3xx trong 10 giây) và khi trả lời lại.")}
                        </p>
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
                    <legend className="mb-1.5 text-[12.5px] font-medium">{tr("Báo khi")}</legend>
                    <div className="grid gap-0.5 rounded-xl border bg-card p-1">
                      {eventChoices(m.kind, m.tool).map(([key, label, hint]) => (
                        <label key={key} className="flex items-start gap-2.5 rounded-lg px-2 py-1.5 text-[13px] hover:bg-muted">
                          <input
                            type="checkbox"
                            className="mt-0.5 size-4 accent-primary"
                            checked={events.has(key)}
                            onChange={(e) => {
                              const next = new Set(events);
                              if (e.target.checked) next.add(key);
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
                    </div>
                  </fieldset>
                )}
              </div>
            )}
            {step === 4 && (
              <div className="grid gap-4">
                <div>
                  <h3 className="text-base font-semibold">{tr("Gửi tới đâu, gửi thế nào")}</h3>
                  <DialogDescription>
                    {tr("Mỗi lần chạy có sự kiện thành một prompt cho một tab Claude của {repo}.", { repo: basename(m.repo) })}
                  </DialogDescription>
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
                  <div className="grid gap-1.5">
                    <Label>{tr("Gộp sự kiện trong")}</Label>
                    <Select value={String(m.batchSec ?? 0)} options={BATCH.map(([v, l]) => [v, tr(l)])} onChange={(v) => set({ batchSec: Number(v) })} />
                  </div>
                  {template(m).authors && (
                    <div className="grid gap-1.5">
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
                    {risky && " " + tr("Tab này chạy --dangerously-skip-permissions, nên mặc định dùng Hộp thư.")}
                  </AlertDescription>
                </Alert>
              </div>
            )}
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
                      <div className="overflow-hidden rounded-xl border">
                        <table className="w-full text-[12.5px]">
                          <thead className="bg-card text-muted-foreground">
                            <tr>
                              <th className="px-2.5 py-1.5 text-left font-medium">{tr("Tiêu đề")}</th>
                              <th className="px-2.5 py-1.5 text-left font-medium">{tr("Trạng thái")}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {run.items.slice(0, 8).map((i) => (
                              <tr key={i.id} className="border-t">
                                <td className="px-2.5 py-1.5">{i.title}</td>
                                <td className="px-2.5 py-1.5 text-muted-foreground">{i.state.split("|")[0]}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    <div className="grid gap-1.5">
                      <Label>{tr("Prompt mẫu cho lần có sự kiện")}</Label>
                      <pre className="rounded-xl border bg-terminal p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">
                        {buildPrompt(
                          { ...m, name },
                          [{ text: run.items[0]?.title ?? tr("(sự kiện)"), url: run.items[0]?.url }],
                          tr(TOOL_NAME[m.tool]),
                          basename(m.repo),
                        )}
                      </pre>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 border-t px-5.5 py-3">
            <Button variant="ghost" onClick={onClose}>
              {tr("Huỷ")}
            </Button>
            <span className="flex-1" />
            {step > 0 && (
              <Button variant="outline" onClick={() => setStep(step - 1)}>
                {tr("Quay lại")}
              </Button>
            )}
            {step < 5 ? (
              <Button disabled={!canNext} onClick={() => setStep(step + 1)}>
                {tr("Tiếp")}
              </Button>
            ) : (
              <Button disabled={!run?.items} onClick={() => (onSave({ ...m, name, on: true }), onClose())}>
                <Check />
                {edit ? tr("Lưu") : tr("Lưu và bật")}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function KindIconGlyph({ kind }: { kind: MonitorKind }) {
  const Icon = KIND_META[kind].icon;
  return <Icon className="size-4" />;
}

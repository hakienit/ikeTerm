import { useEffect, useState } from "react";
import { confirmDialog } from "@/components/ConfirmHost";
import { Alert } from "@/components/ui/alert";
import { hostArgs, secretsOf, toHost, tokensLost, tokensSent, tokensToSend } from "@/lib/hostMonitors";
import { LOCAL_HOST } from "@/lib/workflows";
import { invoke } from "@tauri-apps/api/core";
import { Check } from "lucide-react";
import { basename } from "@/lib/worktrees";
import { KIND_META } from "@/components/MonitorPanel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { tr } from "@/lib/i18n";
import { defaultTemplate, fetchesText, TOOL_NAME, type Item, type Monitor, type MonitorKind, type MonitorTool } from "@/lib/monitor";
import { dryRun } from "@/lib/useMonitors";
import { cn } from "@/lib/utils";
import { KINDS, eventChoices, JQL_PRESETS, STEPS, NO_EVENTS, type Props } from "@/components/monitor-dialog/common";
import { ProjectStep, KindStep, ToolStep, TargetStep, TestStep } from "@/components/monitor-dialog/steps";
import { ParamsStep } from "@/components/monitor-dialog/ParamsStep";
import { unreadable } from "@/lib/framework";

/** Six steps: project, kind, tool, params, target and delivery, dry run. Editing opens on the params. */
export function MonitorDialog(props: Props) {
  const c = useMonitorDialog(props);
  const { canNext, edit, m, onClose, picked, run, save, saveError, saving, setStep, step, hosts } = c;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="grid h-[min(600px,calc(100vh-40px))] grid-cols-[200px_1fr] gap-0 overflow-hidden p-0 sm:max-w-3xl max-sm:grid-cols-1">
        <nav aria-label={tr("Các bước")} className="flex flex-col border-r bg-background p-3 pt-5 max-sm:hidden">
          <DialogTitle className="mx-2 mb-3.5 text-(length:--text-md)">{edit ? tr("Sửa monitor") : tr("Monitor mới")}</DialogTitle>
          <ol className="grid gap-0.5">
            {STEPS.map((s, i) => (
              <li key={s}>
                <Button
                  type="button"
                  variant="row"
                  size="row"
                  disabled={i > step}
                  aria-current={i === step ? "step" : undefined}
                  onClick={() => setStep(i)}
                  className={cn("flex w-full items-center gap-2.5", i === step && "bg-muted text-foreground")}
                >
                  <span
                    className={cn(
                      "grid size-5 shrink-0 place-items-center rounded-full border text-(length:--text-caption)",
                      i === step && "border-primary bg-primary text-primary-foreground",
                      i < step && "border-transparent bg-primary/20 text-primary",
                    )}
                  >
                    {i < step ? <Check className="size-3" /> : i + 1}
                  </span>
                  {tr(s)}
                </Button>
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
            {m.target && !m.host && (
              <div>
                {tr("Gửi tới")}: <b className="font-medium text-foreground">{m.target.name}</b>
              </div>
            )}
            {m.host && (
              <div>
                {tr("Chạy ở")}: <b className="font-medium text-foreground">{hosts.find((h) => h.id === m.host!.hostId)?.name ?? m.host.hostId}</b>
              </div>
            )}
          </dl>
        </nav>
        <div className="flex min-h-0 min-w-0 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto px-5.5 py-5">
            <ProjectStep c={c} />
            <KindStep c={c} />
            <ToolStep c={c} />
            <ParamsStep c={c} />
            <TargetStep c={c} />
            <TestStep c={c} />
          </div>
          {saveError && (
            <Alert variant="destructive" className="mx-5.5 mb-2 w-auto">
              {saveError}
            </Alert>
          )}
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
              <Button disabled={!run?.items || saving} onClick={() => void save()}>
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

/** The monitor wizard's state: the monitor being made or edited, the step, what each step may go on with, and the test run. */
export function useMonitorDialog({
  repos,
  edit,
  seed,
  workflows = [],
  cfg,
  ready: readyHere,
  tabsOf,
  skipsPermissions,
  onSave,
  onSettings,
  onClose,
  hosts = [],
}: Props) {
  const [step, setStep] = useState(edit ? 3 : seed ? 1 : 0);
  const [m, setM] = useState<Monitor>(
    () =>
      edit ?? {
        id: crypto.randomUUID(),
        name: "",
        repo: seed?.repo ?? (repos.length === 1 ? repos[0] : ""),
        kind: "issue",
        tool: "jira",
        params: {},
        everySec: 120,
        on: true,
        target: null,
        deliver: "inbox",
        whenClosed: "hold",
        template: defaultTemplate("issue"),
        // this machine's host runs a new one (IKE-226): it goes on with the app closed, and what it finds waits for approval
        host: hosts.some((h) => h.id === LOCAL_HOST) ? { hostId: LOCAL_HOST, id: "", workflow: "", rule: null, webhook: null } : undefined,
      },
  );
  const [picked, setPicked] = useState({ kind: !!edit, tool: !!edit });
  const [remote, setRemote] = useState<string | null>(null);
  const [run, setRun] = useState<{ items?: Item[]; error?: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // a host runs it: that host's workflows; one on another machine has its own logins, which its test run checks
  const hostId = m.host?.hostId ?? null;
  const away = hostId !== null && hostId !== LOCAL_HOST;
  const [hostFlows, setHostFlows] = useState<{ id: string; name: string; stages?: number }[]>([]);
  useEffect(() => {
    setHostFlows([]);
    if (hostId === null) return;
    invoke<{ id: string; name: string; stages?: number }[]>("workflow_list", hostArgs(hostId)).then(setHostFlows, () => setHostFlows([]));
  }, [hostId]);
  const ready = away ? { ...readyHere, gitlab: true, github: true } : readyHere;
  const set = (patch: Partial<Monitor>) => setM((x) => ({ ...x, ...patch }));
  const param = (k: string, v: string) => setM((x) => ({ ...x, params: { ...x.params, [k]: v } }));
  const events = new Set((m.params.events ?? "").split(",").filter(Boolean));
  const tabs = m.repo ? tabsOf(m.repo) : [];

  // The repo's origin decides which tool the dialog suggests: on this machine only, where the folder is.
  useEffect(() => {
    if (!m.repo || away) return setRemote(null);
    invoke<{ code: number | null; stdout: string }>("monitor_exec", {
      cwd: m.repo,
      argv: ["git", "remote", "get-url", "origin"],
      stdin: null,
      secret: null,
      timeoutSecs: 5,
    })
      .then((o) => setRemote(o.code === 0 ? o.stdout.trim() : null))
      .catch(() => setRemote(null));
  }, [m.repo, away]);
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
    // Outside text that can reach agents unasked starts in the inbox (IKE-226); a schedule's own prompt and a tab watch go at once.
    const deliver = fetchesText(kind) ? "inbox" : "auto";
    setM((x) => ({
      ...x,
      // a tab watch runs in the app: this machine's host has no tabs
      host: kind === "agent" && x.host?.hostId === LOCAL_HOST ? undefined : x.host,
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
  const canNext = [
    !!m.repo.trim(),
    picked.kind,
    picked.tool && ready[m.tool],
    paramsOk(),
    m.host ? !!m.host.workflow && !hostFlows.some((w) => w.id === m.host!.workflow && unreadable(w)) : !!m.target,
    !!run?.items,
  ][step];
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
    (m.host ? testOnHost() : dryRun({ ...m, name }, cfg)).then(
      (items) => !stale && setRun({ items }),
      (e) => !stale && setRun({ error: e instanceof Error ? e.message : String(e) }),
    );
    return () => void (stale = true);
  }, [step]);

  /** The test run of a monitor a host runs: on that host, after the tokens it needs went there, as the user confirmed. */
  async function testOnHost(): Promise<Item[]> {
    const run = m.host!;
    const h = toHost({ ...m, name }, cfg, run);
    const names = tokensToSend(run.hostId, secretsOf(h));
    if (names.length) {
      const where = hosts.find((x) => x.id === run.hostId)?.name ?? run.hostId;
      const ok = await confirmDialog(
        tr("Gửi token {names} của máy này sang host {host}? Host giữ token để tự lấy dữ liệu, kể cả khi app đóng.", { names: names.join(", "), host: where }),
        { title: tr("Gửi token sang host"), kind: "warning", okLabel: tr("Gửi"), cancelLabel: tr("Hủy") },
      ).catch(() => false);
      if (!ok) throw new Error(tr("Chưa gửi token, nên host chưa chạy thử được."));
      for (const n of names) await invoke("host_monitor_secret_push", { ...hostArgs(run.hostId), name: n });
      tokensSent(run.hostId, names);
    }
    return invoke<Item[]>("host_monitor_test", { ...hostArgs(run.hostId), monitor: h }).catch((e) => {
      tokensLost(run.hostId, secretsOf(h), String(e));
      throw e;
    });
  }

  /** Saves and closes; a host's error keeps the form open, with what it said. */
  async function save() {
    setSaving(true);
    setSaveError(null);
    try {
      await onSave({ ...m, name, on: true });
      onClose();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  const targetTab = tabs.find((t) => (m.target?.sessionId && t.sessionId === m.target.sessionId) || t.title === m.target?.name);
  const risky = targetTab ? skipsPermissions(targetTab.id) : false;
  return {
    canNext,
    cfg,
    hosts,
    hostFlows,
    away,
    save,
    saving,
    saveError,
    edit,
    events,
    guess,
    m,
    name,
    onClose,
    onSave,
    onSettings,
    param,
    paramsOk,
    pickKind,
    pickTool,
    picked,
    ready,
    remote,
    repos,
    risky,
    run,
    set,
    setM,
    setPicked,
    setRemote,
    setRun,
    setStep,
    skipsPermissions,
    step,
    tabs,
    tabsOf,
    workflows,
    targetTab,
  };
}

export type MonitorDialogState = ReturnType<typeof useMonitorDialog>;

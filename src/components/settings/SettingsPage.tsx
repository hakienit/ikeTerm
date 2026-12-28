import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowLeft, LoaderCircle, Search } from "lucide-react";
import { confirmDialog } from "@/components/ConfirmHost";
import { UsagePanel } from "@/components/UsageView";
import { AccountsSection } from "@/components/settings/Accounts";
import { AppearanceSection } from "@/components/settings/Appearance";
import { AgentSection, PresetsSection, SnippetsSection, WorktreeSection } from "@/components/settings/ConfigSections";
import { initial, parseEnv, problem } from "@/components/settings/form";
import type { Framework } from "@/lib/framework";
import type { GateRule } from "@/lib/gates";
import { DesignSystemPage } from "@/components/design-system/DesignSystemPage";
import { ScreensPage } from "@/components/design-canvas/ScreensPage";
import { RemoteHostsSection } from "@/components/settings/RemoteHosts";
import { Integrations } from "@/components/settings/Integrations";
import { LibrarySection } from "@/components/settings/Library";
import { FrameworkSection, type FrameworkPart } from "@/components/settings/FrameworkSection";
import { DraftGuardProvider, useDraftGuardRoot } from "@/components/settings/draftGuard";
import type { Job } from "@/lib/jobs";
import { AboutSection, NotificationsSection, ShortcutsSection, TerminalSection } from "@/components/settings/Prefs";
import { GROUPS, SECTIONS, type Section } from "@/components/settings/sections";
import { Query } from "@/components/settings/ui";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { splitArgs } from "@/lib/args";
import { tr } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import type { LoadedConfig } from "@/types";

// The docs carry every FRD and guide: their chunk loads when the page opens, not with the app.
const DocsPage = lazy(() => import("@/components/docs/DocsPage"));
/** Sections that fill the content area with a page of their own, outside the form, and have no setting rows to search. */
const ownPage = (id: Section) => id === "design" || id === "docs" || id === "screens";

const isMac = navigator.platform.startsWith("Mac");

type Props = {
  /** The config as last loaded. The form starts from it each time the page opens. */
  config: LoadedConfig;
  /** The repo selected in the sidebar, whose guessed commands are shown. */
  repo: string | null;
  onSaved: (config: LoadedConfig) => void;
  onClose: () => void;
  /** Opens a tab that signs a new account in, with that account's config dir. */
  onSignIn: (configDir: string) => void;
  /** Makes claude tabs run with this account (null: the system one) and restarts the open ones. */
  onSwitchAccount: (configDir: string | null, name: string) => void;
  /** The section to open on. Usage opens from the top bar and from ⌘⇧U. */
  initialSection?: Section;
  /** Repos the agent library can show. */
  repos: string[];
  /** Opens the run dialog on a repo's workflow (null: send the task to the repo's lead). */
  onRunWorkflow: (repo: string, workflow: string | null) => void;
  /** Opens the run dialog on a saved workflow of ikeTerm, in the sidebar's repo. */
  onRunOwnWorkflow: (workflowId: string) => void;
  /** The user's gate rules and how to save them. */
  gateRules: GateRule[];
  onSaveGateRules: (next: GateRule[]) => Promise<void>;
  /** ikeTerm's own roles, workflows and role bindings. */
  framework: Framework;
  onSaveFramework: (change: (fw: Framework) => Framework) => Promise<void>;
  onRestoreFramework: () => Promise<number>;
  /** framework.json could not be read: where its copy was set aside, or why that failed (saving is then off). */
  frameworkBroken?: { copy: string } | { error: string } | null;
  jobs: Job[];
  onNewSkill: () => void;
  /** Whether ikeTerm may set a ticket's status on the tracker, and the user's change of it. */
  statusWrites: boolean;
  onStatusWrites: (on: boolean) => void;
};

/**
 * Settings as a page over the whole window: a searchable list of sections on the left, rows of settings on the right.
 * Appearance, Terminal, and Notifications are per-machine preferences that apply at once.
 * The rest edits config.json; a save bar shows while there are unsaved changes. Keys the form does not show stay as they are.
 */
export function SettingsPage({
  config,
  repo,
  onSaved,
  onClose,
  onSignIn,
  onSwitchAccount,
  initialSection = "appearance",
  repos,
  onRunWorkflow,
  onRunOwnWorkflow,
  gateRules,
  onSaveGateRules,
  framework,
  onSaveFramework,
  onRestoreFramework,
  frameworkBroken,
  jobs,
  onNewSkill,
  statusWrites,
  onStatusWrites,
}: Props) {
  const [section, setSection] = useState<Section>(initialSection);
  const [fwPart, setFwPart] = useState<FrameworkPart>("workflow");
  const guard = useDraftGuardRoot();
  /** Runs a move that would drop an unsaved draft, once the user lets the draft go. */
  const guarded = (move: () => void) => void guard.confirm().then((ok) => ok && move());
  /** A workflow or role a search result opens Framework on. */
  const [fwPick, setFwPick] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [saved, setSaved] = useState(() => initial(config));
  const [form, setForm] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** An error of the Framework or the library: shown in that section, not in the config save bar. */
  const [panelError, setPanelError] = useState<string | null>(null);
  const cleared =
    <A extends unknown[], R>(f: (...a: A) => Promise<R>) =>
    (...a: A) =>
      f(...a).then((r) => (setPanelError(null), r));
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const invalid = problem(form.presets, form.snippets, form.maxBusy, form.claudeEnv);
  const searching = query.trim() !== "";

  // Esc leaves the page, unless an open menu or dialog took it first.
  const leaveRef = useRef(leave);
  useEffect(() => {
    leaveRef.current = leave;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        // Esc in a field only leaves the field
        const t = e.target as HTMLElement | null;
        if (t && (t.matches("input, textarea, select") || t.isContentEditable)) return t.blur();
        void leaveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function save() {
    // only the save bar saves: a button of another section (Framework, the library) inside the form submits it too
    if (invalid || busy || !dirty) return;
    setBusy(true);
    setError(null);
    try {
      const next = await invoke<LoadedConfig>("save_config", {
        patch: {
          presets: form.presets.map((p) => ({ name: p.name.trim(), command: splitArgs(p.text) })),
          snippets: form.snippets.map((s) => ({ ...s, name: s.name.trim() })),
          worktreeRoot: form.worktreeRoot.trim() || null,
          worktreePostCreate: form.postCreate.trim(),
          compareCommand: form.compare.trim(),
          maxBusyAgents: Number(form.maxBusy.trim()),
          claudeFullscreen: form.fullscreen,
          terminalImages: form.terminalImages,
          quitAction: form.quitAction,
          hostAutostart: form.hostAutostart,
          claudeArgs: splitArgs(form.claudeArgs),
          claudeEnv: parseEnv(form.claudeEnv).env,
        },
      });
      onSaved(next);
      const fresh = initial(next);
      setSaved(fresh);
      setForm(fresh);
      toast.success(tr("Đã lưu cài đặt."));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    if (busy) return;
    if (!(await guard.confirm())) return;
    if (dirty && !(await confirmDialog(tr("Bỏ các thay đổi chưa lưu?"), { title: tr("Cài đặt"), kind: "warning" }))) return;
    onClose();
  }

  const body: Record<Section, ReactNode> = {
    usage: <UsagePanel />,
    integrations: <Integrations config={config} onSaved={onSaved} statusWrites={statusWrites} onStatusWrites={onStatusWrites} />,
    appearance: <AppearanceSection />,
    terminal: <TerminalSection />,
    notifications: <NotificationsSection />,
    shortcuts: <ShortcutsSection />,
    agent: <AgentSection form={form} set={set} />,
    accounts: <AccountsSection config={config} onSignIn={onSignIn} onSwitchAccount={onSwitchAccount} onError={setError} />,
    hosts: <RemoteHostsSection onError={setError} />,
    library: (
      <LibrarySection
        repos={repos}
        repo={repo}
        onRun={onRunWorkflow}
        onError={setPanelError}
        gateRules={gateRules}
        framework={framework}
        onOpenFramework={(part) => guarded(() => (setFwPart(part), setSection("framework")))}
        jobs={jobs}
        onNewSkill={onNewSkill}
        onSaveFramework={cleared(onSaveFramework)}
      />
    ),
    framework: (
      <FrameworkSection
        part={fwPart}
        onPart={(p) => guarded(() => setFwPart(p))}
        picked={fwPick}
        repos={repos}
        repo={repo}
        framework={framework}
        onSaveFramework={cleared(onSaveFramework)}
        onRestoreFramework={cleared(onRestoreFramework)}
        gateRules={gateRules}
        onSaveGateRules={cleared(onSaveGateRules)}
        onError={setPanelError}
        onRunWorkflow={onRunOwnWorkflow}
        openJobs={(id) => jobs.filter((j) => !j.closed && j.workflow.id === id).length}
      />
    ),
    worktree: <WorktreeSection form={form} set={set} repo={repo} repos={repos} />,
    presets: <PresetsSection form={form} set={set} />,
    snippets: <SnippetsSection form={form} set={set} />,
    design: null,
    screens: null,
    docs: null,
    about: <AboutSection />,
  };

  const sectionView = (id: Section) => {
    const s = SECTIONS.find((x) => x.id === id)!;
    return (
      <section
        key={id}
        aria-labelledby={`settings-${id}`}
        className={cn(
          "flex flex-col gap-4",
          id !== "usage" && id !== "library" && id !== "framework" && !ownPage(id) && "[&:not(:has([data-setting-row]))]:hidden",
        )}
      >
        <header className="flex flex-col gap-1">
          <h2 id={`settings-${id}`} className="text-lg font-semibold">
            {tr(s.label)}
          </h2>
          <p className="text-sm text-muted-foreground">{tr(s.description)}</p>
        </header>
        {frameworkBroken && id === "framework" && (
          <Alert variant="destructive" role="alert" className="py-2">
            <AlertDescription className="whitespace-pre-wrap">
              {"copy" in frameworkBroken
                ? tr("framework.json bị hỏng nên không đọc được. Đã cất bản cũ ở {path}; Framework đang dùng bộ mẫu.", { path: frameworkBroken.copy })
                : tr("framework.json bị hỏng và không cất được bản cũ ({error}). Framework tạm không lưu để không ghi đè file của bạn.", {
                    error: frameworkBroken.error,
                  })}
            </AlertDescription>
          </Alert>
        )}
        {panelError && (id === "library" || id === "framework") && (
          <Alert variant="destructive" role="alert" className="flex items-start gap-2 py-2">
            <AlertDescription className="min-w-0 flex-1 whitespace-pre-wrap">{panelError}</AlertDescription>
            <Button type="button" size="xs" variant="ghost" onClick={() => setPanelError(null)}>
              {tr("Đóng")}
            </Button>
          </Alert>
        )}
        {body[id]}
      </section>
    );
  };

  return (
    <DraftGuardProvider value={guard}>
      <section aria-label={tr("Cài đặt")} className="fixed inset-0 z-40 flex flex-col bg-background text-foreground">
        {/* Top strip: same height as the app's, holds the macOS window buttons and drags the window. */}
        <div data-tauri-drag-region className={cn("flex h-[48px] shrink-0 items-center gap-3 border-b bg-sidebar pr-4", isMac ? "pl-[96px]" : "pl-4")}>
          <Button variant="ghost" size="sm" onClick={() => void leave()} autoFocus>
            <ArrowLeft data-icon="inline-start" />
            {tr("Quay lại")}
          </Button>
          <span data-tauri-drag-region className="text-sm font-semibold">
            {tr("Cài đặt")}
          </span>
        </div>
        <div className="flex min-h-0 flex-1">
          <nav aria-label={tr("Mục cài đặt")} className="flex w-60 shrink-0 flex-col gap-4 overflow-y-auto border-r bg-sidebar p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                aria-label={tr("Tìm cài đặt")}
                placeholder={tr("Tìm cài đặt")}
                className="pl-8"
                value={query}
                onChange={(e) => {
                  const v = e.target.value;
                  // the search draws other sections: when it starts and when it ends, an open editor goes away
                  if (searching !== !!v.trim()) guarded(() => setQuery(v));
                  else setQuery(v);
                }}
              />
            </div>
            {GROUPS.map((g) => (
              <div key={g.label} className="flex flex-col gap-0.5">
                <span className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">{tr(g.label)}</span>
                {g.sections.map((s) => (
                  <Button
                    variant="row"
                    size="row"
                    key={s.id}
                    type="button"
                    aria-current={!searching && s.id === section ? "page" : undefined}
                    onClick={() =>
                      guarded(() => {
                        setQuery("");
                        setPanelError(null);
                        setSection(s.id);
                      })
                    }
                    className={cn(
                      "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm text-muted-foreground transition-colors outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
                      !searching && s.id === section && "bg-sidebar-accent text-foreground",
                    )}
                  >
                    <s.icon className="size-4 shrink-0" />
                    {tr(s.label)}
                  </Button>
                ))}
              </div>
            ))}
          </nav>
          {/* The design system and the docs fill the content area with their own tree, outside the form: their buttons submit nothing. */}
          {!searching && section === "design" ? (
            <DesignSystemPage />
          ) : !searching && section === "screens" ? (
            <ScreensPage />
          ) : !searching && section === "docs" ? (
            <Suspense fallback={null}>
              <DocsPage />
            </Suspense>
          ) : (
            <form
              className="flex min-w-0 flex-1 flex-col"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <div className="min-h-0 flex-1 overflow-y-auto">
                <Query.Provider value={query.trim()}>
                  {/* While searching every section is drawn and rows that do not match drop out; the note shows when none is left. */}
                  <div
                    className={cn(
                      "mx-auto flex flex-col gap-10 px-8 py-8 [&:not(:has([data-setting-row]))_[data-empty]]:block",
                      // the asset catalogue is a wall of pictures: it takes the width the other sections leave empty
                      !searching && (section === "library" || section === "framework") ? "max-w-6xl" : "max-w-3xl",
                    )}
                  >
                    {searching && (
                      <FrameworkHits
                        query={query.trim()}
                        framework={framework}
                        open={(part, id) => guarded(() => (setQuery(""), setPanelError(null), setFwPart(part), setFwPick(id), setSection("framework")))}
                      />
                    )}
                    {searching
                      ? SECTIONS.filter(
                          (s) =>
                            s.id !== "library" &&
                            s.id !== "framework" &&
                            !ownPage(s.id) &&
                            // Usage has no setting rows to match: it shows when its own name or text does
                            (s.id !== "usage" || `${tr(s.label)} ${tr(s.description)}`.toLowerCase().includes(query.trim().toLowerCase())),
                        ).map((s) => sectionView(s.id))
                      : sectionView(section)}
                    {searching && (
                      <p data-empty className="hidden text-sm text-muted-foreground">
                        {tr("Không có cài đặt nào khớp.")}
                      </p>
                    )}
                  </div>
                </Query.Provider>
              </div>
              {(dirty || error) && (
                <div className="flex shrink-0 items-center gap-3 border-t bg-sidebar px-8 py-3">
                  {error || invalid ? (
                    <Alert variant={error ? "destructive" : "default"} className="min-w-0 flex-1 py-2">
                      <AlertDescription className="whitespace-pre-wrap">{error ?? invalid}</AlertDescription>
                    </Alert>
                  ) : (
                    <span className="flex-1 text-sm text-muted-foreground">{tr("Có thay đổi chưa lưu")}</span>
                  )}
                  <Button type="button" variant="ghost" disabled={busy || !dirty} onClick={() => (setForm(saved), setError(null))}>
                    {tr("Bỏ thay đổi")}
                  </Button>
                  <Button type="submit" disabled={busy || invalid !== null || !dirty}>
                    {busy && <LoaderCircle data-icon="inline-start" className="animate-spin" />}
                    {tr("Lưu")}
                  </Button>
                </div>
              )}
            </form>
          )}
        </div>
      </section>
    </DraftGuardProvider>
  );
}

/** ikeTerm's workflows and roles whose name or description matches a Settings search; a result opens it in Framework. */
function FrameworkHits({ query, framework, open }: { query: string; framework: Framework; open: (part: FrameworkPart, id: string) => void }) {
  const q = query.toLowerCase();
  const match = (name: string, text: string) => `${name} ${text}`.toLowerCase().includes(q);
  const hits = [
    ...framework.workflows
      .filter((w) => match(w.name, w.description))
      .map((w) => ({ part: "workflow" as const, id: w.id, name: w.name, kind: tr("Quy trình") })),
    ...framework.roles.filter((r) => match(r.name, r.summary)).map((r) => ({ part: "role" as const, id: r.id, name: r.name, kind: tr("Role") })),
  ];
  if (hits.length === 0) return null;
  return (
    <section aria-labelledby="settings-search-framework" className="flex flex-col gap-2">
      <h2 id="settings-search-framework" className="text-lg font-semibold">
        {tr("Framework")}
      </h2>
      <ul className="flex flex-col overflow-hidden rounded-lg border">
        {hits.map((h) => (
          <li key={h.part + h.id} data-setting-row className="border-b last:border-b-0">
            <Button type="button" variant="row" size="row" className="w-full justify-start gap-2 px-4 py-2.5 text-sm" onClick={() => open(h.part, h.id)}>
              <span className="text-muted-foreground">{h.kind} ·</span> {h.name}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

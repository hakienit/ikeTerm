import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { basename } from "@/lib/worktrees";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { FrameworkPanel } from "@/components/settings/FrameworkPanel";
import { GateRules } from "@/components/settings/GateRules";
import { RoleBindings } from "@/components/settings/RoleBindings";
import { RoleSkills } from "@/components/settings/RoleSkills";
import type { Framework } from "@/lib/framework";
import type { Job } from "@/lib/jobs";
import { skillSources } from "@/lib/skillPrompt";
import type { GateRule } from "@/lib/gates";
import type { Library, LibItem } from "@/types";

type Scope = "repo" | "global" | "iketerm";
const SCOPES: { id: Scope; label: string }[] = [
  { id: "repo", label: "Repo" },
  { id: "global", label: "Global" },
  { id: "iketerm", label: "ikeTerm" },
];
const KINDS = [
  { id: "workflow", label: "Workflows", kinds: ["workflow"] },
  { id: "skill", label: "Skills", kinds: ["skill", "command"] },
  { id: "agent", label: "Agents", kinds: ["agent"] },
  { id: "rule", label: "Rules", kinds: ["rule"] },
  { id: "mcp", label: "MCP", kinds: ["mcp"] },
] as const;
type KindId = (typeof KINDS)[number]["id"];
const EMPTY: Library = { items: [], orchestration: null };

const seg = "rounded-md px-3 py-1 text-xs text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground";

type Props = {
  repos: string[];
  /** The repo picked in the sidebar: the library opens on it. */
  repo: string | null;
  /** Opens the run dialog on a repo, with a workflow picked (null: the repo's lead gets a plain request). */
  onRun: (repo: string, workflow: string | null) => void;
  onError: (message: string) => void;
  /** The user's gate rules and how to save the whole list. */
  gateRules: GateRule[];
  onSaveGateRules: (next: GateRule[]) => Promise<void>;
  /** ikeTerm's own roles, workflows and per-repo role bindings. */
  framework: Framework;
  onSaveFramework: (next: Framework) => Promise<void>;
  onRestoreFramework: () => Promise<void>;
  /** Jobs: a skill a job produced carries its job's id. */
  jobs: Job[];
  /** Opens the "turn work into a skill" dialog with a tab to choose. */
  onNewSkill: () => void;
};

/**
 * The agent library: every workflow, skill, agent, rule and MCP server Claude Code uses, by scope. A repo's own are read
 * from the repo and never written. A repo that runs its agents itself shows its workflows to read; the run button
 * then only sends the task to its lead as plain text.
 */
export function LibrarySection({
  repos,
  repo,
  onRun,
  onError,
  gateRules,
  onSaveGateRules,
  framework,
  onSaveFramework,
  onRestoreFramework,
  jobs,
  onNewSkill,
}: Props) {
  const [scope, setScope] = useState<Scope>("repo");
  const [target, setTarget] = useState(repo && repos.includes(repo) ? repo : (repos[0] ?? ""));
  const [kind, setKind] = useState<KindId>("workflow");
  const [query, setQuery] = useState("");
  const [lib, setLib] = useState<Library>(EMPTY);
  const [picked, setPicked] = useState<string | null>(null);
  /** Bumped after an import, so both lists are read again. */
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (scope === "repo" && !target) return setLib(EMPTY);
    let live = true;
    invoke<Library>("library_list", { scope, repo: scope === "repo" ? target : null }).then(
      (next) => live && setLib(next),
      (e) => {
        if (live) setLib(EMPTY);
        onError(String(e));
      },
    );
    return () => {
      live = false;
    };
  }, [scope, target, onError, reload]);

  /** Skills a role may carry: ikeTerm's own library and the global one. */
  const [skillChoices, setSkillChoices] = useState<{ scope: "iketerm" | "global"; name: string }[]>([]);
  useEffect(() => {
    Promise.all(
      (["iketerm", "global"] as const).map((sc) =>
        invoke<Library>("library_list", { scope: sc, repo: null }).then(
          (l) => l.items.filter((i) => i.kind === "skill").map((i) => ({ scope: sc, name: i.name })),
          () => [],
        ),
      ),
    ).then((lists) => setSkillChoices(lists.flat()));
  }, [reload]);
  const [globalMcp, setGlobalMcp] = useState<string[]>([]);
  useEffect(() => {
    invoke<Library>("library_list", { scope: "global", repo: null }).then(
      (g) => setGlobalMcp(g.items.filter((i) => i.kind === "mcp").map((i) => i.name)),
      () => {},
    );
  }, []);
  const mcpNames = [...new Set([...globalMcp, ...lib.items.filter((i) => i.kind === "mcp").map((i) => i.name)])];
  const own = scope === "iketerm";
  const count = (id: KindId) =>
    own
      ? id === "workflow"
        ? framework.workflows.length
        : id === "agent"
          ? framework.roles.length
          : id === "skill"
            ? lib.items.filter((i) => i.kind === "skill").length
            : 0
      : lib.items.filter((i) => (KINDS.find((k) => k.id === id)!.kinds as readonly string[]).includes(i.kind)).length;
  const list = useMemo(() => {
    const kinds = KINDS.find((k) => k.id === kind)!.kinds as readonly string[];
    const q = query.trim().toLowerCase();
    return lib.items.filter((i) => kinds.includes(i.kind) && (!q || `${i.name} ${i.description}`.toLowerCase().includes(q)));
  }, [lib, kind, query]);
  const item = list.find((i) => i.path + i.name === picked) ?? list[0];
  const lead = scope === "repo" && lib.orchestration !== null;
  /** The roles that carry a skill: in the repo's table, or in the role itself for ikeTerm's and the global ones. */
  const usedBy = (i: LibItem): string[] =>
    i.kind !== "skill"
      ? []
      : scope === "repo"
        ? framework.roles.filter((r) => framework.repoSkills?.[target]?.[r.id]?.includes(i.name)).map((r) => r.name)
        : framework.roles.filter((r) => r.skills?.some((k) => k.scope === (scope === "global" ? "global" : "iketerm") && k.name === i.name)).map((r) => r.name);
  const importSkill = (name: string) =>
    invoke<string>("skill_import", { name }).then(
      () => setReload((n) => n + 1),
      (e) => onError(String(e)),
    );
  /** Skills the user confirmed came out of a job, by name, for the two libraries ikeTerm may write into. */
  const sources = useMemo(
    () => (scope === "repo" ? new Map<string, string[]>() : skillSources(jobs, scope === "global" ? "global" : "iketerm")),
    [jobs, scope],
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label={tr("Phạm vi")} className="inline-flex rounded-lg border p-0.5">
          {SCOPES.map((s) => (
            <button key={s.id} type="button" aria-pressed={scope === s.id} onClick={() => setScope(s.id)} className={seg}>
              {s.label}
            </button>
          ))}
        </div>
        {scope === "repo" && (
          <select
            aria-label={tr("Repo")}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className="h-8 max-w-56 rounded-lg border bg-background px-2 text-xs"
          >
            {repos.map((r) => (
              <option key={r} value={r}>
                {basename(r)}
              </option>
            ))}
          </select>
        )}
        <div role="group" aria-label={tr("Loại")} className="inline-flex rounded-lg border p-0.5">
          {KINDS.map((k) => (
            <button key={k.id} type="button" aria-pressed={kind === k.id} onClick={() => setKind(k.id)} className={seg}>
              {k.label} <span className="text-muted-foreground/70">{count(k.id)}</span>
            </button>
          ))}
        </div>
        <Input
          aria-label={tr("Lọc")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tr("Lọc theo tên hoặc mô tả")}
          className="h-8 min-w-40 max-w-64 flex-1"
        />
      </div>

      {lead && lib.orchestration && (
        <div role="note" className="rounded-xl border border-state-waiting/45 bg-state-waiting/8 px-3 py-2.5 text-xs leading-relaxed">
          <b className="text-state-waiting">{tr("Repo có vẻ tự điều phối.")}</b>{" "}
          {tr(
            "Lead của repo tự chọn workflow: ikeTerm gợi ý gửi việc dạng văn bản thường, không gọi tên workflow, không gõ lệnh chế độ hay lời duyệt thay bạn.",
          )}{" "}
          <span className="text-muted-foreground">{tr("Nhận ra từ: {signals}", { signals: lib.orchestration.signals.join(" · ") })}</span>
        </div>
      )}

      {scope === "repo" && kind === "agent" && (
        <RoleBindings
          fw={framework}
          repo={target}
          agents={lib.items.filter((i) => i.kind === "agent").map((i) => i.name)}
          save={onSaveFramework}
          onError={onError}
        />
      )}
      {scope === "repo" && kind === "agent" && (
        <RoleSkills
          fw={framework}
          repo={target}
          skills={lib.items.filter((i) => i.kind === "skill").map((i) => i.name)}
          save={onSaveFramework}
          onError={onError}
        />
      )}
      {own && (kind === "workflow" || kind === "agent") ? (
        <FrameworkPanel
          fw={framework}
          kind={kind}
          query={query}
          mcpNames={mcpNames}
          skillChoices={skillChoices}
          save={onSaveFramework}
          restore={onRestoreFramework}
          onError={onError}
        />
      ) : (
        <div className="grid grid-cols-[minmax(14rem,19rem)_1fr] items-start gap-3 max-md:grid-cols-1">
          <ul className="overflow-hidden rounded-xl border bg-card" aria-label={tr("Danh sách")}>
            {list.length === 0 && (
              <li className="px-3 py-3 text-xs text-muted-foreground">
                {query
                  ? tr("Không mục nào khớp.")
                  : scope === "iketerm"
                    ? tr("Chưa có. Workflow, skill, agent, rule và MCP của ikeTerm tạo ở phần sau.")
                    : tr("Không có mục nào.")}
              </li>
            )}
            {list.map((i) => (
              <li key={i.path + i.name} className="border-b last:border-b-0">
                <button
                  type="button"
                  aria-current={i === item}
                  onClick={() => setPicked(i.path + i.name)}
                  className={cn(
                    "flex w-full cursor-pointer flex-col gap-0.5 px-3 py-2 text-left hover:bg-muted/50",
                    i === item && "bg-muted/70 shadow-[inset_2px_0_var(--color-ring)]",
                  )}
                >
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-[13px] font-semibold">{i.name}</span>
                    {i.kind === "skill" && i.origin && (
                      <span className="shrink-0 rounded-full border px-1.5 text-[10px] font-normal text-muted-foreground">
                        {tr("nhập từ {src}", { src: i.origin })}
                      </span>
                    )}
                    {i.kind === "skill" && sources.has(i.name) && (
                      <span className="shrink-0 rounded-full border border-state-busy/40 px-1.5 text-[10px] font-normal text-state-busy">
                        {tr("từ job {ids}", { ids: sources.get(i.name)!.slice(0, 3).join(", ") })}
                      </span>
                    )}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">{i.description}</span>
                </button>
              </li>
            ))}
          </ul>
          {kind === "skill" && scope !== "repo" && (
            <div className="col-span-full">
              <Button size="sm" variant="outline" onClick={onNewSkill}>
                {tr("Tạo skill mới từ một việc…")}
              </Button>
            </div>
          )}
          {item && (
            <Detail
              item={item}
              usedBy={usedBy(item)}
              onImport={scope === "global" && item.kind === "skill" ? () => void importSkill(item.name) : undefined}
              scope={scope}
              repo={target}
              lead={lead}
              onRun={onRun}
              onError={onError}
              gateRules={gateRules}
              onSaveGateRules={onSaveGateRules}
            />
          )}
        </div>
      )}
    </div>
  );
}

function Detail({
  item,
  usedBy,
  onImport,
  scope,
  repo,
  lead,
  onRun,
  onError,
  gateRules,
  onSaveGateRules,
}: {
  item: LibItem;
  usedBy: string[];
  onImport?: () => void;
  scope: Scope;
  repo: string;
  lead: boolean;
  onRun: Props["onRun"];
  onError: Props["onError"];
  gateRules: GateRule[];
  onSaveGateRules: Props["onSaveGateRules"];
}) {
  const workflow = item.kind === "workflow";
  return (
    <section aria-label={item.name} className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4">
      <h3 className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">
        {item.name}
        <span className="rounded-full bg-state-shell/15 px-2 py-0.5 text-[11px] font-normal text-state-shell">
          {scope === "repo" ? `Repo · ${basename(repo)}` : scope === "global" ? "Global" : "ikeTerm"}
        </span>
        {workflow && (
          <span
            className={cn(
              "rounded-full px-2 py-0.5 text-[11px] font-normal",
              lead ? "bg-state-waiting/15 text-state-waiting" : "bg-state-busy/15 text-state-busy",
            )}
          >
            {lead ? tr("chạy qua lead") : tr("chạy trực tiếp")}
          </span>
        )}
      </h3>
      {item.description && <p className="text-sm text-muted-foreground">{item.description}</p>}
      {item.kind === "skill" && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">{tr("Dùng bởi")}:</span>
          {usedBy.length === 0 ? (
            <span className="text-muted-foreground">{tr("chưa role nào")}</span>
          ) : (
            usedBy.map((n) => (
              <span key={n} className="rounded-full border px-2">
                {tr("Role {name}", { name: n })}
              </span>
            ))
          )}
          {onImport && (
            <Button size="xs" variant="outline" className="ml-auto" onClick={onImport}>
              {tr("Nhập vào ikeTerm")}
            </Button>
          )}
        </div>
      )}
      {onImport && (
        <p className="text-xs text-muted-foreground">
          {tr("Skill global được đọc tại chỗ mỗi lần chạy. Nhập vào ikeTerm chép một bản độc lập, không đổi theo nguồn.")}
        </p>
      )}
      {scope === "repo" && item.kind === "skill" && (
        <p className="text-xs text-muted-foreground">{tr("Skill của repo chỉ gán được cho role trong bảng ghép của repo này.")}</p>
      )}
      {scope === "iketerm" && item.kind === "skill" && (
        <p className="text-xs text-muted-foreground">{tr("Claude Code không tự nạp skill của ikeTerm. Để dùng, nhắc tab Claude đọc file này rồi làm theo.")}</p>
      )}
      <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-1.5 text-[12.5px]">
        {item.whenToUse && (
          <>
            <dt className="text-muted-foreground">whenToUse</dt>
            <dd className="font-mono text-[11.5px] break-words">{item.whenToUse}</dd>
          </>
        )}
        {item.phases.length > 0 && (
          <>
            <dt className="text-muted-foreground">Phase</dt>
            <dd className="flex flex-wrap gap-1.5">
              {item.phases.map((p) => (
                <span key={p.title} title={p.detail} className="rounded-lg border px-2 py-0.5 text-xs">
                  {p.title}
                  {p.detail && <span className="ml-1 text-[11px] text-muted-foreground">{p.detail}</span>}
                </span>
              ))}
            </dd>
          </>
        )}
        {item.kind === "mcp" && (
          <>
            <dt className="text-muted-foreground">{tr("Kết nối")}</dt>
            <dd>{item.description}</dd>
          </>
        )}
        <dt className="text-muted-foreground">{tr("File nguồn")}</dt>
        <dd className="font-mono text-[11.5px] break-all">{item.path}</dd>
      </dl>
      {item.kind === "mcp" && (
        <p className="rounded-lg bg-muted/40 px-2.5 py-2 text-xs text-muted-foreground">
          {tr(
            "ikeTerm chỉ hiện tên và kiểu kết nối. Lệnh chạy, URL, tham số, biến môi trường và header (có thể chứa token) không bao giờ rời máy chủ MCP của bạn.",
          )}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {workflow && scope === "repo" && (
          <Button size="sm" onClick={() => onRun(repo, item.name)}>
            {tr("Chạy…")}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={() => invoke("open_with", { text: item.path, base: null, with: "default" }).catch((e) => onError(String(e)))}
        >
          {tr("Mở file")}
        </Button>
      </div>
      {workflow && scope === "repo" && (
        <GateRules key={item.name + repo} repo={repo} workflow={item.name} rules={gateRules} onSave={onSaveGateRules} onError={onError} />
      )}
    </section>
  );
}

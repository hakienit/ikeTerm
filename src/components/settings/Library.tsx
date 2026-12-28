import { confirmDialog } from "@/components/ConfirmHost";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { PickSelect } from "@/components/PickSelect";
import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { basename } from "@/lib/worktrees";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { FrameworkPart } from "@/components/settings/FrameworkSection";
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

type Props = {
  repos: string[];
  /** The repo picked in the sidebar: the library opens on it. */
  repo: string | null;
  /** Opens the run dialog on a repo, with a workflow picked (null: the repo's lead gets a plain request). */
  onRun: (repo: string, workflow: string | null) => void;
  onError: (message: string) => void;
  /** The user's gate rules: a repo workflow says how many it has. */
  gateRules: GateRule[];
  /** ikeTerm's own roles and workflows: counted here, edited in the Framework section. */
  framework: Framework;
  /** Opens the Framework section on a part. */
  onOpenFramework: (part: FrameworkPart) => void;
  /** Jobs: a skill a job produced carries its job's id. */
  jobs: Job[];
  /** Opens the "turn work into a skill" dialog with a tab to choose. */
  onNewSkill: () => void;
  /** Saves a change to the framework: after an import, roles may move to the imported copy. */
  onSaveFramework: (change: (fw: Framework) => Framework) => Promise<void>;
};

/**
 * The agent library: every workflow, skill, agent, rule and MCP server Claude Code uses, by scope. A repo's own are read
 * from the repo and never written. ikeTerm's workflows and roles, role bindings and gate rules are edited in the Framework
 * section; here they only link there. A repo that runs its agents itself shows its workflows to read; the run button
 * then only sends the task to its lead as plain text.
 */
export function LibrarySection({ repos, repo, onRun, onError, gateRules, framework, onOpenFramework, jobs, onNewSkill, onSaveFramework }: Props) {
  const [note, setNote] = useState<string | null>(null);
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
  /** Copies a global skill into ikeTerm, says so, and offers to move the roles that carry the global one to the copy. */
  const importSkill = async (name: string) => {
    try {
      await invoke<string>("skill_import", { name });
    } catch (e) {
      return onError(String(e));
    }
    setReload((n) => n + 1);
    const users = framework.roles.filter((r) => r.skills?.some((k) => k.scope === "global" && k.name === name));
    const moved =
      users.length > 0 &&
      (await confirmDialog(
        tr("Đã nhập {name} vào ikeTerm. Đổi {n} role đang dùng bản global ({list}) sang bản vừa nhập?", {
          name,
          n: users.length,
          list: users.map((r) => r.name).join(", "),
        }),
        { title: tr("Nhập vào ikeTerm"), okLabel: tr("Đổi sang bản nhập"), cancelLabel: tr("Giữ bản global") },
      ).catch(() => false));
    if (moved) {
      const swap = (k: { scope: "iketerm" | "global"; name: string }) => (k.scope === "global" && k.name === name ? { scope: "iketerm" as const, name } : k);
      await onSaveFramework((fw) => ({ ...fw, roles: fw.roles.map((r) => (r.skills ? { ...r, skills: r.skills.map(swap) } : r)) })).catch((e) =>
        onError(String(e)),
      );
    }
    setNote(moved ? tr("Đã nhập {name} vào ikeTerm; {n} role dùng bản nhập.", { name, n: users.length }) : tr("Đã nhập {name} vào ikeTerm.", { name }));
  };
  /** Skills the user confirmed came out of a job, by name, for the two libraries ikeTerm may write into. */
  const sources = useMemo(
    () => (scope === "repo" ? new Map<string, string[]>() : skillSources(jobs, scope === "global" ? "global" : "iketerm")),
    [jobs, scope],
  );

  return (
    <div className="flex flex-col gap-3">
      {note && (
        <p role="status" className="text-xs text-state-busy">
          {note}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Segmented value={scope} onChange={setScope} label={tr("Phạm vi")} options={SCOPES.map((s) => [s.id, s.label] as const)} />
        {scope === "repo" && (
          <PickSelect label={tr("Repo")} className="max-w-56" value={target} onChange={setTarget} options={repos.map((r) => [r, basename(r)] as const)} />
        )}
        <Segmented
          value={kind}
          onChange={setKind}
          label={tr("Loại")}
          options={KINDS.map(
            (k) =>
              [
                k.id,
                <>
                  {k.label} <span className="text-muted-foreground/70">{count(k.id)}</span>
                </>,
              ] as const,
          )}
        />
        <Input
          aria-label={tr("Lọc")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tr("Lọc theo tên hoặc mô tả")}
          className="h-8 min-w-40 max-w-64 flex-1"
        />
      </div>

      {lead && lib.orchestration && (
        <Alert variant="warning" role="note" className="text-xs leading-relaxed">
          <div>
            <b className="text-state-waiting">{tr("Repo có vẻ tự điều phối.")}</b>{" "}
            {tr(
              "Lead của repo tự chọn quy trình: ikeTerm gợi ý gửi việc dạng văn bản thường, không gọi tên quy trình, không gõ lệnh chế độ hay lời duyệt thay bạn.",
            )}{" "}
            <span className="text-muted-foreground">{tr("Nhận ra từ: {signals}", { signals: lib.orchestration.signals.join(" · ") })}</span>
          </div>
        </Alert>
      )}

      {scope === "repo" && kind === "agent" && (
        <ToFramework text={tr("Ghép role của ikeTerm với agent và skill của repo này ở mục Framework.")} part="repo" go={onOpenFramework} />
      )}
      {own && (kind === "workflow" || kind === "agent") ? (
        <ToFramework
          text={kind === "workflow" ? tr("Quy trình của ikeTerm tạo và sửa ở mục Framework.") : tr("Role của ikeTerm tạo và sửa ở mục Framework.")}
          part={kind === "workflow" ? "workflow" : "role"}
          go={onOpenFramework}
        />
      ) : (
        <div className="grid grid-cols-[minmax(14rem,19rem)_1fr] items-start gap-3 max-md:grid-cols-1">
          <Card as="ul" className="overflow-hidden" aria-label={tr("Danh sách")}>
            {list.length === 0 && (
              <li className="px-3 py-3 text-xs text-muted-foreground">
                {query
                  ? tr("Không mục nào khớp.")
                  : scope !== "iketerm"
                    ? tr("Không có mục nào.")
                    : kind === "rule"
                      ? tr("ikeTerm chưa có rule riêng. Rule của repo và của máy xem ở phạm vi Repo và Global.")
                      : kind === "mcp"
                        ? tr("ikeTerm chưa có MCP riêng. MCP server của tài khoản quản lý ở Cài đặt › Tích hợp › MCP.")
                        : tr("Chưa có skill của ikeTerm. Tạo từ một việc, hoặc nhập từ phạm vi Global.")}
              </li>
            )}
            {list.map((i) => (
              <li key={i.path + i.name} className="border-b last:border-b-0">
                <Button
                  type="button"
                  variant="row"
                  size="row"
                  aria-current={i === item}
                  onClick={() => setPicked(i.path + i.name)}
                  className={cn("flex w-full flex-col items-stretch gap-0.5", i === item && "bg-muted/70 shadow-[inset_2px_0_var(--color-ring)]")}
                >
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-(length:--text-compact) font-semibold">{i.name}</span>
                    {i.kind === "skill" && i.origin && (
                      <Badge variant="outline" className="shrink-0 border px-1.5 text-(length:--text-2xs) font-normal text-muted-foreground">
                        {tr("nhập từ {src}", { src: i.origin })}
                      </Badge>
                    )}
                    {i.kind === "skill" && sources.has(i.name) && (
                      <Badge variant="outline" className="shrink-0 border border-state-busy/40 px-1.5 text-(length:--text-2xs) font-normal text-state-busy">
                        {tr("từ job {ids}", { ids: sources.get(i.name)!.slice(0, 3).join(", ") })}
                      </Badge>
                    )}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">{i.description}</span>
                </Button>
              </li>
            ))}
          </Card>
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
              onOpenFramework={onOpenFramework}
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
  onOpenFramework,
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
  onOpenFramework: Props["onOpenFramework"];
}) {
  const workflow = item.kind === "workflow";
  return (
    <Card as="section" size="lg" aria-label={item.name} className="flex min-w-0 flex-col gap-3">
      <h3 className="flex flex-wrap items-center gap-2 text-(length:--text-md) font-semibold">
        {item.name}
        <Badge variant="shell" className="text-(length:--text-caption) font-normal">
          {scope === "repo" ? `Repo · ${basename(repo)}` : scope === "global" ? "Global" : "ikeTerm"}
        </Badge>
        {workflow && (
          <span
            className={cn(
              "rounded-full px-2 py-0.5 text-(length:--text-caption) font-normal",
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
      <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-1.5 text-(length:--text-compact)">
        {item.whenToUse && (
          <>
            <dt className="text-muted-foreground">whenToUse</dt>
            <dd className="font-mono text-(length:--text-caption) break-words">{item.whenToUse}</dd>
          </>
        )}
        {item.phases.length > 0 && (
          <>
            <dt className="text-muted-foreground">Phase</dt>
            <dd className="flex flex-wrap gap-1.5">
              {item.phases.map((p) => (
                <Badge key={p.title} variant="outline" title={p.detail}>
                  {p.title}
                  {p.detail && <span className="ml-1 text-(length:--text-caption) text-muted-foreground">{p.detail}</span>}
                </Badge>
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
        <dd className="font-mono text-(length:--text-caption) break-all">{item.path}</dd>
      </dl>
      {item.kind !== "mcp" && <FileText key={item.path} path={item.path} />}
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
        <ToFramework
          text={tr("Luật gate của quy trình này: {n}. Đặt và sửa ở mục Framework.", {
            n: gateRules.filter((r) => r.workflow === item.name && (r.repo === null || r.repo === repo)).length,
          })}
          part="gate"
          go={onOpenFramework}
        />
      )}
    </Card>
  );
}

const PART_LABEL: Record<FrameworkPart, string> = {
  workflow: "Quy trình",
  role: "Role",
  repo: "Ghép repo",
  gate: "Luật gate của repo",
  team: "Đội và phòng ban",
  use: "Cách dùng quy trình",
};

/** A line that says where something is edited, with a button to go there. */
function ToFramework({ text, part, go }: { text: string; part: FrameworkPart; go: (part: FrameworkPart) => void }) {
  return (
    <Card tone="dashed" className="flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-xs text-muted-foreground">
      <span className="min-w-0 flex-1">{text}</span>
      <Button type="button" size="xs" variant="outline" onClick={() => go(part)}>
        {tr("Mở Framework › {part}", { part: tr(PART_LABEL[part]) })}
      </Button>
    </Card>
  );
}

type FileInfo = { text: string | null; truncated: boolean };

/** The item's file, read only when the user opens it. MCP servers have none: their config may hold tokens. */
function FileText({ path }: { path: string }) {
  const [file, setFile] = useState<FileInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => {
    if (file || error) return;
    invoke<FileInfo>("preview_read", { path }).then(setFile, (e) => setError(String(e)));
  };
  return (
    <details className="text-xs" onToggle={(e) => e.currentTarget.open && load()}>
      <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">{tr("Nội dung")}</summary>
      <div className="mt-2">
        {error ? (
          <p className="text-destructive">{error}</p>
        ) : !file ? (
          <p className="text-muted-foreground">{tr("Đang đọc…")}</p>
        ) : file.text === null ? (
          <p className="text-muted-foreground">{tr("File này không phải dạng chữ.")}</p>
        ) : (
          <>
            <pre
              role="document"
              aria-label={tr("Nội dung file")}
              className="max-h-96 overflow-auto rounded-lg bg-muted/40 p-3 font-mono text-(length:--text-caption) whitespace-pre-wrap"
            >
              {file.text}
            </pre>
            {file.truncated && <p className="mt-1 text-muted-foreground">{tr("Chỉ hiện phần đầu của file. Mở file để xem hết.")}</p>}
          </>
        )}
      </div>
    </details>
  );
}

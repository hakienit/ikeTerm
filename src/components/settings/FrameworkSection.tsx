import { useEffect, useRef, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { invoke } from "@tauri-apps/api/core";
import { PickSelect } from "@/components/PickSelect";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { FrameworkPanel } from "@/components/settings/FrameworkPanel";
import { GateRules } from "@/components/settings/GateRules";
import { RoleBindings } from "@/components/settings/RoleBindings";
import { RoleSkills } from "@/components/settings/RoleSkills";
import { TeamsPart } from "@/components/settings/TeamsPart";
import { UsesPart } from "@/components/settings/UsesPart";
import { mergeById, mergeFramework, readBundle, type Bundle, type Framework } from "@/lib/framework";
import type { GateRule } from "@/lib/gates";
import { tr } from "@/lib/i18n";
import { useOrg } from "@/lib/useOrg";
import { basename } from "@/lib/worktrees";
import type { Library } from "@/types";
import { useConfirmLeave } from "@/components/settings/draftGuard";

export type FrameworkPart = "workflow" | "role" | "repo" | "gate" | "team" | "use";

type Props = {
  part: FrameworkPart;
  onPart: (part: FrameworkPart) => void;
  /** The workflow or role to open on (a Settings search result). */
  picked?: string | null;
  repos: string[];
  /** The repo picked in the sidebar: the repo parts open on it. */
  repo: string | null;
  framework: Framework;
  onSaveFramework: (change: (fw: Framework) => Framework) => Promise<void>;
  onRestoreFramework: () => Promise<number>;
  gateRules: GateRule[];
  onSaveGateRules: (next: GateRule[]) => Promise<void>;
  onError: (message: string) => void;
  /** Opens the run dialog on a saved workflow of ikeTerm. */
  onRunWorkflow: (workflowId: string) => void;
  /** How many open jobs run a workflow of ikeTerm. */
  openJobs?: (workflowId: string) => number;
};

const EMPTY: Library = { items: [], orchestration: null };
const names = (lib: Library, kind: string) => lib.items.filter((i) => i.kind === kind).map((i) => i.name);

/**
 * ikeTerm's own framework: its workflows and roles, how roles map to each repo's agents and skills, and the gate rules
 * on a repo's workflows. All of it is kept in ikeTerm's data folder; nothing is written into a repo.
 */
export function FrameworkSection({
  part: wanted,
  onPart,
  picked,
  repos,
  repo,
  framework,
  onSaveFramework,
  onRestoreFramework,
  gateRules,
  onSaveGateRules,
  onError,
  onRunWorkflow,
  openJobs,
}: Props) {
  const [query, setQuery] = useState("");
  // the Đội and use lists are read when the section opens; their tabs show only once the first read has answered and the host has them (24.1 decisions 4, 5 and 14)
  const org = useOrg(true, "all", wanted === "team" || wanted === "use" ? wanted : null);
  const showTeam = org.first && org.teamPart.phase !== "old";
  const showUse = org.first && org.usePart.phase !== "old";
  // a remembered part with no tab shows Workflow, without changing the remembered part
  const part: FrameworkPart = (wanted === "team" && !showTeam) || (wanted === "use" && !showUse) ? "workflow" : wanted;
  const [target, setTarget] = useState(repo && repos.includes(repo) ? repo : (repos[0] ?? ""));
  const [workflow, setWorkflow] = useState("");
  const perRepo = part === "repo" || part === "gate";
  const confirmLeave = useConfirmLeave();
  const guarded = (move: () => void) => void confirmLeave().then((ok) => ok && move());
  // a part that was shown and whose retry answers "old" falls back to Workflow; a dirty form of it asks first, and if the owner cancels the absent part stays selected (Workflow shows)
  const shownBefore = useRef<Record<string, boolean>>({});
  const tabOf = { team: showTeam, use: showUse };
  useEffect(() => {
    for (const p of ["team", "use"] as const) {
      if (part === p) shownBefore.current[p] = true;
      else if (wanted === p && !tabOf[p] && shownBefore.current[p]) {
        shownBefore.current[p] = false;
        guarded(() => onPart("workflow"));
      }
    }
  });

  /** The picked repo's own agents, skills and workflows, for the repo parts. */
  const [lib, setLib] = useState<Library>(EMPTY);
  useEffect(() => {
    if (!perRepo || !target) return setLib(EMPTY);
    let live = true;
    invoke<Library>("library_list", { scope: "repo", repo: target }).then(
      (next) => live && setLib(next),
      (e) => {
        if (live) setLib(EMPTY);
        onError(String(e));
      },
    );
    return () => {
      live = false;
    };
  }, [perRepo, target, onError]);

  /** What a role may carry: skills of ikeTerm's library and the global one, and the global MCP servers. */
  /** Null until both libraries are read, or when one could not be: then no skill is shown as gone. */
  const [skillChoices, setSkillChoices] = useState<{ scope: "iketerm" | "global"; name: string }[] | null>(null);
  const [mcpNames, setMcpNames] = useState<string[]>([]);
  useEffect(() => {
    const list = (scope: "iketerm" | "global") => invoke<Library>("library_list", { scope, repo: null }).catch(() => null);
    void Promise.all([list("iketerm"), list("global")]).then(([own, global]) => {
      setSkillChoices(
        own && global
          ? [
              ...names(own, "skill").map((name) => ({ scope: "iketerm" as const, name })),
              ...names(global, "skill").map((name) => ({ scope: "global" as const, name })),
            ]
          : null,
      );
      setMcpNames(global ? names(global, "mcp") : []);
    });
  }, []);

  /** A file picked to import, shown before anything is written; and what the last export or import did. */
  const [incoming, setIncoming] = useState<Bundle | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const exportAll = async () => {
    const path = await save({ defaultPath: "iketerm-framework.json", filters: [{ name: "JSON", extensions: ["json"] }] }).catch(() => null);
    if (!path) return;
    const bundle: Bundle = { kind: "iketerm-framework", version: 1, framework, gateRules };
    await invoke("framework_export", { path, json: JSON.stringify(bundle, null, 2) }).then(
      () => setNote(tr("Đã xuất ra {path}.", { path })),
      (e) => onError(String(e)),
    );
  };
  const pickImport = async () => {
    const path = await open({ multiple: false, directory: false, filters: [{ name: "JSON", extensions: ["json"] }] }).catch(() => null);
    if (typeof path !== "string") return;
    const text = await invoke<string>("framework_import_read", { path }).catch((e) => (onError(String(e)), null));
    if (text === null) return;
    const b = readBundle(text);
    if (!b) return onError(tr("File này không phải framework xuất từ ikeTerm."));
    setNote(null);
    setIncoming(b);
  };
  const applyImport = (replace: boolean) =>
    guarded(() => {
      if (!incoming) return;
      const b = incoming;
      void Promise.all([
        onSaveFramework((fw) => (replace ? b.framework : mergeFramework(fw, b.framework))),
        onSaveGateRules(replace ? b.gateRules : mergeById(gateRules, b.gateRules)),
      ]).then(
        () => (setIncoming(null), setNote(replace ? tr("Đã thay framework bằng file nhập.") : tr("Đã gộp file nhập vào framework."))),
        (e) => onError(String(e)),
      );
    });

  const workflows = names(lib, "workflow");
  const shownWorkflow = workflows.includes(workflow) ? workflow : (workflows[0] ?? "");
  const count = (n: number) => <span className="text-muted-foreground/70">{n}</span>;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          value={part}
          onChange={onPart}
          label={tr("Phần của Framework")}
          options={[
            [
              "workflow",
              <>
                {tr("Quy trình")} {count(framework.workflows.length)}
              </>,
            ],
            [
              "role",
              <>
                {tr("Role")} {count(framework.roles.length)}
              </>,
            ],
            ["repo", tr("Ghép repo")],
            [
              "gate",
              <>
                {tr("Luật gate của repo")} {count(gateRules.length)}
              </>,
            ],
            ...(showTeam ? [["team", tr("Đội và phòng ban")] as const] : []),
            ...(showUse ? [["use", tr("Cách dùng quy trình")] as const] : []),
          ]}
        />
        {perRepo ? (
          <>
            <PickSelect
              label={tr("Repo")}
              className="max-w-56"
              value={target}
              onChange={(v) => guarded(() => setTarget(v))}
              options={repos.map((r) => [r, basename(r)] as const)}
            />
            {part === "gate" && workflows.length > 0 && (
              <PickSelect
                label={tr("Quy trình của repo")}
                className="max-w-56"
                value={shownWorkflow}
                onChange={(v) => guarded(() => setWorkflow(v))}
                options={workflows.map((w) => [w, w] as const)}
              />
            )}
          </>
        ) : (
          <Input
            aria-label={tr("Lọc")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr("Lọc theo tên hoặc mô tả")}
            className="h-8 min-w-40 max-w-64 flex-1"
          />
        )}
        <span className="flex-1" />
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => void exportAll()}
          title={tr("Quy trình, role, ghép repo và luật gate vào một file JSON.")}
        >
          {tr("Xuất…")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => void pickImport()}>
          {tr("Nhập…")}
        </Button>
      </div>
      {note && (
        <p role="status" className="text-xs text-state-busy">
          {note}
        </p>
      )}
      {incoming && (
        <Card as="section" aria-label={tr("Nhập framework")} className="flex flex-col gap-2 p-3 text-xs">
          <b className="text-(length:--text-compact)">{tr("Nhập framework")}</b>
          <p>
            {tr("File có {w} quy trình, {r} role, {b} ghép repo, {g} luật gate.", {
              w: incoming.framework.workflows.length,
              r: incoming.framework.roles.length,
              b: incoming.framework.bindings.length,
              g: incoming.gateRules.length,
            })}
          </p>
          <p className="text-muted-foreground">
            {tr("Gộp: giữ cái đang có, thêm cái mới; mục trùng id lấy bản trong file. Thay: bỏ hết cái đang có, dùng đúng file.")}
          </p>
          <div className="flex gap-2">
            <Button type="button" size="sm" onClick={() => applyImport(false)}>
              {tr("Gộp")}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => applyImport(true)}>
              {tr("Thay toàn bộ")}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setIncoming(null)}>
              {tr("Hủy")}
            </Button>
          </div>
        </Card>
      )}

      {(part === "workflow" || part === "role") && (
        <FrameworkPanel
          fw={framework}
          kind={part === "workflow" ? "workflow" : "agent"}
          initialPicked={picked ?? null}
          query={query}
          mcpNames={mcpNames}
          skillChoices={skillChoices}
          save={onSaveFramework}
          restore={onRestoreFramework}
          onError={onError}
          onRun={onRunWorkflow}
          openJobs={openJobs}
        />
      )}
      {part === "team" && <TeamsPart org={org} query={query} />}
      {part === "use" && <UsesPart org={org} query={query} />}
      {part === "repo" && target && (
        <>
          <RoleBindings fw={framework} repo={target} agents={names(lib, "agent")} save={onSaveFramework} onError={onError} />
          <RoleSkills fw={framework} repo={target} skills={names(lib, "skill")} save={onSaveFramework} onError={onError} />
          <p className="text-xs text-muted-foreground">
            {tr(
              "Cách đóng ticket và các cột của Bảng việc cho repo này được sửa ngay chỗ dùng: hộp Đóng ticket và nút Cột ở Bảng việc. Chúng lưu và xuất cùng framework.",
            )}
          </p>
        </>
      )}
      {part === "gate" &&
        (shownWorkflow ? (
          <GateRules
            key={shownWorkflow + target}
            repo={target}
            workflow={shownWorkflow}
            workflows={workflows}
            rules={gateRules}
            onSave={onSaveGateRules}
            onError={onError}
          />
        ) : (
          <p className="text-sm text-muted-foreground">{tr("Repo này không có quy trình nào để đặt luật gate.")}</p>
        ))}
    </div>
  );
}

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { PickSelect } from "@/components/PickSelect";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { FrameworkPanel } from "@/components/settings/FrameworkPanel";
import { GateRules } from "@/components/settings/GateRules";
import { RoleBindings } from "@/components/settings/RoleBindings";
import { RoleSkills } from "@/components/settings/RoleSkills";
import type { Framework } from "@/lib/framework";
import type { GateRule } from "@/lib/gates";
import { tr } from "@/lib/i18n";
import { basename } from "@/lib/worktrees";
import type { Library } from "@/types";
import { useConfirmLeave } from "@/components/settings/draftGuard";

export type FrameworkPart = "workflow" | "role" | "repo" | "gate";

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
  onRestoreFramework: () => Promise<void>;
  gateRules: GateRule[];
  onSaveGateRules: (next: GateRule[]) => Promise<void>;
  onError: (message: string) => void;
  /** Opens the run dialog on a saved workflow of ikeTerm. */
  onRunWorkflow: (workflowId: string) => void;
};

const EMPTY: Library = { items: [], orchestration: null };
const names = (lib: Library, kind: string) => lib.items.filter((i) => i.kind === kind).map((i) => i.name);

/**
 * ikeTerm's own framework: its workflows and roles, how roles map to each repo's agents and skills, and the gate rules
 * on a repo's workflows. All of it is kept in ikeTerm's data folder; nothing is written into a repo.
 */
export function FrameworkSection({ part, onPart, picked, repos, repo, framework, onSaveFramework, onRestoreFramework, gateRules, onSaveGateRules, onError, onRunWorkflow }: Props) {
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState(repo && repos.includes(repo) ? repo : (repos[0] ?? ""));
  const [workflow, setWorkflow] = useState("");
  const perRepo = part === "repo" || part === "gate";
  const confirmLeave = useConfirmLeave();
  const guarded = (move: () => void) => void confirmLeave().then((ok) => ok && move());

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
  const [skillChoices, setSkillChoices] = useState<{ scope: "iketerm" | "global"; name: string }[]>([]);
  const [mcpNames, setMcpNames] = useState<string[]>([]);
  useEffect(() => {
    const list = (scope: "iketerm" | "global") => invoke<Library>("library_list", { scope, repo: null }).catch(() => EMPTY);
    void Promise.all([list("iketerm"), list("global")]).then(([own, global]) => {
      setSkillChoices([...names(own, "skill").map((name) => ({ scope: "iketerm" as const, name })), ...names(global, "skill").map((name) => ({ scope: "global" as const, name }))]);
      setMcpNames(names(global, "mcp"));
    });
  }, []);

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
            ["workflow", <>{tr("Workflow")} {count(framework.workflows.length)}</>],
            ["role", <>{tr("Role")} {count(framework.roles.length)}</>],
            ["repo", tr("Ghép repo")],
            ["gate", <>{tr("Luật gate")} {count(gateRules.length)}</>],
          ]}
        />
        {perRepo ? (
          <>
            <PickSelect label={tr("Repo")} className="max-w-56" value={target} onChange={(v) => guarded(() => setTarget(v))} options={repos.map((r) => [r, basename(r)] as const)} />
            {part === "gate" && workflows.length > 0 && (
              <PickSelect label={tr("Workflow của repo")} className="max-w-56" value={shownWorkflow} onChange={(v) => guarded(() => setWorkflow(v))} options={workflows.map((w) => [w, w] as const)} />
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
      </div>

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
        />
      )}
      {part === "repo" && target && (
        <>
          <RoleBindings fw={framework} repo={target} agents={names(lib, "agent")} save={onSaveFramework} onError={onError} />
          <RoleSkills fw={framework} repo={target} skills={names(lib, "skill")} save={onSaveFramework} onError={onError} />
        </>
      )}
      {part === "gate" &&
        (shownWorkflow ? (
          <GateRules key={shownWorkflow + target} repo={target} workflow={shownWorkflow} rules={gateRules} onSave={onSaveGateRules} onError={onError} />
        ) : (
          <p className="text-sm text-muted-foreground">{tr("Repo này không có workflow nào để đặt luật gate.")}</p>
        ))}
    </div>
  );
}

// What an agent would run, said inside the give dialog of a Việc (docs/v2-agent-definitions-spec.md 25 and 26, IKE-350, AC280, decision 15). Two parts. `NoRoleLine` is the mandatory
// sentence (Q36 a): a Lượt giao made with no workflow carries no Role, so it runs under none of the agent's limits; it shows for every Việc with a typed assignee, as plain text that
// cannot be hidden. `GiveRoles` is the line of the target and the Roles each workflow uses, each with its state; it only reads and marks, and blocks nothing: Giao stays on and the
// host decides. A Việc with no typed assignee, or a person's, opens exactly as before: nothing here is mounted and nothing is read. Nothing here writes or starts a run.
import { Card } from "@/components/ui/card";
import { boardWords, roleWord, stateText, targetRoles, typedPresent, usesTargetRole, workflowRoles } from "@/lib/agentBoard";
import { targetWords } from "@/lib/assignee";
import { tr } from "@/lib/i18n";
import { agentName, stateOf } from "@/lib/teams";
import { useAgentList, useWorkflowRoles } from "@/lib/useAgentBoard";
import { useOrg } from "@/lib/useOrg";
import type { AssigneeNow, WorkItem } from "@/lib/viec";

/** Shown for a Việc with a typed assignee of any kind (an agent, an Đội, a use, or a pair the host answers `unreadable` alone). */
export function NoRoleLine({ item }: { item: Pick<WorkItem, "assigneeTarget"> | null }) {
  if (!typedPresent(item?.assigneeTarget)) return null;
  return (
    <span data-testid="viec-give-no-role" className="mt-1 block text-xs text-state-waiting">
      {boardWords(tr).noRole}
    </span>
  );
}

type Flow = { id: string; name: string };

/** The Roles of each workflow the dialog lists, for an assignee that is an agent or an Đội that the host still finds. Anything else mounts nothing. */
export function GiveRoles({ item, flows }: { item: Pick<WorkItem, "assignee" | "assigneeTarget"> | null; flows: Flow[] | null }) {
  const now = item?.assigneeTarget;
  if (!item || !now || (now.kind !== "agent" && now.kind !== "team") || now.unreadable === true || now.missing === true || !now.id) return null;
  return <Roles now={now} id={now.id} name={(item.assignee ?? "").trim() || now.id} flows={flows} />;
}

function Roles({ now, id, name, flows }: { now: AssigneeNow; id: string; name: string; flows: Flow[] | null }) {
  const w = boardWords(tr);
  const list = useAgentList(true);
  const org = useOrg(now.kind === "team", "all");
  const got = useWorkflowRoles(
    true,
    (flows ?? []).map((f) => f.id),
  );
  const kind = targetWords(now, tr)?.kind ?? "";
  const team = now.kind === "team" ? org.teams.find((t) => t.id === id) : undefined;
  const lead = team ? stateOf(team.lead, list.defs, team.states) : "";
  // an Đội's Roles are its members with its lead (`targetRoles`); an agent's is itself
  const mine = targetRoles(now, org.teams);
  const members = team ? mine : [];
  const state = now.kind === "agent" ? (list.phase === "ready" ? stateOf(id, list.defs) : (now.state ?? "")) : "";
  return (
    <Card tone="inset" size="sm" className="grid gap-1.5 text-xs" data-testid="viec-give-roles">
      <span className="min-w-0 break-words">{[kind, name, state === "" ? "" : stateText(state, tr).word].filter((x) => x !== "").join(" · ")}</span>
      {team && (
        <>
          <span className="text-muted-foreground">{w.leadLine(agentName(team.lead, list.hostRoles), stateText(lead, tr).word)}</span>
          <ul role="list" className="grid gap-0.5">
            {members.map((m) => (
              <li key={m} className="min-w-0 break-words">
                {agentName(m, list.hostRoles)} · {stateText(stateOf(m, list.defs, team.states), tr).word}
              </li>
            ))}
          </ul>
        </>
      )}
      {(list.phase === "forbidden" || list.phase === "error") && list.error && <span className="break-words text-muted-foreground">{list.error.message}</span>}
      {(flows ?? []).length > 0 && <span className="font-semibold">{w.rolesOf}</span>}
      <ul role="list" aria-label={w.rolesOf} className="grid gap-1.5">
        {(flows ?? []).map((f) => {
          const r = got[f.id];
          if (!r) return null;
          const roles = r.state === "ok" ? workflowRoles(r.workflow) : [];
          return (
            <li key={f.id} className="grid min-w-0 gap-0.5" data-testid={`viec-give-roles-${f.id}`}>
              <span className="break-words">
                <span className="font-semibold">{f.name}</span>
                {usesTargetRole(roles, mine) && <span className="text-state-waiting"> · {w.usesAssigneeRole}</span>}
              </span>
              {r.state === "loading" && <span className="text-muted-foreground">{w.roleLoading}</span>}
              {r.state === "error" && <span className="text-muted-foreground">{w.roleFailed}</span>}
              {roles.map((role) => (
                <span key={role} className="break-words text-muted-foreground">
                  {agentName(role, list.hostRoles)}
                  {list.phase === "ready" && ` · ${roleWord(role, list.defs, tr)}`}
                </span>
              ))}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

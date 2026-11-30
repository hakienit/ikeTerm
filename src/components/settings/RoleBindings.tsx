import { Table, TableBody, TableCell, TableHead, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { PickSelect } from "@/components/PickSelect";
import { Button } from "@/components/ui/button";
import { bindingFor, suggestAgent, type Framework } from "@/lib/framework";
import { tr } from "@/lib/i18n";

/**
 * Which agent the repo already has stands for each of ikeTerm's roles. A bound role runs as that agent (its model,
 * tools and skills) with the role's instruction added to the prompt; an unbound one runs on the role's own instruction
 * and model. Suggested by name; the user confirms. Nothing is written into the repo.
 */
export function RoleBindings({
  fw,
  repo,
  agents,
  save,
  onError,
}: {
  fw: Framework;
  repo: string;
  agents: string[];
  save: (change: (fw: Framework) => Framework) => Promise<void>;
  onError: (m: string) => void;
}) {
  if (agents.length === 0 || fw.roles.length === 0)
    return (
      <Card as="section" size="default" aria-label={tr("Ghép role với agent của repo")} className="flex flex-col gap-1">
        <h4 className="text-(length:--text-compact) font-semibold">{tr("Ghép role với agent của repo")}</h4>
        <p className="text-xs text-muted-foreground">
          {fw.roles.length === 0
            ? tr("Chưa có role nào để ghép. Tạo role ở Framework › Role.")
            : tr("Repo này chưa có agent riêng (.claude/agents). Mọi role chạy bằng chỉ dẫn và model của ikeTerm.")}
        </p>
      </Card>
    );
  /** Replaces this repo's bindings for these roles (an empty agent unbinds), on the newest framework. */
  const write = (pairs: (readonly [string, string])[]) =>
    void save((fw) => {
      const roles = new Set(pairs.map(([role]) => role));
      const kept = fw.bindings.filter((b) => b.repo !== repo || !roles.has(b.role));
      return { ...fw, bindings: [...kept, ...pairs.filter(([, agent]) => agent).map(([role, agent]) => ({ repo, role, agent }))] };
    }).catch((e) => onError(String(e)));
  const set = (role: string, agent: string) => write([[role, agent]]);
  const suggestions = fw.roles
    .flatMap((r) => (bindingFor(fw, repo, r.id) ? [] : [[r.id, suggestAgent(r, agents)] as const]))
    .filter((x): x is readonly [string, string] => x[1] !== null);
  return (
    <Card as="section" size="default" aria-label={tr("Ghép role với agent của repo")} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-(length:--text-compact) font-semibold">{tr("Ghép role với agent của repo")}</h4>
        <span className="flex-1" />
        {suggestions.length > 0 && (
          <Button size="xs" variant="outline" onClick={() => write(suggestions)}>
            {tr("Dùng {count} gợi ý", { count: suggestions.length })}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {tr(
          "Role đã ghép chạy bằng agent của repo (giữ model, tool, skill repo đã khai); chỉ dẫn của role ikeTerm được nối thêm vào prompt. Chưa ghép thì chạy bằng chỉ dẫn và model của role ikeTerm.",
        )}
      </p>
      <Table className="w-full text-xs">
        <TableBody>
          {fw.roles.map((r) => {
            const bound = bindingFor(fw, repo, r.id);
            const hint = bound ? null : suggestAgent(r, agents);
            return (
              <TableRow key={r.id} className="border-t">
                <TableHead scope="row" className="py-1.5 pr-3 text-left font-medium">
                  {r.name}
                </TableHead>
                <TableCell className="py-1.5">
                  <PickSelect
                    label={tr("Agent của repo cho role {name}", { name: r.name })}
                    className="max-w-60"
                    value={bound ?? ""}
                    onChange={(v) => set(r.id, v)}
                    options={[
                      ["", tr("— chưa ghép —")],
                      ...(bound && !agents.includes(bound) ? [[bound, `${bound} ${tr("(không còn)")}`] as const] : []),
                      ...agents.map((a) => [a, a] as const),
                    ]}
                  />
                </TableCell>
                <TableCell className="py-1.5 pl-2 text-muted-foreground">
                  {bound ? (
                    tr("model theo agent của repo")
                  ) : hint ? (
                    <Badge asChild variant="busy" className="cursor-pointer hover:bg-state-busy/25">
                      <button type="button" onClick={() => set(r.id, hint)}>
                        {tr("Gợi ý: {agent}", { agent: hint })}
                      </button>
                    </Badge>
                  ) : (
                    tr("chạy bằng chỉ dẫn ikeTerm")
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}

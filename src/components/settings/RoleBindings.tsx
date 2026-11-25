import { Button } from "@/components/ui/button";
import { bindingFor, suggestAgent, type Framework } from "@/lib/framework";
import { tr } from "@/lib/i18n";

/**
 * Which agent the repo already has stands for each of ikeTerm's roles. A bound role runs as that agent (its model,
 * tools and skills) with the role's instruction added to the prompt; an unbound one runs on the role's own instruction
 * and model. Suggested by name; the user confirms. Nothing is written into the repo.
 */
export function RoleBindings({ fw, repo, agents, save, onError }: { fw: Framework; repo: string; agents: string[]; save: (next: Framework) => Promise<void>; onError: (m: string) => void }) {
  if (agents.length === 0 || fw.roles.length === 0) return null;
  const write = (bindings: Framework["bindings"]) => void save({ ...fw, bindings }).catch((e) => onError(String(e)));
  const others = fw.bindings.filter((b) => b.repo !== repo);
  const mine = fw.bindings.filter((b) => b.repo === repo);
  const set = (role: string, agent: string) => write([...others, ...mine.filter((b) => b.role !== role), ...(agent ? [{ repo, role, agent }] : [])]);
  const suggestions = fw.roles.flatMap((r) => (bindingFor(fw, repo, r.id) ? [] : [[r.id, suggestAgent(r, agents)] as const])).filter((x): x is readonly [string, string] => x[1] !== null);
  return (
    <section aria-label={tr("Ghép role với agent của repo")} className="flex flex-col gap-2 rounded-xl border bg-card p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-[13px] font-semibold">{tr("Ghép role với agent của repo")}</h4>
        <span className="flex-1" />
        {suggestions.length > 0 && (
          <Button size="xs" variant="outline" onClick={() => write([...others, ...mine, ...suggestions.map(([role, agent]) => ({ repo, role, agent }))])}>
            {tr("Dùng {count} gợi ý", { count: suggestions.length })}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {tr("Role đã ghép chạy bằng agent của repo (giữ model, tool, skill repo đã khai); chỉ dẫn của role ikeTerm được nối thêm vào prompt. Chưa ghép thì chạy bằng chỉ dẫn và model của role ikeTerm.")}
      </p>
      <table className="w-full text-xs">
        <tbody>
          {fw.roles.map((r) => {
            const bound = bindingFor(fw, repo, r.id);
            const hint = bound ? null : suggestAgent(r, agents);
            return (
              <tr key={r.id} className="border-t">
                <th scope="row" className="py-1.5 pr-3 text-left font-medium">
                  {r.name}
                </th>
                <td className="py-1.5">
                  <select aria-label={tr("Agent của repo cho role {name}", { name: r.name })} className="h-8 max-w-60 rounded-lg border bg-background px-2 text-xs" value={bound ?? ""} onChange={(e) => set(r.id, e.target.value)}>
                    <option value="">{tr("— chưa ghép —")}</option>
                    {agents.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="py-1.5 pl-2 text-muted-foreground">
                  {bound ? (
                    tr("model theo agent của repo")
                  ) : hint ? (
                    <button type="button" className="cursor-pointer rounded-full bg-state-busy/14 px-2 py-0.5 text-state-busy" onClick={() => set(r.id, hint)}>
                      {tr("Gợi ý: {agent}", { agent: hint })}
                    </button>
                  ) : (
                    tr("chạy bằng chỉ dẫn ikeTerm")
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

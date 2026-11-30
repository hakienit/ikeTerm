import { Table, TableBody, TableCell, TableHead, TableRow } from "@/components/ui/table";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import type { Framework } from "@/lib/framework";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * Which of a repo's own skills each role carries when it runs in this repo. They are put into the prompt of the step, so a
 * role with no agent of the repo gets them too. Another repo's runs do not. Nothing is written into the repo.
 */
export function RoleSkills({
  fw,
  repo,
  skills,
  save,
  onError,
}: {
  fw: Framework;
  repo: string;
  skills: string[];
  save: (change: (fw: Framework) => Framework) => Promise<void>;
  onError: (m: string) => void;
}) {
  if (fw.roles.length === 0) return null;
  if (skills.length === 0)
    return (
      <Card as="section" size="default" aria-label={tr("Skill của repo cho từng role")} className="flex flex-col gap-1">
        <h4 className="text-(length:--text-compact) font-semibold">{tr("Skill của repo cho từng role")}</h4>
        <p className="text-xs text-muted-foreground">{tr("Repo này chưa có skill riêng (.claude/skills).")}</p>
      </Card>
    );
  const mine = fw.repoSkills?.[repo] ?? {};
  const set = (role: string, names: string[]) =>
    void save((fw) => ({ ...fw, repoSkills: { ...fw.repoSkills, [repo]: { ...fw.repoSkills?.[repo], [role]: names } } })).catch((e) => onError(String(e)));
  return (
    <Card as="section" size="default" aria-label={tr("Skill của repo cho từng role")} className="flex flex-col gap-2">
      <h4 className="text-(length:--text-compact) font-semibold">{tr("Skill của repo cho từng role")}</h4>
      <p className="text-xs text-muted-foreground">
        {tr("Chỉ các lần chạy trong repo này mang theo các skill này. Nội dung được nhúng vào prompt của bước, role chưa ghép agent cũng nhận.")}
      </p>
      <Table className="w-full text-xs">
        <TableBody>
          {fw.roles.map((r) => {
            const on = mine[r.id] ?? [];
            return (
              <TableRow key={r.id} className="border-t">
                <TableHead scope="row" className="w-40 py-1.5 pr-3 text-left align-top font-medium">
                  {r.name}
                </TableHead>
                <TableCell className="flex flex-wrap gap-1.5 py-1.5 whitespace-normal">
                  {[...new Set([...skills, ...on])].map((n) => (
                    <Button
                      key={n}
                      size="xs"
                      variant="outline"
                      aria-pressed={on.includes(n)}
                      className={cn(!skills.includes(n) && "border-state-error/50 text-state-error")}
                      onClick={() => set(r.id, on.includes(n) ? on.filter((x) => x !== n) : [...on, n])}
                    >
                      {on.includes(n) ? "✓ " : ""}
                      {n}
                    </Button>
                  ))}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}

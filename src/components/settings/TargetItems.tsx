// "Việc đang giao" of an Đội or a use (docs/v2-agent-definitions-spec.md AC242): on the owner's click only, the Desktop pages `host_item_list` with no status filter (Xong and Đã hủy included),
// keeps the Việc whose typed assignee names this record, and lists each by key, title and status as text. The list says it is by the read at the click and never that it is complete;
// when the read stopped early it says so and offers "Đọc tiếp". The screen has no control that edits a Việc.
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { sub } from "@/components/settings/OrgBits";
import { naming } from "@/lib/assignee";
import { tr } from "@/lib/i18n";
import { readWords } from "@/lib/teams";
import { useItemRead } from "@/lib/useOrg";
import { STATUS_WORD } from "@/lib/viec";

export function TargetItems({ kind, id }: { kind: "team" | "use"; id: string }) {
  const { state, read } = useItemRead();
  const r = readWords(tr, state.items.length);
  const rows = naming(state.items, kind, id);
  return (
    <div className="grid gap-1.5">
      <div>
        <Button type="button" size="xs" variant="outline" disabled={state.phase === "loading"} onClick={() => read(false)}>
          {tr("Việc đang giao")}
        </Button>
      </div>
      {state.phase === "loading" && (
        <p role="status" className={sub}>
          {tr("Đang đọc các Việc…")}
        </p>
      )}
      {state.phase === "done" && (
        <div className="grid gap-1.5 text-xs">
          <p className={sub}>
            {r.at}
            {state.stopped ? ` · ${r.partial}` : ""}
          </p>
          {rows.length === 0 && <p className="text-muted-foreground">{tr("Không có Việc nào giao cho mục này trong phần đã đọc.")}</p>}
          <ul className="grid gap-0.5">
            {rows.map((i) => (
              <li key={i.id} className="break-words">
                <span className="font-mono">{i.key}</span> {i.title} <span className="text-muted-foreground">{tr(STATUS_WORD[i.status])}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {state.error && (
        <Alert variant="error" role="alert" className="text-xs text-state-error">
          {state.error}
        </Alert>
      )}
      {state.stopped && (
        <div>
          <Button type="button" size="xs" variant="outline" disabled={state.phase === "loading"} onClick={() => read(true)}>
            {r.more}
          </Button>
        </div>
      )}
    </div>
  );
}

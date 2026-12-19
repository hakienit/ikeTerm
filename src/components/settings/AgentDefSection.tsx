import { useCallback, useRef, useState } from "react";
import { Ban, Pause, Play, RefreshCw, Upload } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { confirmDialog } from "@/components/ConfirmHost";
import { AgentDefForm } from "@/components/settings/AgentDefForm";
import {
  availableText,
  knownState,
  moveArgs,
  moveNoticeText,
  moveWord,
  movesFrom,
  pushText,
  roleFieldWord,
  roleSync,
  stateWord,
  summaryLines,
  type AgentDef,
  type MoveTarget,
  type RoleSync,
  type Where,
} from "@/lib/agentDefs";
import type { Role } from "@/lib/framework";
import { tr } from "@/lib/i18n";
import type { AgentDefsApi } from "@/lib/useAgentDefs";

const sub = "text-(length:--text-caption) text-muted-foreground";
const MOVE_ICON = { available: Play, paused: Pause, terminated: Ban } as const;

/** The time of the last availability change, as the machine writes it; text the host sent that is no time is shown as it came. */
const when = (iso: string): string => {
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? iso : t.toLocaleString();
};

const stateBadge = (s: string) => (s === "available" ? "busy" : s === "paused" ? "waiting" : s === "terminated" || !knownState(s) ? "error" : "shell");

const endDialog = () =>
  confirmDialog(moveNoticeText("end", tr), { title: tr("Chấm dứt agent"), kind: "warning", okLabel: tr("Chấm dứt"), cancelLabel: tr("Hủy") }).catch(
    () => false,
  );

/** One write at a time on this screen: a second click while one is going (a re-read, a dialog) does nothing. */
function useActing() {
  const flag = useRef(false);
  const [acting, setActing] = useState(false);
  const run = async (f: () => Promise<void>) => {
    if (flag.current) return;
    flag.current = true;
    setActing(true);
    try {
      await f();
    } finally {
      flag.current = false;
      setActing(false);
    }
  };
  return { acting, run };
}

function MoveButton({ to, disabled, onClick }: { to: MoveTarget; disabled: boolean; onClick: () => void }) {
  const Icon = MOVE_ICON[to];
  return (
    <Button type="button" size="sm" variant={to === "terminated" ? "destructive" : "outline"} disabled={disabled} onClick={onClick}>
      <Icon />
      {moveWord(to, tr)}
    </Button>
  );
}

/** The definition of the Role open in the editor (22.4): where the Role stands against the host's, the state and its moves, the limits the host holds, and the form. */
export function AgentDefSection({
  role,
  isNew,
  roleDirty,
  api,
  onDefDirty,
}: {
  /** The Role as saved in `framework.json`: the push sends this, never the form. */
  role: Role;
  isNew: boolean;
  roleDirty: boolean;
  api: AgentDefsApi;
  onDefDirty: (dirty: boolean) => void;
}) {
  const { acting, run } = useActing();
  const [problem, setProblem] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [defDirty, setDefDirty] = useState(false);
  const report = useCallback(
    (d: boolean) => {
      setDefDirty(d);
      onDefDirty(d);
    },
    [onDefDirty],
  );
  const def = api.defs.find((d) => d.role === role.id) ?? null;
  const unreadable = api.unreadable.find((u) => u.role === role.id) ?? null;
  // `loading`: the host's Roles are not answered yet (no error either); `unknown`: `role_list` was refused
  const sync: RoleSync | "loading" | "unknown" = api.hostRoles === null ? (api.rolesError === null ? "loading" : "unknown") : roleSync(role, api.hostRoles);
  const waiting = api.busy || acting;
  const roleOpen = roleDirty || isNew;

  const shell = (body: React.ReactNode) => (
    <section aria-label={tr("Định nghĩa agent")} className="grid gap-3 border-t pt-3">
      <h4 className="text-(length:--text-md) font-semibold">{tr("Định nghĩa agent")}</h4>
      {body}
    </section>
  );

  if (api.phase === "loading")
    return shell(
      <p role="status" className={sub}>
        {tr("Đang đọc định nghĩa agent…")}
      </p>,
    );
  if (api.phase === "forbidden" || api.phase === "error")
    return shell(
      <Alert variant="error" role="alert" className="grid gap-2 text-xs">
        <span className="text-state-error">
          {api.phase === "forbidden"
            ? `${api.error?.message ?? ""} ${tr("Hãy vào Cài đặt › Agent › {name} để nhận Desktop này.", { name: tr("Desktop được nhận") })}`
            : tr("Không đọc được định nghĩa")}
        </span>
        <span>
          <Button type="button" size="xs" variant="outline" onClick={api.retry}>
            <RefreshCw />
            {tr("Thử lại")}
          </Button>
        </span>
      </Alert>,
    );

  // ---- the push of the Role (decision 6) ----
  const push = () =>
    run(async () => {
      setProblem(null);
      const r = await api.push(role, (s, fields) =>
        confirmDialog(pushText(s, fields, def, tr), {
          title: tr("Đưa Role lên host"),
          kind: "warning",
          okLabel: tr("Đưa lên host"),
          cancelLabel: tr("Hủy"),
        }).catch(() => false),
      );
      if (r && "secret" in r)
        setProblem(
          tr("Role này có chỗ giống địa chỉ kèm tên người dùng, mã truy cập hoặc khóa riêng: {field}. Hãy bỏ phần đó đi rồi đưa lên host.", {
            field: roleFieldWord(r.secret, tr),
          }),
        );
      else if (r && "error" in r) setProblem(r.error || api.rolesError || tr("Không đọc được Role của host"));
    });

  // ---- a move: one record taken at the click, so the dialog and the request agree ----
  const move = (to: MoveTarget, rec: { role: string; version: number; state: string }) =>
    run(async () => {
      setProblem(null);
      if (to === "available") {
        const d = rec as AgentDef;
        const other = () => setProblem(tr("Host đang chạy một bản khác của Role này, không phải bản bạn thấy ở đây. Đưa Role lên host trước."));
        const same = async () => {
          const fresh = await api.rolesAgain();
          return !!fresh && roleSync(role, fresh) === "same";
        };
        if (!(await same())) return void other();
        if (
          !(await confirmDialog(availableText(d, tr), { title: tr("Cho Sẵn sàng"), kind: "info", okLabel: tr("Cho Sẵn sàng"), cancelLabel: tr("Hủy") }).catch(
            () => false,
          ))
        )
          return;
        // the host's Role can change while the box is open: the owner approved what the box showed, so read once more and stop if it moved
        if (!(await same())) return void other();
      } else if (to === "terminated" && !(await endDialog())) return;
      const r = await api.move(moveArgs(rec, to));
      if (r.error) setProblem(r.error);
    });

  const syncWord =
    sync === "same" ? tr("Khớp host") : sync === "differs" ? tr("Khác host") : sync === "absent" ? tr("Chưa có trên host") : tr("Không đọc được Role của host");
  // while a write is in flight one line at the top says so for every disabled button (the reasons below are the others)
  const pushReason = roleOpen ? tr("Lưu role trước") : null;
  const head = (
    <div className="flex flex-wrap items-center gap-2">
      {sync !== "loading" && <Badge variant={sync === "same" ? "busy" : sync === "unknown" ? "error" : "waiting"}>{syncWord}</Badge>}
      {sync === "unknown" && api.rolesError && <span className={sub}>{api.rolesError}</span>}
      {(sync === "differs" || sync === "absent") && (
        <>
          <Button type="button" size="sm" variant="outline" disabled={!!pushReason || waiting} onClick={() => void push()}>
            <Upload />
            {tr("Đưa lên host")}
          </Button>
          {pushReason && <span className={sub}>{pushReason}</span>}
        </>
      )}
    </div>
  );
  // the host's refusal and, when the list could not be read again after the write, that too: one alert for the section
  const alertLine = (problem || api.readError) && (
    <Alert variant="error" role="alert" className="grid gap-1 text-xs text-state-error">
      {problem && <span>{problem}</span>}
      {api.readError && <span>{tr("Không đọc lại được định nghĩa: {why}", { why: api.readError })}</span>}
    </Alert>
  );
  const sending = waiting && <p className={sub}>{tr("Đang gửi…")}</p>;

  // ---- an unreadable record, or an ended one: before anything about the Role's sync (AC207) ----
  if (unreadable)
    return shell(
      <>
        <p className="text-xs text-muted-foreground">
          {tr("Định nghĩa của Role này (phiên bản {n}) không đọc được. Chỉ chấm dứt được.", { n: unreadable.version })}
        </p>
        {sending}
        <div>
          <MoveButton to="terminated" disabled={waiting} onClick={() => void move("terminated", { ...unreadable, state: "unreadable" })} />
        </div>
        {alertLine}
      </>,
    );
  if (def?.state === "terminated")
    return shell(
      <>
        <p className="text-xs text-muted-foreground">{tr("Agent này đã chấm dứt, vĩnh viễn. Mã của Role không dùng lại được.")}</p>
        <StateRow def={def} />
        {alertLine}
        <AgentDefForm
          roleId={role.id}
          roleName={role.name}
          def={def}
          fields={api.fields}
          disabled
          api={api}
          onDirty={report}
          onCancelNew={() => setCreating(false)}
        />
      </>,
    );
  if (sync === "absent")
    return shell(
      <>
        {head}
        {sending}
        <p className="text-xs text-muted-foreground">{tr("Định nghĩa cần Role có trên host. Đưa Role này lên host trước.")}</p>
        {alertLine}
      </>,
    );
  if (!def && !creating)
    return shell(
      <>
        {head}
        {sending}
        {sync === "loading" ? null : sync === "unknown" ? (
          <p className="text-xs text-muted-foreground">{tr("Chưa đọc được Role của host, nên chưa tạo định nghĩa được.")}</p>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">{tr("Role này chưa có định nghĩa trên host.")}</p>
            <div>
              <Button type="button" size="sm" disabled={waiting} onClick={() => setCreating(true)}>
                {tr("Tạo định nghĩa")}
              </Button>
            </div>
          </>
        )}
        {alertLine}
      </>,
    );

  // ---- a record, or a form for a new one ----
  // Cho Sẵn sàng is shown from Đã cấu hình and Tạm dừng and waits, with its reason as text, until the Role reads "Khớp host" (AC204); `editor-other` is for a screen
  // that would hide it, and this one explains it instead
  const where: Where = "editor";
  const offered = def ? movesFrom(def.state, where) : [];
  const availableReason =
    sync === "loading"
      ? tr("Đang đọc Role của host…")
      : sync !== "same"
        ? tr("Host đang chạy một bản khác của Role này, không phải bản bạn thấy ở đây, nên chưa cho Sẵn sàng được.")
        : roleOpen
          ? tr("Lưu role trước")
          : defDirty
            ? tr("Lưu định nghĩa trước")
            : null;
  return shell(
    <>
      {head}
      {sending}
      {def && <StateRow def={def} />}
      {def && offered.length > 0 && (
        <div className="grid gap-1.5">
          <div className="flex flex-wrap gap-2">
            {offered.map((to) => (
              <MoveButton key={to} to={to} disabled={to === "available" ? !!availableReason || waiting : waiting} onClick={() => void move(to, def)} />
            ))}
          </div>
          {offered.includes("available") && availableReason && <p className={sub}>{availableReason}</p>}
        </div>
      )}
      {alertLine}
      {def && (
        <Card as="section" tone="inset" size="sm" aria-label={tr("Agent được phép")} className="grid gap-1">
          <h5 className="text-xs font-semibold text-muted-foreground">{tr("Agent được phép")}</h5>
          <ul className="grid gap-0.5 text-xs">
            {summaryLines(def, tr).map((l, i) => (
              <li key={i} className="break-words">
                {l}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <AgentDefForm
        roleId={role.id}
        roleName={role.name}
        def={def}
        fields={api.fields}
        disabled={!!def && !knownState(def.state)}
        api={api}
        onDirty={report}
        onCancelNew={() => setCreating(false)}
      />
    </>,
  );
}

function StateRow({ def }: { def: AgentDef }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <Badge variant={stateBadge(def.state)}>{stateWord(def.state, tr)}</Badge>
      <span className={sub}>{tr("Phiên bản {n}", { n: def.version })}</span>
      {def.decidedAt && <span className={sub}>{tr("Đổi trạng thái lần cuối: {time}", { time: when(def.decidedAt) })}</span>}
    </div>
  );
}

/**
 * Records whose Role this Desktop does not list (a Role deleted from the Desktop's file only, an extension's, a tombstone) and records the host could not
 * read: by id and state, with no field. They offer what the host allows and no more: Tạm dừng and Chấm dứt, never Sẵn sàng (AC207).
 */
export function AgentDefRows({ api, roles }: { api: AgentDefsApi; roles: Role[] }) {
  const { acting, run } = useActing();
  const [problem, setProblem] = useState<string | null>(null);
  if (api.phase !== "ready") return null;
  const known = new Set(roles.map((r) => r.id));
  const rows = api.defs.filter((d) => !known.has(d.role));
  const lost = api.unreadable.filter((u) => !known.has(u.role));
  if (rows.length + lost.length === 0) return null;
  const waiting = api.busy || acting;
  const only = tr("Role này không còn trong Desktop: ở đây chỉ dừng hoặc chấm dứt được.");
  const ended = tr("Agent này đã chấm dứt, vĩnh viễn. Mã của Role không dùng lại được.");
  const go = (to: MoveTarget, rec: { role: string; version: number }) =>
    run(async () => {
      setProblem(null);
      if (to === "terminated" && !(await endDialog())) return;
      const r = await api.move(moveArgs(rec, to));
      if (r.error) setProblem(r.error);
    });
  return (
    <Card as="section" size="sm" aria-label={tr("Agent của Role không còn trong Desktop")} className="grid gap-2">
      <h4 className="text-xs font-semibold text-muted-foreground">{tr("Agent của Role không còn trong Desktop")}</h4>
      {waiting && <p className={sub}>{tr("Đang gửi…")}</p>}
      <ul className="grid gap-2">
        {rows.map((d) => (
          <li key={d.role} className="grid gap-1 text-xs">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-mono break-all">{d.role}</span>
              <Badge variant={stateBadge(d.state)}>{stateWord(d.state, tr)}</Badge>
            </span>
            <p className={sub}>{d.state === "terminated" ? ended : only}</p>
            <span className="flex flex-wrap gap-2">
              {movesFrom(d.state, "row").map((to) => (
                <MoveButton key={to} to={to} disabled={waiting} onClick={() => void go(to, d)} />
              ))}
            </span>
          </li>
        ))}
        {lost.map((u) => (
          <li key={u.role} className="grid gap-1 text-xs">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-mono break-all">{u.role}</span>
              <span className={sub}>{tr("Không đọc được (phiên bản {n})", { n: u.version })}</span>
            </span>
            <p className={sub}>{only}</p>
            <span>
              <MoveButton to="terminated" disabled={waiting} onClick={() => void go("terminated", u)} />
            </span>
          </li>
        ))}
      </ul>
      {problem && (
        <Alert variant="error" role="alert" className="text-xs text-state-error">
          {problem}
        </Alert>
      )}
    </Card>
  );
}

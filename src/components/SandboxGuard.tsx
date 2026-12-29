import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Loader2 } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { PickSelect } from "@/components/PickSelect";
import { confirmDialog } from "@/components/ConfirmHost";
import { Card, SettingRow } from "@/components/settings/ui";
import { RecordKeepRow } from "@/components/settings/RecordKeepRow";
import { RunLimitRow } from "@/components/settings/RunLimitRow";
import { SecretStoreRow } from "@/components/settings/SecretStoreRow";
import { AutomaticStopBanner } from "@/components/AutomaticStopBanner";
import { words as stopWords } from "@/lib/automaticStop";
import { short, unaccepted, type DesktopStatus } from "@/lib/desktopStatus";
import { SANDBOX_SAVED } from "@/lib/checks";
import { tr } from "@/lib/i18n";
import { bashRefused, folderLines, homeFence, openRuns, sameFolders } from "@/lib/readFence";
import { showSwitch, tokensReadable } from "@/lib/secretStore";
import { useSecretStore, type SecretStore } from "@/lib/useSecretStore";
import { LOCAL_HOST } from "@/lib/workflows";
import type { RemoteHost } from "@/lib/remoteHosts";
import type { HostStatus } from "@/types";

/** How a host fences the runs it starts (IKE-202). `null` from `sandbox_get`: a host before it, which fences none. No `onlyFenced`: a host
 * before IKE-227, which cannot refuse a run. */
export type SandboxState = {
  off: boolean;
  domains: string[];
  defaults: string[];
  missing?: string | null;
  onlyFenced?: boolean;
  allowUnfenced?: boolean;
  envExtra?: string[];
  /** Names the host left out of the saved list, once (IKE-273): a run no longer reaches the forge. Absent when none. */
  dropped?: string[];
  /** Folders a fenced run may read beside the built-in list (IKE-274). Absent: a host before it, which does not fence home. */
  readExtra?: string[];
  /** The host's built-in read list, relative to home. */
  readBuiltin?: string[];
  /** Saved entries the host ignored on load, once. */
  readDropped?: string[];
  /** Account settings files that loosen the fence, as `<file>: <key>`. */
  widenedBy?: string[];
};

export { unaccepted, type DesktopStatus };

const stopHost = (pid?: number | null) => (pid ? tr("dừng host (pid {pid})", { pid: String(pid) }) : tr("dừng host"));

/** A host without roles (`roles === false`), whatever this Desktop's state but `trusted`: it is old, and ends by itself only after a quiet time. Null otherwise, also when an older Rust side sends no `roles`. */
export function noRoles(d: DesktopStatus | null): string | null {
  if (!d || d.state === "trusted" || d.roles !== false) return null;
  return tr(
    "Host này từ bản ikeTerm cũ, chưa có vai trò. Nó chỉ tự dừng sau 10 phút không có kết nối, terminal, lần chạy, trang điện thoại hay monitor nào, và không bao giờ nếu được mở bằng --resident; một ikeTerm đang kết nối giữ nó sống. Dừng các terminal và lần chạy của nó, rồi thoát ikeTerm và mở lại sau thời gian đó, hoặc {stop} rồi mở lại ikeTerm.",
    { stop: stopHost(d.hostPid) },
  );
}

/** After the cause of `unaccepted`: how to start again. Lists every file to remove. Nothing when the host gave none. */
function Recover({ d }: { d: DesktopStatus }) {
  const files = d.resetFiles ?? [];
  if (!unaccepted(d) || files.length === 0) return null;
  return (
    <div className="mt-1 flex flex-col gap-1" data-testid="desktop-recover">
      <span>{tr("Để khôi phục: {stop} khi không còn gì chạy trên nó, xóa các tệp sau, rồi mở lại ikeTerm.", { stop: stopHost(d.hostPid) })}</span>
      {files.map((f) => (
        <code key={f} className="break-all text-muted-foreground">
          {f}
        </code>
      ))}
    </div>
  );
}

const args = (hostId: string) => (hostId === LOCAL_HOST ? {} : { hostId });

/** On Ubuntu 24.04 the profile comes in `apparmor-profiles` and is not loaded (measured on 24.04.5); on 26.04 it is already in place. */
const LOAD_BWRAP_PROFILE =
  "sudo apt install apparmor-profiles && sudo cp /usr/share/apparmor/extra-profiles/bwrap-userns-restrict /etc/apparmor.d/ && sudo apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict";

/** Whether this machine's host runs checks, as the app holds it from the host's caps. False until read, and for a remote host, whose caps the
 * page does not hold. Read only where a sentence depends on it (`wanted`). */
function useChecksRun(hostId: string, wanted: boolean): boolean {
  const [runs, setRuns] = useState(false);
  const ask = wanted && hostId === LOCAL_HOST;
  useEffect(() => {
    if (!ask) return;
    let live = true;
    invoke<HostStatus>("host_status").then(
      (s) => live && setRuns(s.checksRun === true),
      () => {},
    );
    return () => void (live = false);
  }, [ask]);
  return ask && runs;
}

/** Why the runs of a host are not fenced, or null when they are. */
export function unfenced(s: SandboxState | null, hostId: string, checksRun = false): string | null {
  const here = hostId === LOCAL_HOST;
  if (!s) return tr("Host này chưa có sandbox. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.");
  if (s.off) return tr("Sandbox đang tắt trong Cài đặt › Agent.");
  switch (s.missing) {
    case null:
    case undefined:
      return null;
    case "windows":
      return tr("Windows không có sandbox cho Claude Code: chỉ công cụ Read và Edit bị chặn khỏi tệp của host, Bash thì không.");
    case "bubblewrap":
      return tr(
        here
          ? "Máy này thiếu bubblewrap, hoặc hệ thống không cho nó chạy. Nếu chưa có, cài bằng: sudo apt install bubblewrap socat. Nếu đã có, trên Ubuntu 24.04 thường là do AppArmor chưa nạp profile bwrap-userns-restrict; nạp bằng: {command}. Ubuntu 26.04 đã có sẵn profile này. Profile này đủ cho kiểm tra; lần chạy của tác tử có thể cần thêm bước nữa. Host dò lại sau một phút."
          : "Host này thiếu bubblewrap, hoặc hệ thống không cho nó chạy. Nếu chưa có, cài bằng: sudo apt install bubblewrap socat. Nếu đã có, trên Ubuntu 24.04 thường là do AppArmor chưa nạp profile bwrap-userns-restrict; nạp bằng: {command}. Ubuntu 26.04 đã có sẵn profile này. Profile này đủ cho kiểm tra; lần chạy của tác tử có thể cần thêm bước nữa. Host dò lại sau một phút.",
        { command: LOAD_BWRAP_PROFILE },
      );
    case "socat":
      return tr(here ? "Máy này thiếu socat. Cài bằng: sudo apt install socat" : "Host này thiếu socat. Cài bằng: sudo apt install socat");
    case "userns":
      // "checks are fenced" only where the host runs them: not under WSL, on an unsupported processor, or on an older host
      // no checks on a remote host's page, so the long one is always about this machine
      if (checksRun)
        return tr(
          "Kiểm tra đã có hàng rào. Lần chạy agent thì chưa: lệnh Bash của agent không chạy được trên máy này, vì AppArmor chặn user namespace lồng mà sandbox của Claude Code cần.",
        );
      return tr(
        here
          ? "Lệnh Bash của agent không chạy được trên máy này. AppArmor của máy chặn user namespace lồng mà sandbox của Claude Code cần."
          : "Lệnh Bash của agent không chạy được trên host này. AppArmor của máy chặn user namespace lồng mà sandbox của Claude Code cần.",
      );
    default:
      return tr("Hệ điều hành này không có sandbox cho Claude Code.");
  }
}

/** What an unfenced host does with a run: refuses it when the user asked for fenced runs only (IKE-227), else runs it unrestricted. */
const outcome = (s: SandboxState | null, hostId: string) =>
  openRuns(s).refusesBash
    ? // only Bash is refused: what else a run starts is not fenced
      tr(
        hostId === LOCAL_HOST
          ? "Máy này vẫn coi lần chạy agent là không có hàng rào: MCP server và hook chạy ngoài sandbox. Chỉ chạy với repo bạn tin."
          : "Host này vẫn coi lần chạy agent là không có hàng rào: MCP server và hook chạy ngoài sandbox. Chỉ chạy với repo bạn tin.",
      )
    : s?.onlyFenced
      ? tr("Host sẽ từ chối mọi lần chạy tác tử cho tới khi có hàng rào.")
      : tr("Trên host này, cổng duyệt không chặn được tác tử: nó có thể tự duyệt bước của chính nó.");

type SandboxChoice = Pick<SandboxState, "off" | "domains" | "onlyFenced" | "allowUnfenced" | "envExtra" | "readExtra">;

/** The one write of a host's sandbox choice, for Settings and the warnings. `sandbox_set` replaces all of it, so the saved one is read just
 * before and only `change` differs: what this window showed may be old. Null: the host has no sandbox. */
async function writeSandbox(hostId: string, change: Partial<SandboxChoice>) {
  const now = await invoke<SandboxState | null>("sandbox_get", args(hostId));
  if (!now) return null;
  const { off, domains, envExtra, readExtra } = now;
  const saved = { off, domains, onlyFenced: !!now.onlyFenced, allowUnfenced: !!now.allowUnfenced, envExtra, readExtra };
  const s = await invoke<SandboxState>("sandbox_set", { ...args(hostId), ...saved, ...change });
  window.dispatchEvent(new Event(SANDBOX_SAVED));
  return s;
}

/** The warning of a host whose runs are not fenced, in Settings and above every "start a run" form, with the way to have them refused. */
function FenceWarning(p: {
  testid: string;
  title?: string;
  hostId: string;
  state: SandboxState | null;
  why: string;
  onSaved: (s: SandboxState | null) => void;
  /** The page around it is writing this choice too: one write at a time, or an old switch undoes the newer one. */
  busy?: boolean;
  onBusy?: (busy: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const { say, offer } = openRuns(p.state);

  async function fence() {
    // the button is disabled while it sends, and gone after: the focus stays on the warning
    box.current?.focus();
    setBusy(true);
    p.onBusy?.(true);
    setError(null);
    try {
      const next = await writeSandbox(p.hostId, { onlyFenced: true });
      if (alive.current) p.onSaved(next);
    } catch (e) {
      if (alive.current) setError(String(e));
    } finally {
      if (alive.current) setBusy(false);
      p.onBusy?.(false);
    }
  }

  return (
    <Alert ref={box} tabIndex={-1} variant="warning" data-testid={p.testid}>
      {p.title && <AlertTitle>{p.title}</AlertTitle>}
      <AlertDescription className="text-xs">
        {say && <span className="block font-medium">{tr("Lần chạy agent không có hàng rào: Bash đọc và sửa được mọi tệp của bạn.")}</span>}
        {p.why} {outcome(p.state, p.hostId)}
        {offer && (
          <span className="mt-2 block">
            <Button type="button" variant="outline" size="sm" disabled={busy || p.busy} onClick={() => void fence()}>
              {busy && <Loader2 className="animate-spin" />}
              {tr("Chỉ chạy khi có hàng rào")}
            </Button>
          </span>
        )}
        {error && <span className="mt-1 block text-state-error">{error}</span>}
      </AlertDescription>
    </Alert>
  );
}

/** Above a "start a run" form: says so when the chosen host runs its agents unfenced. Nothing while it reads, or when the host cannot be asked. */
export function SandboxWarning({ hostId }: { hostId: string }) {
  const [answer, setAnswer] = useState<{ s: SandboxState | null } | null>(null);
  const checksRun = useChecksRun(hostId, answer?.s?.missing === "userns");
  const why = answer && unfenced(answer.s, hostId, checksRun);
  const [notMe, setNotMe] = useState<DesktopStatus | null>(null);
  useEffect(() => {
    let live = true;
    setAnswer(null);
    setNotMe(null);
    invoke<SandboxState | null>("sandbox_get", args(hostId)).then(
      (s) => live && setAnswer({ s }),
      () => {},
    );
    invoke<DesktopStatus>("desktop_status", args(hostId)).then(
      (d) => live && setNotMe(unaccepted(d) ? d : null),
      () => {},
    );
    return () => void (live = false);
  }, [hostId]);
  return (
    <>
      {why && (
        <FenceWarning
          key={hostId}
          testid="sandbox-warning"
          title={answer!.s?.onlyFenced ? tr("Host sẽ từ chối lần chạy này") : openRuns(answer!.s).refusesBash ? undefined : tr("Tác tử chạy không bị giới hạn")}
          hostId={hostId}
          state={answer!.s}
          why={why}
          onSaved={(s) => setAnswer({ s })}
        />
      )}
      {notMe && (
        <Alert variant="warning" data-testid="desktop-unaccepted">
          <AlertTitle>{tr("Desktop này chưa duyệt được trên host này")}</AlertTitle>
          <AlertDescription className="text-xs">
            {unaccepted(notMe)}
            <Recover d={notMe} />
          </AlertDescription>
        </Alert>
      )}
    </>
  );
}

/** Settings › Agent, per host: where the tokens are, the lock and file messages, and the switch that keeps new tokens in a file (IKE-276).
 * The switch is off by default; turning it on first shows what is given up. */
function SecretStoreSection({ hostId, store, why, widenedBy }: { hostId: string; store: SecretStore; why: string | null; widenedBy?: string[] }) {
  const [ask, setAsk] = useState(false);
  const switchRef = useRef<HTMLButtonElement>(null);
  useEffect(() => setAsk(false), [hostId]);
  const s = store.state ?? null;
  const closeAsk = () => {
    setAsk(false);
    switchRef.current?.focus();
  };
  return (
    <>
      <SecretStoreRow store={store} fenceHint={false}>
        {tokensReadable(why, widenedBy) && (
          <span data-testid="secret-store-unfenced">{tr("Lần chạy không có hàng rào: Bash của lần chạy đọc được token của host này.")}</span>
        )}
      </SecretStoreRow>
      {s && showSwitch(s) && (
        <SettingRow
          title={store.remote ? tr("Giữ token trong tệp trên host này") : tr("Giữ token trong tệp trên máy này")}
          description={tr("Mặc định tắt: kho khóa của hệ thống an toàn hơn một tệp. Bật khi host không dùng được kho khóa.")}
          htmlFor="secret-store-file"
          keywords="token secret tệp file kho khóa key store"
        >
          <Switch
            id="secret-store-file"
            ref={switchRef}
            data-testid="secret-store-file"
            checked={s.inFile}
            disabled={store.busy}
            onCheckedChange={(on) => (on ? setAsk(true) : void store.setInFile(false))}
          />
        </SettingRow>
      )}
      {s && showSwitch(s) && ask && (
        <div className="px-4 py-3">
          <Alert variant="warning" data-testid="secret-store-file-warning" onKeyDown={(e) => e.key === "Escape" && closeAsk()}>
            <AlertDescription className="flex flex-col gap-2 text-xs">
              <span>
                {tr(
                  store.remote
                    ? "Token sẽ nằm trong một tệp trên host này, kém an toàn hơn kho khóa: chương trình nào chạy dưới tài khoản của bạn cũng đọc được, và tệp có trong bản sao lưu. Lần chạy có hàng rào vẫn không đọc được."
                    : "Token sẽ nằm trong một tệp trên máy này, kém an toàn hơn kho khóa: chương trình nào chạy dưới tài khoản của bạn cũng đọc được, và tệp có trong bản sao lưu. Lần chạy có hàng rào vẫn không đọc được.",
                )}
              </span>
              <span className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  data-testid="secret-store-file-confirm"
                  disabled={store.busy}
                  onClick={() => void store.setInFile(true).then(closeAsk)}
                >
                  {tr("Bật")}
                </Button>
                <Button type="button" size="sm" variant="outline" data-testid="secret-store-file-cancel" autoFocus onClick={closeAsk}>
                  {tr("Hủy")}
                </Button>
              </span>
            </AlertDescription>
          </Alert>
        </div>
      )}
    </>
  );
}

/** Settings › Agent: the fence of the runs, per host. Turning it off is asked again; the domains are one per line. */
export function SandboxCard() {
  const [hosts, setHosts] = useState<RemoteHost[]>([]);
  const [hostId, setHostId] = useState(LOCAL_HOST);
  const [state, setState] = useState<SandboxState | null | undefined>(undefined);
  const checksRun = useChecksRun(hostId, state?.missing === "userns");
  const [text, setText] = useState("");
  const [envText, setEnvText] = useState("");
  const [readText, setReadText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [desk, setDesk] = useState<DesktopStatus | null>(null);
  const secrets = useSecretStore(hostId);
  useEffect(() => {
    let live = true;
    setDesk(null);
    invoke<DesktopStatus>("desktop_status", args(hostId)).then(
      (d) => live && setDesk(d),
      () => {},
    );
    return () => void (live = false);
  }, [hostId]);
  async function changeKey(publicKey: string, accept: boolean, label: string) {
    if (!accept) {
      const ok = await confirmDialog(
        tr("Bỏ Desktop {name} khỏi host này? Lần kết nối sau của nó sẽ không duyệt được nữa, cho tới khi được nhận lại.", { name: label }),
        {
          title: tr("Bỏ Desktop"),
          kind: "warning",
          okLabel: tr("Bỏ"),
          cancelLabel: tr("Hủy"),
        },
      ).catch(() => false);
      if (!ok) return;
    }
    try {
      const keys = await invoke<DesktopStatus["keys"]>("desktop_key_change", { ...args(hostId), publicKey, accept });
      setDesk((d) => (d ? { ...d, keys } : d));
    } catch (e) {
      setError(String(e));
    }
  }
  useEffect(() => {
    invoke<RemoteHost[]>("remote_hosts").then(setHosts, () => {});
  }, []);
  /** The host whose `sandbox_get` answered: its limit of runs is shown, never under another host's name. */
  const [answered, setAnswered] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setState(undefined);
    setAnswered(null);
    setError(null);
    invoke<SandboxState | null>("sandbox_get", args(hostId)).then(
      (s) => {
        if (!live) return;
        setAnswered(hostId);
        setState(s);
        setText(s?.domains.join("\n") ?? "");
        setEnvText((s?.envExtra ?? []).join("\n"));
        setReadText((s?.readExtra ?? []).join("\n"));
      },
      (e) => live && (setState(null), setError(String(e))),
    );
    return () => void (live = false);
  }, [hostId]);
  async function save(change: Partial<SandboxChoice>) {
    setBusy(true);
    setError(null);
    try {
      refresh(await writeSandbox(hostId, change), change);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function toggle(on: boolean) {
    if (!state) return;
    if (!on) {
      const ok = await confirmDialog(tr("Tắt sandbox? Tác tử sẽ làm được mọi việc bạn làm được, kể cả tự duyệt cổng duyệt của nó."), {
        title: tr("Tắt sandbox"),
        kind: "warning",
        okLabel: tr("Tắt"),
        cancelLabel: tr("Hủy"),
      }).catch(() => false);
      if (!ok) return;
    }
    await save({ off: !on });
  }
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const envLines = [
    ...new Set(
      envText
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean),
    ),
  ];
  const readLines = folderLines(readText);
  const why = state === undefined ? null : unfenced(state, hostId, checksRun);
  /** A run's Bash works and is not fenced, so it can read and change what this card tells of. */
  const open = !!why && !bashRefused(state);
  const fence = homeFence(open, state?.missing);
  /** The choice as a press saved it. A box takes the new one while it still holds what it held: at the press for the one that was sent, else
   * the old choice. What was typed stays. `text` and its like are read here as they were at the press. */
  function refresh(s: SandboxState | null, sent: Partial<SandboxChoice> = {}) {
    setState(s);
    if (!s) return;
    const next = (key: "domains" | "envExtra" | "readExtra", atPress: string) => (now: string) =>
      now === (key in sent ? atPress : (state?.[key] ?? []).join("\n")) ? (s[key] ?? []).join("\n") : now;
    setText(next("domains", text));
    setEnvText(next("envExtra", envText));
    setReadText(next("readExtra", readText));
  }
  return (
    <Card title={tr("Sandbox và Desktop")}>
      {hosts.length > 0 && (
        <SettingRow title={tr("Máy")} keywords="sandbox host">
          <PickSelect
            value={hostId}
            onChange={setHostId}
            disabled={busy}
            label={tr("Máy")}
            options={[[LOCAL_HOST, tr("Máy này")] as [string, string], ...hosts.map((h) => [h.id, h.name] as [string, string])]}
          />
        </SettingRow>
      )}
      {state && (
        // only for a host whose sandbox answered: one that did not has its error below, and no second one here
        <div className="px-4 py-3 empty:hidden">
          <AutomaticStopBanner key={hostId} hostId={hostId} />
        </div>
      )}
      <SettingRow
        title={tr("Sandbox")}
        description={tr(
          "Mọi lần chạy mà host khởi động có Bash bị giới hạn: không đọc hay ghi được dữ liệu của ikeTerm, chỉ ra mạng tới các domain dưới đây. Nhờ vậy tác tử không tự duyệt được cổng duyệt của nó. Tab Claude bạn tự mở không bị ảnh hưởng.",
        )}
        htmlFor="sandbox-on"
        keywords="sandbox bubblewrap seatbelt gate cổng duyệt"
      >
        <Switch id="sandbox-on" checked={!!state && !state.off} disabled={!state || busy} onCheckedChange={(on) => void toggle(on)} />
      </SettingRow>
      {why && (
        <div className="px-4 py-3">
          <FenceWarning key={hostId} testid="sandbox-unfenced" hostId={hostId} state={state ?? null} why={why} onSaved={refresh} busy={busy} onBusy={setBusy} />
        </div>
      )}
      {state && (
        <SettingRow
          title={tr("Chỉ chạy khi có hàng rào")}
          description={
            state.onlyFenced === undefined
              ? tr("Host này chưa có lựa chọn này. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.")
              : tr(
                  "Host không khởi động lần chạy tác tử nào mà nó không rào được: khi sandbox tắt, trên Windows, hoặc trên Linux khi sandbox không chạy được. Lần chạy đó báo lỗi kèm lý do. Terminal và tab Claude bạn tự mở không bị ảnh hưởng.",
                )
          }
          htmlFor="sandbox-only-fenced"
          keywords="sandbox fence hàng rào windows từ chối refuse"
        >
          <Switch
            id="sandbox-only-fenced"
            checked={!!state.onlyFenced}
            disabled={busy || state.onlyFenced === undefined}
            onCheckedChange={(on) => void save({ onlyFenced: on })}
          />
        </SettingRow>
      )}
      {answered === hostId && <RunLimitRow key={hostId} hostId={hostId} />}
      {/* there whether or not the fence was read: records must be able to be turned off */}
      <RecordKeepRow
        key={`keep-${hostId}`}
        hostId={hostId}
        hostName={hostId === LOCAL_HOST ? tr("Máy này") : (hosts.find((h) => h.id === hostId)?.name ?? hostId)}
        unfenced={answered === hostId && open}
      />
      {state && (
        <SettingRow
          title={tr("Cho chạy tự động khi không có hàng rào")}
          description={tr(
            "Khi host không rào được lần chạy (sandbox tắt, Windows, hoặc Linux thiếu sandbox), host từ chối việc bạn không tự bấm trên máy tính: rule của monitor, duyệt từ điện thoại hoặc Discord, bot hỏi đáp. Bật mục này nếu bạn chấp nhận rủi ro đó.",
          )}
          htmlFor="sandbox-allow-unfenced"
          keywords="sandbox fence hàng rào unattended tự động monitor rule phone bot"
        >
          <Switch
            id="sandbox-allow-unfenced"
            checked={!!state.allowUnfenced}
            disabled={busy || state.allowUnfenced === undefined}
            onCheckedChange={(on) => void save({ allowUnfenced: on })}
          />
        </SettingRow>
      )}
      {state && why && (
        <div className="px-4 py-3">
          <p role="note" data-testid="residual-risk" className="text-xs text-muted-foreground">
            {stopWords(tr).residual}
          </p>
        </div>
      )}
      {state && (
        <SettingRow
          title={tr("Domain được ra mạng")}
          description={tr("Mỗi dòng một domain; *.example.com cho mọi domain con. Để trống thì Bash không ra mạng được. git qua ssh không đi được.")}
          keywords="sandbox domain network mạng"
          stacked
        >
          <div className="flex flex-col gap-2">
            {state.dropped && state.dropped.length > 0 ? (
              <p role="note" data-testid="sandbox-dropped" className="text-xs text-muted-foreground">
                {tr("Đã bỏ khỏi danh sách: {names}. Lần chạy không còn gọi GitHub; push và tạo PR do host làm sau khi bạn duyệt. Có thể thêm lại nếu cần.", {
                  names: state.dropped.join(", "),
                })}
              </p>
            ) : null}
            <Textarea aria-label={tr("Domain được ra mạng")} rows={6} className="font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} />
            <div className="flex gap-2">
              <Button type="button" size="sm" disabled={busy || lines.join("\n") === state.domains.join("\n")} onClick={() => void save({ domains: lines })}>
                {tr("Lưu danh sách")}
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setText(state.defaults.join("\n"))}>
                {tr("Về mặc định")}
              </Button>
            </div>
          </div>
        </SettingRow>
      )}
      {state && (
        <SettingRow
          title={tr("Biến môi trường được truyền")}
          description={
            state.envExtra === undefined
              ? tr("Host này chưa có lựa chọn này. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.")
              : tr(
                  "Một lần chạy tác tử bắt đầu từ môi trường rỗng và chỉ nhận PATH, HOME, ngôn ngữ, proxy và chứng chỉ mạng, đường dẫn toolchain, cùng các biến dưới đây (mỗi dòng một tên). Giá trị lấy từ môi trường của host, nên host mở từ Finder hay autostart có thể không có biến đó. Tên giống khoá bí mật (TOKEN, SECRET, KEY...) hoặc của dịch vụ (AWS_, GH_...) bị từ chối. Terminal không đổi.",
                )
          }
          keywords="sandbox environment env biến môi trường secret"
          stacked
        >
          <div className="flex flex-col gap-2">
            <Textarea
              aria-label={tr("Biến môi trường được truyền")}
              rows={3}
              className="font-mono text-xs"
              disabled={state.envExtra === undefined}
              value={envText}
              onChange={(e) => setEnvText(e.target.value)}
            />
            <div>
              <Button
                type="button"
                size="sm"
                disabled={busy || state.envExtra === undefined || envLines.join("\n") === state.envExtra.join("\n")}
                onClick={() => void save({ envExtra: envLines })}
              >
                {tr("Lưu biến")}
              </Button>
            </div>
          </div>
        </SettingRow>
      )}
      {state && (
        <SettingRow
          title={tr("Thư mục run được đọc thêm")}
          description={
            state.readExtra === undefined
              ? tr("Host này chưa giới hạn thư mục home. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.")
              : tr(
                  "Hàng rào giới hạn những gì Bash đọc được trong thư mục home của bạn: chỉ dự án, worktree, các thư mục có sẵn dưới đây và các thư mục bạn thêm (mỗi dòng một thư mục, đường dẫn tuyệt đối hoặc ~/..., chỉ đọc). Bản build cần thư mục khác sẽ lỗi với thông báo riêng của công cụ, thường là 'Operation not permitted' kèm đường dẫn: thêm thư mục đó vào đây. Thư mục bí mật (~/.ssh, ~/.aws...), dữ liệu ikeTerm và thư mục lần chạy ghi được bị từ chối. Bash không đọc được gì của thư mục tài khoản; alias và hàm shell không được nạp. Công cụ Read, Grep và Glob của lần chạy host chỉ đọc được thư mục của lần chạy, thư mục git, các thư mục trong danh sách này và thư mục skill của tài khoản; dữ liệu ikeTerm vẫn bị từ chối.",
                )
          }
          keywords="sandbox read folder thư mục đọc home fence hàng rào"
          stacked
        >
          <div className="flex flex-col gap-2">
            {state.readExtra !== undefined && fence !== "fenced" && (
              <p role="note" data-testid="sandbox-read-open" className="text-xs text-muted-foreground">
                {tr("Không có hàng rào: ở mức sửa và chạy, Bash vẫn đọc được thư mục home của bạn.")}
                {fence === "windows" ? ` ${tr("Việc chặn công cụ Read trên Windows chưa được kiểm chứng.")}` : ""}
              </p>
            )}
            {state.widenedBy && state.widenedBy.length > 0 ? (
              <Alert variant="warning" data-testid="sandbox-read-widened">
                <AlertDescription className="text-xs">
                  {tr("Cài đặt của tài khoản nới hàng rào: {items}. Khi bật 'Chỉ chạy khi có hàng rào', lần chạy dùng tài khoản đó bị từ chối.", {
                    items: state.widenedBy.join(", "),
                  })}
                </AlertDescription>
              </Alert>
            ) : null}
            {state.readDropped && state.readDropped.length > 0 ? (
              <p role="note" data-testid="sandbox-read-dropped" className="text-xs text-muted-foreground">
                {tr("Đã bỏ qua trong sandbox.json: {names}. Nhập lại và lưu nếu cần.", { names: state.readDropped.join(", ") })}
              </p>
            ) : null}
            {state.readBuiltin && state.readBuiltin.length > 0 ? (
              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">{tr("Có sẵn, tính từ home (chỉ đọc):")}</span>
                <ul
                  tabIndex={0}
                  aria-label={tr("Thư mục có sẵn được đọc")}
                  data-testid="sandbox-read-builtin"
                  className="max-h-28 overflow-auto rounded-md border border-border px-2 py-1 font-mono text-xs text-muted-foreground"
                >
                  {state.readBuiltin.map((p) => (
                    <li key={p} className="break-all">
                      {p}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {state.readExtra !== undefined ? (
              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">{tr("Cần biết:")}</span>
                <ul data-testid="sandbox-read-notes" className="list-disc pl-5 text-xs text-muted-foreground">
                  <li>{tr("npm bỏ qua ~/.npmrc mà không báo lỗi: registry riêng của bạn không được dùng.")}</li>
                  <li>{tr("Môi trường ảo Python gốc ở ~/.local chuyển sang Python của hệ thống.")}</li>
                  <li>{tr("Chương trình trong PATH nằm dưới home mà không có trong danh sách sẽ không chạy (ví dụ ~/.docker/bin).")}</li>
                  <li>
                    {tr(
                      "git trong lần chạy không áp dụng includeIf, alias và insteadOf của bạn, và commit không được ký (commit.gpgsign và user.signingkey bị bỏ).",
                    )}
                  </li>
                  <li>{tr("Alias và hàm shell không được nạp.")}</li>
                  <li>{tr("Lần chạy trong repo có thư mục git chung không tên .git (repo bare repo.git có worktree, --separate-git-dir) bị từ chối.")}</li>
                  <li>{tr("Thư mục lần chạy nằm dưới gốc repo mất git và node_modules ở gốc.")}</li>
                  <li>
                    {tr(
                      "Trong run có hàng rào, thư mục `.claude` của dự án không ghi được (agents, skills, commands, rules, hooks, settings, workflows...). Sửa các file này ngoài run, hoặc ở tab terminal không có hàng rào.",
                    )}
                  </li>
                  <li>
                    {tr(
                      "Run có hàng rào không dùng file gitignore chung của anh (`core.excludesFile`) và commit không ký. Git vẫn đọc `.gitignore` của dự án.",
                    )}
                  </li>
                  <li>
                    {tr(
                      "Thư mục cargo (`~/.cargo`) và thư mục module Go chỉ đọc: build một dependency chưa từng tải về máy thì thất bại trong run có hàng rào. Chạy `cargo fetch` (hoặc `go mod download`) ngoài run một lần, rồi run build được.",
                    )}
                  </li>
                </ul>
              </div>
            ) : null}
            <Textarea
              aria-label={tr("Thư mục run được đọc thêm")}
              rows={4}
              className="font-mono text-xs"
              disabled={state.readExtra === undefined}
              value={readText}
              onChange={(e) => setReadText(e.target.value)}
            />
            <div>
              <Button
                type="button"
                size="sm"
                disabled={busy || state.readExtra === undefined || sameFolders(readLines, state.readExtra)}
                onClick={() => void save({ readExtra: readLines })}
              >
                {tr("Lưu thư mục")}
              </Button>
            </div>
          </div>
        </SettingRow>
      )}
      <SecretStoreSection hostId={hostId} store={secrets} why={open ? why : null} widenedBy={state?.widenedBy} />
      {desk && (
        <SettingRow
          title={tr("Desktop được nhận")}
          description={tr(
            "Host chỉ cho Desktop đã chứng minh bằng khóa của nó duyệt bước. Desktop đầu tiên được nhận ngay; Desktop sau (như bản dev) chờ một Desktop đã được nhận bấm Nhận.",
          )}
          keywords="desktop key khóa duyệt approve"
          stacked
        >
          <div className="flex flex-col gap-2" data-testid="desktop-keys">
            {unaccepted(desk) && (
              <Alert variant="warning" data-testid="desktop-unaccepted">
                <AlertDescription className="text-xs">
                  {unaccepted(desk)}
                  <Recover d={desk} />
                </AlertDescription>
              </Alert>
            )}
            {noRoles(desk) && (
              <Alert variant="warning" data-testid="desktop-no-roles">
                <AlertDescription className="text-xs">{noRoles(desk)}</AlertDescription>
              </Alert>
            )}
            {desk.state === "trusted" && (
              <span className="text-xs text-muted-foreground">
                {tr("Host này từ trước khi có khóa: nó tin mọi kết nối tự xưng là Desktop. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.")}
              </span>
            )}
            {desk.keys.map((k) => (
              <div key={k.publicKey} className="flex items-center gap-3 text-sm" data-testid="desktop-key">
                <span className="min-w-0 flex-1 truncate">
                  {k.label}
                  <code className="ml-2 text-xs text-muted-foreground">{short(k.publicKey)}</code>
                  {k.publicKey === desk.me && <span className="ml-2 text-xs text-muted-foreground">{tr("(Desktop này)")}</span>}
                  {!k.accepted && <span className="ml-2 text-xs text-state-waiting">{tr("đang chờ")}</span>}
                </span>
                {!k.accepted && (
                  <Button type="button" size="sm" variant="outline" onClick={() => void changeKey(k.publicKey, true, k.label)}>
                    {tr("Nhận")}
                  </Button>
                )}
                {k.publicKey !== desk.me && (
                  <Button type="button" size="sm" variant="ghost" onClick={() => void changeKey(k.publicKey, false, k.label)}>
                    {tr("Bỏ")}
                  </Button>
                )}
              </div>
            ))}
          </div>
        </SettingRow>
      )}
      {error && (
        <div className="px-4 py-3">
          <Alert variant="destructive">{error}</Alert>
        </div>
      )}
    </Card>
  );
}

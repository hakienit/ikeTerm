import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { PickSelect } from "@/components/PickSelect";
import { confirmDialog } from "@/components/ConfirmHost";
import { Card, SettingRow } from "@/components/settings/ui";
import { tr } from "@/lib/i18n";
import { LOCAL_HOST } from "@/lib/workflows";
import type { RemoteHost } from "@/lib/remoteHosts";

/** How a host fences the runs it starts (IKE-202). `null` from `sandbox_get`: a host before it, which fences none. */
export type SandboxState = { off: boolean; domains: string[]; defaults: string[]; missing?: string | null };

const args = (hostId: string) => (hostId === LOCAL_HOST ? {} : { hostId });

/** Why the runs of a host are not fenced, or null when they are. */
export function unfenced(s: SandboxState | null): string | null {
  if (!s) return tr("Host này chưa có sandbox. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.");
  if (s.off) return tr("Sandbox đang tắt trong Cài đặt › Agent.");
  switch (s.missing) {
    case null:
    case undefined:
      return null;
    case "windows":
      return tr("Windows không có sandbox cho Claude Code.");
    case "bubblewrap":
      return tr("Máy này thiếu bubblewrap, hoặc nó không chạy được. Cài bằng: sudo apt install bubblewrap socat");
    case "socat":
      return tr("Máy này thiếu socat. Cài bằng: sudo apt install socat");
    default:
      return tr("Hệ điều hành này không có sandbox cho Claude Code.");
  }
}

/** Above a "start a run" form: says so when the chosen host runs its agents unfenced. Nothing while it reads, or when the host cannot be asked. */
export function SandboxWarning({ hostId }: { hostId: string }) {
  const [why, setWhy] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setWhy(null);
    invoke<SandboxState | null>("sandbox_get", args(hostId)).then(
      (s) => live && setWhy(unfenced(s)),
      () => {},
    );
    return () => void (live = false);
  }, [hostId]);
  if (!why) return null;
  return (
    <Alert variant="warning" data-testid="sandbox-warning">
      <AlertTitle>{tr("Tác tử chạy không bị giới hạn")}</AlertTitle>
      <AlertDescription className="text-xs">
        {why} {tr("Trên host này, cổng duyệt không chặn được tác tử: nó có thể tự duyệt bước của chính nó.")}
      </AlertDescription>
    </Alert>
  );
}

/** Settings › Agent: the fence of the runs, per host. Turning it off is asked again; the domains are one per line. */
export function SandboxCard() {
  const [hosts, setHosts] = useState<RemoteHost[]>([]);
  const [hostId, setHostId] = useState(LOCAL_HOST);
  const [state, setState] = useState<SandboxState | null | undefined>(undefined);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    invoke<RemoteHost[]>("remote_hosts").then(setHosts, () => {});
  }, []);
  useEffect(() => {
    let live = true;
    setState(undefined);
    setError(null);
    invoke<SandboxState | null>("sandbox_get", args(hostId)).then(
      (s) => {
        if (!live) return;
        setState(s);
        setText(s?.domains.join("\n") ?? "");
      },
      (e) => live && (setState(null), setError(String(e))),
    );
    return () => void (live = false);
  }, [hostId]);
  async function save(off: boolean, domains: string[]) {
    setBusy(true);
    setError(null);
    try {
      const s = await invoke<SandboxState>("sandbox_set", { ...args(hostId), off, domains });
      setState(s);
      setText(s.domains.join("\n"));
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
    await save(!on, state.domains);
  }
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const why = state === undefined ? null : unfenced(state);
  return (
    <Card title={tr("Sandbox của lần chạy")}>
      {hosts.length > 0 && (
        <SettingRow title={tr("Máy")} keywords="sandbox host">
          <PickSelect
            value={hostId}
            onChange={setHostId}
            label={tr("Máy")}
            options={[[LOCAL_HOST, tr("Máy này")] as [string, string], ...hosts.map((h) => [h.id, h.name] as [string, string])]}
          />
        </SettingRow>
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
          <Alert variant="warning" data-testid="sandbox-unfenced">
            <AlertDescription className="text-xs">
              {why} {tr("Trên host này, cổng duyệt không chặn được tác tử: nó có thể tự duyệt bước của chính nó.")}
            </AlertDescription>
          </Alert>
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
            <Textarea aria-label={tr("Domain được ra mạng")} rows={6} className="font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} />
            <div className="flex gap-2">
              <Button type="button" size="sm" disabled={busy || lines.join("\n") === state.domains.join("\n")} onClick={() => void save(state.off, lines)}>
                {tr("Lưu danh sách")}
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setText(state.defaults.join("\n"))}>
                {tr("Về mặc định")}
              </Button>
            </div>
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

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { CodeBlock } from "@/components/ui/code-block";
import { Input } from "@/components/ui/input";
import { confirmDialog } from "@/components/ConfirmHost";
import { tr } from "@/lib/i18n";
import { Card, SettingRow } from "../ui";

type Device = { id: string; name: string; createdAt: string; lastSeen?: string | null };

type PhoneWebState = {
  enabled: boolean;
  running: boolean;
  port?: number | null;
  lan: boolean;
  lanAddress?: string | null;
  pairingCode?: string | null;
  tsName?: string | null;
  devices: Device[];
  error?: string | null;
};

const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleString() : tr("chưa dùng"));

/**
 * Settings › Integrations › Phone page (Phase 7, D1): a page on the phone, served by this machine's host, reached through `tailscale serve`
 * (HTTPS, out of the house) or the home network (plain http, read and chat only). Each phone pairs by a code and can be revoked on its own.
 */
export function PhoneWeb() {
  const [state, setState] = useState<PhoneWebState | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [tsName, setTsName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function load() {
    try {
      const s = await invoke<PhoneWebState>("phone_web_status");
      setState(s);
      setTsName((t) => t || (s.tsName ?? ""));
      setUnavailable(null);
    } catch (e) {
      setUnavailable(String(e));
    }
  }
  useEffect(() => void load(), []);
  // while a code waits, the list of phones is read again so the new one shows when it pairs
  const waiting = !!state?.pairingCode;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => void load(), 2000);
    return () => clearInterval(t);
  }, [waiting]);
  async function run(work: () => Promise<PhoneWebState>) {
    setBusy(true);
    setError(null);
    try {
      setState(await work());
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  const revoke = async (d: Device) => {
    const ok = await confirmDialog(tr("Điện thoại {name} sẽ không mở được trang nữa; những việc nó xin còn chờ bị từ chối.", { name: d.name }), {
      title: tr("Thu hồi điện thoại?"),
      okLabel: tr("Thu hồi"),
      kind: "warning",
    });
    if (ok) await run(() => invoke<PhoneWebState>("phone_web_revoke", { device: d.id }));
  };
  const setLan = async (on: boolean) => {
    if (on) {
      const ok = await confirmDialog(
        tr(
          "Trang đi bằng http thường, không mã hóa: ai cùng mạng nghe được tin nhắn và token của điện thoại. Trang đi theo máy sang mọi mạng private máy vào (WiFi quán, điểm phát từ điện thoại, VPN có địa chỉ private), không chỉ mạng nhà. Từ đó chỉ xem và chat được, không duyệt được việc. Mỗi lần đổi mạng, địa chỉ trang đổi theo, nên điện thoại phải gắn lại.",
        ),
        { title: tr("Mở trang trên mạng nội bộ?"), okLabel: tr("Mở"), kind: "warning" },
      );
      if (!ok) return;
    }
    await run(() => invoke<PhoneWebState>("phone_web_set", { lan: on }));
  };
  const off = unavailable !== null;
  const port = state?.port;
  return (
    <Card title={tr("Trang điện thoại")}>
      <SettingRow
        title={tr("Trang trên điện thoại")}
        description={
          off
            ? unavailable
            : tr(
                "Mở một trang trên điện thoại để chat với bot và xem lần chạy, task, gate đang chờ, kể cả khi cửa sổ ikeTerm đã đóng. Trang do máy này phục vụ, không qua máy chủ nào khác. Chỉ dùng được khi máy bật và có mạng.",
              )
        }
        keywords="phone web page pwa tailscale dien thoai trang"
      >
        {off || !state ? null : (
          <Checkbox
            checked={state.enabled}
            disabled={busy}
            aria-label={tr("Bật trang điện thoại")}
            onCheckedChange={(v) => void run(() => invoke<PhoneWebState>("phone_web_enable", { enabled: v === true }))}
          />
        )}
      </SettingRow>
      {!off && state?.enabled && (
        <>
          <SettingRow
            title={tr("Ngoài nhà: Tailscale")}
            description={
              port
                ? tr(
                    "Trang nghe ở 127.0.0.1:{port}. Cài Tailscale trên máy này và điện thoại, chạy lệnh dưới đây trên máy này, rồi mở https://<tên máy>.ts.net trên điện thoại. Điền tên đó vào ô bên dưới để trang nhận nó.",
                    { port: String(port) },
                  )
                : tr("Trang chưa nghe.")
            }
            keywords="phone web tailscale serve https"
            stacked
          >
            {port ? <CodeBlock data-testid="phone-web-serve">{`tailscale serve --bg ${port}`}</CodeBlock> : null}
          </SettingRow>
          <SettingRow
            htmlFor="set-phone-web-ts"
            title={tr("Tên máy trong Tailscale")}
            description={tr("Dạng may-cua-ban.tail1234.ts.net. Để trống nếu không dùng Tailscale.")}
            keywords="phone web tailscale ts.net name"
          >
            <div className="flex items-center gap-2">
              <Input
                id="set-phone-web-ts"
                className="w-72 font-mono"
                value={tsName}
                placeholder="mac.tail1234.ts.net"
                onChange={(e) => setTsName(e.target.value)}
              />
              <Button
                type="button"
                size="sm"
                disabled={busy || tsName.trim() === (state.tsName ?? "")}
                onClick={() => void run(() => invoke<PhoneWebState>("phone_web_set", { tsName: tsName.trim() }))}
              >
                {tr("Lưu")}
              </Button>
            </div>
          </SettingRow>
          <SettingRow
            title={tr("Trong nhà: mạng nội bộ")}
            description={
              state.lanAddress
                ? tr(
                    "Mở http://{address} trên điện thoại cùng WiFi. Chỉ xem và chat, không duyệt được việc. Máy đổi mạng thì địa chỉ đổi theo và điện thoại phải gắn lại.",
                    { address: state.lanAddress },
                  )
                : tr("Tắt. Bật thì trang nghe thêm trên địa chỉ của máy này ở mạng nó đang vào, bằng http thường.")
            }
            keywords="phone web lan wifi home network http"
          >
            <Checkbox checked={state.lan} disabled={busy} aria-label={tr("Mở trên mạng nội bộ")} onCheckedChange={(v) => void setLan(v === true)} />
          </SettingRow>
          <SettingRow
            title={tr("Gắn điện thoại")}
            description={
              state.pairingCode
                ? tr("Nhập mã này trên trang của điện thoại. Hết hạn sau 10 phút, dùng một lần.")
                : tr("Tạo một mã, mở trang trên điện thoại, nhập mã và đặt tên cho máy.")
            }
            keywords="phone web pair code"
          >
            {state.pairingCode ? (
              <CodeBlock data-testid="phone-web-code">{state.pairingCode}</CodeBlock>
            ) : (
              <Button type="button" size="sm" disabled={busy || !state.running} onClick={() => void run(() => invoke<PhoneWebState>("phone_web_pair"))}>
                {tr("Tạo mã")}
              </Button>
            )}
          </SettingRow>
          <SettingRow
            title={tr("Điện thoại đã gắn")}
            description={state.devices.length ? tr("Mỗi máy một token; thu hồi thì máy đó không mở được trang nữa.") : tr("Chưa có.")}
            keywords="phone web devices revoke"
            stacked={state.devices.length > 0}
          >
            {state.devices.length > 0 && (
              <ul className="grid gap-1.5">
                {state.devices.map((d) => (
                  <li key={d.id} className="flex items-center gap-3 text-sm" data-testid={`phone-web-device-${d.id}`}>
                    <span className="min-w-0 truncate">{d.name}</span>
                    <span className="text-xs text-muted-foreground">{tr("dùng lần cuối: {when}", { when: day(d.lastSeen) })}</span>
                    <Button type="button" size="sm" variant="outline" className="ml-auto" disabled={busy} onClick={() => void revoke(d)}>
                      {tr("Thu hồi")}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </SettingRow>
        </>
      )}
      {(error ?? state?.error) && <span className="px-4 pb-3 text-xs text-state-error">{error ?? state?.error}</span>}
    </Card>
  );
}

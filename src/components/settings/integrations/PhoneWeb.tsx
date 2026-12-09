import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { CodeBlock } from "@/components/ui/code-block";
import { Input } from "@/components/ui/input";
import { confirmDialog } from "@/components/ConfirmHost";
import { tr } from "@/lib/i18n";
import { Card, SettingRow } from "../ui";

/** What `tailscale_status` reads, read only (D3). `null` in `running`/`serves`: its answer could not be read. */
export type Tailscale = { installed: boolean; running: boolean | null; name: string | null; serves: boolean | null; funnelTo: number | null };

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
  /** The host lets a phone approve with a PIN (D2); an older host leaves it out. */
  approvals?: boolean;
  pinSet?: boolean;
  pinLocked?: boolean;
  lanApprove?: boolean;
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
  const [pin, setPin] = useState("");
  const [ts, setTs] = useState<Tailscale | null>(null);
  // the name box takes the saved name once: the reads every few seconds must not fill a box the user is clearing
  const seeded = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function load() {
    try {
      const s = await invoke<PhoneWebState>("phone_web_status");
      setState(s);
      if (!seeded.current) {
        seeded.current = true;
        setTsName(s.tsName ?? "");
      }
      setUnavailable(null);
    } catch (e) {
      setUnavailable(String(e));
    }
  }
  useEffect(() => void load(), []);
  // read again while the page is on: a phone pairs, five wrong PINs lock approving, the home network's address changes and turns approving
  // from it off; faster while a code waits
  const waiting = !!state?.pairingCode;
  const enabled = !!state?.enabled;
  useEffect(() => {
    if (!enabled) return;
    const t = setInterval(() => void load(), waiting ? 2000 : 4000);
    return () => clearInterval(t);
  }, [enabled, waiting]);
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
  // Tailscale is looked at when the card opens and on "Kiểm tra lại", not on every read of the state
  const port = state?.port;
  async function lookTs() {
    if (!port) return;
    setTs(null);
    setTs(await invoke<Tailscale>("tailscale_status", { port }).catch(() => ({ installed: true, running: null, name: null, serves: null, funnelTo: null })));
  }
  useEffect(() => void lookTs(), [port]);
  const useTsName = async (name: string) => {
    setTsName(name);
    await run(() => invoke<PhoneWebState>("phone_web_set", { tsName: name }));
  };
  const setLanApprove = async (on: boolean) => {
    if (on) {
      const ok = await confirmDialog(
        tr(
          "Trên http thường, PIN và token đi không mã hóa: ai cùng mạng bắt được thì dùng lại được. Công tắc tự tắt khi địa chỉ của máy đổi hoặc mất. Nó không biết được một mạng khác cho máy đúng địa chỉ cũ (như 192.168.1.5 ở nhà và ở quán).",
        ),
        {
          title: tr("Cho duyệt qua mạng nội bộ?"),
          okLabel: tr("Cho duyệt"),
          kind: "warning",
        },
      );
      if (!ok) return;
    }
    await run(() => invoke<PhoneWebState>("phone_web_set", { lanApprove: on }));
  };
  const savePin = async (value: string) => {
    await run(() => invoke<PhoneWebState>("phone_web_set", { pin: value }));
    setPin("");
  };
  const removePin = async () => {
    const ok = await confirmDialog(tr("Không điện thoại nào duyệt hay từ chối được nữa cho tới khi đặt PIN mới."), {
      title: tr("Xóa PIN?"),
      okLabel: tr("Xóa"),
      kind: "warning",
    });
    if (ok) await savePin("");
  };
  const pinOk = /^[0-9]{6,12}$/.test(pin);
  const off = unavailable !== null;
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
                    "Trang nghe ở 127.0.0.1:{port}. Ở ngoài nhà, điện thoại tới trang qua Tailscale, bằng HTTPS. App chỉ đọc trạng thái Tailscale, không tự đổi cấu hình của nó.",
                    { port: String(port) },
                  )
                : tr("Trang chưa nghe.")
            }
            keywords="phone web tailscale serve https"
            stacked
          >
            {port ? (
              <div className="grid gap-2 text-sm" data-testid="phone-web-tailscale">
                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    {!ts
                      ? tr("Đang dò Tailscale…")
                      : !ts.installed
                        ? tr("Chưa thấy Tailscale trên máy này.")
                        : ts.running === false
                          ? tr("Tailscale đã cài nhưng chưa chạy hoặc chưa đăng nhập.")
                          : ts.running === null
                            ? tr("Không đọc được trạng thái Tailscale.")
                            : [
                                ts.name ? tr("Máy này trong tailnet: {name}.", { name: ts.name }) : "",
                                ts.serves === true
                                  ? tr("tailscale serve đang trỏ tới port {port}.", { port: String(port) })
                                  : ts.serves === false
                                    ? tr("Chưa thấy tailscale serve trỏ tới port {port}: chạy lệnh bên dưới.", { port: String(port) })
                                    : tr("Không đọc được cấu hình tailscale serve."),
                              ]
                                .filter(Boolean)
                                .join(" ")}
                  </span>
                  {ts?.name && ts.name !== (state.tsName ?? "") && (
                    <Button type="button" size="sm" disabled={busy} onClick={() => void useTsName(ts.name!)}>
                      {tr("Dùng tên này")}
                    </Button>
                  )}
                  <Button type="button" size="sm" variant="outline" disabled={!ts} onClick={() => void lookTs()}>
                    {tr("Kiểm tra lại")}
                  </Button>
                </div>
                {ts?.funnelTo != null && (
                  <span className="text-state-error">
                    {tr("Funnel đang mở trang điện thoại ra Internet công cộng (cổng {port}). Trang điện thoại chỉ nên đi trong tailnet.", {
                      port: ts.funnelTo,
                    })}
                  </span>
                )}
                <ol className="grid list-decimal gap-1 pl-5 text-muted-foreground">
                  <li>{tr("Cài Tailscale trên máy này và trên điện thoại, đăng nhập cùng một tài khoản.")}</li>
                  <li>{tr("Chạy lệnh dưới đây trên máy này. Nếu Tailscale hỏi bật HTTPS cho tailnet, làm theo nó.")}</li>
                  <li>{tr("Mở {url} trên điện thoại.", { url: `https://${state.tsName || ts?.name || tr("<tên máy của host>.ts.net")}` })}</li>
                  <li>
                    {tr(
                      "Cài như app trước khi gắn: trên iPhone, Safari › Chia sẻ › Thêm vào MH chính; trên Android, Chrome › menu › Cài đặt ứng dụng. Mở app đó rồi nhập mã gắn.",
                    )}
                  </li>
                </ol>
                <CodeBlock data-testid="phone-web-serve">{`tailscale serve --bg ${port}`}</CodeBlock>
              </div>
            ) : null}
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
          {state.approvals && (
            <>
              <SettingRow
                htmlFor="set-phone-web-pin"
                title={tr("PIN để duyệt")}
                description={
                  state.pinSet
                    ? tr("Đã đặt. Mỗi lần duyệt hoặc từ chối trên điện thoại cần PIN này. Sai 5 lần thì khóa. Nhập PIN mới để đổi.")
                    : tr("Chưa đặt, nên điện thoại chỉ xem và chat. Đặt từ 6 tới 12 chữ số để duyệt đề xuất của bot và gate trên điện thoại.")
                }
                keywords="phone web pin approve duyet"
              >
                <div className="flex items-center gap-2">
                  <Input
                    id="set-phone-web-pin"
                    type="password"
                    inputMode="numeric"
                    autoComplete="new-password"
                    maxLength={12}
                    className="w-36 font-mono"
                    value={pin}
                    placeholder="••••••"
                    onChange={(e) => setPin(e.target.value.replace(/[^0-9]/g, ""))}
                  />
                  <Button type="button" size="sm" disabled={busy || !pinOk} onClick={() => void savePin(pin)}>
                    {tr("Lưu")}
                  </Button>
                  {state.pinSet && (
                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void removePin()}>
                      {tr("Xóa PIN")}
                    </Button>
                  )}
                </div>
              </SettingRow>
              {state.pinLocked && (
                <SettingRow
                  title={tr("Đã khóa duyệt")}
                  description={tr(
                    "Điện thoại nhập sai PIN 5 lần, nên không điện thoại nào duyệt được. Nếu không phải bạn nhập, hãy đổi PIN và xem lại các máy đã gắn.",
                  )}
                  keywords="phone web pin locked unlock"
                >
                  <Button type="button" size="sm" disabled={busy} onClick={() => void run(() => invoke<PhoneWebState>("phone_web_unlock"))}>
                    {tr("Mở khóa")}
                  </Button>
                </SettingRow>
              )}
              {state.lanAddress && (
                <SettingRow
                  title={tr("Cho duyệt qua mạng nội bộ")}
                  description={
                    state.lanApprove
                      ? tr("Bật ở địa chỉ {address}. Tự tắt khi địa chỉ đổi hoặc mất.", { address: state.lanAddress })
                      : tr("Tắt: trên mạng nội bộ chỉ xem và chat, duyệt thì qua Tailscale.")
                  }
                  keywords="phone web lan approve wifi"
                >
                  <Checkbox
                    checked={!!state.lanApprove}
                    disabled={busy}
                    aria-label={tr("Cho duyệt qua mạng nội bộ")}
                    onCheckedChange={(v) => void setLanApprove(v === true)}
                  />
                </SettingRow>
              )}
            </>
          )}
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

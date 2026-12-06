import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { CodeBlock } from "@/components/ui/code-block";
import { Input } from "@/components/ui/input";
import { confirmDialog } from "@/components/ConfirmHost";
import { tr } from "@/lib/i18n";
import { Card, SettingRow } from "../ui";

/** The Keychain entry of the bot token: the host reads it by this name. */
const TOKEN = "discord:bot";

type PhoneState = {
  token: boolean;
  paired: boolean;
  userId?: string | null;
  enabled: boolean;
  running: boolean;
  pairingCode?: string | null;
  error?: string | null;
};

/**
 * Settings › Integrations › Phone bot (Phase 7, C1): ask the bot from a Discord DM on a phone. The bot runs in this machine's host, so it
 * answers with the window closed. The token goes to the Keychain and is never shown again.
 */
export function Phone() {
  const [state, setState] = useState<PhoneState | null>(null);
  /** Why this host has no phone bot (it is not the host of this machine, or an older one): the form is not offered. */
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [userId, setUserId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function load() {
    try {
      setState(await invoke<PhoneState>("phone_status"));
      setUnavailable(null);
    } catch (e) {
      setUnavailable(String(e));
    }
  }
  useEffect(() => void load(), []);
  // while a code waits, the host is asked until it is typed to the bot
  const waiting = !!state?.pairingCode;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => void load(), 2000);
    return () => clearInterval(t);
  }, [waiting]);
  async function run(work: () => Promise<PhoneState | void>) {
    setBusy(true);
    setError(null);
    try {
      const s = await work();
      if (s) setState(s);
      else await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  // the host reads the token when it starts listening: a new token restarts it, a deleted one stops it
  const saveToken = () =>
    run(async () => {
      await invoke("secret_set", { name: TOKEN, value: token.trim() });
      setToken("");
      if (state?.enabled) {
        await invoke("phone_enable", { enabled: false });
        await invoke("phone_enable", { enabled: true });
      }
    });
  const dropToken = () =>
    run(async () => {
      await invoke("secret_delete", { name: TOKEN });
      if (state?.enabled) await invoke("phone_enable", { enabled: false });
    });
  const revoke = async () => {
    const ok = await confirmDialog(tr("Bot sẽ không nghe tài khoản {id} nữa.", { id: state?.userId ?? "" }), {
      title: tr("Thu hồi tài khoản?"),
      okLabel: tr("Thu hồi"),
      kind: "warning",
    });
    if (ok) await run(() => invoke<PhoneState>("phone_revoke"));
  };
  const off = unavailable !== null;
  return (
    <Card title={tr("Bot điện thoại")}>
      <SettingRow
        title="Discord"
        description={
          off
            ? unavailable
            : tr(
                "Nhắn bot từ điện thoại trong tin nhắn riêng Discord; bot trả lời bằng chữ, kể cả khi cửa sổ ikeTerm đã đóng. Mọi tin nhắn và câu trả lời đi qua máy chủ của Discord. Chỉ chạy khi máy này bật và có mạng.",
              )
        }
        keywords="phone bot discord dien thoai"
      >
        {null}
      </SettingRow>
      {!off && state && (
        <>
          <SettingRow
            htmlFor="set-phone-token"
            title={tr("Token bot")}
            description={
              state.token
                ? tr("Đã lưu trong Keychain. Nhập token mới để thay.")
                : tr("Tạo bot ở Discord Developer Portal, chép token của bot. Lưu vào Keychain, ikeTerm không hiện lại.")
            }
            keywords="phone bot discord token keychain"
          >
            <div className="flex items-center gap-2">
              <Input
                id="set-phone-token"
                type="password"
                autoComplete="off"
                className="w-72"
                value={token}
                placeholder={state.token ? "••••••••" : "Discord bot token"}
                onChange={(e) => setToken(e.target.value)}
              />
              <Button type="button" size="sm" disabled={busy || !token.trim()} onClick={() => void saveToken()}>
                {tr("Lưu")}
              </Button>
              {state.token && (
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void dropToken()}>
                  {tr("Xóa token")}
                </Button>
              )}
            </div>
          </SettingRow>
          {state.paired ? (
            <>
              <SettingRow
                title={tr("Tài khoản đã gắn")}
                description={tr("Chỉ tài khoản Discord này được bot nghe, và chỉ trong tin nhắn riêng.")}
                keywords="phone bot discord pair"
              >
                <span className="flex items-center gap-2">
                  <span className="font-mono text-xs" data-testid="phone-user">
                    {state.userId}
                  </span>
                  <Button type="button" size="sm" variant="outline" disabled={busy} data-testid="phone-revoke" onClick={() => void revoke()}>
                    {tr("Thu hồi")}
                  </Button>
                </span>
              </SettingRow>
              <SettingRow title={tr("Bật bot")} description={state.running ? tr("Đang nghe.") : tr("Không nghe.")} keywords="phone bot discord enable">
                <Checkbox
                  checked={state.enabled}
                  disabled={busy}
                  aria-label={tr("Bật bot")}
                  onCheckedChange={(v) => void run(() => invoke<PhoneState>("phone_enable", { enabled: v === true }))}
                />
              </SettingRow>
            </>
          ) : null}
          <SettingRow
            htmlFor="set-phone-user"
            title={state.paired ? tr("Gắn tài khoản khác") : tr("Gắn tài khoản")}
            description={tr("Số id Discord của bạn (Discord › Cài đặt › Nâng cao › Chế độ nhà phát triển, rồi bấm phải tên bạn › Sao chép ID người dùng).")}
            keywords="phone bot discord pair id"
          >
            <div className="flex items-center gap-2">
              <Input id="set-phone-user" className="w-72 font-mono" inputMode="numeric" value={userId} onChange={(e) => setUserId(e.target.value)} />
              <Button
                type="button"
                size="sm"
                disabled={busy || !state.token || !/^\d{17,20}$/.test(userId.trim())}
                onClick={() => void run(() => invoke<PhoneState>("phone_pair", { userId: userId.trim() }))}
              >
                {tr("Gắn tài khoản")}
              </Button>
            </div>
          </SettingRow>
          {state.pairingCode && (
            <SettingRow
              title={tr("Mã gắn")}
              description={tr("Nhắn mã này cho bot trong tin nhắn riêng Discord. Hết hạn sau 10 phút.")}
              keywords="phone bot discord code"
            >
              <CodeBlock data-testid="phone-code">{state.pairingCode}</CodeBlock>
            </SettingRow>
          )}
          {(error ?? state.error) && <span className="px-4 pb-3 text-xs text-state-error">{error ?? state.error}</span>}
        </>
      )}
    </Card>
  );
}

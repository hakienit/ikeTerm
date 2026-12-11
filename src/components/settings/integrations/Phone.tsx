import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { CodeBlock } from "@/components/ui/code-block";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { RunSettingsFields } from "@/components/RunSettingsFields";
import { confirmDialog } from "@/components/ConfirmHost";
import { tr } from "@/lib/i18n";
import { savedText } from "@/lib/secretStore";
import { useSecretStore } from "@/lib/useSecretStore";
import { SecretStoreRow } from "../SecretStoreRow";
import { DEFAULT_RUN_SETTINGS, settingsArgs, settingsErrors, settingsOf, type RunSettings } from "@/lib/workflows";
import { Card, SettingRow } from "../ui";

/** The name of the bot token among the saved secrets: the host reads it by this name. */
const TOKEN = "discord:bot";

type PhoneState = {
  token: boolean;
  paired: boolean;
  userId?: string | null;
  enabled: boolean;
  running: boolean;
  pairingCode?: string | null;
  error?: string | null;
  /** The host hears voice messages (C3). */
  voice?: boolean;
};

type Voice = { whisper: string; model: string; language: string; ffmpeg?: string };
type Profile = { dirs: string[]; start: Parameters<typeof settingsOf>[0]; voice?: Voice };
const NO_VOICE: Voice = { whisper: "", model: "", language: "auto", ffmpeg: "" };

/**
 * Settings › Integrations › Phone bot (Phase 7, C1): ask the bot from a Discord DM on a phone. The bot runs in this machine's host, so it
 * answers with the window closed. The token goes to the key store and is never shown again.
 */
export function Phone() {
  const secrets = useSecretStore();
  const [state, setState] = useState<PhoneState | null>(null);
  /** Why this host has no phone bot (it is not the host of this machine, or an older one): the form is not offered. */
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [userId, setUserId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** What the phone may ask for (C2): the folders, one per line, and how a run it approves starts. Absent: a host that does not know it. */
  const [dirs, setDirs] = useState<string | null>(null);
  const [set, setSet] = useState<RunSettings>(DEFAULT_RUN_SETTINGS);
  const [savedProfile, setSavedProfile] = useState(false);
  /** Voice messages (C3): off, or the paths of the user's whisper.cpp. Saved with the rest of the profile. */
  const [voiceOn, setVoiceOn] = useState(false);
  const [voice, setVoice] = useState<Voice>(NO_VOICE);
  const [savedVoice, setSavedVoice] = useState(false);
  const showProfile = (p: Profile) => {
    setDirs(p.dirs.join("\n"));
    setSet(settingsOf(p.start));
    setVoiceOn(!!p.voice);
    setVoice({ ...NO_VOICE, ...p.voice });
  };
  async function load() {
    try {
      setState(await invoke<PhoneState>("phone_status"));
      setUnavailable(null);
    } catch (e) {
      setUnavailable(String(e));
    }
  }
  useEffect(() => void load(), []);
  useEffect(() => {
    invoke<Profile>("phone_profile_get")
      .then(showProfile)
      .catch(() => setDirs(null));
  }, []);
  const errors = settingsErrors(set);
  // one profile: each Save sends all of it, so saving the folders never drops the voice settings, nor the reverse
  const saveProfile = (saved: (ok: boolean) => void) =>
    run(async () => {
      const v = {
        whisper: voice.whisper.trim(),
        model: voice.model.trim(),
        language: voice.language.trim() || "auto",
        ffmpeg: voice.ffmpeg?.trim() || undefined,
      };
      const p = await invoke<Profile>("phone_profile_set", {
        profile: {
          dirs: dirs!
            .split("\n")
            .map((d) => d.trim())
            .filter(Boolean),
          start: settingsArgs(set),
          ...(voiceOn ? { voice: v } : {}),
        },
      });
      showProfile(p);
      saved(true);
    });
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
                "Nhắn bot từ điện thoại trong tin nhắn riêng Discord; bot trả lời bằng chữ, kể cả khi cửa sổ ikeTerm đã đóng. Mọi tin nhắn và câu trả lời đi qua máy chủ của Discord. Chỉ chạy khi máy này bật và có mạng. Chat không duyệt được việc: đề xuất của bot được duyệt bằng PIN ở tab Tình hình của trang điện thoại, hoặc trong ikeTerm (Agents › Task). Gõ từ chối kèm mã, hoặc bấm nút Từ chối, để bỏ một đề xuất; gõ dừng để xem việc đang chạy, rồi dừng 1 (có dấu) để dừng việc số 1. Nút Từ chối không chạy nếu ứng dụng của bot có đặt Interactions Endpoint URL trong Discord Developer Portal; khi đó gõ mã.",
              )
        }
        keywords="phone bot discord dien thoai"
      >
        {null}
      </SettingRow>
      {!off && state && (
        <>
          <SecretStoreRow store={secrets} />
          <SettingRow
            htmlFor="set-phone-token"
            title={tr("Token bot")}
            description={savedText(
              state.token,
              state.error,
              tr("Đã lưu. Nhập token mới để thay."),
              tr(
                "Tạo bot ở Discord Developer Portal, chép token của bot. ikeTerm lưu nó ở nơi ghi trong mục Nơi lưu token, nơi tác tử chạy trong sandbox không đọc được, và không hiện lại.",
              ),
            )}
            keywords="phone bot discord token kho khóa keychain"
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
          {dirs !== null && (
            <SettingRow
              title={tr("Việc điện thoại được xin")}
              description={tr(
                "Bot chỉ đề xuất việc trong những thư mục này, một đường dẫn mỗi dòng; để trống thì không duyệt được gì từ điện thoại. Điện thoại không có hộp chọn quyền: mọi lần chạy quy trình duyệt trên điện thoại chạy theo mức dưới đây.",
              )}
              keywords="phone bot discord approve folders permissions"
              stacked
            >
              <div className="grid gap-3">
                <Textarea
                  rows={3}
                  className="font-mono text-xs"
                  value={dirs}
                  aria-label={tr("Thư mục điện thoại được dùng")}
                  placeholder="/Users/you/work/app"
                  onChange={(e) => {
                    setDirs(e.target.value);
                    setSavedProfile(false);
                  }}
                />
                <RunSettingsFields
                  set={set}
                  change={(p) => {
                    setSet((x) => ({ ...x, ...p }));
                    setSavedProfile(false);
                  }}
                  errors={errors}
                />
                <span className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy || errors.commandLine !== undefined || !!errors.turns || !!errors.seconds}
                    onClick={() => void saveProfile(setSavedProfile)}
                  >
                    {tr("Lưu")}
                  </Button>
                  {savedProfile && <span className="text-xs text-muted-foreground">{tr("Đã lưu.")}</span>}
                </span>
              </div>
            </SettingRow>
          )}
          {dirs !== null && state.voice && (
            <SettingRow
              title={tr("Tin thoại")}
              description={tr(
                "Bot nghe tin thoại Discord (tối đa 2 phút): whisper.cpp trên máy này chuyển thành chữ, rồi bot trả lời như tin gõ. Cài bằng brew install whisper.cpp, tải một model ggml (ví dụ ggml-small.bin), rồi chỉ đường dẫn đầy đủ. Từ chối và dừng phải gõ, nói không được.",
              )}
              keywords="phone bot discord voice whisper ffmpeg tin thoai"
              stacked
            >
              <div className="grid gap-3">
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={voiceOn}
                    disabled={busy}
                    onCheckedChange={(v) => {
                      setVoiceOn(v === true);
                      setSavedVoice(false);
                    }}
                  />
                  {tr("Nghe tin thoại")}
                </label>
                {voiceOn &&
                  (
                    [
                      ["whisper", tr("Đường dẫn whisper-cli"), "/opt/homebrew/bin/whisper-cli"],
                      ["model", tr("Đường dẫn model"), "/Users/you/models/ggml-small.bin"],
                      ["language", tr("Ngôn ngữ (auto, vi, en…)"), "auto"],
                      ["ffmpeg", tr("ffmpeg, khi ikeTerm không tự giải mã được (không bắt buộc)"), "/opt/homebrew/bin/ffmpeg"],
                    ] as const
                  ).map(([key, label, hint]) => (
                    <label key={key} className="grid gap-1 text-xs text-muted-foreground">
                      {label}
                      <Input
                        className="font-mono text-xs"
                        value={voice[key] ?? ""}
                        placeholder={hint}
                        onChange={(e) => {
                          setVoice((x) => ({ ...x, [key]: e.target.value }));
                          setSavedVoice(false);
                        }}
                      />
                    </label>
                  ))}
                <span className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy || (voiceOn && (!voice.whisper.trim() || !voice.model.trim()))}
                    onClick={() => void saveProfile(setSavedVoice)}
                  >
                    {tr("Lưu")}
                  </Button>
                  {savedVoice && <span className="text-xs text-muted-foreground">{tr("Đã lưu.")}</span>}
                </span>
              </div>
            </SettingRow>
          )}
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

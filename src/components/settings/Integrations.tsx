import { Badge } from "@/components/ui/badge";
import { tokenChanged } from "@/lib/hostMonitors";
import { useContext, useEffect, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Check, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { type LoadedConfig } from "@/types";
import { linearError, linearSecret, linearViewerRequest, parseLinearViewer } from "@/lib/linear";
import { linearKeyChanged } from "@/lib/useLinearKey";
import { useSecretStore } from "@/lib/useSecretStore";
import { SecretStoreRow } from "./SecretStoreRow";
import { jiraSecret, sentrySecret, type JiraConfig, type SentryConfig } from "@/lib/monitor";
import { Segmented } from "@/components/ui/segmented";
import { SettingRow, Card, Query } from "./ui";
import { Marketplaces } from "./integrations/Marketplaces";
import { Plugins } from "./integrations/Plugins";
import { Mcp } from "./integrations/Mcp";
import { Api } from "./integrations/Api";
import { Phone } from "./integrations/Phone";
import { PhoneWeb } from "./integrations/PhoneWeb";
import { Extensions } from "./integrations/Extensions";

type AuthHost = { host: string; user: string | null; error: string | null };
type ToolStatus = { installed: boolean; signedIn: boolean; detail: string; hosts?: AuthHost[] };

/** One line per host: who is signed in, or why not. Falls back to the raw output when it could not be read. */
function authSummary(tool: string, s: ToolStatus | null): ReactNode {
  if (!s) return tr("Đang kiểm tra…");
  if (!s.installed) return tr("Chưa cài {tool}.", { tool });
  if (!s.hosts?.length) return s.detail || tr("Chưa đăng nhập.");
  return (
    <ul className="flex flex-col gap-0.5">
      {s.hosts.map((h) => (
        <li key={h.host} className="flex min-w-0 items-baseline gap-1.5" title={h.error ?? undefined}>
          <span className={cn("shrink-0", h.user ? "text-state-busy" : "text-state-waiting")} aria-hidden>
            {h.user ? "✓" : "✗"}
          </span>
          <span className="shrink-0 font-medium text-foreground">{h.host}</span>
          <span className="min-w-0 truncate">
            {h.user
              ? h.user
              : h.error === "no token"
                ? tr("chưa có token")
                : /\b401\b/.test(h.error ?? "")
                  ? tr("token sai hoặc hết hạn (401)")
                  : (h.error ?? tr("chưa đăng nhập"))}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** A tracker's state beside its card title: connected, or not set up yet. Unknown (still reading) shows nothing. */
function TrackerState({ on, label }: { on: boolean | null; label?: string }) {
  if (on === null) return null;
  return (
    <Badge variant={on ? "busy" : "secondary"} size="sm" data-tracker-state={on ? "on" : "off"}>
      {label ?? (on ? tr("Đã kết nối") : tr("Chưa cấu hình"))}
    </Badge>
  );
}

/** Trackers that are only announced for now (PLAN §13.1): no connect step, no token, no API call. */
const SOON: [string, string][] = [
  ["Bitbucket", "Pull request và pipeline của Bitbucket cho monitor."],
  ["Datadog", "Cảnh báo và lỗi của Datadog thành sự kiện monitor."],
  ["Slack", "Tin nhắc tới bạn trong các kênh đã chọn."],
];

/** The Linear API key (a personal key from Linear › Settings › API): it goes straight to the key store and is tried with one `viewer` call. */
/** `locked`: the key store is unavailable, so "not saved" is not known; the key is read again when it opens. */
function LinearSettings({ locked }: { locked: boolean }) {
  const [key, setKey] = useState("");
  const [saved, setSaved] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    invoke<boolean>("secret_exists", { name: linearSecret }).then(setSaved, () => setSaved(false));
  }, [locked]);
  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      if (key.trim()) {
        await invoke("secret_set", { name: linearSecret, value: key.trim() });
        tokenChanged(linearSecret);
        setKey("");
        setSaved(true);
        linearKeyChanged();
      }
      const req = linearViewerRequest();
      const out = await invoke<{ code: number | null; stdout: string }>("monitor_exec", { cwd: null, ...req, timeoutSecs: 20 });
      const name = out.code === 0 ? parseLinearViewer(out.stdout) : null;
      setMessage(
        name
          ? { ok: true, text: tr("Kết nối được, đăng nhập là {name}.", { name }) }
          : { ok: false, text: tr("Linear từ chối: {detail}", { detail: linearError(out.stdout) ?? (out.stdout.slice(0, 200) || `exit ${out.code}`) }) },
      );
    } catch (e) {
      setMessage({ ok: false, text: String(e) });
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    try {
      await invoke("secret_delete", { name: linearSecret });
      setSaved(false);
      setMessage(null);
      linearKeyChanged();
    } catch (e) {
      setMessage({ ok: false, text: String(e) });
    }
  }
  return (
    <Card title="Linear" status={<TrackerState on={locked ? null : saved} />}>
      <SettingRow
        htmlFor="set-linear-key"
        title="API key"
        description={
          saved
            ? tr("Đã lưu. Nhập key mới để thay.")
            : tr(
                "Tạo ở Linear › Settings › Account › Security & access › Personal API keys. ikeTerm lưu nó ở nơi ghi trong mục Nơi lưu token, nơi tác tử chạy trong sandbox không đọc được, và không hiện lại key.",
              )
        }
        keywords="linear api key token kho khóa keychain"
      >
        <Input
          id="set-linear-key"
          type="password"
          autoComplete="off"
          className="w-72"
          value={key}
          placeholder={saved ? "••••••••" : "lin_api_…"}
          onChange={(e) => setKey(e.target.value)}
        />
      </SettingRow>
      <SettingRow
        title={tr("Lưu và thử kết nối")}
        description={message?.text ?? tr("Gọi viewer để kiểm tra key. Chỉ đọc issue giao cho bạn.")}
        keywords="linear test"
      >
        <div className="flex gap-2">
          {saved && (
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void remove()}>
              {tr("Xóa key")}
            </Button>
          )}
          <Button type="button" size="sm" disabled={busy || (!key.trim() && !saved)} onClick={() => void save()}>
            {busy ? <LoaderCircle className="animate-spin" /> : message?.ok ? <Check /> : null}
            {tr("Lưu")}
          </Button>
        </div>
      </SettingRow>
    </Card>
  );
}

/** Jira site and token for monitors, and whether glab and gh are signed in. The token goes straight to the key store. */
export function Integrations({
  config,
  onSaved,
  statusWrites,
  onStatusWrites,
}: {
  config: LoadedConfig;
  onSaved: (config: LoadedConfig) => void;
  statusWrites: boolean;
  onStatusWrites: (on: boolean) => void;
}) {
  const query = useContext(Query);
  const secrets = useSecretStore();
  const locked = secrets.state?.kind === "unavailable";
  const [tab, setTab] = useState<"tracker" | "plugin" | "marketplace" | "mcp" | "extension" | "api" | "phone">("tracker");
  const [jira, setJira] = useState<JiraConfig>(config.jira ?? { host: "", flavor: "cloud", email: "" });
  const [token, setToken] = useState("");
  const [saved, setSaved] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [tools, setTools] = useState<Record<string, ToolStatus | null>>({ glab: null, gh: null });
  const host = jira.host
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  useEffect(() => {
    for (const t of ["glab", "gh"])
      invoke<ToolStatus>("tool_status", { tool: t }).then(
        (s) => setTools((x) => ({ ...x, [t]: s })),
        () => {},
      );
  }, []);
  useEffect(() => {
    if (config.jira?.host) invoke<boolean>("secret_exists", { name: jiraSecret(config.jira.host) }).then(setSaved, () => setSaved(false));
  }, [locked]);
  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      const next = { host, flavor: jira.flavor, email: jira.email.trim() };
      if (token) {
        const value = jira.flavor === "cloud" ? `Basic ${btoa(`${next.email}:${token.trim()}`)}` : `Bearer ${token.trim()}`;
        await invoke("secret_set", { name: jiraSecret(host), value });
        tokenChanged(jiraSecret(host));
        setToken("");
        setSaved(true);
      }
      onSaved(await invoke<LoadedConfig>("save_config", { patch: { jira: next } }));
      const out = await invoke<{ code: number | null; stdout: string }>("monitor_exec", {
        cwd: null,
        argv: ["curl", "-K", "-"],
        stdin: `url = "https://${host}/rest/api/${next.flavor === "cloud" ? 3 : 2}/myself"\nheader = "Authorization: {{secret}}"\nsilent\nfail-with-body\nmax-time = 15\n`,
        secret: jiraSecret(host),
        timeoutSecs: 20,
      });
      const me = out.code === 0 ? (JSON.parse(out.stdout) as { displayName?: string }) : null;
      setMessage(
        me
          ? { ok: true, text: tr("Kết nối được, đăng nhập là {name}.", { name: me.displayName ?? "?" }) }
          : { ok: false, text: tr("Jira từ chối: {detail}", { detail: out.stdout.slice(0, 200) || `exit ${out.code}` }) },
      );
    } catch (e) {
      setMessage({ ok: false, text: String(e) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {!query && (
        <Segmented
          label={tr("Thẻ tích hợp")}
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            ["tracker", "Tracker"],
            ["plugin", "Plugin"],
            ["marketplace", "Marketplace"],
            ["mcp", "MCP"],
            ["extension", tr("Phần mở rộng")],
            ["api", "API"],
            ["phone", tr("Điện thoại")],
          ]}
        />
      )}
      {/* While settings are searched every tab is drawn, so its rows can match. */}
      {(query || tab === "plugin") && <Plugins />}
      {(query || tab === "marketplace") && <Marketplaces />}
      {(query || tab === "mcp") && <Mcp />}
      {(query || tab === "extension") && <Extensions />}
      {(query || tab === "api") && <Api />}
      {(query || tab === "phone") && (
        <>
          <Phone />
          <PhoneWeb />
        </>
      )}
      {(query || tab === "tracker") && (
        <>
          <Card title={tr("Nơi lưu token")}>
            <SecretStoreRow store={secrets} />
          </Card>
          <Card title="Jira" status={<TrackerState on={!config.jira?.host ? false : locked ? null : saved} />}>
            <SettingRow
              title={tr("Loại")}
              description={tr("Jira Cloud dùng email và API token. Jira Server hoặc Data Center dùng Personal Access Token.")}
              keywords="jira cloud server"
            >
              <div role="radiogroup" aria-label={tr("Loại Jira")} className="flex gap-2">
                {(["cloud", "server"] as const).map((f) => (
                  <Button
                    key={f}
                    type="button"
                    role="radio"
                    aria-checked={jira.flavor === f}
                    variant="outline"
                    size="sm"
                    onClick={() => setJira({ ...jira, flavor: f })}
                  >
                    {f === "cloud" ? "Cloud" : "Server / Data Center"}
                  </Button>
                ))}
              </div>
            </SettingRow>
            <SettingRow htmlFor="set-jira-host" title="Host" description={tr("Ví dụ ten-cong-ty.atlassian.net hoặc jira.cong-ty.vn.")} keywords="jira host url">
              <Input
                id="set-jira-host"
                className="w-72"
                value={jira.host}
                placeholder="example.atlassian.net"
                onChange={(e) => setJira({ ...jira, host: e.target.value })}
              />
            </SettingRow>
            {jira.flavor === "cloud" && (
              <SettingRow htmlFor="set-jira-email" title="Email" description={tr("Email của tài khoản Atlassian.")} keywords="jira email">
                <Input id="set-jira-email" className="w-72" value={jira.email} onChange={(e) => setJira({ ...jira, email: e.target.value })} />
              </SettingRow>
            )}
            <SettingRow
              htmlFor="set-jira-token"
              title="Token"
              description={
                saved
                  ? tr("Đã lưu. Nhập token mới để thay.")
                  : tr("Lưu ở nơi ghi trong mục Nơi lưu token, nơi tác tử chạy trong sandbox không đọc được. ikeTerm không hiện lại token.")
              }
              keywords="jira token api pat kho khóa keychain"
            >
              <Input
                id="set-jira-token"
                type="password"
                autoComplete="off"
                className="w-72"
                value={token}
                placeholder={saved ? "••••••••" : ""}
                onChange={(e) => setToken(e.target.value)}
              />
            </SettingRow>
            <SettingRow title={tr("Lưu và thử kết nối")} description={message?.text ?? tr("Gọi /myself để kiểm tra host và token.")} keywords="jira test">
              <Button type="button" size="sm" disabled={busy || !host || (jira.flavor === "cloud" && !jira.email.trim()) || (!token && !saved)} onClick={save}>
                {busy ? <LoaderCircle className="animate-spin" /> : message?.ok ? <Check /> : null}
                {tr("Lưu")}
              </Button>
            </SettingRow>
          </Card>
          <LinearSettings locked={locked} />
          <SentrySettings config={config} onSaved={onSaved} locked={locked} />
          <GitLabSettings status={tools.glab} onStatus={(s) => setTools((x) => ({ ...x, glab: s }))} />
          <Card title={tr("Ghi lên tracker")}>
            <SettingRow
              title={tr("Cho ikeTerm đặt trạng thái ticket")}
              description={tr(
                'Khi bạn kéo một thẻ sang cột có "đặt trạng thái", ikeTerm hỏi rồi đặt trạng thái đó trên Jira, hoặc đóng hoặc mở lại issue GitHub, GitLab. Tắt thì cột chỉ đổi chỗ trong ikeTerm. Cần token có quyền ghi.',
              )}
              keywords="tracker status write jira close reopen"
            >
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={statusWrites} onCheckedChange={(v) => onStatusWrites(v === true)} aria-label={tr("Cho ikeTerm đặt trạng thái ticket")} />
                {statusWrites ? tr("Bật") : tr("Tắt")}
              </label>
            </SettingRow>
          </Card>
          <Card title="GitHub" status={<TrackerState on={tools.gh ? tools.gh.signedIn : null} label={tools.gh?.signedIn ? tr("Đã đăng nhập") : undefined} />}>
            {(["gh"] as const).map((t) => {
              const s = tools[t];
              return (
                <SettingRow key={t} title="GitHub (gh)" description={authSummary(t, s)} keywords={`${t} gitlab github auth`}>
                  <span className={cn("text-sm font-medium", s?.signedIn ? "text-state-busy" : "text-state-waiting")}>
                    {!s ? "…" : s.signedIn ? tr("Đã đăng nhập") : tr("Chạy {command} trong một tab", { command: `${t} auth login` })}
                  </span>
                </SettingRow>
              );
            })}
          </Card>
          <Card title={tr("Sắp có")}>
            {SOON.map(([name, what]) => (
              <SettingRow key={name} title={name} description={tr(what)} keywords={`${name.toLowerCase()} tracker soon`}>
                <Badge variant="outline" size="sm">
                  {tr("Sắp có")}
                </Badge>
              </SettingRow>
            ))}
          </Card>
        </>
      )}
    </>
  );
}

/**
 * Signs glab in to a GitLab host with a personal access token, like `glab auth login --stdin`. glab keeps the token
 * in its own config, so monitors that run `glab api` use it; ikeTerm does not store it.
 */
function GitLabSettings({ status, onStatus }: { status: ToolStatus | null; onStatus: (s: ToolStatus) => void }) {
  const [host, setHost] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const clean = host
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  async function connect() {
    setBusy(true);
    setMessage(null);
    try {
      const login = await invoke<{ code: number | null; stdout: string; stderr: string }>("monitor_exec", {
        cwd: null,
        argv: ["glab", "auth", "login", "--hostname", clean, "--stdin"],
        stdin: token.trim(),
        secret: null,
        timeoutSecs: 30,
      });
      if (login.code !== 0) {
        setMessage({ ok: false, text: tr("glab từ chối: {detail}", { detail: (login.stderr || login.stdout).trim().slice(0, 300) || `exit ${login.code}` }) });
        return;
      }
      setToken("");
      const me = await invoke<{ code: number | null; stdout: string }>("monitor_exec", {
        cwd: null,
        argv: ["glab", "api", "--hostname", clean, "user"],
        stdin: null,
        secret: null,
        timeoutSecs: 20,
      });
      const user = me.code === 0 ? (JSON.parse(me.stdout) as { username?: string }) : null;
      setMessage(
        user
          ? { ok: true, text: tr("Kết nối được {host}, đăng nhập là {name}.", { host: clean, name: user.username ?? "?" }) }
          : { ok: false, text: tr("Đã lưu token nhưng {host} chưa trả về user. Kiểm tra quyền read_api của token.", { host: clean }) },
      );
      onStatus(await invoke<ToolStatus>("tool_status", { tool: "glab" }));
    } catch (e) {
      setMessage({ ok: false, text: String(e) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title="GitLab" status={<TrackerState on={status ? status.signedIn : null} label={status?.signedIn ? tr("Đã đăng nhập") : undefined} />}>
      <SettingRow title={tr("Trạng thái")} description={authSummary("glab", status)} keywords="glab gitlab auth status">
        <span className={cn("text-sm font-medium", status?.signedIn ? "text-state-busy" : "text-state-waiting")}>
          {!status ? "…" : status.signedIn ? tr("Đã đăng nhập") : tr("Chưa đăng nhập")}
        </span>
      </SettingRow>
      <SettingRow htmlFor="set-gitlab-host" title="Host" description={tr("Ví dụ gitlab.com hoặc gitlab.company.com.")} keywords="gitlab host">
        <Input id="set-gitlab-host" className="w-72" value={host} placeholder="gitlab.com" onChange={(e) => setHost(e.target.value)} />
      </SettingRow>
      <SettingRow
        htmlFor="set-gitlab-token"
        title="Personal Access Token"
        description={tr("Cần quyền api và write_repository. glab giữ token, ikeTerm không lưu và không hiện lại.")}
        keywords="gitlab token pat"
      >
        <Input id="set-gitlab-token" type="password" autoComplete="off" className="w-72" value={token} onChange={(e) => setToken(e.target.value)} />
      </SettingRow>
      <SettingRow
        title={tr("Kết nối")}
        description={message?.text ?? tr("Chạy glab auth login cho host này rồi gọi /user để kiểm tra.")}
        keywords="gitlab connect test"
      >
        <Button type="button" size="sm" disabled={busy || !clean || !token.trim() || !status?.installed} onClick={connect}>
          {busy ? <LoaderCircle className="animate-spin" /> : message?.ok ? <Check /> : null}
          {tr("Kết nối")}
        </Button>
      </SettingRow>
    </Card>
  );
}

/** Sentry server, organization and auth token for error monitors. The token goes straight to the key store. */
function SentrySettings({ config, onSaved, locked }: { config: LoadedConfig; onSaved: (config: LoadedConfig) => void; locked: boolean }) {
  const [sentry, setSentry] = useState<SentryConfig>(config.sentry ?? { host: "sentry.io", org: "" });
  const [token, setToken] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const host = sentry.host
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  useEffect(() => {
    if (config.sentry?.host) invoke<boolean>("secret_exists", { name: sentrySecret(config.sentry.host) }).then(setSaved, () => {});
  }, [locked]);
  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      const next = { host, org: sentry.org.trim() };
      if (token) {
        await invoke("secret_set", { name: sentrySecret(host), value: `Bearer ${token.trim()}` });
        tokenChanged(sentrySecret(host));
        setToken("");
        setSaved(true);
      }
      onSaved(await invoke<LoadedConfig>("save_config", { patch: { sentry: next } }));
      const out = await invoke<{ code: number | null; stdout: string }>("monitor_exec", {
        cwd: null,
        argv: ["curl", "-K", "-"],
        stdin: `url = "https://${host}/api/0/organizations/${encodeURIComponent(next.org)}/"\nheader = "Authorization: {{secret}}"\nsilent\nfail-with-body\nmax-time = 15\n`,
        secret: sentrySecret(host),
        timeoutSecs: 20,
      });
      const org = out.code === 0 ? (JSON.parse(out.stdout) as { name?: string }) : null;
      setMessage(
        org
          ? { ok: true, text: tr("Kết nối được tổ chức {name}.", { name: org.name ?? next.org }) }
          : { ok: false, text: tr("Sentry từ chối: {detail}", { detail: out.stdout.slice(0, 200) || `exit ${out.code}` }) },
      );
    } catch (e) {
      setMessage({ ok: false, text: String(e) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title="Sentry" status={<TrackerState on={locked ? null : saved && !!config.sentry?.org} />}>
      <SettingRow htmlFor="set-sentry-host" title="Host" description={tr("sentry.io hoặc server Sentry tự host.")} keywords="sentry host">
        <Input id="set-sentry-host" className="w-72" value={sentry.host} onChange={(e) => setSentry({ ...sentry, host: e.target.value })} />
      </SettingRow>
      <SettingRow htmlFor="set-sentry-org" title={tr("Tổ chức")} description={tr("Slug của tổ chức, trong URL Sentry.")} keywords="sentry org organization">
        <Input id="set-sentry-org" className="w-72" value={sentry.org} onChange={(e) => setSentry({ ...sentry, org: e.target.value })} />
      </SettingRow>
      <SettingRow
        htmlFor="set-sentry-token"
        title="Token"
        description={saved ? tr("Đã lưu. Nhập token mới để thay.") : tr("Auth token có quyền event:read và org:read.")}
        keywords="sentry token"
      >
        <Input
          id="set-sentry-token"
          type="password"
          autoComplete="off"
          className="w-72"
          value={token}
          placeholder={saved ? "••••••••" : ""}
          onChange={(e) => setToken(e.target.value)}
        />
      </SettingRow>
      <SettingRow title={tr("Lưu và thử kết nối")} description={message?.text ?? tr("Đọc thông tin tổ chức để kiểm tra host và token.")} keywords="sentry test">
        <Button type="button" size="sm" disabled={busy || !host || !sentry.org.trim() || (!token && !saved)} onClick={save}>
          {busy ? <LoaderCircle className="animate-spin" /> : message?.ok ? <Check /> : null}
          {tr("Lưu")}
        </Button>
      </SettingRow>
    </Card>
  );
}

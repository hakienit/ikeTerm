import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { open } from "@tauri-apps/plugin-dialog";
import { confirmDialog } from "@/components/ConfirmHost";
import {
  ArrowLeft,
  ArrowUp,
  Bell,
  Bot,
  Boxes,
  ChartColumn,
  Check,
  FolderGit2,
  FolderOpen,
  Info,
  Keyboard,
  LoaderCircle,
  MessageSquareText,
  Minus,
  Palette,
  Plug,
  Plus,
  Search,
  SquareTerminal,
  TerminalSquare,
  Trash2,
  Users,
  type LucideIcon,
} from "lucide-react";
import { basename } from "@/components/Sidebar";
import { OfficeAssets } from "@/components/OfficeAssets";
import { UsagePanel } from "@/components/UsageView";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { joinArgs, splitArgs } from "@/lib/args";
import { LANGS, setLang, tr, useLang } from "@/lib/i18n";
import { BACKDROP_IMAGES, BACKDROP_VIDEOS, applyBackdrop } from "@/lib/backdrop";
import { applyDockIcon } from "@/lib/logo";
import { notifyDone, notifyOn, setNotifyOn, type NotifyKind } from "@/lib/notify";
import { OFFICE_MODE_KEY } from "@/lib/officeMode";
import { DEFAULT_FONT_SIZE, TERMINAL_FONTS, fontSize, setTerminalFont, terminalFontId, terminals, zoomFont } from "@/lib/terminals";
import {
  ANSI_COLORS,
  APP_FONTS,
  CUSTOM_COLORS,
  CUSTOM_THEME,
  DEFAULT_THEME,
  THEMES,
  applyTheme,
  currentThemeId,
  customTheme,
  setCustomTheme,
  userTheme,
  type Custom,
  type CustomColor,
} from "@/lib/themes";
import { cn } from "@/lib/utils";
import type { ClaudeAccount, LoadedConfig, RepoScripts } from "@/types";
import { jiraSecret, sentrySecret, type JiraConfig, type SentryConfig } from "@/lib/monitor";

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
import { autoRenameOn, primarySyncOn, setAutoRename, setPrimarySync } from "@/lib/workspaceName";
import { toast } from "@/lib/toast";
type DeviceProfile = { id: string; email: string | null; imported: boolean };

type Props = {
  /** The config as last loaded. The form starts from it each time the page opens. */
  config: LoadedConfig;
  /** The repo selected in the sidebar, whose guessed commands are shown. */
  repo: string | null;
  onSaved: (config: LoadedConfig) => void;
  onClose: () => void;
  /** Opens a tab that signs a new account in, with that account's config dir. */
  onSignIn: (configDir: string) => void;
  /** Makes claude tabs run with this account (null: the system one) and restarts the open ones. */
  onSwitchAccount: (configDir: string | null, name: string) => void;
  /** The section to open on. Usage opens from the top bar and from ⌘⇧U. */
  initialSection?: Section;
};

type ListRow = { name: string; text: string };
export type Section =
  | "appearance"
  | "terminal"
  | "notifications"
  | "shortcuts"
  | "agent"
  | "accounts"
  | "usage"
  | "worktree"
  | "presets"
  | "snippets"
  | "integrations"
  | "assets"
  | "about";

const GROUPS: { label: string; sections: { id: Section; label: string; icon: LucideIcon; description: string }[] }[] = [
  {
    label: "Chung",
    sections: [
      { id: "appearance", label: "Giao diện", icon: Palette, description: "Chọn ngôn ngữ và bảng màu. Áp dụng ngay và được nhớ cho lần mở sau." },
      { id: "terminal", label: "Terminal", icon: SquareTerminal, description: "Cách terminal hiển thị. Áp dụng ngay cho mọi tab." },
      { id: "notifications", label: "Thông báo", icon: Bell, description: "Thông báo hệ thống khi agent cần bạn lúc cửa sổ không được chọn." },
      { id: "shortcuts", label: "Phím tắt", icon: Keyboard, description: "Phím tắt của ikeTerm. Trên Windows, ⌘ là Ctrl+Shift." },
    ],
  },
  {
    label: "Agent và worktree",
    sections: [
      { id: "agent", label: "Agent", icon: Bot, description: "Cách ikeTerm chạy và theo dõi tab Claude Code." },
      { id: "accounts", label: "Tài khoản", icon: Users, description: "Tài khoản Claude mà tab claude dùng." },
      {
        id: "usage",
        label: "Usage",
        icon: ChartColumn,
        description: "Token đã dùng, không phải tiền. Không có số quota còn lại. Ước lượng từ transcript của Claude Code.",
      },
      { id: "worktree", label: "Worktree", icon: FolderGit2, description: "Nơi tạo worktree mới và lệnh chạy cho nó." },
      { id: "presets", label: "Preset", icon: TerminalSquare, description: "Loại tab trong menu +. Dấu nháy giữ khoảng trắng trong một tham số." },
      { id: "snippets", label: "Prompt đã lưu", icon: MessageSquareText, description: "Prompt mở bằng Cmd+Shift+P, dán vào tab đang chọn." },
    ],
  },
  {
    label: "Monitor",
    sections: [
      {
        id: "integrations",
        label: "Tích hợp",
        icon: Plug,
        description:
          "Jira, Sentry, GitLab và GitHub mà monitor đọc. Token nằm trong Keychain (macOS) hoặc Credential Manager (Windows), không nằm trong config.json.",
      },
    ],
  },
  {
    label: "Khác",
    sections: [
      {
        id: "assets",
        label: "Asset Office",
        icon: Boxes,
        description: "Nhân vật, hoạt cảnh, vật liệu và nội thất mà Office view vẽ, kèm nguồn và giấy phép.",
      },
      { id: "about", label: "Giới thiệu", icon: Info, description: "Phiên bản và nơi ikeTerm lưu dữ liệu." },
    ],
  },
];
const SECTIONS = GROUPS.flatMap((g) => g.sections);

const isMac = navigator.platform.startsWith("Mac");
/** `key` with the app modifier: ⌘ on macOS, Ctrl+Shift on Windows (see the key handler in App.tsx). */
const mod = (key: string, shift = false) => (isMac ? `⌘${shift ? "⇧" : ""}${key}` : `Ctrl⇧${key}`);

// ponytail: a copy of the key handler in App.tsx, so a new shortcut must be added in both. Derive both from one table if they drift.
const SHORTCUTS: { group: string; items: [string, string][] }[] = [
  {
    group: "Tab",
    items: [
      ["Mở tab mới (Quick Launch)", mod("T")],
      ["Đóng tab", mod("W")],
      ["Tới tab thứ 1–9", mod("1…9")],
      ["Workspace mới (worktree)", mod("N")],
      ["Chia pane với một shell", mod("D")],
      ["Pane mới: chọn repo, worktree, loại tab", mod("D", true)],
      ["Tìm trong terminal", mod("F")],
    ],
  },
  {
    group: "Điều hướng",
    items: [
      ["Chuyển nhanh", mod("J")],
      ["Tab đang chờ bạn kế tiếp", mod("N", true)],
      ["Tab vừa nhận prompt từ fan-out", mod("B", true)],
      ["Thu hoặc mở sidebar", mod("B")],
    ],
  },
  {
    group: "Công cụ",
    items: [
      ["Panel Thay đổi", mod("G", true)],
      ["ikePreview", mod("V", true)],
      ["Prompt đã lưu", mod("P", true)],
      ["Hỏi Claude", mod("A", true)],
      ["Usage", mod("U", true)],
      ["Cài đặt", mod(",")],
      ["Tải lại giao diện", mod("R")],
    ],
  },
  {
    group: "Cỡ chữ",
    items: [
      ["Tăng cỡ chữ", isMac ? "⌘+" : "Ctrl+"],
      ["Giảm cỡ chữ", isMac ? "⌘−" : "Ctrl−"],
      ["Cỡ mặc định", isMac ? "⌘0" : "Ctrl0"],
    ],
  },
];

/** Moves item `i` one place up. */
const up = <T,>(list: T[], i: number) => (i === 0 ? list : [...list.slice(0, i - 1), list[i], list[i - 1], ...list.slice(i + 1)]);

/** Why the form cannot be saved, or null. */
/** `KEY=VALUE` lines as a map. Empty lines and lines starting with `#` are skipped. A bad line gives its 1-based number. */
export function parseEnv(text: string): { env: Record<string, string>; bad: number | null } {
  const env: Record<string, string> = {};
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    const key = eq > 0 ? line.slice(0, eq).trim() : "";
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return { env, bad: i + 1 };
    env[key] = line.slice(eq + 1);
  }
  return { env, bad: null };
}

function problem(presets: ListRow[], snippets: ListRow[], maxBusy: string, envText: string): string | null {
  if (presets.length === 0) return tr("Cần ít nhất một preset.");
  const names = presets.map((p) => p.name.trim());
  if (names.some((n) => n === "")) return tr("Mỗi preset cần một tên.");
  if (new Set(names).size !== names.length) return tr("Tên preset không được trùng.");
  if (snippets.some((s) => s.name.trim() === "" || s.text.trim() === "")) return tr("Mỗi prompt đã lưu cần tên và nội dung.");
  if (!/^\d+$/.test(maxBusy.trim())) return tr("Ngưỡng agent phải là số nguyên không âm.");
  const { env, bad } = parseEnv(envText);
  if (bad !== null) return tr("Dòng {n} của biến môi trường không có dạng KEY=VALUE với tên biến hợp lệ.", { n: bad });
  // ikeTerm reads sessions and transcripts from ~/.claude; this variable would move them.
  if ("CLAUDE_CONFIG_DIR" in env) return tr("CLAUDE_CONFIG_DIR chưa được hỗ trợ: ikeTerm theo dõi agent qua ~/.claude.");
  return null;
}

/** The config.json values the form edits, from a loaded config. */
function initial(config: LoadedConfig) {
  return {
    // A preset's command is edited as one line; an empty line opens the default shell.
    presets: config.presets.map((p) => ({ name: p.name, text: joinArgs(p.command) })),
    snippets: config.snippets.map((s) => ({ name: s.name, text: s.text })),
    worktreeRoot: config.worktreeRoot ?? "",
    postCreate: config.worktreePostCreate,
    compare: config.compareCommand,
    maxBusy: String(config.maxBusyAgents),
    fullscreen: config.claudeFullscreen,
    claudeArgs: joinArgs(config.claudeArgs),
    claudeEnv: Object.entries(config.claudeEnv)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n"),
  };
}

/** The search text; a row that does not match it is not drawn. */
const Query = createContext("");
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").toLowerCase();

/**
 * One setting: title and description on the left, the control on the right, or under them when `stacked`.
 * `htmlFor` ties the title to a single control so it names it.
 */
function SettingRow({
  title,
  description,
  htmlFor,
  keywords = "",
  stacked,
  children,
}: {
  title: string;
  description?: ReactNode;
  htmlFor?: string;
  keywords?: string;
  stacked?: boolean;
  children: ReactNode;
}) {
  const query = useContext(Query);
  if (query && !fold(`${title} ${typeof description === "string" ? description : ""} ${keywords}`).includes(fold(query))) return null;
  const Title = htmlFor ? "label" : "span";
  return (
    <div data-setting-row className={cn("flex gap-x-6 gap-y-3 px-4 py-3.5", stacked ? "flex-col" : "items-center justify-between")}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <Title htmlFor={htmlFor} className="text-sm font-medium">
          {title}
        </Title>
        {description && <div className="text-xs leading-relaxed text-muted-foreground">{description}</div>}
      </div>
      <div className={cn("min-w-0", !stacked && "shrink-0")}>{children}</div>
    </div>
  );
}

/** A group of rows in one bordered box. Hidden when search leaves it empty. */
function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 [&:not(:has([data-setting-row]))]:hidden">
      {title && <h3 className="px-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</h3>}
      <div className="divide-y rounded-xl border bg-card">{children}</div>
    </div>
  );
}

/**
 * Settings as a page over the whole window: a searchable list of sections on the left, rows of settings on the right.
 * Appearance, Terminal, Notifications and the Office slider are per-machine preferences that apply at once.
 * The rest edits config.json; a save bar shows while there are unsaved changes. Keys the form does not show stay as they are.
 */
export function SettingsPage({ config, repo, onSaved, onClose, onSignIn, onSwitchAccount, initialSection = "appearance" }: Props) {
  const [section, setSection] = useState<Section>(initialSection);
  const [query, setQuery] = useState("");
  const [saved, setSaved] = useState(() => initial(config));
  const [form, setForm] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const invalid = problem(form.presets, form.snippets, form.maxBusy, form.claudeEnv);
  const searching = query.trim() !== "";

  // What an empty command falls back to, shown for the current repo.
  const [scripts, setScripts] = useState<RepoScripts | null>(null);
  useEffect(() => {
    if (repo) void invoke<RepoScripts>("repo_scripts", { path: repo }).then(setScripts, () => setScripts(null));
  }, [repo]);
  const guessNote = (command: string | null | undefined) =>
    [tr("Để trống để tự nhận theo repo."), repo && tr("Repo {name}: {command}", { name: basename(repo), command: command ?? tr("chưa nhận ra lệnh") })]
      .filter(Boolean)
      .join(" ");

  // Preferences that apply at once, outside config.json.
  const [size, setSize] = useState(fontSize);
  const zoom = (delta: number) => {
    zoomFont(delta);
    setSize(fontSize());
  };
  const [termFont, setTermFont] = useState(terminalFontId);
  const [notify, setNotify] = useState(() => ({ done: notifyOn("done"), waiting: notifyOn("waiting") }));
  const toggleNotify = (kind: NotifyKind, on: boolean) => {
    setNotifyOn(kind, on);
    setNotify((n) => ({ ...n, [kind]: on }));
  };
  const [officeTime, setOfficeTime] = useState(() => localStorage.getItem(OFFICE_MODE_KEY) !== "3d");
  const [testSent, setTestSent] = useState(false);

  const [accounts, setAccounts] = useState<ClaudeAccount[] | null>(null);
  const [autoRename, setAutoRenameState] = useState(autoRenameOn);
  const [primarySync, setPrimarySyncState] = useState(primarySyncOn);
  const [adding, setAdding] = useState(false);
  async function addAccount() {
    setAdding(true);
    try {
      onSignIn(await invoke<string>("account_add"));
    } catch (e) {
      setError(String(e));
    } finally {
      setAdding(false);
    }
  }
  useEffect(() => {
    invoke<ClaudeAccount[]>("claude_accounts").then(setAccounts, () => setAccounts([]));
    invoke<DeviceProfile[]>("device_profiles").then(setDevice, () => setDevice([]));
  }, []);
  const [device, setDevice] = useState<DeviceProfile[]>([]);
  const [importing, setImporting] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  /** Copies a profile found on this device and its token into ikeTerm once; the original stays as it is. */
  async function importFromDevice(p: DeviceProfile) {
    const ok = await confirmDialog(
      tr(
        "Chép tài khoản {name} vào ikeTerm, kèm token trong Keychain?\nApp đang dùng tài khoản này phải đã thoát hẳn. Sau khi chép, đừng dùng tài khoản này ở app đó nữa: hai bên làm mới cùng một token sẽ làm một bên bị đăng xuất.",
        { name: p.email ?? p.id },
      ),
      { title: tr("Nhập vào ikeTerm"), kind: "warning", okLabel: tr("Nhập"), cancelLabel: tr("Hủy") },
    ).catch(() => false);
    if (!ok) return;
    setImporting(p.id);
    setImportError(null);
    try {
      await invoke<string>("device_import", { id: p.id });
      setDevice((list) => list.map((x) => (x.id === p.id ? { ...x, imported: true } : x)));
      setAccounts(await invoke<ClaudeAccount[]>("claude_accounts"));
    } catch (e) {
      setImportError(String(e));
    } finally {
      setImporting(null);
    }
  }

  const [version, setVersion] = useState<string | null>(null);
  const [claude, setClaude] = useState<{ version: string; tested: boolean } | null | undefined>(undefined);
  const readClaude = () => invoke<{ version: string; tested: boolean } | null>("claude_version").then(setClaude, () => setClaude(null));
  const detect = () => {
    setClaude(undefined);
    void readClaude();
  };
  useEffect(() => {
    getVersion().then(setVersion, () => setVersion(null));
    void readClaude();
  }, []);

  // Esc leaves the page, unless an open menu or dialog took it first.
  const leaveRef = useRef(leave);
  useEffect(() => {
    leaveRef.current = leave;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        void leaveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function browse() {
    const picked = await open({ directory: true, multiple: false, defaultPath: form.worktreeRoot || undefined }).catch(() => null);
    if (typeof picked === "string") set({ worktreeRoot: picked });
  }

  async function save() {
    if (invalid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await invoke<LoadedConfig>("save_config", {
        patch: {
          presets: form.presets.map((p) => ({ name: p.name.trim(), command: splitArgs(p.text) })),
          snippets: form.snippets.map((s) => ({ name: s.name.trim(), text: s.text })),
          worktreeRoot: form.worktreeRoot.trim() || null,
          worktreePostCreate: form.postCreate.trim(),
          compareCommand: form.compare.trim(),
          maxBusyAgents: Number(form.maxBusy.trim()),
          claudeFullscreen: form.fullscreen,
          claudeArgs: splitArgs(form.claudeArgs),
          claudeEnv: parseEnv(form.claudeEnv).env,
        },
      });
      onSaved(next);
      const fresh = initial(next);
      setSaved(fresh);
      setForm(fresh);
      toast.success(tr("Đã lưu cài đặt."));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    if (busy) return;
    if (dirty && !(await confirmDialog(tr("Bỏ các thay đổi chưa lưu?"), { title: tr("Cài đặt"), kind: "warning" }))) return;
    onClose();
  }

  const listRows = (list: ListRow[], update: (next: ListRow[]) => void, kind: "preset" | "snippet") =>
    list.map((row, i) => {
      const patch = (p: Partial<ListRow>) => update(list.map((r, j) => (j === i ? { ...r, ...p } : r)));
      const n = i + 1;
      return (
        <div key={i} className="flex items-start gap-2">
          <Input
            aria-label={tr("Tên {kind} {n}", { kind, n })}
            className="w-40 shrink-0"
            value={row.name}
            onChange={(e) => patch({ name: e.target.value })}
            placeholder={kind === "preset" ? "Claude" : "Review"}
          />
          {kind === "preset" ? (
            <Input
              aria-label={tr("Lệnh preset {n}", { n })}
              className="font-mono"
              value={row.text}
              onChange={(e) => patch({ text: e.target.value })}
              placeholder={tr("trống = shell mặc định")}
            />
          ) : (
            <Textarea aria-label={tr("Nội dung prompt {n}", { n })} rows={2} value={row.text} onChange={(e) => patch({ text: e.target.value })} />
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={tr("Đưa {kind} {n} lên", { kind, n })}
            disabled={i === 0}
            onClick={() => update(up(list, i))}
          >
            <ArrowUp />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={tr("Xóa {kind} {n}", { kind, n })}
            onClick={() => update(list.filter((_, j) => j !== i))}
          >
            <Trash2 />
          </Button>
        </div>
      );
    });

  const body: Record<Section, ReactNode> = {
    usage: <UsagePanel />,
    integrations: <Integrations config={config} onSaved={onSaved} />,
    appearance: (
      <Card>
        <SettingRow title={tr("Ngôn ngữ")} description={tr("Ngôn ngữ của app và thông báo.")} keywords="language tieng viet english">
          <div role="radiogroup" aria-label={tr("Ngôn ngữ")} className="flex gap-2">
            {LANGS.map((l) => (
              <LangButton key={l.id} id={l.id} label={l.label} />
            ))}
          </div>
        </SettingRow>
        <SettingRow
          title={tr("Chủ đề")}
          description={tr("Bảng màu cho app, mọi terminal và icon trên Dock.")}
          keywords="theme color mau custom tuy chinh font radius"
          stacked
        >
          <Themes />
        </SettingRow>
      </Card>
    ),
    terminal: (
      <Card>
        <SettingRow title={tr("Cỡ chữ")} description={tr("Cỡ chữ của mọi terminal. Cũng đổi được bằng phím tắt.")} keywords="font size zoom co chu">
          <div className="flex items-center gap-1">
            <Button type="button" variant="outline" size="icon-sm" aria-label={tr("Giảm cỡ chữ")} onClick={() => zoom(-1)}>
              <Minus />
            </Button>
            <span aria-label={tr("Cỡ chữ")} aria-live="polite" className="w-10 text-center text-sm tabular-nums">
              {size}
            </span>
            <Button type="button" variant="outline" size="icon-sm" aria-label={tr("Tăng cỡ chữ")} onClick={() => zoom(1)}>
              <Plus />
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={size === DEFAULT_FONT_SIZE} onClick={() => zoom(0)}>
              {tr("Cỡ mặc định")}
            </Button>
          </div>
        </SettingRow>
        <SettingRow title={tr("Font")} description={tr("Font của mọi terminal. Font chưa cài thì dùng font kế tiếp.")} keywords="font family phong chu" stacked>
          <div role="radiogroup" aria-label={tr("Font")} className="flex flex-wrap gap-2">
            {TERMINAL_FONTS.map((f) => (
              <Button
                key={f.id}
                type="button"
                role="radio"
                aria-checked={f.id === termFont}
                variant="outline"
                size="sm"
                style={{ fontFamily: `${f.family}, monospace` }}
                onClick={() => {
                  setTerminalFont(f.id);
                  setTermFont(f.id);
                }}
              >
                {f.label} · Việt
              </Button>
            ))}
          </div>
        </SettingRow>
      </Card>
    ),
    notifications: (
      <>
        <Card title={tr("Báo khi")}>
          <SettingRow
            htmlFor="set-notify-done"
            title={tr("Khi agent xong")}
            description={tr("Agent đang chạy chuyển sang rảnh.")}
            keywords="notification done idle"
          >
            <Switch id="set-notify-done" checked={notify.done} onCheckedChange={(on) => toggleNotify("done", on)} />
          </SettingRow>
          <SettingRow
            htmlFor="set-notify-waiting"
            title={tr("Khi agent cần bạn")}
            description={tr("Agent hỏi quyền hoặc hỏi lại bạn.")}
            keywords="notification waiting permission"
          >
            <Switch id="set-notify-waiting" checked={notify.waiting} onCheckedChange={(on) => toggleNotify("waiting", on)} />
          </SettingRow>
        </Card>
        <Card>
          <SettingRow
            title={tr("Thử thông báo")}
            description={tr("Không thấy thông báo? Bật thông báo cho ikeTerm trong Cài đặt hệ thống. Tắt cho một tab: chuột phải vào pane của tab đó.")}
            keywords="notification test"
          >
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setTestSent(true);
                void notifyDone(tr("Thông báo thử từ ikeTerm.")).catch((e) => toast.error(tr("Không gửi được thông báo: {error}", { error: String(e) })));
              }}
            >
              {testSent ? <Check data-icon="inline-start" /> : <Bell data-icon="inline-start" />}
              {tr("Gửi thông báo thử")}
            </Button>
          </SettingRow>
        </Card>
      </>
    ),
    shortcuts: (
      <Card>
        <SettingRow title={tr("Phím tắt")} description={tr("Phím tắt chỉ chạy khi trang Cài đặt đóng.")} keywords="keyboard shortcut phim tat hotkey" stacked>
          <table className="w-full text-sm">
            {SHORTCUTS.map((g) => (
              <tbody key={g.group}>
                <tr>
                  <th colSpan={2} className="pt-3 pb-1 text-left text-xs font-medium text-muted-foreground">
                    {tr(g.group)}
                  </th>
                </tr>
                {g.items.map(([what, keys]) => (
                  <tr key={what} className="border-t first:border-t-0">
                    <td className="py-1.5">{tr(what)}</td>
                    <td className="py-1.5 text-right">
                      <Kbd>{keys}</Kbd>
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </SettingRow>
      </Card>
    ),
    agent: (
      <>
        <Card title="Claude Code">
          <SettingRow title="Claude Code" description={tr("Bản claude tìm thấy trên PATH.")} keywords="claude version">
            <span className="flex items-center gap-3 text-sm">
              <span>
                {claude === undefined ? (
                  "…"
                ) : claude ? (
                  <>
                    <span className="font-mono">{claude.version}</span>
                    <span className={cn("ml-2 text-xs", claude.tested ? "text-muted-foreground" : "text-amber-500")}>
                      {claude.tested ? tr("đã kiểm với ikeTerm") : tr("chưa kiểm với ikeTerm")}
                    </span>
                  </>
                ) : (
                  tr("không tìm thấy")
                )}
              </span>
              <Button type="button" variant="outline" size="sm" onClick={detect}>
                {tr("Dò lại")}
              </Button>
            </span>
          </SettingRow>
          <SettingRow
            htmlFor="set-args"
            title={tr("Tham số mặc định")}
            description={tr("Thêm vào cuối lệnh của mọi tab claude, kể cả tab mở lại phiên. Ví dụ: --model claude-sonnet-5-5 --effort medium.")}
            keywords="arguments args flags model effort"
            stacked
          >
            <Input
              id="set-args"
              className="font-mono"
              value={form.claudeArgs}
              onChange={(e) => set({ claudeArgs: e.target.value })}
              placeholder="--model claude-sonnet-5-5"
            />
          </SettingRow>
          <SettingRow
            htmlFor="set-env"
            title={tr("Biến môi trường")}
            description={tr("Mỗi dòng KEY=VALUE, đặt cho mọi tab claude. Dòng bắt đầu bằng # bị bỏ qua. Lưu dạng chữ trong config.json.")}
            keywords="environment env variables"
            stacked
          >
            <Textarea
              id="set-env"
              className="font-mono"
              rows={4}
              value={form.claudeEnv}
              onChange={(e) => set({ claudeEnv: e.target.value })}
              placeholder={"DISABLE_TELEMETRY=1"}
            />
          </SettingRow>
        </Card>
        <Card>
          <SettingRow
            htmlFor="set-max"
            title={tr("Ngưỡng agent chạy cùng lúc")}
            description={tr("Thanh dưới cảnh báo khi số agent đang chạy vượt số này.")}
            keywords="max busy limit"
          >
            <Input id="set-max" inputMode="numeric" className="w-20 text-right" value={form.maxBusy} onChange={(e) => set({ maxBusy: e.target.value })} />
          </SettingRow>
          <SettingRow
            htmlFor="set-full"
            title={tr("Fullscreen cho tab Claude")}
            description={tr("Chạy claude ở chế độ fullscreen. Áp dụng cho tab mới.")}
            keywords="fullscreen claude"
          >
            <Switch id="set-full" checked={form.fullscreen} onCheckedChange={(on) => set({ fullscreen: on })} />
          </SettingRow>
          <SettingRow
            htmlFor="set-office-time"
            title={tr("Thanh thời gian của Office")}
            description={tr("Xem lại 30 phút gần nhất trong Office (4D). Áp dụng ngay.")}
            keywords="office replay timeline 4d"
          >
            <Switch
              id="set-office-time"
              checked={officeTime}
              onCheckedChange={(on) => {
                setOfficeTime(on);
                localStorage.setItem(OFFICE_MODE_KEY, on ? "4d" : "3d");
              }}
            />
          </SettingRow>
        </Card>
      </>
    ),
    accounts: (
      <>
        <Card>
          <SettingRow
            htmlFor="set-accounts"
            title={tr("Nhiều tài khoản Claude")}
            description={tr("Chọn tài khoản cho từng tab claude. Chưa mở: hiện ikeTerm dùng tài khoản hệ thống (~/.claude).")}
            keywords="account accounts profile login"
          >
            <Switch id="set-accounts" checked={config.claudeAccounts} disabled />
          </SettingRow>
        </Card>
        <Card>
          <SettingRow
            title={tr("Thêm tài khoản")}
            description={tr(
              "Tạo một profile trống trong ~/.iketerm/claude-profiles và mở tab đăng nhập (claude auth login). Token mới nằm riêng, không đụng tài khoản đang có.",
            )}
            keywords="add account login sign in"
          >
            <Button type="button" variant="outline" size="sm" disabled={adding} onClick={() => void addAccount()}>
              {adding ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : <Plus data-icon="inline-start" />}
              {tr("Thêm tài khoản")}
            </Button>
          </SettingRow>
        </Card>
        <Card title={tr("Tài khoản tìm thấy")}>
          <SettingRow
            title={tr("Tài khoản")}
            description={tr("ikeTerm chỉ đọc danh sách này. Không đọc token và không sửa file trong ~/.claude.")}
            keywords="account email system"
            stacked
          >
            {accounts === null ? (
              <span className="text-sm text-muted-foreground">…</span>
            ) : (
              <ul className="flex flex-col divide-y">
                {accounts.map((a) => {
                  // The account claude tabs run with: the chosen one while multiple accounts are on, else the system one.
                  const inUse = config.claudeAccounts && config.claudeAccount ? a.configDir === config.claudeAccount : a.source === "system";
                  const name = a.email ?? a.configDir;
                  return (
                    <li key={a.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex items-center gap-2 text-sm font-medium">
                          {a.email ?? tr("chưa đăng nhập")}
                          <span className="rounded-md border px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">
                            {a.source === "system" ? "System default" : "ikeTerm"}
                          </span>
                        </span>
                        <code className="truncate text-xs text-muted-foreground" title={a.configDir}>
                          {a.configDir}
                        </code>
                      </span>
                      <span className={cn("shrink-0 text-xs", inUse ? "text-primary" : "text-muted-foreground")}>
                        {inUse ? tr("Đang dùng") : tr("Đã lưu trong ikeTerm")}
                      </span>
                      {/* Picking is off until multiple accounts are turned on. */}
                      {config.claudeAccounts && !inUse && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-label={`${tr("Dùng")} ${name}`}
                          onClick={() => onSwitchAccount(a.source === "system" ? null : a.configDir, name)}
                        >
                          {tr("Dùng")}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </SettingRow>
        </Card>
        {device.some((p) => !p.imported) && (
          <Card title={tr("Nhập từ thiết bị")}>
            {device
              .filter((p) => !p.imported)
              .map((p) => (
                <SettingRow
                  key={p.id}
                  title={p.email ?? tr("chưa đăng nhập")}
                  description={
                    importError && importing === null
                      ? importError
                      : tr(
                          "Tài khoản Claude đã đăng nhập trong app khác trên máy này. Chép profile và token một lần, không phải đăng nhập lại; bản gốc giữ nguyên.",
                        )
                  }
                  keywords="import device nhap thiet bi profile"
                >
                  <Button type="button" variant="outline" size="sm" disabled={importing !== null} onClick={() => void importFromDevice(p)}>
                    {importing === p.id && <LoaderCircle data-icon="inline-start" className="animate-spin" />}
                    {tr("Nhập vào ikeTerm")}
                  </Button>
                </SettingRow>
              ))}
          </Card>
        )}
      </>
    ),
    worktree: (
      <Card>
        <SettingRow
          htmlFor="set-autorename"
          title={tr("Tự đổi tên nhánh theo việc")}
          description={tr(
            "Workspace để trống tên được đặt một từ ngẫu nhiên. Khi agent đặt tiêu đề cho phiên, nhánh đổi theo tiêu đề đó. Nhánh đã push không bị đổi; thư mục giữ nguyên.",
          )}
          keywords="branch rename auto name workspace"
        >
          <Switch id="set-autorename" checked={autoRename} onCheckedChange={(on) => (setAutoRename(on), setAutoRenameState(on))} />
        </SettingRow>
        <SettingRow
          htmlFor="set-primarysync"
          title={tr("Giữ primary cập nhật")}
          description={tr(
            "Mỗi 5 phút, worktree primary của mỗi repo được fetch và fast-forward theo nhánh remote, khi không có file đang sửa hay commit riêng.",
          )}
          keywords="primary pull fetch update upstream sync"
        >
          <Switch id="set-primarysync" checked={primarySync} onCheckedChange={(on) => (setPrimarySync(on), setPrimarySyncState(on))} />
        </SettingRow>
        <SettingRow
          htmlFor="set-root"
          title={tr("Thư mục workspace")}
          description={tr("Mỗi repo một thư mục con: <thư mục>/<repo>/<task>. Worktree đã tạo vẫn ở chỗ cũ.")}
          keywords="folder path worktree root"
          stacked
        >
          {/* Picked with the system folder dialog, not typed. Empty is the default folder. */}
          <div className="flex gap-2">
            <Input id="set-root" readOnly className="font-mono" value={form.worktreeRoot} placeholder="~/iketerm/workspaces" />
            <Button type="button" variant="outline" onClick={() => void browse()}>
              <FolderOpen data-icon="inline-start" />
              {tr("Chọn thư mục…")}
            </Button>
            {form.worktreeRoot && (
              <Button type="button" variant="ghost" onClick={() => set({ worktreeRoot: "" })}>
                {tr("Mặc định")}
              </Button>
            )}
          </div>
        </SettingRow>
        <SettingRow
          htmlFor="set-post"
          title={tr("Lệnh chạy sau khi tạo worktree")}
          description={guessNote(scripts?.install)}
          keywords="post create install setup"
          stacked
        >
          <Input
            id="set-post"
            className="font-mono"
            value={form.postCreate}
            onChange={(e) => set({ postCreate: e.target.value })}
            placeholder={tr("Tự nhận theo repo")}
          />
        </SettingRow>
        <SettingRow htmlFor="set-compare" title={tr("Lệnh của bảng so sánh")} description={guessNote(scripts?.test)} keywords="compare test check" stacked>
          <Input
            id="set-compare"
            className="font-mono"
            value={form.compare}
            onChange={(e) => set({ compare: e.target.value })}
            placeholder={tr("Tự nhận theo repo")}
          />
        </SettingRow>
      </Card>
    ),
    presets: (
      <Card>
        <SettingRow
          title={tr("Preset")}
          description={tr("Tên và lệnh của mỗi loại tab. Trống là shell mặc định.")}
          keywords="preset tab command launcher"
          stacked
        >
          <div className="flex flex-col gap-3">
            {listRows(form.presets, (presets) => set({ presets }), "preset")}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => set({ presets: [...form.presets, { name: "", text: "" }] })}
            >
              <Plus data-icon="inline-start" />
              {tr("Thêm preset")}
            </Button>
          </div>
        </SettingRow>
      </Card>
    ),
    snippets: (
      <Card>
        <SettingRow title={tr("Prompt đã lưu")} description={tr("Tên và nội dung của mỗi prompt.")} keywords="snippet prompt" stacked>
          <div className="flex flex-col gap-3">
            {listRows(form.snippets, (snippets) => set({ snippets }), "snippet")}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => set({ snippets: [...form.snippets, { name: "", text: "" }] })}
            >
              <Plus data-icon="inline-start" />
              {tr("Thêm prompt")}
            </Button>
          </div>
        </SettingRow>
      </Card>
    ),
    assets: (
      <Card title={tr("Nguồn")}>
        <SettingRow
          title={tr("Nhân vật và hoạt cảnh")}
          description={tr("Microsoft Rocketbox, giấy phép MIT.")}
          keywords="office asset people avatar rocketbox clip animation"
        >
          <code className="text-xs">public/office/people/</code>
        </SettingRow>
        <SettingRow title={tr("Vật liệu và nội thất")} description={tr("Poly Haven, giấy phép CC0.")} keywords="office asset texture model furniture polyhaven">
          <code className="text-xs">public/office/env/</code>
        </SettingRow>
        <SettingRow
          title={tr("Xem trước")}
          description={tr("Đọc cả hai file (khoảng 76 MB) và vẽ từng nhân vật, từng món đồ.")}
          keywords="office asset preview catalog"
          stacked
        >
          <OfficeAssets />
        </SettingRow>
      </Card>
    ),
    about: (
      <Card>
        <SettingRow title="ikeTerm" description={tr("Phiên bản đang chạy.")} keywords="version about">
          <span className="font-mono text-sm">{version ?? "—"}</span>
        </SettingRow>
        <SettingRow title={tr("Cấu hình")} description={tr("Các mục Agent, Worktree, Preset và Prompt đã lưu ghi vào file này.")} keywords="config json path">
          <code className="text-xs">~/.iketerm/config.json</code>
        </SettingRow>
      </Card>
    ),
  };

  const sectionView = (id: Section) => {
    const s = SECTIONS.find((x) => x.id === id)!;
    return (
      <section key={id} aria-labelledby={`settings-${id}`} className={cn("flex flex-col gap-4", id !== "usage" && "[&:not(:has([data-setting-row]))]:hidden")}>
        <header className="flex flex-col gap-1">
          <h2 id={`settings-${id}`} className="text-lg font-semibold">
            {tr(s.label)}
          </h2>
          <p className="text-sm text-muted-foreground">{tr(s.description)}</p>
        </header>
        {body[id]}
      </section>
    );
  };

  return (
    <section aria-label={tr("Cài đặt")} className="fixed inset-0 z-40 flex flex-col bg-background text-foreground">
      {/* Top strip: same height as the app's, holds the macOS window buttons and drags the window. */}
      <div data-tauri-drag-region className={cn("flex h-12 shrink-0 items-center gap-3 border-b bg-sidebar pr-4", isMac ? "pl-20" : "pl-4")}>
        <Button variant="ghost" size="sm" onClick={() => void leave()} autoFocus>
          <ArrowLeft data-icon="inline-start" />
          {tr("Quay lại")}
        </Button>
        <span data-tauri-drag-region className="text-sm font-semibold">
          {tr("Cài đặt")}
        </span>
      </div>
      <div className="flex min-h-0 flex-1">
        <nav aria-label={tr("Mục cài đặt")} className="flex w-60 shrink-0 flex-col gap-4 overflow-y-auto border-r bg-sidebar p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              aria-label={tr("Tìm cài đặt")}
              placeholder={tr("Tìm cài đặt")}
              className="pl-8"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {GROUPS.map((g) => (
            <div key={g.label} className="flex flex-col gap-0.5">
              <span className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">{tr(g.label)}</span>
              {g.sections.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  aria-current={!searching && s.id === section ? "page" : undefined}
                  onClick={() => {
                    setQuery("");
                    setSection(s.id);
                  }}
                  className={cn(
                    "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm text-muted-foreground transition-colors outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
                    !searching && s.id === section && "bg-sidebar-accent text-foreground",
                  )}
                >
                  <s.icon className="size-4 shrink-0" />
                  {tr(s.label)}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <form
          className="flex min-w-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="min-h-0 flex-1 overflow-y-auto">
            <Query.Provider value={query.trim()}>
              {/* While searching every section is drawn and rows that do not match drop out; the note shows when none is left. */}
              <div
                className={cn(
                  "mx-auto flex flex-col gap-10 px-8 py-8 [&:not(:has([data-setting-row]))_[data-empty]]:block",
                  // the asset catalogue is a wall of pictures: it takes the width the other sections leave empty
                  !searching && section === "assets" ? "max-w-6xl" : "max-w-3xl",
                )}
              >
                {searching ? SECTIONS.map((s) => sectionView(s.id)) : sectionView(section)}
                <p data-empty className="hidden text-sm text-muted-foreground">
                  {tr("Không có cài đặt nào khớp.")}
                </p>
              </div>
            </Query.Provider>
          </div>
          {(dirty || error) && (
            <div className="flex shrink-0 items-center gap-3 border-t bg-sidebar px-8 py-3">
              {error || invalid ? (
                <Alert variant={error ? "destructive" : "default"} className="min-w-0 flex-1 py-2">
                  <AlertDescription className="whitespace-pre-wrap">{error ?? invalid}</AlertDescription>
                </Alert>
              ) : (
                <span className="flex-1 text-sm text-muted-foreground">{tr("Có thay đổi chưa lưu")}</span>
              )}
              <Button type="button" variant="ghost" disabled={busy || !dirty} onClick={() => (setForm(saved), setError(null))}>
                {tr("Bỏ thay đổi")}
              </Button>
              <Button type="submit" disabled={busy || invalid !== null || !dirty}>
                {busy && <LoaderCircle data-icon="inline-start" className="animate-spin" />}
                {tr("Lưu")}
              </Button>
            </div>
          )}
        </form>
      </div>
    </section>
  );
}

function LangButton({ id, label }: { id: (typeof LANGS)[number]["id"]; label: string }) {
  const lang = useLang();
  return (
    <Button type="button" role="radio" aria-checked={id === lang} variant="outline" size="sm" onClick={() => setLang(id)}>
      {label}
    </Button>
  );
}

/** Color themes, and the user's own one ("Custom"). A choice applies at once, to the app, every terminal and the Dock icon, and is kept across restarts. */
function Themes() {
  const [current, setCurrent] = useState(currentThemeId);
  const [custom, setCustom] = useState<Custom>(customTheme);
  const mine = userTheme(custom);
  const pick = (id: string) => {
    setCurrent(id);
    applyTheme(id, terminals.values());
    applyDockIcon(id);
    void applyBackdrop();
  };
  const save = (next: Custom) => {
    setCustom(next);
    setCustomTheme(next, terminals.values());
    applyDockIcon(currentThemeId());
    void applyBackdrop();
  };
  return (
    <div className="grid gap-4">
      <div role="radiogroup" aria-label={tr("Chủ đề")} className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {[...THEMES, mine].map((t) => {
          const p = t.palette;
          const on = t.id === current;
          const name = t.id === CUSTOM_THEME ? tr("Tuỳ chỉnh") : t.name;
          const tagline =
            t.id === CUSTOM_THEME ? tr(t.tagline, { base: THEMES.find((b) => b.id === (custom.base ?? DEFAULT_THEME))?.name ?? "" }) : tr(t.tagline);
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={`${name}. ${tagline}`}
              onClick={() => pick(t.id)}
              className={cn(
                "flex flex-col gap-2.5 rounded-xl border p-3 text-left transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
                on && "border-primary bg-primary/10 ring-1 ring-primary hover:bg-primary/10",
              )}
            >
              {/* A miniature of the app: sidebar, a focused pane, a plain pane, and the status colors. */}
              <span className="flex h-16 overflow-hidden rounded-lg border" style={{ background: p.bg, borderColor: p.line }}>
                <span className="w-1/4" style={{ background: p.side, borderRight: `1px solid ${p.line}` }} />
                <span className="flex flex-1 gap-1.5 p-1.5">
                  <span className="flex-1 rounded-md border" style={{ background: p.panel, borderColor: p.acc }} />
                  <span className="flex-1 rounded-md border" style={{ background: p.panel, borderColor: p.line }} />
                </span>
              </span>
              <span className="flex items-center gap-2">
                <span className="text-sm font-medium">{name}</span>
                {on && <Check className="size-4 text-primary" />}
                <span className="ml-auto flex gap-1">
                  {[p.acc, p.wait, p.busy, p.shell, p.err].map((c, i) => (
                    <i key={i} className="size-2.5 rounded-full" style={{ background: c }} />
                  ))}
                </span>
              </span>
              <span className="text-xs text-muted-foreground">{tagline}</span>
            </button>
          );
        })}
      </div>
      {current === CUSTOM_THEME && <CustomTheme value={custom} onChange={save} />}
    </div>
  );
}

/** What each custom color paints. */
const COLOR_NAMES: Record<CustomColor, string> = {
  acc: "Màu chính",
  bg: "Nền app",
  side: "Sidebar, thẻ",
  panel: "Nền terminal",
  sel: "Dòng chọn, nút phụ",
  text: "Chữ",
  mut: "Chữ phụ",
  wait: "Chờ bạn",
  busy: "Đang chạy",
  shell: "Shell",
  err: "Lỗi",
};

/** Editor of the user's theme: the theme it is built on, its accent, app font and corner radius. */
function CustomTheme({ value: c, onChange: save }: { value: Custom; onChange: (c: Custom) => void }) {
  const base = userTheme({ base: c.base });
  const font = c.font ?? null;
  return (
    <div className="grid gap-4 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-24 text-[13px]">{tr("Dựa trên")}</span>
        <div role="radiogroup" aria-label={tr("Dựa trên")} className="flex flex-wrap gap-2">
          {THEMES.map((t) => (
            <Button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={(c.base ?? DEFAULT_THEME) === t.id}
              variant="outline"
              size="sm"
              onClick={() => save({ ...c, base: t.id })}
            >
              <i className="size-2.5 rounded-full" style={{ background: t.palette.bg, boxShadow: `inset 0 0 0 1px ${t.palette.line}` }} />
              {t.name}
            </Button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-start gap-2">
        <span className="w-24 pt-1 text-[13px]">{tr("Màu")}</span>
        <div className="grid flex-1 grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-x-4 gap-y-2">
          {CUSTOM_COLORS.map((k) => (
            <label key={k} className="flex items-center gap-2 text-[13px]">
              <input
                type="color"
                aria-label={tr(COLOR_NAMES[k])}
                className="h-7 w-10 shrink-0 cursor-pointer rounded-md border bg-transparent p-0.5"
                value={c.colors?.[k] ?? base.palette[k]}
                onChange={(e) => save({ ...c, colors: { ...c.colors, [k]: e.target.value } })}
              />
              <span className="min-w-0 truncate">{tr(COLOR_NAMES[k])}</span>
            </label>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-start gap-2">
        <span className="w-24 pt-1 text-[13px]">{tr("Màu terminal")}</span>
        {/* Normal colors on the first row, their bright ones below, as terminals list them. */}
        <div className="grid grid-cols-8 gap-1.5">
          {ANSI_COLORS.map((k) => (
            <input
              key={k}
              type="color"
              aria-label={`ANSI ${k}`}
              title={k}
              className="h-7 w-9 cursor-pointer rounded-md border bg-transparent p-0.5"
              value={c.ansi?.[k] ?? (base.terminal[k] as string)}
              onChange={(e) => save({ ...c, ansi: { ...c.ansi, [k]: e.target.value } })}
            />
          ))}
        </div>
      </div>
      <div className="pl-26">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!Object.keys(c.colors ?? {}).length && !Object.keys(c.ansi ?? {}).length}
          onClick={() => save({ ...c, colors: undefined, ansi: undefined })}
        >
          {tr("Màu như chủ đề gốc")}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-24 text-[13px]">{tr("Font app")}</span>
        <div role="radiogroup" aria-label={tr("Font app")} className="flex flex-wrap gap-2">
          <Button type="button" role="radio" aria-checked={font === null} variant="outline" size="sm" onClick={() => save({ ...c, font: undefined })}>
            {tr("Theo chủ đề gốc")}
          </Button>
          {APP_FONTS.map((f) => (
            <Button
              key={f.id}
              type="button"
              role="radio"
              aria-checked={font === f.id}
              variant="outline"
              size="sm"
              style={{ fontFamily: f.family }}
              onClick={() => save({ ...c, font: f.id })}
            >
              {f.label} · Việt
            </Button>
          ))}
        </div>
      </div>
      <label className="flex flex-wrap items-center gap-2">
        <span className="w-24 text-[13px]">{tr("Bo góc")}</span>
        <input
          type="range"
          min={0}
          max={16}
          className="w-40 accent-primary"
          value={c.radius ?? base.radius}
          onChange={(e) => save({ ...c, radius: Number(e.target.value) })}
        />
        <span className="w-10 text-xs text-muted-foreground tabular-nums">{c.radius ?? base.radius}px</span>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-24 text-[13px]">{tr("Ảnh nền")}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={async () => {
            const path = await open({
              multiple: false,
              filters: [{ name: tr("Ảnh hoặc video"), extensions: [...BACKDROP_IMAGES, ...BACKDROP_VIDEOS] }],
            });
            // A picture behind a solid app would not show, so a first picture starts the background at 70%.
            if (typeof path === "string") save({ ...c, image: path, opacity: c.opacity ?? 0.7 });
          }}
        >
          {c.image ? basename(c.image) : tr("Chọn ảnh hoặc video…")}
        </Button>
        {c.image && (
          <>
            <div role="radiogroup" aria-label={tr("Cách vừa khung")} className="flex gap-2">
              {(["cover", "contain"] as const).map((f) => (
                <Button
                  key={f}
                  type="button"
                  role="radio"
                  aria-checked={(c.imageFit ?? "cover") === f}
                  variant="outline"
                  size="sm"
                  onClick={() => save({ ...c, imageFit: f })}
                >
                  {f === "cover" ? tr("Lấp đầy") : tr("Vừa khung")}
                </Button>
              ))}
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={() => save({ ...c, image: undefined })}>
              {tr("Bỏ ảnh")}
            </Button>
          </>
        )}
        <span className="basis-full pl-26 text-xs text-muted-foreground">
          {tr("PNG, JPG, WebP, GIF động hoặc video MP4/WebM, tối đa 50 MB. Giữ nguyên tỉ lệ: Lấp đầy cắt phần thừa, Vừa khung hiện cả ảnh.")}
        </span>
      </div>
      <label className="flex flex-wrap items-center gap-2">
        <span className="w-24 text-[13px]">{tr("Độ đặc nền")}</span>
        <input
          type="range"
          min={30}
          max={100}
          step={5}
          aria-label={tr("Độ đặc nền")}
          className="w-40 accent-primary"
          value={Math.round((c.opacity ?? 1) * 100)}
          onChange={(e) => save({ ...c, opacity: Number(e.target.value) < 100 ? Number(e.target.value) / 100 : undefined })}
        />
        <span className="w-10 text-xs text-muted-foreground tabular-nums">{Math.round((c.opacity ?? 1) * 100)}%</span>
        <span className="basis-full pl-26 text-xs text-muted-foreground">{tr("Dưới 100% thì thấy màn hình phía sau, làm mờ (macOS).")}</span>
      </label>
    </div>
  );
}

/** Jira site and token for monitors, and whether glab and gh are signed in. The token goes straight to the keychain. */
function Integrations({ config, onSaved }: { config: LoadedConfig; onSaved: (config: LoadedConfig) => void }) {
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
    if (config.jira?.host) invoke<boolean>("secret_exists", { name: jiraSecret(config.jira.host) }).then(setSaved, () => setSaved(false));
    for (const t of ["glab", "gh"])
      invoke<ToolStatus>("tool_status", { tool: t }).then(
        (s) => setTools((x) => ({ ...x, [t]: s })),
        () => {},
      );
  }, []);
  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      const next = { host, flavor: jira.flavor, email: jira.email.trim() };
      if (token) {
        const value = jira.flavor === "cloud" ? `Basic ${btoa(`${next.email}:${token.trim()}`)}` : `Bearer ${token.trim()}`;
        await invoke("secret_set", { name: jiraSecret(host), value });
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
      <Card title="Jira">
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
            saved ? tr("Đã lưu. Nhập token mới để thay.") : tr("Lưu vào Keychain (macOS) hoặc Credential Manager (Windows). ikeTerm không hiện lại token.")
          }
          keywords="jira token api pat keychain"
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
      <SentrySettings config={config} onSaved={onSaved} />
      <GitLabSettings status={tools.glab} onStatus={(s) => setTools((x) => ({ ...x, glab: s }))} />
      <Card title="GitHub">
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
    <Card title="GitLab">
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

/** Sentry server, organization and auth token for error monitors. The token goes straight to the keychain. */
function SentrySettings({ config, onSaved }: { config: LoadedConfig; onSaved: (config: LoadedConfig) => void }) {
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
  }, []);
  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      const next = { host, org: sentry.org.trim() };
      if (token) {
        await invoke("secret_set", { name: sentrySecret(host), value: `Bearer ${token.trim()}` });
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
    <Card title="Sentry">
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

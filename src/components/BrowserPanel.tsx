import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ArrowLeft, ArrowRight, Bug, Globe, Plus, RotateCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { tr } from "@/lib/i18n";
import { usePanelWidth } from "@/lib/panelWidth";
import { useListeningPorts } from "@/lib/tracking";
import { cn } from "@/lib/utils";
import { OVERLAY_ROLES } from "@/lib/useAskWhenClear";

const TABS_KEY = "iketerm.browserTabs";

type BrowserTab = { id: string; url: string; title: string };
type Saved = { tabs: BrowserTab[]; active: string };

const newTab = (url = ""): BrowserTab => ({ id: Math.random().toString(36).slice(2, 10), url, title: "" });

/** Links sent from a terminal, waiting for the panel: it may be closed when one is clicked. */
const pending: string[] = [];
/** Opens `url` in a new tab of the panel; the app opens the panel if it is closed. */
export function browse(url: string) {
  pending.push(url);
  window.dispatchEvent(new Event("iketerm:browse"));
}

function load(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(TABS_KEY) ?? "") as Saved;
    if (s.tabs.length > 0 && s.tabs.some((t) => t.id === s.active)) return s;
  } catch {
    /* nothing saved yet */
  }
  // The single URL an earlier version kept.
  const t = newTab(localStorage.getItem("iketerm.browserUrl") ?? "");
  return { tabs: [t], active: t.id };
}

/**
 * The commands that make, move or drop a page run one at a time: `browser_show` is async, so a hide or close sent after a
 * slow first show would otherwise finish before it and leave a native page over the app.
 */
let last: Promise<unknown> = Promise.resolve();
function queued<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const run = last.then(() => invoke<T>(cmd, args));
  last = run.catch(() => {});
  return run;
}
// A reload of the app loses a hide that was still waiting, and the native pages outlive it.
void queued("browser_hide").catch(() => {});

/** Name of a tab: the page title, else the host or file name. */
function tabName(t: BrowserTab) {
  if (t.title) return t.title;
  if (!t.url) return tr("Tab mới");
  try {
    const u = new URL(t.url);
    return u.protocol === "file:" ? decodeURIComponent(u.pathname.split("/").pop() ?? "") : u.host;
  } catch {
    return t.url;
  }
}

/** Ports from 49152 up are picked by the OS at random (Claude's IDE bridge, MCP servers), never a dev server. */
const DEV_PORT_MAX = 49151;

type Props = {
  /** PIDs of the repo's tabs: the dev-server ports they listen on are offered as quick links. */
  pids: number[];
  onClose: () => void;
};

/** A native webview can only sit above the app's HTML, so it hides while a dialog or menu is open. */
export function useOverlayOpen(selector = `${OVERLAY_ROLES}, [data-covers-webview]`) {
  // `data-covers-webview`: a surface that must stay visible and clickable while it is up, such as the update card while it downloads
  const query = () => !!document.querySelector(selector);
  const [open, setOpen] = useState(query);
  useEffect(() => {
    const mo = new MutationObserver(() => setOpen(query()));
    mo.observe(document.body, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);
  return open;
}

/** Web pages beside the terminals: one native webview (Tauri child webview) per tab, laid over the panel body. */
export function BrowserPanel({ pids, onClose }: Props) {
  const { width, handle } = usePanelWidth("iketerm.browserWidth", "right", 520, 300, 1400);
  const box = useRef<HTMLDivElement>(null);
  const [saved, setSaved] = useState(load);
  const { tabs, active: activeId } = saved;
  const active = tabs.find((t) => t.id === activeId) ?? tabs[0];
  /** What the user is typing in the address bar; null shows the tab's URL. */
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The page that was open when the app last died. No page opens until Rust has answered, so a page that kills the app
   * is never loaded again by the restore at launch (the app would die at every start). */
  const [checked, setChecked] = useState(false);
  const [crashed, setCrashed] = useState<string | null>(null);
  const covered = useOverlayOpen();
  /** Shows the page again after a navigate, if its tab is still the one shown: its first show may have failed. */
  const reshow = useRef<(tab: string, url: string) => void>(undefined);
  /** How many addresses each tab was given: the answer of an older one is dropped. */
  const asked = useRef<Record<string, number>>({});
  const ports = Object.values(useListeningPorts(pids))
    .flat()
    .filter((p, i, all) => p.port <= DEV_PORT_MAX && all.findIndex((q) => q.port === p.port) === i)
    .sort((a, b) => a.port - b.port);

  const update = (fn: (s: Saved) => Saved) =>
    setSaved((s) => {
      const next = fn(s);
      if (next !== s) localStorage.setItem(TABS_KEY, JSON.stringify(next));
      return next;
    });
  /** Changes a tab's fields; the same values keep the state as is, so polling renders nothing. */
  const patch = (id: string, p: Partial<BrowserTab>) =>
    update((s) => {
      const t = s.tabs.find((x) => x.id === id);
      if (!t || Object.entries(p).every(([k, v]) => t[k as keyof BrowserTab] === v)) return s;
      return { ...s, tabs: s.tabs.map((x) => (x.id === id ? { ...x, ...p } : x)) };
    });

  useEffect(() => {
    const take = () => {
      for (let u = pending.shift(); u !== undefined; u = pending.shift()) {
        const t = newTab(u);
        setDraft(null);
        update((s) => ({ tabs: [...s.tabs, t], active: t.id }));
      }
    };
    take();
    window.addEventListener("iketerm:browse", take);
    return () => window.removeEventListener("iketerm:browse", take);
  }, []);
  useEffect(() => {
    const un = listen<[string, string]>("browser-title", (e) => patch(e.payload[0], { title: e.payload[1] }));
    return () => void un.then((f) => f());
  }, []);

  useEffect(() => {
    invoke<[string, string] | null>("browser_last_crash")
      .catch(() => null)
      .then((last) => {
        if (last) {
          const [id, url] = last;
          // that tab (and any other holding the same page) starts empty; the address stays in the note
          setSaved((s) => {
            const next = { ...s, tabs: s.tabs.map((t) => (t.id === id || t.url === url ? { ...t, url: "", title: "" } : t)) };
            localStorage.setItem(TABS_KEY, JSON.stringify(next));
            return next;
          });
          setCrashed(url);
        }
        setChecked(true);
      });
  }, []);

  const shown = checked && !!active.url && !covered;
  useEffect(() => {
    if (!shown || !box.current) return;
    const el = box.current;
    const id = active.id;
    const bounds = () => {
      const r = el.getBoundingClientRect();
      return { id, x: r.left, y: r.top, width: r.width, height: r.height };
    };
    const show = (url: string) =>
      void queued("browser_show", { url, ...bounds() }).then(
        () => setError(null),
        (e) => setError(String(e)),
      );
    show(active.url);
    reshow.current = (tab, url) => tab === id && show(url);
    const sync = () => void queued("browser_bounds", bounds()).catch(() => {});
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    window.addEventListener("resize", sync);
    // A single-page app changes its URL with history.pushState, which fires no page load: poll it.
    const poll = setInterval(() => {
      invoke<string | null>("browser_url", { id }).then(
        (u) => u && patch(id, { url: u }),
        () => {},
      );
    }, 1000);
    return () => {
      reshow.current = undefined;
      clearInterval(poll);
      ro.disconnect();
      window.removeEventListener("resize", sync);
      void queued("browser_hide");
    };
    // The webview keeps its own page, so a URL change of the shown tab needs no new show.
  }, [active.id, shown]);

  const go = (input: string) => {
    setDraft(null);
    setCrashed(null); // the note is about the page that was open when the app died; a new address is the answer to it
    const id = active.id;
    const n = (asked.current[id] = (asked.current[id] ?? 0) + 1);
    queued<string>("browser_navigate", { id, url: input }).then(
      (url) => {
        if (asked.current[id] !== n) return;
        setError(null);
        patch(id, { url });
        reshow.current?.(id, url);
      },
      (e) => setError(String(e)),
    );
  };
  const select = (id: string) => {
    setDraft(null);
    update((s) => ({ ...s, active: id }));
  };
  const add = () => {
    const t = newTab();
    setDraft(null);
    update((s) => ({ tabs: [...s.tabs, t], active: t.id }));
  };
  const close = (id: string) => {
    void queued("browser_close", { id });
    setDraft(null);
    update((s) => {
      const i = s.tabs.findIndex((t) => t.id === id);
      const rest = s.tabs.filter((t) => t.id !== id);
      if (rest.length === 0) {
        const t = newTab();
        return { tabs: [t], active: t.id };
      }
      return { tabs: rest, active: s.active === id ? rest[Math.min(i, rest.length - 1)].id : s.active };
    });
  };
  const act = (action: string) => void invoke("browser_go", { id: active.id, action });

  return (
    <aside
      style={{ width, maxWidth: "max(280px, 100vw - 640px)" }}
      aria-label={tr("Trình duyệt")}
      className="relative flex min-h-0 shrink-0 flex-col border-l bg-sidebar text-sidebar-foreground"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={tr("Đổi độ rộng panel trình duyệt")}
        {...handle}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none after:pointer-events-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:transition-colors hover:after:bg-primary active:after:bg-primary"
      />
      <div data-tauri-drag-region className="flex h-[48px] shrink-0 items-center gap-1 border-b px-2">
        <Button variant="ghost" size="icon-xs" aria-label={tr("Lùi")} disabled={!active.url} onClick={() => act("back")}>
          <ArrowLeft />
        </Button>
        <Button variant="ghost" size="icon-xs" aria-label={tr("Tiến")} disabled={!active.url} onClick={() => act("forward")}>
          <ArrowRight />
        </Button>
        <Button variant="ghost" size="icon-xs" aria-label={tr("Tải lại")} disabled={!active.url} onClick={() => act("reload")}>
          <RotateCw />
        </Button>
        <form
          className="min-w-0 flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            go(draft ?? active.url);
          }}
        >
          <Input
            aria-label={tr("Địa chỉ")}
            className="h-7 text-xs"
            placeholder="localhost:5173"
            spellCheck={false}
            value={draft ?? active.url}
            onChange={(e) => {
              setDraft(e.target.value);
              setError(null);
            }}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={() => setDraft(null)}
            onKeyDown={(e) => e.key === "Escape" && setDraft(null)}
          />
        </form>
        <Button variant="ghost" size="icon-xs" aria-label="DevTools" title="DevTools" disabled={!active.url} onClick={() => act("devtools")}>
          <Bug />
        </Button>
        <Button variant="ghost" size="icon-xs" aria-label={tr("Đóng trình duyệt")} onClick={onClose}>
          <X />
        </Button>
      </div>
      <div role="tablist" aria-label={tr("Tab trình duyệt")} className="flex shrink-0 items-center gap-1 overflow-x-auto border-b px-2 py-1">
        {tabs.map((t) => (
          <div
            key={t.id}
            className={cn(
              "flex h-7 max-w-44 min-w-0 shrink-0 items-center rounded-md text-xs",
              t.id === active.id ? "bg-primary/20 text-primary" : "text-muted-foreground hover:bg-muted",
            )}
          >
            <Button
              type="button"
              variant="ghost"
              size="default"
              role="tab"
              aria-selected={t.id === active.id}
              title={t.url}
              className="h-full min-w-0 flex-1 justify-start p-0 pl-2.5 text-xs font-medium hover:bg-transparent"
              onClick={() => select(t.id)}
            >
              {/* the ellipsis needs a block of its own: the button is a flex box and would let a long title run over the next tab */}
              <span className="truncate">{tabName(t)}</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={tr("Đóng tab {name}", { name: tabName(t) })}
              className="mx-0.5 opacity-60 hover:opacity-100"
              onClick={() => close(t.id)}
            >
              <X className="size-3" />
            </Button>
          </div>
        ))}
        <Button variant="ghost" size="icon-xs" aria-label={tr("Tab trình duyệt mới")} onClick={add}>
          <Plus />
        </Button>
      </div>
      {ports.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-1 border-b px-2 py-1.5">
          {ports.map((p) => (
            <Button
              key={p.port}
              variant="outline"
              size="xs"
              aria-label={`:${p.port}`}
              title={tr("Mở localhost:{port} ({command} trong tab của repo đang nghe cổng này)", { port: p.port, command: p.command })}
              onClick={() => go(`http://localhost:${p.port}`)}
            >
              :{p.port} <span className="text-muted-foreground">{p.command}</span>
            </Button>
          ))}
        </div>
      )}
      {crashed && (
        <div role="alert" className="flex shrink-0 items-start gap-2 border-b bg-state-waiting/10 py-1.5 pr-2 pl-3 text-xs">
          <span className="min-w-0 flex-1 break-words">
            {tr("ikeTerm đã thoát đột ngột khi trang {url} đang mở. Trang đó không tự mở lại. Nhập lại địa chỉ nếu bạn muốn thử lần nữa.", { url: crashed })}
          </span>
          <Button variant="ghost" size="icon-xs" aria-label={tr("Ẩn thông báo")} onClick={() => setCrashed(null)}>
            <X />
          </Button>
        </div>
      )}
      {error && (
        <div role="alert" className="flex shrink-0 items-center gap-2 border-b py-1 pr-2 pl-3 text-xs text-destructive">
          <span className="min-w-0 flex-1">{error}</span>
          <Button variant="ghost" size="icon-xs" aria-label={tr("Ẩn lỗi")} onClick={() => setError(null)}>
            <X />
          </Button>
        </div>
      )}
      {/* The webview covers this box. Shown as is before the first page and while a dialog hides the webview. */}
      <div ref={box} data-testid="browser-box" className="min-h-0 flex-1">
        {!active.url && (
          <div className="grid justify-items-center gap-3 px-4 py-10 text-center text-sm text-muted-foreground">
            <Globe className="size-7 opacity-60" />
            <span>{tr("Nhập địa chỉ, đường dẫn file, hoặc chọn một cổng mà tab của repo đang mở.")}</span>
          </div>
        )}
      </div>
    </aside>
  );
}

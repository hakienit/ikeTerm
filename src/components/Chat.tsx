import { memo, useEffect, useMemo, useRef, useState } from "react";
import { InputGroup, InputGroupTextarea } from "@/components/ui/input-group";
import { ChevronRight, ImagePlus, MessageSquare, SendHorizontal, SquareTerminal, Wrench, X } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { hosts, terminals } from "@/lib/terminals";
import { shellQuote } from "@/lib/shellQuote";
import { marked } from "marked";
import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/common";
import { browse } from "@/components/BrowserPanel";
import { mergeTail, chatItems, clockOf, safeImage, splitCall, type ChatItem, type ChatMessage } from "@/lib/chatMessages";
import { tr } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

/**
 * Markdown as safe HTML for a chat message: scripts and handlers removed, each fenced block framed with its language and a
 * copy button, links opened outside the page. A message is text from the model or from anyone, so it is never trusted.
 */
function chatHtml(text: string): string {
  const clean = DOMPurify.sanitize(marked.parse(text, { async: false, gfm: true, breaks: true }) as string, {
    // no picture is fetched from a message: it could report that the message was read, and a broken one only shows an icon
    FORBID_TAGS: ["img", "picture", "source"],
  });
  const doc = new DOMParser().parseFromString(clean, "text/html");
  doc.querySelectorAll("pre").forEach((pre) => {
    const lang = /language-([\w+-]+)/.exec(pre.querySelector("code")?.className ?? "")?.[1] ?? "";
    const box = doc.createElement("div");
    box.className = "ike-code";
    box.innerHTML = `<header><span></span><button type="button" data-copy>${tr("Chép")}</button></header>`;
    box.querySelector("span")!.textContent = lang;
    pre.replaceWith(box);
    box.appendChild(pre);
  });
  doc.querySelectorAll("a").forEach((a) => {
    a.setAttribute("target", "_blank");
    a.setAttribute("rel", "noreferrer noopener");
  });
  return doc.body.innerHTML;
}

/** A message's text as rich text. Code is highlighted after it shows; a click on Copy or on a link is handled here. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const html = useMemo(() => chatHtml(text), [text]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelectorAll<HTMLElement>("pre code").forEach((c) => {
      if (!c.dataset.highlighted) hljs.highlightElement(c);
    });
  }, [html]);
  const click = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest("[data-copy]")) {
      const code = t.closest(".ike-code")?.querySelector("pre")?.textContent ?? "";
      navigator.clipboard.writeText(code).then(
        () => toast.success(tr("Đã chép.")),
        () => toast.error(tr("Không chép được.")),
      );
      return;
    }
    const href = t.closest("a")?.getAttribute("href");
    if (!href) return;
    e.preventDefault();
    if (/^https?:/.test(href)) browse(href);
  };
  return <div ref={box} onClick={click} className="ike-md ike-chat" dangerouslySetInnerHTML={{ __html: html }} />;
});

/** Pictures the user attached: small thumbnails that open larger on a click. */
function Pictures({ images, onZoom }: { images: string[]; onZoom: (src: string) => void }) {
  const shown = images.filter(safeImage);
  if (shown.length === 0) return null;
  return (
    <div className="mb-1.5 flex flex-wrap gap-1.5">
      {shown.map((src, i) => (
        <Button
          key={i}
          type="button"
          variant="ghost"
          className="cursor-zoom-in overflow-hidden rounded-lg border border-border p-0 h-auto hover:bg-transparent"
          aria-label={tr("Mở ảnh {n}", { n: i + 1 })}
          onClick={() => onZoom(src)}
        >
          <img src={src} alt={tr("Ảnh đính kèm {n}", { n: i + 1 })} className="max-h-28 max-w-40 object-cover" />
        </Button>
      ))}
    </div>
  );
}

/** Tool calls of one stretch of work: a short list that folds when it is long, each call with its name and arguments. */
function Tools({ calls }: { calls: string[] }) {
  const [open, setOpen] = useState(false);
  const shown = open || calls.length <= 3 ? calls : calls.slice(-2);
  return (
    // max-w-full: without it the list is as wide as its longest command, and its rows cannot cut long ones short.
    <div className="max-w-full min-w-0 self-start text-(length:--text-caption) text-muted-foreground">
      {calls.length > 3 && (
        <Button
          type="button"
          variant="ghost"
          size="default"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="mb-0.5 h-auto gap-1 p-0 text-(length:--text-caption) hover:text-foreground"
        >
          <ChevronRight className={cn("size-3 transition-transform", open && "rotate-90")} />
          {open ? tr("Thu gọn {n} lệnh", { n: calls.length }) : tr("{n} lệnh, hiện 2 lệnh cuối", { n: calls.length })}
        </Button>
      )}
      {shown.map((c, i) => {
        const { name, args } = splitCall(c);
        return (
          <div key={i} className="flex min-w-0 items-center gap-1.5 py-px font-mono" title={c}>
            <Wrench className="size-3 shrink-0 opacity-60" />
            <b className="shrink-0 font-semibold text-foreground/80">{name}</b>
            {args && <span className="truncate">{args}</span>}
          </div>
        );
      })}
    </div>
  );
}

function Item({ item, onZoom }: { item: ChatItem; onZoom: (src: string) => void }) {
  if (item.kind === "tools") return <Tools calls={item.calls} />;
  const time = clockOf(item.at);
  if (item.kind === "user")
    return (
      <div className="flex max-w-[92%] flex-col items-end gap-0.5 self-end">
        <div className="min-w-0 rounded-2xl rounded-br-md bg-primary/15 px-3 py-2 [overflow-wrap:anywhere] text-foreground">
          <Pictures images={item.images} onZoom={onZoom} />
          {item.text.trim() && <Markdown text={item.text} />}
        </div>
        {time && <time className="px-1 text-(length:--text-2xs) text-muted-foreground">{time}</time>}
      </div>
    );
  return (
    <div className="flex min-w-0 flex-col gap-0.5 self-stretch px-0.5 [overflow-wrap:anywhere] text-foreground">
      <Markdown text={item.text} />
      {time && <time className="text-(length:--text-2xs) text-muted-foreground">{time}</time>}
    </div>
  );
}

/** Three dots while the agent works on a turn. */
function Typing() {
  return (
    <div
      role="status"
      aria-label={tr("Agent đang làm")}
      className="flex items-center gap-1.5 self-start rounded-full bg-muted px-3 py-2 text-(length:--text-caption) text-muted-foreground"
    >
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="size-1.5 animate-bounce rounded-full bg-muted-foreground motion-reduce:animate-none"
          style={{ animationDelay: `${i * 120}ms` }}
        />
      ))}
      <span className="ml-1">{tr("đang làm…")}</span>
    </div>
  );
}

/**
 * The conversation of a session, as a chat: the user's messages in bubbles on the right with their pictures, the agent's
 * replies as rich text, tool calls as a quiet list. It follows the newest message inside its own box.
 */
/** How many messages the live digest keeps (Rust `DIGEST_TURNS`): a full tail means older ones may exist. */
const TAIL_SIZE = 40;
/** Older messages read per click. */
const OLDER_PAGE = 100;

export function ChatLog({
  messages: tail,
  busy = false,
  loadOlder,
}: {
  messages: ChatMessage[];
  busy?: boolean;
  /** Reads the session's last `limit` messages from its whole transcript, and whether older ones are left. */
  loadOlder?: (limit: number) => Promise<{ messages: ChatMessage[]; more: boolean }>;
}) {
  const log = useRef<HTMLDivElement>(null);
  // The live tail holds the last few dozen messages; older ones come from the whole transcript on request.
  const [history, setHistory] = useState<ChatMessage[] | null>(null);
  const [more, setMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const messages = useMemo(() => (history ? mergeTail(history, tail) : tail), [history, tail]);
  const canOlder = !!loadOlder && more && (history !== null || tail.length >= TAIL_SIZE);
  async function older() {
    if (!loadOlder || !log.current) return;
    setLoading(true);
    const before = log.current.scrollHeight;
    try {
      const r = await loadOlder(messages.length + OLDER_PAGE);
      setHistory(r.messages);
      setMore(r.more);
      // Keep the reader's place: the page grows above what they look at.
      requestAnimationFrame(() => {
        if (log.current) log.current.scrollTop += log.current.scrollHeight - before;
      });
    } finally {
      setLoading(false);
    }
  }
  const items = useMemo(() => chatItems(messages), [messages]);
  const last = messages.at(-1)?.text;
  const [zoom, setZoom] = useState<string | null>(null);
  // Follows newest message inside the panel only; scrollIntoView would scroll the board too.
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [tail.length, last, busy]);
  useEffect(() => {
    if (!zoom) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), setZoom(null));
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [zoom]);
  return (
    <>
      <div ref={log} role="log" aria-label={tr("Hội thoại")} className="flex min-h-0 flex-1 flex-col gap-3 overflow-x-hidden overflow-y-auto px-4 py-4 text-xs">
        {canOlder && (
          <Button variant="ghost" size="xs" className="self-center text-muted-foreground" disabled={loading} onClick={() => void older()}>
            {loading ? tr("Đang tải…") : tr("Xem tin cũ hơn")}
          </Button>
        )}
        {items.length === 0 && !busy && (
          <div className="m-auto grid justify-items-center gap-2 text-center text-muted-foreground">
            <MessageSquare className="size-6 opacity-50" />
            <p>{tr("Chưa có tin nhắn.")}</p>
            <p className="text-(length:--text-caption)">{tr("Nhắn ở dưới để bắt đầu, hoặc chuyển sang CLI để xem terminal.")}</p>
          </div>
        )}
        {items.map((it, i) => (
          <Item key={i} item={it} onZoom={setZoom} />
        ))}
        {busy && <Typing />}
      </div>
      {zoom && safeImage(zoom) && (
        <div role="dialog" aria-label={tr("Ảnh")} className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-6" onClick={() => setZoom(null)}>
          <img src={zoom} alt={tr("Ảnh đính kèm")} className="max-h-full max-w-full rounded-lg shadow-2xl" />
        </div>
      )}
    </>
  );
}

const isMac = navigator.platform.startsWith("Mac");

/** A message box: Enter sends, Shift+Enter adds a line; pictures pasted, dropped or picked are saved and sent as file paths. */
export function Composer({ title, disabled, onSend }: { title: string; disabled: boolean; onSend: (text: string) => void }) {
  const [text, setText] = useState("");
  const [pics, setPics] = useState<{ path: string; url: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const add = async (files: File[]) => {
    setError(null);
    for (const f of files.filter((x) => /^image\/(png|jpeg|gif|webp)$/.test(x.type))) {
      try {
        // Claude Code reads a picture by its path: it is saved in ikeTerm's paste folder, as a terminal paste is
        const path = await invoke<string>("save_clipboard_image", new Uint8Array(await f.arrayBuffer()), { headers: { type: f.type } });
        setPics((ps) => [...ps, { path, url: URL.createObjectURL(f) }]);
      } catch (e) {
        setError(String(e));
      }
    }
  };
  const send = () => {
    const paths = pics.map((p) => shellQuote(p.path, !isMac)).join(" ");
    const body = [text.trim(), paths].filter(Boolean).join("\n");
    if (!body) return;
    onSend(body);
    pics.forEach((p) => URL.revokeObjectURL(p.url));
    setPics([]);
    setText("");
  };
  return (
    <div
      className="grid shrink-0 gap-2 border-t px-4 py-3"
      onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        void add([...e.dataTransfer.files]);
      }}
    >
      {pics.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {pics.map((p, i) => (
            <span key={p.path} className="relative">
              <img src={p.url} alt={tr("Ảnh đính kèm {n}", { n: i + 1 })} className="size-12 rounded-md border object-cover" />
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={tr("Bỏ ảnh {n}", { n: i + 1 })}
                onClick={() => (URL.revokeObjectURL(p.url), setPics((ps) => ps.filter((x) => x !== p)))}
                className="absolute -top-1.5 -right-1.5 border bg-background text-muted-foreground hover:text-foreground"
              >
                <X className="size-3" />
              </Button>
            </span>
          ))}
        </div>
      )}
      {error && <p className="text-(length:--text-caption) text-state-error">{error}</p>}
      <InputGroup className="h-auto items-end gap-1.5 rounded-xl bg-background p-1.5">
        <Button
          size="icon-sm"
          variant="ghost"
          disabled={disabled}
          aria-label={tr("Đính kèm ảnh")}
          title={tr("Đính kèm ảnh")}
          onClick={() => file.current?.click()}
        >
          <ImagePlus />
        </Button>
        <input
          ref={file}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          multiple
          hidden
          onChange={(e) => {
            void add([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
        <InputGroupTextarea
          rows={1}
          value={text}
          disabled={disabled}
          aria-label={tr("Nhắn cho {title}", { title })}
          placeholder={tr("Nhắn cho agent… (Enter gửi, Shift+Enter xuống dòng)")}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const imgs = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
            if (imgs.length) {
              e.preventDefault();
              void add(imgs);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          className="max-h-40 min-h-8 px-1 py-1.5 text-xs disabled:opacity-50"
        />
        <Button size="icon-sm" disabled={disabled || (!text.trim() && pics.length === 0)} aria-label={tr("Gửi")} onClick={send}>
          <SendHorizontal />
        </Button>
      </InputGroup>
    </div>
  );
}

/**
 * The tab's own terminal, borrowed into this box while it shows and put back in its pane after.
 * Typing goes to the real session. A tab whose terminal is not up says so.
 */
function BorrowedTerminal({ tabId }: { tabId: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    const host = hosts.get(tabId);
    const home = host?.parentElement;
    if (!host || !home || !box.current) {
      setMissing(true);
      return;
    }
    box.current.appendChild(host);
    terminals.get(tabId)?.focus();
    return () => {
      home.appendChild(host);
    };
  }, [tabId]);
  return (
    <div ref={box} aria-label={tr("Terminal của phiên")} className="min-h-0 flex-1 overflow-hidden bg-terminal p-2 [&>*]:h-full">
      {missing && <p className="p-4 text-xs text-muted-foreground">{tr("Terminal của tab này chưa mở.")}</p>}
    </div>
  );
}

const MODE_KEY = "iketerm.conversationMode";

/**
 * A session's conversation in two ways. Chat: messages as a chat app shows them, the agent's state, and a box to write in.
 * CLI: the session's own terminal, live, in the drawer. The last way picked is remembered.
 */
export function ConversationPane(p: {
  tabId: string;
  /** The Claude session shown, whose older messages load on request. */
  sessionId?: string | null;
  title: string;
  messages: ChatMessage[];
  busy: boolean;
  /** The agent's state as a short pill, with what it waits for. */
  state: React.ReactNode;
  /** Answers to a permission prompt, and the Stop button, when they apply. */
  permission: React.ReactNode;
  stop: React.ReactNode;
  canSend: boolean;
  onSend: (text: string) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<"chat" | "cli">(() => {
    try {
      return localStorage.getItem(MODE_KEY) === "cli" ? "cli" : "chat";
    } catch {
      return "chat";
    }
  });
  const pick = (m: "chat" | "cli") => {
    setMode(m);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {
      // only a convenience
    }
  };
  return (
    <section aria-label={tr("Hội thoại")} className="-m-4 flex min-h-0 flex-1 flex-col">
      <header className="grid shrink-0 gap-2 border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{p.title}</h3>
          <Segmented
            value={mode}
            onChange={pick}
            label={tr("Cách xem hội thoại")}
            options={
              [
                [
                  "chat",
                  <>
                    <MessageSquare className="size-3.5" />
                    {tr("Chat")}
                  </>,
                ],
                [
                  "cli",
                  <>
                    <SquareTerminal className="size-3.5" />
                    CLI
                  </>,
                ],
              ] as const
            }
            size="xs"
          />
          <Button variant="ghost" size="icon-sm" aria-label={tr("Đóng hội thoại")} onClick={p.onClose}>
            <X />
          </Button>
        </div>
        <div className="flex min-h-7 flex-wrap items-center gap-2 text-xs">
          {p.state}
          <span className="flex-1" />
          {p.permission}
          {p.stop}
        </div>
      </header>
      {mode === "chat" ? (
        <>
          <ChatLog
            key={p.sessionId ?? p.tabId}
            messages={p.messages}
            busy={p.busy}
            loadOlder={
              p.sessionId
                ? (limit) => invoke<{ messages: ChatMessage[]; more: boolean }>("session_messages", { sessionId: p.sessionId, skip: 0, limit })
                : undefined
            }
          />
          <Composer title={p.title} disabled={!p.canSend} onSend={p.onSend} />
        </>
      ) : (
        <BorrowedTerminal tabId={p.tabId} />
      )}
    </section>
  );
}

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Wrench } from "lucide-react";
import { marked } from "marked";
import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/common";
import { browse } from "@/components/BrowserPanel";
import { chatItems, safeImage, splitCall, type ChatItem, type ChatMessage } from "@/lib/chatMessages";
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
        <button
          key={i}
          type="button"
          aria-label={tr("Mở ảnh {n}", { n: i + 1 })}
          onClick={() => onZoom(src)}
          className="cursor-zoom-in overflow-hidden rounded-lg border"
        >
          <img src={src} alt={tr("Ảnh đính kèm {n}", { n: i + 1 })} className="max-h-28 max-w-40 object-cover" />
        </button>
      ))}
    </div>
  );
}

/** Tool calls of one stretch of work: a short list that folds when it is long, each call with its name and arguments. */
function Tools({ calls }: { calls: string[] }) {
  const [open, setOpen] = useState(false);
  const shown = open || calls.length <= 3 ? calls : calls.slice(-2);
  return (
    <div className="self-start text-[11px] text-muted-foreground">
      {calls.length > 3 && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="mb-0.5 flex cursor-pointer items-center gap-1 hover:text-foreground"
        >
          <ChevronRight className={cn("size-3 transition-transform", open && "rotate-90")} />
          {open ? tr("Thu gọn {n} lệnh", { n: calls.length }) : tr("{n} lệnh, hiện 2 lệnh cuối", { n: calls.length })}
        </button>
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
  if (item.kind === "user")
    return (
      <div className="max-w-[92%] self-end rounded-2xl rounded-br-md bg-primary/15 px-3 py-2 text-foreground">
        <Pictures images={item.images} onZoom={onZoom} />
        {item.text.trim() && <Markdown text={item.text} />}
      </div>
    );
  return (
    <div className="self-stretch px-0.5 text-foreground">
      <Markdown text={item.text} />
    </div>
  );
}

/**
 * The conversation of a session, as a chat: the user's messages in bubbles on the right with their pictures, the agent's
 * replies as rich text, tool calls as a quiet list. It follows the newest message inside its own box.
 */
export function ChatLog({ messages }: { messages: ChatMessage[] }) {
  const log = useRef<HTMLDivElement>(null);
  const items = useMemo(() => chatItems(messages), [messages]);
  const last = messages.at(-1)?.text;
  const [zoom, setZoom] = useState<string | null>(null);
  // Follows newest message inside the panel only; scrollIntoView would scroll the board too.
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages.length, last]);
  useEffect(() => {
    if (!zoom) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), setZoom(null));
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [zoom]);
  return (
    <>
      <div
        ref={log}
        role="log"
        aria-label={tr("Hội thoại")}
        className="flex min-h-10 flex-1 flex-col gap-2.5 overflow-y-auto rounded-xl border bg-terminal px-3 py-3 text-xs"
      >
        {items.length === 0 && <p className="m-auto text-muted-foreground">{tr("Chưa có tin nhắn.")}</p>}
        {items.map((it, i) => (
          <Item key={i} item={it} onZoom={setZoom} />
        ))}
      </div>
      {zoom && safeImage(zoom) && (
        <div role="dialog" aria-label={tr("Ảnh")} className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-6" onClick={() => setZoom(null)}>
          <img src={zoom} alt={tr("Ảnh đính kèm")} className="max-h-full max-w-full rounded-lg shadow-2xl" />
        </div>
      )}
    </>
  );
}

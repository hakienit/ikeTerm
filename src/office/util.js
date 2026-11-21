// Small helpers of the Office with no state of their own: HTML escaping, the markdown of agent replies, numbers,
// and localStorage that never throws.

/** HTML-escapes `s`. */
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/**
 * Markdown of an agent reply, as HTML. The text is escaped first, so the only tags are the ones made here:
 * fenced code, inline code, bold, italic, headings and list items. Nothing else (no links, no raw HTML) is drawn.
 */
export const md = (text) => {
  const inline = (s) =>
    s
      .replace(/`([^`\n]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:]|$)/g, "$1<em>$2</em>");
  const parts = esc(text).split(/```[^\n]*\n?([\s\S]*?)```/);
  return parts
    .map((part, i) => {
      if (i % 2 === 1) return `<pre class="code"><code>${part.replace(/\n$/, "")}</code></pre>`;
      return part
        .split("\n")
        .map((line) => {
          const h = /^(#{1,6})\s+(.*)$/.exec(line);
          if (h) return `<div class="h">${inline(h[2])}</div>`;
          const li = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(line);
          if (li) return `<div class="li">${inline(li[3])}</div>`;
          return inline(line);
        })
        .join("\n");
    })
    .join("");
};

/** 1.2M, 340k. */
export const fmtK = (n) => (n >= 1e6 ? (n / 1e6).toFixed(n % 1e6 ? 1 : 0) + "M" : Math.round(n / 1000) + "k");

/** localStorage get (no value) or set, never throwing (private windows, blocked storage). */
export function store(k, v) {
  try {
    if (v === undefined) return localStorage.getItem(k);
    localStorage.setItem(k, v);
  } catch {}
}

// Run: node --experimental-strip-types src/lib/viecText.check.ts
// The scan of AC40 (docs/v1-4-desktop-board-spec.md 13.2): host text is shown as text and every link opens through `openLink`. It reads the source of
// the Việc screens and fails on anything that could turn host text into markup, a link or a window. It cannot pass with no screen to scan.
// @ts-expect-error The project has no @types/node. Node runs this file.
import { existsSync, readdirSync, readFileSync } from "node:fs";

const fail = (what: string): never => {
  throw new Error(what);
};

/** What must not appear in a Việc screen or in `useViec.ts`: markup from a string, a link, a source, a window, a Markdown renderer. */
const MARKUP: [string, RegExp][] = [
  ["dangerouslySetInnerHTML", /dangerouslySetInnerHTML/],
  ["innerHTML", /innerHTML/],
  ["outerHTML", /outerHTML/],
  ["insertAdjacentHTML", /insertAdjacentHTML/],
  ["document.write", /document\s*\.\s*write/],
  ["href=", /href\s*=/],
  ["src=", /\bsrc\s*=/],
  ["srcDoc", /srcDoc/],
  ["window.open", /window\s*\.\s*open/],
  ["an import of Markdown, MarkdownView or marked", /import[^;]*\b(?:Markdown|MarkdownView|marked)\b[^;]*;/],
];

/**
 * The problems of one file. `markup`: the markup rules apply (the Việc screens and `useViec.ts`). `openLinkAllowed`: the one file that may use the opener:
 * the word `openUrl` (called, aliased, or passed on) and the package `@tauri-apps/plugin-opener` stay out of every other file.
 */
export function problems(name: string, text: string, o: { markup: boolean; openLinkAllowed: boolean }): string[] {
  const out: string[] = [];
  if (o.markup) for (const [label, re] of MARKUP) if (re.test(text)) out.push(`${name}: ${label}`);
  if (/window\s*\.\s*open/.test(text) && !o.markup) out.push(`${name}: window.open`);
  const uses = [...text.matchAll(/\bopenUrl\b/g)];
  const imports = [...text.matchAll(/["']@tauri-apps\/plugin-opener["']/g)];
  if (!o.openLinkAllowed) {
    if (uses.length > 0) out.push(`${name}: openUrl`);
    if (imports.length > 0) out.push(`${name}: an import of @tauri-apps/plugin-opener`);
  } else {
    // exactly the import and one call, inside the body of `openLink`; no alias, nothing passed on
    const start = text.indexOf("export function openLink");
    const end = start < 0 ? -1 : text.indexOf("\n}", start);
    const calls = [...text.matchAll(/\bopenUrl\s*\(/g)];
    const inside = calls.length === 1 && start >= 0 && calls[0].index! > start && calls[0].index! < end;
    if (imports.length !== 1 || uses.length !== 2 || !inside || /\bopenUrl\s+as\b/.test(text) || /\bas\s+openUrl\b/.test(text))
      out.push(`${name}: openUrl must be imported once and called once, in openLink`);
  }
  return out;
}

// ---- the scan itself must catch what it is for ----
const bad = { markup: true, openLinkAllowed: false };
for (const sample of [
  "<div dangerouslySetInnerHTML={{ __html: x }} />",
  "el.innerHTML = x",
  "el.outerHTML = x",
  "el.insertAdjacentHTML('beforeend', x)",
  "document.write(x)",
  "<a href={url}>x</a>",
  "<img src={x} />",
  "<iframe srcDoc={x} />",
  "window.open(u)",
  'import { Markdown } from "@/components/Chat";',
  'import { marked } from "marked";',
  "await openUrl(u)",
  'import { openUrl as open } from "@tauri-apps/plugin-opener";',
  "p.then(openUrl)",
  'import * as o from "@tauri-apps/plugin-opener";',
])
  if (problems("sample", sample, bad).length === 0) fail(`the scan misses: ${sample}`);
if (problems("sample", "window.open(u)", { markup: false, openLinkAllowed: false }).length === 0) fail("window.open is refused in every file");
if (problems("sample", 'import { openUrl } from "@tauri-apps/plugin-opener";', { markup: false, openLinkAllowed: false }).length === 0)
  fail("the opener is imported only in useViec.ts");
const OPENER = 'import { openUrl } from "@tauri-apps/plugin-opener";\n';
const own = { markup: true, openLinkAllowed: true };
if (problems("sample", `${OPENER}export function openLink(u) {\n  return openUrl(u);\n}\n`, own).length > 0) fail("openLink may call openUrl once");
if (problems("sample", `${OPENER}const a = openUrl(u);\nexport function openLink(u) {\n  return 1;\n}\n`, own).length === 0)
  fail("openUrl outside openLink is refused");
if (problems("sample", `${OPENER}export function openLink(u) {\n  return openUrl(u);\n}\nexport const f = openUrl;\n`, own).length === 0)
  fail("openUrl passed on is refused");
if (problems("sample", 'import { openUrl as go } from "@tauri-apps/plugin-opener";\nexport function openLink(u) {\n  return go(u);\n}\n', own).length === 0)
  fail("an alias is refused");
if (problems("sample", "<p>{text}</p>", bad).length > 0) fail("plain text passes");
// ---- the files ----
const screens = "src/components/viec";
const tsx = existsSync(screens) ? readdirSync(screens).filter((f: string) => f.endsWith(".tsx")) : [];
if (tsx.length === 0) fail(`${screens} holds no .tsx file: there is no Việc screen to scan`);

const found: string[] = [];
const scan = (path: string, o: { markup: boolean; openLinkAllowed: boolean }) => {
  if (!existsSync(path)) return found.push(`${path}: missing`);
  found.push(...problems(path, readFileSync(path, "utf8"), o));
};
for (const f of readdirSync(screens).filter((f: string) => /\.tsx?$/.test(f))) scan(`${screens}/${f}`, { markup: true, openLinkAllowed: false });
scan("src/lib/useViec.ts", { markup: true, openLinkAllowed: true });
// V3-7: what shows a record of a run, an agent's own words (IKE-388)
for (const f of ["components/RunRecord.tsx", "lib/useTranscript.ts", "components/RecordsNotice.tsx"])
  scan(`src/${f}`, { markup: true, openLinkAllowed: false });
// the files V1-4 touches that keep their own markup (the ticket's own link, its Markdown body): only the opener rules apply
for (const f of ["TasksView", "HostTasksView", "PushGateDialog", "TaskReviewDialog"])
  scan(`src/components/${f}.tsx`, { markup: false, openLinkAllowed: false });
if (found.length > 0) fail(found.join("\n"));

console.log("viecText ok");

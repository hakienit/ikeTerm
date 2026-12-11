// Run: node scripts/glossary.check.mjs [doc] [root]
// The glossary and the event table ("## Từ vựng", "## Sự kiện của host" in docs/guide/02-kien-truc.md) cite names of the code in backticks. Each one must still exist, so a
// rename in the code cannot leave the glossary wrong (IKE-278, docs/v0-1-glossary-spec.md AC12). Cited forms:
//   `Name`                     struct/enum/type/interface/class/const Name (or a text_enum! Name { A = "a" }) in src-tauri/src or src (a following (`file`) pins the file)
//   `Name.field`               the type exists and its file mentions the field
//   `table:x` `wire:x`         CREATE TABLE x; the quoted "x" in host_proto/msg.rs
//   `event:x` `cap:x`          the quoted "x" in src-tauri/src; a `const CAP_*: &str = "x"` in msg.rs. An event `a.b` also passes when the
//                              code builds it: a format!("a.{}" and a quoted "b" (the wfrun. and plan. kinds); `event:a.*` passes on any "a. string
//   `field:x` `fn:x`           the quoted "x" (a wire or log key) in src-tauri/src; `fn x` in src-tauri/src
//   `path.rs|.ts|.tsx`         the file exists (from the repo root if it starts with src/ or src-tauri/, else under src-tauri/src/)
// Any other backtick text is prose and is not checked. The rules are asserted on a fixture first.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SECTIONS = ["Từ vựng", "Sự kiện của host"];
const NAME = /^[A-Z][A-Za-z0-9_]*$/;
const FIELD = /^([A-Z][A-Za-z0-9]*)\.([a-z_][A-Za-z0-9_]*)$/;
const FILE = /\.(rs|ts|tsx)$/;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** @param {string} doc @param {Map<string, string>} files repo path to text; @returns {string[]} one line per missing name */
export function check(doc, files) {
  const parts = [];
  for (const name of SECTIONS) {
    const start = doc.search(new RegExp(`^## ${name}\\s*$`, "m"));
    if (start < 0) return [`no '## ${name}' section`];
    const rest = doc.slice(start + 1);
    const next = rest.search(/^## /m);
    parts.push(next < 0 ? rest : rest.slice(0, next));
  }
  const section = parts.join("\n");
  const has = (re, only) => [...files].some(([p, t]) => (!only || p === only) && re.test(t));
  const declaring = (n) =>
    [...files].filter(([, t]) => new RegExp(`\\b(struct|enum|type|interface|class|const)\\s+${n}\\b|^\\s*${n} \\{ [A-Z]\\w* = "`, "m").test(t));
  const resolve = (f) => (/^src(-tauri)?\//.test(f) ? f : `src-tauri/src/${f}`);
  const bad = [];
  const quoted = (x) => new RegExp(`"${esc(x)}"`);
  const event = (x) => {
    if (x.endsWith(".*")) return has(new RegExp(`"${esc(x.slice(0, -1))}`));
    const [, fam, rest] = x.match(/^(\w+)\.(\w+)$/) ?? [];
    return has(quoted(x)) || (fam && has(new RegExp(`format!\\("${esc(fam)}\\.\\{\\}"`)) && has(quoted(rest)));
  };
  for (const m of section.matchAll(/`([^`\n]+)`(?: \(`([^`\n]+)`\))?/g)) {
    const [, tok, file] = m;
    const f = file && resolve(file);
    if (f && !files.has(f)) bad.push(`${tok}: file ${file} does not exist`);
    const miss = (why) => bad.push(`${tok}: ${why}`);
    let t;
    if ((t = tok.match(/^fn:(\w+)$/))) {
      if (!has(new RegExp(`\\bfn ${t[1]}\\b`))) miss(`no fn named ${t[1]}`);
    } else if ((t = tok.match(/^field:(\w+)$/))) {
      if (!has(quoted(t[1]))) miss(`no field named ${t[1]}`);
    } else if ((t = tok.match(/^(table|wire|event|cap):(.+)$/))) {
      const [, kind, x] = t;
      const ok =
        kind === "table"
          ? has(new RegExp(`CREATE TABLE (IF NOT EXISTS )?${esc(x)}\\b`))
          : kind === "wire"
            ? has(quoted(x), "src-tauri/src/host_proto/msg.rs")
            : kind === "event"
              ? event(x)
              : has(new RegExp(`const CAP_\\w+: &str = "${esc(x)}"`), "src-tauri/src/host_proto/msg.rs");
      if (!ok) miss(`no ${kind} named ${x}`);
    } else if (FILE.test(tok)) {
      if (!files.has(resolve(tok))) miss("file does not exist");
    } else if (NAME.test(tok)) {
      const d = declaring(tok);
      if (f ? !d.some(([p]) => p === f) : !d.length) miss(f ? `not declared in ${file}` : "not declared in src-tauri/src or src");
    } else if ((t = tok.match(FIELD))) {
      const d = declaring(t[1]);
      if (!d.some(([, text]) => new RegExp(`\\b${t[2]}\\b`).test(text))) miss(`${t[1]} has no field ${t[2]}`);
    }
  }
  return bad;
}

const FIX = new Map([
  ["src-tauri/src/host_proto/task.rs", "pub struct Task { pub origin: u8 }\npub enum Execution {}\nconst X: u8 = 1; // CREATE TABLE tasks (id)"],
  ["src-tauri/src/host_proto/msg.rs", `#[serde(rename = "task.create")]\npub const CAP_TASKS: &str = "tasks";\n"task.created"`],
  ["src/lib/tickets.ts", "export type Ticket = {};"],
  ["src-tauri/src/host/lifecycle.rs", 'pub const UID_FILE: &str = "host.uid";\npub fn repo_id() {}\n"hostUid" "host.uid_renewed"'],
  ["src-tauri/src/host/tasks/engine.rs", 'self.announce_run(&format!("wfrun.{}", s), 1); "step" "monitor.saved"'],
]);
const DOC = (body, ev = "`event:host.uid_renewed`") => `# T\n\n## Từ vựng\n\n${body}\n\n## Sự kiện của host\n\n${ev}\n\n## Sau\n\n\`Gone\` \`table:nope\`\n`;
const OK =
  "`UID_FILE` `fn:repo_id` `field:hostUid` `Task` (`host_proto/task.rs`) `Task.origin` `Execution` `table:tasks` `wire:task.create` `event:task.created` `cap:tasks` `Ticket` (`src/lib/tickets.ts`) `host_proto/msg.rs` `task.*` prose";
for (const [name, doc, fails] of [
  ["good", DOC(OK), false],
  ["no section", "# T\n", true],
  ["type gone", DOC("`Task` `Nope`"), true],
  ["type in another file", DOC("`Ticket` (`host_proto/task.rs`)"), true],
  ["field gone", DOC("`Task.title`"), true],
  ["table gone", DOC("`table:other`"), true],
  ["wire gone", DOC("`wire:task.make`"), true],
  ["event gone", DOC("`event:task.gone`"), true],
  ["cap gone", DOC("`cap:nope`"), true],
  ["file gone", DOC("`host_proto/none.rs`"), true],
  ["const gone", DOC("`NOPE_FILE`"), true],
  ["fn gone", DOC("`fn:nope`"), true],
  ["field key gone", DOC("`field:nope`"), true],
  ["event table: built kind", DOC("", "`event:wfrun.step` `event:monitor.*`"), false],
  ["event table: kind gone", DOC("", "`event:host.uid_gone`"), true],
  ["event table: built family, rest gone", DOC("", "`event:wfrun.nope`"), true],
  ["event table: family gone", DOC("", "`event:phone.*`"), true],
  ["no event section", "# T\n\n## Từ vựng\n\n`Task`\n", true],
]) {
  if (check(doc, FIX).length > 0 !== fails) {
    console.error(`glossary.check self-test failed: ${name}`);
    process.exit(1);
  }
}

const root = process.argv[3] ?? fileURLToPath(new URL("../", import.meta.url));
const docPath = process.argv[2] ?? join(root, "docs", "guide", "02-kien-truc.md");
const files = new Map();
const walk = (rel) => {
  for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
    const p = `${rel}/${e.name}`;
    if (e.isDirectory()) walk(p);
    else if (FILE.test(e.name)) files.set(p, readFileSync(join(root, p), "utf8"));
  }
};
for (const d of ["src-tauri/src", "src"]) if (existsSync(join(root, d))) walk(d);
const bad = check(readFileSync(docPath, "utf8"), files);
if (bad.length) {
  console.error(bad.join("\n"));
  process.exit(1);
}
console.log("glossary.check ok");

// Run: node scripts/agents.check.mjs [root]
// Lints ikeTerm's own agent set (CLAUDE.md, .claude/agents, skills, rules, workflows) so it cannot drift:
//  - an agent's name is its file name, it has a description, a known model and tools, and every skill it preloads exists;
//  - the reviewers are read-only (no Write or Edit);
//  - CLAUDE.md's team table lists exactly the agents on disk;
//  - a skill's name is its folder name, it has a description, it stays under 6000 characters (the most the Library embeds into a
//    step, src/lib/roleSkills.ts MAX_SKILL) and an agent or CLAUDE.md mentions it;
//  - a rule has `paths`;
//  - a workflow's `export const meta` is a pure literal, its name is its file name, its phase() titles match meta.phases, and every
//    agentType it starts exists;
//  - nothing of LES is left in the repository's own instruction files.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = process.argv[2] ?? fileURLToPath(new URL("../", import.meta.url));
const claude = join(root, ".claude");
const MAX_SKILL = 6000;
const MODELS = ["sonnet", "opus", "haiku"];
const READ_ONLY = ["security-reviewer", "code-reviewer"];
const BUILT_IN = ["general-purpose", "Explore", "Plan"];
const bad = [];
const fail = (where, msg) => bad.push(`${where}: ${msg}`);
const read = (p) => readFileSync(p, "utf8");
const list = (dir, keep) => (existsSync(dir) ? readdirSync(dir).filter(keep).sort() : []);

/** Front matter as { key: string | string[] } for the flat shapes used here (`key: value`, `key: >` folded, `- item` lists). */
function front(text) {
  const m = text.replace(/\r\n/g, "\n").match(/^---\n([\s\S]*?)\n---(\n|$)/);
  if (!m) return null;
  const out = {};
  let key = null;
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^([A-Za-z_-]+):\s*(.*)$/);
    if (kv) {
      key = kv[1];
      const v = kv[2].trim();
      out[key] = v === ">" || v === "|" ? "" : v === "" ? [] : v;
    } else if (key && /^\s+-\s+/.test(line)) {
      if (!Array.isArray(out[key])) out[key] = [];
      out[key].push(
        line
          .replace(/^\s+-\s+/, "")
          .replace(/^["']|["']$/g, "")
          .trim(),
      );
    } else if (key && typeof out[key] === "string" && line.trim()) {
      out[key] = `${out[key]} ${line.trim()}`.trim();
    }
  }
  return out;
}

// agents
const agentFiles = list(join(claude, "agents"), (f) => f.endsWith(".md"));
const agents = new Map();
for (const f of agentFiles) {
  const name = f.slice(0, -3);
  const fm = front(read(join(claude, "agents", f)));
  const where = `.claude/agents/${f}`;
  if (!fm) {
    fail(where, "no front matter");
    continue;
  }
  agents.set(name, fm);
  if (fm.name !== name) fail(where, `name "${fm.name}" is not the file name "${name}"`);
  if (!fm.description) fail(where, "no description");
  if (!MODELS.includes(fm.model)) fail(where, `model "${fm.model}" is not one of ${MODELS.join(", ")}`);
  const tools = String(fm.tools ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  if (!tools.length) fail(where, "no tools");
  if (READ_ONLY.includes(name) && tools.some((t) => t === "Write" || t === "Edit")) fail(where, "a reviewer must be read-only (no Write or Edit)");
  for (const s of Array.isArray(fm.skills) ? fm.skills : [])
    if (!existsSync(join(claude, "skills", s, "SKILL.md"))) fail(where, `preloads skill "${s}" which does not exist`);
}

// CLAUDE.md team table
const claudeMd = existsSync(join(root, "CLAUDE.md")) ? read(join(root, "CLAUDE.md")) : "";
if (!claudeMd) fail("CLAUDE.md", "missing");
const team = [...claudeMd.matchAll(/^\|\s*`([a-z-]+)`\s*\|/gm)].map((m) => m[1]);
for (const a of agents.keys()) if (!team.includes(a)) fail("CLAUDE.md", `team table misses agent "${a}"`);
for (const t of team) if (!agents.has(t)) fail("CLAUDE.md", `team table lists "${t}" which has no agent file`);

// skills
const mentionIn = [claudeMd, ...agentFiles.map((f) => read(join(claude, "agents", f)))].join("\n");
for (const dir of list(join(claude, "skills"), (f) => existsSync(join(claude, "skills", f, "SKILL.md")) || !f.startsWith("."))) {
  const where = `.claude/skills/${dir}`;
  const file = join(claude, "skills", dir, "SKILL.md");
  if (!existsSync(file)) {
    fail(where, "no SKILL.md");
    continue;
  }
  const text = read(file);
  const fm = front(text);
  if (!fm) fail(where, "no front matter");
  else {
    if (fm.name !== dir) fail(where, `name "${fm.name}" is not the folder name "${dir}"`);
    if (!fm.description) fail(where, "no description");
  }
  if (text.length > MAX_SKILL) fail(where, `${text.length} characters, over ${MAX_SKILL}: the Library cuts the rest`);
  if (!new RegExp("`/?" + dir + "`").test(mentionIn)) fail(where, "no agent file and not CLAUDE.md mentions it");
}

// rules
for (const f of list(join(claude, "rules"), (f) => f.endsWith(".md"))) {
  const fm = front(read(join(claude, "rules", f)));
  if (!fm || !Array.isArray(fm.paths) || !fm.paths.length)
    fail(`.claude/rules/${f}`, "no `paths` (a rule without paths loads into every session: put it in CLAUDE.md)");
}

// workflows
for (const f of list(join(claude, "workflows"), (f) => f.endsWith(".js"))) {
  const where = `.claude/workflows/${f}`;
  const src = read(join(claude, "workflows", f));
  const start = src.indexOf("export const meta = ");
  if (start < 0) {
    fail(where, "no `export const meta = {…}`");
    continue;
  }
  // the object literal ends at the first top-level `}` that closes it
  let depth = 0;
  let end = -1;
  for (let i = src.indexOf("{", start); i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) {
      end = i + 1;
      break;
    }
  }
  let meta;
  try {
    meta = vm.runInNewContext(`(${src.slice(src.indexOf("{", start), end)})`, Object.create(null), { timeout: 100 });
  } catch (e) {
    fail(where, `meta is not a pure literal: ${e.message}`);
    continue;
  }
  if (meta.name !== f.slice(0, -3)) fail(where, `meta.name "${meta.name}" is not the file name`);
  if (!meta.description) fail(where, "meta has no description");
  const declared = (meta.phases ?? []).map((p) => p.title);
  const used = [...src.matchAll(/\bphase\(\s*['"]([^'"]+)['"]\s*\)|\bphase:\s*['"]([^'"]+)['"]/g)].map((m) => m[1] ?? m[2]);
  for (const t of used) if (!declared.includes(t)) fail(where, `phase('${t}') is not in meta.phases`);
  for (const t of declared) if (!used.includes(t)) fail(where, `meta.phases lists "${t}" but no phase('${t}') call or phase: '${t}' option`);
  try {
    // the script runs as the body of an async function (top-level await and return are legal there)
    new (Object.getPrototypeOf(async function () {}).constructor)(
      "args",
      "agent",
      "parallel",
      "pipeline",
      "phase",
      "log",
      "budget",
      "workflow",
      src.replace("export const meta =", "const meta ="),
    );
  } catch (e) {
    fail(where, `does not parse: ${e.message}`);
  }
  for (const m of src.matchAll(/agentType:\s*['"]([^'"]+)['"]/g))
    if (!agents.has(m[1]) && !BUILT_IN.includes(m[1])) fail(where, `starts agentType "${m[1]}" which has no agent file`);
}

// LES must be gone from the repository's own instruction files
for (const f of ["LES-AGENT.md", ".agents/agents/les"]) if (existsSync(join(root, f))) fail(f, "LES file is still in the repository");
for (const f of list(join(claude, "agents"), (f) => f.startsWith("les-"))) fail(`.claude/agents/${f}`, "LES agent is still there");
for (const f of ["CLAUDE.md", "AGENTS.md", "GEMINI.md"])
  if (existsSync(join(root, f)) && /^@.*LES-AGENT/m.test(read(join(root, f)))) fail(f, "still imports LES-AGENT.md");

if (bad.length) {
  console.error(`agents.check: ${bad.length} problem(s)\n` + bad.map((b) => `  ${b}`).join("\n"));
  process.exit(1);
}
console.log(
  `agents.check: ${agents.size} agents, ${list(join(claude, "skills"), () => true).length} skills, ${list(join(claude, "rules"), (f) => f.endsWith(".md")).length} rules, ${list(join(claude, "workflows"), (f) => f.endsWith(".js")).length} workflows ok`,
);

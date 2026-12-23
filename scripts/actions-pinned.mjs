// Run: node scripts/actions-pinned.mjs [root]
// Every `uses:` in .github/workflows/*.yml must be owner/repo@<40 hex> # <tag or branch>, so a moved tag cannot change what runs
// (IKE-290, docs/h6-release-integrity-spec.md AC12). One `owner/repo # ref` has one hash across all files. No `./` or docker
// action, and no `pull_request_target` or `workflow_run` trigger. The rules are asserted on fixtures first.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const USES = /^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/;
const PINNED = /^[\w.-]+\/[\w.-]+(\/[^@\s]+)?@[0-9a-f]{40}$/;
const COMMENT = /^\s+#\s*(\S+)/;
const TRIGGER = /(^|[\s[,'"{-])(pull_request_target|workflow_run)['"]?\s*($|:|,|\]|\})/;
// `- { uses: x }` or a quoted key: valid YAML that USES does not read, so it is refused.
const OTHER_USES = /(^|[\s{,'"])uses['"]?\s*:/;

/** @param {Record<string, string>} files file name to text; @returns {string[]} "file:line reason" */
export function check(files) {
  const bad = [];
  const seen = new Map(); // "owner/repo # ref" (lower case) -> { hash, where }
  for (const [file, text] of Object.entries(files)) {
    text
      .replace(/\r\n/g, "\n")
      .split("\n")
      .forEach((line, i) => {
        const where = `${file}:${i + 1}`;
        if (TRIGGER.test(line.replace(/#.*/, ""))) bad.push(`${where} triggers on pull_request_target or workflow_run`);
        const m = line.match(USES);
        if (!m && OTHER_USES.test(line.replace(/#.*/, ""))) bad.push(`${where} write it as "uses: owner/repo@hash # ref" on a line of its own`);
        if (!m || /^\s*#/.test(line)) return;
        const [, value, rest] = m;
        const c = rest.match(COMMENT);
        if (value.startsWith("./") || value.startsWith("docker://")) return bad.push(`${where} local or docker action: ${value}`);
        if (!PINNED.test(value)) return bad.push(`${where} not pinned to a 40-hex commit: ${value}`);
        if (!c) return bad.push(`${where} pinned with no trailing # <tag> comment: ${value}`);
        const [repo, hash] = value.split("@");
        const key = `${repo.split("/").slice(0, 2).join("/")} # ${c[1]}`.toLowerCase();
        const prev = seen.get(key);
        if (prev && prev.hash !== hash) bad.push(`${where} second hash for ${key} (first at ${prev.where})`);
        else if (!prev) seen.set(key, { hash, where });
      });
  }
  return bad;
}

const H = "a".repeat(40);
const GOOD = `on: push\njobs:\n  a:\n    steps:\n      - uses: actions/checkout@${H} # v7\n        uses: x/y@${H} # v1\n`;
for (const [name, files, fails] of [
  ["good", { a: GOOD }, false],
  ["tag", { a: "      - uses: actions/checkout@v7 # v7" }, true],
  ["39 hex", { a: `      - uses: actions/checkout@${H.slice(1)} # v7` }, true],
  ["no comment", { a: `      - uses: actions/checkout@${H}` }, true],
  ["local", { a: "      - uses: ./.github/actions/x" }, true],
  ["docker", { a: "      - uses: docker://alpine:3" }, true],
  ["two hashes", { a: `uses: o/r@${H} # v1`, b: `uses: O/R@${"b".repeat(40)} # v1` }, true],
  ["one hash, two ref names", { a: `uses: o/r@${H} # v1`, b: `uses: o/r@${"b".repeat(40)} # v2` }, false],
  ["pull_request_target", { a: "on:\n  pull_request_target:\n" }, true],
  ["flow mapping", { a: "      - { uses: actions/checkout@main }" }, true],
  ["quoted uses", { a: '      - "uses": actions/checkout@main' }, true],
  ["quoted trigger", { a: 'on:\n  "pull_request_target":\n' }, true],
  ["workflow_run list", { a: "on: [push, workflow_run]\n" }, true],
]) {
  if (check(files).length > 0 !== fails) {
    console.error(`actions-pinned self-test failed: ${name}`);
    process.exit(1);
  }
}

const root = process.argv[2] ?? fileURLToPath(new URL("../", import.meta.url));
const dir = join(root, ".github", "workflows");
const files = {};
for (const f of existsSync(dir)
  ? readdirSync(dir)
      .filter((f) => /\.ya?ml$/.test(f))
      .sort()
  : [])
  files[`.github/workflows/${f}`] = readFileSync(join(dir, f), "utf8");
const bad = check(files);
if (bad.length) {
  console.error(bad.join("\n"));
  process.exit(1);
}
if (Object.keys(files).length === 0) {
  console.error(`actions-pinned: no workflow in ${dir}`);
  process.exit(1);
}
console.log(`actions-pinned ok: ${Object.keys(files).length} workflows`);

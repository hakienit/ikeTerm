// Builds 2026-11-18-office-walk-chibi.html: today's Office (src/office, unchanged) with sample data, plus the walk-view
// patch (2026-11-18-office-walk-chibi.patch.js) applied at named anchors. One self-contained page that opens from disk.
// The app's files are read, never written. An anchor that no longer matches stops the build.
// Run from the repo root: node docs/ui-sandbox/2026-11-18-office-walk-chibi.build.mjs [--plain]
import fs from "node:fs";
const here = "docs/ui-sandbox/";
const read = (f) => fs.readFileSync(f, "utf8");
const plain = process.argv.includes("--plain"); // the Office as it is, without the patch
const stripImports = (s) => s.replace(/^import [^;]+;\n/gm, "");

let scene = stripImports(read("src/office/scene.js")).replace("export function mountOffice", "function mountOffice");
const chibi = stripImports(read("src/office/chibi.js")).replace("export function chibiLib", "function chibiLib");

// The patch is a list of blocks: `//@ <mode> <anchor>` then the code. Modes: before, after, replace. The anchor is one
// exact line (trimmed) of scene.js, or exact text for replace-all when it ends with " *".
if (!plain) {
  const blocks = read(here + "2026-11-18-office-walk-chibi.patch.js").split(/^\/\/@ /m).slice(1);
  for (const b of blocks) {
    const nl = b.indexOf("\n"), head = b.slice(0, nl), code = b.slice(nl + 1).replace(/\n+$/, "\n");
    const [, mode, rawAnchor] = /^(before|after|replace) (.+)$/.exec(head) ?? [];
    if (!mode) throw new Error("bad patch head: " + head);
    const all = rawAnchor.endsWith(" *"), anchor = all ? rawAnchor.slice(0, -2) : rawAnchor;
    const count = scene.split(anchor).length - 1;
    if (count === 0 || (!all && count !== 1)) throw new Error(`anchor matches ${count} times: ${anchor}`);
    if (mode === "replace") scene = scene.split(anchor).join(code.replace(/\n$/, ""));
    else {
      const at = scene.indexOf(anchor), ls = scene.lastIndexOf("\n", at) + 1, le = scene.indexOf("\n", at) + 1;
      scene = mode === "before" ? scene.slice(0, ls) + code + scene.slice(ls) : scene.slice(0, le) + code + scene.slice(le);
    }
  }
}

const html = `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<title>Office · đi bộ bằng chibi (sandbox)</title>
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
html, body { margin: 0; height: 100%; background: #0b0a10; overflow: hidden; }
#host { position: fixed; inset: 0; }
${read("src/office/office.css")}
</style>
<script type="importmap">
{ "imports": { "three": "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js", "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/" } }
</script>
</head>
<body>
<div id="host"></div>
<script type="module">
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
// ── src/office/chibi.js ──
const { chibiLib } = (() => {
${chibi}
return { chibiLib };
})();
// ── src/office/scene.js${plain ? "" : " + walk patch"} ──
${scene}
// ── sample data: 3 repos, 5 worktrees, 9 agents, 3 subagents, 3 monitors, 2 background sessions ──
const agent = (id, name, status, topic, branch, o = {}) => ({ id, name, status, topic, branch, cpu: null, subs: [], tasks: [], waitingFor: null, ask: null, queued: null, ...o });
const sub = (id, type, description) => ({ id, type, description, done: false });
const DATA = {
  projects: [
    { name: "ikeTerm", worktrees: [
      { name: "ikeTerm", branch: "main", ports: [{ port: 1420, command: "vite" }], agents: [
        agent("t1", "office-lag", "busy", "Vòng render Office bị nhân đôi", "main", { cpu: "12% · 340 MB" }),
        agent("t2", "sessions-panel", "waiting", "Cho phép chạy cargo test?", "main", { waitingFor: "permission", ask: { q: "Chạy cargo test?", options: ["Yes", "Yes, don't ask again", "No"] } }) ] },
      { name: "ikeTerm-walk", branch: "office-walk", ports: [], agents: [
        agent("t3", "walk-demo", "busy", "Dựng chế độ đi bộ bằng chibi", "office-walk", { subs: [sub("s1", "Explore", "tìm chỗ đặt phòng PM"), sub("s2", "Plan", "bộ va chạm 2D")] }),
        agent("t4", "review", "idle", "Xong: review PR #212", "office-walk") ] } ] },
    { name: "hba-fe", worktrees: [
      { name: "hba-fe", branch: "main", ports: [{ port: 3000, command: "next dev" }], agents: [
        agent("t5", "booking-form", "busy", "Form đặt lịch: validate ngày", "main", { subs: [sub("s3", "testing-expert", "ca biên múi giờ")] }),
        agent("t6", "i18n", "stuck", "Lặp 6 lần ở lỗi build locale", "main") ] },
      { name: "hba-fe-login", branch: "fix/login", ports: [], agents: [agent("t7", "login-redirect", "waiting", "Chọn 1 trong 2 cách sửa redirect", "fix/login", { waitingFor: "answer" })] } ] },
    { name: "test-bench", worktrees: [
      { name: "test-bench", branch: "main", ports: [], agents: [
        agent("t8", "e2e-flaky", "shell", "Chờ lệnh nền: playwright test", "main", { tasks: [{ id: "k1", description: "npx playwright test", running: true }] }),
        agent("t9", "perf-probe", "idle", "Xong: đo WebKit 30 fps", "main") ] } ] },
  ],
  yard: [agent("bg:1", "nightly-bench", "busy", "Chạy nền: benchmark đêm", "main"), agent("bg:2", "deps-audit", "idle", "Chạy nền: xong audit phụ thuộc", "main")],
  monitors: [
    { id: "m1", name: "Jira HBA sprint", project: "hba-fe", kind: "Issue / ticket", tool: "Jira", params: "project = HBA", every: "2 phút", state: "ok", error: null, targetId: "t5", targetName: "booking-form", deliver: "inbox", last: "09:12" },
    { id: "m2", name: "MR chờ review", project: "ikeTerm", kind: "Review", tool: "GitLab", params: "reviewer = me", every: "5 phút", state: "ok", error: null, targetId: "t4", targetName: "review", deliver: "inbox", last: "09:10" },
    { id: "m3", name: "CI main", project: "test-bench", kind: "CI/CD", tool: "GitLab", params: "ref = main", every: "1 phút", state: "error", error: "Pipeline #9912 đỏ ở e2e", targetId: "t8", targetName: "e2e-flaky", deliver: "auto", last: "09:13" },
  ],
};
const log = (...a) => console.log("[office]", ...a);
const office = mountOffice(document.getElementById("host"), {
  send: (id, text) => log("send", id, text), answer: (id, i) => log("answer", id, i), act: (id, a) => log("act", id, a),
  stopTask: (id, t) => log("stopTask", id, t), assign: (wt, a, p) => log("assign", wt, a, p),
  session: async () => ({ model: "claude-fable-5-2", effort: "high", contextUsed: 82000, contextLimit: 200000, started: Date.now() - 36e5, lastActivity: Date.now() - 4e4, messages: [{ role: "user", text: "Dữ liệu mẫu của sandbox." }, { role: "agent", text: "Đây là trang thử, chưa nối với agent thật." }] }),
  confirm: async (m) => confirm(m), playerOrigin: async () => null, monitor: (id, a) => log("monitor", id, a),
}, { lang: "vi", mode: "3d", appTheme: "midnight" });
office.update(DATA);
window.__office = office;
</script>
</body>
</html>
`;
const out = here + (plain ? "2026-11-18-office-plain.html" : "2026-11-18-office-walk-chibi.html");
fs.writeFileSync(out, html);
console.log(out, (html.length / 1024) | 0, "KB");

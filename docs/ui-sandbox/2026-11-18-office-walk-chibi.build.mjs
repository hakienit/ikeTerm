// Builds 2026-11-18-office-walk-chibi.html: the app's Office (src/office, read and never written) with sample data, as
// one page that opens from disk. The walk view, maps and people were a patch here until 2026-11-18; they now live in
// src/office/scene.js, and this page is the harness the check scripts drive.
// Run from the repo root: node docs/ui-sandbox/2026-11-18-office-walk-chibi.build.mjs
import fs from "node:fs";
const here = "docs/ui-sandbox/";
const read = (f) => fs.readFileSync(f, "utf8");
const stripImports = (s) => s.replace(/^import [^;]+;\n/gm, "");

const scene = stripImports(read("src/office/scene.js")).replace(/^export /gm, "");
const chibi = stripImports(read("src/office/chibi.js")).replace("export function chibiLib", "function chibiLib");
const ambience = read("src/office/ambience.js").replace(/^export /gm, "");
// each map file's default export becomes mapStrip, mapLoft, ... as scene.js imports it
const maps = fs
  .readdirSync("src/office/maps")
  .map((f) => stripImports(read("src/office/maps/" + f)).replace("export default", `const map${f[0].toUpperCase()}${f.slice(1, -3)} =`))
  .join("\n");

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
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js"; // chibi.js
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
// ── src/office/chibi.js ──
const { chibiLib } = (() => {
${chibi}
return { chibiLib };
})();
// ── src/office/ambience.js ──
${ambience}
// ── src/office/maps/ ──
${maps}
// ── src/office/scene.js ──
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
}, { lang: "vi", mode: "3d", appTheme: "midnight", assets: "../../public/office/", debug: true });
office.update(DATA);
window.__office = office;
</script>
</body>
</html>
`;
const out = here + "2026-11-18-office-walk-chibi.html";
fs.writeFileSync(out, html);
console.log(out, (html.length / 1024) | 0, "KB");

// Office view: agents as chibis in a 3D office. Ported from the approved previews
// docs/ui-sandbox/2026-11-13-office-chibi-themes.html and 2026-11-16-office-monitor.html (lobby, Monitor room);
// src/components/OfficeView.tsx feeds it data.
// Plain JS like the preview; its types live in scene.d.ts.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { chibiLib } from "./chibi.js";
import "./office.css";

const MARKUP = `<div id="of-app">
  <main>
    <canvas id="of-c" tabindex="0" aria-label="Văn phòng chibi của các agent. Bấm vào một nhân vật để xem chi tiết."></canvas>
    <nav id="of-hud" aria-label="Office">
      <div class="grp" role="group" aria-labelledby="of-hLook"><span class="h" id="of-hLook">Giao diện</span>
        <div class="dd" id="of-theme"></div><div class="dd" id="of-ctype"></div></div>
      <button class="chip" id="of-assign" style="color:var(--acc);border-color:var(--acc)">+ Giao việc</button>
      <div class="grp" role="group" aria-labelledby="of-hRooms"><span class="h" id="of-hRooms">Phòng</span>
        <button class="chip" id="of-fit">Toàn cảnh</button>
        <span id="of-roomChips" style="display:contents"></span></div>
      <div class="grp" role="group" aria-labelledby="of-hSet"><span class="h" id="of-hSet">Cài đặt</span>
        <button class="chip" id="of-walk" aria-pressed="true">Đi lại: bật</button>
        <button class="chip" id="of-sound" aria-pressed="true">Âm báo: bật</button>
        <button class="chip" id="of-music" aria-expanded="false" aria-controls="of-player">♪ Nhạc</button>
        <button class="chip" id="of-help" aria-expanded="false" aria-controls="of-legend">? Chú thích</button></div>
    </nav>
    <div id="of-legend" hidden>
      <span class="chip"><span class="dot" style="background:var(--busy)"></span>busy: gõ phím</span>
      <span class="chip"><span class="dot" style="background:var(--waiting)"></span>waiting: bóng thoại !</span>
      <span class="chip"><span class="dot" style="background:var(--shell)"></span>shell: canh lọ thuốc</span>
      <span class="chip"><span class="dot" style="background:var(--error)"></span>stuck: hào quang đỏ</span>
      <span class="chip"><span class="dot" style="background:var(--idle)"></span>idle: ngủ gật Zz</span>
      <span class="chip">chibi nhỏ trước bàn = subagent / tác vụ nền của agent đó (mỗi cái 1 chibi)</span>
      <span class="chip">cầm bảng = subagent · laptop = bash · kính lúp = monitor · sách = workflow</span>
      <span class="chip">đèn lồng = port dev server</span>
      <span class="chip">cùng worktree: nói tại chỗ · cùng room: main đi bộ sang · khác room: culi chạy việc</span>
      <span class="chip"><span class="dot" style="background:#7c7cf5"></span>giao việc cho subagent</span>
      <span class="chip"><span class="dot" style="background:#3ecf8e"></span>subagent trả kết quả</span>
      <span class="chip"><span class="dot" style="background:#f5a524"></span>session nhắn session</span>
      <span class="chip"><span class="dot" style="background:#c084fc"></span>worktree merge</span>
      <span class="chip">1 phòng = 1 project · 1 góc = 1 worktree · sân sau = session --bg</span>
      <span class="chip">Một tầng văn phòng: sảnh · phòng các project · phòng Monitor, nối bằng một hành lang; sân sau chạy dọc phía trước</span>
      <span class="chip">Phòng Monitor: mỗi monitor 1 người canh, đèn = trạng thái (xanh chạy, vàng có sự kiện, đỏ lỗi, xám tạm dừng)</span>
      <span class="chip">Culi mũ cam (ở sảnh) chạy tin giữa các phòng · culi mũ xanh (ở phòng Monitor) mang sự kiện tới session đích</span>
    </div>
    <div id="of-labels"></div>
    <section id="of-player" hidden aria-label="YouTube">
      <div class="main">
        <div class="grip" id="of-ytGrip" role="separator" aria-label="Kéo để đổi cỡ" title="Kéo để đổi cỡ"></div>
        <div class="bar" id="of-ytBar"><button type="button" class="ic add" id="of-ytAdd" aria-label="Thêm link YouTube" title="Thêm link YouTube" aria-expanded="false" aria-controls="of-ytForm"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg></button>
          <span class="now" id="of-ytNow">♪</span>
          <form id="of-ytForm" hidden><input id="of-ytUrl" type="url" placeholder="Dán link YouTube rồi Enter" aria-label="Dán link YouTube rồi Enter"></form>
          <button type="button" class="ic" id="of-ytPrev" aria-label="Bài trước" title="Bài trước"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 20 9 12l10-8v16Z"/><path d="M5 19V5"/></svg></button><button type="button" class="ic" id="of-ytNext" aria-label="Bài sau" title="Bài sau"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 4 10 8-10 8V4Z"/><path d="M19 5v14"/></svg></button>
          <button type="button" class="ic" id="of-ytShuffle" aria-pressed="false" aria-label="Phát ngẫu nhiên" title="Phát ngẫu nhiên"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 14 4 4-4 4"/><path d="m18 2 4 4-4 4"/><path d="M2 18h1.97a4 4 0 0 0 3.3-1.7l5.46-8.6a4 4 0 0 1 3.3-1.7H22"/><path d="M2 6h1.97a4 4 0 0 1 3.3 1.7l.5.8"/><path d="M22 18h-6.04a4 4 0 0 1-3.3-1.8l-.5-.7"/></svg></button>
          <button type="button" class="ic" id="of-ytSideBtn" aria-label="Danh sách nhạc đã lưu" title="Danh sách nhạc đã lưu" aria-controls="of-ytSide" aria-expanded="true"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M3 12h18"/><path d="M3 18h12"/></svg></button>
          <button type="button" class="ic" id="of-ytMin" aria-label="Thu nhỏ" title="Thu nhỏ"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/></svg></button><button type="button" class="ic" id="of-ytStop" aria-label="Tắt nhạc" title="Tắt nhạc"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button></div>
        <div id="of-ytFrame"></div>
        <span class="hint" id="of-ytMsg"></span>
      </div>
      <aside id="of-ytSide" aria-label="Danh sách nhạc đã lưu"><div class="h">Đã lưu</div><ul id="of-ytList"></ul></aside>
    </section>
    <div id="of-asks" aria-label="Agent đang hỏi"></div>
    <div id="of-card" role="dialog" aria-label="Chi tiết agent"></div>
    <div id="of-monCard" role="dialog" aria-label="Monitor"></div>
    <dialog id="of-assignDlg" aria-labelledby="of-assignTitle">
      <form method="dialog" id="of-assignForm">
        <h3 id="of-assignTitle">Giao việc cho agent mới</h3>
        <div class="field"><span>Worktree</span><div class="dd" id="of-aWt"></div></div>
        <div class="field"><span>Agent</span><div class="dd" id="of-aAgent"></div></div>
        <label>Việc cần làm<textarea id="of-aPrompt" rows="4" required placeholder="Ví dụ: viết e2e test cho Office view"></textarea></label>
        <p class="hint">Mở tab agent mới trong worktree đó, dán prompt khi agent sẵn sàng. Một bàn mới xuất hiện trong góc worktree.</p>
        <div class="actions"><button value="cancel" formnovalidate>Huỷ</button><button value="ok" class="primary">Giao việc</button></div>
      </form>
    </dialog>
    <div id="of-note" hidden>Kéo trái để xoay, kéo phải hoặc 2 ngón để di chuyển, cuộn để zoom. Bấm tên phòng để bay tới. Toàn bộ hình vẽ bằng code, không có asset. Chỉ vẽ khi có thay đổi, tối đa 30 fps.</div>
  </main>
  <footer id="of-timeline">
    <button id="of-play" aria-label="Phát lại">▶</button>
    <span class="chip" id="of-tLabel">bây giờ</span>
    <input type="range" id="of-t" min="-1800" max="0" step="5" value="0" aria-label="Thời điểm (30 phút qua)">
    <span class="chip">−30 phút … bây giờ</span>
  </footer>
</div>`;
const FONTS =
  "https://fonts.googleapis.com/css2?family=Cinzel:wght@500;700&family=UnifrakturMaguntia&family=Nunito:wght@600;800&family=Orbitron:wght@600;700&family=Shippori+Mincho:wght@600;700&display=swap";
let mounts = 0;

export function mountOffice(root, callbacks, options) {
  const uid = ++mounts;
  if (!document.querySelector(`link[href="${FONTS}"]`)) document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: FONTS }));
  root.classList.add("office-root");
  root.innerHTML = MARKUP;
  const $ = (id) => root.querySelector(`[id="of-${id}"]`);
  const CH = chibiLib();
  // Everything that outlives a call is tracked here, so destroy() can undo it.
  let active = true;
  const cleanups = [],
    timers = new Set(),
    stale = []; // geometries and materials of the last world, disposed after the next frame (see disposeStale)
  const every = (fn, ms) => {
    const h = setInterval(() => {
      if (active) fn();
    }, ms);
    timers.add(() => clearInterval(h));
    return h;
  };
  const later = (fn, ms) => {
    const h = setTimeout(fn, ms);
    timers.add(() => clearTimeout(h));
    return h;
  };
  const onDoc = (type, fn, opts) => {
    document.addEventListener(type, fn, opts);
    cleanups.push(() => document.removeEventListener(type, fn, opts));
  };
  const offDoc = (type, fn, opts) => document.removeEventListener(type, fn, opts);
  const onWin = (type, fn, opts) => {
    window.addEventListener(type, fn, opts);
    cleanups.push(() => window.removeEventListener(type, fn, opts));
  };

  // ---------- i18n: same scheme as src/lib/translate.ts (the key is the Vietnamese text, English falls back to it) ----------
  // Language is set once in ikeTerm's Settings (localStorage "iketerm.lang"); the preview also takes ?lang=en.
  let LANG = options.lang === "en" ? "en" : "vi";
  const EN = {
    "Một tầng văn phòng: sảnh · phòng các project · phòng Monitor, nối bằng một hành lang; sân sau chạy dọc phía trước":
      "One office floor: lobby · project rooms · Monitor room, joined by a corridor; the yard runs along the front",
    "Phòng Monitor: mỗi monitor 1 người canh, đèn = trạng thái (xanh chạy, vàng có sự kiện, đỏ lỗi, xám tạm dừng)":
      "Monitor room: one watcher per monitor, lamp = state (green running, amber event, red error, grey paused)",
    "Culi mũ cam (ở sảnh) chạy tin giữa các phòng · culi mũ xanh (ở phòng Monitor) mang sự kiện tới session đích":
      "Orange-cap runner (lobby) carries messages between rooms · blue-cap runner (Monitor room) takes events to the target session",
    Sảnh: "Lobby",
    "Sảnh · lễ tân": "Lobby · reception",
    "Phòng họp": "Meeting room",
    "Phòng Monitor": "Monitor room",
    "Chưa có monitor": "No monitors yet",
    "● {n} monitor đang chạy": "● {n} monitors running",
    "▲ {n} lỗi": "▲ {n} errors",
    "có sự kiện": "event",
    lỗi: "error",
    "tạm dừng": "paused",
    Params: "Params",
    "Chu kỳ": "Interval",
    "Gửi tới": "Sends to",
    "Lần chạy cuối": "Last run",
    "Sự kiện gần đây": "Recent events",
    "Chưa có sự kiện.": "No events yet.",
    "tự gửi": "auto-send",
    "hộp thư": "inbox",
    "Chạy ngay": "Run now",
    "Tạm dừng": "Pause",
    "Tiếp tục": "Resume",
    "Sửa…": "Edit…",
    Đóng: "Close",
    "Mở monitor": "Open monitor",
    "Đã nhận": "Got it",
    "Phương án": "Mode",
    "4D · có thời gian": "4D · with time",
    "3D · chỉ hiện tại": "3D · now only",
    "cần bạn": "need you",
    "đang chạy": "running",
    "Ngôn ngữ": "Language",
    "Văn phòng chibi của các agent. Bấm vào một nhân vật để xem chi tiết.": "Chibi office of your agents. Click a character for details.",
    "+ Giao việc": "+ Assign task",
    "Toàn cảnh": "Overview",
    "giảm chuyển động": "reduce motion",
    "sân sau": "Yard",
    "busy: gõ phím": "busy: typing",
    "waiting: bóng thoại !": "waiting: speech bubble !",
    "shell: canh lọ thuốc": "shell: watching a potion",
    "stuck: hào quang đỏ": "stuck: red aura",
    "idle: ngủ gật Zz": "idle: dozing Zz",
    "chibi nhỏ trước bàn = subagent / tác vụ nền của agent đó (mỗi cái 1 chibi)":
      "small chibis at a desk = that agent's subagents and background tasks (one each)",
    "cầm bảng = subagent · laptop = bash · kính lúp = monitor · sách = workflow":
      "clipboard = subagent · laptop = bash · magnifier = monitor · books = workflow",
    "đèn lồng = port dev server": "lantern = dev server port",
    "1 phòng = 1 project · 1 góc = 1 worktree · sân sau = session --bg": "1 room = 1 project · 1 corner = 1 worktree · yard = --bg sessions",
    "Agent đang hỏi": "Agents asking",
    "Đã lưu": "Saved",
    "Phát ngẫu nhiên": "Shuffle",
    "Thêm link YouTube": "Add a YouTube link",
    "Dán link YouTube rồi Enter": "Paste a YouTube link and press Enter",
    "Kéo để đổi cỡ": "Drag to resize",
    Phòng: "Rooms",
    "Cài đặt": "Settings",
    "? Chú thích": "? Legend",
    "Giao diện": "Appearance",
    "Theo ikeTerm": "Follow ikeTerm",
    "Đang tải…": "Loading…",
    "Chưa có hội thoại.": "No conversation yet.",
    "Session chạy nền: mở bằng claude attach.": "Background session: open it with claude attach.",
    "Đi lại: bật": "Walking: on",
    "Đi lại: tắt": "Walking: off",
    "Âm báo: bật": "Alerts: on",
    "Âm báo: tắt": "Alerts: off",
    "♪ Nhạc": "♪ Music",
    "Dán link YouTube (video hoặc playlist)": "Paste a YouTube link (video or playlist)",
    Phát: "Play",
    "Tắt nhạc": "Stop music",
    "Xoá khỏi danh sách": "Remove from list",
    "Chưa có bài nào": "Nothing saved yet",
    "Đã lưu ({n})": "Saved ({n})",
    "Bài trước": "Previous",
    "Bài sau": "Next",
    "Thu nhỏ": "Minimise",
    "Mở rộng": "Expand",
    Nhạc: "Music",
    "YouTube không phát khi mở file trực tiếp (lỗi 153). Mở qua http://localhost.":
      "YouTube will not play from a file:// page (error 153). Open it over http://localhost.",
    "Danh sách nhạc đã lưu": "Saved music",
    "Link YouTube không hợp lệ.": "Not a YouTube link.",
    Culi: "Runner",
    "Viết test cho phần này nhé": "Write tests for this part",
    "Ok, làm ngay!": "On it!",
    "Đọc giúp tôi module auth": "Read the auth module for me",
    "Để em xem": "Let me look",
    "Xong rồi ✓ 12 test pass": "Done ✓ 12 tests pass",
    "Tuyệt, cảm ơn!": "Great, thanks!",
    "Tìm ra lỗi rồi!": "Found the bug!",
    "Gửi tôi chi tiết nhé": "Send me the details",
    "API leave đổi field à?": "Did the leave API change a field?",
    "Đúng, xem MR !214": "Yes, see MR !214",
    "Branch main mới chưa?": "Is main up to date?",
    "Vừa merge xong": "Just merged",
    "Cho mượn port 3000?": "Can I have port 3000?",
    "Lấy 3001 nhé": "Take 3001",
    "☕ Cà phê thôi": "☕ Coffee time",
    "Mèo ơi ♥": "Hi kitty ♥",
    "Duỗi người~": "Stretch~",
    "Hết việc rồi!": "All done!",
    "Trưa nay ăn gì?": "Lunch?",
    "Phở nhé 🍜": "Pho! 🍜",
    "Làm ván bóng bàn!": "Ping-pong?",
    "giao việc cho subagent": "main hands work to a subagent",
    "cùng worktree: nói tại chỗ · cùng room: main đi bộ sang · khác room: culi chạy việc":
      "same worktree: talk in place · same room: the main walks over · other room: the runner carries it",
    "subagent trả kết quả": "subagent returns its result",
    "session nhắn session": "session messages a session",
    "worktree merge": "worktree merge",
    "Chi tiết agent": "Agent details",
    "Giao việc cho agent mới": "Assign a task to a new agent",
    "Việc cần làm": "Task",
    "Ví dụ: viết e2e test cho Office view": "e.g. write e2e tests for the Office view",
    "Mở tab agent mới trong worktree đó, dán prompt khi agent sẵn sàng. Một bàn mới xuất hiện trong góc worktree.":
      "Opens a new agent tab in that worktree and pastes the prompt once the agent is ready. A new desk appears in the worktree's corner.",
    Huỷ: "Cancel",
    "Giao việc": "Assign",
    "+ Worktree mới…": "+ New worktree…",
    "Dữ liệu mẫu.": "Sample data.",
    "Kéo trái để xoay, kéo phải hoặc 2 ngón để di chuyển, cuộn để zoom. Bấm tên phòng để bay tới. Toàn bộ hình vẽ bằng code, không có asset. Chỉ vẽ khi có thay đổi, tối đa 30 fps.":
      "Left-drag to orbit, right-drag or two fingers to pan, scroll to zoom. Click a room name to fly there. Everything is drawn in code, no assets. Draws only on change, 30 fps at most.",
    "bây giờ": "now",
    "−30 phút … bây giờ": "−30 min … now",
    "Phát lại": "Replay",
    "{n} phút trước": "{n} min ago",
    "Thời điểm (30 phút qua)": "Time (last 30 minutes)",
    "Theo theme ikeTerm": "Follow ikeTerm theme",
    "Chủ đề riêng": "Themed sets",
    "app đang dùng": "current",
    Office: "Office",
    Chibi: "Chibi",
    "SD cổ điển": "Classic SD",
    "2 đầu": "2 heads tall",
    "đầu to, mắt chấm": "big head, dot eyes",
    "tai + đuôi thú": "animal ears + tail",
    "tròn như bánh nếp": "round rice cake",
    "Thú bông": "Plush animal",
    "khối vuông": "blocky",
    "Robot mini": "Mini robot",
    "Sân sau": "Yard",
    "đang animate (≤30)": "animating (≤30)",
    "đứng yên": "still",
    Subagent: "Subagent",
    "Lệnh bash nền": "Background bash",
    xong: "done",
    "của {p}": "of {p}",
    "Xem output": "View output",
    Stop: "Stop",
    "Hội thoại với {n}": "Conversation with {n}",
    "Cần bạn:": "Needs you:",
    "{n} đang làm…": "{n} is working…",
    "1 prompt chờ:": "1 queued prompt:",
    "Trả lời agent…": "Answer the agent…",
    Gửi: "Send",
    "Cho phép": "Allow",
    "Luôn cho phép": "Always allow",
    "Từ chối": "Deny",
    "Sửa file src/lib/telex.ts?": "Edit src/lib/telex.ts?",
    "Gắn nhãn issue #231 thế nào?": "How should issue #231 be labelled?",
    Chat: "Chat",
    "Chi tiết": "Details",
    Model: "Model",
    Effort: "Effort",
    Context: "Context",
    "CPU · RAM": "CPU · RAM",
    Nhánh: "Branch",
    "Thời gian chạy": "Uptime",
    "Hoạt động cuối": "Last activity",
    Compact: "Compact",
    Handoff: "Handoff",
    Clear: "Clear",
    Exit: "Exit",
    "Mở tab": "Open tab",
    "Đã thoát": "Exited",
    "Xoá toàn bộ hội thoại của {n}? Không hoàn tác được.": "Clear {n}'s whole conversation? This cannot be undone.",
    "Thoát session {n}? Tab vẫn mở, có thể resume sau.": "Exit {n}'s session? The tab stays open and can be resumed later.",
    "Tiếp tục việc của {n}: {t}": "Continue {n}'s work: {t}",
    "Đã nén context: {a} → {b}": "Context compacted: {a} → {b}",
    "Đã dừng theo yêu cầu.": "Stopped on request.",
    "Subagents ({n})": "Subagents ({n})",
    "Tác vụ nền ({n})": "Background tasks ({n})",
    Dừng: "Stop",
    "Dừng lệnh nền này. Agent và các lệnh khác vẫn chạy.": "Stops this background command. The agent and its other commands keep running.",
    "Xong. Đã cập nhật và chạy kiểm tra, tất cả pass.": "Done. Updated and ran the checks, all pass.",
    "Đã xong việc: {t}": "Finished: {t}",
    "Chat…": "Chat…",
    "Mở chat": "Open chat",
    "{n} hỏi": "{n} asks",
    "chạy nền": "background",
    "{m} phút": "{m} min",
    "vừa xong": "just now",
  };
  function tr(key, params) {
    let t = LANG === "en" ? (EN[key] ?? key) : key;
    return params ? t.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? "")) : t;
  }
  /** Translates the plain text nodes and labels under `root` whose Vietnamese text is a key. Static markup only; dynamic text calls tr(). */
  function localize(root) {
    if (LANG === "vi") return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) {
      const k = n.nodeValue.trim();
      if (k && EN[k]) n.nodeValue = n.nodeValue.replace(k, EN[k]);
    }
    for (const el of root.querySelectorAll("[aria-label],[placeholder],[title]"))
      for (const a of ["aria-label", "placeholder", "title"]) {
        const v = el.getAttribute(a);
        if (v && EN[v]) el.setAttribute(a, EN[v]);
      }
  }
  localize(root);

  // ---------- themes ----------
  const THEMES = {
    gothic: {
      kit: "gothic",
      name: "Gothic",
      font: "Cinzel",
      brand: "UnifrakturMaguntia",
      window: "arch",
      glassStyle: "stained",
      lamp: "candles",
      familiar: "bat",
      famLabel: "dơi",
      decor: "candelabra",
      ui: {
        "--bg": "#0c0810",
        "--side": "#140d19",
        "--card": "#1b1222",
        "--line": "#3a2443",
        "--text": "#efe6f2",
        "--mut": "#a993b3",
        "--acc": "#c2185b",
        "--gold": "#d9b26a",
      },
      sky: 0x0c0810,
      hemi: [0xb79ae0, 0x2a1a33],
      light: 0xffb36b,
      flame: 0xffb347,
      floor: ["#2e2335", "#3d2f48", "checker"],
      wall: [0x8a70a0, "brick"],
      trim: 0xd9b26a,
      rug: ["#4a1430", "#d9b26a"],
      plant: 0x3b2a4a,
      glass: ["#c2185b", "#7a1040", "#d9b26a", "#5a1a6e", "#26a69a"],
      ground: ["#1f2a22", "#26332a"],
      wood: [0x3a2418, 0x24160f],
      skin: 0xf6e4e9,
      iris: 0xc2185b,
      looks: [
        { hair: 0xd8d4e8, outfit: 0x15111c, accent: 0xc2185b, hat: "witch", tails: false },
        { hair: 0x1a1420, outfit: 0x3b1f4a, accent: 0xe0e0e0, hat: "bow", tails: true },
        { hair: 0xf2eef7, outfit: 0x1b2340, accent: 0x7e57c2, hat: "cat", tails: false },
        { hair: 0x9e1b32, outfit: 0x120c12, accent: 0xd9b26a, hat: "crown", tails: true },
        { hair: 0xb9a6e0, outfit: 0x1a1a22, accent: 0xc2185b, hat: "bow", tails: false },
        { hair: 0x2b2233, outfit: 0x2a2730, accent: 0x9a8aa8, hat: "none", tails: false },
      ],
    },
    sweet: {
      kit: "sweet",
      name: "Sweet Lolita",
      exposure: 0.85,
      font: "Nunito",
      window: "round",
      glassStyle: "stained",
      lamp: "pendant",
      familiar: "bunny",
      famLabel: "thỏ",
      decor: "cake",
      ui: {
        "--bg": "#1e1520",
        "--side": "#2a1d2c",
        "--card": "#342437",
        "--line": "#5a3f5e",
        "--text": "#fff3f8",
        "--mut": "#d4b5cc",
        "--acc": "#ff6fa3",
        "--gold": "#ffc8dd",
      },
      sky: 0x3a2a40,
      hemi: [0xfff0f7, 0x6a4a6a],
      light: 0xfff0f5,
      flame: 0xffd27a,
      floor: ["#f5d7e5", "#fcecf3", "checker"],
      wall: [0xffe3ee, "panel"],
      trim: 0xffffff,
      rug: ["#bde0fe", "#ffffff"],
      plant: 0x9bd8b4,
      glass: ["#ffc8dd", "#bde0fe", "#cdb4db", "#fff1a8", "#caffbf"],
      ground: ["#bfe8c9", "#d3f2da"],
      wood: [0xf3d9c6, 0xe8c4ad],
      skin: 0xfff0ea,
      iris: 0x6a4cff,
      looks: [
        { hair: 0xffb6d3, outfit: 0xffe0ee, accent: 0xff6fa3, hat: "bunny", tails: true },
        { hair: 0xfff1b8, outfit: 0xd6ecff, accent: 0x7aa7ff, hat: "bow", tails: false },
        { hair: 0xc8b6ff, outfit: 0xf3e8ff, accent: 0xa78bfa, hat: "crown", tails: true },
        { hair: 0xa8e6cf, outfit: 0xfff5e6, accent: 0x5fb89a, hat: "bow", tails: false },
        { hair: 0x8a5a44, outfit: 0xffd6e0, accent: 0xff6fa3, hat: "cat", tails: true },
        { hair: 0xffffff, outfit: 0xe8f4ff, accent: 0xff9ec4, hat: "halo", tails: false },
      ],
    },
    vampire: {
      kit: "vampire",
      name: "Vampire Night",
      font: "Cinzel",
      brand: "UnifrakturMaguntia",
      window: "arch",
      glassStyle: "stained",
      lamp: "candles",
      familiar: "bat",
      famLabel: "dơi",
      decor: "coffin",
      ui: {
        "--bg": "#08040a",
        "--side": "#120709",
        "--card": "#1c0b10",
        "--line": "#4a1a24",
        "--text": "#f5e6e8",
        "--mut": "#b38c94",
        "--acc": "#d4143c",
        "--gold": "#e8b04a",
      },
      sky: 0x08040a,
      hemi: [0xd08aa0, 0x200a10],
      light: 0xff6b5b,
      flame: 0xff6040,
      floor: ["#22100f", "#331816", "checker"],
      wall: [0x8a4a55, "brick"],
      trim: 0x9e1b32,
      rug: ["#5c0a1c", "#e8b04a"],
      plant: 0x2a0a12,
      glass: ["#9e1b32", "#3a0a12", "#e8b04a", "#5c0a1c", "#1a0a0e"],
      ground: ["#1a1414", "#221a1a"],
      wood: [0x2a1010, 0x1a0808],
      skin: 0xf4e6e8,
      iris: 0xff1f3d,
      looks: [
        { hair: 0x0e0a10, outfit: 0x1a0508, accent: 0xd4143c, hat: "horns", tails: false, cape: true },
        { hair: 0xeeeeee, outfit: 0x2a0a14, accent: 0xe8b04a, hat: "crown", tails: true, cape: true },
        { hair: 0x6a0a1c, outfit: 0x120608, accent: 0xd4143c, hat: "bow", tails: true },
        { hair: 0x2a1a2a, outfit: 0x30101c, accent: 0xe8b04a, hat: "horns", tails: false, cape: true },
        { hair: 0xd8c8b0, outfit: 0x1a0a0e, accent: 0x9e1b32, hat: "none", tails: true },
        { hair: 0x3a0a14, outfit: 0x0e0608, accent: 0xd4143c, hat: "witch", tails: false },
      ],
    },
    cyber: {
      kit: "cyber",
      name: "Cyber-goth",
      font: "Orbitron",
      window: "rect",
      glassStyle: "screen",
      lamp: "neon",
      familiar: "drone",
      famLabel: "drone",
      decor: "neon",
      ui: {
        "--bg": "#05060c",
        "--side": "#0a0c18",
        "--card": "#101428",
        "--line": "#23305a",
        "--text": "#e6f6ff",
        "--mut": "#8aa0c8",
        "--acc": "#ff2bd6",
        "--gold": "#00f0ff",
      },
      sky: 0x05060c,
      hemi: [0x8a9cff, 0x10101e],
      light: 0x9a7cff,
      flame: 0x00f0ff,
      floor: ["#0f1326", "#151b34", "grid"],
      wall: [0x4a5590, "panel"],
      trim: 0x00f0ff,
      rug: ["#1a0a2e", "#ff2bd6"],
      plant: 0x00c8a0,
      glass: ["#00f0ff", "#ff2bd6", "#7b2bff", "#0a0a1a", "#2bff88"],
      ground: ["#0a0e1a", "#0f1424"],
      wood: [0x1a1e30, 0x101424],
      skin: 0xf0e8ff,
      iris: 0x00f0ff,
      looks: [
        { hair: 0x00f0ff, outfit: 0x0a0a12, accent: 0xff2bd6, hat: "headset", tails: true },
        { hair: 0xff2bd6, outfit: 0x12101e, accent: 0x00f0ff, hat: "cat", tails: false },
        { hair: 0x101018, outfit: 0x1a1030, accent: 0x2bff88, hat: "horns", tails: true },
        { hair: 0xeeeeff, outfit: 0x0a0a12, accent: 0x7b2bff, hat: "headset", tails: false },
        { hair: 0x7b2bff, outfit: 0x101020, accent: 0x00f0ff, hat: "none", tails: true },
        { hair: 0x2bff88, outfit: 0x0e0e18, accent: 0xff2bd6, hat: "cat", tails: false },
      ],
    },
    miko: {
      kit: "miko",
      name: "Miko Shrine",
      exposure: 1.2,
      font: "Shippori Mincho",
      window: "rect",
      glassStyle: "shoji",
      lamp: "lanterns",
      familiar: "fox",
      famLabel: "hồ ly",
      decor: "lantern",
      ui: {
        "--bg": "#120a0a",
        "--side": "#1a0f0e",
        "--card": "#241614",
        "--line": "#4a2a24",
        "--text": "#fbf0e6",
        "--mut": "#c8a898",
        "--acc": "#c62828",
        "--gold": "#f0c674",
      },
      sky: 0x1a0f12,
      hemi: [0xffe0c0, 0x3a2018],
      light: 0xffcf8a,
      flame: 0xffb050,
      floor: ["#b9ab72", "#c6b880", "tatami"],
      wall: [0xf3e8d4, "shoji"],
      trim: 0xc62828,
      rug: ["#7a1010", "#f0c674"],
      plant: 0x4a7a3a,
      glass: ["#fff5e0", "#f5e6c8", "#ffe7c0", "#fff0d8"],
      ground: ["#5a6a3a", "#667845"],
      wood: [0x6a3a20, 0x4a2814],
      skin: 0xfbe9df,
      iris: 0x8b1a1a,
      looks: [
        { hair: 0x141014, outfit: 0xffffff, accent: 0xc62828, hat: "bow", tails: true, hakama: true },
        { hair: 0xeeeeee, outfit: 0xffffff, accent: 0xc62828, hat: "cat", tails: false, hakama: true },
        { hair: 0x8a3a1a, outfit: 0xfff5f0, accent: 0xc62828, hat: "bow", tails: false, hakama: true },
        { hair: 0x2a1a30, outfit: 0xffffff, accent: 0x7a1010, hat: "none", tails: true, hakama: true },
        { hair: 0xf0b070, outfit: 0xffffff, accent: 0xc62828, hat: "cat", tails: true, hakama: true },
        { hair: 0x1a1a1a, outfit: 0xf8f0ff, accent: 0x6a3aa0, hat: "halo", tails: false, hakama: true },
      ],
    },
  };

  // The default: follow ikeTerm's own theme (src/lib/themes.ts palettes), in a plain modern studio.
  const APP = {
    midnight: [
      "Midnight Indigo",
      {
        bg: "#0b0b10",
        side: "#0e0e14",
        sel: "#1a1a24",
        text: "#ececf1",
        mut: "#9a9aa8",
        acc: "#7c7cf5",
        wait: "#f5a524",
        busy: "#3ecf8e",
        shell: "#8b8bf7",
        err: "#f87171",
      },
      true,
    ],
    amber: [
      "Graphite Amber",
      {
        bg: "#121212",
        side: "#161616",
        sel: "#1f1d18",
        text: "#e8e6e1",
        mut: "#a09d96",
        acc: "#ffb000",
        wait: "#ffb000",
        busy: "#7fd962",
        shell: "#6cb6ff",
        err: "#ff6b6b",
      },
      true,
    ],
    frost: [
      "Frost Glass",
      {
        bg: "#0a1215",
        side: "#0f1b20",
        sel: "#16282e",
        text: "#e6f3f2",
        mut: "#8fb0b0",
        acc: "#4fd1c5",
        wait: "#ffbf5a",
        busy: "#5fe3a1",
        shell: "#79b8ff",
        err: "#ff8a8a",
      },
      true,
    ],
    paper: [
      "Paper Light",
      {
        bg: "#f4efe6",
        side: "#ede7db",
        sel: "#e3dccd",
        text: "#2a2118",
        mut: "#6e6354",
        acc: "#c2542d",
        wait: "#b7791f",
        busy: "#2f855a",
        shell: "#3b6fb6",
        err: "#c53030",
      },
      false,
    ],
    dusk: [
      "Dusk Rosé",
      {
        bg: "#191724",
        side: "#1f1d2e",
        sel: "#26233a",
        text: "#e0def4",
        mut: "#908caa",
        acc: "#ebbcba",
        wait: "#f6c177",
        busy: "#9ccfd8",
        shell: "#c4a7e7",
        err: "#eb6f92",
      },
      true,
    ],
    ink: [
      "Ink Mono",
      {
        bg: "#000000",
        side: "#050505",
        sel: "#141414",
        text: "#fafafa",
        mut: "#a1a1a1",
        acc: "#ffffff",
        wait: "#f5a524",
        busy: "#3ecf8e",
        shell: "#52a8ff",
        err: "#ff5555",
      },
      true,
    ],
  };
  const hexN = (h) => new THREE.Color(h).getHex();
  const mix = (a, b, k) => "#" + new THREE.Color(a).lerp(new THREE.Color(b), k).getHexString();
  function appTheme(id) {
    const [name, p, dark] = APP[id];
    return {
      name,
      app: true,
      kit: "modern",
      font: "Nunito",
      window: "rect",
      glassStyle: "sky",
      lamp: "pendant",
      familiar: "bird",
      famLabel: "chim",
      decor: "whiteboard",
      exposure: dark ? 0.95 : 0.9,
      ui: {
        "--bg": p.bg,
        "--side": p.side,
        "--card": p.sel,
        "--line": mix(p.sel, p.mut, 0.35),
        "--text": p.text,
        "--mut": p.mut,
        "--acc": p.acc,
        "--gold": p.acc,
      },
      status: { busy: hexN(p.busy), waiting: hexN(p.wait), shell: hexN(p.shell), stuck: hexN(p.err), idle: hexN(p.mut) },
      sky: hexN(p.bg),
      hemi: [0xfff4e6, hexN(mix(p.bg, "#3a3428", 0.5))],
      light: 0xffe2b0,
      flame: 0xffd27a,
      floor: dark ? [mix(p.sel, "#6a4a32", 0.45), mix(p.sel, "#5a3e2a", 0.45), "planks"] : [mix("#c9a27a", p.bg, 0.3), mix("#b8916a", p.bg, 0.3), "planks"],
      wall: [hexN(dark ? mix(p.side, p.text, 0.22) : mix("#fbf8f2", p.acc, 0.06)), "plaster"],
      trim: hexN(mix(p.acc, dark ? p.side : "#ffffff", 0.45)),
      rug: [mix(p.acc, dark ? p.side : "#ffffff", 0.45), mix(p.text, p.acc, 0.3)],
      plant: hexN(mix("#4caf50", p.side, 0.25)),
      glass: [p.acc],
      ground: dark ? [mix("#3f6a3a", p.bg, 0.35), mix("#4a7a44", p.bg, 0.35)] : ["#7fa86a", "#8ab474"],
      wood: [hexN(mix("#8a5e3c", p.side, 0.25)), hexN(mix("#6a4630", p.side, 0.25))],
      skin: 0xffe3d3,
      iris: hexN(mix(p.acc, "#203040", 0.3)),
      looks: [
        { hair: 0x3a2a20, outfit: hexN(p.acc), accent: 0xffffff, hat: "none", style: "hoodie" },
        { hair: 0xe8b26a, outfit: 0xff8a65, accent: 0x2b2b2b, hat: "cap", style: "hoodie" },
        { hair: 0x1a1a1a, outfit: 0x66bb6a, accent: 0xfff3c4, hat: "beanie", style: "hoodie" },
        { hair: 0xc06040, outfit: 0x9575cd, accent: 0xffffff, hat: "headset", style: "hoodie", tails: true },
        { hair: 0x7a4a2a, outfit: 0xffd54f, accent: hexN(p.acc), hat: "bow", style: "hoodie", tails: true },
        { hair: 0xdddddd, outfit: 0x455a64, accent: 0xff7043, hat: "none", style: "hoodie" },
      ],
    };
  }

  // ---------- sample data: what session_activity / listening_ports / background_sessions would return ----------
  const C0 = { busy: 0x3ecf8e, waiting: 0xf5a524, shell: 0xa78bfa, stuck: 0xff4d6d, idle: 0x8a7a95 },
    C = { ...C0 };
  let FONT = "Nunito";
  // Live data from the app, kept in the shape the scene was written for (subs/tasks as tuples).
  let projects = [],
    rooms = [],
    yard = [],
    monitors = [];
  /** Recent monitor events for the video wall, newest first: { time, tool, text }. */
  const monFeed = [];
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  /** Status history per agent id, [ms, status] pairs over the last 30 minutes, for the time slider. */
  const hist = new Map();
  function record(id, st) {
    const now = Date.now();
    let h = hist.get(id);
    if (!h) hist.set(id, (h = []));
    if (!h.length || h[h.length - 1][1] !== st) h.push([now, st]);
    while (h.length > 1 && h[1][0] < now - 1800e3) h.shift();
    return h;
  }
  const statusAt = (a, t) => {
    const at = Date.now() + t * 1000,
      h = a.history ?? [];
    let s = h[0]?.[1] ?? a.status;
    for (const [ms, st] of h) if (ms <= at) s = st;
    return s;
  };

  // ---------- renderer ----------
  const canvas = $("c");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "low-power" });
  const labelsEl = $("labels");
  const labelR = new CSS2DRenderer({ element: $("labels") });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); // full Retina for crisp edges; frames are drawn only on change
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.5;
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
  const VIEW = 10,
    DIR = new THREE.Vector3(1, 0.95, 1.1).normalize();
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = false;
  controls.maxPolarAngle = Math.PI * 0.42;
  controls.minZoom = 0.35;
  controls.maxZoom = 4;
  controls.screenSpacePanning = true;
  const hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 2.1);
  scene.add(hemi);
  const moon = new THREE.DirectionalLight(0xffffff, 1.6);
  moon.position.set(10, 18, 14);
  scene.add(moon);

  // ---------- shared geometry and helpers ----------
  const grad = new THREE.DataTexture(new Uint8Array([80, 160, 255]), 3, 1, THREE.RedFormat);
  grad.minFilter = grad.magFilter = THREE.NearestFilter;
  grad.needsUpdate = true;
  const toon = (color, o = {}) => new THREE.MeshToonMaterial({ color, gradientMap: grad, ...o });
  const glow = (color, o = {}) => new THREE.MeshBasicMaterial({ color, ...o });
  const INK = new THREE.MeshBasicMaterial({ color: 0x07030a, side: THREE.BackSide });
  const G = {
    box: new THREE.BoxGeometry(1, 1, 1),
    sph: new THREE.SphereGeometry(1, 24, 16),
    cyl: new THREE.CylinderGeometry(1, 1, 1, 18),
    cone: new THREE.ConeGeometry(1, 1, 20),
    cap: new THREE.CapsuleGeometry(1, 1, 4, 10),
    tor: new THREE.TorusGeometry(1, 0.18, 8, 28),
    hairCap: new THREE.SphereGeometry(1, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.58),
    ring: new THREE.RingGeometry(0.42, 0.5, 40),
    hex: new THREE.RingGeometry(0.3, 0.32, 6),
    disc: new THREE.CircleGeometry(1, 48),
    plane: new THREE.PlaneGeometry(1, 1),
  };
  const SHARED = new Set([...Object.values(G), INK, grad]);
  function M(geo, mat, p = [0, 0, 0], s = [1, 1, 1], r = [0, 0, 0], ink = 0) {
    const o = new THREE.Mesh(geo, mat);
    o.position.set(...p);
    o.scale.set(...(typeof s === "number" ? [s, s, s] : s));
    o.rotation.set(...r);
    if (ink) {
      const e = new THREE.Mesh(geo, INK);
      e.scale.setScalar(1 + ink);
      o.add(e);
    } // inverted-hull outline
    return o;
  }
  function tex(w, h, draw, rep = [1, 1]) {
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    draw(cv.getContext("2d"), w, h);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(...rep);
    t.anisotropy = 4;
    return t;
  }
  function sprite(w, h, draw, size) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex(w, h, draw), transparent: true, depthWrite: false }));
    s.scale.set((size * w) / h, size, 1);
    return s;
  }
  /** Text over the scene as HTML, so it stays sharp at any zoom and DPR. `kind` sets which zoom levels show it. */
  function label(text0, { color = "#efe6f2", size = 0.34, plate = "rgba(20,12,26,.85)", edge = "#d9b26a88", kind = "agent" } = {}) {
    const el = document.createElement("div");
    el.className = "lbl lbl-" + kind;
    el.textContent = tr(text0);
    Object.assign(el.style, {
      color,
      background: plate ?? "transparent",
      borderColor: plate ? edge : "transparent",
      fontSize: Math.round(9 + size * 18) + "px",
    });
    return new CSS2DObject(el);
  }
  function spriteLabel(
    text0,
    { color = "#efe6f2", size = 0.34, font = `700 40px "${FONT}", sans-serif`, plate = "rgba(20,12,26,.85)", edge = "#d9b26a88" } = {},
  ) {
    const text = tr(text0),
      m = document.createElement("canvas").getContext("2d");
    m.font = font;
    const w = Math.ceil(m.measureText(text).width) + 36,
      h = 60;
    return sprite(
      w,
      h,
      (ctx) => {
        if (plate) {
          ctx.fillStyle = plate;
          ctx.strokeStyle = edge;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.roundRect(2, 6, w - 4, h - 12, 12);
          ctx.fill();
          ctx.stroke();
        }
        ctx.font = font;
        ctx.fillStyle = color;
        ctx.textBaseline = "middle";
        ctx.textAlign = "center";
        ctx.fillText(text, w / 2, h / 2 + 1);
      },
      size,
    );
  }
  const floorTex = ([a, b, style], rep) =>
    tex(
      128,
      128,
      (c, w, h) => {
        c.fillStyle = a;
        c.fillRect(0, 0, w, h);
        if (style === "checker") {
          c.fillStyle = b;
          c.fillRect(0, 0, w / 2, h / 2);
          c.fillRect(w / 2, h / 2, w / 2, h / 2);
          c.strokeStyle = "#0004";
          c.lineWidth = 2;
          c.strokeRect(0, 0, w, h);
        }
        if (style === "grid") {
          c.strokeStyle = b;
          c.lineWidth = 2;
          c.strokeRect(1, 1, w - 2, h - 2);
          c.strokeStyle = "#00f0ff33";
          c.beginPath();
          c.moveTo(w / 2, 0);
          c.lineTo(w / 2, h);
          c.moveTo(0, h / 2);
          c.lineTo(w, h / 2);
          c.stroke();
        }
        if (style === "tatami") {
          c.fillStyle = b;
          c.fillRect(0, 0, w, h / 2);
          c.strokeStyle = "#3a2a14";
          c.lineWidth = 5;
          c.strokeRect(0, 0, w, h);
          c.beginPath();
          c.moveTo(0, h / 2);
          c.lineTo(w, h / 2);
          c.stroke();
        }
        if (style === "planks")
          for (let y = 0; y < h; y += 16) {
            c.fillStyle = y % 32 ? a : b;
            c.fillRect(0, y, w, 16);
            c.fillStyle = "#0002";
            c.fillRect(0, y + 15, w, 1);
            c.fillRect((y * 37) % w, y, 2, 16);
          }
        if (style === "grass") {
          for (let i = 0; i < 90; i++) {
            c.fillStyle = rnd() > 0.5 ? b : "#0001";
            c.fillRect(rnd() * w, rnd() * h, 3, 6);
          }
        }
      },
      rep,
    );
  const wallTex = (style) =>
    tex(
      256,
      128,
      (c, w, h) => {
        c.fillStyle = "#777";
        c.fillRect(0, 0, w, h);
        if (style === "brick")
          for (let y = 0; y < 4; y++)
            for (let x = -1; x < 5; x++) {
              const l = 150 + Math.floor(rnd() * 50);
              c.fillStyle = `rgb(${l},${l},${l})`;
              c.fillRect(x * 64 + (y % 2) * 32 + 2, y * 32 + 2, 60, 28);
            }
        if (style === "panel") {
          c.fillStyle = "#eee";
          c.fillRect(0, 0, w, h);
          c.strokeStyle = "#bbb";
          c.lineWidth = 4;
          for (let x = 8; x < w; x += 64) c.strokeRect(x, 14, 48, h - 28);
        }
        if (style === "plaster") {
          c.fillStyle = "#f4f4f4";
          c.fillRect(0, 0, w, h);
          c.fillStyle = "#ddd";
          c.fillRect(0, h - 14, w, 14);
        }
        if (style === "shoji") {
          c.fillStyle = "#fff";
          c.fillRect(0, 0, w, h);
          c.strokeStyle = "#6a3a20";
          c.lineWidth = 5;
          for (let x = 0; x <= w; x += 32) {
            c.beginPath();
            c.moveTo(x, 0);
            c.lineTo(x, h);
            c.stroke();
          }
          for (let y = 0; y <= h; y += 32) {
            c.beginPath();
            c.moveTo(0, y);
            c.lineTo(w, y);
            c.stroke();
          }
        }
      },
      [4, 1.4],
    );
  const bubble = (txt, color) =>
    sprite(
      120,
      110,
      (c) => {
        c.fillStyle = "#fbf4ff";
        c.strokeStyle = "#1a0f1f";
        c.lineWidth = 6;
        c.beginPath();
        c.roundRect(8, 6, 104, 74, 26);
        c.moveTo(42, 78);
        c.lineTo(54, 102);
        c.lineTo(66, 78);
        c.fill();
        c.stroke();
        c.fillStyle = "#fbf4ff";
        c.fillRect(44, 72, 20, 10);
        c.fillStyle = color;
        c.font = `900 56px "${FONT}", sans-serif`;
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(txt, 60, 46);
      },
      0.62,
    );

  // ---------- theme kits: each theme furnishes its rooms and yard with its own props and vehicle ----------
  // Slots are the same in every kit (bar, pet, seat, corner, tall, tree, stand, yardA, yardB, yardC), so idle agents
  // visit the same spots whatever the theme; only what stands there changes.
  function pet(T, { fur, ears = "cat", eye = 0x1a1a1a, tail = true, extra = null }) {
    const g = new THREE.Group(),
      m = toon(fur);
    g.add(M(G.sph, m, [0, 0.14, 0], [0.26, 0.14, 0.17], [0, 0, 0], 0.08), M(G.sph, m, [0.24, 0.2, 0.02], [0.12, 0.11, 0.11], [0, 0, 0], 0.08));
    for (const e of [-1, 1]) {
      if (ears === "bunny") g.add(M(G.cap, m, [0.24, 0.38, e * 0.05], [0.03, 0.09, 0.025], [e * 0.2, 0, 0], 0.12));
      else g.add(M(G.cone, m, [0.27, 0.32, e * 0.06], [0.04, ears === "fox" ? 0.1 : 0.07, 0.03], [0, 0, 0], 0.12));
      g.add(M(G.sph, glow(eye), [0.34, 0.22, e * 0.045], [0.015, 0.02, 0.015]));
    }
    if (tail)
      g.add(
        M(
          ears === "fox" ? G.cone : G.cap,
          ears === "fox" ? toon(0xffffff) : m,
          [-0.32, 0.18, 0.04],
          ears === "fox" ? [0.08, 0.3, 0.08] : [0.04, 0.12, 0.04],
          [0.3, 0, 1.2],
          0.1,
        ),
      );
    if (extra) g.add(extra);
    return g;
  }
  function tree(T, kit) {
    const g = new THREE.Group(),
      trunk = toon(T.wood[1]);
    if (kit === "gothic" || kit === "vampire") {
      g.add(M(G.cyl, toon(0x2a2026), [0, 0.8, 0], [0.09, 1.6, 0.09], [0, 0, 0], 0.1));
      for (const [y, r, l] of [
        [1.2, 0.8, 0.6],
        [1.5, -0.9, 0.5],
        [1.75, 0.5, 0.4],
      ])
        g.add(M(G.cyl, toon(0x2a2026), [(Math.sin(r) * l) / 2, y + 0.15, 0], [0.035, l, 0.035], [0, 0, r], 0.15));
      if (kit === "vampire") g.add(M(G.sph, glow(0xff2244), [0.2, 1.62, 0.04], 0.03));
    } else if (kit === "sweet") {
      g.add(M(G.cyl, toon(0xffffff), [0, 0.7, 0], [0.05, 1.4, 0.05]), M(G.sph, toon(0xff9ac8), [0, 1.6, 0], [0.5, 0.5, 0.16], [0, 0, 0], 0.04));
      g.add(M(G.tor, toon(0xffffff), [0, 1.6, 0.1], [0.3, 0.3, 0.6]));
    } else if (kit === "cyber") {
      g.add(M(G.cyl, toon(0x1a1e30), [0, 1.0, 0], [0.08, 2.0, 0.08]));
      for (const y of [0.6, 1.1, 1.6])
        g.add(M(G.tor, glow(y > 1 ? 0xff2bd6 : 0x00f0ff), [0, y, 0], [0.35 - y * 0.1, 0.35 - y * 0.1, 0.3], [Math.PI / 2, 0, 0]));
    } else if (kit === "miko") {
      g.add(M(G.cyl, trunk, [0, 0.6, 0], [0.09, 1.2, 0.09], [0, 0, 0.1], 0.1));
      for (const [x, y, z, r] of [
        [0, 1.5, 0, 0.6],
        [0.4, 1.3, 0.2, 0.4],
        [-0.35, 1.35, -0.1, 0.42],
        [0.1, 1.8, -0.2, 0.35],
      ])
        g.add(M(G.sph, toon(0xffb7d0), [x, y, z], r, [0, 0, 0], 0.04));
    } else {
      g.add(M(G.cyl, trunk, [0, 0.5, 0], [0.1, 1.0, 0.1], [0, 0, 0], 0.1));
      for (const [y, r] of [
        [1.2, 0.7],
        [1.7, 0.5],
        [2.1, 0.3],
      ])
        g.add(M(G.cone, toon(T.plant), [0, y, 0], [r, 0.7, r], [0, 0, 0], 0.04));
    }
    return g;
  }
  function kitProp(T, slot) {
    const kit = T.kit ?? "modern",
      g = new THREE.Group(),
      W1 = toon(T.wood[0]),
      W2 = toon(T.wood[1]),
      dark = toon(0x1a1420);
    const add = (...o) => o.forEach((x) => g.add(x));
    switch (`${slot}:${kit}`) {
      // ----- bar: where idle agents get a drink
      case "bar:gothic":
        add(M(G.sph, dark, [0, 0.5, 0], [0.5, 0.42, 0.5], [0, 0, 0], 0.04), M(G.cyl, glow(0x6aff6a), [0, 0.8, 0], [0.42, 0.02, 0.42]));
        for (let k = 0; k < 3; k++)
          add(
            M(G.cyl, dark, [Math.cos(k * 2.1) * 0.4, 0.25, Math.sin(k * 2.1) * 0.4], [0.03, 0.5, 0.03], [Math.sin(k * 2.1) * 0.3, 0, -Math.cos(k * 2.1) * 0.3]),
          );
        for (let k = 0; k < 4; k++)
          add(M(G.sph, glow([0x6aff6a, 0xb48aff][k % 2], { transparent: true, opacity: 0.8 }), [-0.2 + k * 0.13, 0.95 + (k % 2) * 0.1, 0], 0.035));
        break;
      case "bar:vampire":
        add(M(G.box, toon(0x3a0a14), [0, 0.45, 0], [1.6, 0.9, 0.5], [0, 0, 0], 0.03), M(G.box, toon(0xe8b04a), [0, 0.92, 0], [1.7, 0.04, 0.6]));
        for (let k = 0; k < 4; k++) add(M(G.cyl, toon(k % 2 ? 0x5c0a1c : 0x1a0a0e), [-0.6 + k * 0.22, 1.12, -0.1], [0.05, 0.36, 0.05], [0, 0, 0], 0.12));
        for (const x of [0.35, 0.6]) add(M(G.cone, glow(0xd4143c), [x, 1.02, 0.1], [0.06, 0.12, 0.06], [Math.PI, 0, 0]));
        break;
      case "bar:sweet":
        add(M(G.box, toon(0xffd6e7), [0, 0.45, 0], [1.6, 0.9, 0.5], [0, 0, 0], 0.03), M(G.box, toon(0xffffff), [0, 0.92, 0], [1.7, 0.05, 0.6]));
        [
          [0.32, 0xffc8dd],
          [0.24, 0xffffff],
          [0.16, 0xbde0fe],
        ].forEach(([r, c], i) => add(M(G.cyl, toon(c), [-0.35, 1.02 + i * 0.13, 0], [r, 0.12, r], [0, 0, 0], 0.05)));
        for (const x of [0.25, 0.5])
          add(M(G.cyl, toon(0xffb3c7), [x, 1.0, 0], [0.07, 0.08, 0.07], [0, 0, 0], 0.1), M(G.sph, toon(0xffffff), [x, 1.08, 0], 0.07));
        break;
      case "bar:cyber":
        add(
          M(G.box, toon(0x101424), [0, 0.9, 0], [1.2, 1.8, 0.5], [0, 0, 0], 0.03),
          M(G.box, glow(0x00f0ff), [0, 1.2, 0.26], [0.9, 0.6, 0.01]),
          M(G.box, glow(0xff2bd6), [0, 0.5, 0.26], [1.0, 0.04, 0.01]),
        );
        break;
      case "bar:miko":
        add(M(G.cyl, W1, [0, 0.25, 0], [0.6, 0.05, 0.6], [0, 0, 0], 0.05), M(G.cyl, W2, [0, 0.12, 0], [0.08, 0.24, 0.08]));
        add(M(G.sph, toon(0x3a5a3a), [0, 0.36, 0], [0.12, 0.1, 0.12], [0, 0, 0], 0.1));
        for (const a of [0, 2, 4]) add(M(G.cyl, toon(0xf0e6d0), [Math.cos(a) * 0.35, 0.31, Math.sin(a) * 0.35], [0.05, 0.06, 0.05], [0, 0, 0], 0.15));
        break;
      case "bar:modern":
      default:
        if (slot === "bar") {
          add(M(G.box, W1, [0, 0.45, 0], [1.6, 0.9, 0.5], [0, 0, 0], 0.03), M(G.box, toon(0xf4f1ea), [0, 0.92, 0], [1.7, 0.05, 0.6]));
          add(
            M(G.box, toon(0x3a3a44), [-0.4, 1.17, -0.05], [0.36, 0.45, 0.32], [0, 0, 0], 0.05),
            M(G.box, glow(0xff6a3a), [-0.4, 1.25, 0.115], [0.08, 0.05, 0.01]),
          );
          for (const [mx, c] of [
            [0.2, 0xff8a8a],
            [0.45, 0x8ad0ff],
            [0.65, 0xffd34f],
          ])
            add(M(G.cyl, toon(c), [mx, 1.0, 0.05], [0.06, 0.1, 0.06], [0, 0, 0], 0.15));
          break;
        }
    }
    if (slot === "pet")
      return pet(
        T,
        {
          gothic: { fur: 0x15121a, eye: 0xffd34f },
          vampire: { fur: 0x1a0a10, eye: 0xff2244, ears: "fox" },
          sweet: { fur: 0xffffff, ears: "bunny", eye: 0xff6fa3, tail: false },
          cyber: { fur: 0x9aa4b8, eye: 0x00f0ff, extra: M(G.cyl, glow(0x00f0ff), [0.24, 0.33, 0], [0.008, 0.12, 0.008]) },
          miko: { fur: 0xfff4e4, ears: "fox", eye: 0xc62828 },
          modern: { fur: 0xf0a050 },
        }[kit] ?? { fur: 0xf0a050 },
      );
    if (slot === "seat") {
      if (kit === "gothic" || kit === "vampire") {
        const c = kit === "vampire" ? 0x7a0a1c : 0x4a2a6a;
        add(
          M(G.cyl, toon(c), [0, 0.2, 0], [0.32, 0.4, 0.32], [0, 0, 0], 0.04),
          M(G.tor, toon(0xe8b04a), [0, 0.38, 0], [0.32, 0.32, 0.25], [Math.PI / 2, 0, 0]),
        );
      } else if (kit === "sweet") {
        for (const [y, c] of [
          [0.1, 0xff9ac8],
          [0.22, 0xfff4e4],
          [0.34, 0xff9ac8],
        ])
          add(M(G.cyl, toon(c), [0, y, 0], [0.34, 0.12, 0.34], [0, 0, 0], 0.04));
      } else if (kit === "cyber")
        add(M(G.box, toon(0x101424), [0, 0.22, 0], [0.5, 0.44, 0.5], [0, 0, 0], 0.04), M(G.box, glow(0xff2bd6), [0, 0.45, 0], [0.52, 0.02, 0.52]));
      else if (kit === "miko") add(M(G.box, toon(0x7a1010), [0, 0.04, 0], [0.6, 0.08, 0.6], [0, 0, 0], 0.05));
      else add(M(G.sph, toon(new THREE.Color(T.ui["--acc"]).getHex()), [0, 0.22, 0], [0.42, 0.26, 0.42], [0, 0, 0], 0.04));
    }
    if (slot === "corner") {
      if (kit === "gothic") {
        add(
          M(G.box, W2, [0, 0.55, 0], [0.4, 1.1, 0.4], [0, 0, 0], 0.04),
          M(G.box, toon(0xf1e6cf), [0, 1.15, 0.05], [0.6, 0.05, 0.42], [-0.4, 0, 0], 0.06),
          M(G.box, glow(0xb48aff, { transparent: true, opacity: 0.5 }), [0, 1.2, 0.08], [0.5, 0.01, 0.34], [-0.4, 0, 0]),
        );
      } else if (kit === "vampire") add(decor(T, "coffin", []));
      else if (kit === "sweet") {
        [
          [0, 0.2, 0.5, 0xbde0fe],
          [0.05, 0.55, 0.38, 0xffc8dd],
          [-0.02, 0.82, 0.26, 0xfff1a8],
        ].forEach(([x, y, s2, c]) =>
          add(M(G.box, toon(c), [x, y, 0], [s2, s2 * 0.7, s2], [0, x * 4, 0], 0.05), M(G.box, toon(0xff6fa3), [x, y, 0], [s2 + 0.01, s2 * 0.72, 0.06])),
        );
      } else if (kit === "cyber") {
        add(M(G.box, toon(0x101424), [0, 0.9, 0], [0.6, 1.8, 0.5], [0, 0, 0], 0.03));
        for (let k = 0; k < 8; k++)
          add(M(G.box, glow(k % 3 ? 0x2bff88 : 0x00f0ff), [-0.18 + (k % 2) * 0.36, 0.3 + Math.floor(k / 2) * 0.38, 0.26], [0.08, 0.03, 0.01]));
      } else if (kit === "miko") {
        add(M(G.box, W1, [0, 0.3, 0], [0.7, 0.6, 0.45], [0, 0, 0], 0.04));
        for (let k = 0; k < 6; k++) add(M(G.box, dark, [-0.3 + k * 0.12, 0.61, 0], [0.03, 0.02, 0.45]));
        add(M(G.cyl, toon(0xe8c070), [0, 2.0, 0.1], [0.12, 0.14, 0.12], [0, 0, 0], 0.1), M(G.cyl, toon(0xc62828), [0, 1.3, 0.1], [0.03, 1.3, 0.03]));
      } else
        add(
          M(G.box, W2, [0, 0.35, 0], [0.8, 0.7, 0.5], [0, 0, 0], 0.03),
          M(G.box, toon(0xe8e8ee), [0, 0.86, 0], [0.62, 0.3, 0.42], [0, 0, 0], 0.04),
          M(G.box, toon(0xffffff), [0, 0.99, 0.12], [0.36, 0.01, 0.22]),
        );
    }
    if (slot === "tall") {
      if (kit === "gothic") {
        const st = toon(0x8a8a96);
        add(
          M(G.box, st, [0, 0.55, 0], [0.34, 0.6, 0.22], [0, 0, 0], 0.04),
          M(G.sph, st, [0, 1.05, 0], 0.17, [0, 0, 0], 0.06),
          M(G.box, dark, [0, 1.05, 0.15], [0.18, 0.03, 0.04]),
          M(G.cyl, st, [0.25, 0.8, 0], [0.02, 1.6, 0.02]),
          M(G.cone, st, [0.25, 1.65, 0], [0.05, 0.12, 0.05]),
        );
        for (const x of [-0.08, 0.08]) add(M(G.box, st, [x, 0.13, 0], [0.1, 0.26, 0.12]));
      } else if (kit === "vampire") add(decor(T, "candelabra", flames));
      else if (kit === "sweet")
        add(
          M(G.cyl, toon(0xff4f7a), [0, 0.3, 0], [0.2, 0.6, 0.2], [0, 0, 0], 0.05),
          M(G.sph, glow(0xffffff, { transparent: true, opacity: 0.6 }), [0, 0.85, 0], 0.27),
          ...[0xff6a8a, 0xffd34f, 0x8ad0ff, 0xb48aff].map((c, k) =>
            M(G.sph, toon(c), [Math.cos(k * 1.6) * 0.12, 0.78 + (k % 2) * 0.1, Math.sin(k * 1.6) * 0.12], 0.06),
          ),
        );
      else if (kit === "cyber")
        add(
          M(G.cyl, toon(0x101424), [0, 0.05, 0], [0.35, 0.1, 0.35], [0, 0, 0], 0.05),
          M(G.cone, glow(0x00f0ff, { transparent: true, opacity: 0.35, depthWrite: false }), [0, 0.7, 0], [0.32, 1.2, 0.32], [Math.PI, 0, 0]),
          M(G.sph, glow(0xff2bd6), [0, 1.0, 0], 0.1),
        );
      else if (kit === "miko") add(decor(T, "lantern", flames));
      else
        add(
          M(G.box, toon(0xeeeeee), [0, 0.5, 0], [0.4, 1.0, 0.4], [0, 0, 0], 0.04),
          M(G.cyl, glow(0x8fd3ff, { transparent: true, opacity: 0.75 }), [0, 1.25, 0], [0.17, 0.5, 0.17]),
        );
    }
    if (slot === "stand") {
      if (kit === "gothic" || kit === "vampire") {
        const st = toon(0x6a6a74);
        for (const [x, h] of [
          [-0.6, 0.7],
          [0, 0.9],
          [0.6, 0.6],
        ])
          add(M(G.box, st, [x, h / 2, 0], [0.4, h, 0.14], [0, 0, 0], 0.05), M(G.cyl, st, [x, h, 0], [0.2, 0.14, 0.2], [Math.PI / 2, 0, 0]));
      } else if (kit === "sweet") {
        add(M(G.box, toon(0xbde0fe), [0, 0.45, 0], [1.0, 0.5, 0.55], [0, 0, 0], 0.04));
        for (const x of [-0.35, 0.35]) add(M(G.cyl, toon(0x666666), [x, 0.15, 0.3], [0.12, 0.05, 0.12], [Math.PI / 2, 0, 0]));
        add(
          M(G.cone, toon(0xe8b880), [0, 0.95, 0], [0.12, 0.3, 0.12], [Math.PI, 0, 0]),
          M(G.sph, toon(0xffc8dd), [0, 1.15, 0], 0.13),
          M(G.cyl, toon(0xff9ac8), [0, 1.7, 0], [0.02, 1.0, 0.02]),
          M(G.cone, toon(0xff6fa3), [0, 2.2, 0], [0.6, 0.3, 0.6]),
        );
      } else if (kit === "cyber") {
        for (const [x, c, h] of [
          [-0.6, 0xff2bd6, 2.4],
          [0.6, 0x00f0ff, 1.8],
        ])
          add(M(G.cyl, toon(0x1a1e30), [x, h / 2, 0], [0.04, h, 0.04]), M(G.box, glow(c), [x, h, 0.05], [0.8, 0.35, 0.03]));
      } else if (kit === "miko") {
        const red = toon(0xc62828);
        for (const x of [-1, 1]) add(M(G.cyl, red, [x, 1.1, 0], [0.09, 2.2, 0.09], [0, 0, 0], 0.06));
        add(M(G.box, dark, [0, 2.25, 0], [2.8, 0.14, 0.24], [0, 0, 0], 0.04), M(G.box, red, [0, 1.85, 0], [2.4, 0.1, 0.16], [0, 0, 0], 0.05));
      } else
        add(
          M(G.box, toon(0xd63a4a), [0, 0.9, 0], [0.9, 1.8, 0.6], [0, 0, 0], 0.03),
          M(G.box, glow(0xbfe6ff, { transparent: true, opacity: 0.8 }), [-0.1, 1.05, 0.31], [0.55, 1.0, 0.01]),
        );
    }
    if (slot === "yardA") {
      if (kit === "miko") {
        add(M(G.cyl, glow(0x3a8ac0, { transparent: true, opacity: 0.85 }), [0, 0.03, 0], [1.4, 0.06, 1.0]));
        for (let k = 0; k < 6; k++) add(M(G.sph, toon(0x8a8478), [Math.cos(k) * 1.45, 0.1, Math.sin(k) * 1.05], 0.16));
        for (const [x, z, c] of [
          [0.3, 0.2, 0xff7a2a],
          [-0.4, -0.2, 0xffffff],
        ])
          add(M(G.sph, toon(c), [x, 0.08, z], [0.18, 0.05, 0.08]));
      } else if (kit === "sweet") {
        add(
          M(G.cyl, toon(0xffffff), [0, 0.1, 0], [1.2, 0.2, 1.2], [0, 0, 0], 0.03),
          M(G.cone, toon(0xff9ac8), [0, 2.3, 0], [1.3, 0.6, 1.3], [0, 0, 0], 0.03),
          M(G.cyl, toon(0xfff1a8), [0, 1.1, 0], [0.08, 2.0, 0.08]),
        );
        for (let k = 0; k < 4; k++) {
          const a2 = (k * Math.PI) / 2;
          add(
            M(G.cyl, toon(0xe8c070), [Math.cos(a2) * 0.85, 1.1, Math.sin(a2) * 0.85], [0.02, 2.0, 0.02]),
            M(
              G.sph,
              toon([0xbde0fe, 0xffffff, 0xcdb4db, 0xfff1a8][k]),
              [Math.cos(a2) * 0.85, 0.75, Math.sin(a2) * 0.85],
              [0.12, 0.14, 0.26],
              [0, -a2, 0],
              0.08,
            ),
          );
        }
      } else if (kit === "cyber") {
        for (const x of [-0.8, 0.8])
          add(
            M(G.cyl, toon(0x101424), [x, 0.05, 0], [0.55, 0.1, 0.55], [0, 0, 0], 0.04),
            M(G.tor, glow(0x00f0ff), [x, 0.12, 0], [0.45, 0.45, 0.2], [Math.PI / 2, 0, 0]),
          );
      } else if (kit === "gothic" || kit === "vampire") {
        const ir = toon(0x15101a);
        for (const x of [-1.2, 1.2]) add(M(G.box, toon(0x5a5a64), [x, 1.0, 0], [0.4, 2.0, 0.4], [0, 0, 0], 0.03));
        add(M(G.tor, ir, [0, 2.0, 0], [1.2, 0.7, 0.2], [0, 0, 0]));
        for (let x = -0.9; x <= 0.9; x += 0.3) add(M(G.cyl, ir, [x, 1.0, 0], [0.02, 2.0, 0.02]));
      } else {
        add(M(G.box, W1, [0, 0.5, 0], [1.4, 0.06, 0.8], [0, 0, 0], 0.04));
        for (const z of [-0.65, 0.65]) add(M(G.box, W1, [0, 0.28, z], [1.4, 0.05, 0.25], [0, 0, 0], 0.04));
        add(M(G.cyl, toon(0xdddddd), [0, 1.1, 0], [0.025, 1.3, 0.025]), M(G.cone, toon(0xff7a6a), [0, 1.85, 0], [1.1, 0.4, 1.1], [0, 0, 0], 0.03));
      }
    }
    if (slot === "yardB") {
      if (kit === "miko") {
        for (let k = 0; k < 7; k++)
          add(
            M(
              G.cyl,
              toon(0x6aa84a),
              [Math.cos(k * 2.4) * 0.4, 1.2 + (k % 3) * 0.2, Math.sin(k * 2.4) * 0.3],
              [0.05, 2.4 + (k % 3) * 0.4, 0.05],
              [0, 0, 0],
              0.15,
            ),
          );
      } else if (kit === "cyber") {
        add(M(G.cyl, toon(0x2a2e40), [0, 1.6, 0], [0.06, 3.2, 0.06]));
        for (const y of [1.2, 2.2, 3.1]) add(M(G.box, toon(0x2a2e40), [0, y, 0], [0.6, 0.04, 0.04]));
        add(M(G.sph, glow(0xff2244), [0, 3.25, 0], 0.08));
      } else if (kit === "gothic" || kit === "vampire") {
        for (const [x, z] of [
          [-0.5, 0],
          [0.3, 0.4],
          [0.6, -0.3],
        ])
          add(
            M(G.box, toon(0x6a6a74), [x, 0.3, z], [0.3, 0.6, 0.1], [0, x, 0], 0.05),
            M(G.cyl, toon(0x6a6a74), [x, 0.6, z], [0.15, 0.1, 0.15], [Math.PI / 2, 0, x]),
          );
      } else {
        const c = kit === "sweet" ? 0xff9ac8 : 0x3a6aa8;
        for (const x of [-0.7, 0.7]) add(M(G.box, toon(c), [x, 0.9, 0], [0.08, 1.8, 0.08], [0, 0, 0], 0.08));
        add(M(G.box, toon(c), [0, 1.8, 0], [1.5, 0.08, 0.08], [0, 0, 0], 0.08));
        for (const x of [-0.2, 0.2]) add(M(G.cyl, toon(0x888888), [x, 1.2, 0], [0.01, 1.2, 0.01]));
        add(M(G.box, toon(0xffd34f), [0, 0.6, 0], [0.5, 0.05, 0.25], [0, 0, 0], 0.08));
      }
    }
    if (slot === "yardC") {
      if (kit === "modern")
        add(
          M(G.cyl, toon(0x444444), [0, 1.3, 0], [0.05, 2.6, 0.05]),
          M(G.box, toon(0xffffff), [0, 2.6, 0.12], [0.9, 0.6, 0.04], [0, 0, 0], 0.05),
          M(G.tor, toon(0xff6a2a), [0, 2.35, 0.35], [0.2, 0.2, 0.3], [Math.PI / 2, 0, 0]),
        );
      else return tree(T, kit);
    }
    return g;
  }
  /** What an agent rides to another room: a scooter, a broom, a hoverboard or a little cloud. `userData.lift` raises the rider. */
  function vehicle(T) {
    const kit = T.kit ?? "modern";
    if (kit === "gothic" || kit === "vampire") {
      const v = new THREE.Group();
      v.add(
        M(G.cyl, toon(0x6a4a2a), [0, 0, 0.1], [0.025, 1.2, 0.025], [Math.PI / 2, 0, 0], 0.15),
        M(G.cone, toon(0xc8a050), [0, 0, -0.6], [0.12, 0.35, 0.12], [-Math.PI / 2, 0, 0], 0.08),
      );
      v.position.y = 0.25;
      v.userData.lift = 0.35;
      return v;
    }
    if (kit === "cyber") {
      const v = new THREE.Group();
      v.add(M(G.rbox ?? G.box, toon(0x101424), [0, 0, 0], [0.32, 0.05, 0.8], [0, 0, 0], 0.08), M(G.box, glow(0x00f0ff), [0, -0.03, 0], [0.3, 0.01, 0.78]));
      v.position.y = 0.05;
      v.userData.lift = 0.25;
      return v;
    }
    if (kit === "miko") {
      const v = new THREE.Group();
      for (const [x, z, r] of [
        [0, 0, 0.32],
        [0.25, 0.15, 0.22],
        [-0.25, -0.1, 0.24],
        [0.1, -0.3, 0.2],
      ])
        v.add(M(G.sph, toon(0xfff8f0), [x, 0, z], [r, r * 0.55, r]));
      v.position.y = 0.02;
      v.userData.lift = 0.22;
      return v;
    }
    return scooter(kit === "sweet" ? 0xff9ac8 : new THREE.Color(T.ui["--acc"]).getHex());
  }

  // ---------- props ----------
  function candle(T, p, flames) {
    const g = new THREE.Group();
    g.position.set(...p);
    g.add(M(G.cyl, toon(0xefe6d6), [0, 0.09, 0], [0.035, 0.18, 0.035], [0, 0, 0], 0.15));
    const f = M(G.cone, glow(T.flame), [0, 0.22, 0], [0.025, 0.07, 0.025]);
    f.userData.k = flames.length;
    g.add(f);
    flames.push(f);
    return g;
  }
  function glassTex(T) {
    const colors = T.glass;
    if (T.glassStyle === "sky")
      return tex(128, 192, (c, w, h) => {
        const g2 = c.createLinearGradient(0, 0, 0, h);
        g2.addColorStop(0, "#7ec8ff");
        g2.addColorStop(1, "#dff1ff");
        c.fillStyle = g2;
        c.fillRect(0, 0, w, h);
        c.fillStyle = "#fff";
        for (const [x, y, r] of [
          [30, 50, 16],
          [50, 46, 20],
          [72, 52, 14],
          [90, 120, 12],
          [106, 116, 16],
        ]) {
          c.beginPath();
          c.arc(x, y, r, 0, Math.PI * 2);
          c.fill();
        }
      });
    if (T.glassStyle === "screen")
      return tex(128, 192, (c, w, h) => {
        c.fillStyle = "#06081a";
        c.fillRect(0, 0, w, h);
        for (let y = 10; y < h; y += 12) {
          c.fillStyle = colors[Math.floor(rnd() * colors.length)];
          c.fillRect(10 + rnd() * 20, y, 30 + rnd() * 70, 4);
        }
      });
    if (T.glassStyle === "shoji")
      return tex(128, 192, (c, w, h) => {
        c.fillStyle = "#fff6e4";
        c.fillRect(0, 0, w, h);
        c.strokeStyle = "#6a3a20";
        c.lineWidth = 5;
        for (let x = 0; x <= w; x += 32) {
          c.beginPath();
          c.moveTo(x, 0);
          c.lineTo(x, h);
          c.stroke();
        }
        for (let y = 0; y <= h; y += 48) {
          c.beginPath();
          c.moveTo(0, y);
          c.lineTo(w, y);
          c.stroke();
        }
      });
    return tex(128, 192, (c, w, h) => {
      c.fillStyle = "#120a16";
      c.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 24)
        for (let x = 0; x < w; x += 22) {
          c.fillStyle = colors[Math.floor(rnd() * colors.length)];
          c.beginPath();
          c.moveTo(x + rnd() * 6, y + rnd() * 6);
          c.lineTo(x + 22, y + rnd() * 6);
          c.lineTo(x + 22 - rnd() * 6, y + 24);
          c.lineTo(x, y + 24 - rnd() * 6);
          c.fill();
        }
      c.strokeStyle = "#0a050c";
      c.lineWidth = 4;
      for (let x = 0; x <= w; x += 22) {
        c.beginPath();
        c.moveTo(x, 0);
        c.lineTo(x, h);
        c.stroke();
      }
      for (let y = 0; y <= h; y += 24) {
        c.beginPath();
        c.moveTo(0, y);
        c.lineTo(w, y);
        c.stroke();
      }
      c.beginPath();
      c.arc(w / 2, 52, 26, 0, Math.PI * 2);
      c.fillStyle = "#fff3";
      c.fill();
      c.lineWidth = 5;
      c.stroke();
    });
  }
  function windowMesh(T, map) {
    if (T.window === "arch") return archWindow(T, map);
    const g = new THREE.Group(),
      frame = toon(T.trim);
    if (T.window === "round") {
      g.add(M(G.disc, new THREE.MeshBasicMaterial({ map }), [0, 1.0, 0], [0.7, 0.7, 1]));
      g.add(M(G.tor, frame, [0, 1.0, 0.02], [0.72, 0.72, 0.3]));
      g.add(M(G.box, frame, [0, 1.0, 0.02], [1.4, 0.05, 0.04]));
      g.add(M(G.box, frame, [0, 1.0, 0.02], [0.05, 1.4, 0.04]));
      return g;
    }
    const w = 1.5,
      h = 1.8;
    g.add(M(G.plane, new THREE.MeshBasicMaterial({ map }), [0, h / 2 + 0.1, 0], [w, h, 1]));
    for (const [x, y, sx, sy] of [
      [0, 0.1, w + 0.1, 0.08],
      [0, h + 0.1, w + 0.1, 0.08],
      [-w / 2, h / 2 + 0.1, 0.08, h],
      [w / 2, h / 2 + 0.1, 0.08, h],
      [0, h / 2 + 0.1, 0.05, h],
    ])
      g.add(M(G.box, frame, [x, y, 0.03], [sx, sy, 0.06]));
    return g;
  }
  function archWindow(T, map) {
    const w = 1.2,
      h = 1.4,
      s = new THREE.Shape();
    s.moveTo(-w / 2, 0);
    s.lineTo(-w / 2, h);
    s.absarc(0, h, w / 2, Math.PI, 0, true);
    s.lineTo(w / 2, 0);
    s.lineTo(-w / 2, 0);
    const geo = new THREE.ShapeGeometry(s, 16);
    const pos = geo.attributes.position,
      uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + w / 2) / w, pos.getY(i) / (h + w / 2));
    const g = new THREE.Group();
    g.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide })));
    const frame = new THREE.Mesh(new THREE.ShapeGeometry(s, 16), toon(T.trim));
    frame.scale.set(1.12, 1.06, 1);
    frame.position.set(0, -0.04, -0.01);
    g.add(frame);
    return g;
  }
  function rugTex([a, b]) {
    return tex(256, 256, (c, w) => {
      c.fillStyle = a;
      c.beginPath();
      c.arc(w / 2, w / 2, w / 2, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = b;
      c.lineWidth = 6;
      for (const r of [118, 100, 44]) {
        c.beginPath();
        c.arc(w / 2, w / 2, r, 0, Math.PI * 2);
        c.stroke();
      }
      c.fillStyle = b;
      for (let k = 0; k < 12; k++) {
        const a2 = (k / 12) * Math.PI * 2;
        c.beginPath();
        c.arc(w / 2 + Math.cos(a2) * 72, w / 2 + Math.sin(a2) * 72, 8, 0, Math.PI * 2);
        c.fill();
      }
    });
  }
  /** Floor lamp beside the sofa. A ceiling light projects onto the desks in this camera angle and hides the chibis. */
  function lamp(T, flames) {
    const g = new THREE.Group();
    g.position.set(2.7, 0, 3.7);
    const pole = toon(0x222222);
    g.add(M(G.cyl, pole, [0, 0.04, 0], [0.22, 0.08, 0.22], [0, 0, 0], 0.08));
    if (T.lamp === "candles") {
      g.add(M(G.cyl, pole, [0, 0.7, 0], [0.04, 1.4, 0.04], [0, 0, 0], 0.2));
      g.add(M(G.box, pole, [0, 1.4, 0], [0.6, 0.04, 0.04]));
      for (const x of [-0.28, 0, 0.28]) g.add(candle(T, [x, 1.42, 0], flames));
    } else if (T.lamp === "neon") {
      g.add(M(G.box, glow(hexN(T.ui["--acc"])), [0, 0.9, 0], [0.06, 1.6, 0.06]));
      g.add(M(G.tor, glow(hexN(T.ui["--gold"])), [0, 1.75, 0], [0.18, 0.18, 0.3]));
    } else if (T.lamp === "lanterns") {
      g.add(M(G.cyl, toon(0x4a2814), [0, 0.6, 0], [0.04, 1.2, 0.04]));
      g.add(M(G.sph, glow(0xff6a50), [0, 1.45, 0], [0.24, 0.32, 0.24]));
      for (const y of [1.15, 1.75]) g.add(M(G.cyl, toon(0x1a1a1a), [0, y, 0], [0.12, 0.05, 0.12]));
    } else {
      g.add(M(G.cyl, pole, [0, 0.8, 0], [0.025, 1.6, 0.025]));
      g.add(M(G.cyl, toon(hexN(T.ui["--acc"]), { side: THREE.DoubleSide }), [0, 1.62, 0], [0.24, 0.3, 0.24], [0, 0, 0], 0.06));
      g.add(M(G.sph, glow(0xfff2c8), [0, 1.5, 0], [0.08, 0.08, 0.08]));
    }
    return g;
  }
  function decor(T, kind, flames) {
    const g = new THREE.Group(),
      [W1, W2] = T.wood.map((c) => toon(c));
    if (kind === "candelabra") {
      g.add(M(G.cyl, toon(0x15101a), [0, 0.7, 0], [0.04, 1.4, 0.04], [0, 0, 0], 0.2));
      g.add(M(G.cone, toon(0x15101a), [0, 0.08, 0], [0.2, 0.16, 0.2]));
      g.add(M(G.box, toon(0x15101a), [0, 1.4, 0], [0.6, 0.04, 0.04]));
      for (const x of [-0.28, 0, 0.28]) g.add(candle(T, [x, 1.42, 0], flames));
    } else if (kind === "whiteboard") {
      for (const x of [-0.55, 0.55]) g.add(M(G.cyl, toon(0x777777), [x, 0.75, 0], [0.025, 1.5, 0.025]));
      g.add(M(G.box, toon(0xfafafa), [0, 1.15, 0], [1.3, 0.8, 0.04], [0, 0, 0], 0.03));
      [0xffd54f, 0x81d4fa, 0xf48fb1, 0xa5d6a7, 0xffd54f].forEach((c, i) =>
        g.add(M(G.box, toon(c), [-0.45 + (i % 3) * 0.3, 1.3 - Math.floor(i / 3) * 0.28, 0.025], [0.2, 0.2, 0.01])),
      );
    } else if (kind === "cake") {
      g.add(M(G.cyl, W1, [0, 0.4, 0], [0.45, 0.04, 0.45], [0, 0, 0], 0.05));
      g.add(M(G.cyl, W2, [0, 0.2, 0], [0.05, 0.4, 0.05]));
      [
        [0.3, 0xffc8dd],
        [0.22, 0xffffff],
        [0.14, 0xbde0fe],
      ].forEach(([r, c], i) => g.add(M(G.cyl, toon(c), [0, 0.5 + i * 0.14, 0], [r, 0.13, r], [0, 0, 0], 0.06)));
      g.add(M(G.sph, toon(0xff3355), [0, 0.95, 0], [0.05, 0.05, 0.05]));
    } else if (kind === "coffin") {
      const cs = new THREE.Shape();
      cs.moveTo(0, 0);
      cs.lineTo(0.22, 0.1);
      cs.lineTo(0.28, 1.0);
      cs.lineTo(0, 1.35);
      cs.lineTo(-0.28, 1.0);
      cs.lineTo(-0.22, 0.1);
      cs.lineTo(0, 0);
      const geo = new THREE.ExtrudeGeometry(cs, { depth: 0.25, bevelEnabled: false });
      const cf = new THREE.Mesh(geo, toon(0x2a0a10));
      cf.position.set(0, 0.02, -0.12);
      cf.rotation.x = -0.12;
      g.add(cf);
      g.add(M(G.box, toon(0xe8b04a), [0, 0.8, 0.12], [0.05, 0.4, 0.03], [-0.12, 0, 0]));
      g.add(M(G.box, toon(0xe8b04a), [0, 0.88, 0.13], [0.22, 0.05, 0.03], [-0.12, 0, 0]));
    } else if (kind === "neon") {
      g.add(M(G.box, toon(0x101424), [0, 0.9, 0], [0.5, 1.8, 0.12], [0, 0, 0], 0.03));
      [0xff2bd6, 0x00f0ff, 0x7b2bff].forEach((c, i) => g.add(M(G.box, glow(c), [0, 0.4 + i * 0.5, 0.07], [0.38, 0.06, 0.02])));
      g.add(M(G.tor, glow(0x00f0ff), [0, 1.55, 0.08], [0.14, 0.14, 0.14]));
    } else {
      // stone lantern
      const S = toon(0x8a8478);
      g.add(M(G.cyl, S, [0, 0.1, 0], [0.22, 0.2, 0.22], [0, 0, 0], 0.05));
      g.add(M(G.cyl, S, [0, 0.45, 0], [0.08, 0.5, 0.08]));
      g.add(M(G.box, S, [0, 0.82, 0], [0.34, 0.26, 0.34], [0, 0, 0], 0.05));
      g.add(M(G.box, glow(0xffcf8a), [0, 0.82, 0.171], [0.16, 0.14, 0.01]));
      g.add(M(G.cone, S, [0, 1.08, 0], [0.32, 0.22, 0.32], [0, Math.PI / 4, 0], 0.05));
    }
    return g;
  }
  function plant(T) {
    const g = new THREE.Group();
    g.add(M(G.cyl, toon(0x6a4a3a), [0, 0.18, 0], [0.18, 0.36, 0.18], [0, 0, 0], 0.08));
    for (let k = 0; k < 5; k++)
      g.add(M(G.sph, toon(T.plant), [Math.cos(k * 1.3) * 0.13, 0.5 + (k % 2) * 0.15, Math.sin(k * 1.3) * 0.13], [0.16, 0.16, 0.16], [0, 0, 0], 0.08));
    return g;
  }
  function bookshelf(T) {
    const g = new THREE.Group(),
      cols = T.glass.concat([T.wood[0]]);
    g.add(M(G.box, toon(T.wood[1]), [0, 1.0, 0], [1.4, 2.0, 0.4], [0, 0, 0], 0.03));
    for (let sy = 0; sy < 4; sy++)
      for (let b = 0; b < 9; b++)
        g.add(
          M(
            G.box,
            toon(new THREE.Color(cols[Math.floor(rnd() * cols.length)]).getHex()),
            [-0.56 + b * 0.14, 0.32 + sy * 0.45, 0.12],
            [0.11, 0.3 + rnd() * 0.08, 0.15],
          ),
        );
    return g;
  }

  // ---------- world (rebuilt on theme change) ----------
  let sized = false,
    world = null,
    agents3d = [],
    pickable = [],
    flames = [],
    lights = [],
    roomCenters = [];
  let T_CUR = null;
  function build(T, refit = true) {
    T_CUR = T;
    if (world) {
      // A world that was never drawn (the view is hidden) holds no shader the next one needs: free the older one now,
      // so hidden rebuilds cannot pile up.
      disposeStale();
      scene.remove(world);
      world.traverse((o) => {
        if (o.isCSS2DObject) o.element.remove(); // removing a parent does not remove its labels
        if (o.geometry && !SHARED.has(o.geometry)) stale.push(o.geometry);
        for (const m of [o.material].flat().filter(Boolean)) if (!SHARED.has(m)) stale.push(m);
      });
    }
    world = new THREE.Group();
    scene.add(world);
    for (const el of pins.values()) el.remove();
    pins.clear(); // agents are rebuilt, so their pins and links are too
    for (const l of [...links]) dropLink(l);
    anchors.clear();
    spots.clear();
    trips.length = 0;
    balls.length = 0;
    agents3d = [];
    pickable = [];
    flames = [];
    lights = [];
    roomCenters = [];
    seed = 11;
    scene.background = new THREE.Color(T.sky);
    scene.fog = new THREE.Fog(T.sky, 60, 110);
    renderer.toneMappingExposure = T.app ? T.exposure : (T.exposure ?? 1.5) * 0.82;
    hemi.color.setHex(T.hemi[0]);
    hemi.groundColor.setHex(T.hemi[1]);
    for (const [k, v] of Object.entries(T.ui)) root.style.setProperty(k, v);
    // Text on the accent colour: dark on a light accent (Ink Mono's is white), white otherwise.
    {
      const c = new THREE.Color(T.ui["--acc"]),
        l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
      root.style.setProperty("--accfg", l > 0.45 ? "#111111" : "#ffffff");
    }
    FONT = T.font;
    Object.assign(C, T.status ?? C0);
    root.style.setProperty("--font-display", `"${T.font}", system-ui, sans-serif`);
    root.style.setProperty("--font-brand", `"${T.brand ?? T.font}", system-ui, sans-serif`);
    for (const [k, v] of Object.entries({ "--busy": C.busy, "--waiting": C.waiting, "--shell": C.shell, "--error": C.stuck, "--idle": C.idle }))
      root.style.setProperty(k, "#" + v.toString(16).padStart(6, "0"));
    const glassMap = glassTex(T),
      wallMap = wallTex(T.wall[1]),
      rugMap = rugTex(T.rug);
    // Office: one big room per project, one corner per worktree, one desk per agent session in that corner.
    const GAP = 2.4,
      PAD = 0.7,
      CD = 7.4,
      LOUNGE = 3.4;
    const plans = projects.map((proj) => {
      const cols = proj.worktrees.length > 1 ? 2 : 1,
        rows = Math.ceil(proj.worktrees.length / cols);
      const cw = proj.worktrees.map((w) => Math.max(7.2, w.agents.length * 4.4 + 1));
      const colW = [...Array(cols)].map((_, c) => Math.max(...cw.filter((_, i) => i % cols === c)));
      const W = colW.reduce((a, b) => a + b, 0) + (cols + 1) * PAD,
        D = rows * CD + (rows + 1) * PAD + LOUNGE;
      const corners = proj.worktrees.map((wt, i) => {
        const c = i % cols,
          r = Math.floor(i / cols);
        const x = -W / 2 + PAD + colW.slice(0, c).reduce((a, b) => a + b, 0) + c * PAD + colW[c] / 2;
        return { wt, x, z: -D / 2 + PAD + r * (CD + PAD) + CD / 2, w: colW[c] };
      });
      return { proj, W, D, corners };
    });
    // One office floor, left to right: lobby, project rooms, Monitor room, on one slab with a corridor in front.
    const LW = 10,
      LD = 9,
      st = stationSize(),
      maxD = Math.max(LD, st.SD, ...plans.map((p) => p.D));
    const rowW = LW + plans.reduce((a, p) => a + p.W, 0) + st.SW + GAP * (plans.length + 1),
      YD = 6;
    world.add(M(G.box, toon(new THREE.Color(T.wall[0]).multiplyScalar(0.55).getHex()), [0, -0.16, -maxD / 2 + GAP / 2], [rowW + 1.2, 0.2, maxD + GAP + 0.6]));
    world.add(M(G.box, toon(new THREE.Color(T.rug[0]).multiplyScalar(0.7).getHex()), [0, -0.05, GAP / 2], [rowW, 0.1, GAP - 0.2]));
    world.add(M(G.box, glow(new THREE.Color(T.ui["--acc"]).getHex(), { transparent: true, opacity: 0.5 }), [0, 0.006, GAP / 2], [rowW, 0.01, 0.06]));
    let cx = -rowW / 2,
      look = 0;
    buildLobby(T, cx, LW, LD);
    cx += LW + GAP;
    for (const plan of plans) {
      const { proj, W, D } = plan;
      const R = new THREE.Group();
      R.position.set(cx + W / 2, 0, -D / 2);
      world.add(R);
      cx += W + GAP;
      roomCenters.push({ name: proj.name, pos: R.position.clone().add(new THREE.Vector3(0, 0.6, 0)), zoom: Math.min(1.5, 30 / Math.max(W, D)) });
      R.add(M(G.box, toon(0xffffff, { map: floorTex(T.floor, [W / 2, D / 2]) }), [0, -0.1, 0], [W, 0.2, D]));
      for (const [x, z, sx, sz] of [
        [0, D / 2, W, 0.12],
        [W / 2, 0, 0.12, D],
      ])
        R.add(M(G.box, toon(T.trim), [x, 0.03, z], [sx, 0.1, sz]));
      // back wall full height, left wall low so the room stays open to the camera
      R.add(M(G.box, toon(T.wall[0], { map: wallMap }), [0, 1.7, -D / 2], [W, 3.6, 0.25]));
      R.add(M(G.box, toon(T.wall[0], { map: wallMap }), [-W / 2, 0.45, 0], [0.25, 0.9, D]));
      R.add(M(G.box, toon(T.trim), [0, 3.55, -D / 2 + 0.05], [W, 0.12, 0.35]));
      R.add(M(G.box, toon(T.trim), [-W / 2, 0.92, 0], [0.35, 0.06, D]));
      const nWin = Math.max(2, Math.floor(W / 4.2));
      for (let k = 0; k < nWin; k++) {
        const wx = -W / 2 + ((k + 0.5) * W) / nWin;
        const w = windowMesh(T, glassMap);
        w.position.set(wx, T.window === "arch" ? 1.2 : 0.9, -D / 2 + 0.14);
        R.add(w);
      }
      for (let k = 0; k <= nWin; k++)
        R.add(
          M(
            G.cyl,
            toon(T.wall[0]),
            [Math.min(W / 2 - 0.25, Math.max(-W / 2 + 0.25, -W / 2 + (k * W) / nWin)), 1.7, -D / 2 + 0.25],
            [0.18, 3.4, 0.18],
            [0, 0, 0],
            0.04,
          ),
        );
      for (let pz = -D / 2 + 2.5; pz < D / 2; pz += 4) R.add(M(G.cyl, toon(T.wall[0]), [-W / 2, 0.75, pz], [0.2, 1.5, 0.2], [0, 0, 0], 0.04));
      const pl = new THREE.PointLight(T.light, 14, Math.max(W, D) * 0.9, 1.4);
      pl.position.set(0, 3.2, 0);
      R.add(pl);
      lights.push(pl);
      const rl = label(proj.name, {
        kind: "room",
        color: T.ui["--gold"],
        size: 0.7,
        plate: T.ui["--card"] + "dd",
        edge: T.ui["--gold"] + "88",
        font: `800 44px "${FONT}", sans-serif`,
      });
      rl.position.set(0, 4.3, -D / 2);
      R.add(rl);
      // lounge along the front
      const lz = D / 2 - LOUNGE / 2;
      R.add(M(G.disc, toon(0xffffff, { map: rugMap }), [0, 0.012, lz], [1.5, 1.5, 1], [-Math.PI / 2, 0, 0]));
      const sofa = new THREE.Group();
      sofa.position.set(0, 0, lz + 1.0);
      R.add(sofa);
      sofa.add(M(G.box, toon(new THREE.Color(T.rug[0]).getHex()), [0, 0.22, 0], [2.0, 0.3, 0.6], [0, 0, 0], 0.03));
      sofa.add(M(G.box, toon(new THREE.Color(T.rug[0]).getHex()), [0, 0.5, 0.25], [2.0, 0.5, 0.15], [0, 0, 0], 0.03));
      R.add(M(G.cyl, toon(T.wood[0]), [0, 0.25, lz], [0.4, 0.05, 0.4], [0, 0, 0], 0.06));
      R.add(M(G.cyl, toon(T.wood[1]), [0, 0.12, lz], [0.06, 0.25, 0.06]));
      const lp = lamp(T, flames);
      lp.position.set(1.6, 0, lz + 1.0);
      R.add(lp);
      const d1 = decor(T, T.decor, flames);
      d1.position.set(-W / 2 + 0.8, 0, lz);
      R.add(d1);
      for (const px of [-2.4, 2.6, W / 2 - 0.7]) {
        const p = plant(T);
        p.position.set(px, 0, lz + 0.6);
        R.add(p);
      }
      // scenery that idle agents visit: a coffee bar, a cat on the rug, beanbags, a wall clock
      const cb = kitProp(T, "bar");
      cb.position.set(W / 2 - 2.4, 0, lz - 0.4);
      R.add(cb);
      const cat = kitProp(T, "pet");
      cat.position.set(-0.9, 0, lz - 0.5);
      R.add(cat);
      for (const bx of [-W / 2 + 2.4, -W / 2 + 3.4]) {
        const st = kitProp(T, "seat");
        st.position.set(bx, 0, lz + 0.6);
        R.add(st);
      }
      const wb = whiteboard(look);
      wb.position.set(W / 4, 1.9, -D / 2 + 0.16);
      R.add(wb);
      const clock = new THREE.Group();
      clock.position.set(-W / 4, 2.7, -D / 2 + 0.14);
      R.add(clock);
      clock.add(
        M(G.cyl, toon(0xffffff), [0, 0, 0], [0.32, 0.05, 0.32], [Math.PI / 2, 0, 0], 0.08),
        M(G.box, toon(0x222222), [0, 0.09, 0.03], [0.03, 0.2, 0.01]),
        M(G.box, toon(0x222222), [0.06, 0, 0.03], [0.14, 0.03, 0.01]),
      );
      // along the back wall: bookshelves and a printer; by the side wall: a water cooler and a tall plant
      for (const bx of [-W / 2 + 1.4, W / 2 - 1.4]) {
        const bs = bookshelf(T);
        bs.position.set(bx, 0, -D / 2 + 0.4);
        R.add(bs);
      }
      const pr = kitProp(T, "corner");
      pr.position.set(W / 2 - 3.2, 0, -D / 2 + 0.5);
      R.add(pr);
      const wc = kitProp(T, "tall");
      wc.position.set(-W / 2 + 0.6, 0, lz - 1.6);
      R.add(wc);
      const tall = plant(T);
      tall.scale.setScalar(1.8);
      tall.position.set(W / 2 - 0.6, 0, -D / 2 + 0.7);
      R.add(tall);
      const at = (x, z) => R.position.clone().add(new THREE.Vector3(x, 0, z));
      spots.set(proj.name, { coffee: at(W / 2 - 2.4, lz + 0.3), cat: at(-0.9, lz - 0.05), catObj: cat, sofa: [at(-0.7, lz + 0.4), at(0.7, lz + 0.4)] });
      for (const c of plan.corners) {
        c.wt.agents.forEach((a) => (a.room = proj.name));
        buildCorner(T, R, c, look++);
        look += 3;
      }
    }
    buildStation(T, cx, st);
    // yard for detached sessions along the front of all rooms
    const Y = new THREE.Group();
    Y.position.set(0, 0, GAP + YD / 2);
    world.add(Y);
    roomCenters.push({ name: "sân sau", pos: Y.position.clone().add(new THREE.Vector3(0, 0.6, 0)), zoom: 1.4 });
    buildYard(T, Y, rowW, YD);
    applyStatus();
    renderRoomChips();
    if (sized && refit) fit();
  }
  /** One worktree's corner of a project room: a tinted zone, its name, its agents and their helpers, its ports. */
  function buildCorner(T, R, { wt, x, z, w }, lookIdx) {
    const C2 = new THREE.Group();
    C2.position.set(x, 0, z);
    R.add(C2);
    C2.userData.wt = wt.name;
    anchors.set(wt.name, C2);
    const tint = new THREE.Color(T.rug[0]);
    C2.add(M(G.plane, glow(tint, { transparent: true, opacity: 0.16, depthWrite: false }), [0, 0.015, 0], [w - 0.2, CD_ - 0.2, 1], [-Math.PI / 2, 0, 0]));
    for (const [px, pz, sx, sz] of [
      [0, -CD_ / 2 + 0.1, w - 0.2, 0.06],
      [0, CD_ / 2 - 0.1, w - 0.2, 0.06],
      [-w / 2 + 0.1, 0, 0.06, CD_ - 0.2],
      [w / 2 - 0.1, 0, 0.06, CD_ - 0.2],
    ])
      C2.add(M(G.box, glow(tint, { transparent: true, opacity: 0.7 }), [px, 0.02, pz], [sx, 0.02, sz]));
    const sign = label(`${wt.name}  ·  ${wt.branch}`, {
      kind: "sign",
      size: 0.36,
      color: T.ui["--text"],
      plate: T.ui["--card"] + "ee",
      edge: T.ui["--gold"] + "aa",
    });
    sign.center.set(0, 0.5);
    sign.position.set(-w / 2 + 0.3, 0.3, CD_ / 2 - 0.35);
    C2.add(sign); // front edge, where no chibi covers it
    const n = wt.agents.length;
    wt.agents.forEach((a) => (a.branch = wt.branch));
    wt.agents.forEach((a, i) => addAgent(T, a, C2, (i - (n - 1) / 2) * 4.4, -1.9, false, lookIdx + i * 5));
    if (wt.ports.length) {
      const lp = new THREE.Group();
      lp.position.set(w / 2 - 0.5, 0, CD_ / 2 - 0.6);
      C2.add(lp);
      lp.add(M(G.cyl, toon(0x15101a), [0, 1.1, 0], [0.05, 2.2, 0.05], [0, 0, 0], 0.2));
      lp.add(M(G.box, toon(0x15101a), [-0.3, 2.15, 0], [0.7, 0.05, 0.05]));
      wt.ports.forEach(([port, cmd], pi) => {
        const y = 1.85 - pi * 0.55;
        lp.add(M(G.box, toon(0x15101a), [-0.55, y + 0.2, 0], [0.02, 0.3 + pi * 0.55, 0.02]));
        lp.add(M(G.box, glow(0x3ecf8e, { transparent: true, opacity: 0.9 }), [-0.55, y, 0], [0.18, 0.24, 0.18], [0, 0, 0], 0.15));
        lp.add(M(G.cone, toon(0x15101a), [-0.55, y + 0.16, 0], [0.15, 0.1, 0.15]));
        const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
        l.position.set(-0.55, y - 0.3, 0.25);
        lp.add(l);
      });
    }
  }
  const CD_ = 7.4;
  function buildYard(T, R, W, D) {
    R.add(M(G.box, toon(0xffffff, { map: floorTex([T.ground[0], T.ground[1], "grass"], [W / 3, D / 3]) }), [0, -0.12, 0], [W, 0.16, D]));
    R.add(M(G.box, toon(0x8a8478), [0, -0.02, 0], [W, 0.04, 1.6]));
    // fountain
    R.add(M(G.cyl, toon(0x8a8478), [0, 0.2, 0], [1.3, 0.4, 1.3], [0, 0, 0], 0.03));
    R.add(M(G.cyl, glow(0x5ab0d8, { transparent: true, opacity: 0.75 }), [0, 0.38, 0], [1.15, 0.04, 1.15]));
    R.add(M(G.cyl, toon(0x8a8478), [0, 0.8, 0], [0.12, 1.0, 0.12]));
    R.add(M(G.cyl, toon(0x8a8478), [0, 1.3, 0], [0.5, 0.08, 0.5], [0, 0, 0], 0.05));
    for (let x = -W / 2 + 0.2; x <= W / 2; x += 0.45) {
      R.add(M(G.cyl, toon(0x0f0b12), [x, 0.4, D / 2 - 0.1], [0.025, 0.8, 0.025]));
      R.add(M(G.cone, toon(0x0f0b12), [x, 0.85, D / 2 - 0.1], [0.05, 0.1, 0.05]));
    }
    R.add(M(G.box, toon(0x0f0b12), [0, 0.7, D / 2 - 0.1], [W, 0.03, 0.03]));
    for (const [tx, tz] of [
      [-W / 2 + 1.2, -D / 2 + 1.2],
      [W / 2 - 1.2, -D / 2 + 1.5],
      [-W / 2 + 4, D / 2 - 1.6],
      [W / 2 - 4, D / 2 - 1.4],
      [-9, -1],
      [9, 1],
    ]) {
      const tr2 = tree(T, T.kit ?? "modern");
      tr2.position.set(tx, 0, tz);
      R.add(tr2);
    }
    for (const lx of [-1.6, 1.6]) {
      R.add(M(G.cyl, toon(0x15101a), [lx, 0.9, 2.5], [0.04, 1.8, 0.04]));
      R.add(M(G.box, glow(T.light), [lx, 1.85, 2.5], [0.2, 0.25, 0.2], [0, 0, 0], 0.15));
    }
    const pl = new THREE.PointLight(T.light, 8, 10, 1.5);
    pl.position.set(0, 2.5, 1);
    R.add(pl);
    lights.push(pl);
    const l = label("Sân sau", {
      kind: "room",
      color: T.ui["--gold"],
      size: 0.5,
      plate: T.ui["--card"] + "dd",
      edge: T.ui["--gold"] + "88",
    });
    l.position.set(0, 2.2, -D / 2 + 0.3);
    R.add(l);
    // benches, flower beds, a vending machine and a ping-pong table for idle agents
    for (const bx of [-6, 6]) {
      const b = new THREE.Group();
      b.position.set(bx, 0, -D / 2 + 1.2);
      R.add(b);
      b.add(
        M(G.box, toon(T.wood[0]), [0, 0.35, 0], [1.6, 0.08, 0.45], [0, 0, 0], 0.04),
        M(G.box, toon(T.wood[0]), [0, 0.6, -0.2], [1.6, 0.4, 0.06], [0, 0, 0], 0.04),
      );
      for (const lx of [-0.65, 0.65]) b.add(M(G.box, toon(0x2a2a2a), [lx, 0.17, 0], [0.06, 0.34, 0.4]));
    }
    for (const [fx, fz] of [
      [-3.2, 1.9],
      [3.2, 1.9],
      [-12, -1.8],
      [12, -1.8],
    ]) {
      R.add(M(G.box, toon(0x7a5034), [fx, 0.12, fz], [1.5, 0.24, 0.6], [0, 0, 0], 0.04));
      for (let k = 0; k < 6; k++) R.add(M(G.sph, toon([0xff6a8a, 0xffd34f, 0xb48aff][k % 3]), [fx - 0.6 + k * 0.24, 0.32, fz + (k % 2 ? 0.1 : -0.1)], 0.09));
    }
    const vm = kitProp(T, "stand");
    vm.position.set(W / 2 - 1.8, 0, -D / 2 + 0.9);
    R.add(vm);
    const pp = new THREE.Group();
    pp.position.set(-W / 2 + 7, 0, 1.2);
    R.add(pp);
    pp.add(M(G.box, toon(0x2f7a52), [0, 0.55, 0], [1.8, 0.05, 1.0], [0, 0, 0], 0.03), M(G.box, toon(0xffffff), [0, 0.64, 0], [0.02, 0.14, 1.0]));
    for (const lx of [-0.75, 0.75]) pp.add(M(G.box, toon(0x2a2a2a), [lx, 0.27, 0], [0.06, 0.55, 0.8]));
    // three theme props (a picnic table, a swing and a hoop in the modern kit) and parked vehicles
    for (const [slot, x, z] of [
      ["yardA", -W / 2 + 12, -0.6],
      ["yardB", W / 2 - 8, 1.6],
      ["yardC", W / 2 - 4.5, 2.2],
    ]) {
      const o = kitProp(T, slot);
      o.position.set(x, 0, z);
      R.add(o);
    }
    for (let k = 0; k < 3; k++) {
      const sc = vehicle(T);
      sc.position.x = -W / 2 + 3 + k * 0.45;
      sc.position.z = -D / 2 + 1.2;
      sc.position.y += 0.08;
      sc.rotation.y = 0.2;
      R.add(sc);
    }
    const ya = (x, z) => R.position.clone().add(new THREE.Vector3(x, 0, z));
    spots.set("yard", {
      pingpong: [ya(-W / 2 + 5.8, 1.2), ya(-W / 2 + 8.2, 1.2)],
      pingY: 0.75,
      box: [ya(-W / 2 + 2, -D / 2 + 1.5), ya(W / 2 - 3, D / 2 - 1.5)],
      vending: ya(W / 2 - 1.8, -D / 2 + 1.9),
    });
    yard.forEach((a) => (a.room = "yard"));
    yard.forEach((a, i) => addAgent(T, a, R, -5 + i * 10, 0.4, true, 40 + i));
  }

  // ---------- lobby: logo wall, reception, waiting sofa, a glass meeting room; the orange-cap courier waits here ----------
  function buildLobby(T, x0, W, D) {
    const R = new THREE.Group();
    R.position.set(x0 + W / 2, 0, -D / 2);
    world.add(R);
    roomCenters.push({ name: "Sảnh", pos: R.position.clone().add(new THREE.Vector3(0, 0.6, 0)), zoom: Math.min(1.5, 30 / Math.max(W, D)) });
    const acc = new THREE.Color(T.ui["--acc"]).getHex();
    R.add(M(G.box, toon(0xffffff, { map: floorTex(T.floor, [W / 2, D / 2]) }), [0, -0.1, 0], [W, 0.2, D]));
    R.add(M(G.box, toon(T.wall[0]), [0, 1.8, -D / 2], [W, 3.8, 0.25]));
    R.add(M(G.box, toon(T.wall[0]), [-W / 2, 0.45, 0], [0.25, 0.9, D]));
    R.add(M(G.box, toon(T.trim), [0, 3.75, -D / 2 + 0.05], [W, 0.12, 0.35]));
    const logo = tex(512, 160, (g, w, h) => {
      g.fillStyle = T.ui["--card"];
      g.fillRect(0, 0, w, h);
      g.fillStyle = T.ui["--acc"];
      g.fillRect(28, 44, 72, 72);
      g.fillStyle = "#fff";
      g.font = `800 52px "${FONT}", sans-serif`;
      g.fillText("›_", 36, 100);
      g.fillStyle = T.ui["--text"];
      g.font = `800 64px "${FONT}", sans-serif`;
      g.fillText("ikeTerm", 124, 104);
      g.fillStyle = T.ui["--mut"] ?? "#999";
      g.font = `500 22px "${FONT}", sans-serif`;
      g.fillText("agents at work", 128, 140);
    });
    R.add(M(G.box, new THREE.MeshBasicMaterial({ map: logo, toneMapped: false }), [-2.0, 2.2, -D / 2 + 0.15], [4.6, 1.44, 0.04]));
    const desk = new THREE.Group();
    desk.position.set(-2.4, 0, -D / 2 + 3.0);
    R.add(desk);
    desk.add(
      M(G.box, toon(0xf3f1ec), [0, 0.55, 0], [3.2, 1.1, 0.7], [0, 0, 0], 0.03),
      M(G.box, toon(0xf3f1ec), [1.85, 0.55, -0.55], [0.7, 1.1, 1.8], [0, 0, 0], 0.03),
      M(G.box, glow(acc), [0, 0.75, 0.36], [3.2, 0.08, 0.01]),
      M(G.box, toon(T.wood[0]), [0.3, 1.13, 0], [3.8, 0.06, 0.85], [0, 0, 0], 0.03),
      M(G.box, toon(0x1d1f27), [-0.6, 1.35, -0.1], [0.5, 0.34, 0.04], [0, 0.3, 0], 0.06),
    );
    const sofa = new THREE.Group();
    sofa.position.set(-W / 2 + 1.6, 0, D / 2 - 1.6);
    sofa.rotation.y = Math.PI / 2;
    R.add(sofa);
    const rug = new THREE.Color(T.rug[0]).getHex();
    sofa.add(M(G.box, toon(rug), [0, 0.22, 0], [2.2, 0.3, 0.65], [0, 0, 0], 0.03), M(G.box, toon(rug), [0, 0.5, -0.27], [2.2, 0.5, 0.15], [0, 0, 0], 0.03));
    R.add(M(G.cyl, toon(T.wood[0]), [-W / 2 + 2.7, 0.22, D / 2 - 1.6], [0.45, 0.05, 0.45], [0, 0, 0], 0.06));
    for (const [px, pz] of [
      [-W / 2 + 0.6, -D / 2 + 0.7],
      [W / 2 - 3.6, -D / 2 + 0.7],
      [-W / 2 + 0.6, D / 2 - 0.5],
    ]) {
      const pt = plant(T);
      pt.scale.setScalar(1.4);
      pt.position.set(px, 0, pz);
      R.add(pt);
    }
    const mr = new THREE.Group();
    mr.position.set(W / 2 - 1.7, 0, -D / 2 + 2.0);
    R.add(mr);
    const glass = new THREE.MeshBasicMaterial({ color: 0xbfe6ff, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
    for (const [x, z, sx, sz] of [
      [-1.5, 0, 0.05, 3.6],
      [0, 1.8, 3.0, 0.05],
    ]) {
      mr.add(M(G.box, glass, [x, 1.2, z], [sx, 2.4, sz]));
      mr.add(M(G.box, toon(0x2a2d36), [x, 2.42, z], [Math.max(sx, 0.06), 0.06, Math.max(sz, 0.06)]));
    }
    mr.add(M(G.box, toon(T.wood[0]), [0, 0.42, 0], [1.6, 0.06, 1.0], [0, 0, 0], 0.04), M(G.cyl, toon(T.wood[1]), [0, 0.2, 0], [0.08, 0.4, 0.08]));
    for (const [x, z] of [
      [-0.55, -0.8],
      [0.55, -0.8],
      [-0.55, 0.8],
      [0.55, 0.8],
    ])
      mr.add(M(G.box, toon(0x3a3d48), [x, 0.3, z], [0.4, 0.06, 0.4], [0, 0, 0], 0.08));
    mr.add(M(G.box, toon(0xffffff), [0, 1.5, -1.7], [1.8, 1.0, 0.04]));
    const ml = label(tr("Phòng họp"), { kind: "sign", size: 0.26, color: T.ui["--text"], plate: T.ui["--card"] + "ee", edge: T.ui["--gold"] + "88" });
    ml.position.set(0, 2.7, 1.8);
    mr.add(ml);
    const rl = label(tr("Sảnh · lễ tân"), {
      kind: "room",
      color: T.ui["--gold"],
      size: 0.7,
      plate: T.ui["--card"] + "dd",
      edge: T.ui["--gold"] + "88",
      font: `800 44px "${FONT}", sans-serif`,
    });
    rl.position.set(0, 4.5, -D / 2);
    R.add(rl);
    const pl = new THREE.PointLight(T.light, 12, Math.max(W, D), 1.4);
    pl.position.set(0, 3, 0);
    R.add(pl);
    lights.push(pl);
    courier = makeCourier(T, R, 0.4, -D / 2 + 4.6);
  }
  /** A whiteboard with sticky notes for a project room's back wall. */
  function whiteboard(n) {
    const g = new THREE.Group();
    g.add(M(G.box, toon(0xf7f7f4), [0, 0, 0], [2.4, 1.3, 0.05], [0, 0, 0], 0.03), M(G.box, toon(0x9aa0aa), [0, -0.7, 0.06], [2.4, 0.06, 0.1]));
    for (let k = 0; k < 9; k++)
      g.add(
        M(
          G.box,
          toon([0xffd34f, 0xff9ab0, 0x9be7c4, 0x9cc8ff][(k + n) % 4]),
          [-0.85 + (k % 3) * 0.85 + ((k * 7 + n) % 3) * 0.06, 0.32 - Math.floor(k / 3) * 0.36, 0.035],
          [0.26, 0.26, 0.01],
        ),
      );
    return g;
  }

  // ---------- Monitor room: one watcher per monitor, a video wall of recent events, a courier of its own ----------
  const TOOL_C = { Jira: 0x2684ff, GitLab: 0xfc6d26, GitHub: 0xc9d1d9, Sentry: 0xa78bfa, Lịch: 0xb48aff, Shell: 0x3ecf8e, ikeTerm: 0x5ad1e6 };
  const MON_C = { ok: 0x3ecf8e, firing: 0xf5a524, error: 0xff4d6d, paused: 0x8a7a95 };
  const MON_LABEL = { ok: "đang chạy", firing: "có sự kiện", error: "lỗi", paused: "tạm dừng" };
  const toolHex = (tool) => "#" + (TOOL_C[tool] ?? 0xffffff).toString(16).padStart(6, "0");
  let wallCanvas = null,
    wallTexture = null;
  function stationSize() {
    const per = 3,
      rows = Math.max(1, Math.ceil(monitors.length / per));
    return { per, SW: per * 4.6 + 1.6, SD: rows * 4.4 + 5.4 };
  }
  function buildStation(T, x0, { per, SW, SD }) {
    watchers = [];
    const R = new THREE.Group();
    R.position.set(x0 + SW / 2, 0, -SD / 2);
    world.add(R);
    roomCenters.push({ name: "Phòng Monitor", pos: R.position.clone().add(new THREE.Vector3(0, 0.6, 0)), zoom: Math.min(1.5, 30 / Math.max(SW, SD)) });
    const acc = new THREE.Color(T.ui["--acc"]).getHex();
    R.add(M(G.box, toon(new THREE.Color(T.ui["--card"]).getHex()), [0, -0.1, 0], [SW, 0.2, SD]));
    for (let gx = -SW / 2 + 1; gx < SW / 2; gx += 1.2) R.add(M(G.box, glow(acc, { transparent: true, opacity: 0.14 }), [gx, 0.005, 0], [0.025, 0.01, SD]));
    for (let gz = -SD / 2 + 1; gz < SD / 2; gz += 1.2) R.add(M(G.box, glow(acc, { transparent: true, opacity: 0.14 }), [0, 0.005, gz], [SW, 0.01, 0.025]));
    R.add(M(G.box, toon(T.wall[0]), [0, 1.8, -SD / 2], [SW, 3.8, 0.25]));
    R.add(M(G.box, toon(T.wall[0]), [SW / 2, 0.45, 0], [0.25, 0.9, SD]));
    R.add(M(G.box, toon(T.trim), [0, 3.75, -SD / 2 + 0.05], [SW, 0.12, 0.35]));
    // video wall: recent events from every monitor
    wallCanvas = document.createElement("canvas");
    wallCanvas.width = 1024;
    wallCanvas.height = 400;
    wallTexture = new THREE.CanvasTexture(wallCanvas);
    wallTexture.colorSpace = THREE.SRGBColorSpace;
    const ww = Math.min(SW - 2.4, 7.4),
      wh = (ww * 400) / 1024; // stays inside the 3.8 high wall
    R.add(M(G.box, toon(0x15151c), [0, 2.15, -SD / 2 + 0.16], [ww + 0.25, wh + 0.25, 0.08], [0, 0, 0], 0.03));
    const scr = new THREE.Mesh(G.plane, new THREE.MeshBasicMaterial({ map: wallTexture, toneMapped: false }));
    scr.scale.set(ww, wh, 1);
    scr.position.set(0, 2.15, -SD / 2 + 0.21);
    R.add(scr);
    const pl = new THREE.PointLight(acc, 10, Math.max(SW, SD), 1.4);
    pl.position.set(0, 3, 0);
    R.add(pl);
    lights.push(pl);
    const rl = label(tr("Phòng Monitor"), {
      kind: "room",
      color: T.ui["--gold"],
      size: 0.7,
      plate: T.ui["--card"] + "dd",
      edge: T.ui["--gold"] + "88",
      font: `800 44px "${FONT}", sans-serif`,
    });
    rl.position.set(0, 4.5, -SD / 2);
    R.add(rl);
    // server racks by the side wall
    for (const rz of [-SD / 2 + 1.2, -SD / 2 + 2.2]) {
      const rk = new THREE.Group();
      rk.position.set(SW / 2 - 0.6, 0, rz);
      R.add(rk);
      rk.add(M(G.box, toon(0x1b1d24), [0, 1.0, 0], [0.7, 2.0, 0.8], [0, 0, 0], 0.03));
      for (let k = 0; k < 8; k++)
        rk.add(M(G.box, glow([0x3ecf8e, 0x4fc3f7, 0xf5a524][k % 3]), [-0.36, 0.3 + k * 0.22, -0.2 + (k % 3) * 0.12], [0.01, 0.05, 0.08]));
    }
    monitors.forEach((m, i) => addWatcher(T, m, R, ((i % per) - (per - 1) / 2) * 4.6, -SD / 2 + 3.4 + Math.floor(i / per) * 4.4));
    for (const px of [-SW / 2 + 0.7, SW / 2 - 0.7]) {
      const pt = plant(T);
      pt.position.set(px, 0, SD / 2 - 0.7);
      R.add(pt);
    }
    mcourier = makeCourier(T, R, -SW / 2 + 1.4, SD / 2 - 1.0, { cap: 0x4fc3f7, plate: "rgba(79,195,247,.95)", hash: 0.2 });
    drawWall();
  }
  function addWatcher(T, m, R, x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    R.add(g);
    const it = { data: { name: m.name, helper: false, monitor: true, mon: m }, group: g, hud: new THREE.Group(), k: 1 };
    g.add(it.hud);
    const tc = TOOL_C[m.tool] ?? 0xffffff,
      desk = new THREE.Group();
    desk.position.set(0, 0, 0.8);
    g.add(desk);
    desk.add(M(G.box, toon(T.wood[0]), [0, 0.4, 0], [1.9, 0.08, 0.62], [0, 0, 0], 0.04));
    for (const sx of [-0.85, 0.85]) desk.add(M(G.box, toon(T.wood[1]), [sx, 0.19, 0], [0.08, 0.38, 0.5]));
    desk.add(M(G.box, toon(T.wood[1]), [0, 0.25, 0.27], [1.7, 0.3, 0.04]), M(G.box, glow(tc), [0, 0.3, 0.295], [1.7, 0.06, 0.01]));
    // three low screens facing the watcher, so the face stays visible over them
    for (const sx of [-0.55, 0, 0.55]) {
      desk.add(M(G.box, toon(0x1d1f27), [sx, 0.6, 0.12], [0.48, 0.32, 0.03], [0, sx * -0.6, 0], 0.08));
      desk.add(M(G.box, glow(tc, { transparent: true, opacity: 0.85 }), [sx, 0.6, 0.1], [0.42, 0.26, 0.005], [0, sx * -0.6, 0]));
    }
    g.add(M(G.box, toon(T.wood[1]), [0, 0.62, -0.42], [0.62, 0.7, 0.08], [0, 0, 0], 0.05));
    g.add(M(G.cyl, toon(0x15101a), [1.15, 0.6, 0.8], [0.04, 1.2, 0.04]));
    it.lamp = new THREE.Mesh(G.sph, new THREE.MeshBasicMaterial({ color: MON_C[m.state] ?? MON_C.ok }));
    it.lamp.position.set(1.15, 1.25, 0.8);
    it.lamp.scale.setScalar(0.14);
    g.add(it.lamp);
    it.ch = CH.makeChibi(+ctype.value || 0, CH.outfitFor("mon " + m.id), CH.hashOf("mon " + m.id));
    it.ch.g.scale.setScalar(1.15);
    g.add(it.ch.g);
    it.ch.body.add(heldProp("monitor"));
    const nl = label(`${m.tool} · ${m.name}`, { kind: "staff", size: 0.3, color: T.ui["--text"], plate: T.ui["--card"] + "e6", edge: toolHex(m.tool) });
    nl.position.set(0, 2.1, 0);
    it.hud.add(nl);
    it.sub = label(`${m.project} → ${m.targetName}`, {
      kind: "helper",
      size: 0.22,
      color: T.ui["--text"],
      plate: T.ui["--card"] + "cc",
      edge: toolHex(m.tool) + "88",
    });
    it.sub.position.set(0, 0.25, 1.45);
    it.hud.add(it.sub);
    nl.element.onclick = () => showMon(it);
    nl.element.title = tr("Mở monitor");
    it.ch.g.traverse((o) => {
      if (o.isMesh) {
        o.userData.monitor = it;
        pickable.push(o);
      }
    });
    it.lamp.userData.monitor = it;
    pickable.push(it.lamp);
    watchers.push(it);
  }
  function setLamp(w) {
    w.lamp.material.color.setHex(MON_C[w.firingUntil > now() ? "firing" : w.data.mon.state] ?? MON_C.ok);
    invalidate();
  }
  function drawWall() {
    if (!wallCanvas) return;
    const g = wallCanvas.getContext("2d"),
      W = 1024,
      H = 400;
    g.fillStyle = "#0b0f1a";
    g.fillRect(0, 0, W, H);
    g.font = `700 30px "${FONT}", sans-serif`;
    if (!monitors.length) {
      g.fillStyle = "#8d9ab8";
      g.fillText(tr("Chưa có monitor"), 28, 48);
    } else {
      const on = monitors.filter((m) => m.state !== "paused").length,
        err = monitors.filter((m) => m.state === "error").length;
      g.fillStyle = "#7cf0b9";
      g.fillText(tr("● {n} monitor đang chạy", { n: on }), 28, 48);
      if (err) {
        g.fillStyle = "#ff6b86";
        g.fillText(tr("▲ {n} lỗi", { n: err }), 520, 48);
      }
    }
    g.fillStyle = "#2a3350";
    g.fillRect(28, 66, W - 56, 2);
    monFeed.slice(0, 6).forEach((e, i) => {
      const y = 112 + i * 48;
      g.fillStyle = toolHex(e.tool);
      g.fillRect(28, y - 28, 8, 36);
      g.fillStyle = "#8d9ab8";
      g.font = "500 22px ui-monospace, Menlo, monospace";
      g.fillText(e.time, 50, y);
      g.fillStyle = i === 0 ? "#ffffff" : "#c9d3ea";
      g.font = `${i === 0 ? 700 : 500} 26px "${FONT}", sans-serif`;
      const txt = `${e.tool} · ${e.text}`;
      g.fillText(txt.length > 56 ? txt.slice(0, 55) + "…" : txt, 140, y);
    });
    if (wallTexture) wallTexture.needsUpdate = true;
    invalidate();
  }
  const hhmm = () => new Date().toTimeString().slice(0, 5);
  /** One event: the watcher calls it out, the wall and the card log show it; on auto-send the Monitor-room Culi carries it to the target. `quiet` (history at mount) skips the call-out and the trip. */
  function monitorEvent(e, quiet = false) {
    const w = watchers.find((x) => x.data.mon.id === e.monitorId),
      m = monitors.find((x) => x.id === e.monitorId);
    if (!m) return;
    const time = e.time ?? hhmm();
    monFeed.unshift({ time, tool: m.tool, text: e.text });
    if (monFeed.length > 8) monFeed.length = 8;
    m.log = [{ time, text: e.text }, ...(m.log ?? [])].slice(0, 5);
    drawWall();
    if (w && monOpen === w) showMon(w);
    if (quiet || !w) return;
    w.firingUntil = now() + 5;
    setLamp(w);
    later(() => setLamp(w), 5100);
    talk(w, "🔔 " + (e.text.length > 40 ? e.text.slice(0, 39) + "…" : e.text), 2600);
    sfx("pop");
    const target = e.targetId && agents3d.find((x) => x.data.id === e.targetId && !x.data.helper);
    if (target && m.deliver === "auto") courierJob(w, target, "📨 " + (e.text.length > 28 ? e.text.slice(0, 27) + "…" : e.text), tr("Đã nhận"), mcourier);
  }
  let monOpen = null;
  function showMon(w) {
    const el = $("monCard");
    monOpen = w;
    if (!w) {
      el.classList.remove("open");
      return;
    }
    showCard(null);
    const m = w.data.mon,
      col = "#" + (MON_C[m.state] ?? MON_C.ok).toString(16).padStart(6, "0");
    el.innerHTML = `<h3>${esc(m.name)} <span class="pill" style="color:${col}">${tr(MON_LABEL[m.state] ?? m.state)}</span><button type="button" class="x" aria-label="${tr("Đóng")}">✕</button></h3>
      <div class="mut">${esc(m.project)} · ${esc(m.kind)} · ${esc(m.tool)}</div>
      ${m.error ? `<p class="err">${esc(m.error)}</p>` : ""}
      <dl><dt>${tr("Params")}</dt><dd><code>${esc(m.params)}</code></dd><dt>${tr("Chu kỳ")}</dt><dd>${esc(m.every)}</dd>
        <dt>${tr("Gửi tới")}</dt><dd>${esc(m.targetName)} · ${tr(m.deliver === "inbox" ? "hộp thư" : "tự gửi")}</dd><dt>${tr("Lần chạy cuối")}</dt><dd>${esc(m.last ?? "—")}</dd></dl>
      <div class="mut">${tr("Sự kiện gần đây")}</div>
      <ul>${(m.log ?? []).map((x) => `<li><span class="mut">${esc(x.time)}</span> ${esc(x.text)}</li>`).join("") || `<li class="mut">${tr("Chưa có sự kiện.")}</li>`}</ul>
      <div class="row"><button type="button" class="primary" data-a="run">${tr("Chạy ngay")}</button><button type="button" data-a="toggle">${tr(m.state === "paused" ? "Tiếp tục" : "Tạm dừng")}</button><button type="button" data-a="edit">${tr("Sửa…")}</button></div>`;
    el.classList.add("open");
    el.querySelector(".x").onclick = () => showMon(null);
    el.querySelectorAll("[data-a]").forEach((b) => (b.onclick = () => callbacks.monitor(m.id, b.dataset.a)));
  }

  /** What a helper chibi holds: a clipboard for a subagent, a laptop for a bash command, a magnifier for Monitor, books for a workflow. */
  function heldProp(kind) {
    const g = new THREE.Group();
    g.position.set(0, 0.42, 0.24);
    if (kind === "bash") {
      g.add(M(G.box, toon(0x2a2f3a), [0, 0, 0], [0.3, 0.02, 0.2], [0, 0, 0], 0.1));
      g.add(M(G.box, glow(0x3ecf8e), [0, 0.1, -0.09], [0.28, 0.18, 0.01], [-0.3, 0, 0]));
    } else if (kind === "monitor") {
      g.add(M(G.tor, toon(0xd9b26a), [0.05, 0.12, 0], [0.09, 0.09, 0.4]));
      g.add(M(G.disc, glow(0xbfe6ff, { transparent: true, opacity: 0.6 }), [0.05, 0.12, 0], [0.08, 0.08, 1]));
      g.add(M(G.cyl, toon(0x5a3a20), [0.12, 0.0, 0], [0.02, 0.14, 0.02], [0, 0, 0.6]));
    } else if (kind === "workflow")
      [0xc2185b, 0x4f8cff, 0x26a69a].forEach((c, k) => g.add(M(G.box, toon(c), [0, k * 0.06, 0], [0.24 - k * 0.02, 0.05, 0.17], [0, k * 0.25, 0], 0.1)));
    else {
      g.add(M(G.box, toon(0x8a5a3a), [0, 0.04, 0], [0.2, 0.26, 0.02], [-0.5, 0, 0], 0.1));
      g.add(M(G.box, toon(0xffffff), [0, 0.04, 0.012], [0.16, 0.2, 0.01], [-0.5, 0, 0]));
    }
    return g;
  }
  /** One agent at its desk, or (helper) one subagent or background task as a smaller chibi in front of its parent's desk. */
  function addAgent(T, a, parent, x, z, inYard, lookIdx, helper = false) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    parent.add(g);
    const look = T.looks[lookIdx % T.looks.length],
      k = helper ? 0.62 : 1;
    const it = { data: a, group: g, inYard, room: a.room, hud: new THREE.Group(), k };
    // Everything that marks the chibi (status ring, history column, labels) lives in `hud`, which follows it when it walks.
    g.add(it.hud);
    if (!inYard && !helper) {
      const desk = new THREE.Group();
      desk.position.set(0, 0, 0.78);
      g.add(desk);
      const W1 = toon(T.wood[0]),
        W2 = toon(T.wood[1]);
      desk.add(M(G.box, W1, [0, 0.4, 0], [1.5, 0.08, 0.6], [0, 0, 0], 0.04));
      for (const sx of [-0.65, 0.65]) desk.add(M(G.box, W2, [sx, 0.19, 0], [0.08, 0.38, 0.5]));
      desk.add(M(G.box, W2, [0, 0.25, 0.27], [1.3, 0.3, 0.04]));
      for (const s of [-1, 1]) desk.add(M(G.box, toon(0xf1e6cf), [s * 0.13, 0.46, -0.02], [0.25, 0.02, 0.3], [0, 0, s * -0.12], 0.08));
      desk.add(M(G.box, toon(new THREE.Color(T.rug[0]).getHex()), [0, 0.445, -0.02], [0.56, 0.015, 0.34]));
      it.glow = new THREE.Mesh(
        G.plane,
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      it.glow.scale.set(0.6, 0.6, 1);
      it.glow.rotation.x = -Math.PI / 2;
      it.glow.position.set(0, 0.5, -0.02);
      desk.add(it.glow);
      it.rune = M(
        G.ring,
        glow(0xffffff, { transparent: true, opacity: 0.8, side: THREE.DoubleSide }),
        [0, 0.75, -0.02],
        [0.32, 0.32, 0.32],
        [-Math.PI / 2, 0, 0],
      );
      desk.add(it.rune);
      desk.add(candle(T, [0.58, 0.44, -0.15], flames));
      g.add(M(G.box, W2, [0, 0.62, -0.42], [0.62, 0.7, 0.08], [0, 0, 0], 0.05)); // chair
    }
    it.ring = M(G.ring, glow(0xffffff, { transparent: true, opacity: 0.9, side: THREE.DoubleSide }), [0, 0.02, 0], [1.1 * k, 1.1 * k, 1], [-Math.PI / 2, 0, 0]);
    it.ring2 = M(
      G.hex,
      glow(0xffffff, { transparent: true, opacity: 0.6, side: THREE.DoubleSide }),
      [0, 0.021, 0],
      [1.1 * k, 1.1 * k, 1],
      [-Math.PI / 2, 0, 0],
    );
    it.ringK = 1.1 * k;
    it.hud.add(it.ring, it.ring2);
    it.aura = M(G.sph, glow(0xff2244, { transparent: true, opacity: 0.18, depthWrite: false }), [0, 0.85 * k, 0], [0.85 * k, 1.05 * k, 0.85 * k]);
    it.hud.add(it.aura);
    // Style from the dropdown; outfit picked from the agent's name, so it is random-looking but stable.
    // Skin colours come from the name too: every agent looks different, and the same on every visit.
    it.ch = CH.makeChibi(+ctype.value || 0, CH.outfitFor(a.name), CH.hashOf(a.name + (a.parent ?? "")));
    it.ch.g.scale.setScalar(1.15 * k);
    g.add(it.ch.g);
    if (helper) it.ch.body.add(heldProp(a.kind));
    if (helper && !inYard) {
      // a small desk and stool of its own, so a subagent works like its parent does
      const W1 = toon(T.wood[0]),
        W2 = toon(T.wood[1]),
        d = new THREE.Group();
      d.position.set(0, 0, 0.42);
      g.add(d);
      d.add(M(G.box, W1, [0, 0.3, 0], [0.62, 0.05, 0.34], [0, 0, 0], 0.05));
      for (const lx of [-0.27, 0.27]) d.add(M(G.box, W2, [lx, 0.14, 0], [0.04, 0.28, 0.28]));
      d.add(
        M(G.box, toon(0x2a2f3a), [0, 0.42, -0.08], [0.3, 0.2, 0.02], [-0.15, 0, 0], 0.08),
        M(G.box, glow(C[a.done ? "idle" : "busy"]), [0, 0.42, -0.068], [0.26, 0.16, 0.005], [-0.15, 0, 0]),
      );
      g.add(M(G.cyl, W2, [0, 0.12, -0.22], [0.13, 0.24, 0.13], [0, 0, 0], 0.08));
    }
    it.bang = bubble("!", "#e08a00");
    it.bang.position.set(0.5 * k, 2.35 * k, 0);
    it.hud.add(it.bang);
    it.zz = spriteLabel("Zz", { color: "#b9a6e0", plate: null, size: 0.4 * k, font: `italic 700 40px "${FONT}", sans-serif` });
    it.zz.position.set(0.5 * k, 2.0 * k, 0);
    it.zzY = 2.0 * k;
    it.hud.add(it.zz);
    const nl = label(a.name, {
      kind: helper ? "helper" : "agent",
      size: helper ? 0.22 : 0.32,
      color: T.ui["--text"],
      plate: T.ui["--card"] + "e6",
      edge: T.ui["--gold"] + "88",
    });
    nl.position.set(0, helper ? 1.45 : 2.1, 0);
    it.hud.add(nl);
    it.ch.g.traverse((o) => {
      if (o.isMesh) {
        o.userData.agent = it;
        pickable.push(o);
      }
    });
    for (const o of [it.bang, it.zz]) {
      o.userData.agent = it;
      pickable.push(o);
    }
    nl.element.onclick = () => showCard(it);
    nl.element.title = tr("Mở chat");
    agents3d.push(it);
    if (helper) return;
    // helpers in rows of three in front of the desk, each with its own status
    const helpers = [
      ...(a.subs || []).map(([type, desc, done, id]) => ({
        id: "sub:" + id,
        kind: "agent",
        name: type.replace(/^.*:/, "") || "agent",
        type,
        topic: desc,
        done,
      })),
      ...(a.tasks || []).map(([kind, desc, run, id]) => ({
        id: "task:" + id,
        kind,
        name: kind === "bash" ? desc.split(" ")[0] || "bash" : kind,
        type: kind,
        topic: desc,
        done: !run,
      })),
    ];
    helpers.forEach((h, i) => {
      Object.assign(h, { helper: true, parent: a.name, parentId: a.id, room: a.room, status: h.done ? "idle" : "busy" });
      h.history = record(h.id, h.status);
      addAgent(T, h, g, ((i % 4) - 1.5) * 1.05, 1.85 + Math.floor(i / 4) * 1.25, false, lookIdx + 2 + i, true);
    });
  }

  // ---------- state ----------
  let mode = "3d",
    t = 0,
    reduced = matchMedia("(prefers-reduced-motion: reduce)").matches,
    selected = null,
    playing = false,
    fly = null;
  const motionQ = matchMedia("(prefers-reduced-motion: reduce)");
  const onMotion = (e) => {
    reduced = e.matches;
    invalidate();
  };
  motionQ.addEventListener("change", onMotion);
  cleanups.push(() => motionQ.removeEventListener("change", onMotion));
  function applyStatus() {
    let wait = 0,
      busy = 0;
    for (const it of agents3d) {
      const st = mode === "4d" ? statusAt(it.data, t) : it.data.status;
      if (!it.data.helper && t >= 0 && it.data.heard && it.data.heard !== st) {
        if (st === "waiting") sfx("ask");
        else if (st === "idle" && it.data.heard === "busy") sfx("done");
      }
      if (t >= 0) it.data.heard = st;
      it.status = st;
      if (!it.data.helper) {
        if (st === "waiting") wait++;
        if (st === "busy" || st === "shell") busy++;
      }
      const col = C[st] ?? C.idle;
      it.ring.material.color.setHex(col);
      it.ring2.material.color.setHex(col);
      if (it.glow) {
        it.glow.material.color.setHex(st === "idle" ? 0x2a1f31 : col);
        it.rune.material.color.setHex(col);
        it.rune.visible = st !== "idle";
      }
      it.bang.visible = st === "waiting";
      it.zz.visible = st === "idle";
      it.aura.visible = st === "stuck";
      it.ch.blink(st === "idle");
      it.ch.head.rotation.set(st === "idle" ? 0.3 : 0, 0, it.ch.tilt + (st === "waiting" ? 0.15 : 0));
      it.ch.arms.forEach((a) => (a.rotation.x = st === "busy" ? -1.0 : 0));
      it.ch.g.rotation.z = 0;
      it.ch.body.rotation.z = 0;
    }
    syncPins();
    invalidate();
  }

  // ---------- question pins: answer a waiting agent right in the office, without opening its terminal ----------
  const asksEl = $("asks"),
    pins = new Map();
  function syncPins() {
    const want = new Set(agents3d.filter((it) => it.status === "waiting" && it.data.ask && t >= 0));
    for (const [it, el] of pins)
      if (!want.has(it)) {
        el.remove();
        pins.delete(it);
      }
    for (const it of want) {
      if (pins.has(it)) continue;
      const el = document.createElement("div");
      el.className = "askpin";
      el.setAttribute("role", "group");
      el.setAttribute("aria-label", `${it.data.name} hỏi`);
      el.setAttribute("aria-label", tr("{n} hỏi", { n: it.data.name }));
      el.innerHTML = `<div class="top"><button class="q" title="${tr("Mở chat")}"><b>${esc(it.data.name)}:</b> ${esc(tr(it.data.ask.q))}</button><button class="open" aria-label="${tr("Mở chat")}" title="${tr("Mở chat")}"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg></button></div><div class="btns">${askButtons(it.data)}<button data-chat>${tr("Chat…")}</button></div>`;
      el.querySelectorAll("[data-ans]").forEach((b) => (b.onclick = () => answer(it, b.dataset.ans)));
      el.querySelector("[data-chat]").onclick = el.querySelector(".q").onclick = el.querySelector(".open").onclick = () => showCard(it);
      asksEl.append(el);
      pins.set(it, el);
    }
  }
  const v3 = new THREE.Vector3();
  function placePins() {
    const r = viewSize; // cached by resize(): reading layout here would force a layout every frame, after the label writes
    for (const [it, el] of pins) {
      it.bang.getWorldPosition(v3);
      v3.y += 0.35;
      v3.project(camera);
      const off = v3.z > 1 || Math.abs(v3.x) > 1.05 || Math.abs(v3.y) > 1.05 || selected === it;
      el.style.display = off ? "none" : "";
      el.style.left = ((v3.x + 1) / 2) * r.width + "px";
      el.style.top = ((1 - v3.y) / 2) * r.height + "px";
    }
  }

  // ---------- links: who talks to whom ----------
  // Kinds and colours: main hands work to a subagent, a subagent returns its result, two sessions message each other,
  // one worktree merges into another. An event draws an arc with a packet flying along it, then fades out.
  // Cost: an arc exists only for a few seconds after an event, at most MAX_LINKS at once; with none, nothing animates.
  const LINK = { dispatch: 0x7c7cf5, result: 0x3ecf8e, message: 0xf5a524, merge: 0xc084fc };
  const MAX_LINKS = 12,
    FLY = 1.3,
    FADE = 2.5,
    PACKET = new THREE.SphereGeometry(0.16, 16, 12);
  let links = [];
  const anchors = new Map(); // worktree name -> corner group, set in buildCorner
  function endPoint(o) {
    const v = new THREE.Vector3();
    o.getWorldPosition(v);
    v.y += o.isGroup && anchors.has(o.userData.wt) ? 0.4 : 1.7;
    return v;
  }
  function linkEvent(from, to, kind) {
    if (!from || !to || from === to) return;
    const a = endPoint(from),
      b = endPoint(to),
      mid = a.clone().add(b).multiplyScalar(0.5);
    mid.y += 1 + a.distanceTo(b) * 0.25;
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    // A thin tube, since WebGL lines are always 1 px wide; a handful at once is cheap.
    const line = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 32, 0.045, 6),
      new THREE.MeshBasicMaterial({ color: LINK[kind], transparent: true, opacity: 0.9, depthTest: false }),
    );
    const dot = new THREE.Mesh(PACKET, new THREE.MeshBasicMaterial({ color: LINK[kind], depthTest: false }));
    line.renderOrder = dot.renderOrder = 5;
    scene.add(line, dot);
    links.push({ line, dot, curve, born: performance.now() / 1000 });
    while (links.length > MAX_LINKS) dropLink(links[0]);
    invalidate();
  }
  function dropLink(l) {
    scene.remove(l.line, l.dot);
    l.line.geometry.dispose();
    l.line.material.dispose();
    l.dot.material.dispose();
    links = links.filter((x) => x !== l);
  }
  function stepLinks(s) {
    for (const l of [...links]) {
      const age = s - l.born;
      if (age > FLY + FADE) {
        dropLink(l);
        continue;
      }
      if (age <= FLY) l.curve.getPoint(reduced ? 1 : age / FLY, l.dot.position);
      l.dot.visible = age <= FLY + 0.3;
      l.line.material.opacity = age <= FLY ? 0.9 : 0.9 * (1 - (age - FLY) / FADE);
    }
  }
  const byName = (n) => agents3d.find((x) => x.data.name === n && !x.data.helper)?.group;
  // ponytail: cross-session messages and worktree merges need a transcript or git source; only dispatch/result are live.

  // ---------- sound: notification chimes, synthesised with Web Audio (no files); music comes from the YouTube player ----------
  // Starts on the first click (browsers block audio before a gesture), stops while the tab is hidden, one mute switch.
  let AC = null,
    master = null,
    amb = null,
    soundOn = true;
  try {
    soundOn = localStorage.getItem("office.sound") !== "off";
  } catch {}
  function audio() {
    if (!AC) {
      AC = new AudioContext();
      master = AC.createGain();
      master.gain.value = soundOn ? 1 : 0;
      master.connect(AC.destination);
    }
    return AC;
  }
  onDoc(
    "pointerdown",
    () => {
      audio().resume();
    },
    { capture: true },
  );
  onDoc("visibilitychange", () => {
    if (AC) document.hidden ? AC.suspend() : AC.resume();
  });
  function tone(freqs, { gap = 0.12, dur = 0.25, vol = 0.12, type = "sine" } = {}) {
    if (!AC || !soundOn || AC.state !== "running") return;
    freqs.forEach((f, i) => {
      const o = AC.createOscillator(),
        g = AC.createGain(),
        t0 = AC.currentTime + i * gap;
      o.type = type;
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(vol, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g).connect(master);
      o.start(t0);
      o.stop(t0 + dur + 0.05);
    });
  }
  // Notification sounds: an agent asks (two rising notes), an agent finishes (three soft notes), a message lands (pop).
  const sfx = (k) =>
    active &&
    {
      ask: () => tone([880, 1175], { gap: 0.15, vol: 0.14 }),
      done: () => tone([660, 880, 1320], { gap: 0.09, vol: 0.09 }),
      pop: () => tone([520], { type: "triangle", dur: 0.09, vol: 0.08 }),
      deliver: () => tone([784, 1047], { gap: 0.07, type: "triangle", dur: 0.12, vol: 0.08 }),
    }[k]?.();

  // ---------- life: walking over, meeting up, idle moments ----------
  // Agents in different rooms walk over through the corridor to talk; agents in one room turn to each other and talk
  // in place. Idle agents now and then get coffee, pet the cat, chat on the sofa or play ping-pong in the yard; yard
  // agents stroll. Walking can be switched off ("Đi lại"); then everything happens in place. Only moving agents animate.
  const spots = new Map(),
    trips = [],
    balls = [];
  let walkOn = true;
  const now = () => performance.now() / 1000,
    SPEED = 5,
    CORRIDOR_Z = 1.2;
  const feet = (it) => it.group.localToWorld(it.ch.g.position.clone().setY(0));
  const home = (it) => it.group.localToWorld(new THREE.Vector3());
  const onTrip = (it) => trips.some((t2) => t2.it === it);
  function talk(it, text, ms = 3000) {
    if (it.talkS) it.hud.remove(it.talkS);
    const sp = label(text, { kind: "say", size: 0.3, plate: "rgba(255,255,255,.96)", color: "#1a1020", edge: "rgba(0,0,0,.2)" });
    sp.position.set(0, it.data.helper ? 1.75 : 2.75, 0);
    it.hud.add(sp);
    it.talkS = sp;
    it.talkUntil = now() + ms / 1000;
    invalidate();
  }
  function faceTo(it, pt, sec = 3.5) {
    it.face = pt.clone();
    it.faceUntil = now() + sec;
    invalidate();
  }
  /** Walks `it` through world points; at the end `arrive()` returns how long to stay; then it walks home unless `stay`. */
  function walk(it, pts, arrive, { stay = false, via, ride = false } = {}) {
    if (onTrip(it)) return;
    trips.push({ it, pts: [...pts], arrive, stay, via, ride, phase: "go", until: 0 });
    invalidate();
  }
  /** A kick scooter for trips to another room or the yard: three times faster than walking. */
  function scooter(color) {
    const v = new THREE.Group(),
      body = toon(color),
      dark = toon(0x222228);
    v.add(M(G.box, body, [0, 0.06, 0.05], [0.2, 0.04, 0.78], [0, 0, 0], 0.08));
    for (const z of [-0.32, 0.4]) v.add(M(G.cyl, dark, [0, 0.07, z], [0.07, 0.05, 0.07], [0, 0, Math.PI / 2], 0.12));
    v.add(M(G.cyl, body, [0, 0.5, 0.42], [0.025, 0.9, 0.025], [-0.12, 0, 0], 0.15));
    v.add(M(G.cyl, dark, [0, 0.93, 0.47], [0.02, 0.42, 0.02], [0, 0, Math.PI / 2]));
    v.position.y = -0.08;
    return v;
  }
  function corridorPath(from, to) {
    return [new THREE.Vector3(from.x, 0, CORRIDOR_Z), new THREE.Vector3(to.x, 0, CORRIDOR_Z), to];
  }
  function stepLife(dt) {
    const t2 = now();
    for (const tp of [...trips]) {
      const { it } = tp,
        ch = it.ch.g;
      if (tp.phase === "stay") {
        if (t2 < tp.until) continue;
        if (tp.stay) {
          trips.splice(trips.indexOf(tp), 1);
          continue;
        }
        tp.phase = "back";
        tp.pts = tp.back;
      }
      if (tp.ride && !it.vehicle) {
        it.vehicle = vehicle(T_CUR);
        ch.add(it.vehicle);
      }
      if (it.vehicle && !it.data.courier) ch.position.y = it.vehicle.userData.lift ?? 0.09;
      let step = reduced ? 1e9 : (tp.ride ? SPEED * 4 : SPEED) * dt;
      while (tp.pts.length && step > 0) {
        const target = it.group.worldToLocal(tp.pts[0].clone());
        target.y = 0;
        const d = target.clone().sub(ch.position.clone().setY(0)),
          len = d.length();
        if (len > 1e-3) ch.rotation.y = Math.atan2(d.x, d.z);
        if (len <= step) {
          ch.position.x = target.x;
          ch.position.z = target.z;
          step -= len;
          tp.pts.shift();
        } else {
          ch.position.addScaledVector(d.normalize(), step);
          step = 0;
        }
      }
      ch.position.y = it.vehicle ? (it.vehicle.userData.lift ?? 0.09) : tp.pts.length && !reduced ? Math.abs(Math.sin(t2 * 12)) * 0.06 : 0;
      it.hud.position.set(ch.position.x, 0, ch.position.z);
      if (tp.pts.length) continue;
      if (tp.phase === "go") {
        tp.phase = "stay";
        tp.until = t2 + (tp.arrive?.() ?? 0);
        tp.back = [...(tp.via ?? []).slice().reverse(), home(it)];
      } else {
        ch.rotation.y = 0;
        ch.position.y = 0;
        if (it.vehicle) {
          ch.remove(it.vehicle);
          it.vehicle = null;
        }
        trips.splice(trips.indexOf(tp), 1);
      }
    }
    for (const it of [...agents3d, ...extras()]) {
      if (it.talkS && t2 > it.talkUntil) {
        it.hud.remove(it.talkS);
        it.talkS = null;
      }
      if (it.face && t2 < it.faceUntil) {
        const p = it.group.worldToLocal(it.face.clone()).sub(it.ch.g.position);
        it.ch.g.rotation.y = Math.atan2(p.x, p.z);
      } else if (it.face) {
        it.face = null;
        if (!onTrip(it)) it.ch.g.rotation.y = 0;
      }
      if (it.stretchUntil) {
        const on = t2 < it.stretchUntil;
        it.ch.arms.forEach((a, k) => {
          a.rotation.x = on ? -2.6 : 0;
        });
        if (!on) it.stretchUntil = 0;
      }
    }
    for (const b of [...balls]) {
      const k = (t2 - b.born) / 0.7,
        i = Math.floor(k),
        f = k - i,
        [p, q] = i % 2 ? [b.b, b.a] : [b.a, b.b];
      b.mesh.position.lerpVectors(p, q, f);
      b.mesh.position.y = b.y + Math.sin(f * Math.PI) * 0.5;
      if (t2 > b.until) {
        scene.remove(b.mesh);
        balls.splice(balls.indexOf(b), 1);
      }
    }
  }
  const lifeBusy = () => trips.length > 0 || balls.length > 0 || [...agents3d, ...extras()].some((it) => it.talkS || it.face || it.stretchUntil);
  const L = (k) => tr(k);
  /** One agent talks to another: walk over if they sit in different rooms and walking is on, else turn and talk in place. */
  /** One agent talks to another. Same worktree: they turn and talk in place. Same room (project), other worktree: the main
   * agent walks over. Other room: the courier carries the message there and the answer back. Walking off: all in place. */
  function meet(a, b, lineA, lineB, kind = "message") {
    if (!a || !b) return;
    const exchange = () => {
      faceTo(a, feet(b), 3.5);
      faceTo(b, feet(a), 3.5);
      talk(a, L(lineA));
      later(() => {
        talk(b, L(lineB));
        sfx("pop");
      }, 1100);
      return 3.4;
    };
    if (!walkOn || (a.data.branch === b.data.branch && a.room === b.room)) {
      if (onTrip(a) || onTrip(b)) return;
      exchange();
      linkEvent(a.group, b.group, kind);
      return;
    }
    if (a.room === b.room) {
      if (a.data.helper) a = agents3d.find((x) => x.data.name === a.data.parent && !x.data.helper); // only main agents walk
      if (!a || onTrip(a) || onTrip(b)) return;
      walk(a, [home(b).add(new THREE.Vector3(1.15, 0, 0.35))], exchange);
      return;
    }
    courierJob(a, b, L(lineA), L(lineB));
  }
  // ---------- the courier: one character that runs messages between rooms; it is not an agent ----------
  let courier = null,
    mcourier = null,
    watchers = [];
  const extras = () => [courier, mcourier, ...watchers].filter(Boolean);
  /** A runner: orange cap in the lobby, blue cap in the Monitor room. Both are named Culi; their tags (like the watchers') are "staff", not "agent". */
  function makeCourier(T, R, x, z, o = {}) {
    const CAP = o.cap ?? 0xf5a524;
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    R.add(g);
    const it = { data: { name: tr("Culi"), helper: false, courier: true }, group: g, hud: new THREE.Group(), k: 0.9, status: "idle", jobs: [] };
    g.add(it.hud);
    it.ch = CH.makeChibi(6, "none", o.hash ?? 0.55);
    it.ch.g.scale.setScalar(1.0);
    g.add(it.ch.g); // the hoodie avatar style
    const cap = new THREE.Group();
    cap.position.y = it.ch.top - 0.18;
    it.ch.head.parent.add(cap);
    cap.add(
      M(G.hairCap, toon(CAP), [0, 0, 0], [0.4, 0.3, 0.4], [-0.1, 0, 0], 0.04),
      M(G.cyl, toon(CAP), [0, -0.02, 0.32], [0.2, 0.02, 0.16], [0.2, 0, 0], 0.1),
    );
    it.ch.body.add(
      M(G.box, toon(0x7a4a2a), [0.2, 0.32, -0.08], [0.12, 0.2, 0.26], [0, 0, 0.15], 0.08),
      M(G.box, toon(CAP), [0.27, 0.36, -0.08], [0.01, 0.06, 0.18]),
    );
    const nl = label(tr("Culi"), { kind: "staff", size: 0.26, color: "#1a1020", plate: o.plate ?? "rgba(245,165,36,.95)", edge: "rgba(0,0,0,.3)" });
    nl.position.set(0, 1.9, 0);
    it.hud.add(nl);
    it.vehicle = vehicle(T);
    it.ch.g.add(it.vehicle);
    it.ch.g.position.y = it.vehicle.userData.lift ?? 0.09;
    it.home = g.localToWorld(new THREE.Vector3());
    return it;
  }
  /** Queues a delivery: ride to `from`, take the message, ride to `to`, hand it over, bring the answer back, ride home. */
  function courierJob(from, to, ask, answer, c = courier) {
    if (!c) return;
    c.jobs.push({ from, to, ask, answer });
    if (c.jobs.length > 6) c.jobs.shift();
    runCourier(c);
  }
  function runCourier(c) {
    if (!c || c.job || !c.jobs.length) return;
    const job = (c.job = c.jobs.shift());
    const leg = (target, arrive, next) =>
      walk(
        c,
        corridorPath(feet(c), target),
        () => {
          const d = arrive();
          later(next, d * 1000 + 60);
          return d;
        },
        { stay: true, ride: true },
      );
    const beside = (who) => feet(who).add(new THREE.Vector3(-1.0, 0, 0.5));
    leg(
      beside(job.from),
      () => {
        faceTo(c, feet(job.from), 2);
        faceTo(job.from, feet(c), 2);
        talk(job.from, job.ask, 2200);
        talk(c, "📨", 1500);
        sfx("pop");
        return 1.6;
      },
      () =>
        leg(
          beside(job.to),
          () => {
            faceTo(c, feet(job.to), 3);
            faceTo(job.to, feet(c), 3);
            talk(c, job.ask, 2200);
            later(() => {
              talk(job.to, job.answer, 2400);
              sfx("pop");
            }, 1100);
            return 2.8;
          },
          () =>
            leg(
              beside(job.from),
              () => {
                faceTo(c, feet(job.from), 2);
                talk(c, job.answer, 2200);
                sfx("deliver");
                return 1.8;
              },
              () =>
                walk(
                  c,
                  corridorPath(feet(c), c.home),
                  () => {
                    c.job = null;
                    c.ch.g.rotation.y = 0;
                    later(() => runCourier(c), 300);
                    return 0.1;
                  },
                  { stay: true, ride: true },
                ),
            ),
        ),
    );
  }
  const LINES = {
    dispatch: [
      ["Viết test cho phần này nhé", "Ok, làm ngay!"],
      ["Đọc giúp tôi module auth", "Để em xem"],
    ],
    result: [
      ["Xong rồi ✓ 12 test pass", "Tuyệt, cảm ơn!"],
      ["Tìm ra lỗi rồi!", "Gửi tôi chi tiết nhé"],
    ],
    message: [
      ["API leave đổi field à?", "Đúng, xem MR !214"],
      ["Branch main mới chưa?", "Vừa merge xong"],
      ["Cho mượn port 3000?", "Lấy 3001 nhé"],
    ],
    idle: ["☕ Cà phê thôi", "Mèo ơi ♥", "Duỗi người~", "Hết việc rồi!"],
  };
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  function idleMoment() {
    if (document.hidden || t < 0) return;
    // Yard sessions stroll in the yard only (below): the yard has no coffee bar, cat or sofa to walk to.
    const free = agents3d.filter((it) => !it.data.helper && !it.inYard && it.status === "idle" && !onTrip(it) && selected !== it && !it.data.exited);
    const yardFree = agents3d.filter((it) => it.inYard && !onTrip(it) && selected !== it);
    const ys = spots.get("yard");
    if (walkOn && ys && yardFree.length && Math.random() < 0.5) {
      const it = pick(yardFree),
        [p, q] = ys.box,
        to = new THREE.Vector3(p.x + Math.random() * (q.x - p.x), 0, p.z + Math.random() * (q.z - p.z));
      walk(it, [to], () => 0.1, { stay: true });
      return;
    }
    if (!free.length) return;
    const it = pick(free),
      sp = spots.get(it.room),
      r = Math.random();
    if (!walkOn || !sp) {
      it.stretchUntil = now() + 1.6;
      talk(it, L(pick(LINES.idle)), 1800);
      return;
    }
    const mates = free.filter((x) => x !== it && x.room === it.room);
    if (r < 0.25)
      walk(it, [sp.coffee], () => {
        talk(it, L("☕ Cà phê thôi"));
        faceTo(it, sp.coffee.clone().add(new THREE.Vector3(0, 0, -1)), 2.5);
        return 2.6;
      });
    else if (r < 0.5)
      walk(it, [sp.cat], () => {
        talk(it, L("Mèo ơi ♥"));
        sp.catObj.position.y = 0.12;
        later(() => {
          sp.catObj.position.y = 0;
          invalidate();
        }, 900);
        return 2.8;
      });
    else if (r < 0.7 && mates.length) {
      const m = pick(mates);
      walk(it, [sp.sofa[0]], () => {
        faceTo(it, sp.sofa[1], 4);
        talk(it, L("Trưa nay ăn gì?"));
        return 4.2;
      });
      walk(m, [sp.sofa[1]], () => {
        faceTo(m, sp.sofa[0], 4);
        later(() => talk(m, L("Phở nhé 🍜")), 900);
        return 4.2;
      });
    } else if (r < 0.85 && ys) {
      const others = free.filter((x) => x !== it);
      if (!others.length) return;
      const m = pick(others),
        [pa, pb] = ys.pingpong;
      let ready = 0;
      const go = () => {
        if (++ready < 2) return 7;
        faceTo(it, pb, 6.5);
        faceTo(m, pa, 6.5);
        talk(it, L("Làm ván bóng bàn!"), 2000);
        const ball = new THREE.Mesh(PACKET, new THREE.MeshBasicMaterial({ color: 0xffffff }));
        ball.scale.setScalar(0.4);
        scene.add(ball);
        balls.push({ mesh: ball, a: pa.clone(), b: pb.clone(), y: ys.pingY, born: now(), until: now() + 6 });
        return 6.5;
      };
      const pathA = corridorPath(feet(it), pa),
        pathB = corridorPath(feet(m), pb);
      walk(it, pathA, go, { via: pathA.slice(0, 2), ride: true });
      walk(m, pathB, go, { via: pathB.slice(0, 2), ride: true });
    } else {
      it.stretchUntil = now() + 1.6;
      talk(it, L("Duỗi người~"), 1800);
    }
  }
  every(idleMoment, 3500);

  // ---------- render loop: on demand, 30 fps cap only while something animates ----------
  let frames = 0,
    viewSize = { width: 0, height: 0 },
    needs = true,
    last = 0,
    rafId = 0;
  const animating = () =>
    active && !document.hidden && (fly || links.length > 0 || lifeBusy() || (!reduced && (playing || agents3d.some((a) => a.status !== "idle"))));
  // Old materials are disposed only after the new world has drawn once. Disposing first releases their shader programs,
  // so three.js compiled every shader again on each rebuild (seconds of blocked main thread with many agents).
  function disposeStale() {
    for (const x of stale.splice(0)) {
      x.map?.dispose();
      x.dispose();
    }
  }
  cleanups.push(disposeStale);
  function invalidate() {
    needs = true;
    if (active && !rafId) rafId = requestAnimationFrame(loop);
  }
  function loop(now) {
    rafId = 0;
    const anim = animating();
    if (anim && now - last < 33) {
      rafId = requestAnimationFrame(loop);
      return;
    }
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (playing) {
      t = Math.min(0, t + dt * 60);
      slider.value = t;
      tLabel();
      if (t >= 0) stopPlay();
      applyStatus();
    }
    // Labels hang off desks and walkers, not the bobbing bodies: redraw them only when the camera or a walker moves.
    // Read before stepping, so the step that ends a walk or a camera flight still places the labels.
    const life = lifeBusy(),
      moved = fly || life;
    if (fly) stepFly(dt);
    if (anim && !reduced) tick(now / 1000);
    if (links.length) stepLinks(now / 1000);
    if (life) stepLife(dt);
    if (needs || anim) {
      renderer.render(scene, camera);
      if (stale.length) disposeStale();
      if (moved || needs) labelR.render(scene, camera); // needs: a step above may have changed a label
      labelsEl.dataset.zoom = camera.zoom < 0.9 ? "far" : camera.zoom < 1.6 ? "mid" : "near";
      frames++;
      needs = false;
      placePins();
    }
    // invalidate() may have queued a frame during this one; a second request would start a second loop that never ends,
    // and the loops pile up over a long session (each one re-runs every frame).
    if (animating() && !rafId) rafId = requestAnimationFrame(loop);
  }
  function tick(s) {
    for (const f of flames) f.scale.y = 0.07 * (0.85 + Math.sin(s * 11 + f.userData.k) * 0.15);
    lights.forEach((l, i) => (l.intensity = 12 + Math.sin(s * 7 + i * 2) * 0.8));
    for (const it of agents3d) {
      const st = it.status,
        ch = it.ch;
      ch.g.position.y = st === "busy" ? Math.abs(Math.sin(s * 9)) * 0.03 : 0;
      if (st === "busy") ch.arms.forEach((a, k) => (a.rotation.x = -1.0 + Math.sin(s * 22 + k * Math.PI) * 0.18));
      if (st === "shell") ch.head.rotation.y = 0.6 + Math.sin(s * 1.5) * 0.25;
      if (st === "waiting") {
        it.bang.position.y = 2.35 + Math.sin(s * 4) * 0.08;
        ch.body.rotation.z = Math.sin(s * 3) * 0.05;
      }
      if (st === "stuck") {
        it.aura.material.opacity = 0.12 + Math.abs(Math.sin(s * 3)) * 0.18;
        ch.g.rotation.z = Math.sin(s * 2) * 0.06;
      }
      if (st === "idle") it.zz.position.y = it.zzY + ((s * 0.3) % 0.3);
      it.ring2.rotation.z = s * 0.6;
      if (it.rune) it.rune.rotation.z = -s * 1.2;
    }
  }
  // ponytail: frame counter only with ?debug, to measure cost; no on-screen setting for it.
  if (false)
    every(() => {
      console.log(`render: ${frames} fps · ${tr(animating() ? "đang animate (≤30)" : "đứng yên")}`);
      frames = 0;
    }, 1000);
  onDoc("visibilitychange", invalidate);
  controls.addEventListener("change", invalidate);

  // ---------- camera: fit, fly to a room ----------
  function resize() {
    const r = canvas.parentElement.getBoundingClientRect();
    if (!r.width || !r.height) return;
    viewSize = r;
    const asp = r.width / r.height;
    camera.left = -VIEW * asp;
    camera.right = VIEW * asp;
    camera.top = VIEW;
    camera.bottom = -VIEW;
    camera.updateProjectionMatrix();
    renderer.setSize(r.width, r.height, false);
    labelR.setSize(r.width, r.height);
    invalidate();
    if (!sized && world) {
      sized = true;
      const r0 = roomCenters[0];
      flyTo(r0.pos, r0.zoom);
      setRoomPressed(0);
    }
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas.parentElement);
  cleanups.push(() => ro.disconnect());
  function flyTo(target, zoom) {
    fly = { from: controls.target.clone(), to: target.clone(), z0: camera.zoom, z1: zoom, k: 0 };
    invalidate();
  }
  function stepFly(dt) {
    fly.k = Math.min(1, fly.k + dt * (reduced ? 10 : 2.2));
    const e = 1 - Math.pow(1 - fly.k, 3);
    controls.target.lerpVectors(fly.from, fly.to, e);
    camera.zoom = fly.z0 + (fly.z1 - fly.z0) * e;
    camera.updateProjectionMatrix();
    camera.position.copy(controls.target).addScaledVector(DIR, 60);
    camera.lookAt(controls.target);
    controls.update();
    needs = true;
    if (fly.k >= 1) fly = null;
  }
  // Zoom that fits the whole world in the view, from its bounding box corners in camera space.
  function fit() {
    const box = new THREE.Box3().setFromObject(world),
      c = box.getCenter(new THREE.Vector3());
    const view = new THREE.Matrix4().lookAt(DIR, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)).invert();
    const p = new THREE.Box3();
    for (const x of [box.min.x, box.max.x])
      for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) p.expandByPoint(new THREE.Vector3(x, y, z).applyMatrix4(view));
    const zoom = 0.94 * Math.min((camera.right - camera.left) / (p.max.x - p.min.x), (camera.top - camera.bottom) / (p.max.y - p.min.y));
    flyTo(c, zoom);
    setRoomPressed(-1);
  }
  function renderRoomChips() {
    const box = $("roomChips");
    if (!box) return;
    box.innerHTML = "";
    roomCenters.forEach((r, i) => {
      const b = document.createElement("button");
      b.className = "chip";
      b.textContent = tr(r.name);
      b.onclick = () => {
        flyTo(roomCenters[i].pos, roomCenters[i].zoom);
        setRoomPressed(i);
      };
      box.append(b);
    });
  }
  function setRoomPressed(i) {
    document.querySelectorAll("#of-roomChips button").forEach((b, k) => b.setAttribute("aria-pressed", k === i));
  }
  $("fit").onclick = fit;
  camera.position.copy(DIR).multiplyScalar(60);
  controls.target.set(0, 0.5, 0.8);
  camera.zoom = 0.72;
  camera.updateProjectionMatrix();

  // ---------- picking + detail card ----------
  const ray = new THREE.Raycaster(),
    ptr = new THREE.Vector2();
  let downAt = null;
  canvas.addEventListener("pointerdown", (e) => (downAt = [e.clientX, e.clientY]));
  canvas.addEventListener("pointerup", (e) => {
    if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4) return;
    const r = canvas.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, camera);
    const hit = ray.intersectObjects(pickable, false).find((h) => h.object.userData.agent || h.object.userData.monitor);
    if (hit?.object.userData.monitor) return showMon(hit.object.userData.monitor);
    showMon(null);
    showCard(hit?.object.userData.agent ?? null);
  });
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  /**
   * Markdown of an agent reply, as HTML. The text is escaped first, so the only tags are the ones made here:
   * fenced code, inline code, bold, italic, headings and list items. Nothing else (no links, no raw HTML) is drawn.
   */
  const md = (text) => {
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
  const hex = (st) => "#" + (C[st] ?? C.idle).toString(16).padStart(6, "0");
  const fmtK = (n) => (n >= 1e6 ? (n / 1e6).toFixed(n % 1e6 ? 1 : 0) + "M" : Math.round(n / 1000) + "k");
  const ago = (ms) => (ms < 60000 ? tr("vừa xong") : tr("{m} phút", { m: Math.round(ms / 60000) }));
  /** Session facts and the last turns, read by the app from the transcript (callbacks.session), cached on the agent. */
  function refreshSession(it) {
    const a = it.data;
    if (a.helper || a.loadingSess) return;
    a.loadingSess = true;
    callbacks.session(a.id).then(
      (sess) => {
        a.loadingSess = false;
        a.sess = sess;
        if (selected === it) refreshCard(it);
      },
      () => {
        a.loadingSess = false;
      },
    );
  }
  every(() => {
    if (selected && !selected.data.helper) refreshSession(selected);
  }, 5000);
  const isBg = (a) => String(a.id).startsWith("bg:");
  function infoHtml(a) {
    const S = a.sess ?? {},
      used = S.contextUsed,
      limit = S.contextLimit;
    const pct = used != null && limit ? Math.min(100, Math.round((used / limit) * 100)) : null;
    const barColor = pct >= 80 ? "var(--error)" : pct >= 60 ? "var(--waiting)" : "var(--busy)";
    const now = Date.now();
    return `<dl class="info">
          <div><dt>${tr("Model")}</dt><dd>${esc(S.model ?? "—")}</dd></div>
          <div><dt>${tr("Effort")}</dt><dd>${esc(S.effort ?? "—")}</dd></div>
          <div><dt>${tr("CPU · RAM")}</dt><dd>${esc(a.cpu ?? "—")}</dd></div>
          <div><dt>${tr("Nhánh")}</dt><dd title="${esc(a.branch ?? "")}">${esc(a.branch || "—")}</dd></div>
          <div><dt>${tr("Thời gian chạy")}</dt><dd>${S.started ? ago(now - S.started) : "—"}</dd></div>
          <div><dt>${tr("Hoạt động cuối")}</dt><dd>${S.lastActivity ? ago(now - S.lastActivity) : "—"}</dd></div>
          <div class="ctx"><dt>${tr("Context")}</dt><dd>${used != null ? fmtK(used) : "—"}${limit ? " / " + fmtK(limit) : ""}${pct != null ? ` · ${pct}%` : ""}</dd>
            <div class="bar" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct ?? 0}" aria-label="${tr("Context")}"><i style="width:${pct ?? 0}%;background:${barColor}"></i></div></div>
        </dl>`;
  }
  function msgsHtml(a, busy) {
    const list = a.sess?.messages ?? [];
    const body =
      list.map((m) => `<div class="msg ${m.role}">${m.role === "tool" ? "⏺ " : ""}${m.role === "agent" ? md(m.text) : esc(m.text)}</div>`).join("") ||
      `<div class="typing">${tr(a.sess === undefined ? "Đang tải…" : "Chưa có hội thoại.")}</div>`;
    const ask =
      a.status === "waiting" && a.ask
        ? `<div class="msg ask"><b>${tr("Cần bạn:")}</b> ${esc(tr(a.ask.q))}<div class="actions">${askButtons(a)}</div></div>`
        : "";
    return body + ask + (busy ? `<div class="typing">${tr("{n} đang làm…", { n: esc(a.name) })}</div>` : "");
  }
  /** Updates what changes on its own (facts, turns) without touching the composer, so typing is never lost. */
  function refreshCard(it) {
    const el = $("card"),
      a = it.data;
    if (a.helper || !el.classList.contains("chat")) return;
    const info = el.querySelector(".info");
    if (info) info.outerHTML = infoHtml(a);
    const box = el.querySelector(".msgs");
    if (box) {
      const html = msgsHtml(a, a.status !== "idle" && a.status !== "waiting" && !a.exited);
      // Unchanged turns are left alone: redrawing them every poll lost the selection and stuttered on long chats.
      if (html === box._html) return;
      const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 24;
      box.innerHTML = box._html = html;
      box.querySelectorAll("[data-ans]").forEach((b) => (b.onclick = () => answer(it, b.dataset.ans)));
      if (atEnd) box.scrollTop = box.scrollHeight;
    }
  }
  // A tab's chat is its own terminal, moved into the card while the chat shows and put back in its pane after.
  let lent = null;
  function returnTerm() {
    lent?.home.append(lent.el);
    lent = null;
  }
  function showCard(it) {
    const el = $("card");
    if (it && !it.data.helper) it.data.tab ??= "chat";
    const termEl = (active && it && !it.data.helper && it.data.tab === "chat" && callbacks.terminal?.(it.data.id)) || null;
    // Redrawing the card detaches the terminal for a moment, which drops its focus.
    const typing = lent?.el !== termEl || lent.el.contains(document.activeElement);
    if (lent?.el !== termEl) {
      returnTerm();
      if (termEl) lent = { el: termEl, home: termEl.parentNode };
    }
    if (selected) selected.ring.scale.set(selected.ringK, selected.ringK, 1);
    selected = it;
    el.classList.remove("chat");
    if (!it) {
      el.style.display = "none";
      invalidate();
      return;
    }
    it.ring.scale.set(it.ringK * 1.4, it.ringK * 1.4, 1);
    const a = it.data,
      st = it.status;
    if (a.helper) {
      const what = tr({ agent: "Subagent", bash: "Lệnh bash nền", monitor: "Monitor", workflow: "Workflow" }[a.kind] ?? a.kind);
      el.innerHTML = `<h3><span class="dot" style="background:${hex(st)}"></span>${esc(a.name)}</h3>
        <div class="sub">${esc(what)} · ${tr(a.done ? "xong" : "đang chạy")} · ${tr("của {p}", { p: esc(a.parent) })}</div>
        <div>${esc(a.topic)}</div><div class="sub" style="margin-top:6px"><code>${esc(a.type)}</code></div>
        <div class="actions"><button class="primary" data-open>${tr("Mở tab")}</button></div>`;
      el.querySelector("[data-open]").onclick = () => callbacks.act(a.parentId, "open");
      el.style.display = "block";
      invalidate();
      return;
    }
    // Main agent: session facts, session actions, then a chat with it (read from its transcript, written to its terminal).
    el.classList.add("chat");
    // A slash command only on an idle agent: on a prompt its Enter would pick the default answer.
    const busy = st !== "idle" && !a.exited,
      bg = isBg(a),
      idle = st === "idle" && !a.exited;
    const subs = a.subs || [],
      tasks = a.tasks || [];
    el.innerHTML = `<div class="head"><h3><span class="dot" style="background:${hex(st)}"></span>${esc(a.name)}</h3>
        <div class="sub" style="margin:0">${a.exited ? tr("Đã thoát") : esc(st)}${a.waitingFor ? " · " + esc(a.waitingFor) : ""}${a.topic ? " · " + esc(a.topic) : ""}</div>
        ${infoHtml(a)}
        ${
          bg
            ? `<p class="hint">${tr("Session chạy nền: mở bằng claude attach.")}</p>`
            : `<div class="acts">
          <button data-act="compact" title="/compact" ${idle ? "" : "disabled"}>${tr("Compact")}</button>
          <button data-act="handoff">${tr("Handoff")}</button>
          <button data-act="stop" title="Esc" ${busy ? "" : "disabled"}>${tr("Stop")}</button>
          <button data-act="clear" class="danger" title="/clear" ${idle ? "" : "disabled"}>${tr("Clear")}</button>
          <button data-act="exit" class="danger" title="/exit" ${idle ? "" : "disabled"}>${tr("Exit")}</button>
          <button data-act="open">${tr("Mở tab")}</button>
        </div>`
        }
        <div class="tabs" role="tablist"><button role="tab" data-tab="chat" aria-selected="${a.tab === "chat"}">${tr("Chat")}</button><button role="tab" data-tab="detail" aria-selected="${a.tab === "detail"}">${tr("Chi tiết")} · ${subs.length + tasks.length}</button></div>
      </div>
      ${
        a.tab === "detail"
          ? `<div class="detail" role="tabpanel">
        <div class="sec">${tr("Subagents ({n})", { n: subs.length })}</div>
        <ul>${subs.map(([ty, d, done]) => `<li>${done ? "✓" : "⟳"} <span>${esc(d)}</span> <code>${esc(ty)}</code></li>`).join("") || "<li>—</li>"}</ul>
        <div class="sec">${tr("Tác vụ nền ({n})", { n: tasks.length })}</div>
        <ul>${tasks.map(([k, d, run, id]) => `<li>${run ? "⟳" : "✓"} <code>${esc(k)}</code> <span>${esc(d)}</span>${run && id ? ` <button type="button" class="task-stop" data-task="${esc(id)}" title="${tr("Dừng lệnh nền này. Agent và các lệnh khác vẫn chạy.")}">${tr("Dừng")}</button>` : ""}</li>`).join("") || "<li>—</li>"}</ul></div>`
          : termEl
            ? `${a.queued ? `<div class="queued">${tr("1 prompt chờ:")} ${esc(a.queued.slice(0, 40))}${a.queued.length > 40 ? "…" : ""}</div>` : ""}<div class="term"></div>`
            : `<div class="msgs" role="log" aria-live="polite" aria-label="${tr("Hội thoại với {n}", { n: esc(a.name) })}">${msgsHtml(a, busy)}</div>`
      }`;
    el.style.display = "flex";
    invalidate();
    el.querySelectorAll("[data-tab]").forEach(
      (b) =>
        (b.onclick = () => {
          a.tab = b.dataset.tab;
          showCard(it);
        }),
    );
    el.querySelectorAll("[data-act]").forEach((b) => (b.onclick = () => act(it, b.dataset.act)));
    el.querySelectorAll("[data-task]").forEach((b) => (b.onclick = () => ((b.disabled = true), callbacks.stopTask?.(it.data.id, b.dataset.task))));
    el.querySelectorAll("[data-ans]").forEach((b) => (b.onclick = () => answer(it, b.dataset.ans)));
    const box = el.querySelector(".msgs");
    if (box) box.scrollTop = box.scrollHeight;
    if (a.sess === undefined) refreshSession(it);
    if (termEl) {
      el.querySelector(".term").append(termEl);
      if (typing) termEl.querySelector("textarea")?.focus({ preventScroll: true });
    }
  }
  /** Session actions: the app writes Esc, `/compact`, `/clear` or `/exit` to the tab's terminal. Handoff opens Giao việc prefilled. */
  async function act(it, what) {
    const a = it.data;
    if (what === "clear" && !(await callbacks.confirm(tr("Xoá toàn bộ hội thoại của {n}? Không hoàn tác được.", { n: a.name })))) return;
    if (what === "exit" && !(await callbacks.confirm(tr("Thoát session {n}? Tab vẫn mở, có thể resume sau.", { n: a.name })))) return;
    if (what === "handoff") {
      openAssign(a, tr("Tiếp tục việc của {n}: {t}", { n: a.name, t: a.topic }));
      return;
    }
    callbacks.act(a.id, what);
    if (what !== "open") later(() => refreshSession(it), 1500);
  }
  const askButtons = (a) => (a.ask?.options ?? []).map((o, i) => `<button ${i ? "" : 'class="primary"'} data-ans="${i}">${esc(tr(o))}</button>`).join("");
  /** Answers the agent's question in its terminal; the pin goes away until the next poll says otherwise. */
  function answer(it, ans) {
    const a = it.data;
    callbacks.answer(a.id, +ans);
    a.ask = null;
    syncPins();
    if (selected === it) refreshCard(it);
  }
  onDoc("keydown", (e) => {
    if (e.key === "Escape" && !(e.target instanceof HTMLTextAreaElement)) {
      showCard(null);
      showMon(null);
    }
  });

  // ---------- controls: theme, option, timeline ----------
  const slider = $("t");
  const tLabel = () => ($("tLabel").textContent = t >= 0 ? tr("bây giờ") : tr("{n} phút trước", { n: Math.round(-t / 60) }));
  function setMode(m) {
    mode = m;
    t = 0;
    slider.value = 0;
    tLabel();
    $("timeline").classList.toggle("on", m === "4d");
    requestAnimationFrame(resize);
    applyStatus();
  }
  function stopPlay() {
    playing = false;
    $("play").textContent = "▶";
  }
  // 4D (with the time slider) is the chosen default; 3D lives only in ikeTerm's Settings ("office.mode"), with ?mode=3d here.
  slider.oninput = () => {
    t = +slider.value;
    tLabel();
    applyStatus();
  };
  $("play").onclick = () => {
    if (playing) return stopPlay();
    if (t >= 0) t = -1800;
    playing = true;
    last = performance.now();
    $("play").textContent = "❚❚";
    invalidate();
  };
  const store = (k, v) => {
    try {
      if (v === undefined) return localStorage.getItem(k);
      localStorage.setItem(k, v);
    } catch {}
  };
  const walkBtn = $("walk");
  const showWalk = () => {
    walkBtn.setAttribute("aria-pressed", walkOn);
    walkBtn.textContent = tr(walkOn ? "Đi lại: bật" : "Đi lại: tắt");
  };
  walkOn = store("office.walk") !== "off";
  showWalk();
  const soundBtn = $("sound");
  const showSound = () => {
    soundBtn.setAttribute("aria-pressed", soundOn);
    soundBtn.textContent = tr(soundOn ? "Âm báo: bật" : "Âm báo: tắt");
  };
  showSound();
  soundBtn.onclick = () => {
    soundOn = !soundOn;
    store("office.sound", soundOn ? "on" : "off");
    showSound();
    audio();
    master.gain.value = soundOn ? 1 : 0;
  };
  walkBtn.onclick = () => {
    walkOn = !walkOn;
    store("office.walk", walkOn ? "on" : "off");
    showWalk();
  };
  // Music: the official YouTube embed (youtube-nocookie). Its policy needs the player to stay visible (200 px tall), so
  // minimising keeps a small floating player (picture in picture) instead of hiding it; ✕ stops the music.
  // The app's Tauri CSP must allow frame-src https://www.youtube-nocookie.com and connect-src https://www.youtube.com.
  const player = $("player"),
    musicBtn = $("music"),
    ytUrl = $("ytUrl"),
    ytFrame = $("ytFrame"),
    ytMsg = $("ytMsg"),
    ytNow = $("ytNow");
  function ytEmbed(link, { mix = false, origin = location.origin } = {}) {
    let u;
    try {
      u = new URL(link.trim());
    } catch {
      return null;
    }
    if (!/(^|\.)youtube\.com$|^youtu\.be$/.test(u.hostname)) return null;
    const list = u.searchParams.get("list"),
      id = u.hostname === "youtu.be" ? u.pathname.slice(1) : u.pathname.startsWith("/shorts/") ? u.pathname.split("/")[2] : u.searchParams.get("v");
    if ((id && !/^[\w-]{6,20}$/.test(id)) || (list && !/^[\w-]{6,64}$/.test(list)) || (!id && !list)) return null;
    // enablejsapi lets the page hear when a video ends; a lone saved video plays as a YouTube Mix (RD<id>), so YouTube
    // keeps going with its own suggestions after it.
    const mixList = !list && mix && id ? "RD" + id : null;
    const q = new URLSearchParams({
      autoplay: "1",
      rel: "0",
      enablejsapi: "1",
      ...(list || mixList ? { list: list ?? mixList } : {}),
      ...(/^https?:/.test(origin) ? { origin } : {}),
    });
    return `https://www.youtube-nocookie.com/embed/${id ?? "videoseries"}?${q}`;
  }
  // Saved songs, newest first, 30 at most: { link, title }. Titles come from YouTube's oEmbed endpoint (no API key).
  // ponytail: localStorage here; the app keeps them in ~/.iketerm config and fetches titles from Rust, without CORS.
  const loadList = () => {
    try {
      return JSON.parse(store("office.musicList") ?? "[]").map((x) => (typeof x === "string" ? { link: x, title: "" } : x));
    } catch {
      return [];
    }
  };
  const saveList = (l) => store("office.musicList", JSON.stringify(l.slice(0, 30)));
  const fallbackTitle = (link) => {
    try {
      const u = new URL(link);
      return u.searchParams.get("list") ? "Playlist " + u.searchParams.get("list").slice(0, 10) : (u.searchParams.get("v") ?? u.pathname.slice(1));
    } catch {
      return link;
    }
  };
  async function fetchTitle(link) {
    try {
      const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(link)}`);
      if (r.ok) return (await r.json()).title || "";
    } catch {}
    return "";
  }
  let current = "";
  const tried = new Set();
  function renderList() {
    const items = loadList(),
      ul = $("ytList");
    ul.innerHTML = "";
    if (!items.length) ul.innerHTML = `<li class="empty">${tr("Chưa có bài nào")}</li>`;
    for (const x of items) {
      const li = document.createElement("li"),
        play = document.createElement("button"),
        del = document.createElement("button");
      li.setAttribute("aria-current", x.link === current);
      play.type = "button";
      play.className = "play";
      play.title = x.title || x.link;
      play.innerHTML = `<span class="t"></span><span class="s"></span>`;
      play.firstChild.textContent = x.title || fallbackTitle(x.link);
      play.lastChild.textContent = new URL(x.link).searchParams.get("list") ? "playlist" : "video";
      play.onclick = () => playMusic(x.link);
      del.type = "button";
      del.className = "del";
      del.textContent = "✕";
      del.setAttribute("aria-label", tr("Xoá khỏi danh sách") + ": " + (x.title || fallbackTitle(x.link)));
      del.onclick = () => {
        saveList(loadList().filter((y) => y.link !== x.link));
        renderList();
      };
      li.append(play, del);
      ul.append(li);
      if (!x.title && !tried.has(x.link)) {
        tried.add(x.link);
        fetchTitle(x.link).then((title) => {
          if (title) {
            saveList(loadList().map((y) => (y.link === x.link ? { ...y, title } : y)));
            renderList();
          }
        });
      }
    }
    const t = items.find((x) => x.link === current);
    ytNow.textContent = "♪ " + (current ? t?.title || fallbackTitle(current) : tr("Nhạc"));
    ytNow.title = ytNow.textContent;
  }
  const side = $("ytSide"),
    sideBtn = $("ytSideBtn");
  sideBtn.onclick = () => {
    side.hidden = !side.hidden;
    sideBtn.setAttribute("aria-expanded", !side.hidden);
    store("office.musicSide", side.hidden ? "off" : "on");
  };
  side.hidden = store("office.musicSide") === "off";
  sideBtn.setAttribute("aria-expanded", !side.hidden);
  /** What makes two links the same song: the video id and playlist id, whatever the URL form (youtu.be, shorts, watch). */
  const songKey = (link) => {
    try {
      const u = new URL(link.trim());
      const id = u.hostname === "youtu.be" ? u.pathname.slice(1) : u.pathname.startsWith("/shorts/") ? u.pathname.split("/")[2] : u.searchParams.get("v");
      return (id ?? "") + "|" + (u.searchParams.get("list") ?? "");
    } catch {
      return link;
    }
  };
  async function playMusic(link) {
    if (!ytEmbed(link)) {
      ytMsg.textContent = tr("Link YouTube không hợp lệ.");
      return;
    }
    ytMsg.textContent = "";
    // A link already saved plays that entry where it is in the list; a new link goes on top.
    const known = loadList().find((x) => songKey(x.link) === songKey(link));
    if (known) link = known.link;
    else saveList([{ link, title: "" }, ...loadList()]);
    current = link;
    store("office.music", link);
    ytUrl.value = "";
    showAdd(false);
    renderList();
    played.add(link);
    // The app page sends YouTube no Referer (Error 153), so the app hosts a page on http://127.0.0.1 that embeds the player.
    const host = await callbacks.playerOrigin?.().catch(() => null);
    const embed = ytEmbed(link, { mix: loadList().length === 1, origin: host ?? location.origin });
    const src = host ? `${host}/yt#${encodeURIComponent(embed)}` : embed;
    ytFrame.innerHTML = `<iframe id="of-ytIframe" src="${src}" title="YouTube" allow="autoplay; encrypted-media; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`;
    if (!known?.title) {
      const title = await fetchTitle(link);
      if (title) {
        saveList(loadList().map((x) => (x.link === link ? { ...x, title } : x)));
        renderList();
      }
    }
  }
  // ---- autoplay: when a video ends, the next saved song plays (or a random unplayed one when shuffle is on).
  // A YouTube playlist or Mix plays through on its own; only its end moves on. Uses the embed's postMessage events.
  const played = new Set();
  let shuffle = store("office.musicShuffle") === "on";
  const shBtn = $("ytShuffle");
  shBtn.setAttribute("aria-pressed", shuffle);
  shBtn.onclick = () => {
    shuffle = !shuffle;
    shBtn.setAttribute("aria-pressed", shuffle);
    store("office.musicShuffle", shuffle ? "on" : "off");
  };
  function nextSong() {
    const l = loadList();
    if (l.length < 2) return; // one song: its Mix carries on with YouTube's suggestions
    if (!shuffle) return step(-1);
    let pool = l.filter((x) => !played.has(x.link));
    if (!pool.length) {
      played.clear();
      played.add(current);
      pool = l.filter((x) => x.link !== current);
    }
    playMusic(pool[Math.floor(Math.random() * pool.length)].link);
  }
  onWin("message", (e) => {
    if (!/^https:\/\/www\.youtube(-nocookie)?\.com$|^http:\/\/127\.0\.0\.1:\d+$/.test(e.origin)) return;
    let d;
    try {
      d = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
    } catch {
      return;
    }
    const state = d?.event === "onStateChange" ? d.info : d?.event === "infoDelivery" ? d.info?.playerState : undefined;
    if (state !== 0) return; // 0 = ended
    const f = $("ytIframe"),
      u = f && new URL(f.src.includes("#") ? decodeURIComponent(new URL(f.src).hash.slice(1)) : f.src);
    // inside a playlist the player itself moves on; only the last item ending means the whole list is done
    if (u?.searchParams.get("list") && d.info?.playlistIndex !== undefined && d.info.playlistIndex < (d.info.playlist?.length ?? 0) - 1) return;
    nextSong();
  });
  // ask the embed to send its events once it has loaded
  $("ytFrame").addEventListener(
    "load",
    (e) => e.target.contentWindow?.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), "*"),
    true,
  );
  function step(d) {
    const l = loadList();
    if (!l.length) return;
    const i = l.findIndex((x) => x.link === current);
    playMusic(l[(i + d + l.length) % l.length].link);
  }
  $("ytPrev").onclick = () => step(1); // the list is newest first, so "previous" goes down the list
  $("ytNext").onclick = () => step(-1);
  function setMini(on) {
    player.classList.toggle("mini", on);
    keepPlayerIn();
    $("ytMin").innerHTML = on ? ICON_MAX : ICON_MIN;
    $("ytMin").title = tr(on ? "Mở rộng" : "Thu nhỏ");
    $("ytMin").setAttribute("aria-label", tr(on ? "Mở rộng" : "Thu nhỏ"));
  }
  $("ytMin").onclick = () => setMini(!player.classList.contains("mini"));
  musicBtn.onclick = () => {
    if (player.hidden) {
      // Opening the player resumes the last song played, else the first saved one; with nothing saved it asks for a link.
      player.hidden = false;
      setMini(false);
      renderList();
      const l = loadList(),
        last = store("office.music");
      if (!l.length) showAdd(true);
      else if (!current) playMusic(l.find((x) => x.link === last)?.link ?? l[0].link);
    } else setMini(!player.classList.contains("mini"));
    musicBtn.setAttribute("aria-expanded", !player.hidden);
  };
  // Enter in the link box plays it; the magnifier opens the box in the bar, Esc closes it.
  const ICON_MIN =
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/></svg>',
    ICON_MAX =
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2"/></svg>',
    ICON_X =
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
  const SEARCH_ICON =
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
  const addBtn = $("ytAdd"),
    ytForm = $("ytForm");
  function showAdd(on) {
    ytForm.hidden = !on;
    addBtn.setAttribute("aria-expanded", on);
    addBtn.innerHTML = on ? ICON_X : SEARCH_ICON;
    if (on) ytUrl.focus();
  }
  addBtn.onclick = () => showAdd(ytForm.hidden);
  ytUrl.onkeydown = (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      showAdd(false);
      addBtn.focus();
    }
  };
  ytForm.onsubmit = (e) => {
    e.preventDefault();
    if (ytUrl.value.trim()) playMusic(ytUrl.value);
  };
  // Resize from the top-left corner (the panel is anchored bottom right): width 280 to 900 px, video height follows 16:9.
  {
    const grip = $("ytGrip"),
      mainEl = player.querySelector(".main");
    const apply = (w) => {
      w = Math.max(280, Math.min(900, w));
      mainEl.style.width = w + "px";
      player.style.setProperty("--yt-h", Math.max(200, Math.round(((w - 20) * 9) / 16)) + "px");
      return w;
    };
    const saved = +store("office.musicW");
    if (saved) apply(saved);
    let d = null;
    grip.addEventListener("pointerdown", (e) => {
      d = [e.clientX, mainEl.offsetWidth];
      grip.setPointerCapture(e.pointerId);
      e.stopPropagation();
    });
    grip.addEventListener("pointermove", (e) => {
      if (d) store("office.musicW", apply(d[1] + d[0] - e.clientX));
    });
    grip.addEventListener("pointerup", () => (d = null));
  }
  $("ytStop").onclick = () => {
    ytFrame.innerHTML = "";
    current = "";
    player.hidden = true;
    player.style.left = player.style.top = player.style.bottom = player.style.right = "";
    musicBtn.setAttribute("aria-expanded", false);
  };
  // A dragged player keeps its top and left, so a size change (mini, a smaller view) could push it past the edge.
  function keepPlayerIn() {
    if (!player.style.top || player.style.top === "auto") return;
    const m = player.parentElement;
    player.style.left = Math.max(0, Math.min(m.clientWidth - player.offsetWidth, player.offsetLeft)) + "px";
    player.style.top = Math.max(0, Math.min(m.clientHeight - player.offsetHeight, player.offsetTop)) + "px";
  }
  {
    const pro = new ResizeObserver(keepPlayerIn);
    pro.observe(player);
    pro.observe(player.parentElement);
    cleanups.push(() => pro.disconnect());
  }
  // drag the player by its bar
  {
    let d = null;
    const bar = $("ytBar");
    bar.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button")) return;
      const r = player.getBoundingClientRect(),
        m = player.parentElement.getBoundingClientRect();
      d = [e.clientX - r.left, e.clientY - r.top, m];
      bar.setPointerCapture(e.pointerId);
    });
    bar.addEventListener("pointermove", (e) => {
      if (!d) return;
      const [dx, dy, m] = d;
      player.style.left = Math.max(0, Math.min(m.width - player.offsetWidth, e.clientX - m.left - dx)) + "px";
      player.style.top = Math.max(0, Math.min(m.height - player.offsetHeight, e.clientY - m.top - dy)) + "px";
      player.style.bottom = player.style.right = "auto";
    });
    bar.addEventListener("pointerup", () => (d = null));
  }
  const help = $("help"),
    legend = $("legend"),
    note = $("note");
  help.onclick = () => {
    legend.hidden = note.hidden = !legend.hidden;
    help.setAttribute("aria-expanded", !legend.hidden);
  };
  // Theme ids: "app:<ikeTerm theme id>" or a themed set. In the app, "app" follows the current ikeTerm theme;
  // here a sub-list stands in for that setting.
  let appThemeId = options.appTheme;
  const themeOf = (id) => THEMES[id] ?? appTheme(APP[appThemeId] ? appThemeId : "midnight");
  // Listbox dropdown in the app's design system (stands in for DropdownMenu + RadioGroup in the React build).
  const CHECK =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  const CHEVRON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  function dropdown(el, name, groups) {
    el.innerHTML = `<button type="button" class="dd-btn" aria-haspopup="listbox" aria-expanded="false"><span class="k">${name}</span><span class="v"></span>${CHEVRON}</button><div class="dd-menu" role="listbox" tabindex="-1" aria-label="${name}" hidden></div>`;
    const btn = el.firstChild,
      menu = el.lastChild,
      opts = [];
    groups.forEach((g, gi) => {
      if (gi) menu.append(Object.assign(document.createElement("div"), { className: "dd-sep", role: "separator" }));
      if (g.label) menu.append(Object.assign(document.createElement("div"), { className: "dd-label", textContent: g.label }));
      for (const [value, text, hint] of g.items) {
        const o = document.createElement("div");
        o.role = "option";
        o.id = `${el.id}-${uid}-${opts.length}`;
        o.dataset.value = value;
        o.dataset.text = text;
        o.innerHTML = `<span>${esc(text)}</span>${hint ? `<span class="hint">${esc(hint)}</span>` : ""}${CHECK}`; // branch and folder names are untrusted
        o.onpointerenter = () => activate(o);
        o.onclick = () => {
          choose(value);
          close(true);
        };
        menu.append(o);
        opts.push(o);
      }
    });
    let value = null;
    const api = {
      onchange: null,
      get value() {
        return value;
      },
      set value(v) {
        value = v;
        const cur = opts.find((o) => o.dataset.value === v);
        btn.querySelector(".v").textContent = cur?.dataset.text ?? "";
        opts.forEach((o) => o.setAttribute("aria-selected", o === cur));
      },
    };
    const choose = (v) => {
      if (v === value) return;
      api.value = v;
      api.onchange?.();
    };
    const activate = (o) => {
      opts.forEach((x) => delete x.dataset.active);
      if (o) {
        o.dataset.active = "";
        menu.setAttribute("aria-activedescendant", o.id);
        o.scrollIntoView({ block: "nearest" });
      }
    };
    const open = () => {
      menu.hidden = false;
      btn.setAttribute("aria-expanded", "true");
      activate(opts.find((o) => o.dataset.value === value));
      menu.focus();
    };
    function close(focus) {
      menu.hidden = true;
      btn.setAttribute("aria-expanded", "false");
      if (focus) btn.focus();
    }
    btn.onclick = () => (menu.hidden ? open() : close());
    btn.onkeydown = (e) => {
      if (["ArrowDown", "ArrowUp"].includes(e.key)) {
        e.preventDefault();
        open();
      }
    };
    menu.onkeydown = (e) => {
      const i = opts.findIndex((o) => "active" in o.dataset);
      const go = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: opts.length - 1 }[e.key];
      if (go !== undefined) {
        e.preventDefault();
        activate(opts[(go + opts.length) % opts.length]);
      } else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (opts[i]) choose(opts[i].dataset.value);
        close(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        close(true);
      } else if (e.key === "Tab") close(false);
    };
    if (el._outside) offDoc("pointerdown", el._outside);
    el._outside = (e) => {
      if (!el.contains(e.target)) close(false);
    };
    document.addEventListener("pointerdown", el._outside);
    return api;
  }
  const sel = dropdown($("theme"), tr("Office"), [
    { items: [["app", tr("Theo ikeTerm"), ""]] },
    { label: tr("Chủ đề riêng"), items: ["gothic", "sweet", "vampire", "cyber", "miko"].map((id) => [id, THEMES[id].name]) },
  ]);
  const ctype = dropdown($("ctype"), tr("Chibi"), [{ items: CH.STYLES.map((st, i) => [String(i), st.name, String(i + 1).padStart(2, "0")]) }]);
  sel.value = THEMES[store("office.theme")] ? store("office.theme") : "app";
  const okStyle = (v) => (v !== null && CH.STYLES[+v] ? v : null);
  ctype.value = okStyle(store("office.chibi")) ?? "0";
  sel.onchange = () => {
    store("office.theme", sel.value);
    showCard(null);
    build(themeOf(sel.value), false);
  };
  ctype.onchange = () => {
    store("office.chibi", ctype.value);
    showCard(null);
    build(themeOf(sel.value), false);
  };

  build(themeOf(sel.value));

  const dlg = $("assignDlg");
  let aWt = null;
  // ikeTerm supports Claude Code only. Codex and Gemini stay off until the owner asks for them.
  const aAgent = dropdown($("aAgent"), "Agent", [{ items: [["claude", "Claude Code"]] }]);
  aAgent.value = "claude";
  $("assign").onclick = () => openAssign();
  function openAssign(from = null, prompt = "") {
    if (!projects.length) return;
    // Worktrees grouped by project; rebuilt on each open since the list changes.
    aWt = dropdown(
      $("aWt"),
      "Worktree",
      projects.map((p) => ({ label: p.name, items: p.worktrees.map((w, i) => [`${p.name}|${i}`, w.name, w.branch]) })),
    );
    aWt.value = `${projects[0].name}|0`;
    if (from) {
      const pj = projects.find((p) => p.worktrees.some((w) => w.agents.includes(from)));
      if (pj) aWt.value = `${pj.name}|${pj.worktrees.findIndex((w) => w.agents.includes(from))}`;
    }
    $("aPrompt").value = prompt;
    dlg.showModal();
  }
  dlg.addEventListener("close", () => {
    if (dlg.returnValue !== "ok") return;
    const prompt = $("aPrompt").value.trim();
    if (prompt && aWt?.value) callbacks.assign(aWt.value, aAgent.value, prompt);
  });

  setMode(options.mode === "3d" ? "3d" : "4d");

  // ---------- live data ----------
  const known = new Map(); // agent id -> the object the scene holds, so card state (tab, session) survives polls
  let shape = "",
    prevSubs = null,
    flewFirst = false;
  function toInternal(a, room) {
    const o = known.get(a.id) ?? { id: a.id };
    Object.assign(o, {
      name: a.name,
      status: a.status,
      waitingFor: a.waitingFor ?? null,
      topic: a.topic ?? "",
      branch: a.branch ?? "",
      cpu: a.cpu ?? null,
      ask: a.ask ?? null,
      queued: a.queued ?? null,
      exited: !!a.exited,
      room,
      subs: (a.subs ?? []).map((x) => [x.type, x.description, x.done, x.id]),
      tasks: (a.tasks ?? []).map((x) => ["bash", x.description, x.running, x.id]),
    });
    o.history = record(o.id, o.status);
    known.set(a.id, o);
    return o;
  }
  /** What forces a rebuild: rooms, corners, desks, helpers and ports. Status and text alone only repaint. */
  const shapeOf = (d) =>
    JSON.stringify([
      d.projects.map((p) => [
        p.name,
        p.worktrees.map((w) => [
          w.name,
          w.branch,
          w.ports.map((x) => x.port),
          w.agents.map((a) => [a.id, a.name, a.subs.map((x) => [x.id, x.done]), a.tasks.map((x) => [x.id, x.running])]),
        ]),
      ]),
      d.yard.map((a) => a.id),
      (d.monitors ?? []).map((m) => [m.id, m.name, m.tool, m.project, m.targetName]),
    ]);
  // While the view is hidden only the newest data is kept; it is applied when the view shows again. A rebuild behind
  // the terminal cost the terminal view its frames, and nobody sees the scene then.
  let hiddenData = null;
  function update(data) {
    if (!active) {
      hiddenData = data;
      return;
    }
    const ids = new Set();
    projects = data.projects.map((p) => ({
      name: p.name,
      worktrees: p.worktrees.map((w) => ({
        name: w.name,
        branch: w.branch,
        ports: w.ports.map((x) => [x.port, x.command]),
        agents: w.agents.map((a) => (ids.add(a.id), toInternal(a, p.name))),
      })),
    }));
    rooms = projects.flatMap((p) => p.worktrees);
    yard = data.yard.map((a) => (ids.add(a.id), toInternal(a, "yard")));
    // Keep each monitor's object (its card log lives on it); refresh its fields.
    monitors = (data.monitors ?? []).map((m) => Object.assign(monitors.find((x) => x.id === m.id) ?? {}, m));
    for (const id of known.keys()) if (!ids.has(id)) known.delete(id);
    // Subagents that started or finished since the last poll become dispatch and result events.
    const subs = new Map(),
      events = [];
    for (const p of data.projects)
      for (const w of p.worktrees)
        for (const a of w.agents)
          for (const x of a.subs) {
            subs.set(x.id, x.done);
            if (prevSubs && !prevSubs.has(x.id) && !x.done) events.push(["dispatch", a.id, x.id, x.description]);
            if (prevSubs && prevSubs.get(x.id) === false && x.done) events.push(["result", a.id, x.id, x.description]);
          }
    prevSubs = subs;
    const next = shapeOf(data);
    if (next !== shape) {
      shape = next;
      const keep = selected?.data.id;
      build(themeOf(sel.value), false);
      if (keep) {
        const it = agents3d.find((x) => x.data.id === keep);
        showCard(it ?? null);
      }
      if (monOpen) showMon(watchers.find((w) => w.data.mon.id === monOpen.data.mon.id) ?? null);
      if (!flewFirst && projects.length && sized) {
        flewFirst = true;
        flyTo(roomCenters[0].pos, roomCenters[0].zoom);
        setRoomPressed(0);
      }
    } else {
      applyStatus();
      if (selected) refreshCard(selected);
      for (const w of watchers) {
        w.data.mon = monitors.find((m) => m.id === w.data.mon.id) ?? w.data.mon;
        setLamp(w);
      }
      drawWall();
      if (monOpen) showMon(watchers.find((w) => w === monOpen) ?? null);
    }
    for (const [kind, agentId, subId, desc] of events) {
      const main = agents3d.find((x) => x.data.id === agentId && !x.data.helper),
        helper = agents3d.find((x) => x.data.id === "sub:" + subId);
      const line = desc.length > 40 ? desc.slice(0, 39) + "…" : desc;
      if (kind === "dispatch") meet(main, helper, line, "Ok!", "dispatch");
      else meet(helper, main, "✓ " + line, "👍", "result");
    }
  }

  function setOptions(o) {
    if (o.mode && o.mode !== mode) setMode(o.mode);
    if (o.appTheme && o.appTheme !== appThemeId) {
      appThemeId = o.appTheme;
      if (!THEMES[sel.value]) build(themeOf(sel.value), false);
    }
    // ponytail: a language change remounts the scene from React; the strings are set once here.
  }
  function setActive(on) {
    if (active === on) return;
    active = on;
    if (on) {
      if (hiddenData) {
        const d = hiddenData;
        hiddenData = null;
        prevSubs = null; // what changed while hidden is not replayed as a burst of dispatch and result walks
        update(d);
      }
      resize();
      invalidate();
      if (selected) showCard(selected);
    } else {
      returnTerm(); // the Terminal view shows it in its pane
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }
  function destroy() {
    active = false;
    returnTerm();
    if (rafId) cancelAnimationFrame(rafId);
    for (const stop of timers) stop();
    for (const undo of cleanups) undo();
    for (const el of [$("theme"), $("ctype"), $("aWt"), $("aAgent")]) if (el?._outside) document.removeEventListener("pointerdown", el._outside);
    controls.dispose();
    if (world)
      world.traverse((o) => {
        o.geometry?.dispose();
        for (const m of [o.material].flat().filter(Boolean)) {
          m.map?.dispose();
          m.dispose();
        }
      });
    for (const l of [...links]) dropLink(l);
    renderer.dispose();
    renderer.forceContextLoss(); // dispose() alone keeps the WebGL context; browsers cap live contexts
    AC?.close();
    root.innerHTML = "";
    root.classList.remove("office-root");
  }
  return { update, setOptions, setActive, destroy, monitorEvent };
}

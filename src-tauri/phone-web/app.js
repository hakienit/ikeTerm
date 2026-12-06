// The phone page of ikeTerm (Phase 7, D1). No framework, no build: the host serves it as written. Every text goes in with textContent.
"use strict";
const $ = (id) => document.getElementById(id);
const KEY = "ikt-phone-token";
let token = localStorage.getItem(KEY);
let after = 0;
let polling = null;
let refreshing = null;

/** What the host said, in the page's words: its own messages are English and written for scripts. */
function said(status, path, error) {
  if (status === 0) return "Không kết nối được tới máy. Máy còn bật và có mạng không?";
  if (path === "/pair" && status === 403 && /^at most/.test(error ?? "")) return "Đã đủ số điện thoại được gắn. Thu hồi một máy trong ikeTerm trước.";
  if (path === "/pair") return status === 403 ? "Mã không đúng hoặc đã hết hạn. Tạo mã mới trong ikeTerm." : "Không gắn được (" + status + ").";
  if (status === 429) return "Bot còn đang trả lời. Gửi lại sau một chút.";
  if (status === 503) return "Trang điện thoại vừa bị tắt trong ikeTerm.";
  if (status === 400) return "Tin nhắn trống hoặc quá dài.";
  return "Lỗi " + status + ".";
}

async function api(method, path, body) {
  let r;
  try {
    r = await fetch(path, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error(said(0, path));
  }
  const data = await r.json().catch(() => ({}));
  // revoked in the app, or never paired: back to pairing
  if (r.status === 401 && path !== "/pair") {
    forget();
    // the app's own error lines are hidden now: the reason goes on the pairing screen
    const why = "Máy này đã bị thu hồi. Gắn lại bằng một mã mới.";
    $("pair-error").textContent = why;
    throw new Error(why);
  }
  if (!r.ok) throw new Error(said(r.status, path, data.error));
  return data;
}

function forget() {
  localStorage.removeItem(KEY);
  token = null;
  after = 0;
  $("messages").replaceChildren();
  show();
}

function show() {
  $("pair").hidden = !!token;
  $("app").hidden = !token;
  clearTimeout(polling);
  clearTimeout(refreshing);
  if (token) {
    poll();
    if (!$("overview").hidden) overview();
  } else {
    $("name").value ||= guessName();
  }
}

/** A name for this phone from what the browser says it runs on. */
function guessName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  const android = ua.match(/Android[^;]*;\s*([^;)]+?)(?:\sBuild|\))/);
  if (android) return android[1].trim().slice(0, 60);
  return "Điện thoại";
}

$("pair-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("pair-error").textContent = "";
  try {
    const r = await api("POST", "/pair", { code: $("code").value.trim(), name: $("name").value.trim() });
    token = r.token;
    localStorage.setItem(KEY, token);
    $("code").value = "";
    show();
  } catch (err) {
    $("pair-error").textContent = err.message;
  }
});

$("send-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = $("text").value.trim();
  if (!text) return;
  $("send-error").textContent = "";
  try {
    await api("POST", "/v1/messages", { text });
    $("text").value = "";
    poll();
  } catch (err) {
    $("send-error").textContent = err.message;
  }
});

// Enter sends; Shift+Enter is a new line
$("text").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $("send-form").requestSubmit();
  }
});

// the token stays good on the host until it is revoked in the app: this only makes this browser forget it
$("forget").addEventListener("click", () => {
  if (confirm("Trình duyệt này sẽ quên máy. Muốn chặn hẳn, thu hồi nó trong ikeTerm › Cài đặt › Tích hợp › Điện thoại.")) forget();
});

async function poll() {
  clearTimeout(polling);
  if (!token) return;
  let waiting = false;
  try {
    const r = await api("GET", "/v1/messages?after=" + after);
    waiting = r.waiting;
    for (const m of r.messages) {
      // two looks can be in the air at once (a send, the timer, the page shown again): a message is added once
      if (m.id <= after) continue;
      const li = document.createElement("li");
      if (m.mine) li.className = "mine";
      li.textContent = m.text;
      $("messages").append(li);
      after = Math.max(after, m.id);
      li.scrollIntoView({ block: "end" });
    }
  } catch {
    // a failed look is tried again
  }
  $("thinking").hidden = !waiting;
  // faster while an answer is coming; the page that is not shown does not ask
  if (token && !document.hidden) polling = setTimeout(poll, waiting ? 1000 : 3000);
}

function fill(list, items, line) {
  list.replaceChildren(
    ...(items.length ? items : [null]).map((x) => {
      const li = document.createElement("li");
      if (!x) {
        li.textContent = "Không có.";
        li.className = "empty";
        return li;
      }
      const [title, sub] = line(x);
      li.textContent = title;
      const small = document.createElement("small");
      small.textContent = sub;
      li.append(small);
      return li;
    }),
  );
}

const STATE = { new: "mới", running: "đang chạy", done: "xong", succeeded: "xong", failed: "lỗi", cancelled: "đã hủy" };
const stateText = (s) => STATE[s] ?? String(s ?? "");

async function overview() {
  clearTimeout(refreshing);
  if (!token) return;
  $("overview-error").textContent = "";
  try {
    const r = await api("GET", "/v1/overview");
    fill($("gates"), r.gates, (g) => [({ before_run: "Duyệt trước khi chạy", after_result: "Xem kết quả", stage: "Duyệt chặng" })[g.kind] ?? String(g.kind), "Task " + g.task]);
    fill($("runs"), r.runs, (x) => [x.name, stateText(x.state) + (x.progress ? " · " + x.progress.done + "/" + x.progress.total : "")]);
    fill($("tasks"), r.tasks, (t) => [t.title, stateText(t.state)]);
  } catch (err) {
    $("overview-error").textContent = err.message;
  }
  if (token && !document.hidden && !$("overview").hidden) refreshing = setTimeout(overview, 10000);
}

for (const b of document.querySelectorAll("nav button")) {
  b.addEventListener("click", () => {
    for (const o of document.querySelectorAll("nav button")) o.setAttribute("aria-pressed", String(o === b));
    $("chat").hidden = b.dataset.tab !== "chat";
    $("overview").hidden = b.dataset.tab !== "overview";
    if (b.dataset.tab === "overview") overview();
  });
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden || !token) return;
  poll();
  if (!$("overview").hidden) overview();
});
show();

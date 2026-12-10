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
  // 502/504: tailscale serve answers for a host that is not there
  if (status === 0 || status === 502 || status === 504) return "Không kết nối được tới máy. Máy còn bật và có mạng không?";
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
  if (!r.ok) throw Object.assign(new Error(said(r.status, path, data.error)), { code: data.code, left: data.left });
  return data;
}

function forget() {
  endAsk();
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
    $("chat-status").textContent = "";
  } catch (err) {
    // tried again on the next look; meanwhile the chat says why it is quiet
    if (token) $("chat-status").textContent = err.message;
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

/** One thing to decide: its words, what it holds (scrolls when long), and the two buttons when this phone may decide. `extra.noApprove`
 * says why only Reject is offered; `extra.bind` is what an approval sends back of what was shown (a push gate's head, stamp, text hash). */
function decidable(title, sub, detail, kind, id, may, extra = {}) {
  const li = document.createElement("li");
  li.textContent = title;
  const small = document.createElement("small");
  small.textContent = sub;
  li.append(small);
  if (detail) {
    const pre = document.createElement("pre");
    pre.className = "detail";
    pre.textContent = detail;
    li.append(pre);
  }
  if (extra.noApprove) {
    const note = document.createElement("small");
    note.textContent = extra.noApprove;
    li.append(note);
  }
  if (may) {
    const row = document.createElement("div");
    row.className = "row";
    for (const [approve, word] of [
      [true, "Duyệt"],
      [false, "Từ chối"],
    ]) {
      if (approve && extra.noApprove) continue;
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = word;
      if (!approve) b.className = "reject";
      b.addEventListener("click", () => ask({ kind, id, approve, title, bind: approve ? extra.bind : undefined }));
      row.append(b);
    }
    li.append(row);
  }
  return li;
}

function decidables(list, items, line) {
  if (!items.length) return fill(list, [], line);
  list.replaceChildren(...items.map((x) => decidable(...line(x))));
}

/** What a proposal holds, all of it: what the user approves. A Discord one says so; one with a hidden character (`appOnly`) is only
 * rejected here, and an approval sends back the profile revision of the overview it was shown in (`profileRev`). */
function proposalLine(p, may, profileRev) {
  const extra = { bind: { profileRev } };
  if (p.appOnly) extra.noApprove = CANNOT.app_only;
  const from = p.from === "discord" ? " · từ Discord" : "";
  if (p.kind === "run") {
    const ticket = p.ticket ? " (" + p.ticket + ")" : "";
    return ["Chạy quy trình " + p.workflow + ticket, p.cwd + " · " + (p.how ?? "") + from, p.task, "proposal", p.id, may, extra];
  }
  return ["Tạo task: " + p.title, p.cwd + " · chưa chạy" + from, p.prompt, "proposal", p.id, may, extra];
}

const GATE = { before_run: "Duyệt trước khi chạy", after_result: "Xem kết quả", stage: "Duyệt chặng" };
function gateLine(g, may) {
  const where = g.run ? "Lần chạy " + g.run + (g.stage ? " · " + g.stage : "") : "Task " + g.task;
  if (g.push) {
    const p = g.push;
    const noApprove = p.blocked
      ? "Chưa duyệt được: " + p.blocked
      : p.ci
        ? "Push này đổi file CI: chỉ duyệt được ở ikeTerm trên máy tính. Ở đây chỉ từ chối được."
        : undefined;
    return [
      "Duyệt push: " + (g.title || g.task),
      where,
      pushDetail(p),
      "gate",
      g.id,
      may,
      { noApprove, bind: { head: p.head, stamp: p.stamp, textHash: p.textHash } },
    ];
  }
  return [(GATE[g.kind] ?? String(g.kind)) + ": " + (g.title || g.task), where, "", "gate", g.id, may];
}

/** All of what a push gate sends, as text: the page approves only what it shows. */
function pushDetail(p) {
  const lines = [
    "Địa chỉ: " + p.remote,
    "Nhánh: " + p.branch + (p.newBranch ? " (mới)" : ""),
    "Vào nhánh: " + p.base,
    "Commit đầu: " + String(p.head ?? "").slice(0, 7),
    "",
    "Commit (" + p.total + "):",
  ];
  for (const c of p.commits ?? []) lines.push("  " + c.hash + " " + c.subject + " · " + c.author);
  if (p.total > (p.commits ?? []).length) lines.push("  … và " + (p.total - p.commits.length) + " commit nữa");
  lines.push("", "File thay đổi (" + p.pathsTotal + ", +" + p.added + " −" + p.removed + "):");
  for (const f of p.paths ?? []) {
    const marks = [f.committed && "đã commit", f.uncommitted && "chưa commit", f.ci && "CI"].filter(Boolean).join(", ");
    lines.push("  " + f.path + " (" + marks + ")");
  }
  if (p.pathsTotal > (p.paths ?? []).length) lines.push("  … và " + (p.pathsTotal - p.paths.length) + " file nữa");
  lines.push("", "Tiêu đề PR: " + p.title, "Nội dung PR:", p.body || "(trống)");
  return lines.join("\n");
}

const CANNOT = {
  lan: "Đang ở mạng nội bộ nên không duyệt được ở đây. Duyệt qua Tailscale, hoặc bật “Cho duyệt qua mạng nội bộ” trong ikeTerm.",
  no_pin: "Chưa có PIN. Đặt PIN trong ikeTerm › Cài đặt › Tích hợp › Điện thoại để duyệt ở đây.",
  locked: "Duyệt đã bị khóa sau 5 lần sai PIN. Mở khóa trong ikeTerm › Cài đặt.",
  app_only: "Đề xuất này chỉ duyệt trong ikeTerm (Agents › Task).",
  profile_changed: "Hồ sơ chạy đã đổi; xem lại đề xuất.",
};

let deciding = null;

function ask(d) {
  deciding = d;
  clearTimeout(refreshing);
  $("decide-what").textContent = (d.approve ? "Duyệt: " : "Từ chối: ") + d.title;
  $("decide-ok").textContent = d.approve ? "Duyệt" : "Từ chối";
  $("decide-error").textContent = "";
  $("decide-done").textContent = "";
  $("pin").value = "";
  $("decide-form").hidden = false;
  $("decide-form").scrollIntoView({ block: "nearest" });
  $("pin").focus();
}

function endAsk() {
  deciding = null;
  $("pin").value = "";
  $("decide-form").hidden = true;
}

$("decide-cancel").addEventListener("click", () => {
  endAsk();
  overview();
});

$("decide-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!deciding) return;
  // the PIN leaves the field at once: it is sent, never kept
  const pin = $("pin").value;
  $("pin").value = "";
  const d = deciding;
  try {
    const r = await api("POST", "/v1/decide", { kind: d.kind, id: d.id, approve: d.approve, pin, ...(d.bind ?? {}) });
    endAsk();
    $("decide-done").textContent = r.message;
    $("decide-done").className = r.state === "failed" ? "failed" : "";
    overview();
  } catch (err) {
    if (err.code === "wrong_pin") {
      $("decide-error").textContent = "PIN sai. Còn " + err.left + " lần thử.";
      $("pin").focus();
      return;
    }
    endAsk();
    $("decide-done").className = "failed";
    $("decide-done").textContent =
      err.code === "decided" ? "Việc này đã được quyết định." : err.code === "not_found" ? "Việc này không còn chờ." : (CANNOT[err.code] ?? err.message);
    overview();
  }
});

const STATE = { new: "mới", running: "đang chạy", done: "xong", succeeded: "xong", failed: "lỗi", cancelled: "đã hủy" };
const stateText = (s) => STATE[s] ?? String(s ?? "");

async function overview() {
  clearTimeout(refreshing);
  if (!token) return;
  $("overview-error").textContent = "";
  try {
    const r = await api("GET", "/v1/overview");
    const may = !!r.canDecide;
    decidables($("proposals"), r.proposals ?? [], (p) => proposalLine(p, may, r.profileRev));
    decidables($("gates"), r.gates, (g) => gateLine(g, may));
    const waiting = (r.proposals ?? []).length + r.gates.length > 0;
    $("decide-note").hidden = may || !waiting;
    $("decide-note").textContent = CANNOT[r.why] ?? "";
    // a run to approve, or a gate, on a host that runs its agents unfenced (IKE-228); a task to make runs nothing
    const runs = (r.proposals ?? []).some((p) => p.kind === "run") || r.gates.length > 0;
    $("unfenced").hidden = !(r.unfenced && runs);
    $("unfenced").textContent = r.unfenced ?? "";
    // the host may have said no since the form opened (locked, the network): the PIN is not asked for then
    if (!may) endAsk();
    fill($("runs"), r.runs, (x) => [x.name, stateText(x.state) + (x.progress ? " · " + x.progress.done + "/" + x.progress.total : "")]);
    fill($("tasks"), r.tasks, (t) => [t.title, stateText(t.state)]);
  } catch (err) {
    $("overview-error").textContent = err.message;
  }
  if (token && !document.hidden && !$("overview").hidden && !deciding) refreshing = setTimeout(overview, 10000);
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

// installable (D3): browsers allow a service worker on HTTPS (Tailscale) and on this machine only; on the home network's plain http the
// page runs without it
if ("serviceWorker" in navigator && window.isSecureContext) navigator.serviceWorker.register("/sw.js").catch(() => {});

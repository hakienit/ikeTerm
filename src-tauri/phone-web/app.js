// The phone page of ikeTerm (Phase 7, D1). No framework, no build: served as written by the host. Every text is set with textContent.
"use strict";
const $ = (id) => document.getElementById(id);
let token = localStorage.getItem("ikt-phone-token");
let after = 0;

async function api(method, path, body) {
  const r = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== "/pair") {
    localStorage.removeItem("ikt-phone-token");
    token = null;
    show();
  }
  if (!r.ok) throw new Error(data.error || "HTTP " + r.status);
  return data;
}

function show() {
  $("pair").hidden = !!token;
  $("app").hidden = !token;
  if (token) {
    poll();
    overview();
  }
}

$("pair-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("pair-error").textContent = "";
  try {
    const r = await api("POST", "/pair", { code: $("code").value.trim(), name: $("name").value.trim() });
    token = r.token;
    localStorage.setItem("ikt-phone-token", token);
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

let polling = null;
async function poll() {
  clearTimeout(polling);
  if (!token) return;
  try {
    const r = await api("GET", "/v1/messages?after=" + after);
    for (const m of r.messages) {
      const li = document.createElement("li");
      li.className = m.mine ? "mine" : "";
      li.textContent = m.text;
      $("messages").append(li);
      after = Math.max(after, m.id);
      li.scrollIntoView({ block: "end" });
    }
  } catch {
    // shown on the next send
  }
  if (token && !document.hidden) polling = setTimeout(poll, 1500);
}

function fill(list, items, line) {
  list.replaceChildren(
    ...(items.length ? items : [null]).map((x) => {
      const li = document.createElement("li");
      if (!x) {
        li.textContent = "Không có.";
        li.className = "muted";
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

async function overview() {
  try {
    const r = await api("GET", "/v1/overview");
    fill($("gates"), r.gates, (g) => [g.kind, g.task]);
    fill($("runs"), r.runs, (x) => [x.name, x.state + (x.progress ? " · " + x.progress.done + "/" + x.progress.total : "")]);
    fill($("tasks"), r.tasks, (t) => [t.title, t.state]);
  } catch {
    // the next look tries again
  }
}

for (const b of document.querySelectorAll("nav button")) {
  b.addEventListener("click", () => {
    for (const o of document.querySelectorAll("nav button")) o.setAttribute("aria-pressed", String(o === b));
    $("chat").hidden = b.dataset.tab !== "chat";
    $("overview").hidden = b.dataset.tab !== "overview";
    if (b.dataset.tab === "overview") overview();
  });
}
document.addEventListener("visibilitychange", () => !document.hidden && token && poll());
show();

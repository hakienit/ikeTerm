import { esc, md, fmtK } from "../util.js";

/**
 * The agent card: an agent's runs, its chat (the tab's own terminal), its actions and answers.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupCard(o) {
  Object.defineProperties(o, {
    answer: { get: () => answer, configurable: true },
    askButtons: { get: () => askButtons, configurable: true },
    refreshCard: { get: () => refreshCard, configurable: true },
    returnTerm: { get: () => returnTerm, configurable: true },
    runsHtml: { get: () => runsHtml, configurable: true },
    showCard: { get: () => showCard, configurable: true },
  });
  const { $, WK, ago, hex, infoHtml, invalidate, isBg, later, lockPointer, onDoc, openAssign, refreshSession, showMon, syncPins, tr } = o;
  function runsHtml(a) {
    const runs = (a.sess?.runs ?? []).slice().reverse().slice(0, 6);
    if (!runs.length || isBg(a)) return "";
    const now = Date.now(),
      working = a.status === "busy" || a.status === "waiting";
    const row = (r, i) => {
      const st = i === 0 && working ? tr("đang chạy") : i === 0 && a.status === "stuck" ? tr("kẹt") : tr("xong");
      return `<li><span class="rp" title="${esc(r.prompt)}">${esc(r.prompt)}</span>
        <span class="rm">${st} · ${ago(now - Date.parse(r.started))} · ${fmtK(r.outputTokens)} ${tr("token ra")} · ${r.tools} ${tr("lệnh")}</span>${
          i === 0 && !working && o.callbacks.send ? ` <button type="button" class="chip" data-rerun="${esc(r.id)}">${tr("Chạy lại")}</button>` : ""
        }</li>`;
    };
    return `<details class="runs" open><summary>${tr("Lượt chạy")} · ${(a.sess?.runs ?? []).length}</summary><ol>${runs.map(row).join("")}</ol></details>`;
  }
  // "Run again" on the newest run: its prompt goes to the agent's tab as a new run
  onDoc("click", (e) => {
    const b = e.target.closest?.("[data-rerun]");
    if (!b || !o.root.contains(b) || !o.selected) return;
    const run = o.selected.data.sess?.runs?.find((r) => r.id === b.dataset.rerun);
    if (run) {
      o.callbacks.send?.(o.selected.data.id, run.prompt);
      b.disabled = true;
      b.textContent = tr("Đã gửi");
    }
  });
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
    el.querySelector(".runs")?.remove(); // infoHtml draws the plan and the runs again after the facts
    el.querySelector(".plan")?.remove();
    el.querySelector(".deliver")?.remove();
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
    const termEl = (o.active && it && !it.data.helper && it.data.tab === "chat" && o.callbacks.terminal?.(it.data.id)) || null;
    // Redrawing the card detaches the terminal for a moment, which drops its focus.
    const typing = lent?.el !== termEl || lent.el.contains(document.activeElement);
    if (lent?.el !== termEl) {
      returnTerm();
      if (termEl) lent = { el: termEl, home: termEl.parentNode };
    }
    o.selected = it;
    el.classList.remove("chat");
    if (!it) {
      el.style.display = "none";
      invalidate();
      return;
    }
    const a = it.data,
      st = it.status;
    if (a.helper) {
      const what = tr({ agent: "Subagent", bash: "Lệnh bash nền", monitor: "Monitor", workflow: "Workflow" }[a.kind] ?? a.kind);
      el.innerHTML = `<h3><span class="dot" style="background:${hex(st)}"></span>${esc(a.name)}</h3>
        <div class="sub">${esc(what)} · ${tr(a.done ? "xong" : "đang chạy")} · ${tr("của {p}", { p: esc(a.parent) })}</div>
        <div>${esc(a.topic)}</div><div class="sub" style="margin-top:6px"><code>${esc(a.type)}</code></div>
        <div class="actions"><button class="primary" data-open>${tr("Mở tab")}</button></div>`;
      el.querySelector("[data-open]").onclick = () => o.callbacks.act(a.parentId, "open");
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
    el.querySelectorAll("[data-task]").forEach((b) => (b.onclick = () => ((b.disabled = true), o.callbacks.stopTask?.(it.data.id, b.dataset.task))));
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
    if (what === "clear" && !(await o.callbacks.confirm(tr("Xoá toàn bộ hội thoại của {n}? Không hoàn tác được.", { n: a.name })))) return;
    if (what === "exit" && !(await o.callbacks.confirm(tr("Thoát session {n}? Tab vẫn mở, có thể resume sau.", { n: a.name })))) return;
    if (what === "handoff") {
      openAssign(a, tr("Tiếp tục việc của {n}: {t}", { n: a.name, t: a.topic }));
      return;
    }
    o.callbacks.act(a.id, what);
    if (what !== "open") later(() => refreshSession(it), 1500);
  }
  const askButtons = (a) => (a.ask?.options ?? []).map((ob, i) => `<button ${i ? "" : 'class="primary"'} data-ans="${i}">${esc(tr(ob))}</button>`).join("");
  /** Answers the agent's question in its terminal; the pin goes away until the next poll says otherwise. */
  function answer(it, ans) {
    const a = it.data;
    o.callbacks.answer(a.id, +ans);
    a.ask = null;
    syncPins();
    if (o.selected === it) refreshCard(it);
  }
  onDoc("keydown", (e) => {
    if (e.key === "Escape" && WK.locked) return void lockPointer(false); // first Esc: the cursor back
    if (e.key === "Escape" && !(e.target instanceof HTMLTextAreaElement)) {
      showCard(null);
      showMon(null);
    }
  });
}

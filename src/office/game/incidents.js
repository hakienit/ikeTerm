import { esc } from "../util.js";

/**
 * Incidents (master plan C4, GDD v0.3 §13): a stuck agent or a tab that exits mid-work, with their actions and
 * history.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupIncidents(o) {
  Object.defineProperties(o, {
    INC: {
      get: () => INC,
      set: (v) => {
        INC = v;
      },
      configurable: true,
    },
    incidentsSync: { get: () => incidentsSync, configurable: true },
  });
  const { $, tr } = o;
  // A stuck agent opens an incident; a tab that exits while it worked opens a critical one. Each keeps its history
  // (opened, the actions taken, resolved) in localStorage, the last 50. An agent that moves on resolves its incident
  // on its own; the HUD chip lists the open ones with Run again, Reassign, Open tab and Close.
  // `var`: applyStatus may run during the first build, before this line; incidentsSync waits for it
  var INC = null;
  try {
    INC = JSON.parse(localStorage.getItem("office.incidents") ?? "[]");
  } catch {
    INC = [];
  }
  const incSave = () => {
    try {
      localStorage.setItem("office.incidents", JSON.stringify(INC.slice(-50)));
    } catch {}
  };
  const incOpen = () => INC.filter((x) => !x.closed);
  function incidentsSync() {
    if (!INC) return;
    let changed = false;
    for (const it of o.agents3d) {
      const a = it.data;
      if (a.helper) continue;
      const bad = it.status === "stuck" ? "high" : a.exited && a.heardWork ? "critical" : null;
      if (it.status === "busy") a.heardWork = true;
      else if (it.status === "idle") a.heardWork = false;
      const open = INC.find((x) => x.agent === a.id && !x.closed);
      if (bad && !open) {
        INC.push({
          id: `${a.id}:${Date.now()}`,
          agent: a.id,
          name: a.name,
          room: a.room,
          severity: bad,
          kind: bad === "high" ? "stuck" : "exited",
          opened: Date.now(),
          log: [],
        });
        changed = true;
        if (o.soundOn) o.sfx("ask");
      } else if (!bad && open) {
        open.closed = Date.now();
        open.log.push([Date.now(), "resolved"]);
        changed = true;
      }
    }
    if (changed) (incSave(), incShow());
  }
  function incShow() {
    const el = $("incidents"),
      list = incOpen();
    el.hidden = !list.length;
    el.textContent = tr("Sự cố {n}", { n: list.length });
    el.dataset.sev = list.some((x) => x.severity === "critical") ? "critical" : "high";
    const box = $("incList");
    if (box.hidden) return;
    box.innerHTML =
      `<h4>${tr("Sự cố đang mở")}</h4>${box.dataset.note ? `<p class="hint">${esc(box.dataset.note)}</p>` : ""}<ol>` +
      list
        .map(
          (
            x,
          ) => `<li data-inc="${esc(x.id)}"><b>${esc(x.name ?? x.agent)}</b> · ${tr(x.kind === "stuck" ? "kẹt" : "tab đóng khi đang làm")} · ${tr(x.severity === "critical" ? "nghiêm trọng" : "cao")} · ${o.ago(Date.now() - x.opened)}
          <span class="acts"><button type="button" class="chip" data-act="retry">${tr("Chạy lại")}</button><button type="button" class="chip" data-act="reassign">${tr("Giao người khác")}</button><button type="button" class="chip" data-act="open">${tr("Mở tab")}</button><button type="button" class="chip" data-act="close">${tr("Đóng")}</button></span></li>`,
        )
        .join("") +
      (list.length ? "" : `<li>${tr("Không có sự cố.")}</li>`) +
      "</ol>";
    delete box.dataset.note;
  }
  incShow(); // incidents still open from an earlier visit show at once
  $("incidents").onclick = () => {
    const box = $("incList");
    box.hidden = !box.hidden;
    $("incidents").setAttribute("aria-expanded", String(!box.hidden));
    incShow();
  };
  $("incList").addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]"),
      li = b?.closest("[data-inc]"),
      x = li && INC.find((i) => i.id === li.dataset.inc);
    if (x) incAct(x, b.dataset.act);
  });
  async function incAct(x, act) {
    x.log.push([Date.now(), act]);
    const it = o.agents3d.find((i) => i.data.id === x.agent);
    const lastPrompt = async () => (await o.callbacks.session(x.agent).catch(() => null))?.runs?.at(-1)?.prompt;
    if (act === "open") o.callbacks.act(x.agent, "open");
    else if (act === "retry" && it) {
      // a new attempt: interrupt the stuck turn, then the prompt again (queued until the agent is idle)
      const p = await lastPrompt();
      if (it.status === "stuck" || it.status === "busy") o.callbacks.act(x.agent, "stop");
      if (p) o.callbacks.send?.(x.agent, p);
    } else if (act === "reassign") {
      // the newest prompt goes to an idle agent of the same project, else of any project
      const p = await lastPrompt(),
        mine = (i) => i.data.room === it?.data.room,
        to = o.agents3d.filter((i) => !i.data.helper && i.data.id !== x.agent && i.status === "idle").sort((a, b) => mine(b) - mine(a))[0];
      if (p && to) {
        o.callbacks.send?.(to.data.id, p);
        x.log.push([Date.now(), `to ${to.data.name}`]);
      } else $("incList").dataset.note = tr("Không có agent nào rảnh để giao lại.");
    }
    if (act === "close" || act === "reassign") x.closed = Date.now();
    incSave();
    incShow();
  }
}

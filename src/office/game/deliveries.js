import { esc } from "../util.js";

/**
 * Deliveries (master plan C5, GDD v0.3 §7.6): an agent's finished work approved from its card, kept with its branch
 * and commit.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupDeliveries(o) {
  Object.defineProperties(o, {
    DELIV: {
      get: () => DELIV,
      set: (v) => {
        DELIV = v;
      },
      configurable: true,
    },
    deliverHtml: { get: () => deliverHtml, configurable: true },
  });
  const { build, isBg, onDoc, tr } = o;
  // An agent that has worked and stopped can be reviewed (its worktree's Changes panel) and its work approved as a
  // delivery: the branch and commit, the reviewer (you), when, a note. Kept in localStorage (the last 100); missions
  // and progression count them.
  let DELIV = [];
  try {
    DELIV = JSON.parse(localStorage.getItem("office.deliveries") ?? "[]");
  } catch {}
  function deliverHtml(a) {
    if (isBg(a) || !a.sess?.runs?.length || a.status === "busy" || a.status === "waiting" || !o.callbacks.head) return "";
    const done = DELIV.find((d) => d.agent === a.id && d.run === a.sess.runs.at(-1).id);
    return `<div class="deliver" role="group" aria-label="${tr("Bàn giao")}">${
      done
        ? `<span>${tr("Đã duyệt bàn giao {c}", { c: esc(done.commit) })}</span>`
        : `<button type="button" class="chip" data-deliver="ok">${tr("Duyệt bàn giao")}</button>`
    }<button type="button" class="chip" data-deliver="changes">${tr("Xem thay đổi")}</button></div>`;
  }
  onDoc("click", async (e) => {
    const b = e.target.closest?.("[data-deliver]");
    if (!b || !o.root.contains(b) || !o.selected) return;
    const a = o.selected.data;
    if (b.dataset.deliver === "changes") return void o.callbacks.act(a.id, "changes");
    b.disabled = true;
    const head = await o.callbacks.head(a.id).catch(() => null);
    if (!head) return void (b.textContent = tr("Không đọc được commit"));
    DELIV.push({
      agent: a.id,
      room: a.room,
      name: a.name,
      run: a.sess.runs.at(-1).id,
      prompt: a.sess.runs.at(-1).prompt,
      ...head,
      at: Date.now(),
      reviewer: "PM",
    });
    try {
      localStorage.setItem("office.deliveries", JSON.stringify(DELIV.slice(-100)));
    } catch {}
    b.textContent = tr("Đã duyệt bàn giao {c}", { c: head.commit });
    dispatchEvent(new Event("office-delivery")); // missions and progression read again
    if (o.T_CUR) build(o.T_CUR); // the agent's desk gets its cup
  });
}

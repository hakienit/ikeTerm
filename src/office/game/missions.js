import { esc } from "../util.js";

/**
 * Missions, the company level and the clock (master plan C7–C9): missions done by real actions, rooms opened by
 * revenue.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupMissions(o) {
  Object.defineProperties(o, {
    EARN: {
      get: () => EARN,
      set: (v) => {
        EARN = v;
      },
      configurable: true,
    },
    applyLocks: { get: () => applyLocks, configurable: true },
    mapNeed: { get: () => mapNeed, configurable: true },
    showMissions: { get: () => showMissions, configurable: true },
  });
  const { $, WK, invalidate, officeEvent, tr } = o;
  // Missions complete on real actions only. The company's level follows the virtual revenue; each level opens more of
  // the company's building (master plan D2: rooms, not other maps). Without revenue data nothing is locked.
  var EARN = null;
  var LEVELS = [
    ["company", 0, "Công ty"],
    ["war", 50_000, "War Room"],
    ["floor2", 200_000, "Tầng 2"],
    ["roof", 1_000_000, "Sân thượng"],
  ];
  /** Shows the closed doors of the rooms the company has not opened yet (a map marks them with userData.lock). */
  function applyLocks() {
    let n = 0;
    o.world?.traverse((ob) => {
      if (ob.userData.lock === undefined) return;
      const shut = !!mapNeed(ob.userData.lock);
      if (ob.visible !== shut) ((ob.visible = shut), n++);
      ob.traverse((c) => c.isCSS2DObject && (c.visible = shut)); // the label renderer does not look at the parents
    });
    if (n) ((WK.dirty = true), invalidate()); // the doors are solid
  }
  /** Revenue a map or a room (`id` in LEVELS) still needs, or 0 when open. */
  function mapNeed(id) {
    const lv = LEVELS?.find(([m]) => m === id);
    return EARN && lv && EARN.total < lv[1] ? lv[1] : 0;
  }
  const MISSIONS = [
    ["Khởi đầu", "Mở agent đầu tiên", () => o.agents3d.some((i) => !i.data.helper)],
    ["Bàn giao đầu tiên", "Duyệt một bàn giao từ thẻ agent", () => o.DELIV.length > 0],
    ["Merge đầu tiên", "Một PR/MR của agent được merge", () => (EARN?.merged ?? 0) > 0],
  ];
  function showMissions(note) {
    const box = $("missionBox"),
      done = MISSIONS.filter((m) => m[2]()).length,
      cheer = (showMissions.done ?? done) < done;
    showMissions.done = done;
    if (cheer) officeEvent("cheer"); // a mission completed: the rooms celebrate
    const level = EARN ? LEVELS.filter(([, v]) => EARN.total >= v).length : 1,
      next = EARN && LEVELS.find(([, v]) => EARN.total < v);
    $("missions").textContent = tr("Nhiệm vụ {d}/{n} · Cấp {l}", { d: done, n: MISSIONS.length, l: level });
    if (note) box.hidden = false;
    if (box.hidden) return;
    box.innerHTML =
      `<h4>${tr("Nhiệm vụ")}</h4>${note ? `<p class="hint">${esc(note)}</p>` : ""}<ol>` +
      MISSIONS.map(([n, g, ok]) => `<li>${ok() ? "✓" : "○"} <b>${tr(n)}</b> · ${tr(g)}</li>`).join("") +
      `</ol><h4>${tr("Công ty cấp {l}", { l: level })}</h4><p>${
        next ? tr("Cấp sau mở {m} khi doanh thu ảo đạt {v}.", { m: tr(next[2]), v: "$" + next[1].toLocaleString("en-US") }) : tr("Đã mở mọi phòng.")
      }</p>`;
  }
}

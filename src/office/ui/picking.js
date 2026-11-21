import * as THREE from "three";
import { EN } from "../i18n.js";
import { esc, fmtK } from "../util.js";

/**
 * Picking and the card's facts: what a click in the overview lands on, the session facts and the plan prompt.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupPicking(o) {
  Object.defineProperties(o, {
    PLAN_ASK: { get: () => PLAN_ASK, configurable: true },
    hex: { get: () => hex, configurable: true },
    infoHtml: { get: () => infoHtml, configurable: true },
    isBg: { get: () => isBg, configurable: true },
    refreshSession: { get: () => refreshSession, configurable: true },
  });
  const { C, WK, ago, camera, canvas, every, onDoc, tr } = o;
  const ray = new THREE.Raycaster(),
    ptr = new THREE.Vector2();
  let downAt = null;
  canvas.addEventListener("pointerdown", (e) => (downAt = [e.clientX, e.clientY]));
  ray.layers.enable(1); // the merge pass moves a character's own meshes to layer 1: a click must still find them
  canvas.addEventListener("pointerup", (e) => {
    if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4) return;
    const r = canvas.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, WK.on ? WK.cam : camera);
    const hit = ray.intersectObjects(o.pickable, false).find((h) => h.object.userData.agent || h.object.userData.monitor || h.object.userData.free);
    if (hit?.object.userData.free) return o.openAssign(null, "", hit.object.userData.free.data.free);
    if (hit?.object.userData.monitor) return o.showMon(hit.object.userData.monitor);
    o.showMon(null);
    o.showCard(hit?.object.userData.agent ?? null);
  });
  const hex = (st) => "#" + (C[st] ?? C.idle).toString(16).padStart(6, "0");
  /** Session facts and the last turns, read by the app from the transcript (callbacks.session), cached on the agent. */
  function refreshSession(it) {
    const a = it.data;
    if (a.helper || a.loadingSess) return;
    a.loadingSess = true;
    o.callbacks.session(a.id).then(
      (sess) => {
        a.loadingSess = false;
        a.sess = sess;
        if (o.selected === it) o.refreshCard(it);
      },
      () => {
        a.loadingSess = false;
      },
    );
  }
  every(() => {
    if (o.selected && !o.selected.data.helper) refreshSession(o.selected);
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
        </dl>${planHtml(a)}${o.deliverHtml(a)}${o.runsHtml(a)}`;
  }
  /**
   * The executions of the agent (master plan C0, GDD v0.3 §5.1, §8.4): one per prompt, read from the transcript, the
   * newest first. The newest is "running" while the agent works; "Run again" sends its prompt as a new run (a new
   * attempt, the old one stays in the history).
   */
  /** The first line of a prompt that asks for a plan first; the card knows a plan waits for approval by it. */
  const PLAN_ASK = "Lập kế hoạch trước: phân tích yêu cầu, chia việc, nêu rủi ro, rồi dừng lại chờ tôi duyệt. Chưa sửa file nào.";
  /** Approve / Reject under a plan that waits: the newest run asked for a plan and the agent has stopped. */
  function planHtml(a) {
    const last = a.sess?.runs?.at(-1);
    if (![PLAN_ASK, EN[PLAN_ASK]].some((p) => last?.prompt.startsWith(p.slice(0, 40))) || a.status !== "idle" || !o.callbacks.send) return "";
    return `<div class="plan" role="group" aria-label="${tr("Kế hoạch chờ duyệt")}"><b>${tr("Kế hoạch chờ duyệt")}</b>
      <button type="button" class="chip" data-plan="ok">${tr("Duyệt kế hoạch")}</button>
      <button type="button" class="chip" data-plan="no">${tr("Lập lại")}</button></div>`;
  }
  onDoc("click", (e) => {
    const b = e.target.closest?.("[data-plan]");
    if (!b || !o.root.contains(b) || !o.selected) return;
    o.callbacks.send?.(
      o.selected.data.id,
      b.dataset.plan === "ok" ? tr("Duyệt kế hoạch. Bắt đầu làm theo kế hoạch.") : tr("Chưa duyệt kế hoạch. Lập lại: gọn hơn, nêu rõ rủi ro và cách kiểm tra."),
    );
    b.parentElement.remove();
  });
}

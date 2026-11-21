import * as THREE from "three";
import { esc } from "../util.js";

/**
 * Question pins: answer a waiting agent from a pin over its head, without opening its terminal.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupPins(o) {
  Object.defineProperties(o, {
    pins: { get: () => pins, configurable: true },
    placePins: { get: () => placePins, configurable: true },
    syncPins: { get: () => syncPins, configurable: true },
  });
  const { $, WK, camera, tr } = o;
  const asksEl = $("asks"),
    pins = new Map();
  function syncPins() {
    const want = new Set(o.agents3d.filter((it) => it.status === "waiting" && it.data.ask && o.t >= 0));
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
      el.setAttribute("aria-label", tr("{n} hỏi", { n: it.data.name }));
      el.setAttribute("aria-label", tr("{n} hỏi", { n: it.data.name }));
      el.innerHTML = `<div class="top"><button class="q" title="${tr("Mở chat")}"><b>${esc(it.data.name)}:</b> ${esc(tr(it.data.ask.q))}</button><button class="open" aria-label="${tr("Mở chat")}" title="${tr("Mở chat")}"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg></button></div><div class="btns">${o.askButtons(it.data)}<button data-chat>${tr("Chat…")}</button></div>`;
      el.querySelectorAll("[data-ans]").forEach((b) => (b.onclick = () => o.answer(it, b.dataset.ans)));
      el.querySelector("[data-chat]").onclick = el.querySelector(".q").onclick = el.querySelector(".open").onclick = () => o.showCard(it);
      asksEl.append(el);
      pins.set(it, el);
    }
  }
  const v3 = new THREE.Vector3();
  function placePins() {
    const r = o.viewSize; // cached by resize(): reading layout here would force a layout every frame, after the label writes
    for (const [it, el] of pins) {
      it.bang.getWorldPosition(v3);
      v3.y += 0.35 - (it.bang.position.y - it.bang.userData.y0); // a button that bobs is hard to click
      v3.project(WK.on ? WK.cam : camera);
      const off = v3.z > 1 || Math.abs(v3.x) > 1.05 || Math.abs(v3.y) > 1.05 || o.selected === it;
      el.style.display = off ? "none" : "";
      el.style.left = ((v3.x + 1) / 2) * r.width + "px";
      el.style.top = ((1 - v3.y) / 2) * r.height + "px";
    }
  }
}

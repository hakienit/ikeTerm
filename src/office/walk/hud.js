/**
 * Walk view: its HUD, the prompt, the toast, the checkpoint list and the minimap.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupHud(o) {
  Object.defineProperties(o, {
    walkFadeEl: { get: () => walkFadeEl, configurable: true },
    walkListEl: { get: () => walkListEl, configurable: true },
    walkMap: { get: () => walkMap, configurable: true },
    walkMapStatic: { get: () => walkMapStatic, configurable: true },
    walkPrompt: { get: () => walkPrompt, configurable: true },
    walkToastEl: { get: () => walkToastEl, configurable: true },
    walkUi: { get: () => walkUi, configurable: true },
  });
  const { C, WK, canvas, cleanups, tr, v3w, walkCheckpoints, walkToAgent, walkToCheckpoint } = o;
  // HUD of walk view: prompt, hint, minimap. Built once, shown only in walk view.
  const walkUi = document.createElement("div");
  walkUi.id = "of-walkui";
  walkUi.innerHTML = `<style>
    /* the left rail gets a panel of its own: over a bright scene (walk view, a light map) bare chips cannot be read */
    .office-root #of-hud { box-sizing: content-box; top: 8px; left: 8px; bottom: auto; max-height: calc(100% - 38px); padding: 10px; z-index: 4;
      background: color-mix(in srgb, var(--card, #16131c) 95%, transparent); border: 1px solid color-mix(in srgb, var(--text, #fff) 12%, transparent);
      border-radius: 12px; backdrop-filter: none; -webkit-backdrop-filter: none; } /* a backdrop-filter (the app's rail has one) would turn the rail into the frame of its fixed menus and clip them */
    /* a menu of the rail flies out beside it (dropFly places it): inside the rail it was clipped, and in place it made
       the rail long. The rail must not shrink its own items, or a long rail squeezes its buttons flat. */
    .office-root #of-hud { overflow-x: hidden; }
    .office-root #of-hud > * { flex-shrink: 0; }
    .office-root .dd-menu.dd-fly { position: fixed; min-width: 220px; z-index: 30; }
    .office-root #of-mappv { position: fixed; z-index: 31; width: 240px; height: 150px; object-fit: cover; border-radius: 8px; border: 1px solid var(--line, #0003); box-shadow: 0 8px 24px #0005; background: #0002; pointer-events: none; }
    #of-walkui { position: absolute; inset: 0; pointer-events: none; display: none; font: 13px/1.4 system-ui, sans-serif; color: var(--text, #eee); z-index: 3; }
    #of-walkui .plate { position: absolute; background: color-mix(in srgb, var(--card, #16131c) 86%, transparent); border: 1px solid color-mix(in srgb, var(--text, #fff) 16%, transparent); border-radius: 10px; padding: 7px 12px; }
    #of-walkui kbd { display: inline-block; min-width: 16px; padding: 0 5px; margin: 0 1px; text-align: center; font: 600 11px/18px ui-monospace, Menlo, monospace; color: #1a1512; background: #e9dfd2; border-radius: 4px; }
    #of-walkprompt { left: 50%; bottom: 17%; transform: translateX(-50%); font-size: 14px; white-space: nowrap; display: none; }
    #of-walkmapbox { right: 12px; top: 12px; padding: 6px; pointer-events: auto; cursor: pointer; }
    #of-walksens { display: flex; align-items: center; gap: 8px; margin-top: 4px; font-size: 12px; cursor: default; }
    #of-walksens input { flex: 1; min-width: 0; accent-color: var(--acc, #88f); }
    #of-walktoast { left: 50%; top: 14px; transform: translateX(-50%); display: none; white-space: nowrap; }
    #of-walklist { left: 50%; top: 22%; transform: translateX(-50%); pointer-events: auto; padding: 10px 12px; min-width: 190px; }
    #of-walklist b { display: block; margin-bottom: 6px; }
    #of-walklist button { display: block; width: 100%; text-align: left; margin: 2px 0; padding: 5px 6px; color: inherit; background: none; border: 0; border-radius: 6px; font: inherit; cursor: pointer; }
    #of-walklist button:hover, #of-walklist button:focus-visible { background: color-mix(in srgb, var(--acc, #88f) 25%, transparent); }
    #of-walkfade { position: absolute; inset: 0; background: #000; opacity: 0; transition: opacity 0.12s linear; }
    #of-walkui[data-fly="on"] #of-walkzone::after { content: " · ${tr("bay tự do")}"; color: var(--acc, #9af); }
    #of-walkui[data-q="1"] #of-walkzone::before { content: "${tr("nét giảm")} · "; opacity: 0.7; }
    #of-walkui[data-q="2"] #of-walkzone::before { content: "${tr("nét giảm, 30 fps")} · "; opacity: 0.7; }
    #of-walkmap { display: block; width: 440px; height: 106px; }
    #of-walkzone { margin-top: 3px; font-size: 12px; opacity: 0.85; }
  </style>
  <div class="plate" id="of-walkmapbox"><canvas id="of-walkmap" width="880" height="212"></canvas><div id="of-walkzone"></div>
    <label id="of-walksens">${tr("Độ nhạy chuột")} <input type="range" min="0.3" max="3" step="0.1" value="1" aria-label="${tr("Độ nhạy chuột")}"></label></div>
  <div id="of-walkfade"></div>
  <div class="plate" id="of-walkprompt"></div>
  <div class="plate" id="of-walktoast" role="status"></div>
  <div class="plate" id="of-walklist" style="display:none"></div>`;
  canvas.parentElement.append(walkUi);
  cleanups.push(() => walkUi.remove());
  const walkFadeEl = walkUi.querySelector("#of-walkfade"),
    walkToastEl = walkUi.querySelector("#of-walktoast"),
    walkListEl = walkUi.querySelector("#of-walklist"),
    walkPrompt = walkUi.querySelector("#of-walkprompt"),
    walkMapEl = walkUi.querySelector("#of-walkmap"),
    walkZone = walkUi.querySelector("#of-walkzone"),
    mapCtx = walkMapEl.getContext("2d"),
    mapBase = document.createElement("canvas");
  let mapK = 1,
    mapFrame = 0;
  /** The part of the minimap that only changes with the world: floor, solids, room names. */
  function walkMapStatic() {
    const B = WK.bounds,
      w = (mapBase.width = walkMapEl.width),
      h = (mapBase.height = walkMapEl.height),
      g = mapBase.getContext("2d");
    mapK = Math.min(w / (B.x1 - B.x0 + 1), h / (B.z1 - B.z0 + 1));
    g.fillStyle = "#1b1722";
    g.fillRect(0, 0, w, h);
    g.fillStyle = "#3a3346";
    for (const s of WK.solids)
      g.fillRect((s.x0 - B.x0 + 0.5) * mapK, (s.z0 - B.z0 + 0.5) * mapK, Math.max(1, (s.x1 - s.x0) * mapK), Math.max(1, (s.z1 - s.z0) * mapK));
    g.font = "600 17px system-ui, sans-serif";
    g.textAlign = "center";
    g.fillStyle = "#ffffffb0";
    for (const r of o.roomCenters) g.fillText(tr(r.name), (r.pos.x - B.x0 + 0.5) * mapK, (r.pos.z - B.z0 + 0.5) * mapK + 6);
    g.font = "700 13px system-ui, sans-serif";
    walkCheckpoints().forEach((c, i) => {
      const x = (c.x - B.x0 + 0.5) * mapK,
        y = (c.z - B.z0 + 0.5) * mapK - 16;
      g.fillStyle = "#ffd9a8";
      g.fillRect(x - 8, y - 8, 16, 16);
      g.fillStyle = "#14110f";
      g.fillText(String(i + 1), x, y + 5);
    });
  }
  walkUi.querySelector("#of-walkmapbox").addEventListener("click", (e) => {
    if (e.target.closest("#of-walksens")) return; // the sensitivity slider under the map is not a teleport
    // A click on the minimap teleports next to the nearest agent or checkpoint, whichever is closer to the click.
    const r = walkMapEl.getBoundingClientRect(),
      B = WK.bounds,
      x = (((e.clientX - r.left) / r.width) * walkMapEl.width) / mapK + B.x0 - 0.5,
      z = (((e.clientY - r.top) / r.height) * walkMapEl.height) / mapK + B.z0 - 0.5;
    let best = 6,
      go = null;
    for (const it of o.agents3d) {
      it.ch.g.getWorldPosition(v3w);
      const d = Math.hypot(v3w.x - x, v3w.z - z);
      if (d < best) {
        best = d;
        go = () => walkToAgent(it);
      }
    }
    walkCheckpoints().forEach((c, i) => {
      const d = Math.hypot(c.x - x, c.z - z);
      if (d < best) {
        best = d;
        go = () => walkToCheckpoint(i);
      }
    });
    go?.();
  });
  function walkMap() {
    if (walkUi.dataset.map === "off" || mapFrame++ % 2) return;
    const B = WK.bounds,
      X = (x) => (x - B.x0 + 0.5) * mapK,
      Z = (z) => (z - B.z0 + 0.5) * mapK,
      g = mapCtx;
    g.drawImage(mapBase, 0, 0);
    for (const it of o.agents3d) {
      it.ch.g.getWorldPosition(v3w);
      g.fillStyle = "#" + (C[it.status] ?? C.idle).toString(16).padStart(6, "0");
      g.beginPath();
      g.arc(X(v3w.x), Z(v3w.z), it.ch.g.scale.x < 1 ? 4 : 6.5, 0, 7);
      g.fill();
    }
    const me = WK.fly ? WK.flyPos : WK.pos;
    g.save();
    g.translate(X(me.x), Z(me.z));
    g.rotate(-WK.camYaw);
    g.fillStyle = "#ffffff26";
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, 46, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5);
    g.fill();
    g.restore();
    g.save();
    g.translate(X(me.x), Z(me.z));
    g.rotate(WK.fly ? -WK.camYaw : Math.PI - WK.yaw);
    g.fillStyle = "#fff";
    g.strokeStyle = "#000";
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, -11);
    g.lineTo(7, 8);
    g.lineTo(0, 4);
    g.lineTo(-7, 8);
    g.closePath();
    g.fill();
    g.stroke();
    g.restore();
    let zone = "Lối đi";
    for (const zn of WK.zones)
      if (me.x >= zn.x0 && me.x <= zn.x1 && me.z >= zn.z0 && me.z <= zn.z1 && (zn.y === undefined || Math.abs((WK.fly ? me.y : WK.y) - zn.y) < 2)) {
        zone = zn.name;
        break;
      }
    WK.zone = zone;
    if (walkZone.textContent !== tr(zone)) {
      walkZone.textContent = tr(zone);
      o.walkHint(zone);
    }
  }
}

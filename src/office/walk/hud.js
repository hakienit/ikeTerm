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
    .office-root .dd-menu.dd-fly { position: fixed; min-width: 220px; z-index: 30; }
    .office-root #of-mappv { position: fixed; z-index: 31; width: 240px; height: 150px; object-fit: cover; border-radius: 8px; border: 1px solid var(--line, #0003); box-shadow: 0 8px 24px #0005; background: #0002; pointer-events: none; }
    #of-walkui { position: absolute; inset: 0; pointer-events: none; display: none; font: 13px/1.4 system-ui, sans-serif; color: var(--text, #eee); z-index: 3; }
    #of-walkui .plate { position: absolute; background: color-mix(in srgb, var(--card, #16131c) 86%, transparent); border: 1px solid color-mix(in srgb, var(--text, #fff) 16%, transparent); border-radius: 10px; padding: 7px 12px; }
    #of-walkui kbd { display: inline-block; min-width: 16px; padding: 0 5px; margin: 0 1px; text-align: center; font: 600 11px/18px ui-monospace, Menlo, monospace; color: #1a1512; background: #e9dfd2; border-radius: 4px; }
    #of-walkprompt { left: 50%; bottom: 17%; transform: translateX(-50%); font-size: 14px; white-space: nowrap; display: none; }
    #of-walkmapbox { right: 16px; top: 12px; pointer-events: auto; cursor: pointer; }
    #of-walksens { display: flex; align-items: center; gap: 8px; margin-top: 4px; font-size: 12px; cursor: default; }
    #of-walksens input { flex: 1; min-width: 0; accent-color: var(--acc, #88f); }
    #of-walktoast { left: 50%; top: 52px; transform: translateX(-50%); display: none; white-space: nowrap; }
    #of-walklist { left: 50%; top: 22%; transform: translateX(-50%); pointer-events: auto; padding: 10px 12px; min-width: 190px; }
    #of-walklist b { display: block; margin-bottom: 6px; }
    #of-walklist button { display: block; width: 100%; text-align: left; margin: 2px 0; padding: 5px 6px; color: inherit; background: none; border: 0; border-radius: 6px; font: inherit; cursor: pointer; }
    #of-walklist button:hover, #of-walklist button:focus-visible { background: color-mix(in srgb, var(--acc, #88f) 25%, transparent); }
    #of-walkfade { position: absolute; inset: 0; background: #000; opacity: 0; transition: opacity 0.12s linear; }
    #of-walkui[data-fly="on"] #of-walkzone::after { content: " · ${tr("bay tự do")}"; color: var(--acc, #9af); }
    #of-walkui[data-q="1"] #of-walkzone::before { content: "${tr("nét giảm")} · "; opacity: 0.7; }
    #of-walkui[data-q="2"] #of-walkzone::before { content: "${tr("nét giảm, 30 fps")} · "; opacity: 0.7; }
    #of-walkmapbox { position: absolute; display: flex; flex-direction: column; align-items: center; gap: 6px; width: 168px; }
    #of-walkmapbox .disc { position: relative; width: 168px; height: 168px; }
    #of-walkmap { display: block; width: 168px; height: 168px; border-radius: 50%; border: 2px solid color-mix(in srgb, var(--text, #fff) 22%, transparent); box-shadow: 0 4px 18px #0006; }
    #of-walknorth { position: absolute; left: 50%; top: 50%; width: 18px; height: 18px; margin: -9px; border-radius: 50%; background: #e5484d; color: #fff; font: 700 10px/18px system-ui, sans-serif; text-align: center; pointer-events: none; }
    #of-walkzone { padding: 1px 10px; border-radius: 999px; font-size: 12px; background: color-mix(in srgb, var(--card, #16131c) 86%, transparent); border: 1px solid color-mix(in srgb, var(--text, #fff) 16%, transparent); }
    #of-walksens { width: 168px; }
  </style>
  <div id="of-walkmapbox"><div class="disc"><canvas id="of-walkmap" width="336" height="336"></canvas><span id="of-walknorth" aria-hidden="true">N</span></div><div id="of-walkzone"></div>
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
    walkNorth = walkUi.querySelector("#of-walknorth"),
    mapCtx = walkMapEl.getContext("2d"),
    mapBase = document.createElement("canvas");
  // The minimap (master plan H1): round, the player in the middle facing up, the map turning with the camera, N on the
  // rim. The floor and the solids are drawn once into `mapBase` at MAP_K pixels a metre; each frame turns and clips it.
  const MAP_K = 7,
    MAP_R = walkMapEl.width / 2;
  let mapFrame = 0,
    mapB = null;
  /** The part of the minimap that only changes with the world: floor and solids. */
  function walkMapStatic() {
    const B = (mapB = WK.homeBounds ?? WK.bounds),
      w = (mapBase.width = Math.ceil((B.x1 - B.x0 + 1) * MAP_K)),
      h = (mapBase.height = Math.ceil((B.z1 - B.z0 + 1) * MAP_K)),
      g = mapBase.getContext("2d");
    g.fillStyle = "#3a3646";
    g.fillRect(0, 0, w, h);
    g.fillStyle = "#77708a";
    for (const s of WK.solids)
      g.fillRect((s.x0 - B.x0 + 0.5) * MAP_K, (s.z0 - B.z0 + 0.5) * MAP_K, Math.max(1, (s.x1 - s.x0) * MAP_K), Math.max(1, (s.z1 - s.z0) * MAP_K));
  }
  /** World (x, z) to the minimap's canvas pixels for the player at `me` and the camera's heading, and back. */
  const toMap = (x, z, me) => {
    const dx = (x - me.x) * MAP_K,
      dz = (z - me.z) * MAP_K,
      c = Math.cos(WK.camYaw),
      sn = Math.sin(WK.camYaw);
    return [MAP_R + dx * c - dz * sn, MAP_R + dx * sn + dz * c];
  };
  const fromMap = (px, py, me) => {
    const dx = px - MAP_R,
      dz = py - MAP_R,
      c = Math.cos(WK.camYaw),
      sn = Math.sin(WK.camYaw);
    return [me.x + (dx * c + dz * sn) / MAP_K, me.z + (-dx * sn + dz * c) / MAP_K];
  };
  walkUi.querySelector("#of-walkmapbox").addEventListener("click", (e) => {
    if (e.target.closest("#of-walksens")) return; // the sensitivity slider under the map is not a teleport
    // A click on the minimap goes next to the nearest agent or checkpoint, whichever is closer to the click.
    const r = walkMapEl.getBoundingClientRect(),
      me = WK.fly ? WK.flyPos : WK.pos,
      [x, z] = fromMap(((e.clientX - r.left) / r.width) * walkMapEl.width, ((e.clientY - r.top) / r.height) * walkMapEl.height, me);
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
    if (walkUi.dataset.map === "off" || mapFrame++ % 2 || !mapB) return;
    const g = mapCtx,
      me = WK.fly ? WK.flyPos : WK.pos;
    g.clearRect(0, 0, walkMapEl.width, walkMapEl.height);
    g.save();
    g.beginPath();
    g.arc(MAP_R, MAP_R, MAP_R - 2, 0, 7);
    g.clip();
    g.fillStyle = "#16141b";
    g.fill();
    // the map turned so that the camera's heading points up
    g.save();
    g.translate(MAP_R, MAP_R);
    g.rotate(WK.camYaw);
    g.translate(-(me.x - mapB.x0 + 0.5) * MAP_K, -(me.z - mapB.z0 + 0.5) * MAP_K);
    g.drawImage(mapBase, 0, 0);
    g.restore();
    o.cityMap?.(g, toMap, me, MAP_R, MAP_K); // the city's buildings round the player (city.js)
    for (const it of o.agents3d) {
      it.ch.g.getWorldPosition(v3w);
      const [px, py] = toMap(v3w.x, v3w.z, me);
      g.fillStyle = "#" + (C[it.status] ?? C.idle).toString(16).padStart(6, "0");
      g.beginPath();
      g.arc(px, py, it.ch.g.scale.x < 1 ? 5 : 8, 0, 7);
      g.fill();
    }
    for (const n of o.npcs ?? []) {
      const [px, py] = toMap(n.p.root.position.x, n.p.root.position.z, me);
      g.fillStyle = "#c8c4bb";
      g.beginPath();
      g.arc(px, py, 4, 0, 7);
      g.fill();
    }
    // names and checkpoints stay upright
    g.textAlign = "center";
    g.font = "600 20px system-ui, sans-serif";
    g.fillStyle = "#ffffffa8";
    for (const r of o.roomCenters) {
      const [px, py] = toMap(r.pos.x, r.pos.z, me);
      g.fillText(tr(r.name), px, py + 6);
    }
    g.font = "700 15px system-ui, sans-serif";
    walkCheckpoints().forEach((c, i) => {
      const [px, py] = toMap(c.x, c.z, me);
      g.fillStyle = "#ffd9a8";
      g.fillRect(px - 10, py - 30, 20, 20);
      g.fillStyle = "#14110f";
      g.fillText(String(i + 1), px, py - 14);
    });
    // the view cone and the player's arrow, in the middle, pointing up (the body may face elsewhere)
    g.translate(MAP_R, MAP_R);
    const cone = g.createRadialGradient(0, 0, 0, 0, 0, MAP_R * 0.75);
    cone.addColorStop(0, "#ffd9a855");
    cone.addColorStop(1, "#ffd9a800");
    g.fillStyle = cone;
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, MAP_R * 0.75, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5);
    g.fill();
    g.rotate(WK.fly ? 0 : Math.PI - WK.yaw + WK.camYaw);
    g.fillStyle = "#ffd9a8";
    g.strokeStyle = "#14110f";
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(0, -16);
    g.lineTo(11, 12);
    g.lineTo(0, 6);
    g.lineTo(-11, 12);
    g.closePath();
    g.stroke();
    g.fill();
    g.restore();
    // north (-z) rides the rim
    const r = MAP_R - 16;
    walkNorth.style.transform = `translate(${(Math.sin(WK.camYaw) * r * walkMapEl.clientWidth) / walkMapEl.width}px, ${(-Math.cos(WK.camYaw) * r * walkMapEl.clientWidth) / walkMapEl.width}px)`;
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

import * as THREE from "three";
import { esc, store } from "../util.js";

/**
 * Walk view: talking to the nearest agent, the map's spots (E), checkpoints and going to them.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupTalk(o) {
  Object.defineProperties(o, {
    walkCheckpoints: { get: () => walkCheckpoints, configurable: true },
    walkGo: { get: () => walkGo, configurable: true },
    walkList: { get: () => walkList, configurable: true },
    walkNear: { get: () => walkNear, configurable: true },
    walkNearestCheckpoint: { get: () => walkNearestCheckpoint, configurable: true },
    walkNext: { get: () => walkNext, configurable: true },
    walkTalk: { get: () => walkTalk, configurable: true },
    walkToast: { get: () => walkToast, configurable: true },
    walkHint: { get: () => walkHint, configurable: true },
    walkToAgent: { get: () => walkToAgent, configurable: true },
    walkToCheckpoint: { get: () => walkToCheckpoint, configurable: true },
  });
  const { $, REACH, WK, later, tr, v3w, walkFree, walkLevelUnder, walkWake } = o;
  // Talking: the nearest agent or monitor within reach, opened with E through the cards the overview already has.
  function walkNear() {
    const me = WK.fly ? WK.flyPos : WK.pos;
    let best = WK.fly ? REACH * 2 : REACH, // from the air the reach is wider
      hit = null;
    for (const ob of o.pickable) {
      const d = ob.userData.agent ?? ob.userData.monitor ?? ob.userData.free ?? ob.userData.spot;
      if (!d || (ob.userData.spot && !ob.visible)) continue;
      ob.getWorldPosition(v3w);
      if (!WK.fly && Math.abs(v3w.y - 1 - WK.y) > 1.8) continue; // someone on another floor: go up the stairs first
      const dist = Math.hypot(v3w.x - me.x, v3w.z - me.z);
      if (dist < best) {
        best = dist;
        hit = ob;
      }
    }
    WK.near = hit;
    const open = o.selected || o.monOpen;
    // a scooter (walk/ride.js): riding, E gets off; on foot in the street with nothing nearer, E gets on one in reach
    const bike = WK.ride ? null : !hit && o.rideNear?.();
    WK.nearBike = bike || null;
    if ((WK.ride || bike) && !open) {
      const txt = WK.ride ? `<kbd>F</kbd> ${tr("Xuống xe")} · ${WK.rideKmh ?? 0} km/h` : `<kbd>F</kbd> ${tr("Lái xe máy")}`;
      o.walkPrompt.style.display = "block";
      if (o.walkPrompt.dataset.for !== txt) ((o.walkPrompt.dataset.for = txt), (o.walkPrompt.innerHTML = txt));
      return;
    }
    // a seat in reach and nothing nearer to talk to: F sits (walk/pose.js); seated, F stands
    const seat = !hit && !open && !WK.pose ? o.seatNear?.() : null;
    WK.nearSeat = seat || null;
    if (!hit && !open && (WK.pose?.kind === "sit" || seat)) {
      const txt = `<kbd>F</kbd> ${tr(WK.pose ? "Đứng dậy" : "Ngồi xuống")}`;
      o.walkPrompt.style.display = "block";
      if (o.walkPrompt.dataset.for !== txt) ((o.walkPrompt.dataset.for = txt), (o.walkPrompt.innerHTML = txt));
      return;
    }
    o.walkPrompt.style.display = hit && !open ? "block" : "none";
    if (hit && !open) {
      const a = hit.userData.agent,
        f = hit.userData.free,
        sp = hit.userData.spot,
        name = sp ? sp.name : f ? f.data.free : a ? (a.data?.name ?? "") : (hit.userData.monitor.data?.name ?? hit.userData.monitor.name ?? "monitor");
      if (sp) {
        if (o.walkPrompt.dataset.for !== name) ((o.walkPrompt.dataset.for = name), (o.walkPrompt.innerHTML = `<kbd>F</kbd> ${esc(tr(name))}`));
      } else if (o.walkPrompt.dataset.for !== name) {
        o.walkPrompt.dataset.for = name;
        const wtName = f && o.projects.find((p) => p.name === name.split("|")[0])?.worktrees[+name.split("|")[1]]?.name;
        o.walkPrompt.innerHTML = `<kbd>F</kbd> ${tr(f ? "Giao việc ở" : a ? "Nói chuyện với" : "Xem")} <b>${esc(f ? (wtName ?? "") : name)}</b>`;
      }
    }
    if (o.selected?.ch?.g && !o.selected.inYard) {
      o.selected.ch.g.getWorldPosition(v3w);
      if (Math.hypot(v3w.x - me.x, v3w.z - me.z) > (WK.fly ? REACH * 2 : REACH) + 2.5) o.showCard(null); // walked away
    }
  }
  /** What a map's spot does (kit.spot): the CEO's computer opens the missions and the company level, the war room's
   * board and the clients' building the org chart (every department's state and its client), the meeting table starts a
   * meeting now, the furniture store the shop, the player's workstation the real terminal. */
  function spotAct(act) {
    if (act === "ceo") $("missions").click();
    else if (act === "war" || act === "client")
      $("org").click(); // the clients' building: each department's client and satisfaction
    else if (act === "shop") $("shop").click();
    else if (act === "meet") o.officeEvent("standup");
    else if (act === "work") o.callbacks.quick?.("terminal"); // the player's workstation: the real terminal (G4)
    else if (act === "music")
      o.musicWall(); // the cafeteria's music wall: the player on it, the camera before it (H3)
    else if (act === "partners") $("env").click(); // the technology partners: the real MCP servers and tools (G7)
  }
  function walkTalk() {
    if (o.selected || o.monOpen) {
      o.showCard(null);
      o.showMon(null);
      return;
    }
    if (WK.ride) return void o.rideOff();
    if (WK.pose) return void o.poseStand(); // seated or squatting: up
    if (o.carrying) return o.decorDrop(); // a decoration in hand goes down where it is (G5)
    if (!WK.near && WK.nearBike) return void o.rideOn(WK.nearBike);
    if (!WK.near && WK.nearSeat) return void o.poseToggle(WK.nearSeat);
    const ob = WK.near;
    if (!ob) return;
    if (ob.userData.spot?.act === "decor") return o.decorPick(ob);
    o.lockPointer(false);
    if (ob.userData.spot) spotAct(ob.userData.spot.act);
    else if (ob.userData.free) o.openAssign(null, "", ob.userData.free.data.free);
    else if (ob.userData.monitor) o.showMon(ob.userData.monitor);
    else o.showCard(ob.userData.agent);
  }

  /** The map's checkpoints: the PM room first, then every room the overview already lists. */
  function walkCheckpoints() {
    WK.pmRoom.updateMatrixWorld(true);
    const pm = WK.pmRoom.localToWorld((WK.pmSpawn ?? new THREE.Vector3(0.1, 0, 1.35)).clone());
    // each on the floor under its room's centre (a room on a deck is reached upstairs)
    return [
      { name: tr("Phòng CEO"), x: pm.x, z: pm.z, y: walkLevelUnder(pm.x, pm.z, pm.y) }, // the player's own room
      ...o.roomCenters
        .filter((r) => !r.lock || !o.mapNeed(r.lock)) // a room the company has not opened is no checkpoint
        .map((r) => ({ name: tr(r.name), x: r.pos.x, z: r.pos.z, y: walkLevelUnder(r.pos.x, r.pos.z, r.pos.y - 0.6) })),
    ];
  }
  function walkNearestCheckpoint(x, z) {
    let best = null,
      bd = 1e9;
    for (const c of walkCheckpoints()) {
      const d = Math.hypot(c.x - x, c.z - z);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return walkFree(best.x, best.z, best.y) ?? best;
  }
  /** Teleports the player to (x, z), facing `look` when given. A short fade, or a cut with reduced motion. Ends free fly. */
  function walkGo(x, z, look, y = 0) {
    const land = () => {
      WK.fly = false;
      o.walkUi.dataset.fly = "";
      WK.pos.set(x, 0, z);
      WK.y = y;
      WK.vel.set(0, 0, 0);
      if (look) {
        WK.yaw = Math.atan2(look.x - x, look.z - z);
        WK.camYaw = Math.atan2(-(look.x - x), -(look.z - z));
      }
      WK.pitch = Math.max(-0.35, Math.min(1.2, WK.pitch)); // back inside the walking range after a flight
      WK.cur = WK.dist;
      o.walkFadeEl.style.opacity = 0;
      walkWake(600);
    };
    if (o.reduced) return land();
    o.walkFadeEl.style.opacity = 1;
    later(land, 130);
  }
  function walkToCheckpoint(i) {
    const c = walkCheckpoints()[i];
    if (!c) return;
    // a checkpoint on a deck (the loft's Monitor mezzanine, a floor of a tower) is reached upstairs
    const to = walkFree(c.x, c.z, c.y) ?? (c.y ? null : c);
    if (to) walkGo(to.x, to.z, null, c.y);
    else {
      const g = walkFree(c.x, c.z) ?? c;
      walkGo(g.x, g.z);
    }
    walkList(false);
  }
  /** Next to an agent, facing it. */
  function walkToAgent(it) {
    it.ch.g.getWorldPosition(v3w);
    const a = { x: v3w.x, z: v3w.z },
      y = walkLevelUnder(a.x, a.z, v3w.y + 0.5),
      to = walkFree(a.x + 1.5, a.z + 0.4, y) ?? walkFree(a.x, a.z + 1.8, y) ?? walkFree(a.x, a.z) ?? { ...a, y: 0 };
    walkGo(to.x, to.z, a, to.y);
  }
  /** The next agent that needs the user (waiting or stuck), in the order the scene lists them. */
  function walkNext() {
    const need = o.agents3d.filter((it) => !it.data.helper && (it.status === "waiting" || it.status === "stuck"));
    if (!need.length) return walkToast(tr("Không có agent nào đang chờ bạn"));
    WK.next = (WK.next + 1) % need.length;
    walkToAgent(need[WK.next]);
    walkToast(`${need[WK.next].data.name} · ${WK.next + 1}/${need.length}`);
  }
  function walkToast(text, ms = 1800) {
    o.walkToastEl.textContent = text;
    o.walkToastEl.style.display = "block";
    clearTimeout(o.walkToastEl._t);
    o.walkToastEl._t = setTimeout(() => (o.walkToastEl.style.display = "none"), ms);
  }
  function walkList(on = o.walkListEl.style.display === "none") {
    o.walkListEl.style.display = on ? "block" : "none";
    if (!on) return;
    o.lockPointer(false);
    o.walkListEl.innerHTML =
      "<b>Checkpoint</b>" +
      walkCheckpoints()
        .map((c, i) => `<button data-i="${i}"><kbd>${i + 1}</kbd> ${esc(c.name)}</button>`)
        .join("");
    o.walkListEl.querySelectorAll("button").forEach((b) => (b.onclick = () => walkToCheckpoint(+b.dataset.i)));
  }
  // Contextual discovery (GDD v0.6 §3, master plan G6): no tutorial; the first time the player walks into an area, one
  // line says what it is for. Kept in localStorage "office.seen", so each area explains itself once.
  const HINTS = {
    "Phòng CEO": "Phòng CEO: máy tính CEO mở nhiệm vụ và cấp công ty; máy trạm mở Terminal thật.",
    "War Room": "War Room: bảng trạng thái của mọi phòng ban.",
    "Phòng họp": "Phòng họp: E ở bàn để họp ngay với các agent đang rảnh.",
    Sảnh: "Sảnh: lễ tân, cúp bàn giao, cửa ra phố.",
    "Khu phố": "Khu phố: cửa hàng nội thất, công viên công nghệ (đối tác) và tòa khách hàng.",
  };
  const seen = () => {
    try {
      return JSON.parse(store("office.seen") ?? "[]");
    } catch {
      return [];
    }
  };
  /** `zone` (a WK.zones name) was just entered; a department is any project's room. */
  function walkHint(zone, force) {
    const dept = !HINTS[zone] && o.projects.some((p) => p.name === zone),
      key = dept ? "dept" : zone,
      text = dept ? tr("Phòng ban {x}: agent của dự án. E với một người để nói chuyện, ở bàn trống để giao việc.", { x: zone }) : HINTS[zone] && tr(HINTS[zone]);
    const s = seen();
    if (!text || (s.includes(key) && !force)) return;
    store("office.seen", JSON.stringify([...new Set([...s, key])]));
    walkToast(force ?? text, 4000);
  }
}

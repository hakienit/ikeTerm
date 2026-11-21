import * as THREE from "three";
import { esc } from "../util.js";

/**
 * The Monitor room: one watcher per monitor, a video wall of recent events, its courier.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupMonitorRoom(o) {
  Object.defineProperties(o, {
    addAgent: { get: () => addAgent, configurable: true },
    buildStation: { get: () => buildStation, configurable: true },
    carrier: { get: () => carrier, configurable: true },
    drawWall: { get: () => drawWall, configurable: true },
    monOpen: {
      get: () => monOpen,
      set: (v) => {
        monOpen = v;
      },
      configurable: true,
    },
    monitorEvent: { get: () => monitorEvent, configurable: true },
    setLamp: { get: () => setLamp, configurable: true },
    showMon: { get: () => showMon, configurable: true },
    stationSize: { get: () => stationSize, configurable: true },
    syncHelpers: { get: () => syncHelpers, configurable: true },
  });
  const { $, SHARED, WK, bubble, label, later, monFeed, record, spriteLabel, stale, tr } = o;
  const TOOL_C = { Jira: 0x2684ff, GitLab: 0xfc6d26, GitHub: 0xc9d1d9, Sentry: 0xa78bfa, Lịch: 0xb48aff, Shell: 0x3ecf8e, ikeTerm: 0x5ad1e6 };
  const MON_C = { ok: 0x3ecf8e, firing: 0xf5a524, error: 0xff4d6d, paused: 0x8a7a95 };
  const MON_LABEL = { ok: "đang chạy", firing: "có sự kiện", error: "lỗi", paused: "tạm dừng" };
  const toolHex = (tool) => "#" + (TOOL_C[tool] ?? 0xffffff).toString(16).padStart(6, "0");
  let wallCanvas = null,
    wallTexture = null;
  function stationSize() {
    const per = 3,
      rows = Math.max(1, Math.ceil(o.monitors.length / per));
    return { per, SW: per * 4.6 + 1.6, SD: rows * 4.4 + 5.4 };
  }
  function buildStation(T, x0, { per, SW, SD }) {
    o.watchers = [];
    const R = new THREE.Group();
    R.position.set(x0 + SW / 2, WK.lay.stationY ?? 0, WK.lay.stationZ ?? -SD / 2);
    o.world.add(R);
    o.roomCenters.push({ name: "Phòng Monitor", pos: R.position.clone().add(new THREE.Vector3(0, 0.6, 0)), zoom: Math.min(1.5, 30 / Math.max(SW, SD)) });
    WK.zones.push({
      name: "Phòng Monitor",
      x0: R.position.x - SW / 2,
      z0: R.position.z - SD / 2,
      x1: R.position.x + SW / 2,
      z1: R.position.z + SD / 2,
      y: WK.lay.stationY,
    });
    const acc = new THREE.Color(T.ui["--acc"]).getHex();
    R.add(o.M(o.G.box, WK.lay.stationFloor?.(SW, SD) ?? o.realMat("floor", SW, SD), [0, -0.09, 0], [SW, 0.2, SD])); // its top 1 cm over the floor it stands on: level tops flickered
    if (!WK.lay.open) R.add(o.M(o.G.box, o.toon(T.wall[0]), [0, 1.8, -SD / 2], [SW, 3.8, 0.25]));
    if (!WK.lay.open) R.add(o.M(o.G.box, o.toon(T.wall[0]), [SW / 2, 0.45, 0], [0.25, 0.9, SD]));
    if (!WK.lay.open) R.add(o.M(o.G.box, o.toon(T.trim), [0, 3.75, -SD / 2 + 0.05], [SW, 0.12, 0.35]));
    // video wall: recent events from every monitor
    wallCanvas = document.createElement("canvas");
    wallCanvas.width = 1024;
    wallCanvas.height = 400;
    wallTexture = new THREE.CanvasTexture(wallCanvas);
    wallTexture.colorSpace = THREE.SRGBColorSpace;
    const ww = Math.min(SW - 2.4, 7.4),
      wh = (ww * 400) / 1024; // stays inside the 3.8 high wall
    R.add(o.M(o.G.box, o.toon(0x15151c), [0, 2.15, -SD / 2 + 0.16], [ww + 0.25, wh + 0.25, 0.08], [0, 0, 0], 0.03));
    const scr = new THREE.Mesh(o.G.plane, new THREE.MeshBasicMaterial({ map: wallTexture, toneMapped: false }));
    scr.scale.set(ww, wh, 1);
    scr.position.set(0, 2.15, -SD / 2 + 0.21);
    R.add(scr);
    const pl = new THREE.PointLight(acc, 10, Math.max(SW, SD), 1.4);
    pl.position.set(0, 3, 0);
    R.add(pl);
    o.lights.push(pl);
    const rl = label(tr("Phòng Monitor"), {
      kind: "room",
      color: T.ui["--gold"],
      size: 0.7,
      plate: T.ui["--card"] + "dd",
      edge: T.ui["--gold"] + "88",
      font: `800 44px "${o.FONT}", sans-serif`,
    });
    rl.position.set(0, 4.5, -SD / 2);
    R.add(rl);
    // server racks by the side wall
    for (const rz of WK.lay.rackZ?.(SD) ?? [-SD / 2 + 1.2, -SD / 2 + 2.2]) {
      const rk = new THREE.Group();
      rk.position.set(SW / 2 - 0.6, 0, rz);
      R.add(rk);
      rk.add(o.M(o.G.box, o.toon(0x1b1d24), [0, 1.0, 0], [0.7, 2.0, 0.8], [0, 0, 0], 0.03));
      for (let k = 0; k < 8; k++)
        rk.add(o.M(o.G.box, o.glow([0x3ecf8e, 0x4fc3f7, 0xf5a524][k % 3]), [-0.36, 0.3 + k * 0.22, -0.2 + (k % 3) * 0.12], [0.01, 0.05, 0.08]));
    }
    o.monitors.forEach((m, i) => addWatcher(T, m, R, ((i % per) - (per - 1) / 2) * 4.6, -SD / 2 + 3.4 + Math.floor(i / per) * 4.4));
    for (const px of [-SW / 2 + 0.7, SW / 2 - 0.7]) {
      const pt = o.realPlant();
      pt.position.set(px, 0, SD / 2 - 0.7);
      R.add(pt);
    }
    o.mcourier = o.makeCourier(T, R, -SW / 2 + 1.4, SD / 2 - 1.0, { name: "Nô lệ", plate: "rgba(79,195,247,.95)" });
    drawWall();
  }
  function addWatcher(T, m, R, x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    R.add(g);
    const it = { data: { name: m.name, helper: false, monitor: true, mon: m }, group: g, hud: new THREE.Group(), k: 1 };
    g.add(it.hud);
    it.lamp = new THREE.Mesh(o.G.sph, new THREE.MeshBasicMaterial({ color: MON_C[m.state] ?? MON_C.ok }));
    it.lamp.position.set(1.15, 1.25, 0.8);
    it.lamp.scale.setScalar(0.14);
    g.add(it.lamp);
    it.ch = carrier(1.15);
    g.add(it.ch.g);
    const nl = label(`${m.tool} · ${m.name}`, { kind: "staff", size: 0.3, color: T.ui["--text"], plate: T.ui["--card"] + "e6", edge: toolHex(m.tool) });
    nl.position.set(0, 2.1, 0);
    it.hud.add(nl);
    it.sub = label(`${m.project} → ${m.targetName}`, {
      kind: "helper",
      size: 0.22,
      color: T.ui["--text"],
      plate: T.ui["--card"] + "cc",
      edge: toolHex(m.tool) + "88",
    });
    it.sub.position.set(0, 0.25, 1.45);
    it.hud.add(it.sub);
    nl.element.onclick = () => showMon(it);
    nl.element.title = tr("Mở monitor");
    it.ch.g.traverse((ob) => {
      if (ob.isMesh) {
        ob.userData.monitor = it;
        o.pickable.push(ob);
      }
    });
    it.lamp.userData.monitor = it;
    o.pickable.push(it.lamp);
    o.watchers.push(it);
  }
  function setLamp(w) {
    w.lamp.material.color.setHex(MON_C[w.firingUntil > o.now() ? "firing" : w.data.mon.state] ?? MON_C.ok);
    o.invalidate();
  }
  function drawWall() {
    if (!wallCanvas) return;
    const g = wallCanvas.getContext("2d"),
      W = 1024,
      H = 400;
    g.fillStyle = "#0b0f1a";
    g.fillRect(0, 0, W, H);
    g.font = `700 30px "${o.FONT}", sans-serif`;
    if (!o.monitors.length) {
      g.fillStyle = "#8d9ab8";
      g.fillText(tr("Chưa có monitor"), 28, 48);
    } else {
      const on = o.monitors.filter((m) => m.state !== "paused").length,
        err = o.monitors.filter((m) => m.state === "error").length;
      g.fillStyle = "#7cf0b9";
      g.fillText(tr("● {n} monitor đang chạy", { n: on }), 28, 48);
      if (err) {
        g.fillStyle = "#ff6b86";
        g.fillText(tr("▲ {n} lỗi", { n: err }), 520, 48);
      }
    }
    g.fillStyle = "#2a3350";
    g.fillRect(28, 66, W - 56, 2);
    monFeed.slice(0, 6).forEach((e, i) => {
      const y = 112 + i * 48;
      g.fillStyle = toolHex(e.tool);
      g.fillRect(28, y - 28, 8, 36);
      g.fillStyle = "#8d9ab8";
      g.font = "500 22px ui-monospace, Menlo, monospace";
      g.fillText(e.time, 50, y);
      g.fillStyle = i === 0 ? "#ffffff" : "#c9d3ea";
      g.font = `${i === 0 ? 700 : 500} 26px "${o.FONT}", sans-serif`;
      const txt = `${e.tool} · ${e.text}`;
      g.fillText(txt.length > 56 ? txt.slice(0, 55) + "…" : txt, 140, y);
    });
    if (wallTexture) wallTexture.needsUpdate = true;
    o.invalidate();
  }
  const hhmm = () => new Date().toTimeString().slice(0, 5);
  /** One event: the watcher calls it out, the wall and the card log show it; on auto-send the Monitor room's courier (Nô lệ) carries it to the target. `quiet` (history at mount) skips the call-out and the trip. */
  function monitorEvent(e, quiet = false) {
    const w = o.watchers.find((x) => x.data.mon.id === e.monitorId),
      m = o.monitors.find((x) => x.id === e.monitorId);
    if (!m) return;
    const time = e.time ?? hhmm();
    monFeed.unshift({ time, tool: m.tool, text: e.text });
    if (monFeed.length > 8) monFeed.length = 8;
    m.log = [{ time, text: e.text }, ...(m.log ?? [])].slice(0, 5);
    drawWall();
    if (w && monOpen === w) showMon(w);
    if (quiet || !w) return;
    w.firingUntil = o.now() + 5;
    setLamp(w);
    later(() => setLamp(w), 5100);
    o.talk(w, "🔔 " + (e.text.length > 40 ? e.text.slice(0, 39) + "…" : e.text), 2600);
    o.sfx("pop");
    const target = e.targetId && o.agents3d.find((x) => x.data.id === e.targetId && !x.data.helper);
    if (target && m.deliver === "auto") o.courierJob(w, target, "📨 " + (e.text.length > 28 ? e.text.slice(0, 27) + "…" : e.text), tr("Đã nhận"), o.mcourier);
  }
  let monOpen = null;
  function showMon(w) {
    const el = $("monCard");
    monOpen = w;
    if (!w) {
      el.classList.remove("open");
      return;
    }
    o.showCard(null);
    const m = w.data.mon,
      col = "#" + (MON_C[m.state] ?? MON_C.ok).toString(16).padStart(6, "0");
    el.innerHTML = `<h3>${esc(m.name)} <span class="pill" style="color:${col}">${tr(MON_LABEL[m.state] ?? m.state)}</span><button type="button" class="x" aria-label="${tr("Đóng")}">✕</button></h3>
      <div class="mut">${esc(m.project)} · ${esc(m.kind)} · ${esc(m.tool)}</div>
      ${m.error ? `<p class="err">${esc(m.error)}</p>` : ""}
      <dl><dt>${tr("Params")}</dt><dd><code>${esc(m.params)}</code></dd><dt>${tr("Chu kỳ")}</dt><dd>${esc(m.every)}</dd>
        <dt>${tr("Gửi tới")}</dt><dd>${esc(m.targetName)} · ${tr(m.deliver === "inbox" ? "hộp thư" : "tự gửi")}</dd><dt>${tr("Lần chạy cuối")}</dt><dd>${esc(m.last ?? "—")}</dd></dl>
      <div class="mut">${tr("Sự kiện gần đây")}</div>
      <ul>${(m.log ?? []).map((x) => `<li><span class="mut">${esc(x.time)}</span> ${esc(x.text)}</li>`).join("") || `<li class="mut">${tr("Chưa có sự kiện.")}</li>`}</ul>
      <div class="row"><button type="button" class="primary" data-a="run">${tr("Chạy ngay")}</button><button type="button" data-a="toggle">${tr(m.state === "paused" ? "Tiếp tục" : "Tạm dừng")}</button><button type="button" data-a="edit">${tr("Sửa…")}</button></div>`;
    el.classList.add("open");
    el.querySelector(".x").onclick = () => showMon(null);
    el.querySelectorAll("[data-a]").forEach((b) => (b.onclick = () => o.callbacks.monitor(m.id, b.dataset.a)));
  }

  const HIT = new THREE.MeshBasicMaterial();
  /** What a character's person rides on: a group the scene moves, turns and scales, with an unseen box that takes clicks. */
  function carrier(scale) {
    const g = new THREE.Group(),
      hit = o.M(o.G.box, HIT, [0, 0.75, 0], [0.6, 1.5, 0.5]);
    hit.visible = false;
    g.add(hit);
    g.scale.setScalar(scale);
    return { g };
  }
  /** One agent at its desk, or (helper) one subagent or background task as a smaller person in front of its parent's desk. */
  function addAgent(T, a, parent, x, z, inYard, lookIdx, helper = false) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    parent.add(g);
    if (a.free) {
      // a free desk: no person, only the desk (peopleDesks) and a sign that opens "Giao việc" for this worktree
      const it = { data: a, group: g, status: "idle" };
      const l = label("+ " + tr("Giao việc"), {
        kind: "free",
        size: 0.3,
        color: T.ui["--acc"] ?? "#9af",
        plate: T.ui["--card"] + "e6",
        edge: (T.ui["--acc"] ?? "#9af") + "88",
      });
      l.position.set(0, 1.5, 0);
      l.element.onclick = () => o.openAssign(null, "", a.free);
      l.element.title = tr("Giao việc ở") + " " + a.free.split("|")[0];
      g.add(l);
      o.freeDesks.push(it);
      return;
    }
    const k = helper ? 0.62 : 1;
    const it = { data: a, group: g, inYard, room: a.room, hud: new THREE.Group(), k };
    // Everything that marks the character (labels, marks) lives in `hud`, which follows it when it walks.
    g.add(it.hud);
    it.aura = o.M(o.G.sph, o.glow(0xff2244, { transparent: true, opacity: 0.18, depthWrite: false }), [0, 0.85 * k, 0], [0.85 * k, 1.05 * k, 0.85 * k]);
    it.hud.add(it.aura);
    it.ch = carrier(1.15 * k);
    g.add(it.ch.g);
    it.bang = bubble("!", "#e08a00");
    it.bang.position.set(0.5 * k, 2.35 * k, 0);
    it.bang.userData.y0 = 2.35 * k; // its height at rest: the question pin stays there while the mark bobs
    it.hud.add(it.bang);
    it.zz = spriteLabel("Zz", { color: "#b9a6e0", plate: null, size: 0.4 * k, font: `italic 700 40px "${o.FONT}", sans-serif` });
    it.zz.position.set(0.5 * k, 2.0 * k, 0);
    it.zzY = 2.0 * k;
    it.hud.add(it.zz);
    const nl = label(a.name, {
      kind: helper ? "helper" : "agent",
      size: helper ? 0.22 : 0.32,
      color: T.ui["--text"],
      plate: T.ui["--card"] + "e6",
      edge: T.ui["--gold"] + "88",
    });
    nl.position.set(0, helper ? 1.45 : 2.1, 0);
    it.hud.add(nl);
    it.ch.g.traverse((ob) => {
      if (ob.isMesh) {
        ob.userData.agent = it;
        o.pickable.push(ob);
      }
    });
    for (const ob of [it.bang, it.zz]) {
      ob.userData.agent = it;
      o.pickable.push(ob);
    }
    nl.element.onclick = () => o.showCard(it);
    nl.element.title = tr("Mở chat");
    o.agents3d.push(it);
    if (helper) return;
    it.lookIdx = lookIdx;
    it.helperAt = a.helperAt; // set by the map's layout for this build only
    a.helperAt = undefined;
    helpersOf(a).forEach((h, i) => addHelper(T, it, h, i));
  }
  /** The subagents and background tasks of agent `a`, as helper data, each with its own status. */
  function helpersOf(a) {
    const helpers = [
      ...(a.subs || []).map(([type, desc, done, id]) => ({
        id: "sub:" + id,
        kind: "agent",
        name: type.replace(/^.*:/, "") || "agent",
        type,
        topic: desc,
        done,
      })),
      ...(a.tasks || []).map(([kind, desc, run, id]) => ({
        id: "task:" + id,
        kind,
        name: kind === "bash" ? desc.split(" ")[0] || "bash" : kind,
        type: kind,
        topic: desc,
        done: !run,
      })),
    ];
    for (const h of helpers) {
      Object.assign(h, { helper: true, parent: a.name, parentId: a.id, room: a.room, status: h.done ? "idle" : "busy" });
      h.history = record(h.id, h.status);
    }
    return helpers;
  }
  /** Seats helper `h` in slot `i` of agent `p`: rows of four in front of the desk, unless the map seats them itself. */
  function addHelper(T, p, h, i) {
    const [x, z] = p.helperAt?.(i) ?? [((i % 4) - 1.5) * 1.05, 1.85 + Math.floor(i / 4) * 1.25];
    addAgent(T, h, p.group, x, z, false, p.lookIdx + 2 + i, true);
    const it = o.agents3d.at(-1);
    it.slot = i;
    return it;
  }
  /**
   * A subagent or background task that starts or ends adds or removes only its own helper, its desk and its person;
   * the world is not built again. A finished one only changes its state. No map sizes a room or a row by its helpers.
   */
  function syncHelpers() {
    let changed = false;
    for (const p of o.agents3d.filter((x) => !x.data.helper)) {
      const want = helpersOf(p.data),
        have = o.agents3d.filter((x) => x.data.helper && x.data.parentId === p.data.id);
      for (const it of have) {
        const h = want.find((w) => w.id === it.data.id);
        if (h) Object.assign(it.data, { done: h.done, status: h.status, history: h.history, topic: h.topic });
        else {
          dropHelper(it);
          changed = true;
        }
      }
      for (const h of want) {
        if (have.some((it) => it.data.id === h.id)) continue;
        const used = new Set(o.agents3d.filter((x) => x.data.parentId === p.data.id).map((x) => x.slot));
        let i = 0;
        while (used.has(i)) i++;
        const it = addHelper(o.T_CUR, p, h, i);
        o.realDesk(it);
        o.personFor(it, o.atDoor(it));
        changed = true;
      }
    }
    if (changed) {
      WK.dirty = true; // the floor plan has a desk more or less
      o.invalidate();
    }
  }
  function dropHelper(it) {
    if (o.selected === it) o.showCard(null);
    if (it.person) {
      it.person.root.removeFromParent(); // its materials are the avatar's own: never freed
      for (const [k, p] of o.PPL.kept) if (p === it.person) o.PPL.kept.delete(k);
    }
    it.group.removeFromParent();
    it.group.traverse((ob) => {
      if (ob.isCSS2DObject) ob.element.remove();
      if (ob.geometry && !SHARED.has(ob.geometry)) stale.push(ob.geometry);
      for (const m of [ob.material].flat().filter(Boolean)) if (!SHARED.has(m)) stale.push(m);
    });
    o.agents3d.splice(o.agents3d.indexOf(it), 1);
    o.pickable = o.pickable.filter((ob) => ob.userData.agent !== it);
    if (o.PPL.list.includes(it)) o.PPL.list.splice(o.PPL.list.indexOf(it), 1);
    o.PPL.total--;
  }
}

// Walk view for today's Office, as blocks the build script inserts into a copy of src/office/scene.js.
// Each block: `//@ <before|after|replace> <text of one line of scene.js>`; the text must match exactly once.
// Spec: docs/office-view-spec.md, section 10 step 2 (walk, camera, collision, PM room, talk with E, minimap).
// Not here yet (step 3): free fly, checkpoints, teleport, agents that go round the player.

//@ after const controls = new OrbitControls(camera, canvas);
  /** Walk view state. `cam` is the third-person camera; the overview keeps its own orthographic camera. */
  const WK = { on: false, cam: null, pmRoom: null, dirty: true, live: () => false };

//@ replace [0, 1.8, 3.0, 0.05],
[-0.95, 1.8, 1.1, 0.05],
      [1.05, 1.8, 0.9, 0.05], // walk view: the gap between the two panes is the door of the PM room

//@ replace const ml = label(tr("Phòng họp"),
const ml = label("Phòng PM",

//@ after mr.add(ml);
    WK.pmRoom = mr;

//@ after if (sized && refit) fit();
    WK.dirty = true; // the floor plan is read again from the new world

//@ replace active && !document.hidden && (fly ||
active && !document.hidden && (WK.live() || fly ||

//@ replace if (anim && now - last < 33) {
if (anim && now - last < (WK.live() ? 0 : 33)) { // walking draws every frame; everything else stays at 30

//@ before if (needs || anim) {
    if (WK.on) stepWalk(dt, now);

//@ replace renderer.render(scene, camera);
renderer.render(scene, WK.on ? WK.cam : camera);

//@ replace if (moved || needs) labelR.render(scene, camera);
if (moved || needs) labelR.render(scene, WK.on ? WK.cam : camera);

//@ replace labelsEl.dataset.zoom = camera.zoom < 0.9
labelsEl.dataset.zoom = WK.on ? "near" : camera.zoom < 0.9

//@ replace v3.project(camera);
v3.project(WK.on ? WK.cam : camera);

//@ replace ray.setFromCamera(ptr, camera);
ray.setFromCamera(ptr, WK.on ? WK.cam : camera);

//@ after renderer.setSize(r.width, r.height, false);
    if (WK.cam) {
      WK.cam.aspect = asp;
      WK.cam.updateProjectionMatrix();
    }

//@ before // ---------- picking + detail card ----------
  // ---------- walk view (sandbox patch) ----------
  const WALK_V = 3.2,
    RUN_V = 7.5,
    PR = 0.38, // player radius
    REACH = 2.6;
  Object.assign(WK, {
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    yaw: 0, // where the body faces
    camYaw: Math.PI, // where the camera looks: 0 is -z
    pitch: 0.3,
    dist: 6.2,
    cur: 6.2,
    speed: 0,
    phase: 0,
    keys: {},
    until: 0, // keep drawing every frame until this time (mouse look, coasting to a stop)
    solids: [],
    bounds: null,
    near: null,
    placed: false,
  });
  const walkMoving = () => WK.keys.w || WK.keys.a || WK.keys.s || WK.keys.d || WK.keys.arrowup || WK.keys.arrowdown || WK.keys.arrowleft || WK.keys.arrowright;
  WK.live = () => WK.on && (walkMoving() || performance.now() < WK.until);
  const walkWake = (ms = 400) => {
    WK.until = performance.now() + ms;
    invalidate();
  };

  // The player: one fixed chibi, never an agent's look. ponytail: reuses the scene's chibi style; a reserved skin comes with the skin work.
  const walkHolder = new THREE.Group();
  let walkRig = null;
  function walkPlayer() {
    if (walkRig) return;
    walkRig = CH.makeChibi(+ctype.value || 0, "school", 0.58);
    walkRig.g.scale.setScalar(1.15);
    walkRig.rest = walkRig.arms.map((a) => a.rotation.x);
    const shadow = M(G.disc, glow(0x000000, { transparent: true, opacity: 0.28, depthWrite: false }), [0, 0.02, 0], [0.55, 0.55, 1], [-Math.PI / 2, 0, 0]);
    const tag = label("Bạn · PM", { kind: "staff", size: 0.3, color: "#14110f", plate: "#ffd9a8", edge: "#ffd9a8" });
    tag.position.set(0, 2.25, 0);
    walkHolder.add(walkRig.g, shadow, tag);
  }

  /** Floor plan from the world itself: every mesh that stands on the floor is a rectangle; high ones also stop the camera. */
  function walkSolids() {
    WK.dirty = false;
    world.updateMatrixWorld(true);
    const skip = new Set();
    for (const it of [...agents3d, ...extras()]) skip.add(it.hud).add(it.ch?.g); // characters move: they are circles, read each frame
    const out = [],
      b = new THREE.Box3();
    (function walk(o) {
      if (skip.has(o) || !o.visible) return;
      if (o.isMesh) {
        b.setFromObject(o);
        const h = b.max.y - b.min.y,
          w = b.max.x - b.min.x,
          d = b.max.z - b.min.z,
          m = o.material;
        const faint = m && m.transparent && m.opacity < 0.3 && h < 1.5; // light cones and glows; glass walls are high and stay solid
        const floor = w > 6 && d > 3 && h < 0.6;
        if (h >= 0.25 && b.min.y < 1.3 && b.max.y > 0.12 && !faint && !floor) out.push({ x0: b.min.x, z0: b.min.z, x1: b.max.x, z1: b.max.z, tall: b.max.y > 2 });
      }
      for (const c of o.children) walk(c);
    })(world);
    WK.solids = out;
    b.setFromObject(world);
    WK.bounds = { x0: b.min.x + 0.5, z0: b.min.z + 0.5, x1: b.max.x - 0.5, z1: b.max.z - 0.5 };
    walkMapStatic();
  }
  const walkHits = (p, s, r) => {
    const cx = Math.max(s.x0, Math.min(p.x, s.x1)),
      cz = Math.max(s.z0, Math.min(p.z, s.z1));
    return (p.x - cx) ** 2 + (p.z - cz) ** 2 < (r - 0.01) ** 2;
  };
  const walkPeople = []; // {x, z, r} of every other character, refreshed each step
  const v3w = new THREE.Vector3();
  function walkReadPeople() {
    walkPeople.length = 0;
    for (const it of [...agents3d, ...extras()]) {
      if (!it.ch?.g) continue;
      it.ch.g.getWorldPosition(v3w);
      walkPeople.push({ x: v3w.x, z: v3w.z, r: 0.32 * (it.ch.g.scale.x / 1.15) });
    }
  }
  /** Pushes the player's circle out of every solid and every character. A step that would end inside one is undone. */
  function walkCollide(p, from) {
    for (let k = 0; k < 4; k++) {
      for (const s of WK.solids) {
        const cx = Math.max(s.x0, Math.min(p.x, s.x1)),
          cz = Math.max(s.z0, Math.min(p.z, s.z1));
        const dx = p.x - cx,
          dz = p.z - cz,
          d2 = dx * dx + dz * dz;
        if (d2 >= PR * PR) continue;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          p.x = cx + (dx / d) * PR;
          p.z = cz + (dz / d) * PR;
        } else {
          const l = p.x - s.x0,
            r = s.x1 - p.x,
            t = p.z - s.z0,
            bt = s.z1 - p.z,
            m = Math.min(l, r, t, bt);
          if (m === l) p.x = s.x0 - PR;
          else if (m === r) p.x = s.x1 + PR;
          else if (m === t) p.z = s.z0 - PR;
          else p.z = s.z1 + PR;
        }
      }
      for (const c of walkPeople) {
        const dx = p.x - c.x,
          dz = p.z - c.z,
          d = Math.hypot(dx, dz),
          min = PR + c.r;
        if (d >= min) continue;
        if (d > 1e-4) {
          p.x = c.x + (dx / d) * min;
          p.z = c.z + (dz / d) * min;
        } else p.x += min;
      }
    }
    const B = WK.bounds;
    p.x = Math.max(B.x0, Math.min(B.x1, p.x));
    p.z = Math.max(B.z0, Math.min(B.z1, p.z));
    if (from && WK.solids.some((s) => walkHits(p, s, PR))) {
      p.x = from.x;
      p.z = from.z;
    }
  }
  /** How far along a→b (0..1) the camera can go before a high solid. */
  function walkSight(ax, az, bx, bz) {
    let best = 1;
    const dx = bx - ax,
      dz = bz - az,
      pad = 0.25;
    for (const s of WK.solids) {
      if (!s.tall) continue;
      const x0 = s.x0 - pad,
        x1 = s.x1 + pad,
        z0 = s.z0 - pad,
        z1 = s.z1 + pad;
      if (ax > x0 && ax < x1 && az > z0 && az < z1) continue;
      let t0 = 0,
        t1 = 1;
      if (Math.abs(dx) < 1e-9) {
        if (ax < x0 || ax > x1) continue;
      } else {
        const a = (x0 - ax) / dx,
          c = (x1 - ax) / dx;
        t0 = Math.max(t0, Math.min(a, c));
        t1 = Math.min(t1, Math.max(a, c));
      }
      if (Math.abs(dz) < 1e-9) {
        if (az < z0 || az > z1) continue;
      } else {
        const a = (z0 - az) / dz,
          c = (z1 - az) / dz;
        t0 = Math.max(t0, Math.min(a, c));
        t1 = Math.min(t1, Math.max(a, c));
      }
      if (t0 <= t1 && t0 < best) best = t0;
    }
    return best;
  }

  const wFwd = new THREE.Vector3(),
    wRight = new THREE.Vector3(),
    wWant = new THREE.Vector3(),
    wPivot = new THREE.Vector3(),
    wFrom = { x: 0, z: 0 };
  function stepWalk(dt, now) {
    if (WK.dirty) walkSolids();
    walkReadPeople();
    const K = WK.keys;
    wFwd.set(-Math.sin(WK.camYaw), 0, -Math.cos(WK.camYaw));
    wRight.set(Math.cos(WK.camYaw), 0, -Math.sin(WK.camYaw));
    const ix = (K.d || K.arrowright ? 1 : 0) - (K.a || K.arrowleft ? 1 : 0),
      iz = (K.w || K.arrowup ? 1 : 0) - (K.s || K.arrowdown ? 1 : 0);
    const moving = ix || iz,
      run = moving && K.shift;
    wWant.set(0, 0, 0);
    if (moving) wWant.addScaledVector(wFwd, iz).addScaledVector(wRight, ix).normalize().multiplyScalar(run ? RUN_V : WALK_V);
    WK.vel.lerp(wWant, 1 - Math.exp(-dt * (moving ? 9 : 13)));
    wFrom.x = WK.pos.x;
    wFrom.z = WK.pos.z;
    WK.pos.addScaledVector(WK.vel, dt);
    walkCollide(WK.pos, wFrom);
    WK.speed = Math.hypot(WK.pos.x - wFrom.x, WK.pos.z - wFrom.z) / Math.max(dt, 1e-4);
    if (moving) {
      let d = Math.atan2(wWant.x, wWant.z) - WK.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      WK.yaw += d * (1 - Math.exp(-dt * 12));
    }
    if (moving || WK.speed > 0.05) WK.until = Math.max(WK.until, performance.now() + 250); // coast to a stop, then rest
    walkHolder.position.copy(WK.pos);
    walkHolder.rotation.y = WK.yaw;
    // chibis have no legs: a walk is a bob, a waddle, a lean and an arm swing
    const k = Math.min(1, WK.speed / RUN_V),
      go = WK.speed > 0.25 ? 1 : 0;
    WK.phase += dt * (7 + 9 * k) * go;
    const sw = go ? Math.sin(WK.phase) : 0,
      rig = walkRig;
    rig.g.position.y = go ? Math.abs(Math.sin(WK.phase)) * (0.05 + 0.08 * k) : Math.sin(now / 600) * 0.008;
    rig.g.rotation.z = sw * 0.05;
    rig.body.rotation.x += ((go ? 0.07 + 0.2 * k : 0) - rig.body.rotation.x) * Math.min(1, dt * 10);
    rig.head.rotation.z = -sw * 0.04;
    rig.arms.forEach((a, i) => (a.rotation.x = rig.rest[i] + (i ? -1 : 1) * sw * (0.55 + 0.5 * k)));
    // camera: over the right shoulder, pulled in by high solids
    const side = 0.8 * walkSight(WK.pos.x, WK.pos.z, WK.pos.x + wRight.x * 0.8, WK.pos.z + wRight.z * 0.8);
    wPivot.copy(WK.pos).addScaledVector(wRight, side);
    wPivot.y = 2.0;
    const cp = Math.cos(WK.pitch),
      sp = Math.sin(WK.pitch);
    let allow = WK.dist * walkSight(wPivot.x, wPivot.z, wPivot.x - wFwd.x * cp * WK.dist, wPivot.z - wFwd.z * cp * WK.dist) - 0.05;
    if (sp < 0) allow = Math.min(allow, (wPivot.y - 0.3) / -sp);
    allow = Math.max(0.4, allow);
    WK.cur = WK.cur > allow ? allow : WK.cur + (allow - WK.cur) * (1 - Math.exp(-dt * 5));
    WK.cam.position.set(wPivot.x - wFwd.x * cp * WK.cur, wPivot.y + sp * WK.cur, wPivot.z - wFwd.z * cp * WK.cur);
    WK.cam.lookAt(wPivot.x + wFwd.x * 4, wPivot.y - sp * 4, wPivot.z + wFwd.z * 4);
    walkRig.g.visible = WK.cur > 1.4;
    needs = true; // labels and pins follow the camera
    walkNear();
    walkMap();
  }

  // Talking: the nearest agent or monitor within reach, opened with E through the cards the overview already has.
  function walkNear() {
    let best = REACH,
      hit = null;
    for (const o of pickable) {
      const d = o.userData.agent ?? o.userData.monitor;
      if (!d) continue;
      o.getWorldPosition(v3w);
      const dist = Math.hypot(v3w.x - WK.pos.x, v3w.z - WK.pos.z);
      if (dist < best) {
        best = dist;
        hit = o;
      }
    }
    WK.near = hit;
    const open = selected || monOpen;
    walkPrompt.style.display = hit && !open ? "block" : "none";
    if (hit && !open) {
      const a = hit.userData.agent,
        name = a ? (a.data?.name ?? "") : (hit.userData.monitor.data?.name ?? hit.userData.monitor.name ?? "monitor");
      if (walkPrompt.dataset.for !== name) {
        walkPrompt.dataset.for = name;
        walkPrompt.innerHTML = `<kbd>E</kbd> ${a ? "Nói chuyện với" : "Xem"} <b>${esc(name)}</b>`;
      }
    }
    if (selected?.ch?.g && !selected.inYard) {
      selected.ch.g.getWorldPosition(v3w);
      if (Math.hypot(v3w.x - WK.pos.x, v3w.z - WK.pos.z) > REACH + 2.5) showCard(null); // walked away
    }
  }
  function walkTalk() {
    if (selected || monOpen) {
      showCard(null);
      showMon(null);
      return;
    }
    const o = WK.near;
    if (!o) return;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    if (o.userData.monitor) showMon(o.userData.monitor);
    else showCard(o.userData.agent);
  }

  // HUD of walk view: prompt, hint, minimap. Built once, shown only in walk view.
  const walkUi = document.createElement("div");
  walkUi.id = "of-walkui";
  walkUi.innerHTML = `<style>
    #of-walkui { position: absolute; inset: 0; pointer-events: none; display: none; font: 13px/1.4 system-ui, sans-serif; color: var(--text, #eee); z-index: 3; }
    #of-walkui .plate { position: absolute; background: color-mix(in srgb, var(--card, #16131c) 86%, transparent); border: 1px solid color-mix(in srgb, var(--text, #fff) 16%, transparent); border-radius: 10px; padding: 7px 12px; }
    #of-walkui kbd { display: inline-block; min-width: 16px; padding: 0 5px; margin: 0 1px; text-align: center; font: 600 11px/18px ui-monospace, Menlo, monospace; color: #1a1512; background: #e9dfd2; border-radius: 4px; }
    #of-walkprompt { left: 50%; bottom: 17%; transform: translateX(-50%); font-size: 14px; white-space: nowrap; display: none; }
    #of-walkhint { left: 50%; bottom: 12px; transform: translateX(-50%); white-space: nowrap; }
    #of-walkmapbox { right: 12px; top: 12px; padding: 6px; }
    #of-walkmap { display: block; width: 440px; height: 106px; }
    #of-walkzone { margin-top: 3px; font-size: 12px; opacity: 0.85; }
  </style>
  <div class="plate" id="of-walkmapbox"><canvas id="of-walkmap" width="880" height="212"></canvas><div id="of-walkzone"></div></div>
  <div class="plate" id="of-walkprompt"></div>
  <div class="plate" id="of-walkhint"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> đi · <kbd>Shift</kbd> chạy · <kbd>chuột</kbd> nhìn (bấm vào cảnh) · <kbd>cuộn</kbd> gần/xa · <kbd>E</kbd> nói chuyện · <kbd>M</kbd> bản đồ · <kbd>Shift</kbd>+<kbd>Tab</kbd> về toàn cảnh</div>`;
  canvas.parentElement.append(walkUi);
  cleanups.push(() => walkUi.remove());
  const walkPrompt = walkUi.querySelector("#of-walkprompt"),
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
    for (const s of WK.solids) g.fillRect((s.x0 - B.x0 + 0.5) * mapK, (s.z0 - B.z0 + 0.5) * mapK, Math.max(1, (s.x1 - s.x0) * mapK), Math.max(1, (s.z1 - s.z0) * mapK));
    g.font = "600 17px system-ui, sans-serif";
    g.textAlign = "center";
    g.fillStyle = "#ffffffb0";
    for (const r of roomCenters) g.fillText(tr(r.name), (r.pos.x - B.x0 + 0.5) * mapK, (r.pos.z - B.z0 + 0.5) * mapK + 6);
  }
  function walkMap() {
    if (walkUi.dataset.map === "off" || mapFrame++ % 2) return;
    const B = WK.bounds,
      X = (x) => (x - B.x0 + 0.5) * mapK,
      Z = (z) => (z - B.z0 + 0.5) * mapK,
      g = mapCtx;
    g.drawImage(mapBase, 0, 0);
    for (const it of agents3d) {
      it.ch.g.getWorldPosition(v3w);
      g.fillStyle = "#" + (C[it.status] ?? C.idle).toString(16).padStart(6, "0");
      g.beginPath();
      g.arc(X(v3w.x), Z(v3w.z), it.ch.g.scale.x < 1 ? 4 : 6.5, 0, 7);
      g.fill();
    }
    g.save();
    g.translate(X(WK.pos.x), Z(WK.pos.z));
    g.rotate(-WK.camYaw);
    g.fillStyle = "#ffffff26";
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, 46, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5);
    g.fill();
    g.restore();
    g.save();
    g.translate(X(WK.pos.x), Z(WK.pos.z));
    g.rotate(Math.PI - WK.yaw);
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
    let zone = WK.pos.z > 2.4 ? "sân sau" : WK.pos.z > 0.1 ? "Hành lang" : "";
    if (!zone) {
      let best = 1e9;
      for (const r of roomCenters) {
        const d = Math.abs(r.pos.x - WK.pos.x);
        if (r.pos.z < 0 && d < best) {
          best = d;
          zone = r.name;
        }
      }
    }
    if (walkZone.textContent !== tr(zone)) walkZone.textContent = tr(zone);
  }

  /** Enters or leaves walk view. The world is not rebuilt: only the camera, the player and the controls change. */
  function setWalk(on) {
    if (on === WK.on || (on && !WK.pmRoom)) return;
    WK.on = on;
    controls.enabled = !on;
    walkUi.style.display = on ? "block" : "none";
    wvBtn.setAttribute("aria-pressed", on);
    wvBtn.textContent = on ? "Đi bộ: bật" : "Đi bộ: tắt";
    if (on) {
      const r = canvas.parentElement.getBoundingClientRect();
      WK.cam ??= new THREE.PerspectiveCamera(52, r.width / r.height, 0.15, 112); // the scene fog ends at 110: nothing beyond it shows
      walkPlayer();
      if (WK.dirty) walkSolids();
      if (!WK.placed) {
        WK.pmRoom.updateMatrixWorld(true);
        WK.pos.copy(WK.pmRoom.localToWorld(new THREE.Vector3(0.1, 0, 1.35))); // just inside the door of the PM room
        WK.pos.y = 0;
        WK.yaw = 0;
        WK.placed = true;
      }
      scene.add(walkHolder);
      canvas.focus();
    } else {
      scene.remove(walkHolder);
      for (const k in WK.keys) WK.keys[k] = false;
      if (document.pointerLockElement === canvas) document.exitPointerLock();
    }
    store("office.view", on ? "walk" : "over");
    walkWake();
  }
  const wvBtn = document.createElement("button");
  wvBtn.className = "chip";
  wvBtn.id = "of-walkview";
  wvBtn.setAttribute("aria-pressed", "false");
  wvBtn.title = "Shift+Tab";
  wvBtn.textContent = "Đi bộ: tắt";
  wvBtn.onclick = () => setWalk(!WK.on);
  $("fit").before(wvBtn);

  const walkTyping = (e) => e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement || e.target.isContentEditable;
  onDoc("keydown", (e) => {
    if (!active || walkTyping(e)) return;
    // Shift+Tab switches the view only from the scene itself; inside cards and menus it still moves focus backwards.
    if (e.key === "Tab" && e.shiftKey && (document.activeElement === canvas || document.activeElement === document.body || document.activeElement === wvBtn)) {
      e.preventDefault();
      setWalk(!WK.on);
      return;
    }
    if (!WK.on || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    WK.keys[k] = true;
    if (k === "e" && !e.repeat) walkTalk();
    if (k === "m" && !e.repeat) {
      walkUi.dataset.map = walkUi.dataset.map === "off" ? "" : "off";
      walkUi.querySelector("#of-walkmapbox").style.display = walkUi.dataset.map === "off" ? "none" : "";
    }
    if (k.startsWith("arrow") || k === " ") e.preventDefault();
    walkWake();
  });
  onDoc("keyup", (e) => {
    WK.keys[e.key.toLowerCase()] = false;
    if (e.key === "Shift") WK.keys.shift = false;
  });
  const walkBlur = () => {
    for (const k in WK.keys) WK.keys[k] = false;
  };
  window.addEventListener("blur", walkBlur);
  cleanups.push(() => window.removeEventListener("blur", walkBlur));
  let walkDrag = false;
  canvas.addEventListener("pointerdown", () => (walkDrag = true));
  onDoc("pointerup", () => (walkDrag = false));
  onDoc("mousemove", (e) => {
    if (!WK.on || !(document.pointerLockElement === canvas || walkDrag)) return;
    WK.camYaw -= e.movementX * 0.0028;
    WK.pitch = Math.max(-0.35, Math.min(1.2, WK.pitch + e.movementY * 0.0024));
    walkWake();
  });
  canvas.addEventListener("click", () => {
    // A click on a character opens its card (the handler below); a click on anything else captures the pointer.
    if (WK.on && !selected && !monOpen && document.pointerLockElement !== canvas) canvas.requestPointerLock?.()?.catch?.(() => {}); // refused (no user gesture, or not supported): dragging still turns the camera
  });
  canvas.addEventListener(
    "wheel",
    (e) => {
      if (!WK.on) return;
      WK.dist = Math.max(2.2, Math.min(11, WK.dist * Math.exp(e.deltaY * 0.0012)));
      walkWake();
    },
    { passive: true },
  );
  // Sandbox hooks: `#walk` starts in walk view; x, z, yaw, pitch, dist, keys place a fixed shot for checks.
  {
    const q = Object.fromEntries(new URLSearchParams(location.hash.slice(1)));
    const start = () => {
      if (!WK.pmRoom || !sized) return setTimeout(start, 100);
      setWalk(true);
      if (q.x) WK.pos.set(+q.x, 0, +q.z);
      for (const k of ["pitch", "dist"]) if (q[k]) WK[k] = +q[k];
      if (q.yaw) WK.camYaw = +q.yaw;
      for (const k of (q.keys ?? "").split(",").filter(Boolean)) WK.keys[k] = true;
      walkWake(1000);
    };
    if ("walk" in q) start();
    window.__walk = { WK, setWalk, walkCollide, walkSolids, PR, THREE, renderer, controls, get world() { return world; }, get agents3d() { return agents3d; }, get selected() { return selected; }, get monOpen() { return monOpen; }, get frames() { return frames; } };
  }

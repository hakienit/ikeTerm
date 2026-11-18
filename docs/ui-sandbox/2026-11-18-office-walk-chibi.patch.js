// Walk view for today's Office, as blocks the build script inserts into a copy of src/office/scene.js.
// Each block: `//@ <before|after|replace> <text of one line of scene.js>`; the text must match exactly once.
// Spec: docs/office-view-spec.md, section 10 steps 2 and 3: walk, camera, collision, PM room, talk with E, minimap,
// free fly, checkpoints, teleport, agents that go round the player; and step 4 (section 7): static meshes merged
// (officeBatch), no animation while the window is not focused (hasFocus() in animating()), quality that steps down by itself;
// and step 5: the map contract (MAPS, each with a layout()), proved on two maps, the strip of rooms and a brick loft.
// Also: a "Nhân vật" menu that shows realistic people instead of chibis, with a choice of the PM's own character.

//@ after const controls = new OrbitControls(camera, canvas);
  /** Walk view state. `cam` is the third-person camera; the overview keeps its own orthographic camera. */
  const WK = { on: false, cam: null, pmRoom: null, dirty: true, live: () => false, q: { level: 0 } };

//@ replace [0, 1.8, 3.0, 0.05],
[-0.95, 1.8, 1.1, 0.05],
      [1.05, 1.8, 0.9, 0.05], // walk view: the gap between the two panes is the door of the PM room

//@ replace const ml = label(tr("Phòng họp"),
const ml = label("Phòng PM",

//@ after mr.add(ml);
    WK.pmRoom = mr;

//@ after YD = 6;
    // The map contract (spec 5.2): the map decides where things stand and draws its own shell; the code below draws what
    // every map shares (lobby, project rooms with their worktree corners, Monitor room, yard) at the places it returns.
    WK.map ??= new URLSearchParams(location.hash.slice(1)).get("map") || store("office.map") || "strip";
    if (!MAPS[WK.map]) WK.map = "strip";
    WK.zones = [];
    WK.pmSpawn = null;
    const LAY = (WK.lay = MAPS[WK.map].layout({ T, plans, LW, LD, st, GAP, YD, maxD, rowW, glassMap }));

//@ before buildStation(T, cx, st);
    LAY.rooms?.(); // a map with rooms of its own kind draws them here, instead of the loop above

//@ replace for (const plan of plans) {
for (const plan of LAY.rooms ? [] : plans) {

//@ replace R.position.set(x0 + SW / 2, 0, -SD / 2);
R.position.set(x0 + SW / 2, WK.lay.stationY ?? 0, WK.lay.stationZ ?? -SD / 2);

//@ before world.add(M(G.box, toon(new THREE.Color(T.wall[0]).multiplyScalar(0.55).getHex()), [0, -0.16, -maxD / 2 + GAP / 2]
    if (!LAY.open) {

//@ after [0, 0.006, GAP / 2], [rowW, 0.01, 0.06]));
    }

//@ replace buildLobby(T, cx, LW, LD);
(LAY.lobby ?? buildLobby)(T, LAY.lobbyX, LW, LAY.lobbyD ?? LD);

//@ replace R.position.set(cx + W / 2, 0, -D / 2);
R.position.set(LAY.room(plan).x, 0, LAY.room(plan).z);

//@ after roomCenters.push({ name: proj.name,
      WK.zones.push({ name: proj.name, x0: R.position.x - W / 2, z0: R.position.z - D / 2, x1: R.position.x + W / 2, z1: R.position.z + D / 2 });

//@ before // back wall full height, left wall low so the room stays open to the camera
      if (!LAY.open) {

//@ before const pl = new THREE.PointLight(T.light, 14, Math.max(W, D) * 0.9, 1.4);
      }

//@ before const wb = whiteboard(look);
      if (!LAY.open) {

//@ before const at = (x, z) => R.position.clone().add(new THREE.Vector3(x, 0, z));
      }

//@ replace buildStation(T, cx, st);
buildStation(T, LAY.stationX, { ...st, SD: LAY.stationD ?? st.SD });

//@ replace Y.position.set(0, 0, GAP + YD / 2);
Y.position.set(LAY.yardX ?? 0, 0, LAY.yardZ);

//@ replace buildYard(T, Y, rowW, YD);
(LAY.yard ?? buildYard)(T, Y, LAY.yardW, LAY.yardD ?? YD);

//@ replace roomCenters.push({ name: "sân sau",
roomCenters.push({ name: LAY.yardName ?? "sân sau",

//@ after roomCenters.push({ name: LAY.yardName ?? "sân sau",
    WK.zones.push({ name: LAY.yardName ?? "sân sau", x0: Y.position.x - LAY.yardW / 2, z0: Y.position.z - (LAY.yardD ?? YD) / 2, x1: Y.position.x + LAY.yardW / 2, z1: Y.position.z + (LAY.yardD ?? YD) / 2 });

// In an open map the shell has the walls and the floor: the lobby, the rooms and the Monitor room draw none of their own.
//@ replace R.add(M(G.box, toon(T.wall[0]), [0, 1.8, -D / 2], [W, 3.8, 0.25]));
if (!WK.lay.open) R.add(M(G.box, toon(T.wall[0]), [0, 1.8, -D / 2], [W, 3.8, 0.25]));

//@ replace R.add(M(G.box, toon(T.wall[0]), [-W / 2, 0.45, 0], [0.25, 0.9, D]));
if (!WK.lay.open) R.add(M(G.box, toon(T.wall[0]), [-W / 2, 0.45, 0], [0.25, 0.9, D]));

//@ replace R.add(M(G.box, toon(T.trim), [0, 3.75, -D / 2 + 0.05], [W, 0.12, 0.35]));
if (!WK.lay.open) R.add(M(G.box, toon(T.trim), [0, 3.75, -D / 2 + 0.05], [W, 0.12, 0.35]));

//@ replace R.add(M(G.box, toon(T.wall[0]), [0, 1.8, -SD / 2], [SW, 3.8, 0.25]));
if (!WK.lay.open) R.add(M(G.box, toon(T.wall[0]), [0, 1.8, -SD / 2], [SW, 3.8, 0.25]));

//@ replace R.add(M(G.box, toon(T.wall[0]), [SW / 2, 0.45, 0], [0.25, 0.9, SD]));
if (!WK.lay.open) R.add(M(G.box, toon(T.wall[0]), [SW / 2, 0.45, 0], [0.25, 0.9, SD]));

//@ replace R.add(M(G.box, toon(T.trim), [0, 3.75, -SD / 2 + 0.05], [SW, 0.12, 0.35]));
if (!WK.lay.open) R.add(M(G.box, toon(T.trim), [0, 3.75, -SD / 2 + 0.05], [SW, 0.12, 0.35]));

//@ replace R.add(M(G.box, toon(0xffffff, { map: floorTex(T.floor, [W / 2, D / 2]) }), [0, -0.1, 0], [W, 0.2, D])); *
if (!WK.lay.open) R.add(M(G.box, toon(0xffffff, { map: floorTex(T.floor, [W / 2, D / 2]) }), [0, -0.1, 0], [W, 0.2, D]));

//@ after roomCenters.push({ name: "Sảnh",
    WK.zones.push({ name: "Sảnh", x0: R.position.x - W / 2, z0: R.position.z - D / 2, x1: R.position.x + W / 2, z1: R.position.z + D / 2 });

//@ after roomCenters.push({ name: "Phòng Monitor",
    WK.zones.push({ name: "Phòng Monitor", x0: R.position.x - SW / 2, z0: R.position.z - SD / 2, x1: R.position.x + SW / 2, z1: R.position.z + SD / 2 });

//@ after if (sized && refit) fit();
    WK.lay.done?.();
    WK.dirty = true; // the floor plan is read again from the new world
    WK.people ??= new URLSearchParams(location.hash.slice(1)).has("people") || store("office.people") === "1";
    if (WK.people) peopleDesks(); // before the merge pass: it reads the desks as they will stay
    if (!location.hash.includes("nobatch")) officeBatch();
    if (WK.people) peopleApply();
    if (WK.respawn) {
      // another map: the player starts again in its PM room
      WK.respawn = false;
      WK.placed = false;
      WK.fly = false;
      if (WK.on) walkPlace();
    }
    walkMapChips?.();

//@ replace active && !document.hidden && (fly ||
active && !document.hidden && document.hasFocus() && (WK.live() || fly ||

//@ after function loop(now) {
    const wkT0 = performance.now();

//@ before if (animating() && !rafId) rafId = requestAnimationFrame(loop);
    if (WK.on) walkQuality(now, performance.now() - wkT0);

//@ replace if (anim && now - last < 33) {
if (anim && now - last < (WK.live() && WK.q.level < 2 ? 0 : 33)) { // walking draws every frame; everything else stays at 30

//@ before if (needs || anim) {
    if (WK.people) stepPeople(dt, now);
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

//@ before ch.position.y = it.vehicle ? (it.vehicle.userData.lift ?? 0.09) : tp.pts.length
      if (WK.on) walkYield(it, ch);

// Rooms: several can be chosen at once, and the overview frames them together.
//@ replace flyTo(roomCenters[i].pos, roomCenters[i].zoom);
roomToggle(i);

//@ replace setRoomPressed(i);
// roomToggle marks the chips itself

//@ replace document.querySelectorAll("#of-roomChips button").forEach((b, k) => b.setAttribute("aria-pressed", k === i));
roomPressed(i);

//@ after menu.hidden = false;
      dropFly(el, menu);

//@ after canvas.addEventListener("pointerdown", (e) => (downAt = [e.clientX, e.clientY]));
  ray.layers.enable(1); // the merge pass moves a character's own meshes to layer 1: a click must still find them

//@ before // ---------- picking + detail card ----------
  // ---------- maps (sandbox patch, spec 5.2) ----------
  /**
   * A map is a name and a `layout`. The layout gets the sizes of what has to be placed (one plan per project room,
   * the lobby, the Monitor room, the yard) and the theme; it adds its own shell to `world` and returns where things go:
   *   lobbyX, stationX   left edge of the lobby and of the Monitor room (both sit with their front on z = 0)
   *   room(plan)         centre { x, z } of a project room
   *   yardZ, yardW       centre line and width of the yard; optional yardX, yardD, yardName
   *   yard(T, R, W, D)   optional: the map draws the yard itself (and seats the background sessions in it)
   *   rooms(), lobby()   optional: the map draws the project rooms and the lobby itself. It then seats the agents
   *                      (addAgent), names the rooms (roomCenters, WK.zones), sets the PM room (WK.pmRoom, WK.pmSpawn)
   *                      and the lobby courier
   *   stationY, stationZ optional: height and centre line of the Monitor room (a mezzanine)
   *   done()             optional: runs once everything is built
   *   lobbyD, stationD   optional: depth of the lobby and of the Monitor room, to line them up with a wall
   *   open               true when the shell has the walls and the floor: rooms, lobby and Monitor room draw none
   *   ceiling            height the walking camera stays under, or nothing outdoors
   * The floor plan, the fly bounds and the checkpoints are read from what was built, and the zones from the rooms; a
   * layout may add zones of its own to WK.zones. The aisle agents walk along is the strip 0 < z < GAP on every map.
   */
  const MAPS = {
    // Today's Office: lobby, project rooms and Monitor room in one row, a corridor in front, the yard beyond it.
    strip: {
      name: "Dãy phòng",
      layout({ plans, LW, GAP, YD, rowW }) {
        const at = new Map();
        let cx = -rowW / 2 + LW + GAP;
        for (const p of plans) {
          at.set(p, { x: cx + p.W / 2, z: -p.D / 2 });
          cx += p.W + GAP;
        }
        WK.zones.push({ name: "Hành lang", x0: -rowW / 2, z0: 0, x1: rowW / 2, z1: GAP });
        return { lobbyX: -rowW / 2, stationX: cx, room: (p) => at.get(p), yardZ: GAP + YD / 2, yardW: rowW };
      },
    },
    // Draft C (docs/ui-sandbox/2026-11-17-office-layouts.html, "Loft gạch mở"), with live data: one brick hall at the end
    // of the afternoon. A project is a cluster of desks on its own rug, a worktree is a row in the cluster (a row facing
    // the room, and the second worktree as a column along the left edge), an agent is a desk under a pendant lamp. The
    // Monitor room is a mezzanine in the back left corner, background sessions sit in the sofa corner in front of it, the
    // lobby is by the door on the left wall, the bar kitchen is at the back right, and the glass room at the front right
    // is the PM room. The draft was drawn for smaller characters, so its measures are scaled up here.
    loft: {
      name: "Loft gạch",
      layout({ T, plans, st, GAP }) {
        const STEP = 3.7,
          H = 9.2,
          TOP = 3.8, // mezzanine deck
          HUE = [0x7c7cf5, 0x2bb7a3, 0xf59e42, 0xe5669a, 0x4f8cff, 0xb8c24a];
        // size of each cluster, from its worktrees: pairs of (row, column)
        const hoods = plans.map((p, i) => {
          const rows = [],
            wts = p.proj.worktrees;
          let z = 0,
            w = 0;
          for (let j = 0; j < wts.length; j += 2) {
            const h = wts[j],
              nx = wts[j + 1],
              v = nx && nx.agents.length <= 3 ? nx : null,
              off = v ? 4.6 : 0; // the column stands left of the row, and in front of it
            rows.push({ wt: h, x: off + STEP / 2, z: z + 1.4, col: false });
            w = Math.max(w, off + Math.max(1, h.agents.length) * STEP);
            let depth = 5.0;
            if (v) {
              rows.push({ wt: v, x: 1.0, z: z + 5.0, col: true });
              depth = Math.max(depth, 5.0 + Math.max(1, v.agents.length) * STEP - 1.4);
            } else if (nx) {
              rows.push({ wt: nx, x: STEP / 2, z: z + 6.4, col: false });
              w = Math.max(w, nx.agents.length * STEP);
              depth = 10;
            }
            z += depth;
          }
          return { p, hue: HUE[i % HUE.length], rows, w, d: z };
        });
        const back = hoods.filter((_, i) => i % 2 === 0),
          front = hoods.filter((_, i) => i % 2 === 1),
          rowW = (l) => l.reduce((a, h) => a + h.w + 3.6, 0),
          LBW = Math.max(st.SW + 1.4, 14), // left band: mezzanine, sofa corner, lobby
          RBW = 13, // right band: kitchen, PM room
          CW = Math.max(rowW(back), rowW(front), 16) + 2,
          W = LBW + CW + RBW,
          dBack = Math.max(st.SD + 0.6, 8.5, ...back.map((h) => h.d + 3)),
          dFront = Math.max(17.5, ...front.map((h) => h.d + 3)), // sofa corner, then the lobby by the door
          x0 = -W / 2,
          x1 = W / 2,
          zB = -dBack,
          zF = GAP + dFront,
          D = zF - zB,
          zc = (zB + zF) / 2;
        let cx = x0 + LBW + (CW - rowW(back)) / 2 + 1.8;
        for (const h of back) {
          h.x = cx;
          h.z = zB + Math.max(2.2, (dBack - h.d) / 2);
          cx += h.w + 3.6;
        }
        cx = x0 + LBW + (CW - rowW(front)) / 2 + 1.8;
        for (const h of front) {
          h.x = cx;
          h.z = GAP + 2.0;
          cx += h.w + 3.6;
        }
        // ── helpers, in the draft's own terms ──
        const add = (...m) => world.add(...m);
        const mt = (c) => (typeof c === "number" ? toon(c) : c);
        /** A box with its bottom at y. */
        const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
        const steel = toon(0x24201f),
          wood = toon(0x8f6238);
        /** A rug with round corners. */
        const rug = (w, d, x, z, c, y) => {
          const r = Math.min(1, w / 2, d / 2),
            sh = new THREE.Shape();
          sh.moveTo(-w / 2 + r, -d / 2);
          sh.lineTo(w / 2 - r, -d / 2);
          sh.quadraticCurveTo(w / 2, -d / 2, w / 2, -d / 2 + r);
          sh.lineTo(w / 2, d / 2 - r);
          sh.quadraticCurveTo(w / 2, d / 2, w / 2 - r, d / 2);
          sh.lineTo(-w / 2 + r, d / 2);
          sh.quadraticCurveTo(-w / 2, d / 2, -w / 2, d / 2 - r);
          sh.lineTo(-w / 2, -d / 2 + r);
          sh.quadraticCurveTo(-w / 2, -d / 2, -w / 2 + r, -d / 2);
          const m = new THREE.Mesh(new THREE.ShapeGeometry(sh, 6), toon(c));
          m.rotation.x = -Math.PI / 2;
          m.position.set(x, y, z);
          return m;
        };
        const pendant = (x, z, y = TOP + 0.2, c = 0x24201f) => add(B(0.025, H - y, 0.025, x, y, z, steel), M(G.cone, toon(c), [x, y - 0.1, z], [0.48, 0.36, 0.48]), M(G.sph, glow(0xffe2b0), [x, y - 0.32, z], 0.1));
        const sign = (text, x, y, z, color) => {
          const l = label(text, { kind: "sign", size: 0.3, color: color ?? T.ui["--text"], plate: T.ui["--card"] + "ee", edge: (color ?? T.ui["--gold"]) + "88" });
          l.position.set(x, y, z);
          add(l);
        };
        const palm = (x, z, k = 1.8) => {
          const pl = plant(T);
          pl.scale.setScalar(k);
          pl.position.set(x, 0, z);
          add(pl);
        };
        const sofa = (x, z, ry, len, c = 0x556b5d) => {
          const g = new THREE.Group();
          g.position.set(x, 0, z);
          g.rotation.y = ry;
          g.add(B(len, 0.34, 0.9, 0, 0.12, 0, c, 0.03), B(len, 0.55, 0.2, 0, 0.4, -0.38, c, 0.03));
          for (const sd of [-1, 1]) g.add(B(0.22, 0.5, 0.9, sd * (len / 2 - 0.11), 0.2, 0, c, 0.03));
          add(g);
        };
        // ── the mood and the shell ──
        scene.background = new THREE.Color(0x1c1411);
        scene.fog = new THREE.Fog(0x1c1411, 70, 130);
        hemi.color.setHex(0xffe6cc);
        hemi.groundColor.setHex(0x6a5040);
        const brick = (len) =>
          toon(0xffffff, {
            map: tex(256, 256, (g, w, h) => {
              let sd = 7;
              const r = () => ((sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296);
              g.fillStyle = "#927f6c";
              g.fillRect(0, 0, w, h);
              for (let row = 0; row < 8; row++)
                for (let c = -1; c < 4; c++) {
                  const k = r();
                  g.fillStyle = `hsl(${12 + r() * 10},${k > 0.93 ? 16 : 40 + r() * 16}%,${k < 0.12 ? 26 : 34 + r() * 11}%)`;
                  g.fillRect(c * 64 + (row % 2 ? 32 : 0) + 2, row * 32 + 2, 60, 28);
                }
            }, [len / 2.4, H / 2.4]),
          });
        add(B(W + 1.2, 0.9, D + 1.2, 0, -1.02, zc, 0x2a211c), M(G.box, toon(0xffffff, { map: floorTex(["#a9743f", "#9c6936", "planks"], [W / 3, D / 3]) }), [0, -0.05, zc], [W, 0.1, D]));
        add(B(W + 1.2, H, 0.6, 0, 0, zB - 0.3, brick(W)), B(0.6, H, D + 0.6, x0 - 0.3, 0, zc, brick(D)), B(W + 1.2, 0.3, 0.8, 0, H, zB - 0.3, steel), B(0.8, 0.3, D + 0.6, x0 - 0.3, H, zc, steel));
        // the two walls and the ceiling the draft leaves out are planes that face inwards: the overview and free fly see
        // through them from outside, walk view is inside a closed hall
        add(M(G.plane, brick(D), [x1, H / 2, zc], [D, H, 1], [0, -Math.PI / 2, 0]), M(G.plane, brick(W), [0, H / 2, zF], [W, H, 1], [0, Math.PI, 0]), M(G.plane, toon(0x241a15), [0, H, zc], [W, D, 1], [Math.PI / 2, 0, 0]));
        // tall steel windows with late sun, and the light they throw on the floor
        const winM = new THREE.MeshBasicMaterial({
          map: tex(64, 128, (g) => {
            const gr = g.createLinearGradient(0, 0, 0, 128);
            gr.addColorStop(0, "#ffd9a0");
            gr.addColorStop(0.55, "#ffb777");
            gr.addColorStop(1, "#ff9a6b");
            g.fillStyle = gr;
            g.fillRect(0, 0, 64, 128);
          }),
        });
        const patchM = glow(0xffb060, { transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false });
        const win = (x, z, side, w = 4.6, y0 = 3.6, h = 3.4) => {
          const g = new THREE.Group();
          g.position.set(x, 0, z);
          g.rotation.y = side ? Math.PI / 2 : 0;
          g.add(B(w, h, 0.06, 0, y0, 0, winM), M(G.disc, winM, [0, y0 + h, 0.03], [w / 2, w / 2, 1]));
          for (let k = 0; k <= 4; k++) g.add(B(0.08, h + (k === 2 ? w / 2 : k % 4 ? w * 0.43 : 0), 0.1, -w / 2 + (k * w) / 4, y0, 0.05, steel));
          for (let k = 0; k <= 3; k++) g.add(B(w, 0.08, 0.1, 0, y0 + (k * h) / 3, 0.05, steel));
          g.add(B(w + 0.5, 0.16, 0.4, 0, y0 - 0.16, 0.1, 0x3a2f28));
          add(g);
          if (side) return;
          const a = y0 / 34,
            b = (y0 + h + w / 2) / 34,
            q = new THREE.BufferGeometry();
          q.setAttribute("position", new THREE.Float32BufferAttribute([x - w / 2 + 12 * a, 0.02, z + 20 * a, x + w / 2 + 12 * a, 0.02, z + 20 * a, x + w / 2 + 12 * b, 0.02, z + 20 * b, x - w / 2 + 12 * b, 0.02, z + 20 * b], 3));
          q.setIndex([0, 2, 1, 0, 3, 2]);
          add(new THREE.Mesh(q, patchM));
        };
        const mzX = x0 + 0.4 + st.SW / 2, // mezzanine centre
          mzZ = zB + st.SD / 2;
        for (let x = x0 + st.SW + 5; x < x1 - 3; x += 7.5) win(x, zB + 0.02, 0);
        win(x0 + 0.02, zB + st.SD + 3.5, 1, 4.4);
        for (const k of [0.3, 0.68]) {
          const z = zB + D * k;
          add(B(W, 0.3, 0.22, 0, H - 0.5, z, steel), B(W, 0.1, 0.16, 0, H - 1.0, z, steel));
          for (let x = x0 + 1.5; x < x1; x += 3.1) add(B(0.08, 0.5, 0.08, x, H - 1.0, z, steel));
        }
        {
          const neon = new THREE.Mesh(G.plane, new THREE.MeshBasicMaterial({ transparent: true, map: tex(512, 128, (g) => { g.font = "700 84px system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.shadowColor = "#ff7ab8"; g.shadowBlur = 18; g.fillStyle = "#ff7ab8"; g.fillText("ship it ✦", 256, 66); }) }));
          neon.scale.set(3.4, 0.85, 1);
          neon.position.set(x1 - RBW - 3.5, 5.6, zB + 0.03);
          add(neon);
        }
        // ── mezzanine: the Monitor room on top (the shared Monitor room, lifted), a library below ──
        add(B(st.SW, 0.3, st.SD, mzX, TOP - 0.42, mzZ, 0x3a2f28));
        for (const x of [mzX + st.SW / 2 - 0.2, mzX]) add(B(0.22, TOP - 0.4, 0.22, x, 0, zB + st.SD - 0.15, steel));
        for (let k = 0; k <= Math.round(st.SW / 1.2); k++) add(B(0.06, 1.0, 0.06, mzX - st.SW / 2 + 0.1 + (k * (st.SW - 0.2)) / Math.round(st.SW / 1.2), TOP, zB + st.SD - 0.05, steel));
        add(B(st.SW, 0.07, 0.09, mzX, TOP + 1.0, zB + st.SD - 0.05, steel), B(st.SW - 0.2, 0.8, 0.03, mzX, TOP + 0.1, zB + st.SD - 0.05, glow(0xffe8cf, { transparent: true, opacity: 0.14, depthWrite: false })));
        for (let k = 0; k <= 5; k++) add(B(0.06, 1.0, 0.06, mzX + st.SW / 2 - 0.05, TOP, zB + st.SD - 0.05 - k * ((st.SD - 2.2) / 5), steel));
        add(B(0.09, 0.07, st.SD - 2.2, mzX + st.SW / 2 - 0.05, TOP + 1.0, zB + st.SD / 2 + 1.1, steel));
        for (let k = 0; k < 10; k++) add(B(0.7, 0.1, 1.6, mzX + st.SW / 2 + 0.35 + k * 0.7, TOP - 0.38 - k * 0.38, zB + 1.0, wood)); // stairs along the back wall
        for (let k = 0; k < 3; k++) {
          const bs = bookshelf(T);
          bs.position.set(mzX - st.SW / 2 + 2.2 + k * 3.4, 0, zB + 0.45);
          add(bs);
        }
        {
          const bb = kitProp(T, "seat");
          bb.position.set(mzX + 2.5, 0, zB + 3.6);
          add(bb);
        }
        // ── kitchen along the back wall on the right, with its bar ──
        const kX = x1 - RBW / 2 - 0.3,
          kL = RBW - 2;
        add(B(kL, 1.05, 1, kX, 0, zB + 0.6, 0x2f4a43, 0.02), B(kL + 0.2, 0.09, 1.1, kX, 1.05, zB + 0.6, 0xc79a66), B(1.4, 2.7, 1.2, x1 - 1.1, 0, zB + 0.7, 0xdfe3e6, 0.02), B(0.06, 1.1, 0.05, x1 - 1.65, 1.1, zB + 1.32, 0x9aa3ad));
        add(B(0.8, 0.75, 0.6, kX - kL / 2 + 0.9, 1.14, zB + 0.6, 0x23232b), B(0.3, 0.08, 0.02, kX - kL / 2 + 0.9, 1.6, zB + 0.92, glow(0x3ecf8e)), B(kL - 2, 0.08, 0.5, kX - 0.6, 3.0, zB + 0.3, wood));
        for (let k = 0; k < 8; k++) add(M(G.cyl, toon([0xf5f3ee, 0xd9534f, 0x4f8cff, 0xf2c14e, 0x3ecf8e][k % 5]), [kX - kL / 2 + 0.8 + k * 1.05, 3.18, zB + 0.3], [0.1, 0.2, 0.1]));
        const iZ = zB + 4.0;
        add(B(kL - 3.6, 1.05, 1.2, kX - 0.4, 0, iZ, 0xf1ece4, 0.02), B(kL - 3.3, 0.1, 1.4, kX - 0.4, 1.05, iZ, wood));
        for (let k = 0; k < 4; k++) add(M(G.cyl, toon(0xc79a66), [kX - 2.8 + k * 1.6, 0.76, iZ + 1.25], [0.27, 0.08, 0.27], [0, 0, 0], 0.04), M(G.cyl, steel, [kX - 2.8 + k * 1.6, 0.37, iZ + 1.25], [0.04, 0.74, 0.04]));
        add(M(G.sph, toon(0xf5a524), [kX + 0.5, 1.3, iZ], 0.16), M(G.sph, toon(0xd9534f), [kX + 0.8, 1.3, iZ + 0.2], 0.16), M(G.cyl, toon(0xf5f3ee), [kX + 0.6, 1.18, iZ + 0.1], [0.3, 0.06, 0.3]));
        for (const dx of [-2.4, -0.4, 1.6]) pendant(kX + dx, iZ, 3.4, 0x2f4a43);
        sign("Bếp · quầy bar", kX - 0.4, 3.9, iZ);
        WK.zones.push({ name: "Bếp", x0: x1 - RBW, z0: zB, x1, z1: Math.min(-0.3, iZ + 3) });
        // ── the glass room at the front right: the PM room ──
        {
          const gx0 = x1 - RBW + 1.6,
            gx1 = x1 - 0.5,
            gz0 = zF - 8.6,
            gz1 = zF - 0.6,
            GH = 3.5,
            mx = (gx0 + gx1) / 2,
            mz = (gz0 + gz1) / 2,
            gl = glow(0xd6ecff, { transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide }),
            door = [gx0 + 2.2, gx0 + 3.6]; // the gap in the pane that faces the hall
          add(B(gx1 - gx0, 0.03, gz1 - gz0, mx, 0.0, mz, 0x3f4d5a), B(0.06, GH, gz1 - gz0, gx0, 0, mz, gl), B(door[0] - gx0, GH, 0.06, (gx0 + door[0]) / 2, 0, gz0, gl), B(gx1 - door[1], GH, 0.06, (door[1] + gx1) / 2, 0, gz0, gl));
          for (const [x, z] of [[gx0, gz0], [gx1, gz0], [gx0, gz1], [gx1, gz1], [gx0, mz], [door[0], gz0], [door[1], gz0]]) add(B(0.14, GH, 0.14, x, 0, z, steel));
          add(B(gx1 - gx0, 0.14, 0.14, mx, GH, gz0, steel), B(0.14, 0.14, gz1 - gz0, gx0, GH, mz, steel), B(0.14, 0.14, gz1 - gz0, gx1, GH, mz, steel), B(gx1 - gx0, 0.14, 0.14, mx, GH, gz1, steel));
          add(B(4.2, 0.1, 1.7, mx + 0.6, 0.72, mz + 0.9, 0xd9a05b, 0.03), B(3.4, 0.72, 0.12, mx + 0.6, 0, mz + 0.9, wood));
          for (const dx of [-1.4, 0, 1.4]) for (const sd of [-1, 1]) add(B(0.5, 0.08, 0.5, mx + 0.6 + dx, 0.42, mz + 0.9 + sd * 1.35, 0x8f6238, 0.06), B(0.07, 0.42, 0.07, mx + 0.6 + dx, 0, mz + 0.9 + sd * 1.35, steel));
          add(B(3.2, 1.5, 0.05, mx + 0.6, 1.0, gz1 - 0.1, 0xf4f1ea, 0.02));
          pendant(mx + 0.6, mz + 0.9, 2.9, 0xf2c14e);
          sign("Phòng PM", mx, GH + 0.7, gz0);
          const g = new THREE.Group();
          g.position.set(mx, 0, mz);
          add(g);
          WK.pmRoom = g;
          WK.pmSpawn = new THREE.Vector3((door[0] + door[1]) / 2 - mx, 0, gz0 + 1.3 - mz); // just inside the door
          WK.zones.push({ name: "Phòng PM", x0: gx0, z0: gz0, x1: gx1, z1: gz1 });
        }
        return {
          lobbyX: x0, stationX: mzX - st.SW / 2, stationY: TOP, stationZ: mzZ, room: () => null,
          yardX: x0 + LBW / 2 - 0.4, yardZ: GAP + 3.9, yardW: 12, yardD: 7.4, yardName: "Góc sofa",
          open: true, ceiling: H, pmFace: Math.PI,
          // the clusters: a rug in two tones, rows of desks under pendant lamps, a hanging name
          rooms() {
            let look = 0;
            const cat = kitProp(T, "pet");
            cat.position.set(x0 + LBW + 1.2, 0, GAP / 2 + 3.2);
            add(cat);
            for (const h of hoods) {
              const rw = h.w + 2.2,
                rd = h.d + 1.6,
                rx = h.x + h.w / 2 - 0.3,
                rz = h.z + h.d / 2,
                hx = "#" + new THREE.Color(h.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
              add(rug(rw, rd, rx, rz, new THREE.Color(h.hue).lerp(new THREE.Color(0x3a2a22), 0.35).getHex(), 0.004), rug(rw - 0.7, rd - 0.7, rx, rz, new THREE.Color(h.hue).lerp(new THREE.Color(0xf1e6d6), 0.55).getHex(), 0.008));
              roomCenters.push({ name: h.p.proj.name, pos: new THREE.Vector3(rx, 0.6, rz), zoom: Math.min(1.5, 30 / Math.max(rw, rd)) });
              WK.zones.push({ name: h.p.proj.name, x0: rx - rw / 2, z0: rz - rd / 2, x1: rx + rw / 2, z1: rz + rd / 2 });
              const rl = label(h.p.proj.name, { kind: "room", color: hx, size: 0.7, plate: T.ui["--card"] + "dd", edge: hx + "88", font: `800 44px "${FONT}", sans-serif` });
              rl.position.set(rx, 4.9, rz - rd / 2 + 0.5);
              add(rl);
              for (const r of h.rows) {
                const C2 = new THREE.Group(),
                  n = r.wt.agents.length;
                C2.position.set(h.x + r.x, 0, h.z + r.z);
                C2.rotation.y = r.col ? Math.PI / 2 : 0; // a column faces the room
                add(C2);
                C2.userData.wt = r.wt.name;
                anchors.set(r.wt.name, C2);
                r.wt.agents.forEach((a) => ((a.branch = r.wt.branch), (a.room = h.p.proj.name)));
                r.wt.agents.forEach((a, k) => {
                  addAgent(T, a, C2, r.col ? -k * STEP : k * STEP, 0, false, look + k * 5);
                  const wx = h.x + r.x + (r.col ? 0.8 : k * STEP),
                    wz = h.z + r.z + (r.col ? k * STEP : 0.8);
                  pendant(wx, wz);
                });
                look += 4;
                const span = (Math.max(1, n) - 1) * STEP;
                sign(`${r.wt.name}  ·  ${r.wt.branch}`, h.x + r.x + (r.col ? -0.2 : span / 2), 3.5, h.z + r.z + (r.col ? span / 2 : -0.5));
                r.wt.ports.forEach(([port, cmd], pi) => {
                  const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                  l.position.set(h.x + r.x + (r.col ? -0.9 : -1.3), 1.6 - pi * 0.5, h.z + r.z + (r.col ? -1.2 : -0.6));
                  add(l);
                });
              }
              palm(rx + rw / 2 + 0.7, rz + rd / 2 - 0.6, 1.7);
              // idle agents walk to the bar for coffee, to the cat, and to the sofas
              spots.set(h.p.proj.name, { coffee: new THREE.Vector3(kX - 0.4, 0, iZ + 2.1), cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)), catObj: cat, sofa: [new THREE.Vector3(x0 + LBW / 2 - 1.2, 0, GAP + 2.9), new THREE.Vector3(x0 + LBW / 2 + 0.6, 0, GAP + 2.9)] });
            }
            const bs = bookshelf(T);
            bs.position.set(x0 + LBW + 0.6, 0, GAP + 6.5);
            bs.rotation.y = Math.PI / 2;
            add(bs);
            palm(x0 + LBW + 0.9, -1.2, 2);
            palm(x1 - RBW - 0.6, GAP + 1.2, 1.9);
            palm(x1 - 1.2, -1.4, 2);
            WK.zones.push({ name: "Lối đi", x0, z0: 0, x1, z1: GAP });
          },
          // the sofa corner in front of the mezzanine: background sessions sit here
          yard(T2, R, LWd, LDp) {
            const at = (x, z) => [R.position.x + x, R.position.z + z];
            add(rug(LWd - 0.6, LDp - 1.0, ...at(0, 0), 0x7a3b3b, 0.004));
            sofa(...at(0, -LDp / 2 + 1.1), 0, 4.2);
            sofa(...at(-LWd / 2 + 1.0, 0.6), Math.PI / 2, 3.0);
            add(M(G.cyl, wood, [R.position.x + 0.2, 0.3, R.position.z + 0.6], [0.8, 0.06, 0.8], [0, 0, 0], 0.04), M(G.cyl, toon(0x6a4526), [R.position.x + 0.2, 0.14, R.position.z + 0.6], [0.08, 0.28, 0.08]));
            add(B(0.06, 2.6, 0.06, ...[R.position.x - LWd / 2 + 0.7, 0, R.position.z - LDp / 2 + 0.9], steel), M(G.cone, toon(0xf2c14e), [R.position.x - LWd / 2 + 0.7, 2.75, R.position.z - LDp / 2 + 0.9], [0.42, 0.42, 0.42]));
            palm(R.position.x + LWd / 2 + 0.2, R.position.z - LDp / 2 + 0.6, 2);
            const l = label("Góc sofa · chạy nền", { kind: "sign", size: 0.3, color: T2.ui["--text"], plate: T2.ui["--card"] + "ee", edge: T2.ui["--gold"] + "88" });
            l.position.set(0, 3.0, 0);
            R.add(l);
            yard.forEach((a) => (a.room = "yard"));
            yard.forEach((a, i) => addAgent(T2, a, R, i % 2 ? -1.0 : 3.0, i % 2 ? 2.4 : 0.6 + Math.floor(i / 2) * 1.6, true, 40 + i));
          },
          // the lobby by the door on the left wall: logo, reception, the courier waiting
          lobby(T2) {
            const dz = zF - 3.2, // door
              lz = zF - 6.2;
            add(B(0.12, 3.5, 2.2, x0 + 0.06, 0, dz, 0x2f4a43), B(0.14, 0.9, 2.2, x0 + 0.07, 3.5, dz, winM), B(0.2, 4.5, 0.16, x0 + 0.1, 0, dz - 1.2, steel), B(0.2, 4.5, 0.16, x0 + 0.1, 0, dz + 1.2, steel), M(G.sph, toon(0xd9b26a), [x0 + 0.2, 1.7, dz - 0.8], 0.08), B(2.4, 0.03, 1.6, x0 + 1.4, 0.0, dz, 0x4a4038));
            const logo = new THREE.Mesh(G.plane, new THREE.MeshBasicMaterial({ map: tex(512, 160, (g, w, h) => { g.fillStyle = T2.ui["--card"]; g.fillRect(0, 0, w, h); g.fillStyle = T2.ui["--acc"]; g.fillRect(28, 44, 72, 72); g.fillStyle = "#fff"; g.font = `800 30px ui-monospace, monospace`; g.fillText(">_", 42, 92); g.font = `800 52px "${FONT}", sans-serif`; g.fillText("ikeTerm", 124, 84); g.fillStyle = "#ffffffaa"; g.font = `500 22px "${FONT}", sans-serif`; g.fillText("agents at work", 126, 120); }) }));
            logo.scale.set(5.2, 1.6, 1);
            logo.position.set(x0 + 0.04, 4.4, lz);
            logo.rotation.y = Math.PI / 2;
            add(logo, B(0.1, 1.8, 5.5, x0 + 0.02, 3.5, lz, 0x14131a));
            add(B(0.9, 1.05, 3.2, x0 + 3.4, 0, lz, wood, 0.02), B(1.05, 0.08, 3.4, x0 + 3.4, 1.05, lz, 0x2f4a43), B(0.04, 0.5, 3.2, x0 + 3.87, 0.4, lz, 0xf5a524));
            add(B(0.06, 2.0, 0.06, x0 + 0.9, 0, zF - 1.0, steel)); // coat rack
            {
              const bk = new THREE.Group(); // a bicycle against the front wall
              bk.position.set(x0 + 7.2, 0, zF - 0.7);
              bk.rotation.y = 0.2;
              for (const sd of [-1, 1]) bk.add(M(G.tor, toon(0x1c1c22), [sd * 0.62, 0.48, 0], [0.46, 0.46, 0.46]));
              bk.add(M(G.box, toon(0xd9534f), [0, 0.82, 0], [1.1, 0.06, 0.06], [0, 0, 0.12]), M(G.box, toon(0xd9534f), [-0.25, 0.62, 0], [0.75, 0.06, 0.06], [0, 0, -0.75]), M(G.box, toon(0xd9534f), [0.25, 0.62, 0], [0.75, 0.06, 0.06], [0, 0, 0.85]), M(G.box, toon(0x23232b), [-0.3, 0.98, 0], [0.3, 0.07, 0.14]), M(G.box, toon(0x23232b), [0.52, 1.02, 0], [0.06, 0.06, 0.5]));
              add(bk);
            }
            palm(x0 + 1.0, zF - 8.4, 1.9);
            const rl = label("Sảnh · lễ tân", { kind: "room", color: T2.ui["--gold"], size: 0.7, plate: T2.ui["--card"] + "dd", edge: T2.ui["--gold"] + "88", font: `800 44px "${FONT}", sans-serif` });
            rl.position.set(x0 + 3.6, 3.6, lz + 1.4);
            add(rl);
            roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(x0 + 5.5, 0.6, zF - 4.4), zoom: 1.5 });
            WK.zones.push({ name: "Sảnh", x0, z0: zF - 8.8, x1: x0 + LBW - 0.5, z1: zF });
            const hub = new THREE.Group();
            add(hub);
            courier = makeCourier(T2, hub, x0 + 6.4, zF - 3.4);
          },
          // the Monitor room's courier waits at the foot of the stairs, not on the mezzanine
          done() {
            if (!mcourier) return;
            world.updateMatrixWorld(true);
            const hub = new THREE.Group();
            add(hub);
            hub.attach(mcourier.group);
            mcourier.group.position.set(mzX + st.SW / 2 + 3.2, 0, zB + 3.4);
            mcourier.group.rotation.set(0, 0, 0);
            mcourier.home = mcourier.group.localToWorld(new THREE.Vector3());
          },
        };
      },
    },
  };
  let walkMapChips = null;

  // ---------- draw calls: merge what never changes (sandbox patch, spec section 7) ----------
  // The world is built from about 2,300 small meshes, each with its own material object, so each is one draw call.
  // After a build, everything that never changes is merged: meshes whose materials differ only in colour become one
  // mesh, with the colour moved into the vertices. A wall, a fence post and a desk leg end up in the same draw call.
  // The originals stay in the graph (the floor plan, picking and disposal still read them) but move to a layer the
  // cameras do not draw. Characters are merged per moving part (body, head, each arm), so they still bob, nod and type.
  // The work is cut into slices of a few milliseconds, so a build never adds one long block to the main thread.
  const matKey = (m) =>
    [m.type, m.map?.uuid, m.gradientMap?.uuid, m.side, m.transparent && m.opacity, m.depthWrite, m.depthTest, m.blending, m.alphaTest, m.emissive?.getHex(), m.toneMapped, m.fog, m.flatShading].join("|");
  const batchM4 = new THREE.Matrix4(),
    batchM4b = new THREE.Matrix4(),
    batchN3 = new THREE.Matrix3(),
    batchBox = new THREE.Box3();
  /**
   * Merges `list` (meshes whose materials differ only in colour) into one mesh in the space of `parent`.
   * It writes straight into the final arrays: no clone per mesh, so a build leaves no pile of garbage to collect later.
   */
  function batchInto(parent, list) {
    if (list.length < 2) return 0;
    let nv = 0,
      ni = 0,
      noNormal = false;
    for (const o of list) {
      const g = o.geometry;
      nv += g.attributes.position.count;
      ni += g.index ? g.index.count : g.attributes.position.count;
    }
    const pos = new Float32Array(nv * 3),
      nor = new Float32Array(nv * 3),
      uv = new Float32Array(nv * 2),
      col = new Float32Array(nv * 3),
      idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    const inv = batchM4.copy(parent.matrixWorld).invert(),
      m = batchM4b,
      e = m.elements,
      f = batchN3.elements;
    let v0 = 0,
      i0 = 0;
    for (const o of list) {
      const g = o.geometry,
        P = g.attributes.position,
        N = g.attributes.normal,
        U = g.attributes.uv,
        I = g.index,
        n = P.count,
        c = o.material.color;
      m.multiplyMatrices(inv, o.matrixWorld);
      batchN3.getNormalMatrix(m);
      if (!N) noNormal = true;
      for (let i = 0; i < n; i++) {
        const k = (v0 + i) * 3,
          x = P.getX(i),
          y = P.getY(i),
          z = P.getZ(i);
        pos[k] = e[0] * x + e[4] * y + e[8] * z + e[12];
        pos[k + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
        pos[k + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
        if (N) {
          const a = N.getX(i),
            b = N.getY(i),
            d = N.getZ(i),
            nx = f[0] * a + f[3] * b + f[6] * d,
            ny = f[1] * a + f[4] * b + f[7] * d,
            nz = f[2] * a + f[5] * b + f[8] * d,
            l = Math.hypot(nx, ny, nz) || 1;
          nor[k] = nx / l;
          nor[k + 1] = ny / l;
          nor[k + 2] = nz / l;
        }
        if (U) {
          uv[(v0 + i) * 2] = U.getX(i);
          uv[(v0 + i) * 2 + 1] = U.getY(i);
        }
        col[k] = c ? c.r : 1;
        col[k + 1] = c ? c.g : 1;
        col[k + 2] = c ? c.b : 1;
      }
      const count = I ? I.count : n,
        flip = m.determinant() < 0; // a mirrored part: its triangles are written the other way round
      for (let t = 0; t < count; t += 3) {
        const a = I ? I.getX(t) : t,
          b = I ? I.getX(t + 1) : t + 1,
          d = I ? I.getX(t + 2) : t + 2;
        idx[i0 + t] = v0 + a;
        idx[i0 + t + 1] = v0 + (flip ? d : b);
        idx[i0 + t + 2] = v0 + (flip ? b : d);
      }
      v0 += n;
      i0 += count;
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    merged.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    merged.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    merged.setAttribute("color", new THREE.BufferAttribute(col, 3));
    merged.setIndex(new THREE.BufferAttribute(idx, 1));
    if (noNormal) merged.computeVertexNormals();
    const mat = list[0].material.clone();
    mat.color?.set(0xffffff);
    mat.vertexColors = true;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.userData.batch = true;
    parent.add(mesh);
    for (const o of list) o.layers.set(1);
    return list.length - 1;
  }
  /** Opaque meshes always; see-through ones only when they lie flat on the floor (zone tints and lines), where draw order cannot show. */
  const batchable = (o) => {
    if (!o.isMesh || o.isSkinnedMesh || o.userData.batch || o.layers.mask !== 1 || Array.isArray(o.material) || !o.geometry.attributes.position) return false;
    if (!o.material.transparent) return true;
    batchBox.setFromObject(o);
    return batchBox.max.y - batchBox.min.y < 0.12;
  };
  /** A character's groups to merge: per joint (the groups the scene rotates) and per kind of material. */
  function batchChibiGroups(rig, out) {
    const joints = new Set([rig.g, rig.body, rig.head, ...rig.arms]),
      groups = new Map();
    (function walk(o, joint) {
      if (!o.visible) return;
      if (joints.has(o)) joint = o;
      // a face is a painted texture that blink() swaps: it stays its own mesh
      if (batchable(o) && !o.material.map) {
        const k = joint.uuid + matKey(o.material);
        (groups.get(k) ?? groups.set(k, { parent: joint, list: [] }).get(k)).list.push(o);
      }
      for (const c of o.children) walk(c, joint);
    })(rig.g, rig.g);
    out.push(...groups.values());
  }
  let batchRun = 0;
  function officeBatch() {
    const run = ++batchRun,
      t0 = performance.now(),
      queue = [];
    world.updateMatrixWorld(true);
    const skip = new Set(pickable);
    for (const it of [...agents3d, ...extras()]) {
      for (const o of [it.hud, it.ch?.g, it.glow, it.rune, it.lamp, it.aura]) if (o) skip.add(o);
      if (it.ch?.g && !WK.people) batchChibiGroups(it.ch, queue); // in people mode the chibis are hidden: nothing to merge
    }
    for (const f of flames) skip.add(f);
    for (const sp of spots.values()) if (sp.catObj) skip.add(sp.catObj);
    const groups = new Map();
    (function walk(o) {
      if (skip.has(o) || !o.visible) return;
      if (batchable(o)) {
        const k = matKey(o.material);
        (groups.get(k) ?? groups.set(k, { parent: world, list: [] }).get(k)).list.push(o);
      }
      for (const c of o.children) walk(c);
    })(world);
    queue.push(...groups.values());
    WK.batch = { saved: 0, ms: performance.now() - t0, longest: performance.now() - t0, slices: 1, done: false };
    // big groups are cut so that no single merge takes long
    const jobs = [];
    for (const g of queue) for (let i = 0; i < g.list.length; i += 250) jobs.push({ parent: g.parent, list: g.list.slice(i, i + 250) });
    const step = () => {
      if (run !== batchRun) return; // the world was rebuilt meanwhile: this queue is stale
      const t = performance.now();
      while (jobs.length && performance.now() - t < 6) {
        const j = jobs.pop();
        WK.batch.saved += batchInto(j.parent, j.list);
      }
      const d = performance.now() - t;
      WK.batch.ms += d;
      WK.batch.longest = Math.max(WK.batch.longest, d);
      invalidate();
      if (jobs.length) {
        WK.batch.slices++;
        later(step, 0);
      } else WK.batch.done = true;
    };
    later(step, 0);
  }

  // ---------- people (sandbox patch): realistic avatars instead of chibis ----------
  // The avatars are Microsoft Rocketbox (MIT), in 2026-11-18-office-walk-assets.js next to the page (not in git). The
  // scene keeps every chibi rig, because its code moves and poses them; in people mode the rig is hidden and a person
  // rides on it, so walks, bobbing, status marks and cards all still work. Desks are raised to a person's height.
  const PEOPLE = {
    Business_Male_07: "Nam · sơ mi trắng",
    Male_Adult_04: "Nam · hoodie",
    Male_Adult_09: "Nam · áo thun đen",
    Male_Adult_06: "Nam · áo đỏ",
    Male_Adult_12: "Nam · áo khoác jean",
    Female_Adult_01: "Nữ · áo hồng",
    Female_Adult_08: "Nữ · áo xám",
  };
  const PPL = { ready: null, loaded: false, AV: {}, CLIP: {}, TEX: {}, list: [], run: 0 };
  const SIT = { busy: "sit_table_breathe_01", waiting: "sit_table_idle_look_around", shell: "sit_table_idle_look_around", stuck: "sit_table_idle_scratch_head", idle: "sit_table_breathe_01" };
  function peopleLoad() {
    return (PPL.ready ??= (async () => {
      if (!window.WALK)
        await new Promise((ok, no) => {
          const sc = document.createElement("script");
          sc.src = "2026-11-18-office-walk-assets.js";
          sc.onload = ok;
          sc.onerror = () => no(new Error("missing avatar file"));
          document.head.append(sc);
        });
      const [fbx, su] = await Promise.all([import("three/addons/loaders/FBXLoader.js"), import("three/addons/utils/SkeletonUtils.js")]);
      PPL.FBXLoader = fbx.FBXLoader;
      PPL.clone = su.clone;
      PPL.texL = new THREE.TextureLoader();
      PPL.loaded = true;
    })());
  }
  const personTex = (k) => (PPL.TEX[k] ??= Object.assign(PPL.texL.load(window.WALK.tex[k]), { colorSpace: THREE.SRGBColorSpace }));
  /** A fresh copy of avatar `id`, 1.75 units tall times `k`, with its mixer. */
  function person(id, k = 1) {
    if (!PPL.AV[id]) {
      const warn = console.warn;
      console.warn = () => {}; // the FBX names TGA files that are not shipped; the maps are set just below
      const root = new PPL.FBXLoader(new THREE.LoadingManager()).parse(Uint8Array.from(atob(window.WALK.fbx[id]), (c) => c.charCodeAt(0)).buffer, "");
      console.warn = warn;
      for (const c of [...root.children]) if (c.isLight) root.remove(c);
      root.traverse((n) => {
        if (!n.isSkinnedMesh) return;
        n.frustumCulled = false;
        n.material = [].concat(n.material).map((m) => new THREE.MeshLambertMaterial(m.name.endsWith("opacity") ? { map: personTex(m.name), alphaTest: 0.4, side: THREE.DoubleSide } : { map: personTex(m.name) }));
      });
      root.userData.restY = root.getObjectByName("Bip01").position.y;
      PPL.AV[id] = root;
    }
    const root = PPL.clone(PPL.AV[id]);
    root.scale.setScalar(0.01 * k);
    return { id, root, k, mixer: new THREE.AnimationMixer(root), act: {}, cur: "", restY: root.userData.restY };
  }
  function personClip(name, restY) {
    const c = window.WALK.clips[name],
      k = restY / c.rest;
    return (PPL.CLIP[name + k.toFixed(3)] ??= new THREE.AnimationClip(name, c.d, c.tracks.map((t) => (t.n.endsWith(".position") ? new THREE.VectorKeyframeTrack(t.n, t.t, t.v.map((v, i) => (i % 3 === 1 ? v * k : v))) : new THREE.QuaternionKeyframeTrack(t.n, t.t, t.v)))));
  }
  /** Cross-fades a person to clip `name`. */
  function personPlay(p, name, fade = 0.25) {
    if (p.cur === name) return p.act[name];
    const a = (p.act[name] ??= p.mixer.clipAction(personClip(name, p.restY)));
    a.reset().play();
    if (p.cur) p.act[p.cur].crossFadeTo(a, fade, false);
    p.cur = name;
    return a;
  }
  /** Chibi desks are low: in people mode every seated character gets a desk of a person's height and a chair. */
  function peopleDesks() {
    const all = [...agents3d, ...extras()],
      groups = new Set(all.map((it) => it.group));
    for (const it of agents3d) {
      if (it.inYard) continue;
      const k = it.data.helper ? 0.72 : 1;
      for (const c of it.group.children) if (c.isGroup && c !== it.hud && c !== it.ch.g && !groups.has(c)) c.scale.y = it.data.helper ? 1.9 : 1.62;
      const ch = new THREE.Group();
      ch.position.set(0, 0, -0.16 * k);
      ch.scale.setScalar(k);
      ch.add(M(G.box, toon(0x26282c), [0, 0.43, 0], [0.5, 0.07, 0.48], [0, 0, 0], 0.03), M(G.box, toon(0x26282c), [0, 0.74, -0.24], [0.46, 0.55, 0.06], [0, 0, 0], 0.03), M(G.cyl, toon(0x9aa0a8), [0, 0.2, 0], [0.03, 0.4, 0.03]), M(G.cyl, toon(0x17171a), [0, 0.03, 0], [0.26, 0.04, 0.26]));
      it.group.add(ch);
    }
  }
  const pickAvatar = (it) => {
    const ids = Object.keys(PEOPLE).filter((id) => id !== WK.pm); // the PM's character is nobody else's
    return ids[Math.floor(CH.hashOf((it.data.name ?? "") + (it.data.parent ?? "")) * ids.length) % ids.length];
  };
  /** Hides every chibi and puts a person on its rig. Runs after each build, once the avatars are loaded. */
  function peopleApply() {
    const run = ++PPL.run,
      its = [...agents3d, ...extras()];
    peopleLoad().then(
      () => {
        if (run !== PPL.run || !WK.people) return; // rebuilt or switched off while loading
        for (const it of its) {
          const g = it.ch.g;
          for (const c of g.children) if (c !== it.vehicle) c.visible = false;
          const k = it.data.helper ? 0.72 : 1,
            p = person(pickAvatar(it), k);
          p.sit = !it.inYard && !it.data.courier && !it.data.monitor;
          p.root.scale.multiplyScalar(1 / g.scale.x); // the rig is scaled; the person is not
          g.add(p.root);
          g.getWorldPosition(v3p);
          p.x = v3p.x;
          p.z = v3p.z;
          p.late = 0;
          p.mixer.timeScale = 1;
          it.person = p;
        }
        PPL.list = its;
        invalidate();
      },
      () => {
        PPL.ready = null;
        WK.people = false;
        store("office.people", "");
        walkToast("Thiếu file 2026-11-18-office-walk-assets.js cạnh trang này: quay về chibi");
        walkMapChips?.();
        build(T_CUR, false);
      },
    );
  }
  const v3p = new THREE.Vector3();
  /** Once per drawn frame: each person sits, walks or stands by what its rig is doing. Far people move at a third of the rate. */
  function stepPeople(dt, now) {
    const cam = WK.on ? WK.cam : camera;
    let i = 0;
    for (const it of PPL.list) {
      const p = it.person;
      if (!p) continue;
      i++;
      p.late += dt;
      it.ch.g.getWorldPosition(v3p);
      const far = WK.on && v3p.distanceToSquared(cam.position) > 900;
      if (far && (frames + i) % 3) continue;
      const moved = Math.hypot(v3p.x - p.x, v3p.z - p.z) / Math.max(p.late, 1e-3);
      p.x = v3p.x;
      p.z = v3p.z;
      const walking = moved > 0.4,
        sit = p.sit && !walking && !onTrip(it);
      const a = personPlay(p, walking ? "walk_neutral" : sit ? (SIT[it.status] ?? SIT.idle) : it.status === "busy" ? "work_table" : "idle_look_around_01");
      a.timeScale = walking ? Math.min(1.8, Math.max(0.6, moved / (1.4 * p.k))) : 1;
      p.root.position.z = sit ? -0.1 / it.ch.g.scale.x : 0;
      p.mixer.update(p.late);
      p.late = 0;
      if (sit && it.status === "busy") {
        // typing: the sitting clip has still hands
        const t = now / 1000 + i;
        for (const [b, sd] of [["Bip01_L_Hand", 1], ["Bip01_R_Hand", -1]]) {
          const h = (p[b] ??= p.root.getObjectByName(b));
          h.rotation.z += Math.sin(t * 17 + sd) * 0.09;
          h.rotation.x += Math.sin(t * 11 + sd * 2) * 0.05;
        }
      }
    }
  }
  /** Chibis or people: the same data and map, built again. */
  function setPeople(on) {
    if (on === !!WK.people) return;
    const go = () => {
      WK.people = on;
      store("office.people", on ? "1" : "");
      PPL.list = [];
      walkRig = null;
      walkHolder.clear();
      build(T_CUR, false);
      if (WK.on) walkPlayer();
    };
    if (!on) return go();
    walkToast("Đang tải nhân vật người thật…");
    peopleLoad().then(go, () => {
      PPL.ready = null;
      walkToast("Thiếu file 2026-11-18-office-walk-assets.js cạnh trang này");
      walkMapChips?.();
    });
  }
  /** The PM's own character in people mode. */
  function setPm(id) {
    if (!PEOPLE[id] || id === WK.pm) return;
    WK.pm = id;
    store("office.pm", id);
    walkRig = null;
    walkHolder.clear();
    build(T_CUR, false); // nobody else may wear the PM's character
    if (WK.on) walkPlayer();
  }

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
    fly: false, // free fly: the camera leaves the body and passes through everything
    flyPos: new THREE.Vector3(),
    pinned: 0, // seconds a movement key has been held without moving
    next: -1,
  });
  const walkMoving = () =>
    WK.keys.w || WK.keys.a || WK.keys.s || WK.keys.d || WK.keys.arrowup || WK.keys.arrowdown || WK.keys.arrowleft || WK.keys.arrowright || (WK.fly && (WK.keys[" "] || WK.keys.c));
  WK.live = () => WK.on && (walkMoving() || performance.now() < WK.until);
  const walkWake = (ms = 400) => {
    WK.until = performance.now() + ms;
    invalidate();
  };

  // Quality steps down by itself (spec 7.3). Level 1 draws at device pixel ratio 1; level 2 also draws walk view at 30
  // frames per second. Down after one second of long frames; up again after `wait` of short work, and the wait doubles
  // each time a step up is undone at once, so a slow machine settles instead of flickering between levels.
  Object.assign(WK.q, { ema: 16, work: 2, slow: 0, calm: 0, last: 0, wait: 20000, upAt: -1e9 });
  function walkSetQuality(level) {
    const q = WK.q;
    if (level < q.level) q.upAt = performance.now();
    else if (performance.now() - q.upAt < 10000) q.wait = Math.min(q.wait * 2, 300000); // the step up did not hold
    q.level = level;
    q.slow = q.calm = 0;
    q.ema = 16;
    q.work = Math.min(q.work, 6);
    renderer.setPixelRatio(level >= 1 ? 1 : Math.min(devicePixelRatio, 2));
    resize();
    walkUi.dataset.q = level || "";
  }
  /** Once per drawn frame in walk view: `work` is the time this frame's script took. */
  function walkQuality(now, work) {
    const q = WK.q,
      gap = now - q.last;
    q.last = now;
    if (!WK.live() || gap > 250) return; // not drawing continuously, or the tab was away
    q.ema += (gap - q.ema) * 0.1;
    q.work += (work - q.work) * 0.1; // averaged: one long frame (a collection, a label layout) is not a slow machine
    // long frames while uncapped, or script that alone eats most of a frame
    q.slow = (q.level < 2 && q.ema > 24) || q.work > 14 ? q.slow + gap : 0;
    q.calm = q.work < 6 && (q.level === 2 || q.ema < 19) ? q.calm + gap : 0;
    if (q.slow > 1000 && q.level < 2) walkSetQuality(q.level + 1);
    else if (q.calm > q.wait && q.level > 0) walkSetQuality(q.level - 1);
  }

  // The player: one fixed chibi, never an agent's look. ponytail: reuses the scene's chibi style; a reserved skin comes with the skin work.
  const walkHolder = new THREE.Group();
  let walkRig = null;
  function walkPlayer() {
    if (walkRig) return;
    const shadow = M(G.disc, glow(0x000000, { transparent: true, opacity: 0.28, depthWrite: false }), [0, 0.02, 0], [0.55, 0.55, 1], [-Math.PI / 2, 0, 0]);
    const tag = label("Bạn · PM", { kind: "staff", size: 0.3, color: "#14110f", plate: "#ffd9a8", edge: "#ffd9a8" });
    if (WK.people) {
      if (!PPL.loaded) return void peopleLoad().then(() => WK.on && WK.people && walkPlayer(), () => {});
      WK.pm ??= PEOPLE[store("office.pm")] ? store("office.pm") : "Business_Male_07";
      const p = person(WK.pm);
      for (const n of ["idle_neutral_01", "walk_neutral", "run_neutral"]) {
        p.act[n] = p.mixer.clipAction(personClip(n, p.restY));
        p.act[n].play();
        p.act[n].setEffectiveWeight(n === "idle_neutral_01" ? 1 : 0);
      }
      p.cur = "idle_neutral_01";
      walkRig = { g: p.root, human: p };
      shadow.scale.set(0.4, 0.4, 1);
      tag.position.set(0, 2.05, 0);
      walkHolder.add(p.root, shadow, tag);
      return;
    }
    walkRig = CH.makeChibi(+ctype.value || 0, "school", 0.58);
    walkRig.g.scale.setScalar(1.15);
    walkRig.rest = walkRig.arms.map((a) => a.rotation.x);
    tag.position.set(0, 2.25, 0);
    walkHolder.add(walkRig.g, shadow, tag);
    walkHolder.updateMatrixWorld(true);
    if (!location.hash.includes("nobatch")) {
      const groups = [];
      batchChibiGroups(walkRig, groups);
      for (const g of groups) batchInto(g.parent, g.list);
    }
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
        if (!o.userData.batch && h >= 0.25 && b.min.y < 1.3 && b.max.y > 0.12 && !faint && !floor) out.push({ x0: b.min.x, z0: b.min.z, x1: b.max.x, z1: b.max.z, tall: b.max.y > 2 });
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
      if (v3w.y > 1.5) continue; // on a mezzanine: not in the way of someone walking below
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

  /** The free spot nearest to (x, z) where the player's circle fits, or null when there is none within 6 units. */
  function walkFree(x, z) {
    const B = WK.bounds,
      p = { x, z };
    const ok = () =>
      p.x >= B.x0 && p.x <= B.x1 && p.z >= B.z0 && p.z <= B.z1 && !WK.solids.some((s) => walkHits(p, s, PR + 0.03)) && !walkPeople.some((c) => Math.hypot(p.x - c.x, p.z - c.z) < PR + c.r);
    if (ok()) return p;
    for (let r = 0.4; r <= 6; r += 0.4)
      for (let a = 0; a < 16; a++) {
        p.x = x + Math.cos(a * 0.3927) * r;
        p.z = z + Math.sin(a * 0.3927) * r;
        if (ok()) return p;
      }
    return null;
  }
  const v3y = new THREE.Vector3();
  /** A walking agent never ends a step inside the player: it is put back on the player's edge, so it slides round. */
  function walkYield(it, ch) {
    if (WK.fly) return;
    ch.getWorldPosition(v3y);
    const dx = v3y.x - WK.pos.x,
      dz = v3y.z - WK.pos.z,
      d = Math.hypot(dx, dz),
      min = (PR + 0.34) * (WK.pinned > 1 ? 1.8 : 1); // a player held in place for a second gets more room
    if (d >= min) return;
    const nx = d > 1e-3 ? dx / d : 1,
      nz = d > 1e-3 ? dz / d : 0;
    v3y.x = WK.pos.x + nx * min - nz * 0.02; // the small sideways part gets a head-on agent moving round
    v3y.z = WK.pos.z + nz * min + nx * 0.02;
    it.group.worldToLocal(v3y);
    ch.position.x = v3y.x;
    ch.position.z = v3y.z;
  }
  /** Free fly: the camera moves where it looks, through everything, inside the map's fly bounds. The body stays put. */
  function walkFlyStep(dt) {
    const K = WK.keys,
      cp = Math.cos(WK.pitch),
      sp = Math.sin(WK.pitch),
      B = WK.bounds;
    wFwd.set(-Math.sin(WK.camYaw) * cp, -sp, -Math.cos(WK.camYaw) * cp);
    wRight.set(Math.cos(WK.camYaw), 0, -Math.sin(WK.camYaw));
    const ix = (K.d || K.arrowright ? 1 : 0) - (K.a || K.arrowleft ? 1 : 0),
      iz = (K.w || K.arrowup ? 1 : 0) - (K.s || K.arrowdown ? 1 : 0),
      iy = (K[" "] ? 1 : 0) - (K.c ? 1 : 0);
    wWant.set(0, iy, 0).addScaledVector(wFwd, iz).addScaledVector(wRight, ix);
    if (wWant.lengthSq() > 0) wWant.normalize().multiplyScalar(K.shift ? 26 : 10);
    WK.vel.lerp(wWant, 1 - Math.exp(-dt * 8));
    WK.flyPos.addScaledVector(WK.vel, dt);
    WK.flyPos.x = Math.max(B.x0 - 8, Math.min(B.x1 + 8, WK.flyPos.x));
    WK.flyPos.z = Math.max(B.z0 - 8, Math.min(B.z1 + 8, WK.flyPos.z));
    WK.flyPos.y = Math.max(0.8, Math.min(32, WK.flyPos.y));
    if (WK.vel.lengthSq() > 0.01) WK.until = Math.max(WK.until, performance.now() + 250);
    WK.cam.position.copy(WK.flyPos);
    WK.cam.lookAt(WK.flyPos.x + wFwd.x, WK.flyPos.y + wFwd.y, WK.flyPos.z + wFwd.z);
    needs = true;
    walkNear();
    walkMap();
  }
  function walkFly(on) {
    if (on === WK.fly || !WK.on) return;
    WK.vel.set(0, 0, 0);
    if (on) {
      WK.fly = true;
      WK.flyPos.copy(WK.cam.position); // take off from where the camera is: no jump
      if (walkRig) walkRig.g.visible = true;
    } else {
      // land on the floor under the camera; where there is none, at the nearest checkpoint
      const to = walkFree(WK.flyPos.x, WK.flyPos.z) ?? walkNearestCheckpoint(WK.flyPos.x, WK.flyPos.z);
      walkGo(to.x, to.z);
    }
    walkUi.dataset.fly = WK.fly ? "on" : "";
    walkWake();
  }

  const wFwd = new THREE.Vector3(),
    wRight = new THREE.Vector3(),
    wWant = new THREE.Vector3(),
    wPivot = new THREE.Vector3(),
    wFrom = { x: 0, z: 0 };
  function stepWalk(dt, now) {
    const rebuilt = WK.dirty;
    if (rebuilt) walkSolids();
    walkReadPeople();
    if (rebuilt && WK.solids.some((s) => walkHits(WK.pos, s, PR))) {
      // the world was rebuilt under the player (an agent came or went): step to the nearest free spot
      const to = walkFree(WK.pos.x, WK.pos.z) ?? walkNearestCheckpoint(WK.pos.x, WK.pos.z);
      WK.pos.set(to.x, 0, to.z);
    }
    if (WK.fly) return walkFlyStep(dt);
    const K = WK.keys;
    wFwd.set(-Math.sin(WK.camYaw), 0, -Math.cos(WK.camYaw));
    wRight.set(Math.cos(WK.camYaw), 0, -Math.sin(WK.camYaw));
    const ix = (K.d || K.arrowright ? 1 : 0) - (K.a || K.arrowleft ? 1 : 0),
      iz = (K.w || K.arrowup ? 1 : 0) - (K.s || K.arrowdown ? 1 : 0);
    const moving = ix || iz,
      run = moving && K.shift;
    wWant.set(0, 0, 0);
    if (moving) wWant.addScaledVector(wFwd, iz).addScaledVector(wRight, ix).normalize().multiplyScalar((run ? RUN_V : WALK_V) * (WK.people ? 0.58 : 1)); // a person's stride, not a chibi's
    WK.vel.lerp(wWant, 1 - Math.exp(-dt * (moving ? 9 : 13)));
    wFrom.x = WK.pos.x;
    wFrom.z = WK.pos.z;
    WK.pos.addScaledVector(WK.vel, dt);
    walkCollide(WK.pos, wFrom);
    WK.speed = Math.hypot(WK.pos.x - wFrom.x, WK.pos.z - wFrom.z) / Math.max(dt, 1e-4);
    WK.pinned = moving && WK.speed < 0.2 ? WK.pinned + dt : 0;
    if (moving) {
      let d = Math.atan2(wWant.x, wWant.z) - WK.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      WK.yaw += d * (1 - Math.exp(-dt * 12));
    }
    if (moving || WK.speed > 0.05) WK.until = Math.max(WK.until, performance.now() + 250); // coast to a stop, then rest
    walkHolder.position.copy(WK.pos);
    walkHolder.rotation.y = WK.yaw;
    const rig = walkRig;
    if (rig?.human) {
      // a person: idle, walk and run clips, cross-faded by speed, played at the speed the feet really move
      const p = rig.human,
        want = WK.speed < 0.25 ? "idle_neutral_01" : WK.speed > 3.1 ? "run_neutral" : "walk_neutral";
      if (want !== p.cur) {
        p.act[want].enabled = true;
        p.act[want].setEffectiveWeight(1);
        p.act[want].time = want === "idle_neutral_01" ? 0 : p.act[p.cur].time;
        p.act[p.cur].crossFadeTo(p.act[want], 0.22, false);
        p.cur = want;
      }
      p.act.walk_neutral.timeScale = Math.min(1.5, Math.max(0.55, WK.speed / window.WALK.clips.walk_neutral.speed));
      p.act.run_neutral.timeScale = Math.min(1.5, Math.max(0.7, WK.speed / window.WALK.clips.run_neutral.speed));
      p.mixer.update(dt);
    } else if (rig) {
      // chibis have no legs: a walk is a bob, a waddle, a lean and an arm swing
      const k = Math.min(1, WK.speed / RUN_V),
        go = WK.speed > 0.25 ? 1 : 0;
      WK.phase += dt * (7 + 9 * k) * go;
      const sw = go ? Math.sin(WK.phase) : 0;
      rig.g.position.y = go ? Math.abs(Math.sin(WK.phase)) * (0.05 + 0.08 * k) : Math.sin(now / 600) * 0.008;
      rig.g.rotation.z = sw * 0.05;
      rig.body.rotation.x += ((go ? 0.07 + 0.2 * k : 0) - rig.body.rotation.x) * Math.min(1, dt * 10);
      rig.head.rotation.z = -sw * 0.04;
      rig.arms.forEach((a, i) => (a.rotation.x = rig.rest[i] + (i ? -1 : 1) * sw * (0.55 + 0.5 * k)));
    }
    // camera: over the right shoulder, pulled in by high solids
    const sh = WK.people ? 0.45 : 0.8,
      side = sh * walkSight(WK.pos.x, WK.pos.z, WK.pos.x + wRight.x * sh, WK.pos.z + wRight.z * sh);
    wPivot.copy(WK.pos).addScaledVector(wRight, side);
    wPivot.y = WK.people ? 1.55 : 2.0;
    const cp = Math.cos(WK.pitch),
      sp = Math.sin(WK.pitch);
    const far = WK.dist * (WK.people ? 0.62 : 1); // a person is smaller on screen than a chibi: the camera sits closer
    let allow = far * walkSight(wPivot.x, wPivot.z, wPivot.x - wFwd.x * cp * far, wPivot.z - wFwd.z * cp * far) - 0.05;
    if (sp < 0) allow = Math.min(allow, (wPivot.y - 0.3) / -sp);
    else if (sp > 0 && WK.lay?.ceiling) allow = Math.min(allow, (WK.lay.ceiling - 0.4 - wPivot.y) / sp);
    allow = Math.max(0.4, allow);
    WK.cur = WK.cur > allow ? allow : WK.cur + (allow - WK.cur) * (1 - Math.exp(-dt * 5));
    WK.cam.position.set(wPivot.x - wFwd.x * cp * WK.cur, wPivot.y + sp * WK.cur, wPivot.z - wFwd.z * cp * WK.cur);
    WK.cam.lookAt(wPivot.x + wFwd.x * 4, wPivot.y - sp * 4, wPivot.z + wFwd.z * 4);
    if (walkRig) walkRig.g.visible = WK.cur > (WK.people ? 0.8 : 1.4);
    needs = true; // labels and pins follow the camera
    walkNear();
    walkMap();
  }

  // Talking: the nearest agent or monitor within reach, opened with E through the cards the overview already has.
  function walkNear() {
    const me = WK.fly ? WK.flyPos : WK.pos;
    let best = WK.fly ? REACH * 2 : REACH, // from the air the reach is wider
      hit = null;
    for (const o of pickable) {
      const d = o.userData.agent ?? o.userData.monitor;
      if (!d) continue;
      o.getWorldPosition(v3w);
      const dist = Math.hypot(v3w.x - me.x, v3w.z - me.z);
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
      if (Math.hypot(v3w.x - me.x, v3w.z - me.z) > (WK.fly ? REACH * 2 : REACH) + 2.5) showCard(null); // walked away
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

  /** The map's checkpoints: the PM room first, then every room the overview already lists. */
  function walkCheckpoints() {
    WK.pmRoom.updateMatrixWorld(true);
    const pm = WK.pmRoom.localToWorld((WK.pmSpawn ?? new THREE.Vector3(0.1, 0, 1.35)).clone());
    return [{ name: "Phòng PM", x: pm.x, z: pm.z }, ...roomCenters.map((r) => ({ name: tr(r.name), x: r.pos.x, z: r.pos.z }))];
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
    return walkFree(best.x, best.z) ?? best;
  }
  /** Teleports the player to (x, z), facing `look` when given. A short fade, or a cut with reduced motion. Ends free fly. */
  function walkGo(x, z, look) {
    const land = () => {
      WK.fly = false;
      walkUi.dataset.fly = "";
      WK.pos.set(x, 0, z);
      WK.vel.set(0, 0, 0);
      if (look) {
        WK.yaw = Math.atan2(look.x - x, look.z - z);
        WK.camYaw = Math.atan2(-(look.x - x), -(look.z - z));
      }
      WK.pitch = Math.max(-0.35, Math.min(1.2, WK.pitch)); // back inside the walking range after a flight
      WK.cur = WK.dist;
      walkFadeEl.style.opacity = 0;
      walkWake(600);
    };
    if (reduced) return land();
    walkFadeEl.style.opacity = 1;
    later(land, 130);
  }
  function walkToCheckpoint(i) {
    const c = walkCheckpoints()[i];
    if (!c) return;
    const to = walkFree(c.x, c.z) ?? c;
    walkGo(to.x, to.z);
    walkList(false);
  }
  /** Next to an agent, facing it. */
  function walkToAgent(it) {
    it.ch.g.getWorldPosition(v3w);
    const a = { x: v3w.x, z: v3w.z },
      to = walkFree(a.x + 1.5, a.z + 0.4) ?? walkFree(a.x, a.z + 1.8) ?? a;
    walkGo(to.x, to.z, a);
  }
  /** The next agent that needs the user (waiting or stuck), in the order the scene lists them. */
  function walkNext() {
    const need = agents3d.filter((it) => !it.data.helper && (it.status === "waiting" || it.status === "stuck"));
    if (!need.length) return walkToast("Không có agent nào đang chờ bạn");
    WK.next = (WK.next + 1) % need.length;
    walkToAgent(need[WK.next]);
    walkToast(`${need[WK.next].data.name} · ${WK.next + 1}/${need.length}`);
  }
  function walkToast(text) {
    walkToastEl.textContent = text;
    walkToastEl.style.display = "block";
    clearTimeout(walkToastEl._t);
    walkToastEl._t = setTimeout(() => (walkToastEl.style.display = "none"), 1800);
  }
  function walkList(on = walkListEl.style.display === "none") {
    walkListEl.style.display = on ? "block" : "none";
    if (!on) return;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    walkListEl.innerHTML = "<b>Checkpoint</b>" + walkCheckpoints().map((c, i) => `<button data-i="${i}"><kbd>${i + 1}</kbd> ${esc(c.name)}</button>`).join("");
    walkListEl.querySelectorAll("button").forEach((b) => (b.onclick = () => walkToCheckpoint(+b.dataset.i)));
  }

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
    .office-root #of-hud .dd-menu { position: fixed; min-width: 220px; }
    #of-walkui { position: absolute; inset: 0; pointer-events: none; display: none; font: 13px/1.4 system-ui, sans-serif; color: var(--text, #eee); z-index: 3; }
    #of-walkui .plate { position: absolute; background: color-mix(in srgb, var(--card, #16131c) 86%, transparent); border: 1px solid color-mix(in srgb, var(--text, #fff) 16%, transparent); border-radius: 10px; padding: 7px 12px; }
    #of-walkui kbd { display: inline-block; min-width: 16px; padding: 0 5px; margin: 0 1px; text-align: center; font: 600 11px/18px ui-monospace, Menlo, monospace; color: #1a1512; background: #e9dfd2; border-radius: 4px; }
    #of-walkprompt { left: 50%; bottom: 17%; transform: translateX(-50%); font-size: 14px; white-space: nowrap; display: none; }
    #of-walkhint { left: 50%; bottom: 12px; transform: translateX(-50%); white-space: nowrap; }
    #of-walkmapbox { right: 12px; top: 12px; padding: 6px; pointer-events: auto; cursor: pointer; }
    #of-walktoast { left: 50%; top: 14px; transform: translateX(-50%); display: none; white-space: nowrap; }
    #of-walklist { left: 50%; top: 22%; transform: translateX(-50%); pointer-events: auto; padding: 10px 12px; min-width: 190px; }
    #of-walklist b { display: block; margin-bottom: 6px; }
    #of-walklist button { display: block; width: 100%; text-align: left; margin: 2px 0; padding: 5px 6px; color: inherit; background: none; border: 0; border-radius: 6px; font: inherit; cursor: pointer; }
    #of-walklist button:hover, #of-walklist button:focus-visible { background: color-mix(in srgb, var(--acc, #88f) 25%, transparent); }
    #of-walkfade { position: absolute; inset: 0; background: #000; opacity: 0; transition: opacity 0.12s linear; }
    #of-walkui[data-fly="on"] #of-walkzone::after { content: " · bay tự do"; color: var(--acc, #9af); }
    #of-walkui[data-q="1"] #of-walkzone::before { content: "nét giảm · "; opacity: 0.7; }
    #of-walkui[data-q="2"] #of-walkzone::before { content: "nét giảm, 30 fps · "; opacity: 0.7; }
    #of-walkmap { display: block; width: 440px; height: 106px; }
    #of-walkzone { margin-top: 3px; font-size: 12px; opacity: 0.85; }
  </style>
  <div class="plate" id="of-walkmapbox"><canvas id="of-walkmap" width="880" height="212"></canvas><div id="of-walkzone"></div></div>
  <div id="of-walkfade"></div>
  <div class="plate" id="of-walkprompt"></div>
  <div class="plate" id="of-walktoast" role="status"></div>
  <div class="plate" id="of-walklist" style="display:none"></div>
  <div class="plate" id="of-walkhint"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> đi · <kbd>Shift</kbd> chạy · <kbd>chuột</kbd> nhìn (bấm vào cảnh) · <kbd>cuộn</kbd> gần/xa · <kbd>E</kbd> nói chuyện · <kbd>F</kbd> bay (<kbd>Space</kbd>/<kbd>C</kbd> lên xuống) · <kbd>T</kbd> <kbd>1</kbd>–<kbd>9</kbd> checkpoint · <kbd>N</kbd> agent đang chờ · <kbd>M</kbd> bản đồ · <kbd>Shift</kbd>+<kbd>Tab</kbd> toàn cảnh</div>`;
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
    for (const s of WK.solids) g.fillRect((s.x0 - B.x0 + 0.5) * mapK, (s.z0 - B.z0 + 0.5) * mapK, Math.max(1, (s.x1 - s.x0) * mapK), Math.max(1, (s.z1 - s.z0) * mapK));
    g.font = "600 17px system-ui, sans-serif";
    g.textAlign = "center";
    g.fillStyle = "#ffffffb0";
    for (const r of roomCenters) g.fillText(tr(r.name), (r.pos.x - B.x0 + 0.5) * mapK, (r.pos.z - B.z0 + 0.5) * mapK + 6);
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
    // A click on the minimap teleports next to the nearest agent or checkpoint, whichever is closer to the click.
    const r = walkMapEl.getBoundingClientRect(),
      B = WK.bounds,
      x = (((e.clientX - r.left) / r.width) * walkMapEl.width) / mapK + B.x0 - 0.5,
      z = (((e.clientY - r.top) / r.height) * walkMapEl.height) / mapK + B.z0 - 0.5;
    let best = 6,
      go = null;
    for (const it of agents3d) {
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
    for (const it of agents3d) {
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
      if (me.x >= zn.x0 && me.x <= zn.x1 && me.z >= zn.z0 && me.z <= zn.z1) {
        zone = zn.name;
        break;
      }
    if (walkZone.textContent !== tr(zone)) walkZone.textContent = tr(zone);
  }

  /** Puts the player just inside the door of the map's PM room, facing out. */
  function walkPlace() {
    WK.pmRoom.updateMatrixWorld(true);
    WK.pos.copy(WK.pmRoom.localToWorld((WK.pmSpawn ?? new THREE.Vector3(0.1, 0, 1.35)).clone()));
    WK.pos.y = 0;
    WK.vel.set(0, 0, 0);
    WK.yaw = WK.lay.pmFace ?? 0; // the way out of the PM room
    WK.camYaw = WK.yaw + Math.PI;
    WK.pitch = 0.3;
    WK.cur = WK.dist;
    WK.placed = true;
    walkWake(600);
  }
  /** Another map: the same data and theme, built again by the other layout. */
  function setMap(id) {
    if (id === WK.map || !MAPS[id]) return;
    WK.map = id;
    WK.respawn = true;
    store("office.map", id);
    build(T_CUR);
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
      if (!WK.placed) walkPlace();
      scene.add(walkHolder);
      canvas.focus();
    } else {
      scene.remove(walkHolder);
      WK.fly = false;
      walkUi.dataset.fly = "";
      walkList(false);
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
  // Rooms: the chips are toggles. The overview frames every chosen room together; none chosen is the whole map.
  WK.rooms = new Set();
  function roomShow() {
    document.querySelectorAll("#of-roomChips button").forEach((b, k) => b.setAttribute("aria-pressed", WK.rooms.has(k)));
    $("fit").setAttribute("aria-pressed", WK.rooms.size === 0);
  }
  /** Called by the scene's own code: -1 after "Toàn cảnh" (nothing chosen), or one room. */
  function roomPressed(i) {
    WK.rooms = new Set(i < 0 ? [] : [i]);
    roomShow();
  }
  function roomToggle(i) {
    if (WK.on) return walkToCheckpoint(i + 1); // in walk view a room chip takes the player there (checkpoint 0 is the PM room)
    if (WK.rooms.has(i)) WK.rooms.delete(i);
    else WK.rooms.add(i);
    if (!WK.rooms.size) return fit();
    roomShow();
    // the box of the chosen rooms, from their zones, fitted the way fit() fits the world
    const box = new THREE.Box3();
    for (const k of WK.rooms) {
      const r = roomCenters[k],
        zn = WK.zones.find((z) => z.name === r.name);
      if (zn) box.expandByPoint(new THREE.Vector3(zn.x0, 0, zn.z0)).expandByPoint(new THREE.Vector3(zn.x1, 3, zn.z1));
      else box.expandByPoint(r.pos.clone().addScalar(-5)).expandByPoint(r.pos.clone().addScalar(5));
    }
    const view = new THREE.Matrix4().lookAt(DIR, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)).invert(),
      p = new THREE.Box3();
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) p.expandByPoint(new THREE.Vector3(x, y, z).applyMatrix4(view));
    const zoom = Math.min(1.5, 0.86 * Math.min((camera.right - camera.left) / (p.max.x - p.min.x), (camera.top - camera.bottom) / (p.max.y - p.min.y)));
    flyTo(box.getCenter(new THREE.Vector3()), zoom);
  }
  /** A menu of the left rail opens beside the rail, level with its button, and stays inside the window. */
  function dropFly(el, menu) {
    const hud = $("hud");
    if (!hud.contains(el)) return; // menus elsewhere (the assign dialog) keep opening under their button
    const h = hud.getBoundingClientRect(),
      b = el.getBoundingClientRect();
    menu.style.maxHeight = innerHeight - 16 + "px";
    menu.style.left = h.right + 6 + "px";
    menu.style.top = Math.max(8, Math.min(b.top, innerHeight - menu.offsetHeight - 8)) + "px";
  }
  // the map menu: a dropdown at the top of the "Giao diện" group, like the theme and the chibi style
  let mapSel = null,
    whoSel = null,
    pmSel = null;
  walkMapChips = () => {
    if (!mapSel) {
      const el = document.createElement("div");
      el.className = "dd";
      el.id = "of-map";
      $("theme").before(el);
      mapSel = dropdown(el, "Bản đồ", [{ items: Object.entries(MAPS).map(([id, m]) => [id, m.name]) }]);
      mapSel.onchange = () => setMap(mapSel.value);
    }
    mapSel.value = WK.map;
    if (!whoSel) {
      const el = document.createElement("div");
      el.className = "dd";
      el.id = "of-who";
      $("ctype").before(el);
      whoSel = dropdown(el, "Nhân vật", [{ items: [["chibi", "Chibi"], ["people", "Người thật"]] }]);
      whoSel.onchange = () => setPeople(whoSel.value === "people");
      const el2 = document.createElement("div");
      el2.className = "dd";
      el2.id = "of-pm";
      $("ctype").after(el2);
      pmSel = dropdown(el2, "PM", [{ items: Object.entries(PEOPLE) }]);
      pmSel.onchange = () => setPm(pmSel.value);
    }
    WK.pm ??= PEOPLE[store("office.pm")] ? store("office.pm") : "Business_Male_07";
    whoSel.value = WK.people ? "people" : "chibi";
    pmSel.value = WK.pm;
    $("ctype").style.display = WK.people ? "none" : ""; // the chibi style means nothing for people
    $("pm").style.display = WK.people ? "" : "none";
  };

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
    if (k === "f" && !e.repeat) walkFly(!WK.fly);
    if (k === "t" && !e.repeat) walkList();
    if (k === "n" && !e.repeat) walkNext();
    if (k >= "1" && k <= "9" && !e.repeat) walkToCheckpoint(+k - 1);
    if (k === "escape") walkList(false);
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
  window.addEventListener("focus", invalidate); // animation stops while the window is not focused: start it again
  cleanups.push(() => (window.removeEventListener("blur", walkBlur), window.removeEventListener("focus", invalidate)));
  let walkDrag = false;
  canvas.addEventListener("pointerdown", () => (walkDrag = true));
  onDoc("pointerup", () => (walkDrag = false));
  onDoc("mousemove", (e) => {
    if (!WK.on || !(document.pointerLockElement === canvas || walkDrag)) return;
    WK.camYaw -= e.movementX * 0.0028;
    WK.pitch = Math.max(WK.fly ? -1.2 : -0.35, Math.min(WK.fly ? 1.5 : 1.2, WK.pitch + e.movementY * 0.0024));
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
    window.__walk = { WK, MAPS, PPL, PEOPLE, camera0: camera, setMap, setPeople, setPm, setWalk, get rig() { return walkRig; }, walkCollide, walkSolids, walkFree, walkCheckpoints, walkPeople, walkYield, PR, THREE, renderer, controls, get world() { return world; }, get agents3d() { return agents3d; }, get selected() { return selected; }, get monOpen() { return monOpen; }, get frames() { return frames; } };
  }

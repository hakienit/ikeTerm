// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft IT2 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Trung tâm điều hành NOC"), with live data: a dark network
// operations centre. The video wall fills the back wall: the Monitor room's own wall of events in the middle, grids of
// dashboards on either side and a banner of the network map above. The duty desk of the Monitor room is the front row
// on the floor; behind it the operators' rows step up in low tiers, every console with three screens facing the wall. A
// project is a stretch of a row on its own tier with a strip of light in the team's colour along its edge; a worktree is
// a cluster of consoles in it; subagents sit at small consoles in front of their agent, a step lower. The glass server
// room is on the left, the entrance and reception at the back right; the walkway runs behind the top row, and beyond it
// are the PM's glass office and the coffee corner where background sessions sit. More projects fill more tiers.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Trung tâm NOC",
    env: ["potted_plant_04", "sofa_03", "drawer_cabinet"],
    layout({ T, plans, st, GAP }) {
      const STEP = 2.35,
        SUB = 1.5,
        SLOT = STEP + SUB, // an agent's console and the subagent's beside it
        WTG = 0.8, // between two worktrees' clusters
        SEGG = 1.6, // between two projects on a tier: steps down to the floor
        TD = 4.6, // a tier's depth: the subagents' consoles in front, the agents' behind, room to pass
        RISE = 0.2, // each tier a step higher than the one in front of it, up to three
        H = 5,
        SIDEL = 7.5, // the server room on the left
        SIDER = 9, // the entrance and reception on the right
        HUE = [0x7c7cf5, 0x2bb7a3, 0xf59e42, 0xe5669a, 0x4f8cff, 0xb8c24a];
      const segs = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt) => ({ wt, w: Math.max(1, wt.agents.length) * SLOT }));
        return { p, hue: HUE[i % HUE.length], wts, w: wts.reduce((a, g) => a + g.w, 0) + WTG * (wts.length - 1) + 1.0 };
      });
      // fill the tiers from the front: a project goes on the first tier with room for it
      const TW = Math.max(26, st.SW + 2, ...segs.map((s) => s.w)),
        tiers = [];
      for (const s of segs) {
        let t = tiers.find((t) => t.used + (t.list.length ? SEGG : 0) + s.w <= TW);
        if (!t) tiers.push((t = { used: 0, list: [] }));
        t.used += (t.list.length ? SEGG : 0) + s.w;
        t.list.push(s);
      }
      if (!tiers.length) tiers.push({ used: 0, list: [] });
      const W = SIDEL + 1.6 + TW + 1.6 + SIDER,
        x0 = -W / 2,
        x1 = W / 2,
        tx0 = x0 + SIDEL + 1.6, // the tiers' left end
        txc = tx0 + TW / 2,
        Db = st.SD + 0.8 + tiers.length * TD + 1.0,
        Df = 8.6,
        zB = -Db,
        zF = GAP + Df,
        D = zF - zB,
        zc = (zB + zF) / 2,
        zT = zB + st.SD + 0.8; // the front of the first tier
      tiers.forEach((t, k) => {
        t.z0 = zT + k * TD;
        t.y = Math.min(3, k + 1) * RISE;
        let x = txc - t.used / 2;
        for (const s of t.list) ((s.x = x), (s.tier = t), (x += s.w + SEGG));
      });
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const steel = toon(0x2b2f3c),
        gl = glow(0x9fc4ff, { transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
      const sign = (text, x, y, z, color) => {
        const l = label(text, {
          kind: "sign",
          size: 0.3,
          color: color ?? T.ui["--text"],
          plate: T.ui["--card"] + "ee",
          edge: (color ?? T.ui["--gold"]) + "88",
        });
        l.position.set(x, y, z);
        add(l);
      };
      const roomName = (text, x, y, z, color = T.ui["--gold"]) => {
        const l = label(text, { kind: "room", color, size: 0.7, plate: T.ui["--card"] + "dd", edge: color + "88", font: `800 44px "${kit.FONT}", sans-serif` });
        l.position.set(x, y, z);
        add(l);
      };
      const real = (id, fit, x, z, ry = 0, y = 0) => {
        const m = envModel(id, fit);
        if (!m) return false;
        m.position.set(x, y, z);
        m.rotation.y = ry;
        add(m);
        return true;
      };
      /** A copy of a shared real material, darkened for the dark room (the copy shares the maps). */
      const dark = (kind, w, h, rgb) =>
        keep(`noc${kind}${Math.round(w)}x${Math.round(h)}`, () => {
          const m = realMat(kind, w, h).clone();
          m.color.setRGB(...rgb);
          return m;
        });
      /** Glass from (ax, az) to (bx, bz), a door gap at `at`. */
      const glass = (ax, az, bx, bz, h, at = null) => {
        const alongX = az === bz,
          a0 = alongX ? ax : az,
          a1 = alongX ? bx : bz,
          seg = (s0, s1) => {
            if (s1 - s0 < 0.05) return;
            const m = (s0 + s1) / 2;
            add(B(alongX ? s1 - s0 : 0.05, h, alongX ? 0.05 : s1 - s0, alongX ? m : ax, 0, alongX ? az : m, gl));
            add(B(alongX ? s1 - s0 : 0.08, 0.08, alongX ? 0.08 : s1 - s0, alongX ? m : ax, h, alongX ? az : m, steel));
          };
        if (at === null) seg(a0, a1);
        else (seg(a0, at - 0.7), seg(at + 0.7, a1));
      };
      /** A screen: a bezel and a picture drawn once on a canvas (`key` keeps it for the page). */
      const screen = (x, y, z, w, h, key, draw) => {
        add(B(w + 0.12, h + 0.12, 0.08, x, y - 0.06, z, 0x0d0f16));
        const m = M(
          G.plane,
          keep(key, () => new THREE.MeshBasicMaterial({ map: tex(256, Math.round((256 * h) / w), draw), toneMapped: false })),
          [x, y + h / 2, z + 0.05],
          [w, h, 1],
        );
        add(m);
      };
      let sd = 31;
      const r = () => (sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296;
      const dash = (g, w, h) => {
        g.fillStyle = "#0b1020";
        g.fillRect(0, 0, w, h);
        g.strokeStyle = "#5ad1ff";
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(0, h * 0.7);
        for (let x = 0; x <= w; x += 16) g.lineTo(x, h * (0.3 + r() * 0.5));
        g.stroke();
        for (let k = 0; k < 6; k++) {
          g.fillStyle = ["#3ecf8e", "#3ecf8e", "#f5a524", "#3ecf8e", "#ef4444", "#5ad1ff"][k];
          g.fillRect(8 + k * 40, h - 22, 30, 12);
        }
      };
      const netmap = (g, w, h) => {
        g.fillStyle = "#06101e";
        g.fillRect(0, 0, w, h);
        const pts = Array.from({ length: 14 }, () => [10 + r() * (w - 20), 6 + r() * (h - 12)]);
        g.strokeStyle = "#1f6fb2";
        g.lineWidth = 1;
        for (const [ax, ay] of pts)
          for (const [bx, by] of pts)
            if (r() < 0.12) {
              g.beginPath();
              g.moveTo(ax, ay);
              g.lineTo(bx, by);
              g.stroke();
            }
        for (const [x, y] of pts) {
          g.fillStyle = r() < 0.12 ? "#ef4444" : "#5ad1ff";
          g.fillRect(x - 2, y - 2, 4, 4);
        }
      };
      // ── the mood and the shell: dark, blue light, a dark carpet, dark walls ──
      scene.background = new THREE.Color(0x04060c);
      scene.fog = new THREE.Fog(0x04060c, 60, 140);
      hemi.color.setHex(0xa8b8ff);
      hemi.groundColor.setHex(0x1a2038);
      add(M(G.box, dark("carpet", W, D, [0.45, 0.5, 0.65]), [0, -0.05, zc], [W, 0.1, D]), B(W + 0.6, 0.15, D + 0.6, 0, -0.25, zc, 0x0b0d14));
      const wallM = (len) => dark("plaster", len, H, [0.22, 0.25, 0.36]);
      add(B(W + 0.4, H, 0.3, 0, 0, zB - 0.15, wallM(W)), B(0.3, H, D + 0.3, x0 - 0.15, 0, zc, wallM(D)));
      add(M(G.plane, wallM(D), [x1, H / 2, zc], [D, H, 1], [0, -Math.PI / 2, 0]), M(G.plane, wallM(W), [0, H / 2, zF], [W, H, 1], [0, Math.PI, 0]));
      add(M(G.plane, dark("ceiling", W, D, [0.3, 0.32, 0.4]), [0, H, zc], [W, D, 1], [Math.PI / 2, 0, 0]));
      // ── the video wall: the Monitor room's wall in the middle (buildStation), dashboards either side, the map above ──
      {
        const half = st.SW / 2;
        for (const s of [-1, 1])
          for (let c = 0; c < 3; c++)
            for (let rr = 0; rr < 3; rr++)
              screen(txc + s * (half + 0.4 + 1.25 + c * 2.3), 0.6 + rr * 1.35, zB + 0.06, 2.2, 1.24, `nocDash${(c + rr + (s > 0 ? 1 : 0)) % 4}`, dash);
        screen(txc, 3.75, zB + 0.06, Math.min(st.SW + 6, TW - 2), 1.05, "nocMap", netmap);
        const beacon = M(G.sph, glow(0xef4444), [txc - half - 0.6, 4.6, zB + 0.2], [0.16, 0.16, 0.16]);
        add(beacon);
      }
      // ── the glass server room on the left ──
      {
        const ax = x0 + 0.4,
          bx = x0 + SIDEL,
          az = zT,
          bz = Math.min(-1.2, zT + 12),
          door = (az + bz) / 2;
        add(B(bx - ax, 0.012, bz - az, (ax + bx) / 2, 0, (az + bz) / 2, 0x151a28));
        glass(bx, az, bx, bz, 3.2, door);
        glass(ax, az, bx, az, 3.2);
        const rackM = keep(
          "nocRack",
          () =>
            new THREE.MeshBasicMaterial({
              map: tex(64, 256, (g) => {
                g.fillStyle = "#0c0e13";
                g.fillRect(0, 0, 64, 256);
                for (let row = 0; row < 20; row++) {
                  g.fillStyle = "#23262e";
                  g.fillRect(4, 4 + row * 12.5, 56, 9);
                  for (let c = 0; c < 4; c++) {
                    g.fillStyle = ["#0c0e13", "#f5a524", "#5ad1ff", "#3ecf8e", "#3ecf8e"][(row * 5 + c * 3) % 5];
                    g.fillRect(8 + c * 5, 7 + row * 12.5, 3, 3);
                  }
                }
              }),
            }),
        );
        for (let z = az + 0.9; z < bz - 0.6; z += 1.2)
          add(
            B(1.0, 2.2, 1.0, ax + 0.8, 0, z, 0x1a1c22),
            M(G.plane, rackM, [ax + 1.31, 1.1, z], [0.9, 2.0, 1], [0, Math.PI / 2, 0]),
            B(1.02, 0.07, 1.02, ax + 0.8, 2.2, z, glow(0x5ad1ff)),
          );
        sign("Phòng server", (ax + bx) / 2, 3.6, (az + bz) / 2, "#5ad1ff");
      }
      // ── the PM's glass office at the front left, beyond the walkway ──
      {
        const ax = x0 + 0.4,
          bx = ax + 6.6,
          az = GAP + 0.8,
          bz = zF - 0.8,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.2;
        add(B(bx - ax, 0.012, bz - az, mx, 0, mz, 0x2a3142));
        glass(ax, az, bx, az, 2.8, door);
        glass(bx, az, bx, bz, 2.8);
        add(B(1.6, 0.72, 0.8, mx, 0, bz - 1.2, toon(0x30364d), 0.02));
        real("drawer_cabinet", { h: 1.1 }, ax + 0.5, bz - 0.6, Math.PI / 2);
        sign("Phòng PM", mx, 3.1, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.1 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      // ── the incident room in the middle of the front: glass, a table, a screen of the open incidents ──
      {
        const ax = x0 + 0.4 + 6.6 + 1.6,
          bx = x1 - 0.4 - 10 - 1.6,
          az = GAP + 0.8,
          bz = zF - 0.8,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          tw = Math.min(5, bx - ax - 3);
        if (bx - ax > 6) {
          add(B(bx - ax, 0.012, bz - az, mx, 0, mz, 0x1c2233));
          glass(ax, az, bx, az, 2.8, ax + 1.2);
          glass(ax, az, ax, bz, 2.8);
          glass(bx, az, bx, bz, 2.8);
          add(B(tw, 0.06, 1.4, mx, 0.72, mz, toon(0x30364d)), B(tw - 0.6, 0.72, 0.6, mx, 0, mz, steel));
          for (let k = 0; k < Math.floor(tw / 1.1); k++)
            for (const sd2 of [-1, 1]) add(B(0.48, 0.46, 0.48, mx - tw / 2 + 0.6 + k * 1.1, 0, mz + sd2 * 1.05, 0x3a4468, 0.04));
          screen(mx, 0.9, az + 0.2, Math.min(4, bx - ax - 2), 1.6, "nocInc", (g, w, h) => {
            g.fillStyle = "#14080a";
            g.fillRect(0, 0, w, h);
            for (let k = 0; k < 5; k++) {
              g.fillStyle = k === 0 ? "#ef4444" : k < 3 ? "#f5a524" : "#3a3f4c";
              g.fillRect(10, 10 + k * 26, w - 20, 18);
            }
          });
          sign("Phòng sự cố", mx, 3.1, az);
          WK.zones.push({ name: "Phòng sự cố", x0: ax, z0: az, x1: bx, z1: bz });
        }
      }
      const cafe = { x: x1 - 0.4 - 5, z: GAP + 0.8 + (Df - 1.6) / 2, w: 10, d: Df - 1.6 };
      return {
        lobbyX: x1 - SIDER,
        stationX: txc - st.SW / 2,
        stationZ: zB + st.SD / 2,
        room: () => null,
        yardX: cafe.x,
        yardZ: cafe.z,
        yardW: cafe.w,
        yardD: cafe.d,
        yardName: "Góc cà phê",
        open: true,
        ceiling: H,
        pmFace: Math.PI,
        stationFloor: (w, d) => dark("carpet", w, d, [0.3, 0.34, 0.48]), // the duty desk on the room's dark carpet
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(x0 + SIDEL + 3, 0, GAP / 2 + 0.2);
          add(cat);
          for (const s of segs) {
            const t = s.tier,
              y = t.y,
              cx = s.x + s.w / 2,
              hx = "#" + new THREE.Color(s.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            // the platform: walked on (the floor plan treats it as floor), its front edge lit in the team's colour
            const plat = B(s.w, y, TD, cx, 0, t.z0 + TD / 2, 0x353f61);
            plat.userData.walk = true;
            add(plat, B(s.w, 0.04, 0.05, cx, y - 0.04, t.z0 + 0.03, glow(s.hue)));
            roomName(s.p.proj.name, cx, y + 3.0, t.z0 + TD - 0.6, hx);
            kit.roomCenters.push({ name: s.p.proj.name, pos: new THREE.Vector3(cx, 0.6, t.z0 + TD / 2), zoom: Math.min(1.5, 30 / Math.max(s.w, TD)) });
            WK.zones.push({ name: s.p.proj.name, x0: s.x, z0: t.z0, x1: s.x + s.w, z1: t.z0 + TD });
            let gx = s.x + 0.5;
            for (const g of s.wts) {
              const { wt } = g,
                C2 = new THREE.Group();
              // the agents at the back of the tier, facing the wall (-z); their first seat on the left
              C2.position.set(gx + STEP / 2, y, t.z0 + TD - 1.2);
              C2.rotation.y = Math.PI;
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = s.p.proj.name)));
              wt.agents.forEach((a, k) => {
                // one beside, three at small consoles in front, more beside further on
                a.helperAt = (j) => (j === 0 ? [-(STEP + SUB) / 2, 0] : j < 4 ? [(j - 2) * 1.2, 2.1] : [-(STEP + SUB) / 2 - 1.3 * (j - 3), 0]);
                addAgent(T, a, C2, -k * SLOT, 0, false, look + k * 5);
              });
              look += 4;
              sign(`${wt.name}  ·  ${wt.branch}`, gx + g.w / 2, y + 2.3, t.z0 + TD - 0.3);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(gx, y + 1.6 - pi * 0.5, t.z0 + TD - 1.2);
                add(l);
              });
              gx += g.w + WTG;
            }
            spots.set(s.p.proj.name, {
              coffee: new THREE.Vector3(x1 - 1.2, 0, cafe.z - 1.0),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(cafe.x - 1.2, 0, cafe.z + 0.6), new THREE.Vector3(cafe.x + 0.4, 0, cafe.z + 0.6)],
            });
          }
          // blue light over the room, warm over the coffee corner
          for (const [x, z] of [
            [txc - TW / 3, zc - 2],
            [txc + TW / 3, zc - 2],
          ])
            add(M(G.plane, glow(0x6f8fd8), [x, H - 0.03, z], [4, 0.5, 1], [Math.PI / 2, 0, 0]));
          WK.zones.push({ name: "Lối đi", x0, z0: 0, x1, z1: GAP });
        },
        // the coffee corner at the front right: a counter, a sofa
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          add(B(LWd, 0.012, LDp, px, 0, pz, 0x2a3142));
          add(B(0.9, 1.0, LDp - 1.6, x1 - 0.55, 0, pz, 0x1a2033, 0.02), B(1.0, 0.06, LDp - 1.4, x1 - 0.55, 1.0, pz, 0x3a4468));
          for (let k = 0; k < 4; k++)
            add(M(G.cyl, toon([0xf2c14e, 0xd9534f, 0x7fd6a6, 0xf5f3ee][k]), [x1 - 0.55, 1.18, pz - 1.0 + k * 0.42], [0.13, 0.3, 0.13]));
          if (!real("sofa_03", { w: 3.0 }, px - 1.0, pz + LDp / 2 - 0.7, Math.PI)) add(B(3.0, 0.45, 0.9, px - 1.0, 0, pz + LDp / 2 - 0.7, 0x3a4468, 0.03));
          add(M(G.plane, glow(0xffd9a8), [px, H - 0.03, pz], [3, 0.6, 1], [Math.PI / 2, 0, 0]));
          const l = label("Góc cà phê · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 2.6, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -2.6 + (i % 3) * 1.5, -0.6 + Math.floor(i / 3) * 1.3, true, 40 + i));
        },
        // the entrance and reception at the back right
        lobby(T2) {
          const ax = x1 - SIDER,
            mx = (ax + x1) / 2,
            lz1 = Math.min(-1.2, zB + 8),
            lz = (zB + lz1) / 2;
          add(B(SIDER - 0.4, 0.012, lz1 - zB - 0.4, mx, 0, lz, 0x1a2033));
          add(
            B(2.0, 2.4, 0.1, x1 - 2.0, 0, zB + 0.05, 0x3a3d46),
            B(1.8, 2.3, 0.05, x1 - 2.0, 0, zB + 0.12, glow(0x9fc4ff, { transparent: true, opacity: 0.35, depthWrite: false })),
          );
          const logo = new THREE.Mesh(
            G.plane,
            new THREE.MeshBasicMaterial({
              map: tex(512, 160, (g, w, h) => {
                g.fillStyle = "#0b1020";
                g.fillRect(0, 0, w, h);
                g.fillStyle = T2.ui["--acc"];
                g.fillRect(28, 44, 72, 72);
                g.fillStyle = "#fff";
                g.font = `800 30px ui-monospace, monospace`;
                g.fillText(">_", 42, 92);
                g.font = `800 52px "${kit.FONT}", sans-serif`;
                g.fillText("ikeTerm", 124, 84);
                g.fillStyle = "#ffffffaa";
                g.font = `500 22px "${kit.FONT}", sans-serif`;
                g.fillText("agents at work", 126, 120);
              }),
            }),
          );
          logo.scale.set(2.8, 0.9, 1);
          logo.position.set(ax + 2.4, 2.2, zB + 0.04);
          add(logo);
          add(
            B(3.0, 1.05, 0.8, mx, 0, lz + 1.0, toon(0x30364d), 0.02),
            B(3.2, 0.06, 0.95, mx, 1.05, lz + 1.0, 0x1a2033),
            B(3.0, 0.04, 0.04, mx, 0.45, lz + 1.42, glow(0x5ad1ff)),
          );
          roomName("Cửa vào · lễ tân", mx, 3.2, lz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(mx, 0.6, lz + 2.4), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: ax, z0: zB, x1, z1: lz1 });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, mx - 2.2, lz + 2.2);
        },
      };
    },
  };
};

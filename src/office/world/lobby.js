import * as THREE from "three";

/**
 * The default lobby (maps without their own): logo wall, reception, sofa and a glass meeting room.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupLobby(o) {
  Object.defineProperties(o, {
    buildLobby: { get: () => buildLobby, configurable: true },
    whiteboard: { get: () => whiteboard, configurable: true },
  });
  const { WK, floorTex, label, tr } = o;
  function buildLobby(T, x0, W, D) {
    const R = new THREE.Group();
    R.position.set(x0 + W / 2, 0, -D / 2);
    o.world.add(R);
    o.roomCenters.push({ name: "Sảnh", pos: R.position.clone().add(new THREE.Vector3(0, 0.6, 0)), zoom: Math.min(1.5, 30 / Math.max(W, D)) });
    WK.zones.push({ name: "Sảnh", x0: R.position.x - W / 2, z0: R.position.z - D / 2, x1: R.position.x + W / 2, z1: R.position.z + D / 2 });
    const acc = new THREE.Color(T.ui["--acc"]).getHex();
    if (!WK.lay.open) R.add(o.M(o.G.box, o.toon(0xffffff, { map: floorTex(T.floor, [W / 2, D / 2]) }), [0, -0.1, 0], [W, 0.2, D]));
    if (!WK.lay.open) R.add(o.M(o.G.box, o.toon(T.wall[0]), [0, 1.8, -D / 2], [W, 3.8, 0.25]));
    if (!WK.lay.open) R.add(o.M(o.G.box, o.toon(T.wall[0]), [-W / 2, 0.45, 0], [0.25, 0.9, D]));
    if (!WK.lay.open) R.add(o.M(o.G.box, o.toon(T.trim), [0, 3.75, -D / 2 + 0.05], [W, 0.12, 0.35]));
    const logo = o.tex(512, 160, (g, w, h) => {
      g.fillStyle = T.ui["--card"];
      g.fillRect(0, 0, w, h);
      g.fillStyle = T.ui["--acc"];
      g.fillRect(28, 44, 72, 72);
      g.fillStyle = "#fff";
      g.font = `800 52px "${o.FONT}", sans-serif`;
      g.fillText("›_", 36, 100);
      g.fillStyle = T.ui["--text"];
      g.font = `800 64px "${o.FONT}", sans-serif`;
      g.fillText("ikeTerm", 124, 104);
      g.fillStyle = T.ui["--mut"] ?? "#999";
      g.font = `500 22px "${o.FONT}", sans-serif`;
      g.fillText("agents at work", 128, 140);
    });
    R.add(o.M(o.G.box, new THREE.MeshBasicMaterial({ map: logo, toneMapped: false }), [-2.0, 2.2, -D / 2 + 0.15], [4.6, 1.44, 0.04]));
    const desk = new THREE.Group();
    desk.position.set(-2.4, 0, -D / 2 + 3.0);
    R.add(desk);
    desk.add(
      o.M(o.G.box, o.toon(0xf3f1ec), [0, 0.55, 0], [3.2, 1.1, 0.7], [0, 0, 0], 0.03),
      o.M(o.G.box, o.toon(0xf3f1ec), [1.85, 0.55, -0.55], [0.7, 1.1, 1.8], [0, 0, 0], 0.03),
      o.M(o.G.box, o.glow(acc), [0, 0.75, 0.36], [3.2, 0.08, 0.01]),
      o.M(o.G.box, o.toon(T.wood[0]), [0.3, 1.13, 0], [3.8, 0.06, 0.85], [0, 0, 0], 0.03),
      o.M(o.G.box, o.toon(0x1d1f27), [-0.6, 1.35, -0.1], [0.5, 0.34, 0.04], [0, 0.3, 0], 0.06),
    );
    const sofa = new THREE.Group();
    sofa.position.set(-W / 2 + 1.6, 0, D / 2 - 1.6);
    sofa.rotation.y = Math.PI / 2;
    R.add(sofa);
    const rug = new THREE.Color(T.rug[0]).getHex();
    sofa.add(
      o.M(o.G.box, o.toon(rug), [0, 0.22, 0], [2.2, 0.3, 0.65], [0, 0, 0], 0.03),
      o.M(o.G.box, o.toon(rug), [0, 0.5, -0.27], [2.2, 0.5, 0.15], [0, 0, 0], 0.03),
    );
    R.add(o.M(o.G.cyl, o.toon(T.wood[0]), [-W / 2 + 2.7, 0.22, D / 2 - 1.6], [0.45, 0.05, 0.45], [0, 0, 0], 0.06));
    for (const [px, pz] of [
      [-W / 2 + 0.6, -D / 2 + 0.7],
      [W / 2 - 3.6, -D / 2 + 0.7],
      [-W / 2 + 0.6, D / 2 - 0.5],
    ]) {
      const pt = o.realPlant();
      pt.scale.setScalar(1.4);
      pt.position.set(px, 0, pz);
      R.add(pt);
    }
    const mr = new THREE.Group();
    mr.position.set(W / 2 - 1.7, 0, -D / 2 + 2.0);
    R.add(mr);
    const glass = new THREE.MeshBasicMaterial({ color: 0xbfe6ff, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
    for (const [x, z, sx, sz] of [
      [-1.5, 0, 0.05, 3.6],
      [-0.95, 1.8, 1.1, 0.05],
      [1.05, 1.8, 0.9, 0.05], // walk view: the gap between the two panes is the door of the PM room
    ]) {
      mr.add(o.M(o.G.box, glass, [x, 1.2, z], [sx, 2.4, sz]));
      mr.add(o.M(o.G.box, o.toon(0x2a2d36), [x, 2.42, z], [Math.max(sx, 0.06), 0.06, Math.max(sz, 0.06)]));
    }
    mr.add(o.M(o.G.box, o.toon(T.wood[0]), [0, 0.42, 0], [1.6, 0.06, 1.0], [0, 0, 0], 0.04), o.M(o.G.cyl, o.toon(T.wood[1]), [0, 0.2, 0], [0.08, 0.4, 0.08]));
    for (const [x, z] of [
      [-0.55, -0.8],
      [0.55, -0.8],
      [-0.55, 0.8],
      [0.55, 0.8],
    ])
      mr.add(o.M(o.G.box, o.toon(0x3a3d48), [x, 0.3, z], [0.4, 0.06, 0.4], [0, 0, 0], 0.08));
    mr.add(o.M(o.G.box, o.toon(0xffffff), [0, 1.5, -1.7], [1.8, 1.0, 0.04]));
    const ml = label("Phòng PM", { kind: "sign", size: 0.26, color: T.ui["--text"], plate: T.ui["--card"] + "ee", edge: T.ui["--gold"] + "88" });
    ml.position.set(0, 2.7, 1.8);
    mr.add(ml);
    WK.pmRoom = mr;
    const rl = label(tr("Sảnh · lễ tân"), {
      kind: "room",
      color: T.ui["--gold"],
      size: 0.7,
      plate: T.ui["--card"] + "dd",
      edge: T.ui["--gold"] + "88",
      font: `800 44px "${o.FONT}", sans-serif`,
    });
    rl.position.set(0, 4.5, -D / 2);
    R.add(rl);
    const pl = new THREE.PointLight(T.light, 12, Math.max(W, D), 1.4);
    pl.position.set(0, 3, 0);
    R.add(pl);
    o.lights.push(pl);
    o.courier = o.makeCourier(T, R, 0.4, -D / 2 + 4.6);
  }
  /** A whiteboard with sticky notes for a project room's back wall. */
  function whiteboard(n) {
    const g = new THREE.Group();
    g.add(o.M(o.G.box, o.toon(0xf7f7f4), [0, 0, 0], [2.4, 1.3, 0.05], [0, 0, 0], 0.03), o.M(o.G.box, o.toon(0x9aa0aa), [0, -0.7, 0.06], [2.4, 0.06, 0.1]));
    for (let k = 0; k < 9; k++)
      g.add(
        o.M(
          o.G.box,
          o.toon([0xffd34f, 0xff9ab0, 0x9be7c4, 0x9cc8ff][(k + n) % 4]),
          [-0.85 + (k % 3) * 0.85 + ((k * 7 + n) % 3) * 0.06, 0.32 - Math.floor(k / 3) * 0.36, 0.035],
          [0.26, 0.26, 0.01],
        ),
      );
    return g;
  }
}

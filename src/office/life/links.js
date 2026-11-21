import * as THREE from "three";

/**
 * Links: who talks to whom, drawn as packets between characters.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupLinks(o) {
  Object.defineProperties(o, {
    PACKET: { get: () => PACKET, configurable: true },
    anchors: { get: () => anchors, configurable: true },
    dropLink: { get: () => dropLink, configurable: true },
    linkEvent: { get: () => linkEvent, configurable: true },
    links: {
      get: () => links,
      set: (v) => {
        links = v;
      },
      configurable: true,
    },
    stepLinks: { get: () => stepLinks, configurable: true },
  });
  const { scene } = o;
  // Kinds and colours: main hands work to a subagent, a subagent returns its result, two sessions message each other,
  // one worktree merges into another. An event draws an arc with a packet flying along it, then fades out.
  // Cost: an arc exists only for a few seconds after an event, at most MAX_LINKS at once; with none, nothing animates.
  const LINK = { dispatch: 0x7c7cf5, result: 0x3ecf8e, message: 0xf5a524, merge: 0xc084fc };
  const MAX_LINKS = 12,
    FLY = 1.3,
    FADE = 2.5,
    PACKET = new THREE.SphereGeometry(0.16, 16, 12);
  let links = [];
  const anchors = new Map(); // worktree name -> corner group, set in buildCorner
  function endPoint(ob) {
    const v = new THREE.Vector3();
    ob.getWorldPosition(v);
    v.y += ob.isGroup && anchors.has(ob.userData.wt) ? 0.4 : 1.7;
    return v;
  }
  function linkEvent(from, to, kind) {
    if (!from || !to || from === to) return;
    const a = endPoint(from),
      b = endPoint(to),
      mid = a.clone().add(b).multiplyScalar(0.5);
    mid.y += 1 + a.distanceTo(b) * 0.25;
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    // A thin tube, since WebGL lines are always 1 px wide; a handful at once is cheap.
    const line = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 32, 0.045, 6),
      new THREE.MeshBasicMaterial({ color: LINK[kind], transparent: true, opacity: 0.9, depthTest: false }),
    );
    const dot = new THREE.Mesh(PACKET, new THREE.MeshBasicMaterial({ color: LINK[kind], depthTest: false }));
    line.renderOrder = dot.renderOrder = 5;
    scene.add(line, dot);
    links.push({ line, dot, curve, born: performance.now() / 1000 });
    while (links.length > MAX_LINKS) dropLink(links[0]);
    o.invalidate();
  }
  function dropLink(l) {
    scene.remove(l.line, l.dot);
    l.line.geometry.dispose();
    l.line.material.dispose();
    l.dot.material.dispose();
    links = links.filter((x) => x !== l);
  }
  function stepLinks(s) {
    for (const l of [...links]) {
      const age = s - l.born;
      if (age > FLY + FADE) {
        dropLink(l);
        continue;
      }
      if (age <= FLY) l.curve.getPoint(o.reduced ? 1 : age / FLY, l.dot.position);
      l.dot.visible = age <= FLY + 0.3;
      l.line.material.opacity = age <= FLY ? 0.9 : 0.9 * (1 - (age - FLY) / FADE);
    }
  }
  const byName = (n) => o.agents3d.find((x) => x.data.name === n && !x.data.helper)?.group;
  // ponytail: cross-session messages and worktree merges need a transcript or git source; only dispatch/result are live.
}

/**
 * People who are not agents (master plan G8.3, GDD v0.6 §9): a receptionist behind the reception desk and passers-by
 * on the street's pavements, from the map's layout `npc` list ({ role: "reception" | "walk", x, z, ry, x0, x1 } in the
 * world's coordinates). They wear avatars already read for the agents (no extra files), never the player's own. They
 * move only in walk view, where the scene draws every frame anyway: the overview stays still and idle.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupNpcs(o) {
  Object.defineProperties(o, {
    npcs: { get: () => list, configurable: true },
    stepNpcs: { get: () => stepNpcs, configurable: true },
  });
  const { WK } = o;
  let list = [],
    builtFor = null;
  const WALK_V = 1.25; // an unhurried walk, m/s
  function build() {
    for (const n of list) n.p.root.removeFromParent();
    list = [];
    builtFor = o.world;
    const want = WK.lay?.npc ?? [],
      ids = Object.keys(window.WALK?.fbx ?? {}).filter((id) => id !== WK.pm);
    if (!want.length || !ids.length) return;
    want.forEach((n, i) => {
      const p = o.person(ids[(i * 7) % ids.length]),
        clip = n.role === "walk" ? "walk_neutral" : "idle_neutral_01",
        act = p.mixer.clipAction(o.personClip(clip, p.restY));
      act.time = i * 0.37; // not all in step
      act.play();
      p.root.position.set(n.x, 0, n.z);
      p.root.rotation.y = n.ry ?? 0;
      o.world.add(p.root);
      list.push({ ...n, p, dir: n.ry === -Math.PI / 2 ? -1 : 1 });
    });
  }
  function stepNpcs(dt) {
    if (!WK.on || !o.world || !o.PPL?.loaded || !WK.batch?.done) return;
    if (builtFor !== o.world) build();
    for (const n of list) {
      n.p.mixer.update(dt);
      if (n.role !== "walk") continue;
      const r = n.p.root;
      r.position.x += n.dir * WALK_V * dt;
      // at the end of the pavement they turn round
      if ((n.dir > 0 && r.position.x > n.x1) || (n.dir < 0 && r.position.x < n.x0)) {
        n.dir = -n.dir;
        r.rotation.y = n.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      }
    }
  }
}

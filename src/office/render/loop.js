/**
 * The render loop: draws on demand, at 30 frames per second only while something moves.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupLoop(o) {
  Object.defineProperties(o, {
    disposeStale: { get: () => disposeStale, configurable: true },
    frames: {
      get: () => frames,
      set: (v) => {
        frames = v;
      },
      configurable: true,
    },
    invalidate: { get: () => invalidate, configurable: true },
    last: {
      get: () => last,
      set: (v) => {
        last = v;
      },
      configurable: true,
    },
    needs: {
      get: () => needs,
      set: (v) => {
        needs = v;
      },
      configurable: true,
    },
    rafId: {
      get: () => rafId,
      set: (v) => {
        rafId = v;
      },
      configurable: true,
    },
    viewSize: {
      get: () => viewSize,
      set: (v) => {
        viewSize = v;
      },
      configurable: true,
    },
  });
  const {
    WK,
    applyStatus,
    camera,
    cleanups,
    controls,
    draw,
    every,
    labelR,
    labelsEl,
    lifeBusy,
    onDoc,
    placePins,
    scene,
    stale,
    stepLife,
    stepLinks,
    stepSound,
    tr,
  } = o;
  let frames = 0,
    viewSize = { width: 0, height: 0 },
    needs = true,
    last = 0,
    rafId = 0;
  const animating = () =>
    o.active &&
    !document.hidden &&
    document.hasFocus() &&
    (WK.live() ||
      o.fly ||
      o.links.length > 0 ||
      lifeBusy() ||
      // passers-by keep walking in walk view while the player stands (at 30 fps, 10 after a minute without input)
      (!o.reduced && (o.playing || !!o.AMB.fx || o.agents3d.some((a) => a.status !== "idle") || (WK.on && o.npcs.length > 0))));
  // Old materials are disposed only after the new world has drawn once. Disposing first releases their shader programs,
  // so three.js compiled every shader again on each rebuild (seconds of blocked main thread with many agents).
  function disposeStale() {
    for (const x of stale.splice(0)) {
      x.map?.dispose();
      x.dispose();
    }
  }
  cleanups.push(disposeStale);
  function invalidate() {
    needs = true;
    if (o.active && !rafId) rafId = requestAnimationFrame(loop);
  }
  function loop(now) {
    const wkT0 = performance.now();
    rafId = 0;
    const anim = animating();
    // walking draws every frame; everything else stays at 30, and at 10 a minute after the last input (busy agents
    // still type, at a third of the cost: 30 fps was a quarter of a core in the built app)
    if (anim && now - last < (WK.live() && WK.q.level < 2 ? 0 : performance.now() - WK.input > 60_000 ? 100 : 33)) {
      rafId = requestAnimationFrame(loop);
      return;
    }
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (o.playing) {
      o.t = Math.min(0, o.t + dt * 60);
      o.slider.value = o.t;
      o.tLabel();
      if (o.t >= 0) o.stopPlay();
      applyStatus();
    }
    // Labels hang off desks and walkers, not the bobbing bodies: redraw them only when the camera or a walker moves.
    // Read before stepping, so the step that ends a walk or a camera flight still places the labels.
    const life = lifeBusy(),
      moved = o.fly || life;
    if (o.fly) o.stepFly(dt);
    if (anim && !o.reduced) tick(now / 1000);
    if (o.links.length) stepLinks(now / 1000);
    if (life) stepLife(dt);
    o.stepPeople(dt, now);
    o.stepNpcs(dt);
    o.stepCity(dt); // the city's traffic, in walk view
    if (WK.on) o.stepWalk(dt);
    if (o.AMB.fx && !o.reduced) o.stepWeather(dt);
    if (WK.on && !o.reduced) o.stepParts(dt);
    stepSound(dt);
    // After a rebuild the people go back on their carriers over a few timer turns: until they are all on, the canvas
    // keeps the last frame instead of showing the office without them (a flash); the labels still follow. peopleApply
    // asks for the frame.
    const settling = o.PPL.list.length < o.PPL.total && performance.now() - o.PPL.at < 2000;
    if (needs || anim) {
      if (!settling) {
        draw(WK.on ? WK.cam : camera);
        if (stale.length) disposeStale();
        frames++;
      }
      if (moved || needs) labelR.render(scene, WK.on ? WK.cam : camera); // needs: a step above may have changed a label
      labelsEl.dataset.zoom = WK.on ? "near" : camera.zoom < 0.9 ? "far" : camera.zoom < 1.6 ? "mid" : "near";
      if (!settling) needs = false;
      placePins();
    }
    // invalidate() may have queued a frame during this one; a second request would start a second loop that never ends,
    // and the loops pile up over a long session (each one re-runs every frame).
    if (WK.on) o.walkQuality(now, performance.now() - wkT0);
    if (animating() && !rafId) rafId = requestAnimationFrame(loop);
  }
  function tick(s) {
    o.lights.forEach((l, i) => (l.intensity = ((l.userData.base ?? 12) + Math.sin(s * 7 + i * 2) * 0.8) * o.AMB.lamp));
    for (const it of o.agents3d) {
      const st = it.status;
      if (st === "waiting") it.bang.position.y = 2.35 + Math.sin(s * 4) * 0.08;
      if (st === "stuck") it.aura.material.opacity = 0.12 + Math.abs(Math.sin(s * 3)) * 0.18;
      if (st === "idle") it.zz.position.y = it.zzY + ((s * 0.3) % 0.3);
    }
  }
  // ponytail: frame counter only with ?debug, to measure cost; no on-screen setting for it.
  if (false)
    every(() => {
      console.log(`render: ${frames} fps · ${tr(animating() ? "đang animate (≤30)" : "đứng yên")}`);
      frames = 0;
    }, 1000);
  onDoc("visibilitychange", invalidate);
  controls.addEventListener("change", invalidate);
}

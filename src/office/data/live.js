/**
 * Live data: turns the app's sessions, tabs and monitors into the scene's projects and characters on every poll.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupLive(o) {
  Object.defineProperties(o, {
    destroy: { get: () => destroy, configurable: true },
    fed: {
      get: () => fed,
      set: (v) => {
        fed = v;
      },
      configurable: true,
    },
    setActive: { get: () => setActive, configurable: true },
    setOptions: { get: () => setOptions, configurable: true },
    update: { get: () => update, configurable: true },
  });
  const {
    $,
    REAL,
    applyStatus,
    build,
    cleanups,
    controls,
    curTheme,
    drawWall,
    dropLink,
    fit,
    giRT,
    meet,
    orgShow,
    post,
    record,
    refreshCard,
    renderer,
    resize,
    returnTerm,
    setLamp,
    setMode,
    showCard,
    showMon,
    syncHelpers,
    timers,
    tr,
  } = o;
  const known = new Map(); // agent id -> the object the scene holds, so card state (tab, session) survives polls
  let shape = "",
    prevSubs = null,
    flewFirst = false;
  function toInternal(a, room) {
    const ob = known.get(a.id) ?? { id: a.id };
    Object.assign(ob, {
      name: a.name,
      status: a.status,
      waitingFor: a.waitingFor ?? null,
      topic: a.topic ?? "",
      branch: a.branch ?? "",
      cpu: a.cpu ?? null,
      ask: a.ask ?? null,
      queued: a.queued ?? null,
      exited: !!a.exited,
      room,
      subs: (a.subs ?? []).map((x) => [x.type, x.description, x.done, x.id]),
      tasks: (a.tasks ?? []).map((x) => ["bash", x.description, x.running, x.id]),
    });
    ob.history = record(ob.id, ob.status);
    known.set(a.id, ob);
    return ob;
  }
  /** What forces a rebuild: rooms, corners, desks, helpers and ports. Status and text alone only repaint. */
  const shapeOf = (d) =>
    JSON.stringify([
      d.projects.map((p) => [
        p.name,
        p.worktrees.map((w) => [
          w.name,
          w.branch,
          w.ports.map((x) => x.port),
          // helpers come and go without a rebuild (syncHelpers): no map sizes anything by them
          w.agents.map((a) => [a.id, a.name]),
        ]),
      ]),
      d.yard.map((a) => a.id),
      (d.monitors ?? []).map((m) => [m.id, m.name, m.tool, m.project, m.targetName]),
    ]);
  // While the view is hidden only the newest data is kept; it is applied when the view shows again. A rebuild behind
  // the terminal cost the terminal view its frames, and nobody sees the scene then.
  let hiddenData = null;
  // checks only (options.debug): a team fed by hand stands in for the app's data, which polls would replace
  let fed = null;
  function update(data) {
    if (fed && data !== fed) return;
    o.ORG.data = data;
    if (!$("orgBox").hidden) orgShow();
    if (!o.active) {
      hiddenData = data;
      return;
    }
    const ids = new Set();
    o.projects = data.projects.map((p) => ({
      name: p.name,
      worktrees: p.worktrees.map((w, wi) => ({
        name: w.name,
        branch: w.branch,
        ports: w.ports.map((x) => [x.port, x.command]),
        // a worktree nobody works in yet gets one free desk, seated by the map like an agent; walk up to it (or click
        // it) to assign a task there
        agents: w.agents.length
          ? w.agents.map((a) => (ids.add(a.id), toInternal(a, p.name)))
          : [{ id: `free:${p.name}|${wi}`, free: `${p.name}|${wi}`, name: tr("Bàn trống"), status: "idle", room: p.name, subs: [], tasks: [] }],
      })),
    }));
    o.rooms = o.projects.flatMap((p) => p.worktrees);
    o.yard = data.yard.map((a) => (ids.add(a.id), toInternal(a, "yard")));
    // Keep each monitor's object (its card log lives on it); refresh its fields.
    o.monitors = (data.monitors ?? []).map((m) => Object.assign(o.monitors.find((x) => x.id === m.id) ?? {}, m));
    for (const id of known.keys()) if (!ids.has(id)) known.delete(id);
    // Subagents that started or finished since the last poll become dispatch and result events.
    const subs = new Map(),
      events = [];
    for (const p of data.projects)
      for (const w of p.worktrees)
        for (const a of w.agents)
          for (const x of a.subs) {
            subs.set(x.id, x.done);
            if (prevSubs && !prevSubs.has(x.id) && !x.done) events.push(["dispatch", a.id, x.id, x.description]);
            if (prevSubs && prevSubs.get(x.id) === false && x.done) events.push(["result", a.id, x.id, x.description]);
          }
    prevSubs = subs;
    const next = shapeOf(data);
    if (next !== shape) {
      shape = next;
      const keep = o.selected?.data.id;
      build(curTheme(), false);
      if (keep) {
        const it = o.agents3d.find((x) => x.data.id === keep);
        showCard(it ?? null);
      }
      if (o.monOpen) showMon(o.watchers.find((w) => w.data.mon.id === o.monOpen.data.mon.id) ?? null);
      if (!flewFirst && o.projects.length && o.sized) {
        flewFirst = true;
        fit();
      }
    } else {
      syncHelpers();
      applyStatus();
      if (o.selected) refreshCard(o.selected);
      for (const w of o.watchers) {
        w.data.mon = o.monitors.find((m) => m.id === w.data.mon.id) ?? w.data.mon;
        setLamp(w);
      }
      drawWall();
      if (o.monOpen) showMon(o.watchers.find((w) => w === o.monOpen) ?? null);
    }
    for (const [kind, agentId, subId, desc] of events) {
      const main = o.agents3d.find((x) => x.data.id === agentId && !x.data.helper),
        helper = o.agents3d.find((x) => x.data.id === "sub:" + subId);
      const line = desc.length > 40 ? desc.slice(0, 39) + "…" : desc;
      if (kind === "dispatch") meet(main, helper, line, "Ok!", "dispatch");
      else meet(helper, main, "✓ " + line, "👍", "result");
    }
  }

  function setOptions(ob) {
    if (ob.mode && ob.mode !== o.mode) setMode(ob.mode);
    if (ob.appTheme && ob.appTheme !== o.appThemeId) {
      o.appThemeId = ob.appTheme;
      build(curTheme(), false);
    }
    // ponytail: a language change remounts the scene from React; the strings are set once here.
  }
  function setActive(on) {
    if (o.active === on) return;
    o.active = on;
    if (on) {
      if (hiddenData) {
        const d = hiddenData;
        hiddenData = null;
        prevSubs = null; // what changed while hidden is not replayed as a burst of dispatch and result walks
        update(d);
      }
      resize();
      o.invalidate();
      if (o.selected) showCard(o.selected);
    } else {
      returnTerm(); // the Terminal view shows it in its pane
      if (o.rafId) cancelAnimationFrame(o.rafId);
      o.rafId = 0;
    }
  }
  function destroy() {
    o.active = false;
    o.gone = true;
    returnTerm();
    if (o.rafId) cancelAnimationFrame(o.rafId);
    for (const stop of timers) stop();
    for (const undo of cleanups) undo();
    for (const el of [$("map"), $("pm"), $("aWt"), $("aAgent"), $("aSeason"), $("aWeather"), $("aTime"), $("aFest")])
      if (el?._outside) document.removeEventListener("pointerdown", el._outside);
    controls.dispose();
    if (o.world)
      o.world.traverse((ob) => {
        ob.geometry?.dispose();
        for (const m of [ob.material].flat().filter(Boolean)) {
          m.map?.dispose();
          m.dispose();
        }
      });
    for (const l of [...o.links]) dropLink(l);
    for (const pass of post.passes) pass.dispose();
    post.dispose();
    for (const h of Object.values(REAL.hdri ?? {})) h?.tex.dispose();
    clearTimeout(o.giTimer);
    giRT.dispose();
    renderer.dispose();
    renderer.forceContextLoss(); // dispose() alone keeps the WebGL context; browsers cap live contexts
    o.AC?.close();
    o.root.innerHTML = "";
    o.root.classList.remove("office-root");
  }
}

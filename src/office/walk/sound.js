/**
 * Sound: notification chimes, and walk view's soundscape (room tone, steps, keyboards, rain), Web Audio only.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupSound(o) {
  Object.defineProperties(o, {
    AC: {
      get: () => AC,
      set: (v) => {
        AC = v;
      },
      configurable: true,
    },
    SND: { get: () => SND, configurable: true },
    audio: { get: () => audio, configurable: true },
    master: {
      get: () => master,
      set: (v) => {
        master = v;
      },
      configurable: true,
    },
    sfx: { get: () => sfx, configurable: true },
    soundOn: {
      get: () => soundOn,
      set: (v) => {
        soundOn = v;
      },
      configurable: true,
    },
    stepSound: { get: () => stepSound, configurable: true },
  });
  const { WK, onDoc } = o;
  // Starts on the first click (browsers block audio before a gesture), stops while the tab is hidden, one mute switch.
  let AC = null,
    master = null,
    amb = null,
    soundOn = true;
  try {
    soundOn = localStorage.getItem("office.sound") !== "off";
  } catch {}
  function audio() {
    if (!AC) {
      AC = new AudioContext();
      master = AC.createGain();
      master.gain.value = soundOn ? 1 : 0;
      master.connect(AC.destination);
    }
    return AC;
  }
  onDoc(
    "pointerdown",
    () => {
      audio().resume();
    },
    { capture: true },
  );
  onDoc("visibilitychange", () => {
    if (AC) document.hidden ? AC.suspend() : AC.resume();
  });
  // ---------- walk view soundscape (master plan B1): Web Audio only, no files, behind the sound switch ----------
  // A room tone through a reverb sized to the map, rain on the glass on a rainy day, the player's footsteps by floor
  // type, and keyboards clicking at the desks of busy agents nearby, each placed in 3D (HRTF) at its desk.
  const FLOOR = { garage: "concrete", pods: "carpet", dept: "carpet", hq: "wood", tower: "tile" };
  const SND = { live: null, phase: 0, next: 0, hits: { open: 0, muffled: 0 } }; // hits: keyboard bursts heard, by path
  function noise(sec, brown) {
    const b = AC.createBuffer(1, AC.sampleRate * sec, AC.sampleRate),
      d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) {
      const w = Math.random() * 2 - 1;
      d[i] = brown ? (last = (last + 0.02 * w) / 1.02) * 3.5 : w;
    }
    return b;
  }
  function sndOn() {
    if (SND.live) return;
    const loop = (buf) => Object.assign(AC.createBufferSource(), { buffer: buf, loop: true }),
      out = AC.createGain(),
      rev = AC.createConvolver(),
      wet = AC.createGain(),
      big = WK.map === "tower" || WK.map === "hq";
    // the reverb: decaying noise, longer in the big halls
    const ir = AC.createBuffer(2, AC.sampleRate * (big ? 1.6 : 0.9), AC.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, big ? 3 : 4);
    }
    rev.buffer = ir;
    wet.gain.value = 0.25;
    out.connect(master);
    out.connect(rev).connect(wet).connect(master);
    const tone = loop(noise(4, true)),
      toneF = Object.assign(AC.createBiquadFilter(), { type: "lowpass" }),
      toneG = AC.createGain();
    toneF.frequency.value = 380;
    toneG.gain.value = 0.05;
    tone.connect(toneF).connect(toneG).connect(out);
    const rain = loop(noise(3, false)),
      rainF = Object.assign(AC.createBiquadFilter(), { type: "bandpass" }),
      rainG = AC.createGain();
    rainF.frequency.value = 2600;
    rainF.Q.value = 0.6;
    rainG.gain.value = 0;
    rain.connect(rainF).connect(rainG).connect(out);
    tone.start();
    rain.start();
    SND.live = { out, tone, rain, rainG, step: noise(0.08, false), click: noise(0.02, false) };
  }
  function sndOff() {
    if (!SND.live) return;
    const L = SND.live;
    SND.live = null;
    L.out.gain.setTargetAtTime(0, AC.currentTime, 0.1);
    setTimeout(() => (L.tone.stop(), L.rain.stop(), L.eng?.osc.stop(), L.out.disconnect()), 400);
  }
  /** A short burst of `buf` through a filter, at `pos` in the room (or at the listener when null). */
  function sndHit(buf, type, freq, vol, pos) {
    const L = SND.live,
      src = Object.assign(AC.createBufferSource(), { buffer: buf }),
      f = Object.assign(AC.createBiquadFilter(), { type }),
      g = AC.createGain();
    f.frequency.value = freq;
    g.gain.value = vol;
    src.playbackRate.value = 0.85 + Math.random() * 0.3;
    let tail = src.connect(f).connect(g);
    if (pos) {
      const pn = new PannerNode(AC, {
        panningModel: "HRTF",
        distanceModel: "inverse",
        refDistance: 1,
        rolloffFactor: 1.4,
        positionX: pos.x,
        positionY: pos.y,
        positionZ: pos.z,
      });
      tail = tail.connect(pn);
    }
    tail.connect(L.out);
    src.start();
  }
  function stepSound(dt) {
    const run = WK.on && AC && soundOn && AC.state === "running" && !document.hidden;
    if (!run) return void sndOff();
    sndOn();
    const L = SND.live,
      c = WK.cam,
      lis = AC.listener,
      t = AC.currentTime;
    if (c) {
      c.getWorldDirection(o.v3y);
      if (lis.positionX) {
        lis.positionX.setValueAtTime(c.position.x, t);
        lis.positionY.setValueAtTime(c.position.y, t);
        lis.positionZ.setValueAtTime(c.position.z, t);
        lis.forwardX.setValueAtTime(o.v3y.x, t);
        lis.forwardY.setValueAtTime(o.v3y.y, t);
        lis.forwardZ.setValueAtTime(o.v3y.z, t);
      }
    }
    L.rainG.gain.setTargetAtTime(o.AMB.now?.weather === "rain" ? 0.05 : 0, t, 0.5);
    // a ridden scooter's engine (walk/ride.js): a low saw through a low-pass, higher and louder with the speed
    if (WK.ride && !L.eng) {
      const osc = Object.assign(AC.createOscillator(), { type: "sawtooth" }),
        f = Object.assign(AC.createBiquadFilter(), { type: "lowpass" }),
        g = AC.createGain();
      g.gain.value = 0;
      osc.connect(f).connect(g).connect(L.out);
      osc.start();
      L.eng = { osc, f, g };
    }
    if (L.eng) {
      const v = Math.abs(WK.ride?.v ?? 0);
      L.eng.g.gain.setTargetAtTime(WK.ride ? 0.03 + v * 0.004 : 0, t, 0.15);
      L.eng.osc.frequency.setTargetAtTime(52 + v * 9, t, 0.1);
      L.eng.f.frequency.setTargetAtTime(260 + v * 70, t, 0.1);
    }
    // footsteps: two a stride, the floor's own sound
    if (WK.speed > 0.3 && !WK.fly && !WK.ride) {
      const before = SND.phase;
      SND.phase += dt * WK.speed * 1.9;
      if (Math.floor(before / Math.PI) !== Math.floor(SND.phase / Math.PI)) {
        const kind = FLOOR[WK.map] ?? "carpet",
          [type, freq, vol] = {
            carpet: ["lowpass", 500, 0.25],
            wood: ["bandpass", 1100, 0.35],
            tile: ["bandpass", 1800, 0.3],
            concrete: ["highpass", 1200, 0.3],
          }[kind];
        sndHit(L.step, type, freq, vol * (WK.speed > 3.2 ? 1.4 : 1), null);
      }
    }
    // keyboards: busy agents within 9 m type in bursts; behind a wall or a glass partition (a tall solid on the way)
    // they come through quieter and dull, the highs taken out
    if (performance.now() > SND.next) {
      SND.next = performance.now() + 70 + Math.random() * 120;
      for (const it of o.PPL.list)
        if (it.status === "busy" && it.group && Math.random() < 0.35) {
          it.group.getWorldPosition(o.v3y);
          if (o.v3y.distanceToSquared(WK.pos) >= 81) continue;
          const open = o.walkSight(WK.pos.x, WK.pos.z, o.v3y.x, o.v3y.z) > 0.9;
          SND.hits[open ? "open" : "muffled"]++;
          if (open) sndHit(L.click, "highpass", 2500, 0.18, o.v3y.setY(0.8));
          else sndHit(L.click, "bandpass", 900, 0.06, o.v3y.setY(0.8));
        }
    }
  }
  function tone(freqs, { gap = 0.12, dur = 0.25, vol = 0.12, type = "sine" } = {}) {
    if (!AC || !soundOn || AC.state !== "running") return;
    freqs.forEach((f, i) => {
      const ob = AC.createOscillator(),
        g = AC.createGain(),
        t0 = AC.currentTime + i * gap;
      ob.type = type;
      ob.frequency.value = f;
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(vol, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      ob.connect(g).connect(master);
      ob.start(t0);
      ob.stop(t0 + dur + 0.05);
    });
  }
  // Notification sounds: an agent asks (two rising notes), an agent finishes (three soft notes), a message lands (pop).
  const sfx = (k) =>
    o.active &&
    {
      ask: () => tone([880, 1175], { gap: 0.15, vol: 0.14 }),
      done: () => tone([660, 880, 1320], { gap: 0.09, vol: 0.09 }),
      pop: () => tone([520], { type: "triangle", dur: 0.09, vol: 0.08 }),
      deliver: () => tone([784, 1047], { gap: 0.07, type: "triangle", dur: 0.12, vol: 0.08 }),
    }[k]?.();
}

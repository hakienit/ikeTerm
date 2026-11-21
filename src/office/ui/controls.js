import { store } from "../util.js";

/**
 * The HUD's controls: the 4D timeline slider and its play button, the walking-people and sound switches.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupControls(o) {
  Object.defineProperties(o, {
    setMode: { get: () => setMode, configurable: true },
    slider: { get: () => slider, configurable: true },
    stopPlay: { get: () => stopPlay, configurable: true },
    tLabel: { get: () => tLabel, configurable: true },
  });
  const { $, applyStatus, audio, resize, tr } = o;
  const slider = $("t");
  const tLabel = () => {
    $("tLabel").textContent = o.t >= 0 ? tr("bây giờ") : tr("{n} phút trước", { n: Math.round(-o.t / 60) });
    $("timeline").toggleAttribute("data-live", o.t < 0 || o.playing); // folded to its play button while it shows now
  };
  function setMode(m) {
    o.mode = m;
    o.t = 0;
    slider.value = 0;
    tLabel();
    $("timeline").classList.toggle("on", m === "4d");
    requestAnimationFrame(resize);
    applyStatus();
  }
  function stopPlay() {
    o.playing = false;
    $("play").textContent = "▶";
  }
  // 4D (with the time slider) is the chosen default; 3D lives only in ikeTerm's Settings ("office.mode"), with ?mode=3d here.
  slider.oninput = () => {
    o.t = +slider.value;
    tLabel();
    applyStatus();
  };
  $("play").onclick = () => {
    if (o.playing) return stopPlay();
    if (o.t >= 0) o.t = -1800;
    o.playing = true;
    o.last = performance.now();
    $("play").textContent = "❚❚";
    o.invalidate();
  };
  const walkBtn = $("walk");
  const showWalk = () => {
    walkBtn.setAttribute("aria-pressed", o.walkOn);
    walkBtn.textContent = tr(o.walkOn ? "Đi lại: bật" : "Đi lại: tắt");
  };
  o.walkOn = store("office.walk") !== "off";
  showWalk();
  const soundBtn = $("sound");
  const showSound = () => {
    soundBtn.setAttribute("aria-pressed", o.soundOn);
    soundBtn.textContent = tr(o.soundOn ? "Âm báo: bật" : "Âm báo: tắt");
  };
  showSound();
  soundBtn.onclick = () => {
    o.soundOn = !o.soundOn;
    store("office.sound", o.soundOn ? "on" : "off");
    showSound();
    audio();
    o.master.gain.value = o.soundOn ? 1 : 0;
  };
  walkBtn.onclick = () => {
    o.walkOn = !o.walkOn;
    store("office.walk", o.walkOn ? "on" : "off");
    showWalk();
  };
}

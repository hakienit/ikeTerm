import * as THREE from "three";
import { store } from "../util.js";

/**
 * Company events (master plan C10): a daily standup and a cheer, simulated; they never touch the runtime.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupEvents(o) {
  Object.defineProperties(o, {
    officeEvent: { get: () => officeEvent, configurable: true },
  });
  const { every, faceTo, later, onTrip, talk, tr, walk } = o;
  // A standup at 10:00 (once a day) and a cheer when a mission completes: in each project room the idle agents meet
  // in a ring at the room's middle, say a line each, and go back to their desks. Working agents keep working: an
  // event only moves people whose agents have nothing to do.
  const EVENT_LINES = {
    standup: ["Hôm qua xong phần API.", "Hôm nay làm test.", "Không bị chặn gì.", "Cần review PR.", "Đang dọn nợ kỹ thuật."],
    cheer: ["Tuyệt vời!", "Xong rồi!", "Chúc mừng cả đội!", "Làm tốt lắm!"],
  };
  function officeEvent(kind) {
    let n = 0;
    // a map with a meeting room (roomCenters entry with `meet`: rx × rz, the ring round its table, and `via`: the way in
    // through its door) gathers everyone there; otherwise each project room meets at its own middle
    const meet = o.roomCenters.find((r) => r.meet);
    for (const rc of meet ? [meet] : o.roomCenters) {
      const crew = o.agents3d.filter((i) => !i.data.helper && i.status === "idle" && (meet || i.data.room === rc.name) && !onTrip(i)),
        [rx, rz] = rc.meet ?? [1.1, 1.1];
      crew.forEach((it, k) => {
        const a = (k / Math.max(1, crew.length)) * Math.PI * 2,
          at = rc.pos
            .clone()
            .setY(0)
            .add(new THREE.Vector3(Math.cos(a) * rx, 0, Math.sin(a) * rz));
        walk(it, [...(rc.via ?? []), at], () => {
          faceTo(it, rc.pos.clone().setY(0), 6);
          later(() => talk(it, tr(EVENT_LINES[kind][(k + n) % EVENT_LINES[kind].length])), 600 + k * 1300);
          return kind === "standup" ? 8 + crew.length * 1.4 : 5;
        });
        n++;
      });
    }
    return n;
  }
  /** Runs today's 10:00 standup once, when the Office is open at or after 10:00 and before noon. */
  function eventsTick() {
    const d = new Date(),
      day = d.toDateString();
    if (d.getHours() >= 10 && d.getHours() < 12 && store("office.ev.standup") !== day && o.agents3d.length) {
      store("office.ev.standup", day);
      officeEvent("standup");
    }
  }
  every(eventsTick, 30_000);
}

// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.

// Today's Office: lobby, project rooms and Monitor room in one row, a corridor in front, the yard beyond it.
export default (kit) => {
  const { WK } = kit;
  return {
    name: "Dãy phòng",
    env: [], // only the shared scenery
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
  };
};

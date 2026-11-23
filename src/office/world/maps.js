import mapCompany from "../maps/company.js";

/**
 * Maps: the kit a map file gets, and the maps the menu offers.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupMaps(o) {
  Object.defineProperties(o, {
    MAPS: { get: () => MAPS, configurable: true },
    walkMapChips: {
      get: () => walkMapChips,
      set: (v) => {
        walkMapChips = v;
      },
      configurable: true,
    },
  });
  const { WK, addAgent, anchors, floorTex, hemi, kitProp, label, makeCourier, scene, spots } = o;
  /**
   * A map is a name, an `env` list (the Poly Haven models it draws), an optional `hdri` (the Poly Haven photo of a real
   * room in public/office/hdri/ that lights it), an optional `grade` ({ tint, lift, sat, contrast }: its colour grade, see
   * the finish pass) and a `layout`. The layout gets the sizes of what has to be placed (one plan per project room,
   * the lobby, the Monitor room, the yard) and the theme; it adds its own shell to `world` and returns where things go:
   *   lobbyX, stationX   left edge of the lobby and of the Monitor room (both sit with their front on z = 0)
   *   room(plan)         centre { x, z } of a project room
   *   yardZ, yardW       centre line and width of the yard; optional yardX, yardD, yardName
   *   yard(T, R, W, D)   optional: the map draws the yard itself (and seats the background sessions in it)
   *   rooms(), lobby()   optional: the map draws the project rooms and the lobby itself. It then seats the agents
   *                      (addAgent), names the rooms (roomCenters, WK.zones), sets the PM room (WK.pmRoom, WK.pmSpawn)
   *                      and the lobby courier
   *   stationY, stationZ optional: height and centre line of the Monitor room (a mezzanine)
   *   done()             optional: runs once everything is built
   *   status(list)       optional: runs whenever an agent's state may have changed, with every seated person ({ data,
   *                      status, room }); for what a map shows of the state itself, such as a sprint board
   *   stationFloor(w, d) optional: the material of the Monitor room's floor (wood planks otherwise)
   *   blocked()          optional: rectangles { x0, z0, x1, z1 } nobody walks on, drawn or not (water between boats)
   *   holes()            optional: rectangles where the ground is not there to stand on (a shaft going down)
   *   desk               optional: the kind of desk realDesk draws ("trestle", "crt", "rgb"), the office desk otherwise
   *   deskHue(room)      optional, with desk "rgb": the colour of a project's desk lights
   *   deck, stairs       optional: a second floor { x0, z0, x1, z1, y } and the ramp up to it { x0, z0, x1, z1, y0, y1 }
   *                      (y0 at x0, y1 at x1; y0 at z0, y1 at z1 with alongZ). Meshes one walks on carry userData.walk,
   *                      so they are not obstacles. A taller map gives `decks`, a list of floors (several rectangles may
   *                      share a height), and `stairs` as a list; a zone on a floor carries its height `y`.
   *   lobbyD, stationD   optional: depth of the lobby and of the Monitor room, to line them up with a wall
   *   open               true when the shell has the walls and the floor: rooms, lobby and Monitor room draw none
   *   ceiling            height the walking camera stays under, or nothing outdoors; ceilingAt(y) on a map of many floors
   *   dir                optional: the overview's direction [x, y, z], [1, 0.95, 1.1] otherwise
   *   near               optional: the overview camera's near plane, below zero to keep a wide ground in front
   *   yardY              optional: the height of the yard (a roof garden)
   *   frame              optional: { x0, z0, x1, z1, y1 } the overview frames, when the map reaches past it (a street)
   * The floor plan, the fly bounds and the checkpoints are read from what was built, and the zones from the rooms; a
   * layout may add zones of its own to WK.zones. The aisle agents walk along is the strip 0 < z < GAP on every map.
   */
  // What a map file (src/office/maps/) may use. The names the scene sets again on every build are getters, read while
  // the layout runs; keep and realMat are declared further down, so they are passed as calls.
  const kit = {
    WK,
    G: o.G,
    M: o.M,
    toon: o.toon,
    glow: o.glow,
    tex: o.tex,
    floorTex,
    label,
    kitProp,
    plant: (...a) => o.realPlant(...a), // the props are set up after the maps
    bookshelf: (...a) => o.realShelf(...a),
    tree: () => o.realTree(),
    makeCourier,
    addAgent,
    envModel: (...a) => o.envModel(...a),
    scene,
    hemi,
    spots,
    anchors,
    keep: (key, make) => o.keep(key, make),
    /** Makes `o` a place the player uses with E in walk view (master plan D2): `act` is "ceo", "war", "meet", "shop" or "client". */
    spot(ob, name, act) {
      ob.userData.spot = { name, act };
      o.pickable.push(ob);
    },
    realMat: (kind, w, h) => o.realMat(kind, w, h),
    get world() {
      return o.world;
    },
    get agents3d() {
      return o.agents3d;
    },
    get yard() {
      return o.yard;
    },
    get roomCenters() {
      return o.roomCenters;
    },
    get FONT() {
      return o.FONT;
    },
    get mcourier() {
      return o.mcourier;
    },
    get courier() {
      return o.courier;
    },
    set courier(v) {
      o.courier = v;
    },
  };
  const MAPS = {
    company: mapCompany(kit),
  };
  let walkMapChips = null;
}

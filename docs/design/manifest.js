// The frames of the design canvas (IKE-238). Read by index.html and, as text, by scripts/design.mjs.
//
// FRAMES: [node id, module, name, flow page, flow ids the frame shows]. The node id is `<module>.<screen>[.<state>]`, never renamed
// and never reused. The file is frames/<id>.html, saved by e2e/capture-design-*.spec.ts from mock data only. A frame sits on the
// canvas in the row of its module, in the order of this list.
// NO_UI: [flow page, flow id, why the flow has no frame]. `npm run check` fails when a flow of a DONE module is in neither list.
const DONE = ["settings"];
const FRAMES = [
  ["agents.notes", "Agents", "Notes", "agents-view", ["L6"]],

  ["settings.appearance", "Settings", "Appearance", "settings", ["A1", "A2", "A3", "A4", "S3"]],
  ["settings.terminal", "Settings", "Terminal", "settings", ["B1", "B2"]],
  ["settings.notifications", "Settings", "Notifications", "settings", ["C1", "C2", "C3"]],
  ["settings.shortcuts", "Settings", "Shortcuts", "settings", ["D1"]],
  ["settings.agent", "Settings", "Agent", "settings", ["E1", "E2", "E3", "E4", "E5"]],
  ["settings.agent.dirty", "Settings", "Agent, unsaved changes", "settings", ["S1", "S2"]],
  ["settings.accounts", "Settings", "Accounts", "settings", ["F1", "F2", "F3", "F4"]],
  ["settings.worktree", "Settings", "Worktree", "settings", ["G1", "G2", "G3", "G4", "G5"]],
  ["settings.presets", "Settings", "Presets", "settings", ["H1", "H2", "H3", "H4", "H5"]],
  ["settings.snippets", "Settings", "Saved prompts", "settings", ["I1", "I2", "I3", "I4", "I5"]],
  ["settings.usage", "Settings", "Usage", "settings", ["K1", "K2", "K3", "K4"]],
  ["settings.about", "Settings", "About", "settings", ["J1", "J2"]],
  ["settings.search", "Settings", "Search settings", "settings", ["S4"]],
  ["settings.update", "Settings", "Update banner", "settings", ["L2"]],
  ["settings.quick-actions", "Settings", "Quick actions", "settings", ["M5"]],
  ["settings.quick-actions.edit", "Settings", "Quick actions, edit mode", "settings", ["M2", "M3", "M4"]],
  ["settings.quick-actions.add", "Settings", "Quick actions, add", "settings", ["M1"]],
];
const NO_UI = [["settings", "L1", "a background check every 6 hours and when the app opens, no screen"]];

/** Extensions (Phase 6, G1; docs/p6-extensions-spec.md): what the permission review shows, and what is wider than what was approved. */
/** A workflow and its roles as `workflow.export` writes them; the page only reads the name. */
export type WorkflowBundle = { version: number; workflow: { name: string } & Record<string, unknown>; roles: unknown[] };

export type ExtLevel = "read" | "edit" | "run";
/** An MCP server of an extension: HTTP or SSE, headers only naming variables. */
export type ExtMcp = { name: string; type: "http" | "sse"; url: string; headers?: Record<string, string> };
export type ExtPermissions = { level: ExtLevel; commands?: string[]; network?: string[]; env?: string[]; actions?: ("task" | "run")[] };
export type ExtManifest = {
  schema: number;
  id: string;
  name: string;
  version: string;
  description?: string;
  contributes?: { workflows?: string[]; mcp?: ExtMcp[]; reactions?: { module: string; on: string[] }; panels?: ExtPanel[] };
  permissions: ExtPermissions;
};
/** What `extension_read` gives: the manifest and the bundles it names. */
/** A panel of an extension (G4): `run` shows it in a run of its workflows, `tab` as a card in Agents › Extensions. */
export type ExtPanel = { id: string; title: string; places: ("run" | "tab")[] };
export type ExtPackage = { manifest: ExtManifest; bundles: WorkflowBundle[]; module?: string };
export type Extension = {
  id: string;
  name: string;
  version: string;
  description: string;
  source: string;
  permissions: ExtPermissions;
  workflows: string[];
  roles: string[];
  mcp?: ExtMcp[];
  on?: string[];
  panels?: ExtPanel[];
  installedAt: string;
};

const LEVEL_TEXT: Record<ExtLevel, string> = { read: "Chỉ đọc tệp", edit: "Đọc và sửa tệp", run: "Đọc, sửa tệp và chạy lệnh" };
const RANK: Record<ExtLevel, number> = { read: 0, edit: 1, run: 2 };

/** One line per permission, in words (Vietnamese, the caller translates), with whether it is new against `old` (none: a first install). */
export function permissionLines(p: ExtPermissions, old: ExtPermissions | null = null): { text: string; params?: Record<string, string>; wider: boolean }[] {
  const was = (list: keyof Omit<ExtPermissions, "level">, x: string) => !!old && ((old[list] ?? []) as string[]).includes(x);
  const lines: { text: string; params?: Record<string, string>; wider: boolean }[] = [
    { text: LEVEL_TEXT[p.level], wider: !old || RANK[p.level] > RANK[old.level] },
  ];
  for (const c of p.commands ?? []) lines.push({ text: "Chạy lệnh {x}", params: { x: c }, wider: !was("commands", c) });
  if (p.network?.length) for (const d of p.network) lines.push({ text: "Gọi mạng tới {x}", params: { x: d }, wider: !was("network", d) });
  else lines.push({ text: "Không dùng mạng", wider: false });
  for (const v of p.env ?? []) lines.push({ text: "Đọc biến môi trường {x}", params: { x: v }, wider: !was("env", v) });
  for (const a of p.actions ?? [])
    lines.push({ text: a === "task" ? "Tạo task khi phản ứng" : "Chạy quy trình của nó khi phản ứng", wider: !was("actions", a) });
  return lines;
}

/** The headers of a server in one comparable line (`Authorization: Bearer ${TOKEN}`): which variable goes where is approved too. */
const headerText = (s: ExtMcp) =>
  Object.entries(s.headers ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}: ${v}`)
    .join(", ");

/** The MCP servers, each with whether it is new against the ones approved before (none: a first install). */
export const mcpLines = (next: ExtMcp[] = [], old: ExtMcp[] | null = null) =>
  next.map((s) => ({
    name: s.name,
    url: s.url,
    headers: headerText(s),
    wider: !old || !old.some((o) => o.name === s.name && o.url === s.url && headerText(o) === headerText(s)),
  }));

/** The events its WASM runs on, each with whether it is new against the ones approved before (none: a first install). */
export const eventLines = (next: string[] = [], old: string[] | null = null) => next.map((k) => ({ kind: k, wider: !old || !old.includes(k) }));

/** The panels, each with whether it is new, or shown somewhere new, against the ones approved before (none: a first install). */
export const panelLines = (next: ExtPanel[] = [], old: ExtPanel[] | null = null) =>
  next.map((p) => ({ ...p, wider: !old || !old.some((o) => o.id === p.id && p.places.every((x) => o.places.includes(x))) }));

/** Whether an update asks for more than was approved (a permission, an MCP server or an event its code runs on): then the user approves
 * again. */
export const isWider = (
  next: ExtPermissions,
  old: ExtPermissions,
  nextMcp: ExtMcp[] = [],
  oldMcp: ExtMcp[] = [],
  nextOn: string[] = [],
  oldOn: string[] = [],
  nextPanels: ExtPanel[] = [],
  oldPanels: ExtPanel[] = [],
) =>
  permissionLines(next, old).some((l) => l.wider) ||
  mcpLines(nextMcp, oldMcp).some((l) => l.wider) ||
  eventLines(nextOn, oldOn).some((l) => l.wider) ||
  panelLines(nextPanels, oldPanels).some((l) => l.wider);

/** A git URL clones; anything else is a folder on this machine. */
export const isGitUrl = (s: string) => /^(https:\/\/|ssh:\/\/|git@)/.test(s.trim());

/** What `extension_install` takes: the permissions the user saw are the manifest's own. */
export const installArgs = (pkg: ExtPackage, source: string) => ({
  install: { manifest: pkg.manifest, bundles: pkg.bundles, source: source.trim(), ...(pkg.module ? { module: pkg.module } : {}) },
});

/** The events of a workflow run, in words (Vietnamese, the caller translates). */
export const EVENT_TEXT: Record<string, string> = {
  "wfrun.started": "Lần chạy bắt đầu",
  "wfrun.step": "Một bước đổi trạng thái",
  "wfrun.done": "Lần chạy xong",
  "wfrun.failed": "Lần chạy lỗi",
  "wfrun.cancelled": "Lần chạy bị hủy",
  "wfrun.gate": "Một giai đoạn chờ duyệt",
};

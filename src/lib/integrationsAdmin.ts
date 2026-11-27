// Settings › Integrations, Plugin and Marketplace tabs (PLAN §13): builds the `claude` argv that Rust's
// `claude_admin` runs, and reads what those commands print. Rust runs the argv as given, so `adminCommand`
// is exactly what the confirm dialog shows. Writes carry `--scope user`; Rust refuses them otherwise.
import { joinArgs, splitArgs } from "./args.ts";

/** `scope` "managed" is set by policy; marketplace "builtin" ships with claude and cannot be updated or uninstalled. */
export type InstalledPlugin = { id: string; name: string; marketplace: string; version: string; enabled: boolean; scope: string };
export type AvailablePlugin = { id: string; name: string; description: string; marketplace: string; installs: number | null };
export type Marketplace = { name: string; source: string };
/** From `claude plugin details`, which prints text, not JSON. */
export type PluginDetails = {
  name: string;
  version: string;
  description: string;
  source: string;
  skills: number;
  agents: number;
  hooks: number;
  mcp: number;
  lsp: number;
  alwaysOnTokens: number | null;
};

const USER = ["--scope", "user"];

/** `extra` goes last: `--accept-command <sha>` for an install, `--keep-data` for an uninstall. */
export function pluginArgs(verb: "install" | "uninstall" | "enable" | "disable" | "update", id: string, extra: string[] = []): string[] {
  return ["plugin", verb, ...USER, id, "--json", ...extra];
}

/** `update` without a name updates every marketplace. */
export function marketplaceArgs(verb: "add" | "remove" | "update", nameOrSource = ""): string[] {
  return ["plugin", "marketplace", verb, ...(verb === "update" ? [] : USER), ...(nameOrSource ? [nameOrSource] : []), "--json"];
}

export const adminCommand = (args: string[]) => `claude ${joinArgs(args)}`;

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** `claude plugin list --json --available`. Available plugins come sorted by installs, unknown counts last. */
export function parsePluginList(text: string): { installed: InstalledPlugin[]; available: AvailablePlugin[] } {
  const data = parse(text) as { installed?: Record<string, unknown>[]; available?: Record<string, unknown>[] } | null;
  const installed = (data?.installed ?? []).map((p) => {
    const id = str(p.id);
    const [name, marketplace = ""] = id.split("@");
    return { id, name, marketplace, version: str(p.version), enabled: p.enabled === true, scope: str(p.scope) };
  });
  const available = (data?.available ?? [])
    .map((p) => ({
      id: str(p.pluginId),
      name: str(p.name),
      description: str(p.description),
      marketplace: str(p.marketplaceName),
      installs: typeof p.installCount === "number" ? p.installCount : null,
    }))
    .sort((a, b) => (b.installs ?? -1) - (a.installs ?? -1));
  return { installed, available };
}

/** The first `limit` plugins whose name or description holds `query` (any case), from `marketplace` when set. */
export function filterAvailable(list: AvailablePlugin[], query: string, marketplace: string, limit = 50): AvailablePlugin[] {
  const q = query.trim().toLowerCase();
  return list
    .filter((p) => (!marketplace || p.marketplace === marketplace) && (!q || p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q)))
    .slice(0, limit);
}

/** `claude plugin marketplace list --json`: the repo, URL or path each marketplace comes from. */
export function parseMarketplaces(text: string): Marketplace[] {
  const data = parse(text);
  return (Array.isArray(data) ? data : []).map((m: Record<string, unknown>) => ({
    name: str(m.name),
    source: str(m.repo) || str(m.url) || str(m.path) || str(m.source),
  }));
}

/** Reads `claude plugin details`; null when the text is not in the expected shape, so the UI shows it as is. */
export function parseDetails(text: string): PluginDetails | null {
  const head = text.match(/^(\S+) (\S+)\s*$/m);
  const count = (label: string) => Number(text.match(new RegExp(`^\\s*${label} \\((\\d+)\\)`, "m"))?.[1] ?? NaN);
  const field = (label: string) => text.match(new RegExp(`^\\s*${label}: (.*)$`, "m"))?.[1].trim() ?? "";
  const counts = { skills: count("Skills"), agents: count("Agents"), hooks: count("Hooks"), mcp: count("MCP servers"), lsp: count("LSP servers") };
  if (!head || Object.values(counts).some(Number.isNaN)) return null;
  const tok = text.match(/Always-on:\s+~([\d.]+)(k?)\s+tok/);
  return {
    name: head[1],
    version: head[2],
    description: field("Description"),
    source: field("Source"),
    ...counts,
    alwaysOnTokens: tok ? Math.round(Number(tok[1]) * (tok[2] ? 1000 : 1)) : null,
  };
}

/** The non-zero parts of `details` for one line: "6 skill", "3 hook", "~1.2k token". */
export function detailsSummary(d: PluginDetails): string[] {
  const parts = (
    [
      [d.skills, "skill"],
      [d.agents, "agent"],
      [d.hooks, "hook"],
      [d.mcp, "MCP"],
      [d.lsp, "LSP"],
    ] as const
  )
    .filter(([n]) => n > 0)
    .map(([n, label]) => `${n} ${label}`);
  if (d.alwaysOnTokens) parts.push(`~${d.alwaysOnTokens >= 1000 ? `${(d.alwaysOnTokens / 1000).toFixed(1)}k` : d.alwaysOnTokens} token`);
  return parts;
}

/** A marketplace-declared command an install runs; it must be shown and accepted by its sha256. */
export type ShownCommand = { command: string; archiveUrl: string; sha256: string };

/** The result line `--json` prints last. `shownCommand` is set when the run stopped to have a command accepted. */
export function parseResult(stdout: string): { outcome: string; message: string; shownCommand: ShownCommand | null } | null {
  const line = stdout
    .trim()
    .split("\n")
    .reverse()
    .find((l) => l.trimStart().startsWith("{"));
  const r = line ? (parse(line) as Record<string, unknown> | null) : null;
  if (!r) return null;
  const sc = r.shownCommand as Record<string, unknown> | undefined;
  return {
    outcome: str(r.outcome),
    message: str(r.message),
    shownCommand:
      sc && str(sc.sha256)
        ? { command: Array.isArray(sc.command) ? joinArgs(sc.command.map(String)) : str(sc.command), archiveUrl: str(sc.archiveUrl), sha256: str(sc.sha256) }
        : null,
  };
}

/** One row of `claude mcp list`. `source`: "user" (this account, can be removed), "claude.ai" (a connector of the
 * claude.ai account), "plugin" (brought by a plugin), "other" (a repo's or a folder's own): only "user" is edited here.
 * The target (URL or command) is not kept: it may carry a token. */
export type McpServer = {
  name: string;
  kind: "http" | "stdio";
  status: "ok" | "auth" | "failed" | "pending" | "unknown";
  source: "user" | "claude.ai" | "plugin" | "other";
};

/** `claude mcp list` prints `<name>: <url or command> - <status>` per server. `userNames` are the user-scope servers. */
export function parseMcpList(text: string, userNames: string[]): McpServer[] {
  return text.split("\n").flatMap((line): McpServer[] => {
    const m = /^(.+?): (.*) - (.+)$/.exec(line.trim());
    if (!m) return [];
    const [, name, target, state] = m;
    const status = state.includes("Connected")
      ? "ok"
      : state.includes("authentication")
        ? "auth"
        : state.includes("Failed")
          ? "failed"
          : state.includes("⏸") || /pending/i.test(state)
            ? "pending"
            : "unknown";
    const source = name.startsWith("claude.ai ") ? "claude.ai" : name.startsWith("plugin:") ? "plugin" : userNames.includes(name) ? "user" : "other";
    return [{ name, kind: /^(https?|wss?):\/\//.test(target) ? "http" : "stdio", status, source }];
  });
}

export type McpForm = { kind: "http" | "sse" | "stdio" | "json"; name: string; url: string; headers: string; command: string; env: string; json: string };

const lines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

/** `claude mcp add` / `add-json` at user scope. Options go as `--opt=value`: `-e` and `-H` take several values and
 * would swallow the server's name otherwise. A stdio server's own command follows `--`. */
export function mcpAddArgs(f: McpForm): string[] {
  const name = f.name.trim();
  if (f.kind === "json") return ["mcp", "add-json", ...USER, name, f.json.trim()];
  if (f.kind === "stdio") return ["mcp", "add", ...USER, ...lines(f.env).map((e) => `--env=${e}`), name, "--", ...splitArgs(f.command)];
  return ["mcp", "add", ...USER, "--transport", f.kind, ...lines(f.headers).map((h) => `--header=${h}`), name, f.url.trim()];
}

/** What the confirm dialog shows: header and env values and a JSON's body hidden, they often hold a token. */
export function maskedCommand(args: string[]): string {
  const json = args[1] === "add-json";
  return adminCommand(
    args.map((a, i) => {
      if (json && i === args.length - 1) return "{…}";
      const h = /^(--header=[^:]*:).*/.exec(a);
      if (h) return `${h[1]} •••`;
      const e = /^(--env=[^=]*=).*/.exec(a);
      return e ? `${e[1]}•••` : a;
    }),
  );
}

/** Why a server name cannot be used, or null. */
export function mcpNameProblem(name: string): "empty" | "bad" | null {
  if (!name.trim()) return "empty";
  return /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(name.trim()) ? null : "bad";
}

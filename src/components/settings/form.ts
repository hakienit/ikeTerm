import { joinArgs } from "@/lib/args";
import { tr } from "@/lib/i18n";
import { type LoadedConfig } from "@/types";

/** A row of the preset and saved-prompt lists: a name and a command or text. */
export type ListRow = { name: string; text: string };

/** Moves item `i` one place up. */
export const up = <T>(list: T[], i: number) => (i === 0 ? list : [...list.slice(0, i - 1), list[i], list[i - 1], ...list.slice(i + 1)]);

/** `KEY=VALUE` lines as a map. Empty lines and lines starting with `#` are skipped. A bad line gives its 1-based number. */
export function parseEnv(text: string): { env: Record<string, string>; bad: number | null } {
  const env: Record<string, string> = {};
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    const key = eq > 0 ? line.slice(0, eq).trim() : "";
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return { env, bad: i + 1 };
    env[key] = line.slice(eq + 1);
  }
  return { env, bad: null };
}

/** Why the form cannot be saved, or null. */
export function problem(presets: ListRow[], snippets: ListRow[], maxBusy: string, envText: string): string | null {
  if (presets.length === 0) return tr("Cần ít nhất một preset.");
  const names = presets.map((p) => p.name.trim());
  if (names.some((n) => n === "")) return tr("Mỗi preset cần một tên.");
  if (new Set(names).size !== names.length) return tr("Tên preset không được trùng.");
  if (snippets.some((s) => s.name.trim() === "" || s.text.trim() === "")) return tr("Mỗi prompt đã lưu cần tên và nội dung.");
  if (!/^\d+$/.test(maxBusy.trim())) return tr("Ngưỡng agent phải là số nguyên không âm.");
  const { env, bad } = parseEnv(envText);
  if (bad !== null) return tr("Dòng {n} của biến môi trường không có dạng KEY=VALUE với tên biến hợp lệ.", { n: bad });
  // ikeTerm reads sessions and transcripts from ~/.claude; this variable would move them.
  if ("CLAUDE_CONFIG_DIR" in env) return tr("CLAUDE_CONFIG_DIR chưa được hỗ trợ: ikeTerm theo dõi agent qua ~/.claude.");
  return null;
}

/** The config.json values the form edits, from a loaded config. */
export function initial(config: LoadedConfig) {
  return {
    // A preset's command is edited as one line; an empty line opens the default shell.
    presets: config.presets.map((p) => ({ name: p.name, text: joinArgs(p.command) })),
    snippets: config.snippets.map((s) => ({ name: s.name, text: s.text })),
    worktreeRoot: config.worktreeRoot ?? "",
    postCreate: config.worktreePostCreate,
    compare: config.compareCommand,
    maxBusy: String(config.maxBusyAgents),
    fullscreen: config.claudeFullscreen,
    terminalImages: config.terminalImages,
    quitAction: config.quitAction,
    hostAutostart: config.hostAutostart,
    claudeArgs: joinArgs(config.claudeArgs),
    claudeEnv: Object.entries(config.claudeEnv)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n"),
  };
}

export type Form = ReturnType<typeof initial>;

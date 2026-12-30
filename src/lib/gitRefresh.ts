/**
 * The refresh a person asks for, of one folder, as the places that offer it show it. Pure: src/lib/gitRefresh.check.ts runs it under node.
 * `elsewhere`: the host said one is already running, so it is shown as running, and this page will not hear of its end.
 */
export type Refresh = { running?: true; elsewhere?: true; error?: string };
export type Refreshes = Readonly<Record<string, Refresh>>;

/** `folders` without those `drop` names; the same object when it names none. */
function without(folders: Refreshes, drop: (path: string, r: Refresh) => boolean): Refreshes {
  const kept = Object.entries(folders).filter(([path, r]) => !drop(path, r));
  return kept.length === Object.keys(folders).length ? folders : Object.fromEntries(kept);
}

/**
 * A newer status overtakes what was held of a folder it no longer calls late: a refusal of a refresh, and the run of another. Our own
 * run stays until it answers.
 */
export const settle = (folders: Refreshes, status: Readonly<Record<string, { late?: true }>>): Refreshes =>
  without(folders, (path, r) => (!r.running || !!r.elsewhere) && !!status[path] && !status[path].late);

/** The window came back: the run of another may have ended, so the button can be pressed again. */
export const release = (folders: Refreshes): Refreshes => without(folders, (_, r) => !!r.elsewhere);

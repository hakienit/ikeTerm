// The remote hosts the user adds in Settings (Phase 5 W3, docs/p5-remote-host-spec.md 4.3): their shapes, the checks the form makes (the same as
// the Rust side's, which has the last word), and the line to run by hand when ssh does not know the machine yet. Pure code: remoteHosts.check.ts.

/** Fired on `window` when the list of hosts changed, so a screen that shows their runs reads it again. */
export const HOSTS_CHANGED = "iketerm:hosts-changed";

/** A host as the Desktop keeps it: no password, no key, only the path of a key file. */
export type RemoteHost = { id: string; name: string; destination: string; port?: number; identity?: string; hostPath?: string };

/** The form's state: numbers and optional fields stay text, an empty field means "not set". */
export type HostDraft = { id: string; name: string; destination: string; port: string; identity: string; hostPath: string };

export const EMPTY_DRAFT: HostDraft = { id: "", name: "", destination: "", port: "", identity: "", hostPath: "" };

export const draftOf = (h?: RemoteHost): HostDraft =>
  h
    ? { id: h.id, name: h.name, destination: h.destination, port: h.port ? String(h.port) : "", identity: h.identity ?? "", hostPath: h.hostPath ?? "" }
    : EMPTY_DRAFT;

/** What `remote_host_save` takes: trimmed, an empty optional field left out. */
export const hostOf = (d: HostDraft): RemoteHost => ({
  id: d.id,
  name: d.name.trim(),
  destination: d.destination.trim(),
  ...(d.port.trim() ? { port: Number(d.port.trim()) } : {}),
  ...(d.identity.trim() ? { identity: d.identity.trim() } : {}),
  ...(d.hostPath.trim() ? { hostPath: d.hostPath.trim() } : {}),
});

/** What ssh may be given as a destination: not an option, and no space or shell character. */
const DESTINATION = /^[A-Za-z0-9@._:[\]%][A-Za-z0-9@._:[\]%-]{0,254}$/;
/** Where `iketerm-host` is on the other machine: no space, since the other machine's shell reads the line. */
const HOST_PATH = /^[A-Za-z0-9_./~-]{1,200}$/;

/** Which fields are wrong (true = wrong). */
export function draftErrors(d: HostDraft): { name?: true; destination?: true; port?: true; identity?: true; hostPath?: true } {
  const e: { name?: true; destination?: true; port?: true; identity?: true; hostPath?: true } = {};
  const name = d.name.trim();
  if (!name || [...name].length > 60 || [...name].some((c) => c < " " || c === "\x7f")) e.name = true;
  if (!DESTINATION.test(d.destination.trim())) e.destination = true;
  const port = d.port.trim();
  if (port && !(/^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= 65535)) e.port = true;
  const id = d.identity.trim();
  if (id && (id.startsWith("-") || [...id].some((c) => c < " " || c === "\x7f") || /['"`$;&|<>()*?!#{}^]/.test(id))) e.identity = true;
  const path = d.hostPath.trim();
  if (path && !HOST_PATH.test(path)) e.hostPath = true;
  return e;
}

/** What a test of a connection answers (`remote_host_probe`). `kind` says what to tell the user. */
export type Probe = {
  ok: boolean;
  kind: "ok" | "hostkey" | "auth" | "missing" | "proto" | "network" | "invalid";
  message: string;
  hostVersion?: string;
  proto?: number;
  runtimes: string[];
  caps: string[];
};

const quote = (s: string) => (/^[A-Za-z0-9_./~@:%+=,-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

/** The line to run once in a terminal so ssh asks about the machine's key and remembers the answer. ikeTerm never turns that check off. */
export function sshCheckCommand(h: Pick<RemoteHost, "destination" | "port" | "identity">): string {
  return ["ssh", ...(h.port ? ["-p", String(h.port)] : []), ...(h.identity ? ["-i", quote(h.identity)] : []), quote(h.destination), "true"].join(" ");
}

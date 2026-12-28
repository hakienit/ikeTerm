/** Toasts in the bottom-right corner. Plain store, so any module (not only components) can raise one. */
export type ToastKind = "success" | "info" | "warning" | "error";
/** A button on the toast: it runs once and closes the toast. */
export type ToastAction = { label: string; run: () => void };
export type Toast = { id: number; kind: ToastKind; message: string; action?: ToastAction };
type Options = { action?: ToastAction; life?: number };

const MAX = 5;
/** Errors stay until closed, so a long git message can be read. The rest leave by themselves. */
const LIFETIME: Record<ToastKind, number | null> = { success: 4000, info: 5000, warning: 7000, error: null };

let list: Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();
const emit = () => listeners.forEach((l) => l());

function dismiss(id: number) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  const next = list.filter((t) => t.id !== id);
  if (next.length !== list.length) {
    list = next;
    emit();
  }
}

/** The pointer or the focus is on the toast (never under node). */
const held = (id: number) => !!globalThis.document?.querySelector(`[data-toast="${id}"]:is(:hover, :focus-within)`);

function show(kind: ToastKind, message: string, opts: Options = {}): number {
  // The same message already on screen is not repeated (a poll that keeps failing, a double click).
  const same = list.find((t) => t.kind === kind && t.message === message);
  // with a button on either, the newer one wins: the older button would act on what stood then
  if (same && !opts.action && !same.action) return same.id;
  if (same) dismiss(same.id);
  const id = nextId++;
  list = [...list, { id, kind, message, ...(opts.action && { action: opts.action }) }];
  // over the limit: the oldest that leaves by itself goes; one that stays until closed only when there is no other (the new one has no timer yet).
  // Never the one the person is on.
  while (list.length > MAX) {
    const free = list.filter((t) => !held(t.id));
    dismiss((free.find((t) => timers.has(t.id)) ?? free[0]).id);
  }
  const life = opts.life ?? LIFETIME[kind];
  if (life !== null) {
    // a button the person is on does not leave from under them: looked at again after another life
    const end = () => void (opts.action && held(id) ? timers.set(id, setTimeout(end, life)) : dismiss(id));
    timers.set(id, setTimeout(end, life));
  }
  emit();
  return id;
}

export const toast = {
  success: (message: string, opts?: Options) => show("success", message, opts),
  info: (message: string, opts?: Options) => show("info", message, opts),
  warning: (message: string, opts?: Options) => show("warning", message, opts),
  error: (message: string, opts?: Options) => show("error", message, opts),
  dismiss,
  /** Runs a toast's action and closes it. */
  act(id: number) {
    const t = list.find((x) => x.id === id);
    dismiss(id);
    t?.action?.run();
  },
};

/** For the Toaster component (useSyncExternalStore) and checks. */
export const toasts = {
  get: () => list,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  clear() {
    for (const t of list) clearTimeout(timers.get(t.id));
    timers.clear();
    list = [];
    emit();
  },
};

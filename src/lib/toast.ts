/** Toasts in the bottom-right corner. Plain store, so any module (not only components) can raise one. */
export type ToastKind = "success" | "info" | "warning" | "error";
export type Toast = { id: number; kind: ToastKind; message: string };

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

function show(kind: ToastKind, message: string): number {
  // The same message already on screen is not repeated (a poll that keeps failing, a double click).
  const same = list.find((t) => t.kind === kind && t.message === message);
  if (same) return same.id;
  const id = nextId++;
  list = [...list, { id, kind, message }];
  while (list.length > MAX) dismiss(list[0].id);
  const life = LIFETIME[kind];
  if (life !== null)
    timers.set(
      id,
      setTimeout(() => dismiss(id), life),
    );
  emit();
  return id;
}

export const toast = {
  success: (message: string) => show("success", message),
  info: (message: string) => show("info", message),
  warning: (message: string) => show("warning", message),
  error: (message: string) => show("error", message),
  dismiss,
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

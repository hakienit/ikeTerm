// Run: node --experimental-strip-types src/lib/toast.check.ts
import { toast, toasts } from "./toast.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const shown = () => toasts.get().map((t) => `${t.kind}:${t.message}`);

toast.error("push failed");
toast.error("push failed");
eq(shown(), ["error:push failed"], "the same message shows once");
const id = toast.info("creating…");
toast.success("saved");
toast.warning("careful");
eq(shown(), ["error:push failed", "info:creating…", "success:saved", "warning:careful"], "kinds in order");
toast.dismiss(id);
eq(shown().length, 3, "dismiss by id");
for (let i = 0; i < 10; i++) toast.success(`n${i}`);
eq(toasts.get().length, 5, "at most 5 on screen, oldest leave first");
eq(toasts.get().at(-1)?.message, "n9", "newest last");
toasts.clear();
// a toast with an action: the button runs it once and closes the toast
let ran = 0;
const act = toast.info("stopped", { action: { label: "undo", run: () => ran++ } });
eq(toasts.get()[0].action?.label, "undo", "the action is kept on the toast");
toast.act(act);
eq([ran, toasts.get().length], [1, 0], "act runs the action and closes the toast");
toasts.clear();
// the same words raised again with a button: one toast, and its button is the newer one
const first = toast.info("cancelled", { action: { label: "undo", run: () => (ran = 10) } });
const second = toast.info("cancelled", { action: { label: "undo", run: () => (ran = 20) } });
eq([first === second, toasts.get().length], [false, 1], "the newer replaces the older");
toast.act(second);
eq(ran, 20, "the newer button runs");
toasts.clear();
// and one with no button replaces one with a button: the old button does not stay under the new words
toast.info("cancelled", { action: { label: "undo", run: () => ran++ } });
toast.info("cancelled");
eq(
  toasts.get().map((t) => t.action?.label),
  [undefined],
  "the older button is gone",
);
toasts.clear();
// over the limit an error that stays until closed outlives the ones that leave by themselves
toast.error("kept");
for (let i = 0; i < 6; i++) toast.success(`s${i}`);
eq(shown(), ["error:kept", "success:s2", "success:s3", "success:s4", "success:s5"], "the oldest passing one leaves first");
toasts.clear();
for (let i = 0; i < 5; i++) toast.error(`e${i}`);
toast.success("new");
eq(shown(), ["error:e1", "error:e2", "error:e3", "error:e4", "success:new"], "only errors before it: the oldest of them leaves");
toasts.clear();
// nor does the limit take the one the person is on (the page says which; node has no page, so one is made here)
const on = toast.info("on it", { action: { label: "undo", run: () => ran++ } });
(globalThis as { document?: unknown }).document = { querySelector: (s: string) => (s.includes(`[data-toast="${on}"]`) ? {} : null) };
for (let i = 0; i < 6; i++) toast.success(`h${i}`);
eq(shown(), ["info:on it", "success:h2", "success:h3", "success:h4", "success:h5"], "the held one stays");
delete (globalThis as { document?: unknown }).document;
toasts.clear();
console.log("toast ok");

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
console.log("toast ok");

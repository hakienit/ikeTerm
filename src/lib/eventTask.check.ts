import { taskName, untitledTask } from "./eventTask.ts";

const eq = (got: unknown, want: unknown, what: string) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)} != ${JSON.stringify(want)}`);
};

const id = "tk-0123456789ab";
eq(
  [
    untitledTask({ data: { task: id, observed: "new" } }),
    untitledTask({ data: { task: id, plan: "pl-1", state: "running" } }),
    untitledTask({ data: { task: id, title: "Docs" } }),
    untitledTask({ data: { task: id, run: "wr-1", state: "running" } }),
    untitledTask({ data: { pid: 1 } }),
    untitledTask({ data: null }),
  ],
  [id, id, undefined, undefined, undefined, undefined],
  "which lines",
);
const titles = new Map([
  [id, "Fix login"],
  ["tk-gone00000000", null],
]);
eq([taskName(id, titles), taskName("tk-gone00000000", titles), taskName("tk-ffffffffffff", titles)], ["Fix login", "tk-gone0", "tk-fffff"], "names");
console.log("eventTask: ok");

// Run: node --experimental-strip-types src/lib/worktrees.check.ts
// @ts-expect-error The project has no @types/node. Node runs this file.
import { readdirSync, readFileSync } from "node:fs";
import { countsText, removal, gitNote, statusOf, toReview, listedOf } from "./worktrees.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const s = (changed: number | null, ahead: number | null = 0, behind: number | null = 0) => ({ changed, ahead, behind });
const tr = (key: string, p: Record<string, string | number> = {}) => key.replace(/\{(\w+)\}/g, (_, k) => String(p[k]));

// a folder that was not read is never done, and never a zero
eq([toReview(s(null)), toReview(s(null, null, null)), toReview(s(2)), toReview(s(0, 1))], [true, true, true, true], "to review");
eq([toReview(s(0)), toReview(s(0, null, 3)), toReview(undefined)], [false, false, false], "done");
eq([countsText(s(3, 1, 2)), countsText(s(null, 1, null)), countsText(s(null, null, null)), countsText(s(0))], ["±3 ↑1 ↓2", "↑1", "", ""], "counts");
eq(gitNote(s(null, 2), tr), "chưa đọc được thay đổi · 2 commit chưa push", "not known, commits known");
eq([gitNote(s(1), tr), gitNote(s(0), tr)], ["1 file chưa commit", ""], "known");

const listed = { "/r": s(0) };
eq(statusOf(listed, { "/r": "no" }, "/r", "/r"), s(0), "an answered folder keeps its answer");
eq(statusOf({}, { "/r": "no" }, "/r/wt", "/r"), { changed: null, ahead: null, behind: null, refused: "no" }, "a repo git would not list");
eq([statusOf({}, {}, "/x", "/r"), statusOf({}, { "/r": "no" }, "/x", null)], [undefined, undefined], "no answer and no refusal: as before");

// the three git commands that say who asked carry `auto` at every call: a bare `invoke` has no type that could ask for it
const unsaid = /["'`](git_fetch|branch_rename|worktree_add)["'`](?!\s*,\s*\{[^{}]*\bauto\b)/g;
eq('invoke("git_fetch", { path })'.match(unsaid)?.length, 1, "self-test: a call with no `auto`");
eq('act("x", "branch_rename", { from, auto: false })'.match(unsaid), null, "self-test: a call that says it");
const src = new URL("../", import.meta.url);
const bare = (readdirSync(src, { recursive: true, encoding: "utf8" }) as string[])
  .filter((f) => /\.tsx?$/.test(f) && !f.includes(".check."))
  .flatMap((f) => ((readFileSync(new URL(f.replaceAll("\\", "/"), src), "utf8") as string).match(unsaid) ?? []).map((m) => `${f}: ${m}`));
eq(bare, [], "calls that do not say who asked");

// removing: what is lost is named, and a submodule is warned of on its own, with nothing else to say too
const state = (dirty: boolean, unpushed: boolean, submodules?: boolean) => ({ dirty, unpushed, submodules });
const lost =
  "Worktree này có submodule. ikeTerm không kiểm tra bên trong: thay đổi và commit chưa push trong submodule sẽ mất, không được cất vào git stash.\n";
eq(removal(state(false, false), tr), { warning: "", force: false }, "clean, an older host");
eq(removal(state(false, false, true), tr), { warning: lost, force: true }, "clean but for a submodule");
eq(
  removal(state(true, true), tr),
  { warning: "Cảnh báo: có thay đổi chưa commit và có commit chưa push. Thay đổi chưa commit được cất vào git stash.\n", force: true },
  "dirty and unpushed",
);
eq(
  removal(state(true, false, true), tr).warning,
  `Cảnh báo: có thay đổi chưa commit. Thay đổi chưa commit ngoài submodule được cất vào git stash.\n${lost}`,
  "the stash does not cover the submodule",
);
eq(removal(state(false, true), tr), { warning: "Cảnh báo: có commit chưa push.\n", force: false }, "unpushed alone");

console.log("worktrees.check: ok");

// a repo off the sidebar is not given out, unless a tab of it is open
{
  const all = { "/r/a": 1, "/r/gone": 2, "/r/tab": 3 };
  const got = JSON.stringify(listedOf(all, ["/r/a"], [null, "/r/tab"]));
  if (got !== JSON.stringify({ "/r/a": 1, "/r/tab": 3 })) throw new Error(`listedOf: ${got}`);
}

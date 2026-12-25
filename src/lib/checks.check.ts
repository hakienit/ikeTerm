// Run: node --experimental-strip-types src/lib/checks.check.ts
import type { CheckList } from "@/types";
import {
  arrived,
  fillChecks,
  formOf,
  formOk,
  isEmpty,
  MAX_CHECKS,
  newRow,
  prepareProblem,
  rowProblem,
  sameForm,
  suggestion,
  toSave,
  visibleCommand,
} from "./checks.ts";
import { en } from "./en.ts";
import { moveStage as moved } from "./framework.ts";
import { translate } from "./translate.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
// a sentence with no line in en.ts fails here
const tr = (key: string, params?: Record<string, string | number>) => {
  if (!(key in en)) throw new Error(`no English for: ${key}`);
  return translate("vi", key, params);
};

const list: CheckList = {
  id: "cl-1",
  repo: "/r/app",
  checks: [{ name: "test", command: "npm test", minutes: 10, required: true }],
  prepare: "npm ci",
  state: "approved",
  approvedAt: "2026-12-25T00:00:00Z",
};

// what is saved goes back as it came, with the canFence the question showed
eq(toSave("/r/app", formOf(list), true), { repo: "/r/app", checks: list.checks, prepare: "npm ci", canFence: true }, "round trip");
eq(sameForm(formOf(list), formOf(list)), true, "row ids do not make a form unsaved");
const edit = (patch: object, prepare = "npm ci") => ({ checks: [{ ...formOf(list).checks[0], ...patch }], prepare });
eq(sameForm(edit({ command: " npm test " }, " npm ci "), formOf(list)), true, "spaces at the ends are not a change");
for (const [what, patch] of [
  ["command", { command: "npm t" }],
  ["minutes", { minutes: "11" }],
  ["required", { required: false }],
  ["name", { name: "unit" }],
] as const)
  eq(sameForm(edit(patch), formOf(list)), false, `a changed ${what} is unsaved`);
eq(sameForm(edit({}, ""), formOf(list)), false, "a changed preparing command is unsaved");
const two = { checks: [newRow("a", "x"), newRow("b", "y")], prepare: "" };
eq(sameForm({ ...two, checks: moved(two.checks, 0, 1) }, two), false, "a new order is unsaved");
eq(
  [moved([1, 2, 3], 2, -1), moved([1, 2], 0, -1), moved([1, 2], 1, 1)],
  [
    [1, 3, 2],
    [1, 2],
    [1, 2],
  ],
  "move",
);

// the removal is an empty form
eq(toSave("/r/app", formOf(null), false), { repo: "/r/app", checks: [], prepare: null, canFence: false }, "removal");
eq([isEmpty(formOf(null)), isEmpty(formOf(list))], [true, false], "empty");

// AC2: the guessed commands, as unsaved rows
const guess = suggestion({ install: "npm ci", test: "npm test" });
eq(toSave("/r", guess, false).checks, [{ name: "test", command: "npm test", minutes: 10, required: true }], "test guess");
eq(guess.prepare, "npm ci", "install guess is the preparing command");
eq([isEmpty(suggestion({ install: null, test: null })), isEmpty(suggestion(null))], [true, true], "nothing guessed");

// limits
const row = (patch: object) => [{ ...newRow("test", "npm test"), ...patch }];
const bad = (patch: object) => rowProblem(tr, row(patch), 0);
eq(bad({}), null, "a good row");
eq(bad({ name: " " }), "Đặt tên cho kiểm tra.", "no name");
eq(bad({ name: "x".repeat(41) }), "Tên dài tối đa 40 ký tự.", "long name");
eq(bad({ name: "ế".repeat(40) }), null, "40 characters, not bytes");
eq(bad({ command: "" }), "Nhập lệnh cho kiểm tra.", "no command");
eq(bad({ command: "ế".repeat(334) }), "Lệnh dài tối đa 1000 byte.", "1002 bytes");
for (const minutes of ["0", "61", "1.5", "", "abc", "-1"]) eq(bad({ minutes }), "Thời gian tối đa từ 1 đến 60 phút.", `minutes ${minutes}`);
for (const minutes of ["1", "60", " 5 "]) eq(bad({ minutes }), null, `minutes ${minutes}`);
const twice = [newRow("Test", "a"), newRow("test ", "b")];
eq([rowProblem(tr, twice, 0), rowProblem(tr, twice, 1)], [null, "Hai kiểm tra trùng tên."], "the second of a name, whatever its case");
eq(prepareProblem(tr, { checks: [], prepare: "npm ci" }), "Lệnh chuẩn bị cần ít nhất một kiểm tra.", "preparing command alone");
eq([formOk(tr, formOf(list)), formOk(tr, formOf(null)), formOk(tr, { checks: [], prepare: "x" })], [true, true, false], "form");
const many = (n: number) => ({ checks: Array.from({ length: n }, (_, i) => newRow(`c${i}`, "x")), prepare: "" });
eq([formOk(tr, many(MAX_CHECKS)), formOk(tr, many(MAX_CHECKS + 1))], [true, false], "ten checks");

eq(fillChecks({ canFence: true, repo: "/r/app", lists: [list] }), { canFence: true, repo: "/r/app", lists: [list] }, "answer");
eq(fillChecks(undefined), { canFence: false, repo: null, lists: [] }, "no answer");

// a save with no answer: the list read again says whether it arrived
const sent = toSave("/r/app", formOf(list), true);
eq(arrived(sent, list), true, "the sent list is held");
eq(arrived(sent, { ...list, state: "void", void: "fence" }), false, "held but not approved");
eq(arrived({ ...sent, prepare: null }, list), false, "another list is held");
eq([arrived(sent, null), arrived(toSave("/r/app", formOf(null), true), null)], [false, true], "no list: only a removal arrived");

// what the question shows of a command: nothing in it is invisible
eq(visibleCommand("npm run test\ufe0f a\u200cb\u200dc\u202e"), "npm run test⟨U+FE0F⟩ a⟨U+200C⟩b⟨U+200D⟩c⟨U+202E⟩", "hidden characters of a command are marked");
eq(visibleCommand("npm run test -- -t 'Việt'"), "npm run test -- -t 'Việt'", "a plain command is as written");

console.log("checks ok");

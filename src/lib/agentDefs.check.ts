// Run: node --experimental-strip-types src/lib/agentDefs.check.ts
import {
  BOUND_PATHS,
  applies,
  NOTE_PATHS,
  NUMBER_PATHS,
  availableText,
  blankNotes,
  canonRole,
  capOf,
  changedPaths,
  differingFields,
  differingPaths,
  draftDirty,
  draftErrors,
  draftOf,
  fieldLabel,
  fillDef,
  fillDefs,
  formOf,
  groups,
  hostForm,
  listOf,
  moveArgs,
  moveNotice,
  moveNoticeText,
  moveWord,
  movesFrom,
  nameNfc,
  notice,
  noticeText,
  numberError,
  numberValue,
  pushText,
  readEffect,
  roleDiff,
  roleFieldWord,
  roleSync,
  saveArgs,
  sameContent,
  sameLimits,
  secretField,
  sendableRole,
  stateWord,
  summaryLines,
  textOf,
  type AgentDef,
  type AgentField,
  type DefForm,
  type MoveTarget,
  type Where,
} from "./agentDefs.ts";
// @ts-expect-error The project has no @types/node. Node runs this file.
import { readFileSync } from "node:fs";
import { en } from "./en.ts";
import type { Role } from "./framework.ts";
import { SEED_ROLES } from "./frameworkSeed.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const yes = (v: boolean, what: string) => eq(v, true, what);

const def = (over: Partial<AgentDef> = {}): AgentDef => ({
  role: "dev",
  version: 3,
  state: "available",
  limits: {
    runtime: "claude",
    ceiling: {
      modes: ["headless", "terminal"],
      model: "sonnet",
      permissionModes: ["plan"],
      allow: ["Bash(git log --format=%h,%s)", "Read"],
      deny: ["WebFetch"],
    },
    budget: { maxTurns: 20, maxBudgetUsd: 1.5, maxSeconds: 600 },
  },
  notes: {
    systemPrompt: "SP-CANARY",
    rules: [{ scope: "iketerm", name: "RULE-CANARY" }],
    memory: "MEM-CANARY",
    delegation: "DEL-CANARY",
    outputContract: "OUT-CANARY",
    evaluation: "EVAL-CANARY",
  },
  limitsHash: "h",
  decidedBy: "desktop",
  deciderId: "k",
  decidedAt: "2026-12-19T10:00:00Z",
  createdAt: "2026-12-19T09:00:00Z",
  updatedAt: "2026-12-19T10:00:00Z",
  ...over,
});
const form = (d: AgentDef): DefForm => structuredClone({ limits: d.limits, notes: d.notes });
const ALL_FIELDS: AgentField[] = [
  ...BOUND_PATHS.map((name) => ({ name: name as string, bound: true })),
  ...NOTE_PATHS.map((name) => ({ name: name as string, bound: false })),
];

// ---- groups follow the host's flags ----
eq(
  groups(ALL_FIELDS).bound.map((g) => g.path),
  [...BOUND_PATHS],
  "the bound group is the host's bound paths",
);
eq(
  groups(ALL_FIELDS).unused.map((g) => g.path),
  [...NOTE_PATHS],
  "the unused group is the host's other paths",
);
const flipped = ALL_FIELDS.map((f) => (f.name === "notes.memory" ? { ...f, bound: true } : f.name === "budget.maxTurns" ? { ...f, bound: false } : f));
yes(
  groups(flipped).bound.some((g) => g.path === "notes.memory"),
  "a flag flipped to bound moves the field to the bound group",
);
yes(
  groups(flipped).unused.some((g) => g.path === "budget.maxTurns"),
  "a flag flipped to unused moves the field to the unused group",
);
eq(
  groups([{ name: "notes.future", bound: false }]).unused,
  [{ path: "notes.future", label: null }],
  "a path with no label is shown by its path in the group of its flag",
);
eq(groups([{ name: "limits.future", bound: true }]).bound, [{ path: "limits.future", label: null }], "also in the bound group");

// ---- a label is none of the Role editor's labels (a test finds a field by its exact label; "Mẫu đầu ra" holds "Đầu ra" as a word, which the spec allows) ----
const EDITOR_LABELS = [
  "Tên",
  "Mô tả một dòng",
  "Chỉ dẫn",
  "Đầu vào",
  "Đầu ra",
  "Tiêu chí xong",
  "Model (khi chưa ghép với agent của repo)",
  "Effort",
  "MCP nên dùng",
  "Skill của role",
  "MCP không dùng",
  "Từ khoá tìm agent",
  "Hủy",
  "Lưu role",
  "Xoá",
];
for (const p of [...BOUND_PATHS, ...NOTE_PATHS]) {
  const label = (fieldLabel(p) ?? "").toLowerCase();
  for (const e of EDITOR_LABELS) yes(label !== e.toLowerCase(), `label "${label}" is the editor label "${e}"`);
}

// ---- the summary never holds a stored-only field ----
const words = ["giới hạn", "chặn", "cấm", "thư mục", "repo", "ngoài"];
const sum = summaryLines(def()).join("\n");
for (const canary of ["SP-CANARY", "RULE-CANARY", "MEM-CANARY", "DEL-CANARY", "OUT-CANARY", "EVAL-CANARY"])
  yes(!sum.includes(canary), `the summary holds ${canary}`);
for (const p of NOTE_PATHS) yes(!sum.includes(fieldLabel(p) ?? "?"), `the summary holds the label of ${p}`);
for (const p of BOUND_PATHS) yes(sum.includes(fieldLabel(p) ?? "?"), `the summary lists ${p}`);
yes(
  sum.includes("claude") && sum.includes("20") && sum.includes("1.5") && sum.includes("600") && sum.includes("sonnet"),
  "the summary has the values as answered",
);
const lines = summaryLines(def());
for (const l of lines) for (const w of words) yes(!l.toLowerCase().includes(w), `the summary line "${l}" holds "${w}"`);
// empty means nothing, unset says no cap
const bare = def({
  limits: {
    runtime: "claude",
    ceiling: { modes: [], model: null, permissionModes: [], allow: [], deny: [] },
    budget: { maxTurns: null, maxBudgetUsd: null, maxSeconds: null },
  },
});
const bareText = summaryLines(bare).join("\n");
yes(
  bareText.includes("Cách chạy: không cho phép gì") &&
    bareText.includes("Chế độ quyền: không cho phép gì") &&
    bareText.includes("Công cụ được dùng: không cho phép gì"),
  "an empty list reads as nothing allowed",
);
yes(!bareText.includes("không giới hạn"), "an empty list is never `no limit`");
yes(
  bareText.includes("Số lượt tối đa (mỗi lần chạy): không đặt trần") && bareText.includes("Thời gian tối đa (giây) (mỗi lần chạy): không đặt trần"),
  "an unset budget value says no cap, per run",
);
for (const l of summaryLines(bare)) for (const w of words) yes(!l.toLowerCase().includes(w), `the bare summary line "${l}" holds "${w}"`);
for (const p of NOTE_PATHS)
  for (const w of ["giới hạn", "chặn", "cấm"]) yes(!(fieldLabel(p) ?? "").toLowerCase().includes(w), `the label of ${p} holds "${w}"`);

// ---- the five states and the unknown word ----
eq(
  ["draft", "configured", "available", "paused", "terminated"].map((s) => stateWord(s)),
  ["Nháp", "Đã cấu hình", "Sẵn sàng", "Đang tạm dừng", "Đã chấm dứt"],
  "the five states",
);
eq(stateWord("retired"), "không đọc được", "an unknown state word");
eq(movesFrom("retired", "editor"), [], "an unknown state offers no move");
eq(movesFrom("retired", "row"), [], "an unknown state offers no move in a row");

// ---- moves: where a record is shown ----
const table: [string, Where, MoveTarget[]][] = [
  ["draft", "editor", ["terminated"]],
  ["configured", "editor", ["available", "terminated"]],
  ["available", "editor", ["paused", "terminated"]],
  ["paused", "editor", ["available", "terminated"]],
  ["terminated", "editor", []],
  ["configured", "editor-other", ["terminated"]],
  ["paused", "editor-other", ["terminated"]],
  ["available", "editor-other", ["paused", "terminated"]],
  ["available", "row", ["paused", "terminated"]],
  ["paused", "row", ["terminated"]],
  ["terminated", "row", []],
  ["draft", "unreadable", ["terminated"]],
  ["whatever", "unreadable", ["terminated"]],
];
for (const [s, w, want] of table) eq(movesFrom(s, w), want, `moves from ${s} in ${w}`);
for (const s of ["draft", "configured", "available", "paused", "terminated", "x"])
  for (const w of ["row", "editor-other", "unreadable"] as Where[]) yes(!movesFrom(s, w).includes("available"), `${w} never offers available (${s})`);
eq(moveArgs(def(), "paused"), { role: "dev", version: 3, to: "paused" }, "moveArgs of a record");
eq(moveArgs({ role: "bad", version: 4 }, "terminated"), { role: "bad", version: 4, to: "terminated" }, "moveArgs of an unreadable record");
for (const bad of ["draft", "configured", "", "Available", "deleted"]) {
  let threw = false;
  try {
    moveArgs(def(), bad);
  } catch {
    threw = true;
  }
  yes(threw, `moveArgs refuses "${bad}"`);
}
eq([moveWord("available"), moveWord("paused"), moveWord("terminated")], ["Cho Sẵn sàng", "Tạm dừng", "Chấm dứt"], "the move words");

// ---- the notice before a change ----
const narrow: Record<string, (f: DefForm) => void> = {
  runtime: (f) => void (f.limits.runtime = "other"),
  "ceiling.modes": (f) => void (f.limits.ceiling.modes = ["terminal"]),
  "ceiling.model": (f) => void (f.limits.ceiling.model = "haiku"),
  "ceiling.permissionModes": (f) => void (f.limits.ceiling.permissionModes = []),
  "ceiling.allow": (f) => void (f.limits.ceiling.allow = ["Read"]),
  "ceiling.deny": (f) => void (f.limits.ceiling.deny = ["WebFetch", "Bash"]),
  "budget.maxTurns": (f) => void (f.limits.budget.maxTurns = 10),
  "budget.maxBudgetUsd": (f) => void (f.limits.budget.maxBudgetUsd = 0.5),
  "budget.maxSeconds": (f) => void (f.limits.budget.maxSeconds = 60),
};
const widen: Record<string, (f: DefForm) => void> = {
  runtime: (f) => void (f.limits.runtime = "claude2"),
  "ceiling.modes": (f) => void (f.limits.ceiling.modes = ["headless", "terminal", "interactive"]),
  "ceiling.model": (f) => void (f.limits.ceiling.model = null),
  "ceiling.permissionModes": (f) => void (f.limits.ceiling.permissionModes = ["plan", "acceptEdits"]),
  "ceiling.allow": (f) => void (f.limits.ceiling.allow = ["Bash(git log --format=%h,%s)", "Read", "Edit"]),
  "ceiling.deny": (f) => void (f.limits.ceiling.deny = []),
  "budget.maxTurns": (f) => void (f.limits.budget.maxTurns = null),
  "budget.maxBudgetUsd": (f) => void (f.limits.budget.maxBudgetUsd = 99),
  "budget.maxSeconds": (f) => void (f.limits.budget.maxSeconds = 9000),
};
yes(Object.keys(narrow).length === 9 && Object.keys(widen).length === 9, "nine bound paths in each direction");
for (const p of BOUND_PATHS) {
  for (const [dir, edit] of [
    ["narrowing", narrow[p]],
    ["widening", widen[p]],
  ] as const) {
    const f = form(def());
    edit(f);
    eq(notice(def(), f), "pause", `${p} ${dir} of an available agent`);
    eq(notice(def({ state: "paused" }), f), "void", `${p} ${dir} of a paused agent`);
    eq(notice(def({ state: "draft" }), f), null, `${p} ${dir} of a draft`);
    eq(notice(def({ state: "configured" }), f), null, `${p} ${dir} of a configured record`);
    eq(differingPaths(form(def()), f), [p], `${p} alone differs`);
  }
}
const fNotes = form(def());
fNotes.notes.memory = "other";
fNotes.notes.rules = [];
eq(notice(def(), fNotes), null, "the six stored-only fields give no notice");
const fOrder = form(def());
fOrder.limits.ceiling.allow = ["Read", "Bash(git log --format=%h,%s)"];
fOrder.limits.ceiling.modes = ["terminal", "headless", "terminal"];
eq(notice(def(), fOrder), null, "a reorder and a repeat give no notice");
eq(notice(def(), form(def())), null, "a value put back equal gives no notice");
eq(notice(null, form(def())), "first", "the first save of a new definition");
for (const n of ["pause", "void"] as const) {
  const t = noticeText(n);
  yes(t.includes("mất duyệt") && t.includes("chạy lại mà không hỏi"), `the ${n} notice says the rules lose approval and run again with no click`);
  yes(!/\d/.test(t), `the ${n} notice names no count`);
}
yes(noticeText("pause").includes("Tạm dừng") && noticeText("pause").includes("Sẵn sàng"), "the pause notice says Sẵn sàng goes to Tạm dừng");
yes(
  noticeText("first").includes("không quy trình nào") && noticeText("first").includes("cho tới khi agent Sẵn sàng"),
  "the first notice says the Role's workflows stop until Sẵn sàng",
);
eq(
  [moveNotice("configured", "available"), moveNotice("paused", "available"), moveNotice("available", "paused"), moveNotice("paused", "terminated")],
  ["void", null, null, "end"],
  "the notice of a move",
);
yes(moveNoticeText("void").includes("chạy lại mà không hỏi"), "the first move's notice says a rule runs again with no click");
yes(moveNoticeText("end").includes("vĩnh viễn"), "the end notice says permanent");
const confirm = availableText(def({ state: "configured" }));
yes(confirm.includes("claude") && confirm.includes("chạy lại mà không hỏi"), "the confirmation shows the summary and the void notice of a first move");
yes(!availableText(def({ state: "paused" })).includes("mất duyệt"), "a move from Tạm dừng has no void notice");

// ---- saveArgs ----
const last = def();
const notesOnly = form(last);
notesOnly.notes.memory = "new";
notesOnly.limits.ceiling.allow = ["Read", "Bash(git log --format=%h,%s)"]; // re-typed in another order
notesOnly.limits.ceiling.modes = ["terminal", "headless"];
const a1 = saveArgs("dev", last, notesOnly);
eq(Object.keys(a1), ["role", "version", "limits", "notes"], "a save has these four keys");
eq(a1.limits, last.limits, "a notes-only save keeps the limits as the host last answered");
eq(a1.version, 3, "the version is the one last answered");
eq(a1.notes.memory, "new", "the notes are the form's");
const a2 = saveArgs("dev", null, form(last));
eq(a2.version, 0, "a new definition is version 0");
const widened = form(last);
widen["budget.maxSeconds"](widened);
eq(saveArgs("dev", last, widened).limits.budget.maxSeconds, 9000, "a changed limit is sent as typed");
eq(Object.keys(a1.limits), ["runtime", "ceiling", "budget"], "limits keys");
eq(Object.keys(a1.limits.ceiling), ["modes", "model", "permissionModes", "allow", "deny"], "ceiling keys");
eq(Object.keys(a1.limits.budget), ["maxTurns", "maxBudgetUsd", "maxSeconds"], "budget keys");
eq(Object.keys(a1.notes), ["systemPrompt", "rules", "memory", "delegation", "outputContract", "evaluation"], "notes keys");
// a value the record carries and the Desktop does not know is not added
const carrying = { ...def(), token: "t", extra: 1 } as unknown as AgentDef;
(carrying.limits as unknown as Record<string, unknown>).future = 1;
(carrying.limits.ceiling as unknown as Record<string, unknown>).secret = "s";
const sent = saveArgs("dev", carrying, form(carrying));
yes(!("future" in sent.limits) && !("secret" in sent.limits.ceiling), "an unknown value of the record is not sent");
// a fresh form's modes are the wire's closed words
const blankDraft = draftOf(null);
blankDraft.modes = ["terminal", "headless", "interactive"];
eq(formOf(blankDraft).limits.ceiling.modes, ["terminal", "headless", "interactive"], "the three run modes");

// ---- the request has no key for a secret ----
const FORBIDDEN_KEYS = ["token", "secret", "env", "dirs", "gates", "password"];
const keysOf = (v: unknown): string[] => (v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => [k, ...keysOf(x)]) : []);
const secretRec = { ...def(), token: "t", env: { A: "b" }, dirs: ["/x"], gates: ["g"], password: "p", secret: "s" } as unknown as AgentDef;
(secretRec.limits as unknown as Record<string, unknown>).env = { A: "b" };
(secretRec.notes as unknown as Record<string, unknown>).token = "t";
for (const k of keysOf([saveArgs("dev", secretRec, form(secretRec)), saveArgs("dev", null, form(secretRec)), moveArgs(secretRec, "paused")]))
  yes(!FORBIDDEN_KEYS.includes(k), `the request has the key ${k}`);

// ---- names go out in NFC ----
const decomposedDoi = "\u0110o\u0323\u0302i"; // Đ o + dot below + circumflex + i
const composedDoi = "\u0110\u1ED9i"; // Đội
eq(nameNfc(decomposedDoi), composedDoi, "a decomposed Đội is composed");
eq(nameNfc(composedDoi), composedDoi, "a composed Đội stays");
const decomposedViet = "Vie\u0323\u0302t";
eq(nameNfc(decomposedViet), "Vi\u1EC7t", "a decomposed Việt is composed");
eq(nameNfc("  Vi\u1EC7t \n"), "Vi\u1EC7t", "trimmed");
eq(nameNfc(nameNfc(decomposedDoi + " ")), nameNfc(decomposedDoi + " "), "idempotent");
eq(nameNfc("a\u0000b\u200Bc"), "a\u0000b\u200Bc", "control and zero-width characters stay");

// ---- a Role secret shape is not pushed ----
const baseRole: Role = { id: "r1", name: "Dev", summary: "s", instruction: "Write code.", mcp: [], avoidMcp: [], inputs: "", outputs: "", done: "", keys: [] };
eq(secretField(sendableRole(baseRole)), null, "a plain Role holds no secret shape");
const SHAPES = [
  "https://user:pw@example.com/x",
  "see https://host/x?access_token=abc",
  "a?private_token=1",
  "a&oauth_token=2",
  "a?token=3",
  "-----BEGIN RSA PRIVATE KEY-----\nabc",
];
for (const shape of SHAPES) {
  for (const f of ["name", "summary", "instruction", "inputs", "outputs", "done", "model", "effort"] as const)
    eq(secretField(sendableRole({ ...baseRole, [f]: shape })), f, `${shape} in ${f}`);
  for (const f of ["mcp", "avoidMcp", "keys"] as const) eq(secretField(sendableRole({ ...baseRole, [f]: [shape] })), f, `${shape} in ${f}`);
  eq(secretField(sendableRole({ ...baseRole, skills: [{ scope: "iketerm", name: shape }] })), "skills", `${shape} in a skill name`);
}
yes(secretField(sendableRole({ ...baseRole, instruction: "token = refresh the token later; use user@host" })) === null, "words near the shapes are not shapes");
for (const r of SEED_ROLES) eq(secretField(sendableRole(r)), null, `the shipped Role ${r.id} can be pushed`);

// ---- Roles: one shaping, field by field ----
const hostOf = (r: Role) => JSON.parse(JSON.stringify(sendableRole(r)));
eq(roleSync(baseRole, [hostOf(baseRole)]), "same", "a Role sent and not changed is same");
eq(roleSync(baseRole, []), "absent", "a Role the host lacks is absent");
const noSkills = hostOf(baseRole);
delete noSkills.skills;
delete noSkills.builtin;
eq(roleSync({ ...baseRole, skills: [], builtin: false }, [noSkills]), "same", "a missing `skills` and `builtin` are the empty values");
eq(roleSync({ ...baseRole, model: "", effort: "" }, [hostOf({ ...baseRole })]), "same", "an empty model and effort are none");
eq(
  roleSync({ ...baseRole, name: "  Vi\u1EC7t " }, [{ ...hostOf(baseRole), name: "Vie\u0323\u0302t" }]),
  "same",
  "an untrimmed and a decomposed name read same",
);
eq(roleSync({ ...baseRole, instruction: "Other." }, [hostOf(baseRole)]), "differs", "one field different");
eq(roleDiff({ ...baseRole, instruction: "Other.", keys: ["qa"] }, [hostOf(baseRole)]), ["instruction", "keys"], "the names of the fields that differ");
eq(differingFields(canonRole(baseRole), canonRole({ ...baseRole, mcp: ["a"] })), ["mcp"], "differingFields names the field");
eq(roleSync({ ...baseRole, mcp: ["a", "b"] }, [{ ...hostOf(baseRole), mcp: ["b", "a"] }]), "differs", "lists are compared in order");
yes(pushText("differs", ["instruction"], { state: "available" }).includes("vẫn Sẵn sàng"), "the push text says a Sẵn sàng agent stays");
yes(!pushText("differs", ["instruction"], null).includes("Phiên bản"), "a Role with no definition has no version sentence");
yes(pushText("differs", ["instruction", "keys"], null).includes("Chỉ dẫn, Từ khoá tìm agent"), "the push text names the fields, not their text");
yes(pushText("differs", ["instruction"], null).includes("chạy lại mà không hỏi"), "the push text says the rules run again with no click");
eq(pushText("absent", [], null), "Host sẽ nhận Role này ngay.", "a Role the host lacks");

// ---- capOf ----
eq(
  [
    { code: "host_too_old", message: "a" },
    { code: "host_too_old", message: "other words" },
    { code: "not_local", message: "x" },
  ].map(capOf),
  ["old", "old", "old"],
  "old by code, not by message",
);
eq(capOf({ code: "forbidden", message: "host_too_old" }), "forbidden", "forbidden has its own line");
eq(
  [
    { code: "no_host", message: "" },
    { code: "proto_mismatch", message: "" },
    { code: "internal", message: "" },
    "unmocked command: x",
    "host_too_old",
    null,
  ].map(capOf),
  ["error", "error", "error", "error", "error", "error"],
  "every other code is an error",
);

// ---- fillDef on host-shaped JSON ----
const hostShaped = JSON.parse(
  JSON.stringify({
    agents: [
      {
        role: "dev",
        version: 2,
        state: "draft",
        limits: { runtime: "claude", ceiling: {}, budget: {} },
        notes: { systemPrompt: "", rules: [], memory: "", delegation: "", outputContract: "", evaluation: "" },
        limitsHash: "h",
        createdAt: "a",
        updatedAt: "b",
      },
    ],
    fields: [{ name: "runtime", bound: true }],
  }),
);
const filled = fillDefs(hostShaped);
eq(filled.unreadable, [], "no `unreadable` key gives []");
eq(filled.agents[0].limits.ceiling, { modes: [], model: null, permissionModes: [], allow: [], deny: [] }, "a missing list is [] and a missing value null");
eq(filled.agents[0].limits.budget, { maxTurns: null, maxBudgetUsd: null, maxSeconds: null }, "a missing budget value is null");
eq([filled.agents[0].decidedBy, filled.agents[0].deciderId, filled.agents[0].decidedAt], [null, null, null], "an unset decider is null");
yes(
  sameLimits(filled.agents[0], {
    limits: {
      runtime: "claude",
      ceiling: { modes: [], model: null, permissionModes: [], allow: [], deny: [] },
      budget: { maxTurns: null, maxBudgetUsd: null, maxSeconds: null },
    },
  }),
  "host-shaped and filled limits are the same",
);
eq(
  fillDefs({ agents: [], fields: [], unreadable: [{ role: "bad", version: 4 }] }).unreadable,
  [{ role: "bad", version: 4 }],
  "an unreadable record keeps its Role and version",
);
eq(fillDef({ agent: hostShaped.agents[0], fields: [] }).agent.notes, blankNotes, "a one-record answer is filled too");
eq(fillDefs(null).agents, [], "nothing is an empty list");

// ---- hostForm ----
const messy = hostForm({
  limits: {
    runtime: "claude",
    ceiling: { modes: ["terminal", "headless", "terminal"], model: "", permissionModes: ["b", "a", "a"], allow: ["Read", "Bash(x,y)", "Read"], deny: [] },
    budget: { maxTurns: null, maxBudgetUsd: null, maxSeconds: null },
  },
  notes: {
    ...blankNotes,
    memory: "a\r\nb\r\nc\rd",
    rules: [
      { scope: "iketerm", name: "b" },
      { scope: "global", name: "z" },
      { scope: "iketerm", name: "a" },
      { scope: "iketerm", name: "b" },
    ],
  },
});
eq(
  messy.limits.ceiling,
  { modes: ["headless", "terminal"], model: null, permissionModes: ["a", "b"], allow: ["Bash(x,y)", "Read"], deny: [] },
  "the ceiling's lists are sorted and without duplicates; an empty model is none",
);
eq(
  messy.notes.rules,
  [
    { scope: "global", name: "z" },
    { scope: "iketerm", name: "a" },
    { scope: "iketerm", name: "b" },
  ],
  "rules sorted by scope then name, without duplicates",
);
eq(messy.notes.memory, "a\nb\nc\rd", "only CRLF becomes LF");
yes(sameContent(form(def()), form(def({ version: 9, state: "paused" }))), "a version or a state that moved is the same content");
yes(!sameContent(form(def()), fNotes), "a changed note is a changed content");
eq(differingPaths(form(def()), fNotes), ["notes.rules", "notes.memory"], "differingPaths names a changed note too");
eq(changedPaths(null, def()).includes("ceiling.modes"), true, "a new draft differs from a record");

// ---- one word per line, numbers in text boxes ----
const tool = "Bash(git log --format=%h,%s)";
eq(listOf(textOf([tool, "Read"])), [tool, "Read"], "a tool word with a comma survives the round trip");
eq(listOf(" a \r\n\n b \n"), ["a", "b"], "lines are trimmed and empty ones dropped");
eq(numberValue("budget.maxBudgetUsd", "0,5"), 0.5, "a comma is the decimal point");
eq(numberValue("budget.maxBudgetUsd", "2.25"), 2.25, "a dot too");
for (const bad of ["abc", "0", "0,0", "-1", "1e3", "0x10", "12abc", "1,2,3", ",5", "Infinity"])
  eq(numberValue("budget.maxBudgetUsd", bad), null, `cost "${bad}"`);
eq(numberValue("budget.maxTurns", "1"), 1, "turns at the lower bound");
eq(numberValue("budget.maxTurns", "4294967295"), 4294967295, "turns at the upper bound");
for (const bad of ["0", "4294967296", "1.5", "1e3", "abc", "-3", "12abc"]) eq(numberValue("budget.maxTurns", bad), null, `turns "${bad}"`);
eq(numberValue("budget.maxSeconds", "1"), 1, "seconds at the lower bound");
eq(numberValue("budget.maxSeconds", String(Number.MAX_SAFE_INTEGER)), Number.MAX_SAFE_INTEGER, "seconds at the upper bound");
for (const bad of ["0", "9007199254740992", "0.5", "x"]) eq(numberValue("budget.maxSeconds", bad), null, `seconds "${bad}"`);
for (const p of NUMBER_PATHS) {
  eq(numberError(p, ""), null, `${p}: an empty box is unset`);
  eq(numberError(p, "  "), null, `${p}: a blank box is unset`);
  yes(numberError(p, "abc") !== null, `${p}: text that does not parse is an error, never unset`);
  yes(numberError(p, "0") !== null, `${p}: zero is an error`);
}
eq(numberError("budget.maxTurns", "20"), null, "a good number has no error");
const bad = draftOf(def());
bad.maxSeconds = "abc";
eq(Object.keys(draftErrors(bad)), ["budget.maxSeconds"], "a bad box is the one error");
eq(formOf(bad).limits.budget.maxSeconds, null, "a bad box is unset in the form until fixed (Save waits)");
yes(draftDirty(bad, def()), "a typed change is a dirty draft");
yes(!draftDirty(draftOf(def()), def()), "an untouched draft is clean");
yes(!draftDirty(draftOf(null), null), "the draft of a new definition is clean until typed");
eq(
  [draftOf(null).runtime, draftOf(null).allow, draftOf(null).modes, draftOf(null).maxSeconds],
  ["claude", "", [], ""],
  "the draft of Q27 a: the runtime filled in, the rest empty",
);
eq(formOf(draftOf(def())).limits, def().limits, "a draft of a record is the record's limits");
eq(
  formOf({
    ...draftOf(null),
    notes: {
      ...blankNotes,
      rules: [
        { scope: "iketerm", name: " " },
        { scope: "global", name: " x " },
      ],
    },
  }).notes.rules,
  [{ scope: "global", name: "x" }],
  "a rule with no name is left out",
);

// ---- a read while the form is open ----
eq(readEffect(false, def(), def({ version: 9 })), "adopt", "a clean form becomes the answer");
eq(readEffect(true, def(), def({ version: 9, state: "paused" })), "keep", "only the version and the state moved: typed values stay");
const elsewhere = def({ version: 9 });
elsewhere.limits.budget.maxSeconds = 30;
eq(readEffect(true, def(), elsewhere), "elsewhere", "a narrowing made elsewhere is shown, not undone");
eq(changedPaths(def(), elsewhere), ["budget.maxSeconds"], "the changed path is named, not its value");
const noteElsewhere = def({ version: 9 });
noteElsewhere.notes.memory = "x";
eq(readEffect(true, def(), noteElsewhere), "elsewhere", "a changed note is changed content too");
eq(readEffect(true, def(), def({ version: 9, state: "terminated" })), "adopt", "an ended record is adopted");
eq(readEffect(true, null, def()), "elsewhere", "a record made elsewhere while a new draft is typed");

// ---- reads are numbered: an older answer is dropped, a newer one applied, one number applies once ----
{
  let taken = 0;
  let applied = 0;
  const first = ++taken; // a read starts
  const second = ++taken; // another starts before it answers
  yes(applies(applied, second), "the newer answer applies");
  applied = second;
  yes(!applies(applied, first), "the older answer, arriving later, is dropped");
  yes(!applies(applied, second), "the same number never applies twice");
  yes(applies(applied, ++taken), "a read after both applies");
}

// ---- no <Button> of the new components lacks `type` (the Settings page is a <form>: a Button has no default type, so it would submit it) ----
for (const f of ["AgentDefForm.tsx", "AgentDefSection.tsx"]) {
  const src: string = readFileSync(new URL(`../components/settings/${f}`, import.meta.url), "utf8");
  let from = src.indexOf("<Button");
  let seen = 0;
  while (from >= 0) {
    // the opening tag ends at the first `>` outside braces (an arrow `=>` inside a prop is no end)
    let depth = 0;
    let i = from;
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0 && src[i - 1] !== "=") break;
    }
    yes(/\btype="button"/.test(src.slice(from, i)), `${f}: a <Button> without type="button": ${src.slice(from, from + 60)}`);
    seen++;
    from = src.indexOf("<Button", i);
  }
  yes(seen >= 3, `${f}: the scan found its buttons`);
}

// ---- every sentence has an English line ----
const sentences = new Set<string>();
const grab = (k: string, p?: Record<string, string | number>) => (sentences.add(k), k.replace(/\{(\w+)\}/g, (_, n: string) => String(p?.[n])));
for (const p of [...BOUND_PATHS, ...NOTE_PATHS]) fieldLabel(p, grab);
for (const s of ["draft", "configured", "available", "paused", "terminated", "other"]) stateWord(s, grab);
for (const t of ["available", "paused", "terminated"] as const) moveWord(t, grab);
for (const d of [def(), bare]) summaryLines(d, grab);
for (const n of ["first", "pause", "void"] as const) noticeText(n, grab);
for (const n of ["void", "end"] as const) moveNoticeText(n, grab);
availableText(def({ state: "configured" }), grab);
for (const f of ["id", "name", "summary", "instruction", "model", "effort", "mcp", "avoidMcp", "inputs", "outputs", "done", "keys", "skills", "builtin"])
  roleFieldWord(f, grab);
for (const [s, f, d] of [
  ["absent", [], null],
  ["differs", ["name"], null],
  ["differs", ["name"], { state: "available" }],
  ["differs", ["name"], { state: "paused" }],
] as const)
  pushText(s, [...f], d, grab);
for (const p of NUMBER_PATHS) numberError(p, "x", grab);
for (const s of sentences) if (!(s in en)) throw new Error(`en.ts has no line for "${s}"`);

console.log("agentDefs ok");

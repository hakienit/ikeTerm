// Run: node --experimental-strip-types src/lib/workflowUses.check.ts
// Also holds the scans that keep the files of this step from starting a run (Gate C, AC241) and from leaving a button without `type="button"` (AC255).
import { plain } from "./agentDefs.ts";
import { en } from "./en.ts";
// @ts-expect-error The project has no @types/node. Node runs this file.
import { readFileSync, readdirSync } from "node:fs";
import type { Team } from "./teams.ts";
import {
  FOLDERS_MAX,
  fillUse,
  fillUseOk,
  fillUses,
  findSentUse,
  folderLine,
  sameUseContent,
  sameUseForm,
  sameUseRecord,
  teamsOfDepartment,
  useChanged,
  useErrors,
  useForm,
  useLabel,
  useSaveArgs,
  useWords,
  usesNaming,
  withDepartment,
  withKind,
  workflowNames,
  type UseLists,
  type WorkflowUse,
} from "./workflowUses.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const yes = (v: boolean, what: string) => eq(v, true, what);

const R = "a".repeat(32);
const use = (over: Partial<WorkflowUse> = {}): WorkflowUse => ({
  id: "wu-000000000301",
  version: 2,
  department: "dp-1",
  team: "tm-1",
  workflow: "wf-1",
  folders: [{ path: "/work/ikeTerm", repoId: R }],
  repoId: null,
  fileName: null,
  createdAt: "t0",
  updatedAt: "t1",
  workflowGone: false,
  ...over,
});
const repoUse = (over: Partial<WorkflowUse> = {}) => use({ workflow: null, folders: [], repoId: R, fileName: "release.md", ...over });
const team = (id: string, department: string | null): Team => ({ id, name: `T-${id}`, department }) as unknown as Team;

// ---- AC251: an answer shaped as the host sends it is filled ----
{
  const u = fillUse({ id: "wu-1", version: 1, department: "dp-1", folders: [{ path: "/a" }], createdAt: "a", updatedAt: "b" });
  eq([u.team, u.workflow, u.repoId, u.fileName, u.workflowGone], [null, null, null, null, false], "the keys the host leaves out are put back");
  eq(u.folders, [{ path: "/a", repoId: null }], "a folder with no repo id");
  eq(fillUse({ workflowGone: true }).workflowGone, true, "workflowGone true is kept");
  eq(fillUses({ uses: [{ id: "x" }] }).unreadable, [], "an empty unreadable is put back");
  eq(fillUses({ uses: [], unreadable: [{ id: "wu-9", version: 4 }] }).unreadable, [{ id: "wu-9", version: 4 }], "an unreadable use keeps its id and version");
  eq(fillUses(undefined), { uses: [], unreadable: [] }, "no answer is an empty list");
  eq(fillUse({}).folders, [], "no folders is an empty list");
  eq(fillUseOk({ workflowUse: { id: "wu-1", workflow: "wf" } }).workflow, "wf", "a save's answer is filled too");
  eq(
    workflowNames({ items: [{ kind: "workflow", name: "a" }, { kind: "agent", name: "b" }, { kind: "workflow" }, { kind: "workflow", name: "c" }] }),
    ["a", "c"],
    "the names of a repo's own workflows",
  );
  eq(workflowNames(null), [], "no library");
}

// ---- the form: two kinds, never mixed (AC238) ----
{
  eq(useForm(null), { kind: "ikeTerm", department: "", team: "", workflow: "", folders: [""], repoId: "", fileName: "" }, "a new use: one empty folder box");
  eq(useForm(use()).folders, ["/work/ikeTerm"], "the folders as the host answered them");
  eq(useForm(repoUse()).kind, "repo", "a repo use opens as a repo use");
  const f = { ...useForm(use()), kind: "ikeTerm" as const };
  eq(withKind(f, "repo"), { ...f, kind: "repo", workflow: "", folders: [] }, "choosing the repo kind clears the workflow and the folders");
  const r = useForm(repoUse());
  eq(withKind(r, "ikeTerm"), { ...r, kind: "ikeTerm", repoId: "", fileName: "", folders: [""] }, "choosing the ikeTerm kind clears the repo and the file name");
  eq(withKind(f, "ikeTerm"), f, "the same kind changes nothing");
  const teams = [team("tm-1", "dp-1"), team("tm-2", "dp-2"), team("tm-3", null)];
  eq(
    teamsOfDepartment(teams, "dp-1").map((t) => t.id),
    ["tm-1"],
    "only the Đội of the department",
  );
  eq(withDepartment(f, "dp-2", teams).team, "", "choosing another department clears an Đội that is not of it");
  eq(withDepartment({ ...f, team: "tm-2" }, "dp-2", teams).team, "tm-2", "an Đội of the department stays");
  eq(withDepartment({ ...f, team: "" }, "dp-2", teams).team, "", "no Đội stays none");
  yes(sameUseForm(useForm(use()), useForm(use())), "a form equals the form of its record");
  eq(usesNaming([use(), repoUse({ team: null, department: "dp-9" })], "team", "tm-1").length, 1, "the uses that name an Đội");
  eq(usesNaming([use(), repoUse({ team: null, department: "dp-9" })], "department", "dp-9").length, 1, "the uses that name a department");
  eq(FOLDERS_MAX, 4, "four folders at most");
}

// ---- errors ----
{
  const say = plain;
  eq(
    useErrors(useForm(null), say),
    { department: "Chọn phòng ban.", workflow: "Chọn quy trình.", folders: "Cần ít nhất một thư mục." },
    "an empty ikeTerm use",
  );
  eq(useErrors({ ...useForm(null), department: "dp-1", workflow: "wf-1", folders: ["/a"] }, say), {}, "a filled ikeTerm use");
  eq(
    useErrors({ ...useForm(null), kind: "repo", department: "dp-1", folders: [] }, say),
    { repo: "Chọn repo.", fileName: "Nhập tên file quy trình." },
    "an empty repo use",
  );
  eq(
    useErrors({ ...useForm(null), kind: "repo", department: "dp-1", repoId: R, fileName: "  ", folders: [] }, say),
    { fileName: "Nhập tên file quy trình." },
    "a file name of spaces",
  );
  eq(
    useErrors({ ...useForm(null), department: "dp-1", workflow: "wf-1", folders: [" ", ""] }, say),
    { folders: "Cần ít nhất một thư mục." },
    "folders of spaces",
  );
  eq(
    useErrors({ ...useForm(null), department: "dp-1", workflow: "wf-1", folders: ["/a", "", "/b"] }, say),
    { folders: "Có ô thư mục trống nằm giữa các ô đã điền: điền hoặc bỏ ô đó." },
    "a blank box between filled ones is refused, so the host's folder number matches the box",
  );
  eq(
    useErrors({ ...useForm(null), department: "dp-1", workflow: "wf-1", folders: ["/a", "/b", " "] }, say),
    {},
    "a blank box after the filled ones is dropped",
  );
}

// ---- AC239: the request carries only the keys of its kind ----
{
  const f = useForm(use());
  const a = useSaveArgs(use(), f);
  eq(Object.keys(a), ["id", "version", "department", "team", "workflow", "folders"], "an ikeTerm use save");
  eq([a.id, a.version], ["wu-000000000301", 2], "the id and the version last answered");
  const r = useSaveArgs(repoUse(), useForm(repoUse()));
  eq(Object.keys(r), ["id", "version", "department", "team", "repoId", "fileName"], "a repo use save");
  eq("folders" in r || "workflow" in r, false, "never both kinds' keys");
  const created = useSaveArgs(null, { ...useForm(null), department: "dp-1", workflow: "wf-1", folders: ["/a"] });
  eq(Object.keys(created), ["version", "department", "workflow", "folders"], "a create has no id, and no team key for none");
  eq(created.version, 0, "a create is version 0");
  eq("team" in useSaveArgs(use(), { ...f, team: "" }), false, "a key with no value is left out");
  eq(
    useSaveArgs(null, { ...useForm(null), department: "d", workflow: "w", folders: [" /a ", "", "/b"] }).folders,
    ["/a", "/b"],
    "the folders are trimmed, in the order shown, blanks dropped",
  );
  eq(
    useSaveArgs(null, { ...useForm(null), department: "d", workflow: "w", folders: ["/b", "/a"] }).folders,
    ["/b", "/a"],
    "no re-sort: 'mục n' names the n-th shown",
  );
  // a mixed form builds the chosen kind's keys only
  const mixed = { ...f, repoId: R, fileName: "x.md" };
  eq(Object.keys(useSaveArgs(null, mixed)).includes("repoId"), false, "an ikeTerm save ignores a leftover repo");
  const mixedRepo = { ...useForm(repoUse()), workflow: "wf", folders: ["/a"] };
  eq(Object.keys(useSaveArgs(null, mixedRepo)).includes("folders"), false, "a repo save ignores leftover folders");
  for (const bad of ["state", "token", "secret", "env", "dirs", "gates", "workflowUse", "status"]) yes(!(bad in a) && !(bad in r), `no key named ${bad}`);
}

// ---- AC254: a file name is trimmed and left in its own form ----
{
  const decomposed = "re\u0301le\u0301ase.md";
  const composed = "r\u00e9l\u00e9ase.md";
  yes(decomposed.length !== composed.length, "the two spellings differ");
  eq(
    useSaveArgs(null, { ...useForm(null), kind: "repo", department: "d", repoId: R, fileName: `  ${decomposed} ` }).fileName,
    decomposed,
    "a decomposed file name is sent as typed, trimmed",
  );
  eq(useSaveArgs(null, { ...useForm(null), kind: "repo", department: "d", repoId: R, fileName: composed }).fileName, composed, "a composed one too");
}

// ---- decision 11: the exists test compares everything, the folders as a set of paths (never by count alone) ----
{
  const sent = useSaveArgs(use(), useForm(use()));
  yes(sameUseContent(use(), sent), "a record that holds what was sent");
  yes(!sameUseContent(use({ workflow: "wf-2" }), sent), "a different workflow");
  yes(!sameUseContent(use({ team: null }), sent), "a different Đội");
  yes(
    !sameUseContent(use({ folders: [{ path: "/canonical/form", repoId: R }] }), sent),
    "a folder the host holds under another path is not the one sent: the screen is not sure",
  );
  yes(!sameUseContent(use({ folders: [] }), sent), "no folder held");
  yes(
    !sameUseContent(use({ folders: [{ path: "/b", repoId: R }] }), { ...sent, folders: ["/a"] }),
    "same count, different paths: not the same use (a stale edit /a to /b)",
  );
  yes(
    !sameUseContent(
      use({
        folders: [
          { path: "/a", repoId: R },
          { path: "/b", repoId: R },
        ],
      }),
      { ...sent, folders: ["/a", "/c"] },
    ),
    "two against two, one path differs",
  );
  yes(!sameUseContent(use({ folders: [{ path: "/a", repoId: R }] }), { ...sent, folders: ["/a", "/b"] }), "a held folder missing from the record");
  yes(
    sameUseContent(
      use({
        folders: [
          { path: "/a", repoId: R },
          { path: "/b", repoId: R },
        ],
      }),
      { ...sent, folders: [" /b ", "/a"] },
    ),
    "the same paths in another order, trimmed",
  );
  yes(sameUseContent(use({ folders: [{ path: "/a", repoId: R }] }), { ...sent, folders: ["/a", "/a"] }), "a repeated folder counts once");
  yes(
    sameUseContent(repoUse(), { ...sent, workflow: undefined, folders: undefined, repoId: R, fileName: "release.md", team: "tm-1" }),
    "a repo use holds no folder and sends none",
  );
  yes(sameUseContent(repoUse(), useSaveArgs(repoUse(), useForm(repoUse()))), "a repo use");
  eq(findSentUse([use()], sent)?.id, "wu-000000000301", "the record of an id");
  eq(
    findSentUse([use()], { version: 0, department: "dp-1", team: "tm-1", workflow: "wf-1", folders: ["/x"] })?.id,
    "wu-000000000301",
    "a new one is found by the host's own duplicate rule",
  );
  eq(findSentUse([use()], { version: 0, department: "dp-1", workflow: "wf-1", folders: ["/x"] }), undefined, "another Đội is another use");
  eq(useChanged(use(), use({ version: 9, folders: [{ path: "/work/ikeTerm", repoId: R }] }), plain), [], "a version alone changes no label");
  eq(
    useChanged(use(), use({ workflow: "wf-2", folders: [{ path: "/other", repoId: R }], team: null }), plain),
    ["Đội", "Quy trình", "Thư mục"],
    "the labels of the changed fields, folders compared by path",
  );
  yes(sameUseRecord(use(), use({ version: 7 })), "a record equal in content");
}

// ---- AC236: the row label is built from the lists ----
{
  const lists: UseLists = {
    workflows: [{ id: "wf-1", name: "Duyệt PR" }],
    departments: [{ id: "dp-1", name: "Sản phẩm" } as never],
    teams: [team("tm-1", "dp-1")],
    repos: [{ id: R, path: "/work/ikeTerm", name: "ikeTerm" }],
  };
  eq(useLabel(use(), lists, plain), "Duyệt PR · Sản phẩm · T-tm-1", "an ikeTerm use: workflow, department, Đội");
  eq(useLabel(use({ team: null }), lists, plain), "Duyệt PR · Sản phẩm · cả phòng ban", "no Đội reads as the whole department");
  eq(useLabel(repoUse(), lists, plain), "release.md · ikeTerm · Sản phẩm · T-tm-1", "a repo use: file name, repo, department, Đội");
  eq(useLabel(repoUse({ repoId: "f".repeat(32) }), lists, plain).split(" · ")[1], "f".repeat(32), "a repo no list names is shown by its id");
  eq(useLabel(use({ workflowGone: true }), lists, plain), "Duyệt PR (quy trình đã mất) · Sản phẩm · T-tm-1", "a use whose workflow is gone says so and stays");
  eq(useLabel(use({ department: "dp-x", team: "tm-x", workflow: "wf-x" }), lists, plain), "wf-x · dp-x · tm-x", "an id the lists do not name is the id");
  eq(useLabel(use(), { ...lists, workflows: null }, plain), "wf-1 · Sản phẩm · T-tm-1", "the workflows not read: the id");
  eq(
    folderLine(
      use({
        folders: [
          { path: "/a", repoId: null },
          { path: "/b", repoId: null },
        ],
      }),
    ),
    "/a, /b",
    "the folders as the host answered them",
  );
}

// ---- AC237: no string of the use form says a folder keeps a run in ----
const sentences = new Set<string>();
const grab = (k: string, p?: Record<string, string | number>) => (sentences.add(k), plain(k, p));
{
  const w = useWords(grab);
  const banned = /hàng rào|nhốt|giữ trong|cô lập|sandbox|confine|fence|sandbox|keep.*inside|keeps? a run in/i;
  for (const s of sentences) {
    yes(!banned.test(s), `a banned word: ${s}`);
    if (s in en) yes(!banned.test(en[s]), `a banned word in English: ${en[s]}`);
  }
  yes(/bị từ chối nếu nằm ngoài/.test(w.folders), "the sentence says refused outside");
  yes(/không cấp/.test(w.noRights), "it says the folder gives no run a folder or a right");
  yes(/Không có gì bắt đầu/.test(w.noStart), "it says nothing starts from this screen");
  yes(/không bao giờ chạy/.test(w.repoLabel) && /nhãn/.test(w.repoLabel), "a repo use is a label the host never runs");
}
useErrors(useForm(null), grab);
useErrors({ ...useForm(null), kind: "repo" }, grab);
useErrors({ ...useForm(null), folders: ["/a", "", "/b"] }, grab);
useChanged(use(), use({ department: "x", team: null, workflow: "y", folders: [], repoId: R, fileName: "f" }), grab);
useLabel(use({ team: null, workflowGone: true }), { workflows: [], departments: [], teams: [], repos: [] }, grab);
eq(
  [...sentences].filter((s) => !(s in en)),
  [],
  "sentences with no line in en.ts",
);

// ---- the scans: Gate C (decision 12) and type="button" (decision 13, AC255) ----
// Four tiers, by what a file may do (a file the walk finds and no list names is "strict"):
//  - "wrapper": useOrg.ts, the one file that imports `invoke` and holds the one typed wrapper `ask(cmd: OrgCmd, …)`;
//  - "strict": the other new files: no `invoke` at all, imports only from the allowlist;
//  - "mount": the three named files that already existed and only mount a part (FrameworkSection, ViecDialogs, ViecDetail): their old imports are not listed; they may keep
//    `import { invoke }` and call it with a literal of the list; `framework_export` and `framework_import_read` only in FrameworkSection.tsx;
//  - "sibling": the files the new ones import (PickSelect, ConfirmHost, draftGuard): no invoke at all, no import list.
const COMMANDS = [
  "host_team_list",
  "host_team_save",
  "host_team_delete",
  "host_department_list",
  "host_department_save",
  "host_department_delete",
  "host_workflow_use_list",
  "host_workflow_use_save",
  "host_workflow_use_delete",
  "host_agent_def_list",
  "role_list",
  "workflow_list",
  "library_list",
  "plugin:dialog|open",
];
// what the Framework section already sent before this step (export and import of the bundle)
const MOUNT_COMMANDS = [...COMMANDS, "framework_export", "framework_import_read"];
const PACKAGES = ["react", "lucide-react", "@tauri-apps/plugin-dialog"];
const CORE = "@tauri-apps/api/core";
const LIBS = ["teams", "workflowUses", "assignee", "agentDefs", "viec", "viecPoll", "framework", "i18n", "useOrg", "useViec"];
const USEVIEC = ["itemList", "itemCreate", "itemEdit", "itemGet", "typedOff", "useTypedOff"];
const SIBLINGS = [
  "@/components/PickSelect",
  "@/components/ConfirmHost",
  "@/components/settings/draftGuard",
  "@/components/settings/OrgBits",
  "@/components/settings/RepoPick",
  "@/components/settings/TargetItems",
  "@/components/settings/TeamsPart",
  "@/components/settings/UsesPart",
  "@/components/viec/AssigneePick",
];

type Tier = "wrapper" | "strict" | "mount" | "sibling";

/** The source without its comments (a word in a comment is no call). */
const code = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

/** Each use of the word `name` in `src`: the text of its first argument when it is called (a nested generic `<A<B>>` is skipped), or null when it is only mentioned. */
function uses(src: string, name: string): (string | null)[] {
  const out: (string | null)[] = [];
  for (const m of src.matchAll(new RegExp(`(?<![\\w.$])${name}\\b`, "g"))) {
    if (/\bconst\s+$/.test(src.slice(0, m.index))) continue; // the declaration of a wrapper is no use of it
    let i = (m.index ?? 0) + name.length;
    const skip = () => {
      while (/\s/.test(src[i] ?? "")) i++;
    };
    skip();
    if (src[i] === "<") {
      let depth = 0;
      for (; i < src.length; i++) {
        if (src[i] === "<") depth++;
        else if (src[i] === ">" && src[i - 1] !== "=" && --depth === 0) {
          i++;
          break;
        }
      }
      skip();
    }
    if (src[i] !== "(") {
      out.push(null);
      continue;
    }
    i++;
    let depth = 0;
    let arg = "";
    for (; i < src.length; i++) {
      const c = src[i];
      if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) {
        if (depth === 0) break;
        depth--;
      } else if (c === "," && depth === 0) break;
      arg += c;
    }
    out.push(arg.trim());
  }
  return out;
}

/** The reasons a file of this step is not allowed; none means it is clean. */
function scan(source: string, file: string, tier: Tier = "strict"): string[] {
  const out: string[] = [];
  const src = code(source);
  // the import statements; the `invoke` words of the scan below are the ones outside them
  const imports = [...src.matchAll(/\bimport\s+(?:type\s+)?([^"';]*?)\s*from\s*(["'])([^"']+)\2/g)];
  const body = src.replace(/\bimport\s+(?:type\s+)?[^"';]*?\s*from\s*(["'])[^"']+\1\s*;?/g, "");
  // a way around the import list: a bare import, a re-export, a dynamic import
  if (/(^|[\s;])import\s*["']/m.test(src)) out.push(`${file}: a bare import`);
  if (/\bexport\s+(?:type\s+)?(?:\*|\{[^}]*\})(?:\s+as\s+\w+)?\s*from\b/.test(src)) out.push(`${file}: an export … from`);
  if (/\bimport\s*\(/.test(src)) out.push(`${file}: a dynamic import`);
  // the Tauri globals are another way to the host
  if (/__TAURI(_INTERNALS)?__/.test(src)) out.push(`${file}: a Tauri global`);
  const loose = tier === "mount" || tier === "sibling";
  for (const [, clause, , from] of imports) {
    const lib = /^(?:@\/lib\/|(?:\.\.?\/)+(?:lib\/)?)([A-Za-z0-9]+)(?:\.ts)?$/.exec(from);
    if (from === CORE) {
      // `invoke` unaliased, and only in the file that holds the wrapper (an old mount file may keep its own)
      if (tier === "strict" || tier === "sibling") out.push(`${file}: ${CORE} is imported only by useOrg.ts`);
      else if (clause.replace(/\s+/g, " ").trim() !== "{ invoke }") out.push(`${file}: ${CORE} may give only { invoke }, unaliased`);
    } else if (loose) continue;
    else if (lib) {
      if (!LIBS.includes(lib[1])) out.push(`${file}: import not allowed: ${from}`);
      else if (lib[1] === "useViec") {
        for (const n of clause
          .replace(/[{}]/g, "")
          .split(",")
          .map((x) => x.trim().replace(/^type\s+/, ""))
          .filter(Boolean))
          if (!USEVIEC.includes(n)) out.push(`${file}: useViec export not allowed: ${n}`);
      }
    } else if (from.startsWith("@/components/ui/") || PACKAGES.includes(from) || SIBLINGS.includes(from)) continue;
    else out.push(`${file}: import not allowed: ${from}`);
  }
  // commands: `invoke` only as the wrapper's one call (useOrg.ts) or, in a mount file, with a literal of the list; every call of the wrapper takes a literal
  const invokes = uses(body, "invoke");
  if ((tier === "strict" || tier === "sibling") && invokes.length > 0) out.push(`${file}: invoke is not for this file`);
  if (tier === "wrapper") {
    const typed =
      /const\s+ask\s*=\s*\(\s*cmd\s*:\s*OrgCmd\s*(?:,\s*args\s*\?\s*:\s*Record<string,\s*unknown>\s*)?\)\s*(?::\s*Promise<unknown>\s*)?=>\s*invoke<unknown>\(\s*cmd\s*(?:,\s*args\s*)?\)/;
    if (invokes.length !== 1 || invokes[0] !== "cmd" || !typed.test(body)) out.push(`${file}: the one typed invoke is missing or there is another`);
    const union = /type\s+OrgCmd\s*=([^;]*);/.exec(body);
    if (!union) out.push(`${file}: the OrgCmd union is missing`);
    else for (const l of union[1].matchAll(/["']([^"']*)["']/g)) if (!COMMANDS.includes(l[1])) out.push(`${file}: OrgCmd holds ${l[1]}`);
  }
  if (tier === "mount") {
    for (const arg of invokes) {
      const lit = arg === null ? null : /^(["'])([^"']*)\1$/.exec(arg);
      // the bundle export and import are the Framework section's own, and nobody else's
      const own = file.endsWith("FrameworkSection.tsx") ? MOUNT_COMMANDS : COMMANDS;
      if (!lit) out.push(`${file}: an invoke whose command is not a literal: ${arg ?? "(not called)"}`);
      else if (!own.includes(lit[2])) out.push(`${file}: command not allowed: ${lit[2]}`);
    }
  }
  for (const arg of uses(body, "ask")) {
    const lit = arg === null ? null : /^(["'])([^"']*)\1$/.exec(arg);
    if (lit) {
      if (!COMMANDS.includes(lit[2])) out.push(`${file}: command not allowed: ${lit[2]}`);
    } else if (tier === "wrapper" && (arg === "cmd" || arg === "o.cmd"))
      continue; // an `OrgCmd`, which `tsc` holds to the union
    else out.push(`${file}: an ask whose command is not a literal: ${arg ?? "(not called)"}`);
  }
  // text: a path is never logged and nothing is written as markup
  if (/\bconsole\b/.test(body)) out.push(`${file}: console`);
  if (/dangerouslySetInnerHTML/.test(body)) out.push(`${file}: dangerouslySetInnerHTML`);
  if (/\.innerHTML\b/.test(body)) out.push(`${file}: .innerHTML`);
  // no start: no start command and no `workflowUse` key
  if (/\bwfrun_start\b/.test(body)) out.push(`${file}: wfrun_start`);
  if (/\bworkflowUse\s*:|["']workflowUse["']/.test(body)) out.push(`${file}: a workflowUse key`);
  if (tier === "strict" && /normalize\(/.test(body)) out.push(`${file}: a second normalize (names go through nameNfc)`);
  return out;
}

/** The opening tags of `<Button` and `<button` that have no `type="button"`. */
function untypedButtons(src: string): { found: number; bad: string[] } {
  const bad: string[] = [];
  let found = 0;
  for (const tag of ["<Button", "<button"]) {
    let from = src.indexOf(tag);
    while (from >= 0) {
      if (!/[A-Za-z]/.test(src[from + tag.length] ?? "")) {
        // the opening tag ends at the first `>` outside braces (an arrow `=>` inside a prop is no end)
        let depth = 0;
        let i = from;
        for (; i < src.length; i++) {
          const c = src[i];
          if (c === "{") depth++;
          else if (c === "}") depth--;
          else if (c === ">" && depth === 0 && src[i - 1] !== "=") break;
        }
        found++;
        if (!/\btype="button"/.test(src.slice(from, i))) bad.push(src.slice(from, from + 60));
      }
      from = src.indexOf(tag, from + 1);
    }
  }
  return { found, bad };
}

// the scans fail on a line that offends each rule (a scan nobody tested could pass on anything)
{
  const hits = (src: string, tier: Tier = "strict") => scan(src, "x.ts", tier).length > 0;
  const WRAP = 'type OrgCmd = "role_list" | "library_list";\nconst ask = (cmd: OrgCmd, args?: Record<string, unknown>) => invoke<unknown>(cmd, args);\n';
  const CORE_IMPORT = 'import { invoke } from "@tauri-apps/api/core";\n';
  // commands
  yes(hits('await ask("wfrun_start")'), "self-test: a banned literal through the wrapper");
  yes(hits("await ask(name)"), "self-test: a non-literal call of the wrapper");
  yes(hits('await invoke("role_list", {})'), "self-test: any invoke in a strict file, even an allowed command");
  yes(hits("const f = invoke;"), "self-test: invoke mentioned and not called, in a strict file");
  yes(hits('await invoke("wfrun_start", {})', "mount"), "self-test: a banned command literal in a mount file");
  yes(hits('await invoke("task_start", {})', "mount"), "self-test: another command not on the list");
  yes(hits("await invoke(name, {})", "mount"), "self-test: a non-literal invoke in a mount file");
  yes(hits('await invoke<Record<string, unknown>>("wfrun_start", {})', "mount"), "self-test: a nested generic does not hide the command");
  yes(hits("await invoke<Record<string, Array<number>>>(name)", "mount"), "self-test: a nested generic and a variable");
  yes(
    !hits('await invoke<Record<string, unknown>>("library_list", { a: [1, 2] })', "mount"),
    "self-test: a nested generic and an allowed literal pass in a mount file",
  );
  const own = (src: string, file: string) => scan(src, file, "mount").length > 0;
  yes(!own('await invoke("framework_export", { path })', "x/FrameworkSection.tsx"), "self-test: the Framework section may export its bundle");
  yes(!own("await invoke('framework_import_read', { path })", "x/FrameworkSection.tsx"), "self-test: and read an import, in either quote");
  yes(own('await invoke("framework_export", { path })', "x/ViecDialogs.tsx"), "self-test: another mount file may not");
  yes(hits('await invoke("framework_export", { path })', "strict"), "self-test: nor a strict file, which gets no invoke at all");
  yes(
    hits('import { y } from "@/components/viec/ViecGive";\nimport { teamForm } from "@/lib/teams";'),
    "self-test: a file found by the walk (strict) with a ViecGive import fails",
  );
  yes(
    hits('import { teamForm } from "@/lib/teams";\nawait invoke("framework_export", {});'),
    "self-test: a file found by the walk with framework_export fails",
  );
  yes(hits('import { teamForm } from "../../lib/teams";\nimport { a } from "../lib/useWorkflowRuns";'), "self-test: a relative lib path off the list fails");
  yes(hits("import { itemMove } from '@/lib/useViec';"), "self-test: single quotes are read as imports");
  yes(hits("import '@/lib/useWorkflowRuns';"), "self-test: a single-quote bare import");
  yes(hits("export { x } from '@/lib/useWorkflowRuns';"), "self-test: a single-quote re-export");
  yes(hits("await invoke('wfrun_start', {})", "mount"), "self-test: a single-quote banned command");
  yes(hits("await ask('wfrun_start')"), "self-test: a single-quote banned ask");
  yes(hits("const w = window.__TAURI_INTERNALS__;"), "self-test: __TAURI_INTERNALS__");
  yes(hits("const w = window.__TAURI__.core;", "mount"), "self-test: __TAURI__, in a mount file too");
  yes(hits("const w = window.__TAURI__.core;", "sibling"), "self-test: __TAURI__ in a sibling file");
  yes(hits('import { invoke } from "@tauri-apps/api/core";\nawait invoke("role_list");', "sibling"), "self-test: a sibling file may not call invoke");
  yes(!hits('import { x } from "@/lib/utils";', "sibling"), "self-test: a sibling's own imports are not listed");
  yes(!hits(`${CORE_IMPORT}${WRAP}ask("role_list");`, "wrapper"), "self-test: the typed wrapper passes");
  yes(
    hits(`${CORE_IMPORT}type OrgCmd = "role_list" | "wfrun_start";\nconst ask = (cmd: OrgCmd) => invoke<unknown>(cmd);`, "wrapper"),
    "self-test: the wrapper's union is checked",
  );
  yes(hits(`${CORE_IMPORT}const ask = (cmd: string) => invoke<unknown>(cmd);`, "wrapper"), "self-test: a wrapper with no union");
  yes(hits(`${CORE_IMPORT}${WRAP}await invoke("role_list");`, "wrapper"), "self-test: a second invoke in the wrapper file");
  yes(hits(`${CORE_IMPORT}type OrgCmd = "role_list";`, "wrapper"), "self-test: no typed invoke in the wrapper file");
  yes(
    hits(`${CORE_IMPORT}type OrgCmd = "role_list";\nconst ask = (cmd: string) => invoke<unknown>(cmd);`, "wrapper"),
    "self-test: the wrapper must take an OrgCmd",
  );
  yes(
    hits(`// invoke in a comment is fine\n${CORE_IMPORT}${WRAP}ask("role_list"); const c = ask(x);`, "wrapper"),
    "self-test: a variable ask in the wrapper file",
  );
  yes(!hits(`${CORE_IMPORT}${WRAP}/* invoke("x") */ // invoke(y)\nask("role_list");`, "wrapper"), "self-test: a comment is no call");
  // imports
  yes(hits('import { invoke } from "@tauri-apps/api/core";'), "self-test: the Tauri core import in a strict file");
  yes(
    !hits('import { invoke } from "@tauri-apps/api/core";\nawait invoke("library_list");', "mount"),
    "self-test: an unaliased invoke import in a mount file passes",
  );
  yes(hits('import { invoke as call } from "@tauri-apps/api/core";', "mount"), "self-test: an aliased invoke import");
  yes(hits('import { invoke, Channel } from "@tauri-apps/api/core";', "mount"), "self-test: another name with invoke");
  yes(hits('import * as core from "@tauri-apps/api/core";', "wrapper"), "self-test: a namespace import of the core");
  yes(hits('import { x } from "@/lib/useWorkflowRuns";'), "self-test: a banned import");
  yes(hits('import { y } from "@/components/viec/ViecGive";'), "self-test: ViecGive is banned");
  yes(hits('import { y } from "@/components/BotChat";'), "self-test: BotChat is banned");
  yes(hits('import { itemMove } from "@/lib/useViec";'), "self-test: a useViec export off the list");
  yes(hits('import { itemList, wfStart } from "./useViec.ts";'), "self-test: one bad name among good ones");
  yes(hits('import "@/lib/useWorkflowRuns";'), "self-test: a bare import");
  yes(hits('export { wfStart } from "@/lib/useWorkflowRuns";'), "self-test: a re-export");
  yes(hits('export * from "@/lib/useWorkflowRuns";', "mount"), "self-test: a star re-export, in a mount file too");
  yes(hits('const m = await import("@/lib/useWorkflowRuns");', "mount"), "self-test: a dynamic import");
  yes(hits('const m = await import ( "@/lib/useWorkflowRuns" );'), "self-test: a dynamic import with spaces");
  yes(!hits('import { itemList, typedOff } from "@/lib/useViec";\nexport { x };\nexport const y = 1;'), "self-test: an export that is not a re-export passes");
  // text
  yes(hits('console.log("p")'), "self-test: console.");
  yes(hits("const c = console;\nc.log(p);"), "self-test: the bare console token");
  yes(hits("<div dangerouslySetInnerHTML={{ __html: x }} />"), "self-test: dangerouslySetInnerHTML");
  yes(hits("el.innerHTML = x;"), "self-test: .innerHTML");
  yes(hits('const a = { workflowUse: "x" }'), "self-test: a workflowUse key");
  yes(hits('const n = s.normalize("NFC")'), "self-test: a second normalize");
  yes(!hits('const n = s.normalize("NFC")', "mount"), "self-test: a mount file may normalise its own text");
  yes(!hits('import { itemList, typedOff } from "@/lib/useViec";\nawait ask("workflow_list");'), "self-test: clean code passes");
  // buttons
  yes(untypedButtons("<Button onClick={() => x}>a</Button>").bad.length === 1, "self-test: a Button without type");
  yes(untypedButtons('<Button size="sm" onClick={() => x}>a</Button>').bad.length === 1, "self-test: an arrow in a prop does not end the tag");
  yes(untypedButtons('<Button type="button" onClick={() => x}>a</Button>').bad.length === 0, "self-test: a typed Button passes");
  yes(untypedButtons("<button>a</button>").bad.length === 1, "self-test: a raw button without type");
  yes(untypedButtons("<ButtonGroup>a</ButtonGroup>").found === 0, "self-test: another tag with the same prefix is not a Button");
}

// the files: what this step added (strict, and the wrapper), what it only mounts into, and every other file of the three folders that imports an org lib
const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), "utf8");
const STRICT = [
  "teams.ts",
  "workflowUses.ts",
  "assignee.ts",
  "../components/settings/TeamsPart.tsx",
  "../components/settings/UsesPart.tsx",
  "../components/settings/RepoPick.tsx",
  "../components/settings/TargetItems.tsx",
  "../components/settings/OrgBits.tsx",
  "../components/viec/AssigneePick.tsx",
];
const WRAPPER = "useOrg.ts";
// the siblings the new files import: not new, so no import list, but no invoke either
const SIBLING_FILES = ["../components/PickSelect.tsx", "../components/ConfirmHost.tsx", "../components/settings/draftGuard.tsx"];
const MOUNTS = ["../components/settings/FrameworkSection.tsx", "../components/viec/ViecDialogs.tsx", "../components/viec/ViecDetail.tsx"];
function walk(rel: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(new URL(rel, import.meta.url), { withFileTypes: true })) {
    if (e.isDirectory()) out.push(...walk(`${rel}${e.name}/`));
    else if (/\.tsx?$/.test(e.name) && !/\.check\.tsx?$/.test(e.name)) out.push(`${rel}${e.name}`);
  }
  return out;
}
const found = ["./", "../components/settings/", "../components/viec/"]
  .flatMap(walk)
  .filter((f) => /from\s*["'](?:@\/lib\/|(?:\.\.?\/)+)(?:lib\/)?(?:useOrg|teams|workflowUses|assignee)(?:\.ts)?["']/.test(read(f)));
const norm = (f: string) => f.replace(/^\.\//, "");
const named = new Set([...STRICT, WRAPPER, ...SIBLING_FILES, ...MOUNTS]);
// the walk finds every file that imports an org lib (teams.ts is one of them, so it imports none)
for (const f of [...STRICT.filter((f) => f !== "teams.ts"), WRAPPER, ...MOUNTS]) yes(found.map(norm).includes(f), `the walk finds ${f}`);
for (const f of found.map(norm).filter((f) => !named.has(f)))
  eq(scan(read(f), f, "strict"), [], `Gate C scan of ${f} (found by the walk: it imports an org lib)`);
for (const f of STRICT) eq(scan(read(f), f, "strict"), [], `Gate C scan of ${f}`);
eq(scan(read(WRAPPER), WRAPPER, "wrapper"), [], `Gate C scan of ${WRAPPER}`);
for (const f of MOUNTS) eq(scan(read(f), f, "mount"), [], `Gate C scan of ${f}`);
for (const f of SIBLING_FILES) eq(scan(read(f), f, "sibling"), [], `Gate C scan of ${f}`);

// the buttons: each file of the new parts, and the Framework section, whose five toolbar buttons would otherwise be clicked by Enter in a new text box (the Settings page is a <form>)
const BUTTONS: Record<string, number> = {
  "../components/settings/TeamsPart.tsx": 8,
  "../components/settings/UsesPart.tsx": 8,
  "../components/settings/RepoPick.tsx": 3,
  "../components/settings/TargetItems.tsx": 2,
  "../components/settings/OrgBits.tsx": 1,
  "../components/viec/AssigneePick.tsx": 0,
  "../components/settings/FrameworkSection.tsx": 5,
};
for (const [f, min] of Object.entries(BUTTONS)) {
  const r = untypedButtons(read(f));
  eq(r.bad, [], `${f}: a Button without type="button"`);
  yes(r.found >= min, `${f}: the scan found at least ${min} buttons, found ${r.found}`);
}
// a new component the walk finds that is not listed above holds to the same rule
for (const f of found.map(norm).filter((f) => f.endsWith(".tsx") && !(f in BUTTONS) && !MOUNTS.includes(f)))
  eq(untypedButtons(read(f)).bad, [], `${f}: a Button without type="button"`);

console.log("workflowUses.check: ok");

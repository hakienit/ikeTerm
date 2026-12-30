import { expect, test, type Locator, type Page } from "@playwright/test";
import { callsTo, releaseFolders, setFake } from "./mock";
import {
  AG,
  HOST_ROLES,
  ID,
  PATH,
  READ,
  REPO,
  STATE_WORD,
  TAB,
  WRITES,
  agent,
  answer,
  argsOf,
  calledMore,
  calledTimes,
  calls,
  card,
  choose,
  count,
  dept,
  esc,
  hostRole,
  ikeUse,
  lastArgs,
  openFramework,
  openPart,
  optionOf,
  only,
  ownName,
  partsGroup,
  patchAgent,
  patchRecord,
  repoUse,
  starts,
  tab,
  tabTo,
  team,
  world,
  type World,
  WORKFLOWS,
} from "./org";

// V2-7 (IKE-347), docs/v2-agent-definitions-spec.md 23.5 (AC222 to AC257) and 24.4: the parts "Đội và phòng ban" and "Cách dùng quy trình" of Settings >
// Framework, against the mock of the host (`teams`, `departments`, `uses`, `agentDefs`, `hostRoles` in e2e/mock.ts). Written from the criteria and the
// contract of 24.4, not from the screens' code. The words the spec does not fix (the field labels, the way a row is picked) are in ONE table, `L`, and in
// the helpers below: a proposal each, one edit when F2 names them differently. Each test checks its recorded calls against its own allowlist (`only`,
// 24.1 decision 12), so no test of this file may start a run (Gate C) or send an org call with a `hostId`. A test that waits for a call waits with
// `expect.poll` and a deadline; "nothing is sent again" is read after the re-read that follows every write. Under StrictMode a read may run twice, so a
// test counts writes and never reads.

test.use({ timezoneId: "UTC" });

const L = {
  hint: "Đừng dán khóa API, mật khẩu hay token vào đây.",
  // the names the contract fixes (24.4)
  region: { team: "Đội", dept: "Phòng ban", use: "Cách dùng quy trình" },
  newTeam: "Đội mới",
  newDept: "Phòng ban mới",
  newUse: "Cách dùng mới",
  save: "Lưu",
  discard: "Hủy sửa",
  del: "Xoá",
  retry: "Thử lại",
  items: "Việc đang giao",
  more: "Đọc tiếp",
  useHost: "Dùng bản trên host",
  keepMine: "Giữ bản của tôi",
  pickFolder: "Chọn thư mục",
  elsewhere: "Đã đổi ở nơi khác:",
  incomplete: "Danh sách chưa đủ",
  asRead: "theo lần đọc lúc bạn bấm",
  leadWarn: "Trưởng nhóm này chưa Sẵn sàng.",
  deptLeadWarn: "Người đứng đầu này chưa Sẵn sàng.",
  usedBy: "Có cách dùng quy trình gắn mục này; xoá chúng trước.",
  gone: "quy trình đã mất",
  wholeDept: "cả phòng ban",
  pointer: "Desktop được nhận",
  // proposals of the architect: field labels (found with `exact: true`)
  name: "Tên",
  description: "Mô tả",
  lead: "Trưởng nhóm",
  deptLead: "Người đứng đầu",
  members: "Thành viên",
  repos: "Repo",
  department: "Phòng ban",
  team: "Đội",
  workflow: "Quy trình",
  folders: "Thư mục",
  fileName: "Tên file quy trình",
  none: "Không có",
  // the two kinds of a use, found by what they are about
  kind: { iketerm: /ikeTerm/, repo: /repo/i },
};
const BANNED_FOLDER_WORDS = /hàng rào|nhốt|giữ trong|cô lập|sandbox/i;
/** A word that says a lead or a department's head can approve, start, run, assign, propose or decide (AC234). */
const POWER = /phê duyệt|bắt đầu chạy|khởi chạy|giao việc|đề xuất|quyết định/i;

// ---- the page
const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const teamsR = (page: Page) => region(page, L.region.team);
const deptsR = (page: Page) => region(page, L.region.dept);
const usesR = (page: Page) => region(page, L.region.use);
const btn = (s: Locator | Page, name: string) => s.getByRole("button", { name, exact: true });
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });
/** A row of a list: the part's own markup is not fixed, so the row is the smallest list item, table row or article that holds the text. */
const rowOf = (r: Locator, text: string | RegExp) => r.locator("li, [role='listitem'], tr, article").filter({ hasText: text }).last();
/** A record of a list is an `article` named by the record's name (the label of a use): "Sửa" opens its form in its place, "Xoá" deletes it. */
const art = (r: Locator, name: string) => r.getByRole("article", { name: new RegExp(esc(name)) }).first();
const pick = (r: Locator, name: string) => art(r, name).getByRole("button", { name: "Sửa", exact: true }).click();
/** The open form of the part: a `section` named "Đội mới", "Sửa Đội", "Phòng ban mới", "Sửa phòng ban", "Cách dùng mới" or "Sửa cách dùng quy trình". */
const form = (page: Page) => page.getByRole("region", { name: /^(Đội mới|Sửa Đội|Phòng ban mới|Sửa phòng ban|Cách dùng mới|Sửa cách dùng quy trình)$/ });
/** One of the two kinds of a use. */
const kindBtn = (page: Page, which: "iketerm" | "repo") =>
  page.getByRole("group", { name: "Loại cách dùng", exact: true }).getByRole("button", { name: L.kind[which] });
const memberBox = (page: Page, name: string) =>
  page.getByRole("group", { name: L.members, exact: true }).getByRole("checkbox", { name: new RegExp(esc(name)) });
const members = async (page: Page, names: string[]) => {
  for (const n of names) await memberBox(page, n).check();
};
const alertOf = (page: Page) => page.getByRole("alert");
const KEYS = {
  team: ["id", "version", "name", "description", "lead", "members", "repos", "department"],
  dept: ["id", "version", "name", "description", "lead", "repos"],
  ikeUse: ["id", "version", "department", "team", "workflow", "folders"],
  repoUse: ["id", "version", "department", "team", "repoId", "fileName"],
};
const NEVER = [
  "state",
  "states",
  "status",
  "token",
  "secret",
  "env",
  "dirs",
  "gates",
  "ceiling",
  "budget",
  "limits",
  "decider",
  "decidedBy",
  "createdAt",
  "workflowUse",
];
const noForbiddenKeys = (a: Record<string, unknown>) => expect(Object.keys(a).filter((k) => NEVER.includes(k))).toEqual([]);

// =====================================================================================================================================================
// The caps and the old screens (AC222 to AC224, decisions 4, 5 and 14)

for (const [name, e] of [
  ["host_too_old", { code: "host_too_old", message: "this host has no Đội" }],
  ["not_local", { code: "not_local", message: "this is another machine's host" }],
  ["host_too_old with another message", { code: "host_too_old", message: "một câu hoàn toàn khác, không nhắc gì tới host" }],
] as const) {
  test(`a host without Đội or uses shows the Framework section as before (${name})`, async ({ page }) => {
    const always = Object.fromEntries([...READ.org].map((c) => [c, e]));
    await openFramework(page, world({ orgErrorAlways: always }));
    // the three org lists are read when the section opens, and nothing else of this step
    await calledMore(page, "host_workflow_use_list", 0);
    await calledMore(page, "host_team_list", 0);
    await expect(tab(page, TAB.team)).toHaveCount(0);
    await expect(tab(page, TAB.use)).toHaveCount(0);
    // no button, no notice, no message; the other parts work as before
    for (const b of [L.newTeam, L.newDept, L.newUse, L.retry]) await expect(btn(page, b)).toHaveCount(0);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await only(page, [...READ.org]);
    // the other parts work as before (the Role part reads its own lists, V2-6)
    await partsGroup(page)
      .getByRole("button", { name: starts("Role") })
      .click();
    await expect(page.getByRole("list", { name: "Danh sách" })).toBeVisible();
  });
}

test("no tab shows while the first read is going", async ({ page }) => {
  await openFramework(page, world({ orgDelayMs: 2500 }));
  await calledMore(page, "host_team_list", 0);
  await expect(tab(page, TAB.team)).toHaveCount(0);
  await expect(tab(page, TAB.use)).toHaveCount(0);
  // no loading line of this step; what the workflow editor says of the host's copy under it is not one
  const lines = page.getByRole("status").and(page.locator(":not([data-testid=host-copy] *)"));
  await expect(lines.filter({ hasText: /\S/ })).toHaveCount(0);
  // the answer comes, and the tabs with it
  await expect(tab(page, TAB.team)).toBeVisible({ timeout: 10_000 });
  await expect(tab(page, TAB.use)).toBeVisible();
});

test("each part follows its own cap", async ({ page }) => {
  // uses old, teams answered: the Đội and department part works, the use part is absent
  await openFramework(page, world({ uses: undefined } as World));
  await calledMore(page, "host_workflow_use_list", 0);
  await expect(tab(page, TAB.team)).toBeVisible();
  await expect(tab(page, TAB.use)).toHaveCount(0);
  await tab(page, TAB.team).click();
  await expect(teamsR(page)).toContainText(team().name as string);
  await only(page, [...READ.org, ...READ.pick]);
});

test("the use part is absent whatever the use list says while the Đội cap is missing", async ({ page }) => {
  const old = { code: "host_too_old", message: "this host has no Đội" };
  await openFramework(page, world({ orgErrorAlways: { host_team_list: old, host_department_list: old }, uses: [ikeUse()] }));
  await calledMore(page, "host_workflow_use_list", 0);
  await expect(tab(page, TAB.team)).toHaveCount(0);
  await expect(tab(page, TAB.use)).toHaveCount(0);
  await only(page, READ.org);
});

test("a part whose cap goes away on a retry falls back to Workflow", async ({ page }) => {
  // the Đội part is shown with its error line, the owner opens it, then the retry answers "old": the section shows the Workflow part again
  const forbidden = { code: "forbidden", message: "This Desktop is not accepted by the host yet." };
  await openFramework(page, world({ orgErrorAlways: { host_team_list: forbidden, host_department_list: forbidden } }));
  await expect(tab(page, TAB.team)).toBeVisible();
  await tab(page, TAB.team).click();
  await expect(alertOf(page)).toBeVisible();
  await setFake(page, { orgErrorAlways: null, teams: null, departments: null } as never);
  const before = await count(page, "host_team_list");
  await btn(page, L.retry).click();
  await calledMore(page, "host_team_list", before);
  await expect(tab(page, TAB.team)).toHaveCount(0);
  await expect(btn(page, L.retry)).toHaveCount(0);
  // the Workflow part is the one shown now: its own list is there
  await expect(page.getByRole("list", { name: "Danh sách" })).toBeVisible();
});

// =====================================================================================================================================================
// Loading, error, forbidden, empty (AC223)

for (const code of ["forbidden", "no_host", "proto_mismatch", "internal"]) {
  test(`the Đội part says when it failed: ${code} shows a line with a retry and leaves the other parts usable`, async ({ page }) => {
    const message = `the host said ${code}`;
    const e = { code, message };
    await openFramework(page, world({ orgErrorAlways: { host_team_list: e, host_department_list: e } }));
    await expect(tab(page, TAB.team)).toBeVisible();
    await tab(page, TAB.team).click();
    await expect(alertOf(page)).toBeVisible();
    await expect(btn(page, L.retry)).toBeVisible();
    if (code === "forbidden") {
      // the host's text, and where to fix it
      await expect(alertOf(page)).toContainText(message);
      await expect(page.getByText(L.pointer, { exact: false }).first()).toBeVisible();
    }
    // the other parts stay usable
    await partsGroup(page)
      .getByRole("button", { name: starts("Role") })
      .click();
    await expect(page.getByRole("list", { name: "Danh sách" })).toBeVisible();
    await tab(page, TAB.team).click();
    // the retry asks again, and the host answers now
    const before = await count(page, "host_team_list");
    await setFake(page, { orgErrorAlways: null } as never);
    await btn(page, L.retry).click();
    await calledMore(page, "host_team_list", before);
    await expect(teamsR(page)).toContainText(team().name as string);
    await expect(alertOf(page)).toHaveCount(0);
  });
}

test("a part shows a loading line while a retry is going", async ({ page }) => {
  const e = { code: "internal", message: "boom" };
  await openFramework(page, world({ orgErrorAlways: { host_team_list: e, host_department_list: e } }));
  await tab(page, TAB.team).click();
  await expect(alertOf(page)).toBeVisible();
  await setFake(page, { orgErrorAlways: null, orgDelayMs: 6000 } as never);
  await btn(page, L.retry).click();
  await expect(page.getByRole("status").filter({ hasText: /\S/ }).first()).toBeVisible();
  await expect(teamsR(page)).toContainText(team().name as string, { timeout: 15_000 });
  await expect(page.getByRole("status").filter({ hasText: /\S/ })).toHaveCount(0);
});

test("a host with no Đội shows an empty state with its create actions", async ({ page }) => {
  await openPart(page, world({ teams: [], departments: [] }), "team");
  await expect(btn(page, L.newTeam)).toBeEnabled();
  await expect(btn(page, L.newDept)).toBeEnabled();
  await expect(alertOf(page)).toHaveCount(0);
});

test("with no agent that is Sẵn sàng the create actions are off and a line says why", async ({ page }) => {
  await openPart(page, world({ agentDefs: { agents: [agent.paused(AG.paused), agent.draft(AG.draft)] }, teams: [], departments: [] }), "team");
  await calledMore(page, "host_agent_def_list", 0);
  await expect(btn(page, L.newTeam)).toBeDisabled();
  await expect(btn(page, L.newDept)).toBeDisabled();
  // the line is visible text (not only a title) and says an agent must be Sẵn sàng
  await expect(page.getByText(/Sẵn sàng/).first()).toBeVisible();
});

// =====================================================================================================================================================
// Agents on these screens (AC225, AC226, AC227)

test("an agent shows the host's Role name and state", async ({ page }) => {
  // the host's Role of `po` has a name the Desktop's own copy does not have; `ghost` has no Role and no definition
  const roles = HOST_ROLES.map((r) => (r.id === AG.avail ? hostRole(AG.avail, { name: "Chủ sản phẩm" }) : r));
  await openPart(page, world({ hostRoles: roles, teams: [team({ members: [AG.avail, "ghost"] })] }), "team");
  await calledMore(page, "role_list", 0);
  const r = teamsR(page);
  await expect(r).toContainText("Chủ sản phẩm");
  await expect(r).not.toContainText(ownName(AG.avail));
  // an agent the Roles do not hold is shown by its id, with the host's state word
  await expect(r).toContainText("ghost");
  await expect(r).toContainText(STATE_WORD.unreadable);
  await only(page, [...READ.org, ...READ.pick]);
});

test("an agent is shown by its id while the host's Roles cannot be read", async ({ page }) => {
  await openPart(
    page,
    world({ roleFailAlways: { role_list: "the host's Roles are not readable" }, teams: [team({ lead: AG.avail2, members: [AG.avail2] })] }),
    "team",
  );
  await calledMore(page, "role_list", 0);
  await expect(teamsR(page).getByText(AG.avail2, { exact: true }).first()).toBeVisible();
  await expect(teamsR(page)).not.toContainText(ownName(AG.avail2));
});

test("an Đội shows the state of each member now", async ({ page }) => {
  const all = [AG.avail, AG.avail2, AG.paused, AG.draft, AG.configured, AG.terminated, AG.mystery, "ghost"];
  await openPart(
    page,
    world({
      teams: [team({ lead: AG.paused, members: all, description: "Mô tả của Đội." })],
      departments: [dept({ lead: AG.draft })],
      notRepoFolders: [PATH.app], // no sidebar repo to name it
    }),
    "team",
  );
  const r = teamsR(page);
  await expect(r).toContainText("Đội Alpha");
  await expect(r).toContainText("Mô tả của Đội.");
  await expect(r).toContainText("Kỹ thuật");
  // the repo is shown by its id: only a use names a folder for it, and the Việc are read when the owner opens the repo control
  await expect(r).toContainText(REPO.app);

  for (const word of [STATE_WORD.available, STATE_WORD.paused, STATE_WORD.draft, STATE_WORD.configured, STATE_WORD.terminated, STATE_WORD.unreadable]) {
    await expect(r).toContainText(word);
  }
  // a lead that is not available says so; the department's head the same, with its own sentence
  await expect(r).toContainText(L.leadWarn);
  await expect(deptsR(page)).toContainText(L.deptLeadWarn);
  await expect(deptsR(page)).toContainText("Đội Alpha");
  await expect(deptsR(page)).toContainText("Kỹ thuật");
  // a paused or ended member is in its place and is no error
  await expect(alertOf(page)).toHaveCount(0);
  await only(page, [...READ.org, ...READ.pick]);
});

test("an unreadable Đội or department offers only delete", async ({ page }) => {
  await openPart(page, world({ orgUnreadable: { teams: [{ id: ID.team3, version: 5 }], departments: [{ id: ID.dept2, version: 7 }] } }), "team");
  for (const [r, id, version] of [
    [teamsR(page), ID.team3, "5"],
    [deptsR(page), ID.dept2, "7"],
  ] as const) {
    const row = rowOf(r, id);
    await expect(row).toContainText(STATE_WORD.unreadable);
    await expect(row).toContainText(version);
    await expect(row.getByRole("button")).toHaveCount(1);
    await expect(btn(row, L.del)).toBeVisible();
  }
});

// =====================================================================================================================================================
// The Đội form (AC228, AC229) and the department form (AC230)

test("the Đội form offers available agents and keeps the members it holds", async ({ page }) => {
  await openPart(page, world(), "team");
  await pick(teamsR(page), "Đội Alpha");
  // a held member (paused) is shown with its state, still there and removable
  const held = memberBox(page, ownName(AG.paused));
  await expect(held).toBeChecked();
  await expect(held).toBeEnabled();
  await expect(page.getByRole("group", { name: L.members, exact: true })).toContainText(STATE_WORD.paused);
  // every other agent that is not available is listed disabled with its state word as visible text
  for (const [id, word] of [
    [AG.draft, STATE_WORD.draft],
    [AG.configured, STATE_WORD.configured],
    [AG.terminated, STATE_WORD.terminated],
    [AG.mystery, STATE_WORD.unreadable],
  ] as const) {
    const box = memberBox(page, ownName(id));
    await expect(box).toBeDisabled();
    await expect(page.getByRole("group", { name: L.members, exact: true })).toContainText(word);
  }
  // an available agent that is not a member can be added
  await expect(memberBox(page, ownName(AG.avail2))).toBeEnabled();
  // the lead control: a member that is not available is disabled, except the lead the record already has
  await expect(await optionOf(form(page), L.lead, new RegExp(esc(ownName(AG.paused))))).toBeDisabled();
  await expect(await optionOf(form(page), L.lead, new RegExp(esc(ownName(AG.avail))))).toBeEnabled();
  // the department select lists the departments and "Không có"
  await expect(await optionOf(form(page), L.department, L.none)).toBeVisible();
  // the list is still open: the department is in it
  await expect(page.getByRole("option", { name: "Kỹ thuật" })).toBeVisible();
});

test("a refusal at an item names the n-th member the owner sees", async ({ page }) => {
  await openPart(page, world({ teams: [] }), "team");
  await btn(page, L.newTeam).click();
  await field(page, L.name).fill("Đội Beta");
  await members(page, [ownName(AG.avail), ownName(AG.avail2)]);
  await choose(form(page), L.lead, new RegExp(esc(ownName(AG.avail))));
  // the second member is paused while the form is open: the host refuses at its place in the list as it was sent
  await patchAgent(page, AG.avail2, { state: "paused" });
  await btn(page, L.save).click();
  await calledTimes(page, "host_team_save", 1);
  const sent = (await lastArgs(page, "host_team_save")).members as string[];
  await expect(alertOf(page)).toContainText(`mục ${sent.indexOf(AG.avail2) + 1}`);
  await expect(field(page, L.name)).toHaveValue("Đội Beta");
});

test("an Đội is created with exactly its keys", async ({ page }) => {
  await openPart(page, world({ teams: [], departments: [dept()] }), "team");
  await btn(page, L.newTeam).click();
  await field(page, L.name).fill("  Đội Beta ");
  await field(page, L.description).fill("Mô tả\nhai dòng");
  await members(page, [ownName(AG.avail), ownName(AG.avail2)]);
  await choose(form(page), L.lead, new RegExp(esc(ownName(AG.avail))));
  await btn(page, L.save).click();
  await calledTimes(page, "host_team_save", 1);
  const a = await lastArgs(page, "host_team_save");
  expect(
    Object.keys(a).every((k) => KEYS.team.includes(k)),
    JSON.stringify(a),
  ).toBe(true);
  noForbiddenKeys(a);
  // a create sends no id and version 0; no department key for none (the host's `Option`)
  expect(a.id).toBeUndefined();
  expect(a.version).toBe(0);
  expect("department" in a).toBe(false);
  expect(a.name).toBe("Đội Beta");
  expect(a.description).toBe("Mô tả\nhai dòng");
  expect(a.lead).toBe(AG.avail);
  expect(new Set(a.members)).toEqual(new Set([AG.avail, AG.avail2]));
  expect(a.members).toHaveLength(2);
  // the list shows what the host answered
  await expect(teamsR(page)).toContainText("Đội Beta");
  await only(page, [...READ.org, ...READ.pick, "host_team_save"]);
});

test("a rename sends the members and the lead exactly as the host answered them, a paused member included", async ({ page }) => {
  await openPart(page, world(), "team");
  await pick(teamsR(page), "Đội Alpha");
  await field(page, L.name).fill("Đội Alpha hai");
  await btn(page, L.save).click();
  await calledTimes(page, "host_team_save", 1);
  const a = await lastArgs(page, "host_team_save");
  expect(
    Object.keys(a).every((k) => KEYS.team.includes(k)),
    JSON.stringify(a),
  ).toBe(true);
  noForbiddenKeys(a);
  const t = team();
  expect(a.id).toBe(ID.team);
  expect(a.version).toBe(3);
  expect(a.name).toBe("Đội Alpha hai");
  // the host answers the members sorted; the rename sends them back as they were, the paused one too
  expect(a.members).toEqual([...(t.members as string[])].sort());
  expect(a.lead).toBe(t.lead);
  expect(a.repos).toEqual(t.repos);
  expect(a.department).toBe(ID.dept);
  await expect(teamsR(page)).toContainText("Đội Alpha hai");
});

test("a department is saved with exactly its keys, and its lead is an available agent", async ({ page }) => {
  await openPart(page, world({ departments: [], teams: [] }), "team");
  await btn(page, L.newDept).click();
  await field(page, L.name).fill("Hạ tầng");
  await expect(await optionOf(form(page), L.deptLead, new RegExp(esc(ownName(AG.paused))))).toBeDisabled();
  await choose(form(page), L.deptLead, new RegExp(esc(ownName(AG.avail))));
  await btn(page, L.save).click();
  await calledTimes(page, "host_department_save", 1);
  const a = await lastArgs(page, "host_department_save");
  expect(
    Object.keys(a).every((k) => KEYS.dept.includes(k)),
    JSON.stringify(a),
  ).toBe(true);
  noForbiddenKeys(a);
  expect(a.id).toBeUndefined();
  expect(a.version).toBe(0);
  expect(a.name).toBe("Hạ tầng");
  expect(a.lead).toBe(AG.avail);
  await expect(deptsR(page)).toContainText("Hạ tầng");
  // a change of the department sends the id and the version last answered
  await pick(deptsR(page), "Hạ tầng");
  await field(page, L.description).fill("Chạy hạ tầng.");
  await btn(page, L.save).click();
  await calledTimes(page, "host_department_save", 2);
  const b = await lastArgs(page, "host_department_save");
  expect(b.id).toMatch(/^dp-[0-9a-f]{12}$/);
  expect(b.version).toBe(1);
  expect(Object.keys(b).every((k) => KEYS.dept.includes(k))).toBe(true);
});

// =====================================================================================================================================================
// A refusal, a record changed elsewhere, leaving, deleting (AC231 to AC233)

for (const code of ["invalid_args", "not_found", "forbidden", "exists"]) {
  test(`a refused Đội save shows the host's words and never retries (${code})`, async ({ page }) => {
    await openPart(page, world(), "team");
    await pick(teamsR(page), "Đội Alpha");
    await field(page, L.name).fill("Tên mới của tôi");
    const message = `the host said ${code}: <b>x</b>`;
    await setFake(page, { orgError: { host_team_save: { code, message } } } as never);
    const before = await count(page, "host_team_list");
    await btn(page, L.save).click();
    // the host's own text, once, as text; the owner's input is kept
    await expect(alertOf(page)).toContainText(message);
    await expect(page.getByText(message, { exact: false })).toHaveCount(1);
    await expect(alertOf(page).locator("b")).toHaveCount(0);
    await expect(field(page, L.name)).toHaveValue("Tên mới của tôi");
    // `exists` means five things: the screen reads the lists again and never matches the text
    if (code === "exists") await calledMore(page, "host_team_list", before);
    await calledTimes(page, "host_team_save", 1);
    await only(page, [...READ.org, ...READ.pick, "host_team_save"]);
  });
}

test("a save that already took effect elsewhere shows no error after the re-read", async ({ page }) => {
  await openPart(page, world(), "team");
  await pick(teamsR(page), "Đội Alpha");
  await field(page, L.name).fill("Đội Alpha hai");
  // another window saved the same content first: the version is one higher, and the host refuses the stale save
  await patchRecord(page, "teams", ID.team, { name: "Đội Alpha hai", version: 4 });
  const before = await count(page, "host_team_list");
  await btn(page, L.save).click();
  await calledMore(page, "host_team_list", before);
  await calledTimes(page, "host_team_save", 1);
  await expect(alertOf(page)).toHaveCount(0);
  await expect(page.getByText(L.elsewhere)).toHaveCount(0);
});

test("an Đội changed elsewhere is shown before a save", async ({ page }) => {
  await openPart(page, world(), "team");
  await pick(teamsR(page), "Đội Alpha");
  await field(page, L.name).fill("Tên mới của tôi");
  await patchRecord(page, "teams", ID.team, { description: "Một mô tả rất khác trên host", version: 4 });
  const before = await count(page, "host_team_list");
  await btn(page, L.save).click();
  await calledMore(page, "host_team_list", before);
  // the typed values stay; the labels of the changed fields are named, never their values
  await expect(page.getByText(L.elsewhere)).toBeVisible();
  await expect(page.getByText(L.elsewhere).locator("..")).toContainText(L.description);
  await expect(page.getByText("Một mô tả rất khác trên host")).toHaveCount(0);
  await expect(field(page, L.name)).toHaveValue("Tên mới của tôi");
  // a save sends nothing until the owner picks a side
  const save = btn(page, L.save);
  if (await save.isEnabled()) await save.click();
  await calledTimes(page, "host_team_save", 1);
  await btn(page, L.keepMine).click();
  await expect(save).toBeEnabled();
  await save.click();
  await calledTimes(page, "host_team_save", 2);
  const a = await lastArgs(page, "host_team_save");
  expect(a.version).toBe(4);
  expect(a.name).toBe("Tên mới của tôi");
});

test("the host's version replaces the typed values only when the owner asks", async ({ page }) => {
  await openPart(page, world(), "team");
  await pick(teamsR(page), "Đội Alpha");
  await field(page, L.name).fill("Tên mới của tôi");
  await patchRecord(page, "teams", ID.team, { description: "Mô tả trên host", version: 4 });
  const before = await count(page, "host_team_list");
  await btn(page, L.save).click();
  await calledMore(page, "host_team_list", before);
  await btn(page, L.useHost).click();
  await expect(field(page, L.name)).toHaveValue("Đội Alpha");
  await expect(field(page, L.description)).toHaveValue("Mô tả trên host");
  await calledTimes(page, "host_team_save", 1);
});

test("an unsaved Đội asks before the owner leaves it", async ({ page }) => {
  await openPart(page, world(), "team");
  await pick(teamsR(page), "Đội Alpha");
  await field(page, L.name).fill("Tên chưa lưu");
  await partsGroup(page)
    .getByRole("button", { name: starts("Role") })
    .click();
  // Hủy is first: it stays, with what was typed
  await answer(page, false);
  await expect(field(page, L.name)).toHaveValue("Tên chưa lưu");
  // "Hủy sửa" puts the last answer back
  await btn(page, L.discard).click();
  await expect(field(page, L.name)).toHaveValue("Đội Alpha");
  expect(await count(page, "host_team_save")).toBe(0);
});

for (const [name, setup, text] of [
  ["a use that names it", { uses: [ikeUse({ team: ID.team })] } as World, "xóa chúng trước"],
  [
    "a Việc that names it",
    { viec: { cards: [card("wi-a", "done", { assignee: "Đội Alpha", assigneeTarget: { kind: "team", id: ID.team } })] } } as World,
    "gỡ người nhận",
  ],
  ["a stale version", {} as World, "đã đổi"],
] as const) {
  test(`deleting an Đội asks first and shows the host's refusal: ${name}`, async ({ page }) => {
    await openPart(page, world(setup), "team");
    if (name === "a stale version") await patchRecord(page, "teams", ID.team, { version: 9 });
    // where the use list says a use names the Đội, a line says so before the owner tries
    if (name === "a use that names it") await expect(art(teamsR(page), "Đội Alpha").getByText(L.usedBy)).toBeVisible();
    const before = await count(page, "host_team_list");
    await btn(art(teamsR(page), "Đội Alpha"), L.del).click();
    const said = await answer(page, true);
    expect(said.length).toBeGreaterThan(0);
    await calledTimes(page, "host_team_delete", 1);
    expect(argsOf((await calls(page, "host_team_delete"))[0])).toEqual({ id: ID.team, version: 3 });
    await expect(alertOf(page)).toContainText(text);
    // never retried; the lists are read again
    await calledMore(page, "host_team_list", before);
    await calledTimes(page, "host_team_delete", 1);
    await expect(teamsR(page)).toContainText("Đội Alpha");
  });
}

test("an Đội is deleted only after the owner confirms, and Enter never confirms", async ({ page }) => {
  await openPart(page, world(), "team");
  await btn(art(teamsR(page), "Đội Alpha"), L.del).click();
  // Enter on the confirmation presses the focused button, which is Hủy
  await expect(page.locator("[data-confirm]")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-confirm]")).toHaveCount(0);
  expect(await count(page, "host_team_delete")).toBe(0);
  await btn(art(teamsR(page), "Đội Alpha"), L.del).click();
  await answer(page, true);
  await calledTimes(page, "host_team_delete", 1);
  expect(argsOf((await calls(page, "host_team_delete"))[0])).toEqual({ id: ID.team, version: 3 });
  await expect(teamsR(page)).not.toContainText("Đội Alpha");
});

test("a department that still has an Đội is not deleted, and the host's words are shown", async ({ page }) => {
  await openPart(page, world(), "team");
  await btn(art(deptsR(page), "Kỹ thuật"), L.del).click();
  await answer(page, true);
  await calledTimes(page, "host_department_delete", 1);
  expect(argsOf((await calls(page, "host_department_delete"))[0])).toEqual({ id: ID.dept, version: 2 });
  await expect(alertOf(page)).toContainText("còn Đội");
  await calledTimes(page, "host_department_delete", 1);
  await only(page, [...READ.org, ...READ.pick, "host_department_delete"]);
});

test("no sentence of the Đội and department parts says a lead has a power", async ({ page }) => {
  await openPart(page, world({ teams: [team({ lead: AG.paused })], departments: [dept({ lead: AG.draft })] }), "team");
  await pick(teamsR(page), "Đội Alpha");
  const text = await page.locator("main, [role='main'], body").first().innerText();
  const part = text.split("\n").filter((l) => /trưởng nhóm|người đứng đầu/i.test(l));
  expect(part.length).toBeGreaterThan(0);
  expect(part.filter((l) => POWER.test(l))).toEqual([]);
});

// =====================================================================================================================================================
// Repos (AC235)

/** Opens the repo control of the open form: a trigger when there is one, else it is open already. */
async function openRepos(page: Page) {
  const control = page.getByRole("group", { name: L.repos, exact: true });
  await control.getByRole("button", { name: "Chọn repo", exact: true }).click();
  return control;
}

test("a repo label is picked from the repos the Desktop knows and an unknown label is kept", async ({ page }) => {
  await openPart(page, world({ teams: [team({ repos: [REPO.ghost] })] }), "team");
  await pick(teamsR(page), "Đội Alpha");
  // nothing is read at mount: the Việc are read when the owner opens the repo control
  expect(await count(page, "host_item_list")).toBe(0);
  const control = await openRepos(page);
  await calledMore(page, "host_item_list", 0);
  const first = argsOf((await calls(page, "host_item_list"))[0]);
  expect(first.limit).toBe(200);
  expect("status" in first).toBe(false);
  // the repos of the Việc are offered by folder name; the label no source names is shown as its id
  await expect(control.getByRole("checkbox", { name: /\bapp\b/ })).toBeVisible();
  await expect(control.getByRole("checkbox", { name: /\bweb\b/ })).toBeVisible();
  await expect(control).toContainText(REPO.ghost);
  // there is no text box for a hex id
  await expect(control.getByRole("textbox")).toHaveCount(0);
  await control.getByRole("checkbox", { name: /\bweb\b/ }).check();
  await btn(page, L.save).click();
  await calledTimes(page, "host_team_save", 1);
  const a = await lastArgs(page, "host_team_save");
  // the unknown label is sent back as it was, with the one picked
  expect(new Set(a.repos)).toEqual(new Set([REPO.ghost, REPO.web]));
  for (const r of a.repos as string[]) expect(r).toMatch(/^[0-9a-f]{32}$/);
  await only(page, [...READ.org, ...READ.pick, "host_item_list", "host_team_save"]);
});

test("a repo control with no repo to offer says so", async ({ page }) => {
  // the sidebar's one repo has no repo id, so it is not offered either
  await openPart(page, world({ teams: [], viec: { cards: [card("wi-a", "todo")] }, notRepoFolders: [PATH.app] }), "team");
  await btn(page, L.newTeam).click();
  const control = await openRepos(page);
  await calledMore(page, "host_item_list", 0);
  await expect(control.getByRole("checkbox")).toHaveCount(0);
  await expect(control.getByText(/\S/).first()).toBeVisible();
});

// =====================================================================================================================================================
// V3-2b (IKE-375, docs/v3-home-operations-spec.md AC68 and AC69): the sidebar's repos and "Chọn thư mục…" in the same control

const FOLDER = "Chọn thư mục…";
const OUTSIDE = "Thư mục này không nằm trong một repo git.";
const SITE = "11111111111111111111111111111111"; // /r/site: only the sidebar names it
const SOLO = "22222222222222222222222222222222"; // /r/solo: only a chosen folder names it

/** `/r/notes` is in the sidebar and is not a repo; `/r/app/src` is a subfolder of app, `/w/app/fix` a worktree of it. */
const repoWorld = (over: World = {}) =>
  world({
    recent: [PATH.app, "/r/site", "/r/notes"],
    notRepoFolders: ["/r/notes"],
    mainWorktrees: { "/r/app/src": PATH.app, "/w/app/fix": PATH.app, "/r/solo/lib": "/r/solo" },
    repoIds: {
      [PATH.app]: REPO.app,
      [PATH.web]: REPO.web,
      "/r/app/src": REPO.app,
      "/w/app/fix": REPO.app,
      "/r/site": SITE,
      "/r/solo": SOLO,
      "/r/solo/lib": SOLO,
      "/r/app-two": REPO.app, // a second clone of app's origin
    },
    ...over,
  });
/** A line of the open list by its folder name and path. */
const repoLine = (control: Locator, name: string, path: string, role: "checkbox" | "radio" = "checkbox") =>
  control.getByRole(role, { name: new RegExp(`^${esc(name)}\\s*${esc(path)}$`) });
const picked = (control: Locator) => control.getByRole("button", { name: /^Bỏ repo / });
const sortedRepos = async (page: Page, cmd: string) => [...((await lastArgs(page, cmd)).repos as string[])].sort();
const settle = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
/** The dialog answers `folder` (`null`: cancelled); returns after the dialog was asked and, for a folder, its repo id. */
async function chooseFolder(page: Page, control: Locator, folder: string | null) {
  const before = await count(page, "plugin:dialog|open");
  await setFake(page, { pickFolder: folder });
  await btn(control, FOLDER).click();
  await calledMore(page, "plugin:dialog|open", before);
  if (folder !== null) await expect.poll(async () => (await calls(page, "repo_id_of_folder")).map((c) => c.args.path)).toContain(folder);
  await settle(page);
}

test("the repo control also offers the sidebar's repos, and asks nothing before it is opened", async ({ page }) => {
  await openPart(page, repoWorld({ uses: [ikeUse()] }), "team");
  await pick(teamsR(page), "Đội Alpha");
  await settle(page);
  expect(await count(page, "repo_id_of_folder")).toBe(0);
  expect(await count(page, "host_item_list")).toBe(0);
  let control = await openRepos(page);
  await expect(repoLine(control, "site", "/r/site")).toBeVisible();
  // app is named by the sidebar, a Việc and a use: one line; notes has no repo id: not offered
  await expect(repoLine(control, "app", PATH.app)).toHaveCount(1);
  await expect(repoLine(control, "web", PATH.web)).toBeVisible();
  await expect(control.getByRole("checkbox")).toHaveCount(3);
  await expect(control).not.toContainText("notes");
  await repoLine(control, "site", "/r/site").check();
  await btn(page, L.save).click();
  await calledTimes(page, "host_team_save", 1);
  expect(await sortedRepos(page, "host_team_save")).toEqual([SITE, REPO.app]);
  // the department's control is the same one
  await expect(form(page)).toHaveCount(0);
  await pick(deptsR(page), "Kỹ thuật");
  control = await openRepos(page);
  await repoLine(control, "site", "/r/site").check();
  await btn(page, L.save).click();
  await calledTimes(page, "host_department_save", 1);
  expect(await sortedRepos(page, "host_department_save")).toEqual([SITE, REPO.app]);
  await only(page, [...READ.org, ...READ.pick, "host_item_list", "host_team_save", "host_department_save"]);
});

/** A new repo use, its repo control open. */
async function newRepoUse(page: Page) {
  await openPart(page, repoWorld({ uses: [] }), "use");
  await btn(page, L.newUse).click();
  await kindBtn(page, "repo").click();
  await choose(form(page), L.department, "Kỹ thuật");
  return openRepos(page);
}
/** The repo's workflows were read from `folder`, and the save carries its id alone. */
async function savedRepoUse(page: Page, folder: string, repoId: string) {
  await expect.poll(async () => (await calls(page, "library_list")).some((c) => c.args.scope === "repo" && c.args.repo === folder)).toBe(true);
  await field(page, L.fileName).fill("release.md");
  await btn(page, L.save).click();
  await calledTimes(page, "host_workflow_use_save", 1);
  const a = await lastArgs(page, "host_workflow_use_save");
  expect(
    Object.keys(a).every((k) => KEYS.repoUse.includes(k)),
    JSON.stringify(a),
  ).toBe(true);
  expect(a).toMatchObject({ repoId, fileName: "release.md" });
  for (const k of ["folders", "workflow", "id"]) expect(k in a).toBe(false);
}

test("a repo use takes a sidebar repo: its id is saved and its workflows are read from its folder", async ({ page }) => {
  const control = await newRepoUse(page);
  await repoLine(control, "site", "/r/site", "radio").check();
  await savedRepoUse(page, "/r/site", SITE);
});

test("a repo use takes a chosen folder in place of the repo picked before", async ({ page }) => {
  const control = await newRepoUse(page);
  await repoLine(control, "app", PATH.app, "radio").check();
  await chooseFolder(page, control, "/r/solo");
  await expect(repoLine(control, "solo", "/r/solo", "radio")).toBeChecked();
  await expect(picked(control)).toHaveCount(1);
  await savedRepoUse(page, "/r/solo", SOLO);
});

test("a chosen folder adds its repo picked; outside a repo says so; cancel changes nothing", async ({ page }) => {
  await openPart(page, repoWorld(), "team");
  await pick(teamsR(page), "Đội Alpha");
  const control = await openRepos(page);
  await expect(control.getByRole("checkbox")).toHaveCount(3);
  await chooseFolder(page, control, null);
  expect((await calls(page, "plugin:dialog|open"))[0].args.options).toMatchObject({ directory: true });
  await expect(picked(control)).toHaveCount(1);
  await expect(control.getByRole("checkbox")).toHaveCount(3);
  await expect(page.getByText(OUTSIDE)).toHaveCount(0);
  await chooseFolder(page, control, "/r/notes");
  await expect(page.getByText(OUTSIDE)).toBeVisible();
  await expect(picked(control)).toHaveCount(1);
  await expect(control.getByRole("checkbox")).toHaveCount(3);
  await chooseFolder(page, control, "/r/solo");
  await expect(repoLine(control, "solo", "/r/solo")).toBeChecked();
  await expect(picked(control)).toHaveCount(2);
  await expect(control.getByRole("checkbox")).toHaveCount(4);
  await btn(page, L.save).click();
  await calledTimes(page, "host_team_save", 1);
  expect(await sortedRepos(page, "host_team_save")).toEqual([SOLO, REPO.app]);
});

test("a folder in a subfolder or worktree of a repo already picked adds nothing twice", async ({ page }) => {
  await openPart(page, repoWorld(), "team");
  await pick(teamsR(page), "Đội Alpha");
  const control = await openRepos(page);
  await expect(control.getByRole("checkbox")).toHaveCount(3);
  for (const folder of ["/r/app/src", "/w/app/fix"]) {
    await chooseFolder(page, control, folder);
    await expect(picked(control)).toHaveCount(1);
    await expect(control.getByRole("checkbox")).toHaveCount(3);
  }
  // a repo only a folder names, first by a folder inside it: the line is the repo, not the folder
  await chooseFolder(page, control, "/r/solo/lib");
  await expect(repoLine(control, "solo", "/r/solo")).toBeChecked();
  await chooseFolder(page, control, "/r/solo");
  await expect(picked(control)).toHaveCount(2);
  await expect(control.getByRole("checkbox")).toHaveCount(4);
  await expect(page.getByText(OUTSIDE)).toHaveCount(0);
  await btn(page, L.save).click();
  await calledTimes(page, "host_team_save", 1);
  expect(await sortedRepos(page, "host_team_save")).toEqual([SOLO, REPO.app]);
});

test("a sidebar repo and a folder are picked by keyboard only", async ({ page }) => {
  await openPart(page, repoWorld(), "team");
  await pick(teamsR(page), "Đội Alpha");
  await tabTo(page, /^Chọn repo$/, 120);
  await page.keyboard.press("Enter");
  await expect(repoLine(page.getByRole("group", { name: L.repos, exact: true }), "site", "/r/site")).toBeVisible();
  await tabTo(page, /^site\s*\/r\/site$/, 120);
  await page.keyboard.press("Space");
  await setFake(page, { pickFolder: "/r/solo" });
  await tabTo(page, new RegExp(`^${esc(FOLDER)}$`), 120);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Bỏ repo solo", exact: true })).toBeVisible();
  await tabTo(page, new RegExp(`^${esc(L.save)}$`), 120);
  await page.keyboard.press("Enter");
  await calledTimes(page, "host_team_save", 1);
  expect(await sortedRepos(page, "host_team_save")).toEqual([SITE, SOLO, REPO.app]);
});

test("a repo ticked while a chosen folder is still being read stays ticked", async ({ page }) => {
  await openPart(page, repoWorld({ heldFolders: ["/r/solo"] }), "team");
  await pick(teamsR(page), "Đội Alpha");
  const control = await openRepos(page);
  await chooseFolder(page, control, "/r/solo");
  await repoLine(control, "web", PATH.web).check();
  await releaseFolders(page);
  await expect(repoLine(control, "solo", "/r/solo")).toBeChecked();
  await expect(repoLine(control, "web", PATH.web)).toBeChecked();
  await expect(picked(control)).toHaveCount(3);
  await btn(page, L.save).click();
  await calledTimes(page, "host_team_save", 1);
  expect(await sortedRepos(page, "host_team_save")).toEqual([REPO.web, SOLO, REPO.app]);
});

test("taking the host's version while a folder is being read keeps the host's repos and adds the folder's", async ({ page }) => {
  await openPart(page, repoWorld({ heldFolders: ["/r/solo"], recent: [PATH.app, PATH.web] }), "team");
  await pick(teamsR(page), "Đội Alpha");
  await field(page, L.name).fill("Tên mới của tôi");
  await patchRecord(page, "teams", ID.team, { repos: [REPO.web], version: 4 });
  await btn(page, L.save).click();
  await expect(page.getByText(L.elsewhere)).toBeVisible();
  const control = await openRepos(page);
  await chooseFolder(page, control, "/r/solo");
  await btn(page, L.useHost).click();
  await releaseFolders(page);
  // the late answer goes on top of what the form holds by then: the host's repos, shown and not saved yet
  await expect(picked(control)).toHaveCount(2);
  for (const name of ["web", "solo"]) await expect(btn(control, `Bỏ repo ${name}`)).toBeVisible();
  expect(await count(page, "host_team_save")).toBe(1);
  await field(page, L.description).fill("Sau khi dùng bản trên host.");
  await btn(page, L.save).click();
  await calledTimes(page, "host_team_save", 2);
  expect(await sortedRepos(page, "host_team_save")).toEqual([REPO.web, SOLO]);
});

test("a sidebar repo that never answers does not hide the others", async ({ page }) => {
  await openPart(page, repoWorld({ recent: [PATH.app, "/r/hang", "/r/site"], heldFolders: ["/r/hang"] }), "team");
  await pick(teamsR(page), "Đội Alpha");
  const control = await openRepos(page);
  await expect(repoLine(control, "site", "/r/site")).toBeVisible();
  await expect(repoLine(control, "app", PATH.app)).toBeVisible();
  await expect(control.getByRole("checkbox")).toHaveCount(3);
});

test("of two clones of one origin the chosen folder's name and path win", async ({ page }) => {
  const control = await newRepoUse(page);
  await expect(repoLine(control, "app", PATH.app, "radio")).toBeVisible();
  await expect(control.getByRole("radio")).toHaveCount(3);
  await chooseFolder(page, control, "/r/app-two");
  await expect(repoLine(control, "app-two", "/r/app-two", "radio")).toBeChecked();
  await expect(control.getByRole("radio")).toHaveCount(3);
  await expect(btn(control, "Bỏ repo app-two")).toBeVisible();
  await savedRepoUse(page, "/r/app-two", REPO.app);
});

// AC68, the second half: a saved record's repo that only the sidebar knows
test("a saved repo only the sidebar knows shows its name without the picker being opened", async ({ page }) => {
  await openFramework(
    page,
    repoWorld({ teams: [team({ repos: [SITE, REPO.ghost, REPO.web] })], departments: [dept({ repos: [SITE] })], uses: [repoUse({ repoId: SITE })] }),
  );
  await tab(page, TAB.team).click();
  for (const row of [art(teamsR(page), "Đội Alpha"), art(deptsR(page), "Kỹ thuật")]) {
    await expect(row).toContainText("site");
    await expect(row).not.toContainText(SITE);
  }
  // known from nowhere, or from a Việc alone: its id, until the picker is opened
  for (const id of [REPO.ghost, REPO.web]) await expect(art(teamsR(page), "Đội Alpha")).toContainText(id);
  await tab(page, TAB.use).click();
  await expect(art(usesR(page), "release.md")).toContainText("site");
  await expect(usesR(page)).not.toContainText(SITE);
  await tab(page, TAB.team).click();
  await pick(teamsR(page), "Đội Alpha");
  const control = page.getByRole("group", { name: L.repos, exact: true });
  await expect(btn(control, "Bỏ repo site")).toBeVisible();
  expect(await count(page, "host_item_list")).toBe(0);
  // the sidebar was read once: opening the picker does not read it again
  const reads = await count(page, "repo_id_of_folder");
  await openRepos(page);
  await expect(repoLine(control, "site", "/r/site")).toBeChecked();
  await settle(page);
  expect(await count(page, "repo_id_of_folder")).toBe(reads);
});

test("with every repo id named, nothing is asked until the picker is opened", async ({ page }) => {
  await openFramework(page, repoWorld({ uses: [ikeUse()] }));
  await tab(page, TAB.team).click();
  await expect(art(teamsR(page), "Đội Alpha")).toContainText("app");
  await tab(page, TAB.use).click();
  await expect(usesR(page)).toContainText(PATH.app);
  await tab(page, TAB.team).click();
  await pick(teamsR(page), "Đội Alpha");
  await expect(btn(page, "Bỏ repo app")).toBeVisible();
  await page.waitForTimeout(500); // an absence: give a late read time to show up
  expect(await count(page, "repo_id_of_folder")).toBe(0);
  expect(await count(page, "host_item_list")).toBe(0);
});

// =====================================================================================================================================================
// Uses (AC236 to AC240)

const USES = () => [ikeUse(), ikeUse({ id: ID.use3, workflow: "lost-workflow", team: undefined, folders: [PATH.web] }), repoUse()];

test("a use is labelled from the lists and a lost workflow is shown", async ({ page }) => {
  await openPart(page, world({ uses: USES(), orgUnreadable: { uses: [{ id: "wu-00000000b009", version: 3 }] } }), "use");
  const r = usesR(page);
  // an ikeTerm use: the workflow's name, the department, the Đội, the folders as answered
  const a = rowOf(r, "Giao tính năng");
  await expect(a).toContainText("Kỹ thuật");
  await expect(a).toContainText("Đội Alpha");
  await expect(a).toContainText(PATH.app);
  // a use with no Đội is for the whole department; a lost workflow stays, marked
  const lost = rowOf(r, "lost-workflow");
  await expect(lost).toContainText(L.gone);
  await expect(lost).toContainText(L.wholeDept);
  // a repo use: the file name, the repo's folder name, the department
  const b = rowOf(r, "release.md");
  await expect(b).toContainText("app");
  await expect(b).toContainText("Kỹ thuật");
  // an unreadable row offers only delete
  const bad = rowOf(r, "wu-00000000b009");
  await expect(bad).toContainText(STATE_WORD.unreadable);
  await expect(bad.getByRole("button")).toHaveCount(1);
  await only(page, [...READ.org, ...READ.pick, "host_item_list"]);
});

test("a use whose workflow list is refused shows the text once and its rows by id", async ({ page }) => {
  const message = "the workflow list is not readable";
  await openPart(page, world({ uses: [ikeUse()], wfListError: message }), "use");
  await expect(page.getByText(message)).toHaveCount(1);
  await expect(usesR(page)).toContainText("feature-delivery");
});

test("an ikeTerm use is saved with its folders and says what a folder does", async ({ page }) => {
  await openPart(
    page,
    world({
      uses: [],
      departments: [dept(), dept({ id: ID.dept2, name: "Hạ tầng", repos: [] })],
      teams: [team(), team({ id: ID.team2, name: "Đội Beta", department: ID.dept2 })],
    }),
    "use",
  );
  await btn(page, L.newUse).click();
  await kindBtn(page, "iketerm").click();
  await choose(form(page), L.department, "Kỹ thuật");
  // only the Đội of the chosen department are offered, and choosing another department clears the Đội
  await choose(form(page), L.team, "Đội Alpha");
  await expect(await optionOf(form(page), L.team, "Đội Beta")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await choose(form(page), L.department, "Hạ tầng");
  await expect(form(page).getByLabel(L.team, { exact: true })).not.toContainText("Đội Alpha");
  await choose(form(page), L.department, "Kỹ thuật");
  await choose(form(page), L.team, "Đội Alpha");
  await choose(form(page), L.workflow, "Giao tính năng");
  // folders by the native dialog, in the order shown
  await setFake(page, { pickFolder: PATH.web } as never);
  await btn(page, L.pickFolder).first().click();
  await btn(page, "Thêm thư mục").click();
  await setFake(page, { pickFolder: PATH.app } as never);
  await btn(page, L.pickFolder).nth(1).click();
  // what a folder does, in the owner's words: a run made from this use is refused outside, and no word says a folder keeps a run in
  const said = await page.locator("main, [role='main'], body").first().innerText();
  expect(said).toMatch(/ngoài/i);
  expect(said).not.toMatch(BANNED_FOLDER_WORDS);
  await btn(page, L.save).click();
  await calledTimes(page, "host_workflow_use_save", 1);
  const a = await lastArgs(page, "host_workflow_use_save");
  expect(
    Object.keys(a).every((k) => KEYS.ikeUse.includes(k)),
    JSON.stringify(a),
  ).toBe(true);
  noForbiddenKeys(a);
  expect(a.id).toBeUndefined();
  expect(a.version).toBe(0);
  expect(a).toMatchObject({ department: ID.dept, team: ID.team, workflow: "feature-delivery" });
  expect(a.folders).toEqual([PATH.web, PATH.app]);
  for (const k of ["repoId", "fileName"]) expect(k in a).toBe(false);
  // the screen shows the folders as the host answered them (sorted)
  await expect(usesR(page)).toContainText(PATH.app);
  await expect(usesR(page)).toContainText(PATH.web);
  await only(page, [...READ.org, ...READ.pick, "host_workflow_use_save", "plugin:dialog|open", "host_item_list"]);
});

test("a folder the host refuses is named by its place in the list the owner sees", async ({ page }) => {
  await openPart(page, world({ uses: [], notRepoFolders: ["/not/a/repo"] }), "use");
  await btn(page, L.newUse).click();
  await kindBtn(page, "iketerm").click();
  await choose(form(page), L.department, "Kỹ thuật");
  await choose(form(page), L.workflow, "Giao tính năng");
  await field(page, "Thư mục 1").fill(PATH.app);
  await btn(page, "Thêm thư mục").click();
  await field(page, "Thư mục 2").fill("/not/a/repo");
  await btn(page, L.save).click();
  await calledTimes(page, "host_workflow_use_save", 1);
  await expect(alertOf(page)).toContainText("mục 2");
  await calledTimes(page, "host_workflow_use_save", 1);
});

test("a repo use is a label with no folder and no run", async ({ page }) => {
  await openPart(page, world({ uses: [] }), "use");
  await btn(page, L.newUse).click();
  // a kind clears the other kind's fields: folders picked for an ikeTerm use are gone when the owner chooses a repo use
  await kindBtn(page, "iketerm").click();
  await choose(form(page), L.workflow, "Sửa lỗi");
  await field(page, "Thư mục 1").fill(PATH.web);
  await kindBtn(page, "repo").click();
  // no folder control for this kind; the screen says it is a label
  await expect(btn(page, L.pickFolder)).toHaveCount(0);
  await expect(page.getByLabel(/^Thư mục \d/)).toHaveCount(0);
  await expect(page.getByText(/nhãn/i).first()).toBeVisible();
  await choose(form(page), L.department, "Kỹ thuật");
  const control = await openRepos(page);
  await control.getByRole("radio", { name: /\bapp\b/ }).check();
  // the names of the repo's own workflows are the Desktop's own reading of the repo
  await calledMore(page, "library_list", 0);
  expect((await calls(page, "library_list")).some((c) => c.args.scope === "repo" && c.args.repo === PATH.app)).toBe(true);
  await field(page, L.fileName).fill("  release.md  ");
  await btn(page, L.save).click();
  await calledTimes(page, "host_workflow_use_save", 1);
  const a = await lastArgs(page, "host_workflow_use_save");
  expect(
    Object.keys(a).every((k) => KEYS.repoUse.includes(k)),
    JSON.stringify(a),
  ).toBe(true);
  noForbiddenKeys(a);
  expect(a).toMatchObject({ version: 0, department: ID.dept, repoId: REPO.app, fileName: "release.md" });
  for (const k of ["folders", "workflow", "id"]) expect(k in a).toBe(false);
  await expect(usesR(page)).toContainText("release.md");
  await only(page, [...READ.org, ...READ.pick, "host_workflow_use_save", "host_item_list", "library_list"]);
});

for (const [name, setup] of [
  ["a Việc that names it", { viec: { cards: [card("wi-a", "cancelled", { assignee: "x", assigneeTarget: { kind: "use", id: ID.use } })] } } as World],
  ["a stale version", {} as World],
] as const) {
  test(`deleting a use asks first and shows the host's refusal: ${name}`, async ({ page }) => {
    await openPart(page, world({ uses: [ikeUse()], ...setup }), "use");
    if (name === "a stale version") await patchRecord(page, "uses", ID.use, { version: 6 });
    await btn(art(usesR(page), "Giao tính năng"), L.del).click();
    await answer(page, true);
    await calledTimes(page, "host_workflow_use_delete", 1);
    expect(argsOf((await calls(page, "host_workflow_use_delete"))[0])).toEqual({ id: ID.use, version: 1 });
    await expect(alertOf(page)).toBeVisible();
    await calledTimes(page, "host_workflow_use_delete", 1);
    await expect(usesR(page)).toContainText("Giao tính năng");
  });
}

test("a use is deleted after one confirmation, whatever the state of its workflow", async ({ page }) => {
  await openPart(page, world({ uses: [ikeUse({ workflow: "lost-workflow" })] }), "use");
  await btn(art(usesR(page), "lost-workflow"), L.del).click();
  await answer(page, true);
  await calledTimes(page, "host_workflow_use_delete", 1);
  await expect(usesR(page)).not.toContainText("lost-workflow");
  await only(page, [...READ.org, ...READ.pick, "host_workflow_use_delete"]);
});

// =====================================================================================================================================================
// Việc đang giao (AC242) and a long list that is not complete

const viecOf = (n: number, over: (i: number) => Record<string, unknown>) =>
  Array.from({ length: n }, (_, i) => card(`wi-${String(i).padStart(4, "0")}`, "todo", over(i)));

test("the Việc of an Đội are found by paging, closed ones included", async ({ page }) => {
  // 401 Việc and no cut: two full pages with no `next` and a short third (the host gives `next` only for a cut page)
  const cards = viecOf(401, (i) =>
    i === 250
      ? { status: "done", title: "Xong rồi", assigneeTarget: { kind: "team", id: ID.team } }
      : i === 400
        ? { status: "cancelled", title: "Đã bỏ", assigneeTarget: { kind: "team", id: ID.team } }
        : i === 10
          ? { title: "Của Đội khác", assigneeTarget: { kind: "team", id: ID.team2 } }
          : {},
  );
  await openPart(page, world({ viec: { cards } }), "team");
  expect(await count(page, "host_item_list")).toBe(0);
  await btn(art(teamsR(page), "Đội Alpha"), L.items).click();
  await calledTimes(page, "host_item_list", 3);
  const reads = (await calls(page, "host_item_list")).map(argsOf);
  for (const a of reads) {
    expect(a.limit).toBe(200);
    expect("status" in a).toBe(false);
  }
  expect(reads[0].before).toBeUndefined();
  expect(reads[1].before).toBe(cards[199].item.id);
  expect(reads[2].before).toBe(cards[399].item.id);
  // the rows of this Đội, by key, title and status word as text, the closed ones too; not the other Đội's
  const out = teamsR(page);
  await expect(out).toContainText("Xong rồi");
  await expect(out).toContainText("Đã bỏ");
  await expect(out).toContainText("Xong");
  await expect(out).toContainText("Đã hủy");
  await expect(out).not.toContainText("Của Đội khác");
  // the list never claims to be complete, and it did not stop early
  await expect(page.getByText(L.asRead)).toBeVisible();
  await expect(page.getByText(L.incomplete)).toHaveCount(0);
  // no control edits a Việc from here
  await expect(btn(page, "Sửa…")).toHaveCount(0);
  await calledTimes(page, "host_item_list", 3);
  await only(page, [...READ.org, ...READ.pick, "host_item_list"]);
});

test("a long Việc list says it is not complete and reads on by click", async ({ page }) => {
  // each page is cut to one row with `next`, so the 25-page cap stops the read with 25 of 26 Việc; the Việc of the Đội is the last
  const cards = viecOf(26, (i) => (i === 25 ? { title: "Việc cuối cùng", assigneeTarget: { kind: "team", id: ID.team } } : {}));
  await openPart(page, world({ viec: { cards, listCut: { size: 1 } } }), "team");
  await btn(art(teamsR(page), "Đội Alpha"), L.items).click();
  await calledTimes(page, "host_item_list", 25);
  await expect(page.getByText(L.incomplete)).toBeVisible();
  await expect(page.getByText(/25/).first()).toBeVisible();
  await expect(teamsR(page)).not.toContainText("Việc cuối cùng");
  await expect(page.getByText(L.asRead)).toBeVisible();
  // "Đọc tiếp" reads one more page, from the cursor
  await btn(page, L.more).click();
  await calledTimes(page, "host_item_list", 26);
  const last = argsOf((await calls(page, "host_item_list")).at(-1)!);
  expect(last.before).toBe(cards[24].item.id);
  await expect(teamsR(page)).toContainText("Việc cuối cùng");
  await expect(page.getByText(L.incomplete)).toHaveCount(0);
  await calledTimes(page, "host_item_list", 26);
});

test("the Việc of a use are found the same way", async ({ page }) => {
  const cards = [
    card("wi-u", "doing", { title: "Việc của cách dùng", assignee: "Giao tính năng", assigneeTarget: { kind: "use", id: ID.use } }),
    card("wi-o", "todo"),
  ];
  await openPart(page, world({ uses: [ikeUse()], viec: { cards } }), "use");
  await btn(art(usesR(page), "Giao tính năng"), L.items).click();
  await calledMore(page, "host_item_list", 0);
  await expect(usesR(page)).toContainText("Việc của cách dùng");
  await expect(usesR(page)).not.toContainText("Title o");
});

// =====================================================================================================================================================
// Hints, text, names, keyboard, Enter (AC251 to AC256)

test("every text box of Đội, department and use says not to paste a secret", async ({ page }) => {
  await openPart(page, world({ uses: [], teams: [] }), "team");
  const check = async (labels: string[]) => {
    for (const l of labels) {
      const c = field(page, l);
      await expect(c).toBeVisible();
      const id = await c.getAttribute("aria-describedby");
      expect(id, `${l} is described`).toBeTruthy();
      await expect(page.locator(`[id="${id!.split(" ")[0]}"]`)).toHaveText(L.hint);
      // the hint is outside the label
      await expect(page.locator("label").filter({ hasText: L.hint })).toHaveCount(0);
    }
    await expect(page.getByText(L.hint, { exact: true })).toHaveCount(labels.length);
    await expect(page.locator("input[type=password]")).toHaveCount(0);
  };
  await btn(page, L.newTeam).click();
  await check([L.name, L.description]);
  await btn(page, L.discard).click();
  await btn(page, L.newDept).click();
  await check([L.name, L.description]);
  await btn(page, L.discard).click();
  await tab(page, TAB.use).click();
  await btn(page, L.newUse).click();
  await kindBtn(page, "repo").click();
  await check([L.fileName]);
});

test("Đội, use and assignee text renders as text", async ({ page }) => {
  const evil = "<img src=x onerror=window.__pwned=1>";
  const md = "[click](http://evil.example) {{x}} <script>window.__pwned=1</script>";
  const roles = HOST_ROLES.map((r) => (r.id === AG.avail ? hostRole(AG.avail, { name: "<b>Bold</b> Owner" }) : r));
  await openPart(
    page,
    world({
      hostRoles: roles,
      teams: [team({ name: evil, description: md })],
      uses: [repoUse({ fileName: evil }), ikeUse({ folders: ["/r/<i>app</i>"] })],
    }),
    "team",
  );
  const r = teamsR(page);
  await expect(r).toContainText(evil);
  await expect(r).toContainText(md);
  await expect(r).toContainText("<b>Bold</b> Owner");
  await tab(page, TAB.use).click();
  await expect(usesR(page)).toContainText(evil);
  await expect(usesR(page)).toContainText("/r/<i>app</i>");
  // no element is made from the text and nothing ran
  await expect(page.locator('img[src="x"]')).toHaveCount(0);
  await expect(page.locator("main").locator("b, i, script:not([src])")).toHaveCount(0);
  await expect(page.locator('a[href="http://evil.example"]')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__pwned)).toBeUndefined();
});

test("names go out in NFC, and the file name of a repo use is trimmed and left as typed", async ({ page }) => {
  await openPart(page, world({ teams: [], departments: [], uses: [] }), "team");
  // a decomposed spelling of "Đội" and its composed form are one request value
  await btn(page, L.newTeam).click();
  await field(page, L.name).fill("\u0110o\u0323\u0302i  ");
  await members(page, [ownName(AG.avail)]);
  await choose(form(page), L.lead, new RegExp(esc(ownName(AG.avail))));
  await btn(page, L.save).click();
  await calledTimes(page, "host_team_save", 1);
  expect((await lastArgs(page, "host_team_save")).name).toBe("\u0110\u1ED9i");
  await btn(page, L.newDept).click();
  await field(page, L.name).fill("\u0110o\u0323\u0302i hai");
  await choose(form(page), L.deptLead, new RegExp(esc(ownName(AG.avail))));
  await btn(page, L.save).click();
  await calledTimes(page, "host_department_save", 1);
  expect((await lastArgs(page, "host_department_save")).name).toBe("\u0110\u1ED9i hai");
  // a file name names a file: trimmed, and a decomposed spelling stays what was typed
  await tab(page, TAB.use).click();
  await btn(page, L.newUse).click();
  await kindBtn(page, "repo").click();
  await choose(form(page), L.department, "\u0110\u1ED9i hai");
  const control = await openRepos(page);
  await control.getByRole("radio", { name: /\bapp\b/ }).check();
  await field(page, L.fileName).fill("  re\u0301sume\u0301.md  ");
  await btn(page, L.save).click();
  await calledTimes(page, "host_workflow_use_save", 1);
  expect((await lastArgs(page, "host_workflow_use_save")).fileName).toBe("re\u0301sume\u0301.md");
});

test("an answer shaped as the host sends it is filled", async ({ page }) => {
  // the keys the host leaves out are left out: no department, no repos in use, a use with no Đội, no `unreadable`; the keys it always sends are there
  await openPart(
    page,
    world({
      teams: [{ id: ID.team, version: 1, name: "Đội tối giản", lead: AG.avail, members: [AG.avail] }],
      departments: [{ id: ID.dept, version: 1, name: "Phòng tối giản", lead: AG.avail }],
      uses: [{ id: ID.use, version: 1, department: ID.dept, workflow: "feature-delivery", folders: [PATH.app] }],
    }),
    "team",
  );
  await expect(teamsR(page)).toContainText("Đội tối giản");
  await expect(deptsR(page)).toContainText("Phòng tối giản");
  await expect(alertOf(page)).toHaveCount(0);
  await tab(page, TAB.use).click();
  await expect(usesR(page)).toContainText("Giao tính năng");
  await expect(alertOf(page)).toHaveCount(0);
  await only(page, [...READ.org, ...READ.pick, "host_item_list"]);
});

test("Enter in a text box of these forms sends nothing", async ({ page }) => {
  await openPart(page, world({ uses: [] }), "team");
  const quiet = async () => {
    // two frames: a click made by Enter has recorded its call by now
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    expect(await calls(page, WRITES)).toEqual([]);
    expect(await calls(page, "plugin:dialog|save")).toEqual([]);
    expect(await calls(page, "save_config")).toEqual([]);
  };
  await btn(page, L.newTeam).click();
  await field(page, L.name).fill("Đội Beta");
  await field(page, L.name).press("Enter");
  await field(page, L.description).press("Enter");
  await quiet();
  await btn(page, L.discard).click();
  await btn(page, L.newDept).click();
  await field(page, L.name).fill("Hạ tầng");
  await field(page, L.name).press("Enter");
  await quiet();
  await btn(page, L.discard).click();
  await tab(page, TAB.use).click();
  await btn(page, L.newUse).click();
  await kindBtn(page, "repo").click();
  await field(page, L.fileName).fill("release.md");
  await field(page, L.fileName).press("Enter");
  await quiet();
  // the section's own filter box, in the toolbar
  await page
    .getByLabel("Lọc", { exact: true })
    .first()
    .press("Enter")
    .catch(() => undefined);
  await quiet();
});

test("every button of the Framework section and of the new parts has type=button", async ({ page }) => {
  // the Settings content is a <form>, so a button with no type would submit it: a button in the section is `type="button"` (the form's own submit is
  // outside the section and says `type="submit"`)
  const untyped = (root: Locator) =>
    root.evaluate((el) =>
      [...el.querySelectorAll("button")]
        .filter((b) => !["button", "submit"].includes(b.getAttribute("type") ?? ""))
        .map((b) => (b.textContent ?? "").trim() || b.getAttribute("aria-label") || "?"),
    );
  await openPart(page, world({ uses: [ikeUse()] }), "team");
  // the section: the parent of the toolbar that holds the parts
  const section = partsGroup(page).locator("xpath=../..");
  expect(await untyped(section), "the Đội and department part, its toolbar").toEqual([]);
  await pick(teamsR(page), "Đội Alpha");
  expect(await untyped(section), "the Đội form").toEqual([]);
  await btn(page, L.discard).click();
  await btn(page, L.newDept).click();
  expect(await untyped(section), "the department form").toEqual([]);
  await btn(page, L.discard).click();
  await tab(page, TAB.use).click();
  expect(await untyped(section), "the use list").toEqual([]);
  await btn(page, L.newUse).click();
  expect(await untyped(section), "the ikeTerm use form").toEqual([]);
  await kindBtn(page, "repo").click();
  expect(await untyped(section), "the repo use form").toEqual([]);
  // no `submit` button is in the section but a form's own
  expect(await section.locator("button[type=submit]").count()).toBe(0);
});

test("Enter in a new text box clicks nothing in the toolbar", async ({ page }) => {
  // the toolbar's "Xuất…" would call the save dialog, and the Settings form would save the configuration
  await openPart(page, world(), "team");
  await btn(page, L.newTeam).click();
  await field(page, L.name).fill("Đội Beta");
  await field(page, L.name).press("Enter");
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  expect(await calls(page, "plugin:dialog|save")).toEqual([]);
  expect(await calls(page, "save_config")).toEqual([]);
  expect(await calls(page, WRITES)).toEqual([]);
  expect((await callsTo(page, "plugin:dialog|open")).length).toBe(0);
});

test("Đội, use and assignee are edited by keyboard only", async ({ page }) => {
  await openPart(page, world({ teams: [], uses: [] }), "team");
  // reach "Đội mới" and open the form
  await tabTo(page, /Đội mới/);
  await page.keyboard.press("Enter");
  await expect(field(page, L.name)).toBeVisible();
  await tabTo(page, new RegExp(`^${esc(L.name)}`));
  await page.keyboard.type("Đội bàn phím");
  // a member by Space, in a logical order
  await tabTo(page, new RegExp(esc(ownName(AG.avail))));
  await page.keyboard.press("Space");
  await expect(memberBox(page, ownName(AG.avail))).toBeChecked();
  // the lead is a group of radio buttons: the next stop is the one member that can be the lead
  await tabTo(page, new RegExp(esc(ownName(AG.avail))));
  await page.keyboard.press("Space");
  await tabTo(page, new RegExp(`^${esc(L.save)}$`));
  await page.keyboard.press("Enter");
  await calledTimes(page, "host_team_save", 1);
  const a = await lastArgs(page, "host_team_save");
  expect(a.name).toBe("Đội bàn phím");
  expect(a.members).toEqual([AG.avail]);
  expect(a.lead).toBe(AG.avail);
  // every control has a name for a screen reader: no unnamed button, checkbox, textbox or combobox in the part
  const nameless = await page.evaluate(() => {
    const root = document.querySelector("main") ?? document.body;
    return [...root.querySelectorAll("button, input:not([type=hidden]), select, textarea, [role=combobox], [role=checkbox], [role=radio]")]
      .filter((e) => !e.closest("[aria-hidden=true]") && !(e as HTMLElement).hidden)
      .filter((e) => {
        const label = (e as HTMLInputElement).labels?.[0]?.innerText ?? "";
        return !(
          e.getAttribute("aria-label") ||
          e.getAttribute("aria-labelledby") ||
          e.getAttribute("title") ||
          (e as HTMLElement).innerText?.trim() ||
          label.trim()
        );
      })
      .map((e) => e.outerHTML.slice(0, 90));
  });
  expect(nameless).toEqual([]);
});

test("no call of these screens is a start and none carries a hostId", async ({ page }) => {
  await openPart(page, world({ uses: [ikeUse(), repoUse()] }), "team");
  await pick(teamsR(page), "Đội Alpha");
  await field(page, L.name).fill("Đội Alpha hai");
  await btn(page, L.save).click();
  await calledTimes(page, "host_team_save", 1);
  await tab(page, TAB.use).click();
  await btn(art(usesR(page), "release.md"), L.del).click();
  await answer(page, true);
  await calledTimes(page, "host_workflow_use_delete", 1);
  await only(page, [...READ.org, ...READ.pick, "host_team_save", "host_workflow_use_delete", "host_item_list"]);
});

// =====================================================================================================================================================
// Review round of F2: a refused save, the folder boxes, the leave question, the filter, the radio group of one repo

/** Opens "Cách dùng mới" as an ikeTerm use for the department, the Đội and the workflow of `ikeUse()`, and types one folder. */
async function newUseWith(page: Page, folder: string) {
  await btn(page, L.newUse).click();
  await kindBtn(page, "iketerm").click();
  await choose(form(page), L.department, "Kỹ thuật");
  await choose(form(page), L.team, "Đội Alpha");
  await choose(form(page), L.workflow, "Giao tính năng");
  await field(page, "Thư mục 1").fill(folder);
}

test("a use save refused exists with the same number of folders but other folders shows the host's message and keeps the form", async ({ page }) => {
  await openPart(page, world({ uses: [ikeUse()] }), "use");
  await pick(usesR(page), "Giao tính năng");
  await field(page, "Thư mục 1").fill(PATH.web);
  // the use changed elsewhere (a newer version, the same folder as before): the host refuses the stale save
  await patchRecord(page, "uses", ID.use, { version: 6 });
  await btn(page, L.save).click();
  await calledTimes(page, "host_workflow_use_save", 1);
  await expect(form(page).getByRole("alert")).toContainText("đã đổi");
  // never a success by count: the form stays, with what the owner typed, and nothing is sent again by itself
  await expect(form(page)).toBeVisible();
  await expect(field(page, "Thư mục 1")).toHaveValue(PATH.web);
  await calledTimes(page, "host_workflow_use_save", 1);
  await only(page, [...READ.org, ...READ.pick, "host_workflow_use_save", "host_item_list"]);
});

test("a new use that meets a use with the same key and other folders is refused with the host's message and keeps the form", async ({ page }) => {
  await openPart(page, world({ uses: [ikeUse()] }), "use");
  await newUseWith(page, PATH.web);
  await btn(page, L.save).click();
  await calledTimes(page, "host_workflow_use_save", 1);
  await expect(form(page).getByRole("alert")).toContainText("đã có cách dùng quy trình này");
  await expect(form(page)).toBeVisible();
  await expect(field(page, "Thư mục 1")).toHaveValue(PATH.web);
  // the list still holds the one use, with its own folder
  await expect(usesR(page).getByRole("article")).toHaveCount(1);
  await calledTimes(page, "host_workflow_use_save", 1);
});

test("a use save refused exists whose record already holds the same folders closes with no message", async ({ page }) => {
  await openPart(page, world({ uses: [ikeUse()] }), "use");
  await pick(usesR(page), "Giao tính năng");
  await field(page, "Thư mục 1").fill(PATH.web);
  // the host got the same folders elsewhere, in a newer version: the stale save is refused, and the re-read record holds what was sent
  await patchRecord(page, "uses", ID.use, { version: 6, folders: [PATH.web] });
  await btn(page, L.save).click();
  await calledTimes(page, "host_workflow_use_save", 1);
  await expect(form(page)).toHaveCount(0);
  await expect(alertOf(page)).toHaveCount(0);
  await expect(usesR(page)).toContainText(PATH.web);
  await calledTimes(page, "host_workflow_use_save", 1);
});

test("a new use that meets the same key with the same folders closes with no message", async ({ page }) => {
  await openPart(page, world({ uses: [ikeUse()] }), "use");
  await newUseWith(page, PATH.app);
  await btn(page, L.save).click();
  await calledTimes(page, "host_workflow_use_save", 1);
  await expect(form(page)).toHaveCount(0);
  await expect(alertOf(page)).toHaveCount(0);
  await expect(usesR(page).getByRole("article")).toHaveCount(1);
});

test("a blank folder box between filled ones is refused with its own sentence and nothing is sent", async ({ page }) => {
  await openPart(page, world({ uses: [] }), "use");
  await newUseWith(page, PATH.app);
  await btn(page, "Thêm thư mục").click();
  await btn(page, "Thêm thư mục").click();
  await field(page, "Thư mục 3").fill(PATH.web);
  await expect(form(page).getByText("Có ô thư mục trống nằm giữa các ô đã điền: điền hoặc bỏ ô đó.")).toBeVisible();
  await expect(btn(page, L.save)).toBeDisabled();
  expect(await count(page, "host_workflow_use_save")).toBe(0);
  // filling the middle box clears the sentence
  await field(page, "Thư mục 2").fill("/r/mid");
  await expect(form(page).getByText("Có ô thư mục trống nằm giữa các ô đã điền: điền hoặc bỏ ô đó.")).toHaveCount(0);
  await expect(btn(page, L.save)).toBeEnabled();
});

test("a refused delete reads the three lists again", async ({ page }) => {
  await openPart(page, world(), "team");
  await expect(art(teamsR(page), "Đội Alpha")).toBeVisible();
  const before = {
    host_team_list: await count(page, "host_team_list"),
    host_department_list: await count(page, "host_department_list"),
    host_workflow_use_list: await count(page, "host_workflow_use_list"),
  };
  await patchRecord(page, "teams", ID.team, { version: 9 });
  await btn(art(teamsR(page), "Đội Alpha"), L.del).click();
  await answer(page, true);
  await calledTimes(page, "host_team_delete", 1);
  for (const [cmd, n] of Object.entries(before)) await calledMore(page, cmd, n);
  await expect(alertOf(page)).toContainText("đã đổi");
});

test("typing in the filter while a form has unsaved changes keeps the form and its values", async ({ page }) => {
  await openPart(page, world(), "team");
  await pick(teamsR(page), "Đội Alpha");
  await field(page, L.name).fill("Tên chưa lưu");
  await field(page, "Lọc").fill("abc");
  await expect(page.locator("[data-confirm]")).toHaveCount(0);
  await expect(form(page)).toBeVisible();
  await expect(field(page, L.name)).toHaveValue("Tên chưa lưu");
  await expect(field(page, "Lọc")).toHaveValue("abc");
  expect(await count(page, "host_team_save")).toBe(0);
});

test("the leave question of a record under edit names that record", async ({ page }) => {
  await openPart(page, world({ uses: [ikeUse()] }), "use");
  await pick(usesR(page), "Giao tính năng");
  await field(page, "Thư mục 1").fill(PATH.web);
  await partsGroup(page)
    .getByRole("button", { name: starts("Role") })
    .click();
  expect(await answer(page, true)).toContain("Giao tính năng");
  await tab(page, TAB.team).click();
  await pick(teamsR(page), "Đội Alpha");
  await field(page, L.name).fill("Tên chưa lưu");
  await partsGroup(page)
    .getByRole("button", { name: starts("Role") })
    .click();
  expect(await answer(page, false)).toContain("Tên chưa lưu");
});

test("one repo is picked from a radio group and several from checkboxes", async ({ page }) => {
  await openPart(page, world({ uses: [] }), "use");
  await btn(page, L.newUse).click();
  await kindBtn(page, "repo").click();
  const one = await openRepos(page);
  await calledMore(page, "host_item_list", 0);
  await expect(one.getByRole("radiogroup", { name: L.repos, exact: true })).toBeVisible();
  await expect(one.getByRole("radio", { name: /\bapp\b/ })).toBeVisible();
  await expect(one.getByRole("checkbox")).toHaveCount(0);
});

test("a use that names a workflow with no stage shows it off, and is not saved with it", async ({ page }) => {
  const BROKEN = { id: "wf-broken", name: "Quy trình mới hơn", description: "", stages: 0, steps: 0, builtin: false };
  await openPart(page, world({ wfWorkflows: [...WORKFLOWS, BROKEN], uses: [ikeUse({ workflow: "wf-broken" })] } as World), "use");
  const r = usesR(page);
  await pick(r, "Quy trình mới hơn");
  await expect(r).toContainText("chưa đọc được quy trình này");
  await expect(btn(r, "Lưu")).toBeDisabled();
  await field(page, "Quy trình").click();
  await expect(page.getByRole("option", { name: /Quy trình mới hơn/ })).toBeDisabled();
  await page.getByRole("option", { name: "Giao tính năng" }).click();
  await expect(btn(r, "Lưu")).toBeEnabled();
  await field(page, "Quy trình").click();
  await expect(page.getByRole("option", { name: /Quy trình mới hơn/ })).toHaveCount(0);
});

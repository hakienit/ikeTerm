import { expect, test, type Locator, type Page } from "@playwright/test";
import { emit, setFake, setViec } from "./mock";
import {
  AG,
  ID,
  READ,
  REPO,
  STATE_WORD,
  WRITES,
  argsOf,
  calledMore,
  calledTimes,
  calls,
  card,
  count,
  esc,
  hostRole,
  HOST_ROLES,
  ikeUse,
  lastArgs,
  only,
  openViec,
  ownName,
  patchAgent,
  repoUse,
  tabTo,
  world,
  type World,
  WORKFLOWS,
} from "./org";

// V2-7 (IKE-347), docs/v2-agent-definitions-spec.md 23.5 (AC243 to AC250, AC253, AC255, AC256) and 24.4: the typed assignee of a Việc. The dialog of a Việc
// shows a picker in place of the text box "Người làm" when the host has agents, Đội and uses; the detail shows what the host says now of the typed value.
// Written from the criteria and the contract of 24.4, not from the screens' code: the field labels and the shape of the picker's entries that the spec does
// not fix are in the helpers below, one edit when F2 names them differently. Each test checks its recorded calls against its own allowlist (`only`, 24.1
// decision 12). A test that waits for a call waits with `expect.poll` and a deadline; "nothing is sent again" is read after a signal that comes later.

test.use({ timezoneId: "UTC" });

const L = {
  group: "Người nhận",
  none: "Không giao",
  person: "Người",
  agent: "Agent",
  team: "Đội",
  use: "Cách dùng quy trình",
  box: "Người làm",
  title: "Tiêu đề",
  save: "Lưu",
  notReady: "chưa Sẵn sàng",
  noDef: "chưa có định nghĩa",
  gone: "quy trình đã mất",
  missing: "không còn trên host",
  unreadable: "không đọc được",
  sameName: "Tên này trùng tên của mục đang giao; nhập tên khác để đổi sang người.",
  emptyBox: "Nhập tên người, hoặc chọn Không giao.",
  typedOff: "host này chưa có người nhận có kiểu; dừng các terminal rồi mở lại ikeTerm để chạy host mới",
};
const KIND = { none: L.none, person: L.person, agent: L.agent, team: L.team, use: L.use };

// ---- the page
const view = (page: Page) => page.getByTestId("viec-view");
const trigger = (page: Page, key: string) => page.getByRole("button", { name: `Thao tác của ${key}`, exact: true });
async function menu(page: Page, key: string, item: string) {
  await trigger(page, key).click();
  await page.getByRole("menuitem", { name: item }).click();
}
async function newDialog(page: Page) {
  await view(page).getByRole("button", { name: "Việc mới…", exact: true }).click();
  const d = page.getByRole("dialog");
  await expect(d).toBeVisible();
  return d;
}
async function editDialog(page: Page, key = "VIEC-A") {
  await menu(page, key, "Sửa…");
  const d = page.getByRole("dialog");
  await expect(d).toBeVisible();
  return d;
}
async function detailOf(page: Page, key = "VIEC-A") {
  await menu(page, key, "Mở chi tiết");
  const d = page.getByTestId("viec-detail");
  await expect(d).toBeVisible();
  return d;
}
const group = (d: Locator) => d.getByRole("group", { name: L.group, exact: true });
/** A kind of the picker: a radio or a button of the group "Người nhận". */
const kind = (d: Locator, name: string) =>
  group(d)
    .getByRole("radio", { name, exact: true })
    .or(group(d).getByRole("button", { name, exact: true }))
    .first();
const pickKind = async (d: Locator, name: string) => {
  const k = kind(d, name);
  if ((await k.getAttribute("role")) === "radio") await k.check();
  else await k.click();
};
/** An entry under a kind: a radio card (a label) named by the agent, the Đội or the use, with the radio inside it. */
const card_ = (d: Locator, name: string | RegExp) => d.locator("label[data-slot='radio-card']").filter({ hasText: name }).first();
const entry = (d: Locator, name: string | RegExp) => card_(d, name).getByRole("radio");
const pickEntry = (d: Locator, name: string | RegExp) => entry(d, name).check();
const box = (d: Locator) => d.getByRole("textbox", { name: /^Người làm/ });
const save = (d: Locator) => d.getByRole("button", { name: L.save, exact: true });
const agentName = (id: string) => new RegExp(esc(ownName(id)));
const cards = (over: Record<string, unknown>[] = [{}]) => over.map((o, i) => card(`wi-${"abcdefgh"[i]}`, (o.status as string) ?? "todo", o));
const withCards = (c: ReturnType<typeof card>[], over: World = {}) => world({ viec: { cards: c }, ...over });
const TYPED = { assignee: ownName(AG.avail), assigneeTarget: { kind: "agent", id: AG.avail } };
const ALLOW = [...READ.org, ...READ.pick, "host_item_create", "host_item_edit", "host_item_get"];

// =====================================================================================================================================================
// The picker is offered only when the host has the three lists (AC243)

test("the assignee is a picker when the host has agents, Đội and uses", async ({ page }) => {
  await openViec(page, withCards(cards()));
  const d = await newDialog(page);
  await expect(group(d)).toBeVisible();
  for (const k of Object.values(KIND)) await expect(kind(d, k)).toBeVisible();
  // the four kinds and "Không giao", and no department
  await expect(group(d).getByRole("radio").or(group(d).getByRole("button"))).toHaveCount(5);
  await only(page, ALLOW);
});

for (const [name, patch] of [
  ["no agent definitions", { agentDefs: undefined }],
  ["no Đội", { teams: undefined, departments: undefined }],
  ["no uses", { uses: undefined }],
  ["a refused agent list", { agentDefs: undefined, agentDefsError: { code: "internal", message: "boom" } }],
] as const) {
  test(`the assignee is a text box until the host has agents, Đội and uses: ${name}`, async ({ page }) => {
    await openViec(page, withCards(cards(), patch as World));
    const d = await newDialog(page);
    // today's text box with its label, and no message
    await expect(box(d)).toBeVisible();
    await expect(group(d)).toHaveCount(0);
    await expect(d.getByRole("alert")).toHaveCount(0);
    await box(d).fill("ana");
    await d.getByLabel(L.title, { exact: true }).fill("Một Việc");
    await save(d).click();
    await calledTimes(page, "host_item_create", 1);
    expect(argsOf((await calls(page, "host_item_create"))[0])).toMatchObject({ title: "Một Việc", assignee: "ana" });
    expect("assigneeTarget" in argsOf((await calls(page, "host_item_create"))[0])).toBe(false);
  });
}

test("the assignee is a text box while the lists are being read, and the picker arrives on the text the owner typed", async ({ page }) => {
  await openViec(page, withCards(cards(), { agentDefsDelayMs: 2500 }));
  const d = await newDialog(page);
  await expect(box(d)).toBeVisible();
  await expect(group(d)).toHaveCount(0);
  await box(d).fill("Anh Ba");
  // the picker arrives on Người with the text kept; it never replaces a typed value
  await expect(group(d)).toBeVisible({ timeout: 15_000 });
  await expect(box(d)).toHaveValue("Anh Ba");

  await d.getByLabel(L.title, { exact: true }).fill("Một Việc");
  await save(d).click();
  await calledTimes(page, "host_item_create", 1);
  const a = argsOf((await calls(page, "host_item_create"))[0]);
  expect(a.assignee).toBe("Anh Ba");
  expect("assigneeTarget" in a).toBe(false);
});

test("the picker of a typed Việc arrives on its stored target when the owner typed nothing", async ({ page }) => {
  await openViec(page, withCards(cards([TYPED]), { agentDefsDelayMs: 2500 }));
  const d = await editDialog(page);
  await expect(group(d)).toBeVisible({ timeout: 15_000 });
  await expect(entry(d, agentName(AG.avail))).toBeChecked();
  // untouched: an edit of the title keeps both values and sends no assignee key (AC163)
  await d.getByLabel(L.title, { exact: true }).fill("Tiêu đề mới");
  await save(d).click();
  await calledTimes(page, "host_item_edit", 1);
  expect(argsOf((await calls(page, "host_item_edit"))[0])).toEqual({ id: "wi-a", title: "Tiêu đề mới" });
});

// =====================================================================================================================================================
// The picker says what can be taken (AC244)

test("the picker marks what cannot be taken", async ({ page }) => {
  const uses = [
    ikeUse(),
    ikeUse({ id: ID.use3, workflow: "lost-workflow", folders: ["/r/web"], team: undefined }),
    repoUse(),
    ikeUse({ id: "wu-00000000b00a", workflow: "bug-fix", folders: ["/r/web"], team: undefined }),
  ];
  await openViec(page, withCards(cards(), { uses, orgUnreadable: { uses: [{ id: "wu-00000000b00a", version: 1 }] } }));
  const d = await newDialog(page);
  // Agent: only `available` ones can be chosen; the others are listed disabled with their word; a Role with no definition is disabled
  await pickKind(d, L.agent);
  for (const id of [AG.avail, AG.avail2]) await expect(entry(d, agentName(id))).toBeEnabled();
  for (const [id, word] of [
    [AG.paused, STATE_WORD.paused],
    [AG.draft, STATE_WORD.draft],
    [AG.configured, STATE_WORD.configured],
    [AG.terminated, STATE_WORD.terminated],
    [AG.mystery, STATE_WORD.unreadable],
  ] as const) {
    const e = entry(d, agentName(id));
    await expect(e).toBeDisabled();
    await expect(card_(d, agentName(id))).toContainText(word);
    await expect(card_(d, agentName(id))).toContainText(L.notReady);
  }
  const bare = entry(d, agentName(AG.norecord));
  await expect(bare).toBeDisabled();
  await expect(card_(d, agentName(AG.norecord))).toContainText(L.noDef);
  // Đội: any Đội can be chosen, with its lead's name and state in a line under it
  await pickKind(d, L.team);
  await expect(entry(d, "Đội Alpha")).toBeEnabled();
  await expect(d).toContainText(ownName(AG.avail));
  await expect(d).toContainText(STATE_WORD.available);
  // the use: a repo use and an ikeTerm use with its workflow are enabled, one whose workflow is gone is disabled, an unreadable one is absent
  await pickKind(d, L.use);
  await expect(entry(d, "Giao tính năng")).toBeEnabled();
  await expect(entry(d, "release.md")).toBeEnabled();
  const lost = entry(d, "lost-workflow");
  await expect(lost).toBeDisabled();
  await expect(card_(d, "lost-workflow")).toContainText(L.gone);
  await expect(d.getByText("Sửa lỗi")).toHaveCount(0);
  // a department is never offered
  await expect(d.getByText("Kỹ thuật", { exact: true })).toHaveCount(0);
  await only(page, ALLOW);
});

test("a use whose workflow is listed with no stage cannot be taken", async ({ page }) => {
  const BROKEN = { id: "wf-broken", name: "Quy trình mới hơn", description: "", stages: 0, steps: 0, builtin: false };
  await openViec(page, withCards(cards(), { wfWorkflows: [...WORKFLOWS, BROKEN], uses: [ikeUse({ workflow: "wf-broken" })] } as World));
  const d = await newDialog(page);
  await pickKind(d, L.use);
  await expect(entry(d, "Quy trình mới hơn")).toBeDisabled();
  await expect(card_(d, "Quy trình mới hơn")).toContainText("chưa đọc được quy trình");
});

// =====================================================================================================================================================
// One writer (AC245)

for (const [name, kindName, pickName, target] of [
  ["an agent", L.agent, agentName(AG.avail), { kind: "agent", id: AG.avail }],
  ["an Đội", L.team, "Đội Alpha", { kind: "team", id: ID.team }],
  ["a use", L.use, "Giao tính năng", { kind: "use", id: ID.use }],
] as const) {
  test(`a Việc is created with ${name} as one writer`, async ({ page }) => {
    await openViec(page, withCards(cards(), { uses: [ikeUse()] }));
    const d = await newDialog(page);
    await d.getByLabel(L.title, { exact: true }).fill("Việc có kiểu");
    await pickKind(d, kindName);
    await pickEntry(d, pickName);
    await save(d).click();
    await calledTimes(page, "host_item_create", 1);
    const a = argsOf((await calls(page, "host_item_create"))[0]);
    // the typed choice goes as `assigneeTarget` and never with the text or a clear
    expect(a.assigneeTarget).toEqual(target);
    expect("assignee" in a).toBe(false);
    expect("clear" in a).toBe(false);
    expect(
      Object.keys(a).every((k) => ["title", "type", "status", "assigneeTarget"].includes(k)),
      JSON.stringify(a),
    ).toBe(true);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await only(page, ALLOW);
  });
}

test("a Việc created with none or an untouched picker sends no assignee key", async ({ page }) => {
  await openViec(page, withCards(cards()));
  let d = await newDialog(page);
  await d.getByLabel(L.title, { exact: true }).fill("Chưa chạm");
  await save(d).click();
  await calledTimes(page, "host_item_create", 1);
  d = await newDialog(page);
  await d.getByLabel(L.title, { exact: true }).fill("Không giao");
  await pickKind(d, L.none);
  await save(d).click();
  await calledTimes(page, "host_item_create", 2);
  for (const c of await calls(page, "host_item_create")) {
    const a = argsOf(c);
    for (const k of ["assignee", "assigneeTarget", "clear"]) expect(k in a, `${k} in ${JSON.stringify(a)}`).toBe(false);
  }
});

test("an empty Người box is an error and Save is off", async ({ page }) => {
  await openViec(page, withCards(cards()));
  const d = await newDialog(page);
  await d.getByLabel(L.title, { exact: true }).fill("Một Việc");
  await pickKind(d, L.person);
  await expect(box(d)).toHaveValue("");
  await expect(save(d)).toBeDisabled();
  await expect(d.getByText(L.emptyBox)).toBeVisible();
  await box(d).fill("ana");
  await expect(save(d)).toBeEnabled();
});

for (const [name, from, run, sent] of [
  [
    "from none to an agent",
    {},
    async (d: Locator) => {
      await pickKind(d, L.agent);
      await pickEntry(d, agentName(AG.avail));
    },
    { assigneeTarget: { kind: "agent", id: AG.avail } },
  ],
  [
    "from a kind to another",
    TYPED,
    async (d: Locator) => {
      await pickKind(d, L.team);
      await pickEntry(d, "Đội Alpha");
    },
    { assigneeTarget: { kind: "team", id: ID.team } },
  ],
  [
    "from a person to a kind",
    { assignee: "ana" },
    async (d: Locator) => {
      await pickKind(d, L.agent);
      await pickEntry(d, agentName(AG.avail2));
    },
    { assigneeTarget: { kind: "agent", id: AG.avail2 } },
  ],
  [
    "from a kind to a person's text",
    TYPED,
    async (d: Locator) => {
      await pickKind(d, L.person);
      // the box starts empty, never filled with the stored name
      await expect(box(d)).toHaveValue("");
      await box(d).fill("ana");
    },
    { assignee: "ana" },
  ],
  [
    "from a kind to none",
    TYPED,
    async (d: Locator) => {
      await pickKind(d, L.none);
    },
    { clear: ["assignee"] },
  ],
  [
    "from a kind that holds a typed value and no text to none",
    { assignee: null, assigneeTarget: { kind: "agent", id: AG.avail } },
    async (d: Locator) => {
      await pickKind(d, L.none);
    },
    { clear: ["assignee"] },
  ],
  [
    "from a person to none",
    { assignee: "ana" },
    async (d: Locator) => {
      await pickKind(d, L.none);
    },
    { clear: ["assignee"] },
  ],
] as const) {
  test(`an edit sends one writer: ${name}`, async ({ page }) => {
    await openViec(page, withCards(cards([from as Record<string, unknown>])));
    const d = await editDialog(page);
    await run(d);
    await save(d).click();
    await calledTimes(page, "host_item_edit", 1);
    const a = argsOf((await calls(page, "host_item_edit"))[0]);
    expect(a).toEqual({ id: "wi-a", ...sent });
    await only(page, ALLOW);
  });
}

test("a typed Việc whose title changes keeps its typed value and sends no assignee key", async ({ page }) => {
  await openViec(page, withCards(cards([TYPED])));
  const d = await editDialog(page);
  await d.getByLabel(L.title, { exact: true }).fill("Tiêu đề mới");
  await save(d).click();
  await calledTimes(page, "host_item_edit", 1);
  expect(argsOf((await calls(page, "host_item_edit"))[0])).toEqual({ id: "wi-a", title: "Tiêu đề mới" });
});

test("a person's text equal to the stored name of a typed Việc is not sent", async ({ page }) => {
  // the host keeps the typed value when the text equals the stored text, so the save would change nothing and look like a success (D102)
  await openViec(page, withCards(cards([TYPED])));
  const d = await editDialog(page);
  await pickKind(d, L.person);
  await expect(box(d)).toHaveValue("");
  await box(d).fill(`  ${ownName(AG.avail)}  `);
  await expect(save(d)).toBeDisabled();
  await expect(d.getByText(L.sameName)).toBeVisible();
  // another name is sent
  await box(d).fill("ana");
  await expect(d.getByText(L.sameName)).toHaveCount(0);
  await expect(save(d)).toBeEnabled();
  expect(await count(page, "host_item_edit")).toBe(0);
});

// =====================================================================================================================================================
// A refusal is the host's words (AC246)

test("a refused assignee shows the host's words and reads the lists again", async ({ page }) => {
  await openViec(page, withCards(cards()));
  const d = await newDialog(page);
  await d.getByLabel(L.title, { exact: true }).fill("Việc bị từ chối");
  await pickKind(d, L.agent);
  await pickEntry(d, agentName(AG.avail));
  // the agent is paused while the dialog is open: the host refuses
  await patchAgent(page, AG.avail, { state: "paused" });
  const before = await count(page, "host_agent_def_list");
  await save(d).click();
  const message = "agent chưa Sẵn sàng; hãy chọn agent khác";
  await expect(d.getByText(message)).toHaveCount(1);
  await expect(d.getByRole("alert")).toContainText(message);
  // the dialog keeps what the owner typed, the lists are read again and the picker shows the new state
  await expect(d.getByLabel(L.title, { exact: true })).toHaveValue("Việc bị từ chối");
  await calledMore(page, "host_agent_def_list", before);
  await expect(entry(d, agentName(AG.avail))).toBeDisabled();
  // nothing is sent again by itself
  await calledTimes(page, "host_item_create", 1);
});

// =====================================================================================================================================================
// A host without `item_assignee` (AC247)

test("a host without typed assignees falls back to the text box and the board stays", async ({ page }) => {
  await openViec(page, withCards(cards([{ assignee: "ana" }]), { itemAssignee: true, viec: { cards: cards([{ assignee: "ana" }]), typedOff: true } }));
  const d = await newDialog(page);
  await d.getByLabel(L.title, { exact: true }).fill("Việc mới");
  await pickKind(d, L.agent);
  await pickEntry(d, agentName(AG.avail));
  await save(d).click();
  // the one line of the host's own words; the dialog returns to the single text box, with everything else kept
  await expect(d.getByText(L.typedOff)).toBeVisible();
  await expect(group(d)).toHaveCount(0);
  await expect(box(d)).toBeVisible();
  await expect(box(d)).toHaveValue("");
  await expect(d.getByLabel(L.title, { exact: true })).toHaveValue("Việc mới");
  // sent once, and nothing again by itself
  await calledTimes(page, "host_item_create", 1);
  expect("assigneeTarget" in argsOf((await calls(page, "host_item_create"))[0])).toBe(true);
  // the Việc board and every other Việc call keep working: the answer did not move the caps to `none`
  const boards = await count(page, "host_item_board");
  await calledMore(page, "host_item_board", boards);
  await expect(page.getByTestId("viec-not-ready")).toHaveCount(0);
  // a Save with the text box sends the text, which the host takes
  await box(d).fill("ana");
  await save(d).click();
  await calledTimes(page, "host_item_create", 2);
  expect(argsOf((await calls(page, "host_item_create"))[1])).toMatchObject({ title: "Việc mới", assignee: "ana" });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(view(page).getByRole("button", { name: "Việc mới…", exact: true })).toBeEnabled();
  // the picker stays off until the host is read again
  const again = await newDialog(page);
  await expect(box(again)).toBeVisible();
  await expect(group(again)).toHaveCount(0);
  await only(page, ALLOW);
});

test("after a refused typed edit the text box holds the stored name and a Save sends no clear", async ({ page }) => {
  await openViec(page, withCards(cards([{ assignee: "ana" }]), { itemAssignee: true, viec: { cards: cards([{ assignee: "ana" }]), typedOff: true } }));
  const d = await editDialog(page);
  await pickKind(d, L.agent);
  await pickEntry(d, agentName(AG.avail));
  await save(d).click();
  await expect(d.getByText(L.typedOff)).toBeVisible();
  // an empty box would make the next Save send `clear` and remove the stored name
  await expect(box(d)).toHaveValue("ana");
  await calledTimes(page, "host_item_edit", 1);
  await d.getByLabel(L.title, { exact: true }).fill("Tiêu đề mới");
  await save(d).click();
  await calledTimes(page, "host_item_edit", 2);
  expect(argsOf((await calls(page, "host_item_edit"))[1])).toEqual({ id: "wi-a", title: "Tiêu đề mới" });
});

test("the picker comes back after the host returns", async ({ page }) => {
  test.setTimeout(120_000);
  await openViec(page, withCards(cards(), { itemAssignee: true, viec: { cards: cards(), typedOff: true } }));
  let d = await newDialog(page);
  await d.getByLabel(L.title, { exact: true }).fill("Việc mới");
  await pickKind(d, L.agent);
  await pickEntry(d, agentName(AG.avail));
  await save(d).click();
  await expect(d.getByText(L.typedOff)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // the host goes away and comes back (a new host binary now has the cap)
  await setViec(page, { typedOff: false, down: "no_host" });
  await expect(page.getByTestId("viec-not-ready")).toBeVisible({ timeout: 25_000 });
  await setViec(page, { down: null as never });
  await expect(page.getByTestId("viec-not-ready")).toHaveCount(0, { timeout: 25_000 });
  d = await newDialog(page);
  await expect(group(d)).toBeVisible();
});

test("the picker comes back when the generation changes", async ({ page }) => {
  test.setTimeout(90_000);
  await openViec(page, withCards(cards(), { itemAssignee: true, viec: { cards: cards(), typedOff: true } }));
  let d = await newDialog(page);
  await d.getByLabel(L.title, { exact: true }).fill("Việc mới");
  await pickKind(d, L.agent);
  await pickEntry(d, agentName(AG.avail));
  await save(d).click();
  await expect(d.getByText(L.typedOff)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // the lost-host banner recovers the host: a new generation of the Việc caps (and maybe a new host binary)
  await setViec(page, { typedOff: false });
  const recovered = await count(page, "host_recover");
  await emit(page, "host-lost");
  await calledMore(page, "host_recover", recovered);
  await expect(view(page)).toBeVisible({ timeout: 20_000 });
  d = await newDialog(page);
  await expect(group(d)).toBeVisible({ timeout: 20_000 });
});

// =====================================================================================================================================================
// How a typed assignee shows (AC248, AC249)

for (const [name, item, extra, expected] of [
  ["an agent that is available", { assignee: ownName(AG.avail), assigneeTarget: { kind: "agent", id: AG.avail } }, {}, [STATE_WORD.available]],
  ["an agent that was paused", { assignee: ownName(AG.paused), assigneeTarget: { kind: "agent", id: AG.paused } }, {}, [ownName(AG.paused), STATE_WORD.paused]],
  [
    "an agent in a state the Desktop does not know",
    { assignee: ownName(AG.mystery), assigneeTarget: { kind: "agent", id: AG.mystery } },
    {},
    [STATE_WORD.unreadable],
  ],
  ["an agent that is gone", { assignee: "Agent đã xóa", assigneeTarget: { kind: "agent", id: "ghost" } }, {}, ["Agent đã xóa", L.missing]],
  ["an Đội that is gone", { assignee: "Đội đã xóa", assigneeTarget: { kind: "team", id: ID.team3 } }, {}, ["Đội đã xóa", L.missing]],
  ["an Đội that is there", { assignee: "Đội Alpha", assigneeTarget: { kind: "team", id: ID.team } }, {}, ["Đội Alpha"]],
  [
    "a use whose workflow is lost",
    { assignee: "lost-workflow", assigneeTarget: { kind: "use", id: ID.use3 } },
    { uses: [ikeUse({ id: ID.use3, workflow: "lost-workflow", team: undefined })] },
    ["lost-workflow", L.gone],
  ],
  [
    "a use the host cannot read, with its kind and id",
    { assignee: "Tên đã lưu", assigneeTarget: { kind: "use", id: ID.use } },
    { uses: [ikeUse()], orgUnreadable: { uses: [{ id: ID.use, version: 1 }] } },
    ["Tên đã lưu", L.unreadable],
  ],
  ["a typed value the host cannot read, with nothing else", { assignee: "Tên đã lưu", assigneeTarget: { unreadable: true } }, {}, ["Tên đã lưu", L.unreadable]],
  ["a person", { assignee: "ana" }, {}, ["ana"]],
] as const) {
  test(`a Việc whose assignee is ${name} shows what the host says now`, async ({ page }) => {
    await openViec(page, withCards(cards([item as Record<string, unknown>]), extra as World));
    const detail = await detailOf(page);
    for (const text of expected) await expect(detail).toContainText(text);
    // an agent that is not available is never shown as ordinary
    if (name.includes("paused")) await expect(detail).toContainText(L.notReady);
  });
}

test("a Việc with no assignee shows a dash, as before", async ({ page }) => {
  await openViec(page, withCards(cards()));
  const detail = await detailOf(page);
  await expect(detail).toContainText("—");
});

test("the dialog of a Việc opens its picker on the stored target, marked, and keeps it", async ({ page }) => {
  await openViec(page, withCards(cards([{ assignee: ownName(AG.paused), assigneeTarget: { kind: "agent", id: AG.paused } }])));
  const d = await editDialog(page);
  await expect(group(d)).toBeVisible();
  const e = entry(d, agentName(AG.paused));
  await expect(e).toBeChecked();
  await expect(card_(d, agentName(AG.paused))).toContainText(L.notReady);
  await d.getByLabel(L.title, { exact: true }).fill("Tiêu đề mới");
  await save(d).click();
  await calledTimes(page, "host_item_edit", 1);
  expect(argsOf((await calls(page, "host_item_edit"))[0])).toEqual({ id: "wi-a", title: "Tiêu đề mới" });
});

test("a Việc answered with no typed value is read and shown as before", async ({ page }) => {
  await openViec(page, withCards(cards([{ assignee: "ana" }])));
  const d = await editDialog(page);
  // the picker opens on Người with the stored text
  await expect(group(d)).toBeVisible();
  await expect(box(d)).toHaveValue("ana");
  await d.getByLabel(L.title, { exact: true }).fill("Tiêu đề mới");
  await save(d).click();
  await calledTimes(page, "host_item_edit", 1);
  expect(argsOf((await calls(page, "host_item_edit"))[0])).toEqual({ id: "wi-a", title: "Tiêu đề mới" });
});

// =====================================================================================================================================================
// Assigning starts nothing (AC250), text, Enter, keyboard (AC253, AC255, AC256)

test("assigning calls only item.create or item.edit", async ({ page }) => {
  const all = [{ status: "backlog" }, { status: "doing" }, { status: "done" }];
  await openViec(page, withCards(cards(all)));
  for (const [i, key] of ["VIEC-A", "VIEC-B", "VIEC-C"].entries()) {
    if (i === 0)
      await view(page)
        .getByRole("switch", { name: "Cột Chờ xếp", exact: true })
        .or(view(page).getByRole("button", { name: "Cột Chờ xếp", exact: true }))
        .first()
        .click();
    const d = await editDialog(page, key);
    await pickKind(d, L.agent);
    await pickEntry(d, agentName(AG.avail));
    await save(d).click();
    await calledTimes(page, "host_item_edit", i + 1);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  for (const c of await calls(page, "host_item_edit")) expect(argsOf(c).assigneeTarget).toEqual({ kind: "agent", id: AG.avail });
  // no move, no start, no link, no Plan: a write that is not the Việc's own
  expect(await calls(page, /^host_item_(move|close|block|link|unlink)$/)).toEqual([]);
  await only(page, ALLOW);
});

test("assignee text renders as text", async ({ page }) => {
  const evil = "<img src=x onerror=window.__pwned=1>";
  const roles = HOST_ROLES.map((r) => (r.id === AG.avail ? hostRole(AG.avail, { name: "<b>Bold</b> Owner" }) : r));
  await openViec(page, withCards(cards([{ assignee: evil, assigneeTarget: { kind: "agent", id: "ghost" } }]), { hostRoles: roles }));
  const detail = await detailOf(page);
  await expect(detail).toContainText(evil);
  await page.keyboard.press("Escape");
  const d = await editDialog(page);
  await pickKind(d, L.agent);
  await expect(d).toContainText("<b>Bold</b> Owner");
  await expect(page.locator('img[src="x"]')).toHaveCount(0);
  await expect(page.locator("dialog b, [role=dialog] b")).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__pwned)).toBeUndefined();
});

test("Enter in a text box of the picker sends nothing", async ({ page }) => {
  await openViec(page, withCards(cards()));
  const d = await newDialog(page);
  await d.getByLabel(L.title, { exact: true }).fill("Một Việc");
  await d.getByLabel(L.title, { exact: true }).press("Enter");
  await pickKind(d, L.person);
  await box(d).fill("ana");
  await box(d).press("Enter");
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  expect(await calls(page, WRITES)).toEqual([]);
  await expect(page.getByRole("dialog")).toBeVisible();
  await save(d).click();
  await calledTimes(page, "host_item_create", 1);
});

test("the assignee is picked by keyboard only", async ({ page }) => {
  await openViec(page, withCards(cards()));
  const d = await newDialog(page);
  await d.getByLabel(L.title, { exact: true }).fill("Việc bàn phím");
  // the kind, by keyboard, in a logical order; then the agent; then Save
  await tabTo(page, new RegExp(`^${esc(L.agent)}$`));
  await page.keyboard.press("Space");
  await tabTo(page, agentName(AG.avail));
  await page.keyboard.press("Space");
  await tabTo(page, new RegExp(`^${esc(L.save)}$`));
  await page.keyboard.press("Enter");
  await calledTimes(page, "host_item_create", 1);
  const a = await lastArgs(page, "host_item_create");
  expect(a.assigneeTarget).toEqual({ kind: "agent", id: AG.avail });
  expect("assignee" in a).toBe(false);
});

// =====================================================================================================================================================
// Review round of F2: a title-only edit while the picker is not shown, and no dialog reads while the host has no typed assignee

for (const [name, patch] of [
  ["the lists are still being read", { agentDefsDelayMs: 2500 }],
  ["the agent list is refused", { agentDefs: undefined, agentDefsError: { code: "internal", message: "boom" } }],
] as const) {
  test(`a title-only edit of a typed Việc with no text sends no assignee key while the picker is not shown: ${name}`, async ({ page }) => {
    await openViec(page, withCards(cards([{ assignee: null, assigneeTarget: { kind: "agent", id: AG.avail } }]), patch as World));
    const d = await editDialog(page);
    // the picker is not there: the box holds the stored text, which is none
    await expect(group(d)).toHaveCount(0);
    await expect(box(d)).toHaveValue("");
    await d.getByLabel(L.title, { exact: true }).fill("Tiêu đề mới");
    await save(d).click();
    await calledTimes(page, "host_item_edit", 1);
    // no `assignee`, no `assigneeTarget` and no `clear`: the typed value survives
    expect(argsOf((await calls(page, "host_item_edit"))[0])).toEqual({ id: "wi-a", title: "Tiêu đề mới" });
  });
}

test("no dialog reads the picker's lists while the host has no typed assignee", async ({ page }) => {
  await openViec(page, withCards(cards([{ assignee: "ana" }]), { itemAssignee: true, viec: { cards: cards([{ assignee: "ana" }]), typedOff: true } }));
  // the first typed write teaches the Desktop that the host has none
  const first = await newDialog(page);
  await first.getByLabel(L.title, { exact: true }).fill("Việc mới");
  await pickKind(first, L.agent);
  await pickEntry(first, agentName(AG.avail));
  await save(first).click();
  await expect(first.getByText(L.typedOff)).toBeVisible();
  await first.getByRole("button", { name: "Hủy", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const LISTS = ["host_agent_def_list", "host_team_list", "host_department_list", "host_workflow_use_list", "role_list", "workflow_list"];
  const snap = async () => (await Promise.all(LISTS.map((c) => count(page, c)))).join(",");
  const before = await snap();
  // a new dialog and an edit dialog: each shows the text box and reads nothing
  const again = await newDialog(page);
  await expect(box(again)).toBeVisible();
  await again.getByRole("button", { name: "Hủy", exact: true }).click();
  const edit = await editDialog(page);
  await expect(box(edit)).toBeVisible();
  // two frames, so an effect of the mount has run
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  expect(await snap()).toBe(before);
});

// =====================================================================================================================================================
// V3-2b (IKE-375, docs/v3-home-operations-spec.md AC70): `host_status.itemAssignee` is read before the first typed write

for (const first of ["a new Việc", "an edit"]) {
  test(`with itemAssignee false the assignee is the text box from the first opening: ${first}`, async ({ page }) => {
    const list = () => cards([{ assignee: "ana" }]);
    await openViec(page, withCards(list(), { viec: { cards: list(), typedOff: true } }));
    const LISTS = ["host_agent_def_list", "host_team_list", "host_department_list", "host_workflow_use_list", "role_list", "workflow_list"];
    const snap = async () => (await Promise.all(LISTS.map((c) => count(page, c)))).join(",");
    const before = await snap();
    const d = first === "an edit" ? await editDialog(page) : await newDialog(page);
    await expect(box(d)).toBeVisible();
    // the picker would arrive after its lists are read, so give them time before saying it never did
    await page.waitForTimeout(500);
    await expect(group(d)).toHaveCount(0);
    expect(await snap()).toBe(before);
    await d.getByLabel(L.title, { exact: true }).fill("Tiêu đề mới");
    if (first === "a new Việc") await box(d).fill("bo");
    await expect(group(d)).toHaveCount(0);
    await save(d).click();
    const cmd = first === "an edit" ? "host_item_edit" : "host_item_create";
    await calledTimes(page, cmd, 1);
    const a = argsOf((await calls(page, cmd))[0]);
    if (first === "an edit") expect(a).toEqual({ id: "wi-a", title: "Tiêu đề mới" });
    else expect(a).toMatchObject({ title: "Tiêu đề mới", assignee: "bo" });
    expect("assigneeTarget" in a).toBe(false);
  });
}

// true and null (not known) keep what there was: the picker, and the refused write turns it into the text box
for (const flag of [true, null]) {
  test(`with itemAssignee ${flag} the picker is shown until a typed write is refused`, async ({ page }) => {
    await openViec(page, withCards(cards(), { itemAssignee: flag, viec: { cards: cards(), typedOff: true } }));
    const d = await newDialog(page);
    await d.getByLabel(L.title, { exact: true }).fill("Một Việc");
    await pickKind(d, L.agent);
    await pickEntry(d, agentName(AG.avail));
    await save(d).click();
    await expect(d.getByText(L.typedOff)).toBeVisible();
    await expect(box(d)).toBeVisible();
    await expect(group(d)).toHaveCount(0);
  });
}

// the flag can arrive while the dialog is open: first not known (`null`), then `false` at the next `host_status` read (the window takes focus)
test("a name typed in the picker is kept when host_status then says there is no typed assignee", async ({ page }) => {
  await openViec(page, withCards(cards(), { itemAssignee: null, viec: { cards: cards(), typedOff: true } }));
  const d = await newDialog(page);
  await d.getByLabel(L.title, { exact: true }).fill("Việc mới");
  await pickKind(d, L.person);
  await box(d).fill("bo");
  await setFake(page, { itemAssignee: false });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(group(d)).toHaveCount(0);
  await expect(box(d)).toHaveValue("bo");
});

test("an agent picked before host_status says there is no typed assignee is not sent, and the stored target is not cleared", async ({ page }) => {
  await openViec(page, withCards(cards([TYPED]), { itemAssignee: null }));
  const d = await editDialog(page);
  await pickKind(d, L.agent);
  await pickEntry(d, agentName(AG.avail2));
  await setFake(page, { itemAssignee: false });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(group(d)).toHaveCount(0);
  await d.getByLabel(L.title, { exact: true }).fill("Tiêu đề mới");
  await save(d).click();
  await calledTimes(page, "host_item_edit", 1);
  expect(argsOf((await calls(page, "host_item_edit"))[0])).toEqual({ id: "wi-a", title: "Tiêu đề mới" });
});

test("the picker comes back when the lost-host banner brings a host that has typed assignees", async ({ page }) => {
  test.setTimeout(90_000);
  await openViec(page, withCards(cards(), { viec: { cards: cards(), typedOff: true } }));
  let d = await newDialog(page);
  await expect(box(d)).toBeVisible();
  await page.waitForTimeout(500);
  await expect(group(d)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await setViec(page, { typedOff: false }); // the new host: `host_status` answers `itemAssignee: true` from now on
  const recovered = await count(page, "host_recover");
  await emit(page, "host-lost");
  await calledMore(page, "host_recover", recovered);
  await expect(view(page)).toBeVisible({ timeout: 20_000 });
  d = await newDialog(page);
  await expect(group(d)).toBeVisible({ timeout: 20_000 });
});

// V3-2b AC68, the second half, in the Việc dialog
test("the assignee picker names a use's repo that only the sidebar knows", async ({ page }) => {
  const SITE = "11111111111111111111111111111111";
  await openViec(
    page,
    withCards(cards(), { uses: [repoUse({ repoId: SITE })], recent: ["/r/app", "/r/site"], repoIds: { "/r/app": REPO.app, "/r/site": SITE } }),
  );
  const before = await count(page, "host_item_list");
  const d = await newDialog(page);
  await pickKind(d, L.use);
  await expect(card_(d, "release.md")).toContainText("site");
  await expect(card_(d, "release.md")).not.toContainText(SITE);
  expect(await count(page, "host_item_list")).toBe(before);
});

// Beyond v2-agent-definitions-spec.md 23.6 decision 9 (the box is empty on a create, the stored name on an edit): a name typed under Người is not lost either
test("a name typed under Người is in the text box after a typed write of another kind is refused", async ({ page }) => {
  await openViec(page, withCards(cards(), { itemAssignee: true, viec: { cards: cards(), typedOff: true } }));
  const d = await newDialog(page);
  await d.getByLabel(L.title, { exact: true }).fill("Việc mới");
  await pickKind(d, L.person);
  await box(d).fill("bo");
  await pickKind(d, L.agent);
  await pickEntry(d, agentName(AG.avail));
  await save(d).click();
  await expect(d.getByText(L.typedOff)).toBeVisible();
  await expect(box(d)).toHaveValue("bo");
});

// Run: node --experimental-strip-types src/lib/viecImport.check.ts
import type { Card } from "./taskBoard.ts";
import type { Task } from "./tasks.ts";
import { importArgs, importLink, importOffer, importTitle, importedAs, legacyTask } from "./viecImport.ts";
import type { ItemCard } from "./viec.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};

// A ticket that carries a canary in every field the import must not send.
const ticket = {
  key: "ACME-12",
  title: "Fix the login",
  url: "https://u:CANARY@h.example/p?t=CANARY#CANARY",
  source: "jira" as const,
  repo: "/r/app",
  state: "CANARY",
  labels: ["CANARY"],
  assignee: "CANARY",
  body: "CANARY",
  token: "CANARY",
};

// AC23 (the pure half): exactly title, type, source{tracker,key,url}; the link is clean; nothing of the canary
const a = importArgs(ticket)!;
eq(Object.keys(a), ["title", "type", "source"], "keys of the args");
eq(Object.keys(a.source!), ["tracker", "key", "url"], "keys of the source");
eq(a, { title: "Fix the login", type: "task", source: { tracker: "jira", key: "ACME-12", url: "https://h.example/p" } }, "the args");
eq(JSON.stringify(a).includes("CANARY"), false, "no canary in the args");
eq(
  Object.keys(importArgs(ticket, { status: "todo", repo: " /r/app ", type: "bug" })!),
  ["title", "type", "source", "status", "repo"],
  "status and repo when chosen",
);
eq(importArgs(ticket, { status: "todo", repo: " /r/app ", type: "bug" })!.repo, "/r/app", "repo trimmed");
eq(Object.keys(importArgs(ticket, { repo: "  " })!), ["title", "type", "source"], "a blank repo is not sent");

// AC24: the title
eq(importTitle("x".repeat(250)), "x".repeat(200), "250 characters give the first 200");
eq(importTitle(`  ${"y".repeat(250)}  `), "y".repeat(200), "counted after trimming");
eq(importTitle("😀".repeat(250)), "😀".repeat(200), "code points, not units");
eq(importTitle("a\nb\tc\u0085d"), "a b c d", "control characters become spaces");
eq(importTitle("\n \t"), null, "empty after trimming");
eq(importArgs({ ...ticket, title: "   " }), null, "a title empty after trimming sends nothing");
eq(importArgs({ ...ticket, title: "\u0001" }), null, "a title of control characters sends nothing");

// AC24: the link
eq(importLink("https://u:CANARY@h.example/p?t=CANARY#CANARY"), "https://h.example/p", "userinfo, query and fragment go");
eq(importLink("  https://h.example/a/b  "), "https://h.example/a/b", "trimmed");
eq(importLink("http://h.example"), "http://h.example/", "http");
eq(importLink("javascript:alert(1)"), null, "javascript");
eq(importLink("file:///etc/passwd"), null, "file");
eq(importLink(""), null, "empty");
eq(importLink("https://h.example/a?x=y@z"), null, "an @ in the query: refused whole");
eq(importLink("https://h.example/a#x@z"), null, "an @ in the fragment");
eq(importLink("https://h.example/a@b"), null, "an @ in the path");
eq(importLink("https://a\\b@h.example/"), null, "a backslash before the @");
eq(importLink("https://h.example/p?t=1"), "https://h.example/p", "a plain query goes");
// the host refuses these after cleaning (clean_url): a link over 512 characters, and a path with a character outside plain URL text
eq(importLink(`https://h.example/${"a".repeat(494)}`)?.length, 512, "512 characters is the longest kept");
eq(importLink(`https://h.example/${"a".repeat(495)}`), null, "over 512 characters: left out");
eq(importLink(`https://h.example/${"a".repeat(600)}?t=1`), null, "a long path with a query: left out");
// the URL parser percent-encodes some of them (then the host takes the encoded text); the rest it keeps, and those must leave the link out
for (const c of ["|", "^", "[", "]", "{", "}", "`", "<", ">", '"']) {
  const l = importLink(`https://h.example/a${c}b`);
  eq(l === null || !l.includes(c), true, `a ${c} never reaches the host raw`);
}
for (const c of ["|", "[", "]"]) eq(importLink(`https://h.example/a${c}b`), null, `a ${c} in the path: left out`);
eq(importLink("https://h.example/a%7Cb"), "https://h.example/a%7Cb", "an encoded bar is plain text");
eq(importLink("https://h.example/a-b_c.d~e!$&'()*+,;=:/f"), "https://h.example/a-b_c.d~e!$&'()*+,;=:/f", "every plain character of the host's set passes");
eq(importLink("https://h.example:8080/a"), "https://h.example:8080/a", "a port");
eq(importLink("https://[::1]:8080/a"), "https://[::1]:8080/a", "an IPv6 host");
eq(Object.keys(importArgs({ ...ticket, url: "https://h.example/a|b" })!.source!), ["tracker", "key"], "a path the host refuses leaves url out, the rest stays");
eq(
  importArgs({ ...ticket, url: "javascript:alert(1)" }),
  { title: "Fix the login", type: "task", source: { tracker: "jira", key: "ACME-12" } },
  "a bad link leaves url out, the rest stays",
);
eq(Object.keys(importArgs({ ...ticket, url: "https://h.example/a?x=y@z" })!.source!), ["tracker", "key"], "a refused link leaves url out");
eq(Object.keys(importArgs({ ...ticket, url: "" })!.source!), ["tracker", "key"], "no link");

// AC48 (helper): matched by tracker and key of a loaded Việc
const loaded = (tracker: string, key: string | null, url: string | null = null): ItemCard =>
  ({ item: { id: "wi-1", key: "VIEC-1", source: key === null ? null : { tracker, key, url } } }) as unknown as ItemCard;
eq(importedAs(ticket, [loaded("jira", "ACME-12")])?.item.key, "VIEC-1", "already imported");
eq(importedAs(ticket, [loaded("linear", "ACME-12")]), null, "another tracker");
eq(importedAs(ticket, [loaded("jira", "ACME-13")]), null, "another key");
eq(importedAs(ticket, [loaded("jira", null)]), null, "a Việc with no source");
eq(importedAs(ticket, []), null, "nothing loaded");
const gh = { key: "#12", source: "github" as const, url: "https://github.com/acme/a/issues/12?x=CANARY" };
eq(importedAs(gh, [loaded("github", "#12", "https://github.com/acme/b/issues/12")]), null, "same key, different link: another repo's ticket");
eq(
  importedAs(gh, [loaded("github", "#12", "https://github.com/acme/a/issues/12")])?.item.key,
  "VIEC-1",
  "same key, same link (the ticket's link is cleaned first)",
);
eq(importedAs(gh, [loaded("github", "#12", null)])?.item.key, "VIEC-1", "no link on the Việc: key decides");
eq(
  importedAs({ ...gh, url: "javascript:x" }, [loaded("github", "#12", "https://github.com/acme/b/issues/12")])?.item.key,
  "VIEC-1",
  "no clean link on the ticket: key decides",
);
eq(
  importedAs(gh, [
    loaded("github", "#12", "https://github.com/acme/b/issues/12"),
    {
      ...loaded("github", "#12", "https://github.com/acme/a/issues/12"),
      item: { id: "wi-2", key: "VIEC-2", source: { tracker: "github", key: "#12", url: "https://github.com/acme/a/issues/12" } },
    } as unknown as ItemCard,
  ])?.item.key,
  "VIEC-2",
  "the right one among several",
);

// AC24 / AC44 (helpers): a given card is matched to its root Lượt giao by `legacy`
const task = (id: string, legacy: Task["legacy"], extra: Partial<Task> = {}): Task => ({ id, legacy, ...extra }) as unknown as Task;
const card = (over: Partial<Card> = {}): Card =>
  ({
    ticket: { key: "ACME-12" },
    repo: "/r/app",
    given: { key: "/r/app|ACME-12", repo: "/r/app", ticket: "ACME-12", at: 1, how: "send" },
    job: null,
    column: "doing",
    needsYou: false,
    fromRecord: false,
    ...over,
  }) as unknown as Card;
const withJob = card({ given: { key: "k", repo: "/r/app", ticket: "ACME-12", at: 1, how: "send", jobId: "job-7" } });
const tasks = [
  task("t-other", { kind: "card", id: "/r/app|OTHER-1" }),
  task("t-job", { kind: "job", id: "job-7" }),
  task("t-card", { kind: "card", id: "/r/app|ACME-12" }),
  task("t-none", null),
];
eq(legacyTask(withJob, tasks)?.id, "t-job", "a card given with a job is found by the job");
eq(legacyTask(card(), tasks)?.id, "t-card", "a card given with no job is found by repo and key");
eq(legacyTask(card({ repo: "/r/other" }), tasks), null, "the repo is part of the card id");
eq(legacyTask(card({ given: null }), tasks), null, "a card never given has none");
eq(legacyTask(withJob, [task("t-card", { kind: "card", id: "/r/app|ACME-12" })])?.id, "t-card", "the job's Lượt giao is missing: the card id still matches");
eq(legacyTask(card(), [task("t-job", { kind: "job", id: "job-7" })]), null, "a job id is not matched for a card with no job");
eq(
  legacyTask(card(), [
    task("t-run", { kind: "card", id: "/r/app|ACME-12" }, { run: { id: "wr-1" } as never }),
    task("t-plan", { kind: "card", id: "/r/app|ACME-12" }, { plan: { id: "p" } as never }),
  ]),
  null,
  "only a root Lượt giao (no run, no plan)",
);
eq(legacyTask(card(), []), null, "no Lượt giao read");

// importOffer: the old column Xong is offered create only
eq(importOffer(card(), tasks), { link: "t-card" }, "a given card in progress offers its link");
eq(importOffer(card({ column: "review" }), tasks), { link: "t-card" }, "in review too");
eq(importOffer(card({ column: "done" }), tasks), { link: null }, "a card of the old column Xong: create only");
eq(importOffer(card({ given: null }), tasks), { link: null }, "a loose or never given card: create only");
eq(importOffer(card({ repo: "/r/gone" }), tasks), { link: null }, "no matching Lượt giao: create only");

console.log("viecImport.check: ok");

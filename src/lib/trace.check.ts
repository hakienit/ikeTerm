// Run: node --experimental-strip-types src/lib/trace.check.ts
import { jobStages, newJob, type Job } from "./jobs.ts";
import { stageName } from "./stageScript.ts";
import { SEED_ROLES, SEED_WORKFLOWS } from "./frameworkSeed.ts";
import { addIncident, causeOf, cleanTrace, looksReopened, numberOf, observe, quality, reported, safeUrl, ticketRef, traceOf, validBranch } from "./trace.ts";
import { translate } from "./translate.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const say = (k: string, p?: Record<string, string | number>) => translate("vi", k, p);
const wf = SEED_WORKFLOWS.find((w) => w.id === "feature-delivery")!;
const mk = (over: Partial<Job> = {}, id = "a1b2c3"): Job => ({
  ...newJob({ id, workflow: wf, roles: SEED_ROLES, agents: {}, repo: "/r/app", cwd: "/w/app", task: "Add CSV", ticket: "TB-214", at: 1000 }),
  ...over,
});
const run = (n: number, status: string, result?: unknown, id = "a1b2c3") => ({
  id: `wf_${id}_${n}`,
  name: stageName(id, n - 1),
  status,
  updated: 1000 + n,
  result,
});
const DAY = 86_400_000;

// values from a stage result are cleaned: only well-formed ones survive
eq(
  cleanTrace({ branch: "feat/csv", commit: "9f3c2ab", mr: "!482", liveTest: "pass", report: " https://x/y " }),
  { branch: "feat/csv", commit: "9f3c2ab", mr: "482", liveTest: "pass", report: "https://x/y" },
  "good values",
);
eq(cleanTrace({ branch: "--upload-pack=x", commit: "zz", mr: "1; rm", liveTest: "maybe", report: 5 }), {}, "bad values are dropped");
eq(cleanTrace({ branch: "a/../b" }), {}, "a branch with .. is dropped");
eq(cleanTrace(null), {}, "nothing");
eq(
  [validBranch("feat/csv-2"), validBranch("-x"), validBranch("a b"), validBranch("x.lock"), validBranch("")],
  [true, false, false, false, false],
  "branch names",
);
eq(
  [
    numberOf("!482"),
    numberOf("#12"),
    numberOf("482"),
    numberOf("https://gitlab.x/g/p/-/merge_requests/482"),
    numberOf("https://github.com/o/r/pull/9?x=1"),
    numberOf("12abc"),
    numberOf("1 2"),
  ],
  ["482", "12", "482", "482", "9", null, null],
  "numbers",
);
eq(
  [safeUrl("https://a.b/c"), safeUrl("javascript:alert(1)"), safeUrl("file:///etc/passwd"), safeUrl("nope")],
  ["https://a.b/c", null, null, null],
  "only http(s) links",
);
eq(
  [ticketRef("TB-214"), ticketRef("https://x.atlassian.net/browse/AB-9"), ticketRef("#12"), ticketRef("https://github.com/o/r/issues/7"), ticketRef("fix it")],
  [{ kind: "jira", key: "TB-214" }, { kind: "jira", key: "AB-9" }, { kind: "number", n: "12" }, { kind: "number", n: "7" }, null],
  "ticket references",
);

// a result's trace flows into the job; a later stage overrides; kept values survive missing runs
const r1 = run(1, "completed", { status: "GATE", trace: { branch: "feat/csv" } });
const r2 = run(2, "completed", { status: "DONE", trace: { commit: "9f3c2ab", mr: "482", branch: "feat/csv2" } });
const j = mk();
eq(reported(j, jobStages(j, [r1, r2])), { branch: "feat/csv2", commit: "9f3c2ab", mr: "482" }, "values merge across stages");
const first = observe(j, jobStages(j, [r1, r2]), 5000)!;
eq(first.values, { branch: "feat/csv2", commit: "9f3c2ab", mr: "482" }, "observe keeps the values");
const kept = { ...j, ...first };
eq(observe(kept, jobStages(kept, [r1, r2]), 6000), null, "observing again changes nothing");
eq(reported(kept, jobStages(kept, [])).mr, "482", "the values outlive the run records");

// a failed stage run is one incident, once per run, even when it is observed again or rerun and passes
const bad = run(3, "completed", { status: "FAILED" });
const withBad = { ...j, ...observe(j, jobStages(j, [bad]), 7000)! };
eq(
  (withBad.incidents ?? []).map((i) => [i.kind, i.run]),
  [["stage-failed", bad.id]],
  "a failed run is recorded",
);
eq(observe(withBad, jobStages(withBad, [bad]), 8000), null, "not recorded twice");
const rerun = { ...run(3, "completed", { status: "GATE", gate: "g" }), id: "wf_new", updated: 9999 };
eq(observe(withBad, jobStages(withBad, [bad, rerun]), 9000), null, "a rerun that passes adds nothing and the incident stays");
eq(causeOf(withBad), "stage-failed", "the cause");
const defects = run(3, "completed", { status: "DEFECTS_LEFT" });
eq(observe(j, jobStages(j, [defects]), 1)!.incidents!.length, 1, "blocking findings left count too");

// the trace links
const links = (job: Job, runs = [] as ReturnType<typeof run>[]) => traceOf(job, jobStages(job, runs), say);
const fresh = links(mk());
eq(
  fresh.map((l) => l.key),
  ["ticket", "branch", "mr", "merge", "live", "close"],
  "six links",
);
eq(
  fresh.map((l) => l.state),
  ["ok", "none", "none", "none", "none", "none"],
  "a fresh job knows only its ticket",
);
eq(fresh[0].source, "tay", "the ticket was typed by the user");
const full = links(
  mk({
    checks: {
      at: 1,
      ticket: { key: "TB-214", state: "In Progress", done: false, url: "https://j/TB-214" },
      mr: { n: "482", state: "merged", ci: "success", url: "https://g/482" },
    },
    marks: { liveTest: "pass" },
  }),
  [r1, r2],
);
eq(
  full.map((l) => l.state),
  ["ok", "ok", "ok", "ok", "ok", "none"],
  "merged and live test passed: only the close is left",
);
eq([full[0].source, full[1].source, full[2].source, full[4].source], ["monitor", "result", "monitor", "tay"], "each link names its source");
eq(full[1].text, "feat/csv2 · 9f3c2ab", "branch and short commit");
const failedLive = links(mk({ marks: { liveTest: "fail" } }));
eq([failedLive[4].state, failedLive[5].text], ["bad", "chưa: test live đang lỗi"], "a failed live test blocks the close");
eq(links(mk({ checks: { at: 1, mr: { n: "7", state: "open", ci: "failure" } } }))[2].state, "bad", "a red CI is trouble");
eq(links(mk({ checks: { at: 1, mr: { n: "7", state: "open", ci: "success" } } }))[3].state, "wait", "an open MR is not merged yet");
eq(links(mk({ closed: true }))[5].state, "ok", "a closed job is closed");
eq(links(mk({ marks: { liveTest: "pass" }, values: { liveTest: "fail" } }))[4].state, "ok", "the user's mark outranks the result");
eq(links(mk({ values: { liveTest: "pass", report: "javascript:alert(1)" } }))[4].url, undefined, "an unsafe report is no link");

// a closed job whose ticket is open again looks reopened until the user records it
const closedJob = mk({ closed: true, ticketDoneAt: 5, checks: { at: 1, ticket: { key: "TB-214", state: "Reopened", done: false } } });
eq(looksReopened(closedJob), true, "reopened ticket");
eq(looksReopened({ ...closedJob, ...addIncident(closedJob, "reopened", 5) }), false, "recorded: no longer a question");
eq(looksReopened(mk({ checks: { at: 1, ticket: { key: "T-1", state: "Open", done: false } } })), false, "an open job's open ticket is normal");

// quality: failed closed jobs over closed jobs in the window; unclosed failures apart; the old window drops out
const now = 100 * DAY;
const ok = (id: string, at: number) => mk({ closed: true, closedAt: at }, id);
const jobs: Job[] = [
  ok("ok1", now - DAY),
  ok("ok2", now - 2 * DAY),
  {
    ...ok("bad1", now - 3 * DAY),
    repo: "/r/other",
    incidents: [
      { kind: "rejected", at: 1 },
      { kind: "live-failed", at: 2 },
    ],
  },
  { ...ok("bad2", now - 4 * DAY), incidents: [{ kind: "reopened", at: now - DAY }] },
  ok("old", now - 40 * DAY),
  mk({ incidents: [{ kind: "stage-failed", at: now - DAY / 2 }] }, "open1"),
  mk({}, "open2"),
];
const q = quality(jobs, now, 30);
eq([q.closed, q.failed, q.rate, q.openFailed, q.reopened, q.enough], [4, 2, 0.5, 1, 1, false], "30 days: 4 closed, 2 failed");
eq(q.byCause, { reopened: 1, "live-failed": 1, "stage-failed": 0, rejected: 0 }, "a job counts once, under its most serious cause");
eq(
  q.byRepo.map((r) => [r.repo, r.closed, r.failed]).sort(),
  [
    ["/r/app", 3, 1],
    ["/r/other", 1, 1],
  ],
  "by repo",
);
eq(
  q.recent.map((r) => r.job.id),
  ["open1", "bad2", "bad1"],
  "recent failures, newest first, unclosed ones included",
);
eq(quality(jobs, now, 90).closed, 5, "a wider window adds the old job");
eq(quality(jobs, now, 30, "/r/other").closed, 1, "one repo");
eq(quality([], now, 30).rate, null, "no closed job: no rate");
eq(quality([mk({ closed: true }, "legacy")], 2000, 30).closed, 1, "a job closed before closedAt was kept counts at its creation");
const many = Array.from({ length: 100 }, (_, i) => ok(`m${i}`, now - DAY));
eq([quality(many, now, 30).enough, quality(many.slice(1), now, 30).enough], [true, false], "100 closed jobs are enough to read a 1% target");
// a stopped run (no result) is not a failure; a live test a stage reported as failed is one, once
const stopped = { ...run(3, "stopped"), result: undefined };
eq(observe(j, jobStages(j, [stopped]), 1), null, "a stopped run adds no incident");
const liveFail = observe(j, jobStages(j, [run(4, "completed", { status: "DONE", trace: { liveTest: "fail" } })]), 3)!;
eq(
  liveFail.incidents!.map((i) => i.kind),
  ["live-failed"],
  "a reported failed live test is an incident",
);
const afterFail = { ...j, ...liveFail };
eq(observe(afterFail, jobStages(afterFail, [run(4, "completed", { status: "DONE", trace: { liveTest: "fail" } })]), 4), null, "recorded once");

// reopened needs proof the ticket was once seen done: closing the job alone proves nothing
const seenOpen = mk({ closed: true, checks: { at: 1, ticket: { key: "T-1", state: "Open", done: false } } });
eq(looksReopened(seenOpen), false, "a job closed by hand whose ticket was never seen done is not reopened");
eq(looksReopened({ ...seenOpen, ticketDoneAt: 5 }), true, "seen done, then open again");
// pasted values: an MR number the user pasted outranks the reported one and a lookup of another MR is ignored; a ticket state said by hand names itself
const pasted = mk({ marks: { mr: "9" }, values: { mr: "482" }, checks: { at: 1, mr: { n: "482", state: "merged", ci: "success" } } });
eq(reported(pasted, []).mr, "9", "a pasted MR outranks a reported one");
eq([links(pasted)[2].text, links(pasted)[2].source, links(pasted)[3].state], ["!9", "tay", "none"], "a lookup of another MR does not count");
eq(
  links(mk({ checks: { at: 1, ticket: { key: "TB-214", state: "đã đóng", done: true, by: "tay" } } }))[0].source,
  "tay",
  "a ticket state said by hand is from the user",
);
console.log("trace ok");

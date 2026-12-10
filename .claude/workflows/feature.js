export const meta = {
  name: "feature",
  description: "Build an approved ikeTerm ticket: plan, build by owner, verify with the related checks, fix blocking findings, report",
  whenToUse: 'After the PM answered the spec questions (spec gate). Args: { ticket: "IKE-295", spec: "docs/p9-spec.md" }. Does not commit or push.',
  phases: [
    { title: "Plan", detail: "solution-architect splits the spec into tasks by owner and names the related checks" },
    { title: "Build", detail: "rust-engineer, frontend-engineer and qa-engineer in parallel, on disjoint files" },
    { title: "Verify", detail: "qa-engineer runs the related checks; code-reviewer and, when flagged, security-reviewer read the diff" },
    { title: "Fix", detail: "owners fix blocking and major findings, two rounds at most" },
  ],
};

const A = typeof args === "string" ? { ticket: args } : args || {};
const ID = A.ticket;
const SPEC = A.spec;
if (!ID || !SPEC) throw new Error('Pass the ticket and its spec, e.g. args = { ticket: "IKE-295", spec: "docs/p9-spec.md" }');

const OWNERS = ["rust-engineer", "frontend-engineer", "qa-engineer"];
// The architect rates each task; the agent file sets the default model (sonnet), so only the two ends override it.
const TIER_MODEL = { mechanical: { model: "haiku" }, standard: {}, critical: { model: "opus" } };
const SEVERITIES = ["blocking", "major", "minor", "note"];
const PLAN = {
  type: "object",
  required: ["tasks", "checks", "risks", "securityReview"],
  properties: {
    tasks: {
      type: "array",
      items: {
        type: "object",
        required: ["owner", "title", "files", "covers", "instructions", "tier"],
        properties: {
          owner: { type: "string", enum: OWNERS },
          title: { type: "string" },
          files: { type: "array", items: { type: "string" } },
          covers: { type: "array", items: { type: "string" }, description: "acceptance criteria, e.g. AC1" },
          instructions: { type: "string" },
          tier: { type: "string", enum: Object.keys(TIER_MODEL) },
        },
      },
    },
    contracts: { type: "string", description: "command, event and type shapes in full" },
    checks: {
      type: "array",
      items: { type: "string" },
      description: "the exact related commands: one .check.ts, one spec with -g, one cargo test filter, clippy",
    },
    risks: { type: "array", items: { type: "string" } },
    securityReview: { type: "boolean" },
  },
};
const FINDINGS = {
  type: "object",
  required: ["summary", "findings", "notRun"],
  properties: {
    summary: { type: "string" },
    notRun: { type: "array", items: { type: "string" }, description: "checks and criteria that were not run or not covered, with the reason" },
    findings: {
      type: "array",
      items: {
        type: "object",
        required: ["severity", "file", "problem", "fix", "owner"],
        properties: {
          severity: { type: "string", enum: SEVERITIES },
          file: { type: "string" },
          problem: { type: "string" },
          fix: { type: "string" },
          owner: { type: "string", enum: OWNERS },
        },
      },
    },
  },
};
const mustFix = (f) => f.severity === "blocking" || f.severity === "major";

phase("Plan");
const plan = await agent(
  `Ticket ${ID}: plan the build of the approved spec ${SPEC}. Split it into tasks with exactly one owner each and disjoint files (CLAUDE.md, Team). ` +
    `Engineers write the unit tests and .check.ts of their own code; give qa-engineer the e2e and acceptance tests. Write the command and type contracts in full in "contracts". ` +
    `List in "checks" only the commands that cover this change (one check script, one spec with -g, one cargo test filter, clippy): the machine is shared, so never the whole suite. ` +
    `Rate each task: "mechanical" (rename, copy, a test that follows a neighbour), "standard" (normal work), "critical" (secrets, grants, auth, migrations of existing data, process spawning, concurrency). ` +
    `Set securityReview true when any task is critical or touches the Keychain, the host protocol, remote hosts or extensions; when unsure, true.`,
  { agentType: "solution-architect", schema: PLAN, label: "architect" },
);
if (!plan) throw new Error("No plan: the architect did not finish");
log(`${plan.tasks.length} tasks: ` + OWNERS.map((o) => `${o} ${plan.tasks.filter((t) => t.owner === o).length}`).join(", "));

const tasksOf = (owner) => plan.tasks.filter((t) => t.owner === owner);
const brief = (tasks) =>
  tasks.map((t, i) => `${i + 1}. ${t.title} (covers ${t.covers.join(", ")})\nFiles: ${t.files.join(", ")}\n${t.instructions}`).join("\n\n");
const TIERS = Object.keys(TIER_MODEL);
const tierOf = (tasks) => TIER_MODEL[TIERS[Math.max(...tasks.map((t) => TIERS.indexOf(t.tier)))]];
const critical = plan.tasks.some((t) => t.tier === "critical");

phase("Build");
const built = await parallel(
  OWNERS.filter((o) => tasksOf(o).length).map(
    (owner) => () =>
      agent(
        `Ticket ${ID} (spec ${SPEC}). Your tasks:\n\n${brief(tasksOf(owner))}\n\nContracts:\n${plan.contracts || "none"}\n\nRun only the checks that cover your own files.` +
          (owner === "qa-engineer"
            ? `\nThe engineers build at the same time: write the tests from the spec and the contracts now; they may fail until the code lands.`
            : ""),
        { agentType: owner, ...tierOf(tasksOf(owner)), phase: "Build", label: owner },
      ).then((report) => ({ owner, report })),
  ),
);

if (!plan.securityReview) log("security review skipped: the architect found no sensitive area");

const verify = (round) =>
  parallel(
    [
      () =>
        agent(
          (round === 1
            ? `Ticket ${ID}, verification round 1. Show that every acceptance criterion of ${SPEC} for this ticket has a test (the ones written during the build count), then run these checks, one at a time, one worker: `
            : `Ticket ${ID}, verification round ${round}, after fixes. Write no new tests. Run these checks, one at a time, one worker: `) +
            `${plan.checks.join(" ; ")}. ` +
            `Report each failing check as a "blocking" finding owned by the engineer whose code must change, and list in notRun every criterion or check you did not run.`,
          { agentType: "qa-engineer", schema: FINDINGS, phase: "Verify", label: `qa r${round}` },
        ),
      plan.securityReview &&
        (() =>
          agent(
            `Ticket ${ID}, round ${round}: security review of the uncommitted change (git diff and new files). Risks named by the architect: ${plan.risks.join("; ") || "none"}.`,
            {
              agentType: "security-reviewer",
              schema: FINDINGS,
              phase: "Verify",
              label: `security r${round}`,
            },
          )),
      () =>
        agent(
          `Ticket ${ID}, round ${round}: review the uncommitted change (git diff and new files) against ${SPEC}, including platform assumptions and callers of every changed function.`,
          {
            agentType: "code-reviewer",
            ...(critical ? { effort: "high" } : {}),
            schema: FINDINGS,
            phase: "Verify",
            label: `review r${round}`,
          },
        ),
    ].filter(Boolean),
  ).then((results) => {
    const ok = results.filter(Boolean);
    return { findings: ok.flatMap((r) => r.findings), notRun: ok.flatMap((r) => r.notRun) };
  });

let result = await verify(1);
let round = 1;
while (result.findings.some(mustFix) && round <= 2) {
  phase("Fix");
  const open = result.findings.filter(mustFix);
  log(`round ${round}: ${open.length} findings to fix`);
  await parallel(
    OWNERS.filter((o) => open.some((f) => f.owner === o)).map(
      (owner) => () =>
        agent(
          `Ticket ${ID}: fix these findings in your own files, with a test where one is missing, then run only the checks that cover them:\n\n` +
            open
              .filter((f) => f.owner === owner)
              .map((f, i) => `${i + 1}. [${f.severity}] ${f.file}: ${f.problem}\nFix: ${f.fix}`)
              .join("\n\n"),
          {
            agentType: owner,
            ...(round > 1 || open.some((f) => f.owner === owner && f.severity === "blocking") ? { effort: "xhigh" } : {}),
            phase: "Fix",
            label: `${owner} fix r${round}`,
          },
        ),
    ),
  );
  round += 1;
  result = await verify(round);
}

const left = result.findings.filter(mustFix);
if (left.length) log(`${left.length} findings left after two fix rounds: the EM decides`);
return {
  ticket: ID,
  tasks: plan.tasks.map((t) => `${t.owner}: ${t.title}`),
  checks: plan.checks,
  risks: plan.risks,
  built: built.filter(Boolean),
  verificationRounds: round,
  stillOpen: left,
  minorAndNotes: result.findings.filter((f) => !mustFix(f)),
  notRun: [...new Set(result.notRun)],
};

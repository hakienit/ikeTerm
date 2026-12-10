export const meta = {
  name: "bugfix",
  description: "Fix an ikeTerm bug: reproduce with a failing test, fix the root cause in the owning area, verify with the related checks",
  whenToUse: 'For a bug ticket. Args: { ticket: "IKE-300", report: "steps, expected, actual, platform" }. Does not commit or push.',
  phases: [
    { title: "Reproduce", detail: "qa-engineer writes the smallest test that fails because of the bug" },
    { title: "Fix", detail: "the owning engineer makes it pass without weakening it" },
    { title: "Verify", detail: "qa-engineer re-runs the test and related checks; code-reviewer reads the fix" },
  ],
};

const A = typeof args === "string" ? { ticket: args } : args || {};
const ID = A.ticket;
if (!ID || !A.report) throw new Error('Pass the ticket and the report, e.g. args = { ticket: "IKE-300", report: "steps, expected, actual" }');

const OWNERS = ["rust-engineer", "frontend-engineer"];
const REPRO = {
  type: "object",
  required: ["reproduced", "analysis"],
  properties: {
    reproduced: { type: "boolean" },
    test: { type: "string", description: "file and test name that fails now, and the exact failing line" },
    command: { type: "string", description: "the one command that runs only that test" },
    owner: { type: "string", enum: OWNERS },
    callers: { type: "array", items: { type: "string" }, description: "other callers that share the cause, file:line" },
    analysis: {
      type: "string",
      description: "root cause as far as known, file:line; if not reproduced, what you tried and the one question that would unblock it",
    },
  },
};
const FINDINGS = {
  type: "object",
  required: ["summary", "findings", "notRun"],
  properties: {
    summary: { type: "string" },
    notRun: { type: "array", items: { type: "string" } },
    findings: {
      type: "array",
      items: {
        type: "object",
        required: ["severity", "file", "problem", "fix"],
        properties: {
          severity: { type: "string", enum: ["blocking", "major", "minor", "note"] },
          file: { type: "string" },
          problem: { type: "string" },
          fix: { type: "string" },
        },
      },
    },
  },
};

phase("Reproduce");
const repro = await agent(
  `Bug ticket ${ID}. Report from the PM:\n${A.report}\n\nFollow the bug-repro skill: the smallest automated test that fails because of this bug, at the cheapest level that can fail, run alone with one worker to show the failure. ` +
    `Do not weaken the test to make it fail. Name the engineer who owns the code at fault and list the other callers that share the cause.`,
  { agentType: "qa-engineer", effort: "xhigh", schema: REPRO, label: "reproduce" },
);
if (!repro || !repro.reproduced) return { ticket: ID, reproduced: false, analysis: repro ? repro.analysis : "qa-engineer did not finish" };

phase("Fix");
const fix = await agent(
  `Bug ticket ${ID}. The failing test ${repro.test} (run it with: ${repro.command || "its own filter"}) shows it. Analysis: ${repro.analysis}\n` +
    `Other callers that share the cause: ${(repro.callers || []).join("; ") || "none found: grep them yourself"}.\n` +
    `Fix the root cause where all callers route through it, keep the test unchanged, and run only the checks that cover your files.`,
  { agentType: repro.owner || "rust-engineer", effort: "xhigh", label: "fix" },
);

phase("Verify");
const [qa, review] = await parallel([
  () =>
    agent(
      `Bug ticket ${ID}: run ${repro.command || repro.test} and show it passes, then run the other checks that cover the changed files (one at a time, one worker). Report each failure as a "blocking" finding; list in notRun what you did not run.`,
      {
        agentType: "qa-engineer",
        model: "haiku",
        schema: FINDINGS,
        phase: "Verify",
        label: "checks",
      },
    ),
  () =>
    agent(
      `Bug ticket ${ID}: review the uncommitted fix (git diff). Is the root cause fixed, are the other callers safe, on all three platforms, is the test meaningful?`,
      {
        agentType: "code-reviewer",
        schema: FINDINGS,
        phase: "Verify",
        label: "review",
      },
    ),
]);
return { ticket: ID, test: repro.test, analysis: repro.analysis, fix, qa, review };

export const meta = {
  name: "review",
  description: "Review an ikeTerm branch or the uncommitted work: security, correctness and test gaps in parallel, each finding checked by a skeptic",
  whenToUse: 'Before a release or a big push. Args: { base: "origin/main" } (default origin/main); reviews base...HEAD plus uncommitted work',
  phases: [
    { title: "Review", detail: "security-reviewer, code-reviewer, qa-engineer (test gaps, read only)" },
    { title: "Verify", detail: "a second reviewer tries to refute each major-or-worse finding" },
  ],
};

const BASE = (args && args.base) || "origin/main";
const SCOPE = `the changes in git diff ${BASE}...HEAD plus uncommitted work (other sessions may have uncommitted files in the tree: name them, do not judge them as this change)`;
const FINDINGS = {
  type: "object",
  required: ["findings"],
  properties: {
    findings: {
      type: "array",
      items: {
        type: "object",
        required: ["severity", "file", "problem", "scenario", "fix"],
        properties: {
          severity: { type: "string", enum: ["blocking", "major", "minor", "note"] },
          file: { type: "string" },
          problem: { type: "string" },
          scenario: { type: "string", description: "the concrete input or state and the wrong result" },
          fix: { type: "string" },
        },
      },
    },
  },
};
const VERDICT = {
  type: "object",
  required: ["real", "reason"],
  properties: { real: { type: "boolean" }, reason: { type: "string" } },
};
const LENSES = [
  { agentType: "security-reviewer", prompt: `Security review of ${SCOPE}.` },
  { agentType: "code-reviewer", prompt: `Correctness, simplicity, callers and platform (macOS, Windows, Linux) review of ${SCOPE}.` },
  {
    agentType: "qa-engineer",
    prompt: `Do not write tests and do not edit files. List behaviour in ${SCOPE} that no test covers, as findings: what could break unnoticed.`,
  },
];

phase("Review");
const results = await pipeline(
  LENSES,
  (lens) => agent(lens.prompt, { agentType: lens.agentType, schema: FINDINGS, phase: "Review", label: lens.agentType }),
  (found, lens) =>
    parallel(
      (found ? found.findings : []).map(
        (f) => () =>
          f.severity === "minor" || f.severity === "note"
            ? Promise.resolve({ ...f, lens: lens.agentType, verdict: { real: true, reason: "not verified: minor or note" } })
            : agent(
                `Try to refute this finding about ${SCOPE}. Read the code. Default to real=false if it does not hold.\n[${f.severity}] ${f.file}: ${f.problem}\nScenario: ${f.scenario}`,
                {
                  agentType: lens.agentType === "security-reviewer" ? "code-reviewer" : "security-reviewer",
                  schema: VERDICT,
                  phase: "Verify",
                  label: `verify ${f.file}`,
                },
              ).then((verdict) => ({ ...f, lens: lens.agentType, verdict })),
      ),
    ),
);

const order = { blocking: 0, major: 1, minor: 2, note: 3 };
const all = results.filter(Boolean).flat().filter(Boolean);
const confirmed = all.filter((f) => f.verdict && f.verdict.real).sort((a, b) => order[a.severity] - order[b.severity]);
log(`${confirmed.length} of ${all.length} findings confirmed`);
return { base: BASE, confirmed, refuted: all.filter((f) => !f.verdict || !f.verdict.real).map((f) => `${f.file}: ${f.problem}`) };

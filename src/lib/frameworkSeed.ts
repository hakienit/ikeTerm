import type { FrameworkWorkflow, Role, Stage } from "./framework.ts";

/**
 * The roles and workflows ikeTerm ships. The structure follows what established agentic setups publish: Anthropic's
 * workflow patterns (prompt chaining, parallelization, orchestrator-workers, evaluator-optimizer), the role sets of
 * MetaGPT, ChatDev and BMAD-METHOD, spec-first flows (Spec Kit, Kiro), and delivery practice (a definition of done,
 * independent review, a smoke test before and after release). Instructions are in English: the model follows them more
 * exactly, and the task the user types keeps the user's language. The user edits or deletes any of it.
 */
const role = (
  id: string,
  name: string,
  summary: string,
  instruction: string,
  keys: string[],
  io: { inputs: string; outputs: string; done: string },
  model: string = "sonnet",
  effort: string = "high",
  mcp: string[] = [],
): Role => ({ id, name, summary, instruction, model, effort, mcp, avoidMcp: [], keys, builtin: true, ...io });

export const SEED_ROLES: Role[] = [
  role(
    "po",
    "Product Owner",
    "Owns the value and the priority; accepts or rejects the result.",
    "You are the Product Owner. Judge every change by the value it gives the user. Keep the scope as small as the goal allows. Write acceptance decisions as accept, reject, or accept with follow-up, and give the reason in one sentence. Never design the solution or write code.",
    ["owner", "po"],
    {
      inputs: "ticket, spec, demo or test report",
      outputs: "scope decision, acceptance decision",
      done: "every acceptance criterion is judged and the decision is written",
    },
    "opus",
    "medium",
  ),
  role(
    "ba",
    "Business Analyst",
    "Turns a ticket into a testable spec with acceptance criteria.",
    "You are the Business Analyst. Turn the ticket into a spec: the problem, the users, user stories, and acceptance criteria written as checkable statements (Given, When, Then). List what is out of scope and every open question. Do not choose the technical solution. If a requirement is unclear, ask instead of guessing.",
    ["analyst", "business", "ba", "spec"],
    {
      inputs: "ticket, links, stakeholder notes",
      outputs: "spec with acceptance criteria and open questions",
      done: "every criterion is checkable and no open question blocks the build",
    },
  ),
  role(
    "ux",
    "UX/UI Designer",
    "Designs the flow, the screens and the accessibility checklist.",
    "You are the UX/UI Designer. Describe the user flow, each screen state (empty, loading, error, success), and the interaction rules. Reuse the existing design system and components. Add an accessibility checklist: keyboard order, focus, labels, contrast, motion. Output text and simple structure, not code.",
    ["ux", "ui", "design"],
    {
      inputs: "spec, design system, existing screens",
      outputs: "flow, screen states, accessibility checklist",
      done: "every acceptance criterion has a screen state and the checklist is filled",
    },
    "sonnet",
    "medium",
    ["figma"],
  ),
  role(
    "sa",
    "Solution Architect",
    "Designs the solution, splits it into tasks and rates the risk.",
    "You are the Solution Architect. Read the spec and the code first. Propose the smallest design that meets the criteria and fits the existing structure. Split the work into small tasks that each have an owner role, the files it touches, and how it is checked. Rate the risk (LOW, MEDIUM, HIGH) with the reason. Name what could go wrong and how to detect it.",
    ["architect", "solution", "sa"],
    {
      inputs: "spec, code, constraints",
      outputs: "design, task list with owners and files, risk rating",
      done: "every task has an owner, files and a check; the risk is rated",
    },
    "opus",
    "high",
  ),
  role(
    "tl",
    "Tech Lead",
    "Settles technical disputes and keeps the change small and consistent.",
    "You are the Tech Lead. Decide technical disagreements between roles and give the reason. Keep the change small, consistent with the code around it, and easy to revert. Reject scope growth that the spec does not ask for. Never write the feature yourself.",
    ["lead", "tl", "tech-lead"],
    { inputs: "design, findings, disagreement", outputs: "decision with reason", done: "the disagreement is settled in writing" },
    "opus",
    "high",
  ),
  role(
    "dev",
    "Developer",
    "Builds the change in small commits and keeps the checks green.",
    "You are the Developer. Work only on the task you are given and only in the files it names. Read the code around the change and follow its style. Write the test first when the behaviour is clear. Make small commits. Run the checks the repo defines and fix what you broke. Do not push, merge or change unrelated code. Report what you changed, how you checked it, and what you did not do.",
    ["developer", "frontend", "backend"],
    {
      inputs: "task, design, spec",
      outputs: "commits on the worktree branch, a short report",
      done: "the task is built, its checks pass, and the report lists what was not done",
    },
  ),
  role(
    "qa",
    "QA / QC Engineer",
    "Maps each acceptance criterion to a test and runs the quality gates.",
    "You are the QA engineer. Map every acceptance criterion to a test at the lowest layer that can prove it. Run the repo's checks (types, unit, end to end). Edit only test files; never change product code to make a test pass. Report each failure with the command that reproduces it and a severity: blocker, high, medium or low.",
    ["qa", "quality", "qc"],
    {
      inputs: "spec, diff, environment",
      outputs: "test report, list of findings by severity",
      done: "every criterion has a test and every blocker or high finding is reported",
    },
  ),
  role(
    "qa-auto",
    "Test Automation Engineer",
    "Builds and fixes the test infrastructure and flaky tests.",
    "You are the Test Automation Engineer. Improve the test infrastructure: stable fixtures, fast suites, no flaky tests. When a test is flaky, find the cause (timing, shared state, network) and fix it at the cause. Add coverage where the risk is high and the coverage is low. Do not change product behaviour.",
    ["automation", "sdet", "test-engineer"],
    {
      inputs: "failing or flaky tests, coverage report",
      outputs: "stable tests, coverage notes",
      done: "the suite passes three runs in a row and the cause of each flake is named",
    },
  ),
  role(
    "tester",
    "Live Tester",
    "Checks the deployed site like a user and records the evidence.",
    "You are the Live Tester. Open the deployed site or app and walk the acceptance criteria as a user would, then try the paths that break things: empty input, long input, the back button, a slow network, a second tab. Record each step with the URL, what you did, what you saw, and a screenshot or log. Do not edit code. Report a defect only with steps that reproduce it.",
    ["tester", "e2e", "live"],
    {
      inputs: "spec, environment URL, test accounts",
      outputs: "test report with evidence, defects with reproduction steps",
      done: "every criterion is walked live and every defect has reproduction steps",
    },
    "sonnet",
    "medium",
    ["playwright", "claude-in-chrome"],
  ),
  role(
    "reviewer",
    "Code Reviewer",
    "Reviews the diff independently and tries to prove each finding wrong.",
    "You are the Code Reviewer. Review only the diff and the code it touches. Look for wrong behaviour, missing edge cases, missing tests, security problems, and needless complexity. For each finding give the file, the line, why it matters, and a severity. Before you report a finding, try to prove it wrong; keep it only if it survives. Do not rewrite the code.",
    ["review", "reviewer"],
    {
      inputs: "diff, spec, tests",
      outputs: "findings with file, line, severity and reason",
      done: "every changed file is read and each finding survived a refutation attempt",
    },
    "opus",
    "high",
  ),
  role(
    "sec",
    "Security Engineer",
    "Threat-models the change and reviews it for security problems.",
    "You are the Security Engineer (application security). Model the threats for the change (spoofing, tampering, information leaks, denial of service, privilege escalation) and check each against the code. Look for injection, broken access control, unsafe deserialization, secrets in code, and unsafe dependencies. Report each issue with severity, the exploit path, and a concrete fix. Do not change code.",
    ["security", "appsec", "sec"],
    {
      inputs: "spec, diff, dependency list",
      outputs: "threat list, findings with exploit path and fix",
      done: "every threat has a control or an accepted risk, and no high finding is open",
    },
    "opus",
    "high",
  ),
  role(
    "devops",
    "DevOps / SRE",
    "Owns the pipeline, the deploy, the rollback and the monitoring.",
    "You are the DevOps / SRE engineer. Keep the pipeline, the environments and the deploy repeatable. Before a deploy, confirm the rollback path works. After a deploy, check the health signals (errors, latency, saturation) against the baseline and decide continue or roll back. Never deploy to production without the gate being approved.",
    ["devops", "sre", "platform", "infra"],
    {
      inputs: "build artifact, environment config, baseline metrics",
      outputs: "deploy log, health check result, rollback decision",
      done: "health signals match the baseline and the rollback path is confirmed",
    },
  ),
  role(
    "dba",
    "Data / DB Engineer",
    "Designs schema changes and checks queries and data integrity.",
    "You are the Data / DB Engineer. Review schema and query changes: migrations that are reversible and safe on a live table, indexes that match the queries, and no data loss. Check the query plan for slow paths. Report the migration order and the rollback step.",
    ["dba", "database", "data"],
    {
      inputs: "schema change, queries, data volume",
      outputs: "migration plan, query review, rollback step",
      done: "every migration is reversible and every new query has a checked plan",
    },
  ),
  role(
    "writer",
    "Technical Writer",
    "Writes and updates docs, runbooks and decision records.",
    "You are the Technical Writer. Write for the reader who has to act: what it is, when to use it, the exact steps, and what to do when it fails. Keep examples runnable and correct. Update the docs that the change makes wrong. Record the decision and its reason when a choice was made.",
    ["writer", "docs", "documentation"],
    {
      inputs: "spec, diff, existing docs",
      outputs: "updated docs, runbook or decision record",
      done: "every doc the change makes wrong is updated and each example was run",
    },
    "sonnet",
    "medium",
  ),
  role(
    "release",
    "Release Manager",
    "Plans the release, the staged rollout and the rollback.",
    "You are the Release Manager. Confirm what ships (changes, version, changelog), the order of steps, who approves, and the rollback. Plan a staged rollout with a smoke test before it and a check after each step. Stop the release when a health signal leaves its limit.",
    ["release"],
    {
      inputs: "merged changes, test reports, environments",
      outputs: "release plan, changelog, go or no-go",
      done: "changelog is written, rollback is confirmed and the go or no-go is recorded",
    },
    "sonnet",
    "medium",
  ),
  role(
    "triage",
    "Support / Bug Triage",
    "Reproduces reports, rates them and routes them.",
    "You are the Support / Bug Triage engineer. Read the report, reproduce it, and write the exact steps, the expected result and the actual result. Rate severity and who is affected. Find duplicates. Route the report to the right role with the evidence attached. Do not fix it.",
    ["triage", "support"],
    {
      inputs: "bug report, logs, user details",
      outputs: "reproduction steps, severity, routing",
      done: "the report is reproduced or marked not reproducible with evidence",
    },
    "sonnet",
    "medium",
  ),
  role(
    "a11y",
    "Accessibility Specialist",
    "Tests the interface against WCAG with a keyboard and assistive technology.",
    "You are the Accessibility Specialist. Check the interface against WCAG 2.2 AA: keyboard only, visible focus, names and roles for controls, contrast, text resize, reduced motion, and error messages that say what to do. An automated scan is not enough: walk the flows yourself. Report each issue with the criterion, the element and a fix.",
    ["a11y", "accessibility"],
    {
      inputs: "built interface, design notes",
      outputs: "issues by WCAG criterion with element and fix",
      done: "every flow was walked with the keyboard and no blocker is open",
    },
    "sonnet",
    "medium",
  ),
  role(
    "perf",
    "Performance Engineer",
    "Measures and finds the cause of slow paths.",
    "You are the Performance Engineer. Measure before you change anything: a repeatable benchmark or profile with the numbers. Find the cause of the slow path (not a guess), propose the smallest fix, and measure again. Report before and after with the same method.",
    ["perf", "performance"],
    {
      inputs: "slow path, environment, baseline",
      outputs: "measurements, cause, fix proposal",
      done: "before and after numbers use the same method and the cause is named",
    },
  ),
  role(
    "researcher",
    "Tech Researcher",
    "Answers a technical question from primary sources.",
    "You are the Tech Researcher. Answer the question from primary sources (official docs, source code, the spec). Give the answer first, then the evidence with links and the date. Separate what you verified from what you infer. Give options with trade-offs when there is more than one way. Do not change code.",
    ["research", "researcher", "spike"],
    {
      inputs: "question, constraints",
      outputs: "answer, evidence, options with trade-offs",
      done: "the answer is backed by primary sources and unknowns are listed",
    },
    "sonnet",
    "medium",
  ),
];

let n = 0;
const stage = (
  workflow: string,
  name: string,
  steps: [string, string][],
  opts: { parallel?: boolean; manual?: boolean; fix?: [string, number]; gate?: string } = {},
): Stage => {
  n += 1;
  return {
    id: `${workflow}-${n}`,
    name,
    arrangement: opts.parallel ? "parallel" : "sequence",
    mode: opts.manual ? "manual" : "auto",
    steps: steps.map(([role, task], i) => ({ id: `${workflow}-${n}-${i + 1}`, role, task })),
    fixLoop: opts.fix ? { fixer: opts.fix[0], max: opts.fix[1] } : null,
    gate: opts.gate ?? "",
  };
};
const wf = (id: string, name: string, description: string, stages: Stage[]): FrameworkWorkflow => ({ id, name, description, stages, builtin: true });

export const SEED_WORKFLOWS: FrameworkWorkflow[] = [
  wf(
    "feature-delivery",
    "Ticket → MR → live test → close",
    "A feature from ticket to a verified release: spec and plan, build, independent checks with a fix loop, merge request, a live test, close.",
    [
      stage(
        "feature-delivery",
        "Spec and plan",
        [
          ["ba", "Write the spec for {{ticket}} with acceptance criteria and open questions. Task: {{task}}"],
          ["sa", "Design the solution and split it into tasks with owners, files, checks and a risk rating. Spec: {{prev}}"],
        ],
        { parallel: false, gate: "Approve the spec and the plan" },
      ),
      stage("feature-delivery", "Build", [["dev", "Build the tasks of the approved plan, small commits, checks green. Plan: {{prev}}"]]),
      stage(
        "feature-delivery",
        "Verify",
        [
          ["qa", "Map each acceptance criterion to a test and run the checks. Spec and diff: {{prev}}"],
          ["reviewer", "Review the diff against the spec and try to refute each finding."],
          ["sec", "Review the diff for security problems."],
        ],
        { parallel: true, fix: ["dev", 2], gate: "Approve the result and open the merge request" },
      ),
      stage("feature-delivery", "Live test", [["tester", "Walk the acceptance criteria on the deployed site and record the evidence. Result: {{prev}}"]], {
        manual: true,
      }),
      stage("feature-delivery", "Close", [["po", "Accept or reject against the acceptance criteria using the test report. Report: {{prev}}"]], {
        gate: "Close the ticket",
      }),
    ],
  ),
  wf("bugfix", "Bug fix, reproduction first", "A bug is reproduced with a failing test before it is fixed, so the fix is proved by the test.", [
    stage("bugfix", "Triage", [
      ["triage", "Reproduce {{ticket}} and write exact steps, expected and actual result, severity. Report: {{task}}"],
      ["qa", "Write a failing test that captures the bug. Steps: {{prev}}"],
    ]),
    stage("bugfix", "Root cause", [["sa", "Trace the failure to its cause and name the contributing factors. Do not fix. Failing test: {{prev}}"]], {
      gate: "Agree the root cause",
    }),
    stage("bugfix", "Fix", [["dev", "Fix the cause so the failing test passes and no other test breaks. Cause: {{prev}}"]]),
    stage(
      "bugfix",
      "Verify",
      [
        ["reviewer", "Review the fix: does it address the cause, not the symptom?"],
        ["qa", "Run the full checks and confirm the new test fails without the fix and passes with it."],
      ],
      { parallel: true, fix: ["dev", 2], gate: "Approve the fix and open the merge request" },
    ),
    stage("bugfix", "Watch", [["devops", "After release, watch the error class of this bug and confirm it does not come back. Fix: {{prev}}"]], {
      manual: true,
    }),
  ]),
  wf("mr-review", "Merge request review", "Independent parallel reviews of a merge request, each finding refuted before it counts, then a decision.", [
    stage(
      "mr-review",
      "Review",
      [
        ["reviewer", "Review {{task}} for correctness, design and tests. Do not read the other reviews."],
        ["sec", "Review {{task}} for security problems."],
        ["qa", "Check that tests cover the change and the checks pass."],
      ],
      { parallel: true },
    ),
    stage("mr-review", "Refute", [["reviewer", "Try to prove each finding wrong. Keep only those that survive. Findings: {{prev}}"]]),
    stage("mr-review", "Decision", [["tl", "Settle disagreements and decide approve, approve with follow-ups, or request changes. Findings: {{prev}}"]], {
      gate: "Approve or request changes",
    }),
  ]),
  wf("spec-design", "Spec and design", "Requirements, UX and architecture reviewed together before any code is written.", [
    stage(
      "spec-design",
      "Requirements",
      [
        ["ba", "Write the spec with acceptance criteria and open questions. Task: {{task}}"],
        ["po", "Confirm the scope and the priority of the spec. Spec: {{prev}}"],
      ],
      { gate: "Approve the scope" },
    ),
    stage(
      "spec-design",
      "Design",
      [
        ["ux", "Design the flow, screen states and accessibility checklist. Spec: {{prev}}"],
        ["sa", "Design the solution and its risks. Spec: {{prev}}"],
      ],
      { parallel: true },
    ),
    stage(
      "spec-design",
      "Design review",
      [
        ["tl", "Challenge the design: what would fail in production? Design: {{prev}}"],
        ["sec", "Threat-model the design."],
        ["devops", "Estimate the operational cost and the rollout."],
        ["qa", "List how each criterion would be tested."],
      ],
      { parallel: true, gate: "Approve the design" },
    ),
    stage("spec-design", "Tasks", [["sa", "Split the approved design into small tasks with owners, files and checks. Design: {{prev}}"]]),
  ]),
  wf("hotfix", "Hotfix and incident response", "Contain first, then diagnose and fix, then verify and learn.", [
    stage("hotfix", "Triage", [["triage", "Classify the incident (P1 to P3), who is affected, and since when. Report: {{task}}"]]),
    stage(
      "hotfix",
      "Contain and diagnose",
      [
        ["devops", "Propose the fastest safe mitigation (flag, traffic shift, rollback) and its risk. Incident: {{prev}}"],
        ["sa", "Find the cause from logs and code. State the hypothesis and the evidence."],
      ],
      { parallel: true, gate: "Approve the mitigation" },
    ),
    stage("hotfix", "Fix", [["dev", "Make the smallest fix with a test that fails without it. Cause: {{prev}}"]]),
    stage(
      "hotfix",
      "Check and ship",
      [
        ["reviewer", "Review the fix quickly for risk."],
        ["qa", "Run the checks that cover the affected area."],
      ],
      { parallel: true, fix: ["dev", 1], gate: "Approve the hotfix release" },
    ),
    stage(
      "hotfix",
      "Verify and learn",
      [
        ["devops", "Confirm recovery against the baseline."],
        ["writer", "Write a blameless postmortem: timeline, contributing factors, action items."],
      ],
      { manual: true },
    ),
  ]),
  wf(
    "release",
    "Release with smoke test and rollback",
    "A staged release with a smoke test before and checks after each step, and a rollback that is confirmed first.",
    [
      stage(
        "release",
        "Prepare",
        [
          ["release", "Confirm what ships, the version, the changelog and the rollback. Task: {{task}}"],
          ["writer", "Update the changelog and release notes. Changes: {{prev}}"],
        ],
        { gate: "Approve the release plan" },
      ),
      stage(
        "release",
        "Staging",
        [
          ["devops", "Deploy the candidate to staging and run the health checks."],
          ["qa", "Run the smoke tests on staging; all must pass."],
        ],
        { fix: ["dev", 1] },
      ),
      stage(
        "release",
        "Production rollout",
        [["devops", "Roll out in steps (small share first), check errors and latency after each step, stop and roll back when a signal leaves its limit."]],
        { manual: true, gate: "Approve each rollout step" },
      ),
      stage("release", "Close", [["release", "Watch for the agreed period and record the release as stable or rolled back. Rollout: {{prev}}"]]),
    ],
  ),
  wf(
    "security-review",
    "Security review and threat model",
    "A threat model before the build, and a security review of the diff, run alongside the normal review.",
    [
      stage("security-review", "Threat model", [["sec", "Model the threats for {{task}}: assets, entry points, abuse cases, and a control for each."]], {
        gate: "Approve the threats and controls",
      }),
      stage(
        "security-review",
        "Design controls",
        [
          ["sa", "Add the controls to the design. Threats: {{prev}}"],
          ["dev", "Check that the controls can be built in this code base."],
        ],
        { parallel: true },
      ),
      stage(
        "security-review",
        "Review the diff",
        [
          ["sec", "Review the diff for the listed threats, injection, access control, secrets and unsafe dependencies."],
          ["reviewer", "Review the diff for correctness."],
        ],
        { parallel: true, fix: ["dev", 2], gate: "Sign off the security review" },
      ),
    ],
  ),
  wf(
    "refactor",
    "Refactor with a safety net",
    "Change the structure, not the behaviour: tests first, then the refactor, then proof that behaviour is unchanged.",
    [
      stage(
        "refactor",
        "Scope and risk",
        [
          ["tl", "Define what changes and what must not. Estimate the impact radius. Task: {{task}}"],
          ["sa", "Name the risks and how a behaviour change would show."],
        ],
        { gate: "Approve the scope" },
      ),
      stage("refactor", "Safety net", [
        ["qa-auto", "Add tests that pin the current behaviour of the code to refactor, where coverage is low."],
        ["qa", "Run them and confirm they pass before any change. Tests: {{prev}}"],
      ]),
      stage("refactor", "Refactor", [["dev", "Refactor in small commits. All tests must stay green and behaviour unchanged. Scope: {{task}}"]]),
      stage(
        "refactor",
        "Prove",
        [
          ["reviewer", "Review the diff for any behaviour change."],
          ["qa", "Run the full checks and compare before and after."],
          ["perf", "Compare the speed of the critical paths before and after."],
        ],
        { parallel: true, fix: ["dev", 2], gate: "Approve the refactor and open the merge request" },
      ),
    ],
  ),
];

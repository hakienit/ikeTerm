// Run: node --experimental-strip-types src/lib/roleSkills.check.ts
import { MAX_SKILL, MAX_STEP, embedSkills, refKey, skillRefsFor } from "./roleSkills.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const role = (id: string, skills?: { scope: "iketerm" | "global"; name: string }[]) => ({
  id,
  name: id,
  summary: "",
  instruction: "",
  mcp: [],
  avoidMcp: [],
  inputs: "",
  outputs: "",
  done: "",
  keys: [],
  skills,
});
const fw = {
  roles: [
    role("dev", [
      { scope: "iketerm", name: "export-csv" },
      { scope: "global", name: "review" },
    ]),
    role("qa"),
  ],
  repoSkills: { "/r/app": { dev: ["fe-conventions", "export-csv"], qa: ["fe-conventions"] } },
};

// a role carries its own skills in every repo, and a repo's skills only in that repo
eq(
  skillRefsFor(fw, "/r/app", "dev").map(refKey),
  ["iketerm:export-csv", "global:review", "repo:fe-conventions", "repo:export-csv"],
  "own first, then the repo's; the same name in another library is another skill",
);
eq(skillRefsFor(fw, "/r/other", "dev").map(refKey), ["iketerm:export-csv", "global:review"], "another repo: no repo skills");
eq(skillRefsFor(fw, "/r/app", "qa").map(refKey), ["repo:fe-conventions"], "a role with no skills of its own still gets the repo's");
eq(skillRefsFor(fw, "/r/app", "nobody"), [], "an unknown role");
eq(skillRefsFor({ roles: [role("dev")], repoSkills: undefined }, "/r/app", "dev"), [], "no skills at all");

// the block: each skill under its name and library
const a = embedSkills([
  { name: "a", scope: "iketerm", text: "Step 1\nStep 2" },
  { name: "b", scope: "global", text: "Be brief" },
]);
eq(a.text, "### a (iketerm)\nStep 1\nStep 2\n\n### b (global)\nBe brief", "two skills");
eq([a.cut, a.left], [[], []], "nothing cut");
eq(embedSkills([]).text, "", "no skills, no block");

// a long skill is cut and says so; too many leave the rest out and name them
const long = embedSkills([{ name: "big", scope: "global", text: "x".repeat(MAX_SKILL + 500) }]);
eq([long.cut, long.text.includes("[cut: 500 more characters not shown]")], [["big"], true], "a long skill is cut");
const many = embedSkills(Array.from({ length: 5 }, (_, i) => ({ name: `s${i}`, scope: "iketerm" as const, text: "y".repeat(5000) })));
eq(many.left, ["s2", "s3", "s4"], "two fit, the rest are named");
eq(many.text.length <= MAX_STEP + 200, true, "the block stays near the step limit");
eq(many.text.includes("[not shown, too long for one step: s2, s3, s4]"), true, "and the prompt says what is missing");
console.log("roleSkills ok");

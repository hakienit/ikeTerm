// Store steps ship together. The rules (each is a pair: a step that may not be released without its partner):
//  1. step 29 (the audit record, V1-2) needs step 30 (the cost of a Việc, V1-3): the PM decided on 2026-12-12 that step 30 raises the
//     store floor so a host of V1-2 never shows a short cost.
//  2. the agent definition table (`agent_defs`, V2-1) needs the column `executions.agent_version` (V2-2): a definition limit that is stored and
//     not enforced would mislead (docs/v2-agent-definitions-spec.md 3.3, 12.9). Keyed on the SQL, not on a step number (IKE-335 may add a step first).
// `node scripts/release-steps.check.mjs` checks src-tauri/src/host/store.rs; `--self` checks the rules on fixtures.
import { readFileSync } from "node:fs";

// a line of code, not a comment
const code = (src, re) => new RegExp(`^(?!\\s*//).*${re}`, "m").test(src);

export const missing = (src) => {
  const has = (n) => new RegExp(`INSERT INTO store_floor VALUES \\(${n},`).test(src);
  if (has(29) && !has(30)) return "store step 29 (V1-2) is in the store but step 30 (V1-3) is not: do not release (docs/v1-3-read-model-spec.md 3.13)";
  if (code(src, "CREATE TABLE (IF NOT EXISTS )?agent_defs") && !code(src, "ALTER TABLE executions ADD COLUMN agent_version"))
    return "the agent_defs table (V2-1) is in the store but executions.agent_version (V2-2) is not: do not release (docs/v2-agent-definitions-spec.md 3.3)";
  return "";
};

if (process.argv.includes("--self")) {
  const a = "INSERT INTO store_floor VALUES (28, 28);";
  const b = "INSERT INTO store_floor VALUES (29, 29);";
  const c = "INSERT INTO store_floor VALUES (30, 30);";
  const d1 = 'conn.execute("CREATE TABLE agent_defs (id TEXT)");';
  const d2 = 'conn.execute("ALTER TABLE executions ADD COLUMN agent_version INTEGER");';
  const ok =
    !missing(a) &&
    !missing(a + b + c) &&
    !!missing(a + b) &&
    !missing("") &&
    !!missing(d1) &&
    !missing(d1 + d2) &&
    !missing(a + b + c + d2) &&
    !missing("// CREATE TABLE agent_defs (a comment, not code)\n" + d2) &&
    !!missing('x\n"CREATE TABLE IF NOT EXISTS agent_defs (id TEXT)"') &&
    !!missing(d1 + "\n// ALTER TABLE executions ADD COLUMN agent_version (only a comment)\n") &&
    !missing("// ALTER TABLE executions ADD COLUMN agent_version\n");
  if (!ok) {
    console.error("release-steps self-check failed");
    process.exit(1);
  }
  console.log("release-steps self ok");
} else {
  const m = missing(readFileSync(new URL("../src-tauri/src/host/store.rs", import.meta.url), "utf8"));
  if (m) {
    console.error(m);
    process.exit(1);
  }
  console.log("release-steps ok");
}

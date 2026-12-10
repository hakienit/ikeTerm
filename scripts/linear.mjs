// Linear for the EM: create a ticket, set its state, comment, show one.
//   node scripts/linear.mjs create "<title>" "<description>" [Feature|Improvement|Bug] [parent IKE-NNN]
//   node scripts/linear.mjs state IKE-NNN todo|progress|review|done|canceled
//   node scripts/linear.mjs comment IKE-NNN "<text>"
//   node scripts/linear.mjs show IKE-NNN
// The key is read from the macOS Keychain item the app keeps (service "ikeTerm monitor", account "linear:api"), else from LINEAR_API_KEY,
// else from ~/.zshrc. It is never printed.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";

const TEAM = "ab440682-8b3f-4459-870b-a8104ca1fdd1"; // IKE
const PROJECT = "7dcbcd90-99bb-4511-b26a-b8e9fff84ab7"; // ikeTerm DEV
const STATE = {
  todo: "78c7df88-b15f-411d-aa8f-0ee5c82f04b8",
  progress: "f92b643b-9001-4e24-b111-bd3624909b3b",
  review: "66050532-38a6-4a4e-af30-d22b74a8b37e",
  done: "f9eb2238-9fb9-4289-9868-4b4af8f0cadf",
  canceled: "bf1eb904-598a-408a-b5db-bfeca39949fc",
};
const LABEL = {
  Feature: "d492fcb2-9747-401e-acea-f3d2f435e081",
  Improvement: "d2b787cb-0b44-44de-8e93-59f58b283420",
  Bug: "718b598c-b1a3-4072-adaf-2bba8b988d96",
};

function key() {
  if (process.platform === "darwin") {
    try {
      const k = execFileSync("security", ["find-generic-password", "-s", "ikeTerm monitor", "-a", "linear:api", "-w"], {
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 10000,
      })
        .toString()
        .trim();
      if (k) return k;
    } catch {}
  }
  if (process.env.LINEAR_API_KEY) return process.env.LINEAR_API_KEY;
  try {
    const m = readFileSync(`${homedir()}/.zshrc`, "utf8").match(/^(?:export\s+)?LINEAR_API_KEY=["']?([^"'\s]+)/m);
    if (m) return m[1];
  } catch {}
  throw new Error("LINEAR_API_KEY not found in the environment or ~/.zshrc");
}

async function gql(query, variables) {
  const r = await fetch("https://api.linear.app/graphql", {
    method: "POST",
    headers: { Authorization: key(), "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const j = await r.json();
  if (!r.ok || j.errors) throw new Error(JSON.stringify(j.errors ?? r.status));
  return j.data;
}

const idOf = async (identifier) => (await gql("query($id:String!){issue(id:$id){id}}", { id: identifier })).issue.id;

const [cmd, a, b, c, d] = process.argv.slice(2);
if (cmd === "create") {
  const input = {
    teamId: TEAM,
    projectId: PROJECT,
    stateId: STATE.progress,
    labelIds: [LABEL[c ?? "Feature"]],
    title: a,
    description: b ?? "",
    ...(d ? { parentId: await idOf(d) } : {}),
  };
  const made = await gql("mutation($i:IssueCreateInput!){issueCreate(input:$i){issue{identifier url}}}", { i: input });
  console.log(made.issueCreate.issue.identifier, made.issueCreate.issue.url);
} else if (cmd === "state" && STATE[b]) {
  await gql("mutation($id:String!,$s:String!){issueUpdate(id:$id,input:{stateId:$s}){success}}", { id: await idOf(a), s: STATE[b] });
  console.log(a, "->", b);
} else if (cmd === "comment") {
  await gql("mutation($id:String!,$t:String!){commentCreate(input:{issueId:$id,body:$t}){success}}", { id: await idOf(a), t: b });
  console.log(a, "commented");
} else if (cmd === "show") {
  const d = await gql("query($id:String!){issue(id:$id){identifier title state{name} url description}}", { id: a });
  console.log(`${d.issue.identifier} [${d.issue.state.name}] ${d.issue.title}\n${d.issue.url}\n${d.issue.description ?? ""}`);
} else {
  console.error("usage: create <title> <desc> [label] | state <ID> <state> | comment <ID> <text> | show <ID>");
  process.exit(2);
}

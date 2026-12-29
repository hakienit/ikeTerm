/**
 * A worktree folder name and branch from what the user typed. A pasted Jira, GitLab or GitHub link becomes its key
 * (DEMO-412, mr-214, issue-88, pr-12); free text becomes a lowercase slug without accents. The folder name only uses
 * letters, digits, '-', '_' and '.', and does not start with '-' or '.', as the Rust side requires.
 */
export function workspaceName(input: string): { name: string; branch: string } {
  const text = input.trim();
  const link = /^https?:\/\//.test(text) ? text : "";
  const key =
    /\/browse\/([A-Z][A-Z0-9]+-\d+)/.exec(link)?.[1] ??
    (/\/merge_requests\/(\d+)/.exec(link) && `mr-${/\/merge_requests\/(\d+)/.exec(link)![1]}`) ??
    (/\/pull\/(\d+)/.exec(link) && `pr-${/\/pull\/(\d+)/.exec(link)![1]}`) ??
    (/\/issues\/(\d+)/.exec(link) && `issue-${/\/issues\/(\d+)/.exec(link)![1]}`) ??
    null;
  if (key) return { name: key, branch: /^[A-Z]/.test(key) ? `fix/${key}` : key };
  const slug = (link ? "" : text)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 60);
  return { name: slug, branch: slug };
}

const CONSONANTS = "bcdfghjklmnprstvz";
const VOWELS = "aeiou";
/**
 * A made-up word for a workspace the user did not name: 4 to 8 lowercase letters, consonants and vowels taking turns so
 * it reads as a word (`kelomi`, `vatro`). Never one of `taken` (folder names already used).
 */
export function autoName(taken: string[], pick = Math.random): string {
  const at = (s: string) => s[Math.floor(pick() * s.length)];
  for (;;) {
    const length = 4 + Math.floor(pick() * 5);
    let vowel = pick() < 0.3;
    let word = "";
    while (word.length < length) {
      word += at(vowel ? VOWELS : CONSONANTS);
      vowel = !vowel;
    }
    if (!taken.includes(word)) return word;
  }
}

/** A branch name from the session's title (what Claude Code calls the task): a slug of at most 40 letters, cut at a word. */
export function branchFromTopic(topic: string): string {
  const slug = workspaceName(topic).name;
  if (slug.length <= 40) return slug;
  const cut = slug.slice(0, 40);
  return cut.includes("-") ? cut.slice(0, cut.lastIndexOf("-")) : cut;
}

const AUTO_RENAME_KEY = "iketerm.autoRenameBranch";
/** Whether branches ikeTerm named itself are renamed after the agent starts work. On unless turned off. */
export function autoRenameOn(): boolean {
  try {
    return localStorage.getItem(AUTO_RENAME_KEY) !== "off";
  } catch {
    return true;
  }
}
export function setAutoRename(on: boolean) {
  localStorage.setItem(AUTO_RENAME_KEY, on ? "on" : "off");
}

const PRIMARY_SYNC_KEY = "iketerm.primarySync";
/** Whether each repo's primary worktree follows its upstream (fetch and fast-forward). On unless turned off. */
export function primarySyncOn(): boolean {
  try {
    return localStorage.getItem(PRIMARY_SYNC_KEY) !== "off";
  } catch {
    return true;
  }
}
export function setPrimarySync(on: boolean) {
  localStorage.setItem(PRIMARY_SYNC_KEY, on ? "on" : "off");
}

// Run: node --experimental-strip-types src/lib/secretStore.check.ts
import { needsCare, savedText, showRetry, showSwitch, tokensReadable, viewKey, viewLines, type SecretStoreState, type StoreView } from "./secretStore.ts";
import { translate } from "./translate.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const vi = (k: string, p?: Record<string, string | number>) => translate("vi", k, p);
const en = (k: string, p?: Record<string, string | number>) => translate("en", k, p);
const st = (kind: SecretStoreState["kind"], reason?: SecretStoreState["reason"], extra: Partial<SecretStoreState> = {}): SecretStoreState => ({
  kind,
  reason,
  inFile: false,
  pending: 0,
  ...extra,
});
const ready = (state: SecretStoreState | null): StoreView => ({ phase: "ready", state });

// data-state
eq(viewKey({ phase: "loading" }), "loading", "key loading");
eq(viewKey({ phase: "error", error: "x" }), "error", "key error");
eq(viewKey(ready(null)), "nocap", "key no cap");
eq(viewKey(ready(st("keychain"))), "keychain", "key keychain");
eq(viewKey(ready(st("unavailable", "locked"))), "unavailable:locked", "key locked");
eq(viewKey(ready(st("file", "linux"))), "file:linux", "key file linux");

// every state has a line, the English one differs, and a placeholder is filled
const all: StoreView[] = [
  { phase: "loading" },
  { phase: "error", error: "host offline" },
  ready(null),
  ready(st("keychain")),
  ready(st("keychain", undefined, { pending: 2 })),
  ready(st("credman")),
  ready(st("absent")),
  ready(st("unavailable", "locked")),
  ready(st("file", "linux")),
  ready(st("file", "switch", { inFile: true })),
  ready(st("file", "legacy")),
  ready(st("file", "unreadable")),
];
const seen = new Set<string>();
for (const v of all) {
  const lines = viewLines(v, vi);
  eq(lines.length > 0 && lines.every((l) => l.trim() !== "" && !l.includes("{")), true, `lines of ${viewKey(v)}`);
  const english = viewLines(v, en);
  eq(
    english.every((l, i) => l !== lines[i] && !/[ăâêôơưđàáạảãèéẹẻẽìíịỉĩòóọỏõùúụủũỳýỵỷỹ]/i.test(l)),
    true,
    `English of ${viewKey(v)}: ${english.join(" | ")}`,
  );
  seen.add(lines[0]);
}
eq(seen.size >= 10, true, "the states have their own lines");
eq(viewLines(ready(st("keychain", undefined, { pending: 3 })), vi)[1].includes("3"), true, "pending count shown");
eq(viewLines(ready(st("keychain")), vi).length, 1, "no pending line at zero");
// another machine is "host này", this one "máy này"
for (const s of [st("keychain"), st("credman"), st("file", "linux"), st("file", "switch"), st("keychain", undefined, { pending: 3 })])
  eq(viewLines(ready(s), vi, true).join(" ").includes("máy này"), false, `remote ${viewKey(ready(s))}`);
eq(viewLines(ready(st("keychain")), vi, true), ["Token của host này nằm trong kho khóa của hệ thống."], "the remote host's");
eq(viewLines({ phase: "error", error: "host offline" }, vi)[0].includes("host offline"), true, "error cause shown");
eq(viewLines(ready(st("unavailable", "locked")), vi)[0].includes("hộp thoại"), true, "locked text names the dialog that can stay");
eq(viewLines(ready(st("absent")), vi), ["Không có kho khóa, chưa lưu token."], "absent text");

// retry
eq(showRetry(st("unavailable", "locked")), true, "retry when unavailable");
eq(showRetry(st("keychain", undefined, { pending: 1 })), true, "retry while tokens wait");
eq(showRetry(st("keychain")), false, "no retry on a working store");
eq(showRetry(st("absent")), false, "no retry when absent");
eq(showRetry(null), false, "no retry on an old host");

// switch
eq(showSwitch(st("absent")), true, "switch when absent");
eq(showSwitch(st("unavailable", "locked")), true, "switch when unavailable");
eq(showSwitch(st("file", "switch", { inFile: true })), true, "switch when on");
eq(showSwitch(st("file", "legacy")), true, "switch with a legacy file");
eq(showSwitch(st("keychain")), false, "no switch on a working store");
eq(showSwitch(st("credman")), false, "no switch on Windows");
eq(showSwitch(st("file", "linux")), false, "no switch on Linux");
eq(showSwitch(st("file", "unreadable")), false, "no switch on a damaged file");
eq(showSwitch(null), false, "no switch on an old host");

// a boolean token: the cause comes before "not saved"
eq(savedText(true, null, "ok", "none"), "ok", "saved");
eq(savedText(false, null, "ok", "none"), "none", "not saved");
eq(savedText(false, "kho khóa đang khóa", "ok", "none"), "kho khóa đang khóa", "cause before not saved");
eq(savedText(undefined, undefined, "ok", "none"), "none", "old host");

// care and fence
eq(needsCare(ready(st("keychain"))), false, "keychain is calm");
eq(needsCare(ready(st("unavailable", "locked"))), true, "locked needs care");
eq(needsCare({ phase: "loading" }), false, "loading is calm");
eq(tokensReadable(null, undefined), false, "fenced");
eq(tokensReadable(null, []), false, "fenced, nothing widened");
eq(tokensReadable("sandbox off", []), true, "unfenced");
eq(tokensReadable(null, ["a: b"]), true, "widened");

console.log("secretStore ok");

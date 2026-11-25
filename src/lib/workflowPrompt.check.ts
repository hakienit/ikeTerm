// Run: node --experimental-strip-types src/lib/workflowPrompt.check.ts
import { translate } from "./translate.ts";
import { workflowPrompt } from "./workflowPrompt.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const feature = { name: "feature", whenToUse: "After the PM approved the spec. Args: { ticket }" };

eq(
  workflowPrompt((k, p) => translate("vi", k, p), feature, " Thêm nút xuất CSV "),
  [
    'Chạy workflow "feature" của repo bằng công cụ Workflow (name: "feature").',
    "Việc cần làm: Thêm nút xuất CSV",
    "Dựng args đúng theo whenToUse của workflow: After the PM approved the spec. Args: { ticket }",
    "Thiếu thông tin bắt buộc cho args thì hỏi tôi trước khi chạy, không đoán.",
  ].join("\n"),
  "vi prompt names the workflow, the task, the args rule and the ask-first rule",
);
eq(
  workflowPrompt((k, p) => translate("en", k, p), feature, "Add a CSV export").split("\n"),
  [
    'Run the repo\'s workflow "feature" with the Workflow tool (name: "feature").',
    "Task: Add a CSV export",
    "Build its args exactly as the workflow's whenToUse says: After the PM approved the spec. Args: { ticket }",
    "If a required arg is missing, ask me before running; do not guess.",
  ],
  "en prompt",
);
eq(workflowPrompt((k, p) => translate("en", k, p), { name: "x", whenToUse: null }, "t").split("\n").length, 3, "no whenToUse line without whenToUse");

type Say = (key: string, params?: Record<string, string | number>) => string;

/**
 * The prompt that starts one of a repo's own workflows: name it, give the task, and have Claude build the args from the
 * workflow's `whenToUse` (the one place a script states them). Claude asks before guessing a required arg.
 */
export function workflowPrompt(say: Say, workflow: { name: string; whenToUse: string | null }, task: string): string {
  const when = workflow.whenToUse?.trim();
  return [
    say("Chạy workflow \"{name}\" của repo bằng công cụ Workflow (name: \"{name}\").", { name: workflow.name }),
    say("Việc cần làm: {task}", { task: task.trim() }),
    when ? say("Dựng args đúng theo whenToUse của workflow: {when}", { when }) : "",
    say("Thiếu thông tin bắt buộc cho args thì hỏi tôi trước khi chạy, không đoán."),
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Why git would refuse this branch name (`git check-ref-format`), or null when it is fine. Checked before the dialog closes, so a
 * wrong name stays in its field to be fixed instead of being lost with the dialog.
 */
export function branchNameProblem(name: string): string | null {
  const n = name.trim();
  if (n === "") return null; // empty is the dialog's own "nothing yet", not a mistake
  if (/[\s~^:?*[\\\u0000-\u001f\u007f]/.test(n)) return "Tên branch không được có dấu cách hay ký tự ~ ^ : ? * [ \\.";
  if (n.includes("..") || n.includes("@{") || n === "@" || n.includes("//")) return "Tên branch không được có .. @{ hay //.";
  if (/^[-./]/.test(n) || /[/.]$/.test(n) || n.endsWith(".lock") || /\/\./.test(n) || /\.lock\//.test(n))
    return "Tên branch không được bắt đầu bằng - . / hay kết thúc bằng / . .lock.";
  return null;
}

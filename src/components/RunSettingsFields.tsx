import { ChevronRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioCard, RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { PickSelect } from "@/components/PickSelect";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { DEFAULT_SECONDS, DEFAULT_TURNS, type PermLevel, type RunSettings, settingsErrors } from "@/lib/workflows";

export const MODELS = ["opus", "sonnet", "haiku", "fable"];
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
export const LEVELS: [PermLevel, string, string][] = [
  ["read", "Chỉ đọc", "Đọc và tìm trong tệp. Không sửa tệp, không chạy lệnh."],
  ["edit", "Cho sửa tệp", "Thêm: sửa và tạo tệp trong thư mục. Vẫn không chạy lệnh."],
  ["run", "Cho chạy lệnh", "Thêm: sửa tệp và chạy đúng những lệnh bạn liệt kê."],
];

/** The permission level of a run (three levels), the commands of the highest, and the limits and model under "Nâng cao". Shared by Run workflow and a new Task; a Task has no effort and no steps. */
export function RunSettingsFields({
  set,
  change,
  errors,
  task = false,
  limit = null,
}: {
  set: RunSettings;
  change: (p: Partial<RunSettings>) => void;
  errors: ReturnType<typeof settingsErrors>;
  task?: boolean;
  /** The permissions approved for the extension the workflow came with: no level above them. */
  limit?: { id: string; level: PermLevel; commands?: string[] } | null;
}) {
  const over = (l: PermLevel) => !!limit && LEVELS.findIndex(([x]) => x === l) > LEVELS.findIndex(([x]) => x === limit.level);
  return (
    <>
      <div className="grid gap-1.5">
        <span className="font-semibold">{tr("Các bước được làm gì trong thư mục")}</span>
        <RadioGroup
          value={set.level}
          onValueChange={(level) => change({ level: level as PermLevel })}
          aria-label={tr("Các bước được làm gì trong thư mục")}
          className="gap-1.5"
        >
          {LEVELS.map(([id, name, hint]) => (
            <RadioCard key={id}>
              <RadioGroupItem value={id} className="mt-1" disabled={over(id)} />
              <span>
                <span className="font-semibold">{tr(name)}</span>
                <br />
                <span className="text-xs text-muted-foreground">{tr(hint)}</span>
              </span>
            </RadioCard>
          ))}
        </RadioGroup>
        {limit && (
          <span className="text-xs text-muted-foreground" data-testid="run-ext-limit">
            {tr("Quy trình của phần mở rộng {id}: chỉ trong quyền đã duyệt cho nó.", { id: limit.id })}
            {limit.commands?.length ? ` ${tr("Lệnh: {list}.", { list: limit.commands.join(", ") })}` : ""}
          </span>
        )}
        {set.level === "read" && (
          <span className="text-xs text-muted-foreground">{tr("Chỉ đọc nên vòng sửa không sửa được gì: chọn Cho sửa tệp nếu quy trình có vòng sửa.")}</span>
        )}
        {set.level === "run" && (
          <div className="grid gap-1">
            <span className="text-xs font-semibold">
              {tr("Lệnh được chạy")} <span className="font-normal text-muted-foreground">· {tr("mỗi lệnh một dòng, dạng mẫu của Claude")}</span>
            </span>
            <Textarea
              rows={4}
              className="font-mono text-xs"
              value={set.commands}
              aria-label={tr("Lệnh được chạy")}
              aria-invalid={errors.commandLine !== undefined}
              placeholder={"Bash(git status)\nBash(npm test)"}
              onChange={(e) => change({ commands: e.target.value })}
            />
            {errors.commandLine !== undefined ? (
              <span className="text-xs text-destructive">
                {tr("Dòng {n} không phải mẫu lệnh dạng Bash(...), hoặc cho chạy mọi lệnh.", { n: errors.commandLine })}
              </span>
            ) : (
              <span className="text-xs text-muted-foreground">
                {tr("Lệnh không có trong danh sách bị từ chối. Bash(git diff:*) cho mọi lệnh bắt đầu bằng git diff. Để trống thì mức này giống Cho sửa tệp.")}
              </span>
            )}
          </div>
        )}
      </div>
      <Collapsible asChild>
        <Card size="sm" className="group py-2">
          <CollapsibleTrigger className="flex w-full cursor-pointer items-center gap-1.5 rounded-md text-left font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
            {tr("Nâng cao")}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className={cn("mt-2.5 grid gap-2.5", task ? "grid-cols-3" : "grid-cols-4")}>
              <Label className="grid gap-1 text-xs font-normal leading-normal text-muted-foreground">
                {task ? tr("Số lượt") : tr("Số lượt mỗi bước")}
                <Input
                  inputMode="numeric"
                  value={set.turns}
                  placeholder={String(DEFAULT_TURNS)}
                  aria-invalid={!!errors.turns}
                  onChange={(e) => change({ turns: e.target.value })}
                />
                {errors.turns && <span className="text-destructive">{tr("Từ 1 đến 200.")}</span>}
              </Label>
              <Label className="grid gap-1 text-xs font-normal leading-normal text-muted-foreground">
                {task ? tr("Thời gian (giây)") : tr("Thời gian mỗi bước (giây)")}
                <Input
                  inputMode="numeric"
                  value={set.seconds}
                  placeholder={String(DEFAULT_SECONDS)}
                  aria-invalid={!!errors.seconds}
                  onChange={(e) => change({ seconds: e.target.value })}
                />
                {errors.seconds && <span className="text-destructive">{tr("Từ 10 đến 7200.")}</span>}
              </Label>
              <Label className="grid gap-1 text-xs font-normal leading-normal text-muted-foreground">
                {tr("Model")}
                <PickSelect
                  label={tr("Model")}
                  value={set.model}
                  onChange={(model) => change({ model })}
                  options={[["", tr("Mặc định của Claude")], ...MODELS.map((m) => [m, m] as const)]}
                />
              </Label>
              {!task && (
                <Label className="grid gap-1 text-xs font-normal leading-normal text-muted-foreground">
                  {tr("Effort")}
                  <PickSelect
                    label={tr("Effort")}
                    value={set.effort}
                    onChange={(effort) => change({ effort })}
                    options={[["", tr("Theo role")], ...EFFORTS.map((m) => [m, m] as const)]}
                  />
                </Label>
              )}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {task
                ? tr("Để trống ô nào thì dùng mặc định.")
                : tr(
                    "Để trống ô nào thì dùng mặc định. Mỗi bước nhận đúng giới hạn này, không phải cả lần chạy. Effort: mức suy nghĩ của Claude cho mỗi bước; Theo role dùng effort ghi ở từng role trong Framework.",
                  )}
            </p>
          </CollapsibleContent>
        </Card>
      </Collapsible>
    </>
  );
}

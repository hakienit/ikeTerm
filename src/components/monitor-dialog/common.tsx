/** What the monitor wizard's steps share: the steps, the events each kind and tool offers, and the select and choice controls. */
import { ChevronDown } from "lucide-react";
import { KIND_META } from "@/components/MonitorPanel";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { tr } from "@/lib/i18n";
import { type Integrations, type Monitor, type MonitorKind, type MonitorTool } from "@/lib/monitor";
import { cn } from "@/lib/utils";

/** Kinds in the order the dialog shows them; the last three come later. */
export const KINDS: { id: MonitorKind | "error" | "local" | "agent"; desc: string; tools: MonitorTool[]; soon?: boolean }[] = [
  { id: "issue", desc: "Assign cho tôi, đổi status (Reopened, To Do), comment mới.", tools: ["jira", "linear", "gitlab", "github"] },
  { id: "review", desc: "Tôi được giao review, comment mới, approve hay yêu cầu sửa.", tools: ["gitlab", "github"] },
  { id: "ci", desc: "Pipeline MR fail/pass, MR merged, pipeline nhánh đích pass (đã deploy).", tools: ["gitlab", "github"] },
  { id: "cron", desc: "Gửi prompt cố định theo giờ, kèm output của một lệnh nếu muốn.", tools: ["cron"] },
  { id: "custom", desc: "Lệnh bất kỳ in JSON [{id, state, title, url}]. Item mới hoặc đổi state là sự kiện.", tools: ["shell"] },
  { id: "error", desc: "Issue Sentry mới, lỗi cũ quay lại.", tools: ["sentry"] },
  { id: "local", desc: "File log khớp mẫu, URL health không trả lời.", tools: ["shell"] },
  { id: "agent", desc: "Một tab xong, kẹt hoặc cần bạn thì báo tab khác.", tools: ["agent"] },
];

/** Event keys per template, with the label and whether a new monitor starts with it on. */
export function eventChoices(kind: MonitorKind, tool: MonitorTool): [string, string, string, boolean][] {
  if (kind === "error")
    return [
      ["new", tr("Lỗi mới"), "", true],
      ["regressed", tr("Lỗi đã resolve quay lại"), "", true],
      ["escalating", tr("Lỗi tăng mạnh"), "", false],
    ];
  if (kind === "ci")
    return [
      ["fail", tr("Pipeline fail"), tr("pipeline của MR hoặc PR của tôi"), true],
      ["pass", tr("Pipeline pass"), "", false],
      ["merged", tr("MR/PR được merge"), "", true],
      ["deployed", tr("Pipeline nhánh đích pass"), tr("đã deploy: bắt đầu test và handback"), true],
    ];
  if (kind === "review")
    return [
      ["new", tr("Tôi được giao review"), "", true],
      ...(tool === "gitlab" ? ([["comment", tr("Comment mới"), "", true]] as [string, string, string, boolean][]) : []),
      ["status", tr("Đổi trạng thái review hoặc merge"), "", true],
    ];
  if (tool === "linear")
    return [
      ["new", tr("Issue mới assign cho tôi"), "", true],
      ["status", tr("Đổi status"), tr("Todo → In Progress, In Review → Done…"), true],
    ];
  if (tool === "jira")
    return [
      ["new", tr("Item mới khớp JQL"), tr("ví dụ bug mới assign cho tôi"), true],
      ["status", tr("Đổi status"), tr("To Do → In Progress, In QA → Reopened…"), true],
    ];
  return [
    ["new", tr("Issue mới assign cho tôi"), "", true],
    ["status", tr("Đổi nhãn"), "", true],
    ["comment", tr("Comment mới"), "", false],
  ];
}

export const JQL_PRESETS: [string, string][] = [
  ["Bug của tôi chưa xong", "assignee = currentUser() AND type = Bug AND statusCategory != Done"],
  ["Bug To Do / Reopened", 'assignee = currentUser() AND type = Bug AND status in ("To Do", Reopened)'],
  ["Mọi task của tôi", "assignee = currentUser() AND statusCategory != Done"],
];

export const EVERY: [number, string][] = [
  [60, "1 phút"],
  [120, "2 phút"],
  [300, "5 phút"],
  [900, "15 phút"],
];

export const STEPS = ["Project", "Loại", "Tool", "Params", "Đích & cách gửi", "Chạy thử"];

/** Kinds without event checkboxes: they report every change. */
export const NO_EVENTS: MonitorKind[] = ["cron", "custom", "local", "agent"];

export const BATCH: [string, string][] = [
  ["0", "Không gộp"],
  ["60", "1 phút"],
  ["300", "5 phút"],
  ["900", "15 phút"],
];

export type TabChoice = { id: string; title: string; sessionId: string | null };

export type Props = {
  repos: string[];
  edit: Monitor | null;
  /** A new monitor that starts with this repo chosen and the wizard on its kind step. */
  seed?: { repo: string } | null;
  /** ikeTerm's workflows an issue monitor may run its new issues with. */
  workflows?: { id: string; name: string }[];
  cfg: Integrations;
  /** Signed-in state of each tool; Jira counts once a site and its token are saved. */
  ready: Record<MonitorTool, boolean>;
  tabsOf: (repo: string) => TabChoice[];
  /** Whether a tab runs with --dangerously-skip-permissions; such a target defaults to the inbox. */
  skipsPermissions: (tabId: string) => boolean;
  /** Saves; a monitor a host runs is saved there, and the form stays open on an error. */
  onSave: (m: Monitor) => void | Promise<void>;
  onSettings: () => void;
  onClose: () => void;
  /** The hosts that may run a monitor with the app closed (IKE-198): this machine's first. None: the app runs it. */
  hosts?: { id: string; name: string }[];
};

export function Select<T extends string>({
  value,
  options,
  onChange,
  label,
  id,
}: {
  value: T | null;
  options: [T, string, string?][];
  onChange: (v: T) => void;
  label?: string;
  id?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button id={id} variant="outline" className="w-full justify-between font-normal">
          <span className="truncate">{options.find(([v]) => v === value)?.[1] ?? tr("Chọn…")}</span>
          <ChevronDown className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-(--radix-dropdown-menu-trigger-width)">
        {label && <DropdownMenuLabel>{label}</DropdownMenuLabel>}
        <DropdownMenuRadioGroup value={value ?? ""} onValueChange={(v) => onChange(v as T)}>
          {options.map(([v, text, hint]) => (
            <DropdownMenuRadioItem key={v} value={v}>
              {text}
              {hint && <span className="ml-auto pl-4 text-xs text-muted-foreground">{hint}</span>}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function Choice({
  checked,
  onClick,
  disabled,
  icon,
  title,
  desc,
  tag,
}: {
  checked: boolean;
  onClick: () => void;
  disabled?: boolean;
  icon: React.ReactNode;
  title: string;
  desc: React.ReactNode;
  tag?: string;
}) {
  return (
    <Button
      type="button"
      variant="row"
      size="row"
      role="radio"
      aria-checked={checked}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "grid grid-cols-[auto_1fr] items-start gap-x-2.5 gap-y-0.5 transition-colors",
        checked && "border-primary bg-primary/10 ring-1 ring-primary hover:border-primary",
      )}
    >
      <span className="row-span-2">{icon}</span>
      <span className="flex flex-wrap items-center gap-1.5 text-(length:--text-compact) font-semibold">
        {title}
        {tag && <span className="rounded-[5px] bg-muted px-1.5 text-(length:--text-2xs) font-medium text-muted-foreground">{tag}</span>}
      </span>
      <span className="text-xs leading-snug text-muted-foreground">{desc}</span>
    </Button>
  );
}

export const Label = ({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) => (
  <label htmlFor={htmlFor} className="text-(length:--text-compact) font-medium">
    {children}
  </label>
);

export function KindIconGlyph({ kind }: { kind: MonitorKind }) {
  const Icon = KIND_META[kind].icon;
  return <Icon className="size-4" />;
}

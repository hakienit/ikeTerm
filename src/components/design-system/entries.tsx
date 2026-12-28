import { useState, type ReactNode } from "react";
import { Bell, ChevronRight, Plus, Trash2 } from "lucide-react";
import { StatusPill } from "@/components/AgentStatus";
import { ChatLog } from "@/components/Chat";
import { PickSelect } from "@/components/PickSelect";
import { FileIcon, FolderIcon } from "@/components/changes/common";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { CodeBlock } from "@/components/ui/code-block";
import { Floating } from "@/components/ui/floating";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Label } from "@/components/ui/label";
import { RadioCard, RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** One thing the user can change on a component's page: the value shows in the canvas and in the sample code. */
export type Control =
  | { name: string; kind: "select"; options: readonly string[]; value: string }
  | { name: string; kind: "text"; value: string }
  | { name: string; kind: "bool"; value: boolean };
export type Vals = Record<string, string | boolean>;
export type Guide = { good: boolean; title: string; text: string; node: ReactNode };
export type Entry = {
  id: string;
  group: "Component" | "Mẫu ghép";
  label: string;
  intro: string;
  controls: Control[];
  render: (v: Vals) => ReactNode;
  code: (v: Vals) => string;
  /** Every variant at every size, when the component has them. */
  matrix?: () => ReactNode;
  guide: Guide[];
};

export const VARIANTS = ["default", "secondary", "outline", "ghost", "destructive", "link"] as const;
export const SIZES = ["xs", "sm", "default", "lg"] as const;
const select = (name: string, options: readonly string[], value = options[0]): Control => ({ name, kind: "select", options, value });
const text = (name: string, value: string): Control => ({ name, kind: "text", value });
const SIZES4 = ["xs", "sm", "default", "lg"] as const;
const SIZES3 = ["sm", "default", "lg"] as const;
const bool = (name: string, value = false): Control => ({ name, kind: "bool", value });
const attrs = (pairs: [string, unknown, unknown?][]) =>
  pairs
    .filter(([, v, d]) => v !== d && v !== false && v !== "")
    .map(([k, v]) => (v === true ? ` ${k}` : ` ${k}="${v}"`))
    .join("");

function SegDemo({ size, options }: { size: "xs" | "sm" | "default" | "lg"; options: string }) {
  const items = options
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const [v, setV] = useState(items[0] ?? "");
  return <Segmented label={tr("Mẫu Segmented")} size={size} value={v} onChange={setV} options={items.map((i) => [i, i] as const)} />;
}
function PickDemo({ disabled, size = "sm" }: { disabled: boolean; size?: "xs" | "sm" | "default" | "lg" }) {
  const [v, setV] = useState("a");
  return (
    <PickSelect
      label={tr("Mẫu PickSelect")}
      className="w-64"
      disabled={disabled}
      size={size}
      value={v}
      onChange={setV}
      options={[
        ["a", "Ticket → MR → live test → close"],
        ["b", "Bug fix, reproduction first"],
        ["c", "Spec and design"],
      ]}
    />
  );
}
function ToggleDemo({ kind, label, disabled, size = "default" }: { kind: string; label: string; disabled: boolean; size?: "sm" | "default" | "lg" }) {
  const [on, setOn] = useState(true);
  const [radio, setRadio] = useState("a");
  return (
    <Label className="flex items-center gap-2 text-sm font-normal">
      {kind === "Checkbox" && <Checkbox size={size} checked={on} disabled={disabled} onCheckedChange={(v) => setOn(v === true)} />}
      {kind === "Switch" && <Switch size={size} checked={on} disabled={disabled} onCheckedChange={setOn} />}
      {kind === "Radio" && (
        <RadioGroup value={radio} onValueChange={setRadio} className="flex">
          <RadioGroupItem size={size} value="a" disabled={disabled} />
        </RadioGroup>
      )}
      {label}
    </Label>
  );
}

const stat = (v: string, tone: string) => (
  <Card size="default" className="w-56">
    <div
      className={cn(
        "text-2xl font-bold",
        tone === "busy" && "text-state-busy",
        tone === "error" && "text-state-error",
        tone === "waiting" && "text-state-waiting",
      )}
    >
      {v}
    </div>
    <div className="text-xs text-muted-foreground">{tr("Tỷ lệ lỗi · mục tiêu dưới {target}", { target: "1,0%" })}</div>
  </Card>
);

const SAMPLE_CHAT = [
  { role: "user", text: "Sửa lỗi chữ tràn ở thẻ Bảng việc.", at: "2026-11-26T09:00:00Z" },
  { role: "tool", text: "Read src/components/TasksView.tsx" },
  { role: "tool", text: "Edit src/components/TasksView.tsx" },
  { role: "assistant", text: "Đã sửa: thẻ dùng `Button` variant **row**, chữ xuống dòng.", at: "2026-11-26T09:01:00Z" },
];

const longCard = (wrap: boolean) => (
  <div className={cn("w-56 rounded-lg border p-2 text-xs", !wrap && "whitespace-nowrap")}>
    <b>HBA-482 Nhân viên thuộc department L1–L3 vẫn hiển thị trong office card</b>
    <div className="text-muted-foreground">Jira · ikeTerm</div>
  </div>
);

const FILE_SAMPLES = [
  "App.tsx",
  "index.ts",
  "main.rs",
  "app.py",
  "server.go",
  "util.js",
  "style.css",
  "index.html",
  "data.json",
  "README.md",
  "config.yml",
  "run.sh",
  "query.sql",
  "logo.png",
  ".env.local",
  "package-lock.json",
  ".gitignore",
  "package.json",
  "Cargo.toml",
  "Dockerfile",
  "vite.config.ts",
  "tsconfig.json",
  "LICENSE",
];

export const ENTRIES: Entry[] = [
  {
    id: "button",
    group: "Component",
    label: "Button",
    intro: "Mọi thứ bấm được. Một màn hình chỉ một nút default; còn lại outline, ghost hoặc secondary. Hàng hoặc thẻ bấm được dùng variant row.",
    controls: [
      select("variant", [...VARIANTS, "row", "segment"]),
      select("size", [...SIZES, "icon", "icon-sm", "icon-xs", "row"], "default"),
      text("Chữ", "Chạy quy trình"),
      bool("disabled"),
      bool("Biểu tượng đầu"),
    ],
    render: (v) => {
      const size = v.size as string;
      const iconOnly = size.startsWith("icon");
      return (
        <Button variant={v.variant as "default"} size={size as "default"} disabled={v.disabled === true} aria-label={iconOnly ? String(v["Chữ"]) : undefined}>
          {iconOnly ? (
            <Bell />
          ) : (
            <>
              {v["Biểu tượng đầu"] === true && <Plus data-icon="inline-start" />}
              {String(v["Chữ"])}
            </>
          )}
        </Button>
      );
    },
    code: (v) =>
      `<Button${attrs([
        ["variant", v.variant, "default"],
        ["size", v.size, "default"],
        ["disabled", v.disabled],
      ])}${String(v.size).startsWith("icon") ? ` aria-label="${v["Chữ"]}"` : ""}>\n  ${String(v.size).startsWith("icon") ? "<Bell />" : `${v["Biểu tượng đầu"] === true ? '<Plus data-icon="inline-start" />\n  ' : ""}${v["Chữ"]}`}\n</Button>`,
    matrix: () => (
      <Table className="text-xs">
        <TableHeader>
          <TableRow>
            <TableHead>size</TableHead>
            {VARIANTS.map((v) => (
              <TableHead key={v}>{v}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {SIZES.map((s) => (
            <TableRow key={s}>
              <TableCell className="font-mono">{s}</TableCell>
              {VARIANTS.map((v) => (
                <TableCell key={v}>
                  <Button variant={v} size={s}>
                    {v}
                  </Button>
                </TableCell>
              ))}
            </TableRow>
          ))}
          <TableRow>
            <TableCell className="font-mono">icon</TableCell>
            <TableCell>
              <Button size="icon-xs" variant="ghost" aria-label={tr("Thêm")}>
                <Plus />
              </Button>
            </TableCell>
            <TableCell>
              <Button size="icon-sm" variant="outline" aria-label={tr("Thông báo")}>
                <Bell />
              </Button>
            </TableCell>
            <TableCell>
              <Button size="icon" variant="destructive" aria-label={tr("Xóa")}>
                <Trash2 />
              </Button>
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    ),
    guide: [
      {
        good: true,
        title: "Nên",
        text: "Một nút chính, đặt cuối; nút phụ dùng outline.",
        node: (
          <>
            <Button size="sm" variant="outline">
              Huỷ
            </Button>
            <Button size="sm">Giao việc</Button>
          </>
        ),
      },
      {
        good: false,
        title: "Không nên",
        text: "Hai nút default cạnh nhau: không rõ nút nào là chính.",
        node: (
          <>
            <Button size="sm">Huỷ</Button>
            <Button size="sm">Giao việc</Button>
          </>
        ),
      },
      {
        good: true,
        title: "Nên",
        text: "Thẻ bấm được dùng variant row: chữ xuống dòng trong khung.",
        node: (
          <Button variant="row" size="row" className="w-56 border">
            {longCard(true)}
          </Button>
        ),
      },
      {
        good: false,
        title: "Không nên",
        text: "Button mặc định cho thẻ: không xuống dòng, chữ tràn khung.",
        node: <div className="w-56 overflow-hidden">{longCard(false)}</div>,
      },
    ],
  },
  {
    id: "segmented",
    group: "Component",
    label: "Segmented",
    intro: "Chọn một trong vài lựa chọn. Tự xuống dòng khi chỗ hẹp, không tràn khung. Danh sách dài thì dùng PickSelect.",
    controls: [select("size", SIZES4, "xs"), text("Lựa chọn", "Danh sách, Bảng, Chất lượng")],
    render: (v) => <SegDemo key={String(v["Lựa chọn"])} size={v.size as "xs"} options={String(v["Lựa chọn"])} />,
    code: (v) =>
      `<Segmented\n  label={tr("Cách xem")}\n  size="${v.size}"\n  value={view}\n  onChange={setView}\n  options={[${String(v["Lựa chọn"])
        .split(",")
        .map((s) => `["${s.trim()}", "${s.trim()}"]`)
        .join(", ")}]}\n/>`,
    guide: [
      { good: true, title: "Nên", text: "Hai đến bốn lựa chọn ngắn.", node: <SegDemo size="sm" options="Danh sách, Bảng" /> },
      {
        good: false,
        title: "Không nên",
        text: "Nhiều lựa chọn dài: dùng PickSelect.",
        node: (
          <div className="w-56">
            <SegDemo size="sm" options="Giao cho tôi, Tôi tạo, Tất cả mở, Đã đóng" />
          </div>
        ),
      },
    ],
  },
  {
    id: "pickselect",
    group: "Component",
    label: "PickSelect",
    intro: "Danh sách chọn một giá trị, bọc Select của shadcn. Giá trị rỗng đi qua một sentinel vì Radix không nhận chuỗi rỗng.",
    controls: [select("size", SIZES4, "sm"), bool("disabled")],
    render: (v) => <PickDemo size={v.size as "sm"} disabled={v.disabled === true} />,
    code: () => `<PickSelect\n  label={tr("Quy trình")}\n  value={id}\n  onChange={setId}\n  options={[["a", "Ticket → MR"], ["b", "Bug fix"]]}\n/>`,
    guide: [{ good: true, title: "Nên", text: "Luôn có label (aria-label của nút chọn).", node: <PickDemo disabled={false} /> }],
  },
  {
    id: "fileicons",
    group: "Component",
    label: "FileIcon",
    intro:
      "Icon file của ikeTerm: mọi file cùng một hình trang giấy, bên trong là nhãn ngắn (TS, RS, {}…) hoặc một hình (ảnh, khoá cho .env, ổ khoá cho lockfile, git), màu theo ngôn ngữ. Thư mục mở/đóng; thư mục build và thư viện bị làm mờ.",
    controls: [],
    render: () => (
      <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs sm:grid-cols-3">
        {FILE_SAMPLES.map((n) => (
          <span key={n} className="flex items-center gap-2">
            <FileIcon name={n} />
            {n}
          </span>
        ))}
        {(["src", "docs", "e2e", "node_modules", "target"] as const).map((n, i) => (
          <span key={n} className="flex items-center gap-2">
            <FolderIcon name={n} open={i % 2 === 0} />
            {n}/
          </span>
        ))}
      </div>
    ),
    code: () => `<FileIcon name="App.tsx" />\n<FolderIcon name="src" open />`,
    guide: [
      { good: true, title: "Nên", text: "Dùng FileIcon ở mọi chỗ hiện tên file, để cùng một file luôn cùng một icon.", node: <FileIcon name="App.tsx" /> },
    ],
  },
  {
    id: "input",
    group: "Component",
    label: "Input",
    intro: "Ô nhập một dòng. Trạng thái lỗi dùng aria-invalid.",
    controls: [select("size", SIZES4, "default"), text("placeholder", "Mã hoặc link ticket"), bool("disabled"), bool("aria-invalid")],
    render: (v) => (
      <Input
        size={v.size as "default"}
        className="w-72"
        placeholder={String(v.placeholder)}
        disabled={v.disabled === true}
        aria-invalid={v["aria-invalid"] === true || undefined}
        aria-label={tr("Mẫu Input")}
      />
    ),
    code: (v) =>
      `<Input${attrs([
        ["size", v.size, "default"],
        ["placeholder", v.placeholder, ""],
        ["disabled", v.disabled],
        ["aria-invalid", v["aria-invalid"]],
      ])} />`,
    guide: [
      {
        good: true,
        title: "Nên",
        text: "Placeholder chỉ gợi ý ví dụ; nhãn thật nằm trong Label.",
        node: <Input className="w-56" placeholder="TB-214" aria-label="Ticket" />,
      },
      {
        good: false,
        title: "Không nên",
        text: "Dùng placeholder thay nhãn: mất khi gõ.",
        node: <Input className="w-56" placeholder="Ticket" aria-label="Ticket" />,
      },
    ],
  },
  {
    id: "toggles",
    group: "Component",
    label: "Checkbox, Switch, Radio",
    intro: "Checkbox cho lựa chọn độc lập, Switch cho bật hoặc tắt có hiệu lực ngay, RadioGroup cho một trong vài lựa chọn.",
    controls: [select("loại", ["Checkbox", "Switch", "Radio"]), select("size", SIZES3, "default"), text("Nhãn", "Ẩn session rảnh quá 1 giờ"), bool("disabled")],
    render: (v) => (
      <ToggleDemo size={v.size as "default"} key={String(v["loại"])} kind={String(v["loại"])} label={String(v["Nhãn"])} disabled={v.disabled === true} />
    ),
    code: (v) =>
      `<Label>\n  <${v["loại"] === "Radio" ? 'RadioGroupItem value="a"' : v["loại"]}${v.size !== "default" ? ` size="${v.size}"` : ""}${v.disabled === true ? " disabled" : ""} />\n  ${v["Nhãn"]}\n</Label>`,
    guide: [
      { good: true, title: "Nên", text: "Bọc trong Label để bấm vào chữ cũng chọn.", node: <ToggleDemo kind="Checkbox" label="Gửi brief" disabled={false} /> },
    ],
  },
  {
    id: "badge",
    group: "Component",
    label: "Badge",
    intro: "Nhãn ngắn cho trạng thái hoặc phân loại. Màu trạng thái agent đi qua token state-*.",
    controls: [
      select("variant", ["default", "secondary", "outline", "destructive", "waiting", "busy", "shell", "error"]),
      select("size", SIZES3, "default"),
      text("Chữ", "In Progress"),
    ],
    render: (v) => (
      <Badge variant={v.variant as "default"} size={v.size as "default"}>
        {String(v["Chữ"])}
      </Badge>
    ),
    code: (v) =>
      `<Badge${attrs([
        ["variant", v.variant, "default"],
        ["size", v.size, "default"],
      ])}>${v["Chữ"]}</Badge>`,
    guide: [
      {
        good: true,
        title: "Nên",
        text: "Tông trạng thái: variant waiting, busy, shell, error.",
        node: <Badge variant="waiting">In Progress</Badge>,
      },
      {
        good: false,
        title: "Không nên",
        text: "Mã màu viết thẳng: lệch khi đổi theme.",
        node: (
          <Badge variant="outline" style={{ color: "#f5a524" }}>
            In Progress
          </Badge>
        ),
      },
    ],
  },
  {
    id: "alert",
    group: "Component",
    label: "Alert",
    intro: "Thông báo nằm trong trang, không chặn thao tác.",
    controls: [
      select("variant", ["default", "destructive", "warning", "error", "success"]),
      text("Tiêu đề", "Nội dung do người khác viết"),
      text("Nội dung", "Đọc trước khi giao: agent nhận nó như một phần của prompt."),
    ],
    render: (v) => (
      <Alert variant={v.variant as "default"} className="max-w-md">
        <AlertTitle>{String(v["Tiêu đề"])}</AlertTitle>
        <AlertDescription>{String(v["Nội dung"])}</AlertDescription>
      </Alert>
    ),
    code: (v) =>
      `<Alert${attrs([["variant", v.variant, "default"]])}>\n  <AlertTitle>${v["Tiêu đề"]}</AlertTitle>\n  <AlertDescription>${v["Nội dung"]}</AlertDescription>\n</Alert>`,
    guide: [
      {
        good: true,
        title: "Nên",
        text: "Một ý, nói rõ việc cần làm tiếp.",
        node: (
          <Alert className="max-w-xs">
            <AlertDescription>Không đọc được tracker. Bấm Tải lại.</AlertDescription>
          </Alert>
        ),
      },
    ],
  },
  {
    id: "card",
    group: "Component",
    label: "Card",
    intro: "Mặt phẳng gom nội dung: bo góc, viền. tone chọn nền; as chọn thẻ HTML (section, article, aside, ul, li).",
    controls: [
      select("tone", ["default", "inset", "dashed", "warning", "success", "error"]),
      select("size", ["none", "sm", "default", "lg"], "default"),
      text("Tiêu đề", "Job 3"),
    ],
    render: (v) => (
      <Card tone={v.tone as "default"} size={v.size === "none" ? undefined : (v.size as "default")} className="w-72">
        <CardTitle>{String(v["Tiêu đề"])}</CardTitle>
        <CardDescription>{tr("Các giai đoạn của quy trình chạy theo thứ tự.")}</CardDescription>
      </Card>
    ),
    code: (v) =>
      `<Card${attrs([
        ["tone", v.tone, "default"],
        ["size", v.size === "none" ? "" : v.size],
      ])}>\n  <CardTitle>${v["Tiêu đề"]}</CardTitle>\n  <CardDescription>…</CardDescription>\n</Card>`,
    matrix: () => (
      <div className="grid grid-cols-2 gap-3">
        {(["default", "inset", "dashed", "warning", "success", "error"] as const).map((t) => (
          <Card key={t} tone={t} size="sm" className="w-40 text-xs">
            {t}
          </Card>
        ))}
      </div>
    ),
    guide: [
      {
        good: true,
        title: "Nên",
        text: "inset cho ô đặt trong một Card khác; dashed cho chỗ đang chờ dữ liệu.",
        node: (
          <Card tone="dashed" size="sm" className="w-56 text-center text-xs text-muted-foreground">
            Chưa có.
          </Card>
        ),
      },
      {
        good: false,
        title: "Không nên",
        text: "Tự viết rounded-xl border bg-card: lệch khi đổi theme hay thang chữ.",
        node: <div className="w-56 rounded-xl border bg-card p-2.5 text-xs">Chưa có.</div>,
      },
    ],
  },
  {
    id: "radiocard",
    group: "Component",
    label: "RadioCard",
    intro: "Lựa chọn là cả một hàng có viền: radio, tên và một dòng giải thích. Hàng được chọn sáng viền; hàng bị tắt mờ đi.",
    controls: [bool("disabled")],
    render: (v) => (
      <RadioGroup defaultValue="a" className="w-80">
        {[
          ["a", "Điền vào ô nhập", "Bạn đọc prompt rồi tự nhấn Enter."],
          ["b", "Gửi ngay", "Prompt đi luôn."],
        ].map(([id, name, note]) => (
          <RadioCard key={id}>
            <RadioGroupItem value={id} disabled={v.disabled === true && id === "b"} />
            <span className="grid text-(length:--text-compact)">
              {name}
              <span className="text-(length:--text-caption) text-muted-foreground">{note}</span>
            </span>
          </RadioCard>
        ))}
      </RadioGroup>
    ),
    code: () =>
      `<RadioGroup value={v} onValueChange={setV}>\n  <RadioCard>\n    <RadioGroupItem value="a" />\n    <span>…</span>\n  </RadioCard>\n</RadioGroup>`,
    guide: [],
  },
  {
    id: "floating",
    group: "Component",
    label: "Floating",
    intro: "Mặt nổi trên app mà không phải dialog hay menu: toast, banner, bóng đi theo con trỏ khi kéo.",
    controls: [text("Chữ", "Đã chép vào clipboard")],
    render: (v) => <Floating className="w-72 px-3 py-2 text-xs">{String(v["Chữ"])}</Floating>,
    code: (v) => `<Floating className="px-3 py-2 text-xs">${v["Chữ"]}</Floating>`,
    guide: [],
  },
  {
    id: "codeblock",
    group: "Component",
    label: "CodeBlock",
    intro: "Chữ giữ xuống dòng và có thể dài: prompt, lệnh, log. Cuộn khi vượt chiều cao tối đa (max-h-*).",
    controls: [text("Nội dung", 'Chạy workflow "feature" của repo.\nViệc cần làm: thêm nút xuất CSV')],
    render: (v) => <CodeBlock className="max-h-32 w-96">{String(v["Nội dung"])}</CodeBlock>,
    code: () => `<CodeBlock className="max-h-40">{prompt}</CodeBlock>`,
    guide: [],
  },
  {
    id: "table",
    group: "Component",
    label: "Table",
    intro: "Bảng dữ liệu. Không dùng thẻ table thuần. Cuộn ngang bằng containerClassName.",
    controls: [select("size", SIZES3, "default")],
    render: (v) => (
      <Table size={v.size as "default"} className="max-w-md text-xs">
        <TableHeader>
          <TableRow>
            <TableHead>{tr("Repo")}</TableHead>
            <TableHead className="text-right">{tr("Đã đóng")}</TableHead>
            <TableHead className="text-right">{tr("Lỗi")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {[
            ["app", 42, 0],
            ["web", 17, 1],
          ].map(([r, c, f]) => (
            <TableRow key={r}>
              <TableCell>{r}</TableCell>
              <TableCell className="text-right tabular-nums">{c}</TableCell>
              <TableCell className="text-right tabular-nums">{f}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    ),
    code: (v) =>
      `<Table${v.size !== "default" ? ` size="${v.size}"` : ""} className="text-xs">\n  <TableHeader><TableRow><TableHead>Repo</TableHead></TableRow></TableHeader>\n  <TableBody><TableRow><TableCell>app</TableCell></TableRow></TableBody>\n</Table>`,
    guide: [{ good: true, title: "Nên", text: "Số căn phải, dùng tabular-nums.", node: <span className="text-xs tabular-nums">1.234 · 56</span> }],
  },
  {
    id: "collapsible",
    group: "Component",
    label: "Collapsible",
    intro: "Phần gập mở. Nút mở là CollapsibleTrigger; mũi tên xoay theo data-state.",
    controls: [text("Tiêu đề", "Liên kết"), bool("Mở sẵn")],
    render: (v) => (
      <Collapsible key={String(v["Mở sẵn"])} defaultOpen={v["Mở sẵn"] === true} className="w-72 rounded-lg border px-3 py-2 text-sm">
        <CollapsibleTrigger className="group flex w-full cursor-pointer items-center gap-1.5 text-left">
          <ChevronRight className="size-4 transition-transform group-data-[state=open]:rotate-90" />
          {String(v["Tiêu đề"])}
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-2 text-xs text-muted-foreground">{tr("Nội dung mở ra khi bấm.")}</CollapsibleContent>
      </Collapsible>
    ),
    code: (v) =>
      `<Collapsible${v["Mở sẵn"] === true ? " defaultOpen" : ""}>\n  <CollapsibleTrigger>${v["Tiêu đề"]}</CollapsibleTrigger>\n  <CollapsibleContent>…</CollapsibleContent>\n</Collapsible>`,
    guide: [],
  },
  {
    id: "empty",
    group: "Component",
    label: "Empty",
    intro: "Trạng thái chưa có dữ liệu: nói rõ vì sao trống và làm gì tiếp.",
    controls: [text("Tiêu đề", "Chưa có việc"), text("Nội dung", "Ticket được giao cho bạn sẽ hiện ở đây.")],
    render: (v) => (
      <Empty className="w-80 border">
        <EmptyHeader>
          <EmptyTitle>{String(v["Tiêu đề"])}</EmptyTitle>
          <EmptyDescription>{String(v["Nội dung"])}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    ),
    code: (v) =>
      `<Empty>\n  <EmptyHeader>\n    <EmptyTitle>${v["Tiêu đề"]}</EmptyTitle>\n    <EmptyDescription>${v["Nội dung"]}</EmptyDescription>\n  </EmptyHeader>\n</Empty>`,
    guide: [],
  },
  {
    id: "kbd",
    group: "Component",
    label: "Kbd",
    intro: "Phím tắt. Trên Windows ⌘ là Ctrl+Shift.",
    controls: [select("size", SIZES3, "default"), text("Phím", "⌘J")],
    render: (v) => <Kbd size={v.size as "default"}>{String(v["Phím"])}</Kbd>,
    code: (v) => `<Kbd${v.size !== "default" ? ` size="${v.size}"` : ""}>${v["Phím"]}</Kbd>`,
    guide: [],
  },
  {
    id: "statuspill",
    group: "Mẫu ghép",
    label: "StatusPill",
    intro: "Nhãn trạng thái của một agent. Màu theo token state-*.",
    controls: [select("status", ["busy", "waiting", "idle", "shell", "stalled"])],
    render: (v) => <StatusPill agent={{ status: String(v.status), sessionId: null, name: null }} className="text-xs" />,
    code: (v) => `<StatusPill agent={{ status: "${v.status}", sessionId, name }} />`,
    guide: [],
  },
  {
    id: "stat",
    group: "Mẫu ghép",
    label: "Ô số liệu",
    intro: "Một con số lớn kèm chú thích, dùng ở Chất lượng và Usage.",
    controls: [text("Số", "0,8%"), select("tông", ["busy", "waiting", "error", "none"])],
    render: (v) => stat(String(v["Số"]), String(v["tông"])),
    code: (v) =>
      `<Card size="default">\n  <div className="text-2xl font-bold ${v["tông"] === "none" ? "" : `text-state-${v["tông"]}`}">${v["Số"]}</div>\n  <div className="text-xs text-muted-foreground">…</div>\n</div>`,
    guide: [],
  },
  {
    id: "chatlog",
    group: "Mẫu ghép",
    label: "ChatLog",
    intro: "Hội thoại của một session như app chat: tin của bạn bên phải, lệnh gập lại, markdown cho câu trả lời.",
    controls: [bool("đang chạy")],
    render: (v) => (
      <div className="flex h-80 w-full max-w-xl flex-col overflow-hidden rounded-xl border bg-background">
        <ChatLog messages={SAMPLE_CHAT} busy={v["đang chạy"] === true} />
      </div>
    ),
    code: (v) => `<ChatLog messages={messages}${v["đang chạy"] === true ? " busy" : ""} />`,
    guide: [],
  },
];

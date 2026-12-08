import {
  Bell,
  BookOpen,
  Bot,
  Component,
  Frame,
  ChartColumn,
  FolderGit2,
  Info,
  Keyboard,
  Library,
  Workflow,
  MessageSquareText,
  Palette,
  Plug,
  Server,
  SquareTerminal,
  TerminalSquare,
  Users,
  type LucideIcon,
} from "lucide-react";

/** A section of the Settings page. */
export type Section =
  | "appearance"
  | "terminal"
  | "notifications"
  | "shortcuts"
  | "agent"
  | "accounts"
  | "hosts"
  | "framework"
  | "library"
  | "usage"
  | "worktree"
  | "presets"
  | "snippets"
  | "integrations"
  | "docs"
  | "design"
  | "screens"
  | "about";

type Entry = { id: Section; label: string; icon: LucideIcon; description: string; dev?: true };

const ALL: { label: string; sections: Entry[] }[] = [
  {
    label: "Chung",
    sections: [
      { id: "appearance", label: "Giao diện", icon: Palette, description: "Chọn ngôn ngữ và bảng màu. Áp dụng ngay và được nhớ cho lần mở sau." },
      { id: "terminal", label: "Terminal", icon: SquareTerminal, description: "Cách terminal hiển thị. Áp dụng ngay cho mọi tab." },
      { id: "notifications", label: "Thông báo", icon: Bell, description: "Thông báo hệ thống khi agent cần bạn lúc cửa sổ không được chọn." },
      { id: "shortcuts", label: "Phím tắt", icon: Keyboard, description: "Phím tắt của ikeTerm. Trên Windows, ⌘ là Ctrl+Shift." },
    ],
  },
  {
    label: "Agent và worktree",
    sections: [
      { id: "agent", label: "Agent", icon: Bot, description: "Cách ikeTerm chạy và theo dõi tab Claude Code." },
      { id: "accounts", label: "Tài khoản", icon: Users, description: "Tài khoản Claude mà tab claude dùng." },
      {
        id: "hosts",
        label: "Host từ xa",
        icon: Server,
        description: "Các máy khác chạy agent và workflow cho ikeTerm, nối qua SSH. Không lưu mật khẩu hay khóa riêng.",
      },
      {
        id: "usage",
        label: "Usage",
        icon: ChartColumn,
        description: "Token đã dùng, không phải tiền. Không có số quota còn lại. Ước lượng từ transcript của Claude Code.",
      },
      {
        id: "framework",
        label: "Framework",
        icon: Workflow,
        description:
          "Workflow và role của ikeTerm, cách ghép role với agent và skill của từng repo, và luật gate. Lưu trong dữ liệu của ikeTerm, không ghi vào repo.",
      },
      {
        id: "library",
        label: "Thư viện agent",
        icon: Library,
        description:
          "Workflow, skill, agent, rule và MCP mà Claude Code dùng, theo repo, toàn máy và của ikeTerm. Chỉ xem, trừ nhập và tạo skill của ikeTerm. Workflow, role và luật gate sửa ở mục Framework.",
      },
      { id: "worktree", label: "Worktree", icon: FolderGit2, description: "Nơi tạo worktree mới và lệnh chạy cho nó." },
      { id: "presets", label: "Preset", icon: TerminalSquare, description: "Loại tab trong menu +. Dấu nháy giữ khoảng trắng trong một tham số." },
      { id: "snippets", label: "Prompt đã lưu", icon: MessageSquareText, description: "Prompt mở bằng Cmd+Shift+P, dán vào tab đang chọn." },
    ],
  },
  {
    label: "Monitor",
    sections: [
      {
        id: "integrations",
        label: "Tích hợp",
        icon: Plug,
        description:
          "Tracker mà monitor đọc (Jira, Sentry, GitLab, GitHub), và plugin, marketplace, MCP server của Claude Code cho tài khoản đang dùng. Token nằm trong một tệp riêng của thư mục dữ liệu (Windows: Credential Manager), không nằm trong config.json.",
      },
    ],
  },
  {
    label: "Khác",
    sections: [
      {
        id: "docs",
        label: "Tài liệu",
        icon: BookOpen,
        description: "Hướng dẫn dùng, kiến trúc cho dev, và FRD của từng module: yêu cầu, tiêu chí chấp nhận và test kiểm chúng.",
      },
      {
        id: "design",
        label: "Design system",
        icon: Component,
        description: "Quy tắc, token và mọi component giao diện của ikeTerm, vẽ bằng chính component thật để không lệch với app.",
      },
      {
        id: "screens",
        label: "Screens",
        icon: Frame,
        description: "Every screen of the app on a canvas, one frame per state, to look at and copy a node ID from. Only in the dev app.",
        dev: true,
      },
      { id: "about", label: "Giới thiệu", icon: Info, description: "Phiên bản và nơi ikeTerm lưu dữ liệu." },
    ],
  },
];
/** A section marked `dev` is there only while the app runs from the dev server (`npm run tauri dev`), never in a build. */
export const GROUPS = ALL.map((g) => ({ ...g, sections: g.sections.filter((s) => !s.dev || import.meta.env.DEV) }));
export const SECTIONS = GROUPS.flatMap((g) => g.sections);

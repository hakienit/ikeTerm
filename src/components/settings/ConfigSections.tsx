import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { ArrowUp, FolderOpen, Plus, Trash2 } from "lucide-react";
import { basename } from "@/lib/worktrees";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { type RepoScripts } from "@/types";
import { autoRenameOn, primarySyncOn, setAutoRename, setPrimarySync } from "@/lib/workspaceName";
import { SettingRow, Card } from "./ui";
import { ChecksCard } from "./ChecksCard";
import { SandboxCard } from "@/components/SandboxGuard";
import { type Form, type ListRow, up } from "./form";

type FormProps = { form: Form; set: (patch: Partial<Form>) => void };

/** How claude tabs run: the version found, default arguments and environment, the busy limit, fullscreen. */
export function AgentSection({ form, set }: FormProps) {
  const [claude, setClaude] = useState<{ version: string; tested: boolean } | null | undefined>(undefined);
  const readClaude = () => invoke<{ version: string; tested: boolean } | null>("claude_version").then(setClaude, () => setClaude(null));
  const detect = () => {
    setClaude(undefined);
    void readClaude();
  };
  useEffect(() => {
    void readClaude();
  }, []);
  return (
    <>
      <Card title="Claude Code">
        <SettingRow title="Claude Code" description={tr("Bản claude tìm thấy trên PATH.")} keywords="claude version">
          <span className="flex items-center gap-3 text-sm">
            <span>
              {claude === undefined ? (
                "…"
              ) : claude ? (
                <>
                  <span className="font-mono">{claude.version}</span>
                  <span className={cn("ml-2 text-xs", claude.tested ? "text-muted-foreground" : "text-state-waiting")}>
                    {claude.tested ? tr("đã kiểm với ikeTerm") : tr("chưa kiểm với ikeTerm")}
                  </span>
                </>
              ) : (
                tr("không tìm thấy")
              )}
            </span>
            <Button type="button" variant="outline" size="sm" onClick={detect}>
              {tr("Dò lại")}
            </Button>
          </span>
        </SettingRow>
        <SettingRow
          htmlFor="set-args"
          title={tr("Tham số mặc định")}
          description={tr("Thêm vào cuối lệnh của mọi tab claude, kể cả tab mở lại phiên. Ví dụ: --model claude-sonnet-5-5 --effort medium.")}
          keywords="arguments args flags model effort"
          stacked
        >
          <Input
            id="set-args"
            className="font-mono"
            value={form.claudeArgs}
            onChange={(e) => set({ claudeArgs: e.target.value })}
            placeholder="--model claude-sonnet-5-5"
          />
        </SettingRow>
        <SettingRow
          htmlFor="set-env"
          title={tr("Biến môi trường")}
          description={tr("Mỗi dòng KEY=VALUE, đặt cho mọi tab claude. Dòng bắt đầu bằng # bị bỏ qua. Lưu dạng chữ trong config.json.")}
          keywords="environment env variables"
          stacked
        >
          <Textarea
            id="set-env"
            className="font-mono"
            rows={4}
            value={form.claudeEnv}
            onChange={(e) => set({ claudeEnv: e.target.value })}
            placeholder={"DISABLE_TELEMETRY=1"}
          />
        </SettingRow>
      </Card>
      <Card>
        <SettingRow
          htmlFor="set-max"
          title={tr("Ngưỡng agent chạy cùng lúc")}
          description={tr("Thanh dưới cảnh báo khi số agent đang chạy vượt số này.")}
          keywords="max busy limit"
        >
          <Input id="set-max" inputMode="numeric" className="w-20 text-right" value={form.maxBusy} onChange={(e) => set({ maxBusy: e.target.value })} />
        </SettingRow>
        <SettingRow
          htmlFor="set-full"
          title={tr("Fullscreen cho tab Claude")}
          description={tr("Chạy claude ở chế độ fullscreen. Áp dụng cho tab mới.")}
          keywords="fullscreen claude"
        >
          <Switch id="set-full" checked={form.fullscreen} onCheckedChange={(on) => set({ fullscreen: on })} />
        </SettingRow>
        <SettingRow
          htmlFor="set-images"
          title={tr("Hiện ảnh trong terminal")}
          description={tr("Ảnh do chương trình vẽ ra và ảnh bạn dán.")}
          keywords="image picture paste terminal"
        >
          <Switch id="set-images" checked={form.terminalImages} onCheckedChange={(on) => set({ terminalImages: on })} />
        </SettingRow>
        <SettingRow
          title={tr("Khi thoát app mà terminal còn chạy")}
          description={tr("Hỏi mỗi lần, hoặc luôn giữ chạy nền, hoặc luôn dừng tất cả.")}
          keywords="quit exit background keep stop host"
        >
          <Segmented
            value={form.quitAction}
            onChange={(quitAction) => set({ quitAction })}
            label={tr("Khi thoát app mà terminal còn chạy")}
            options={[
              ["ask", tr("Hỏi")],
              ["keep", tr("Giữ chạy nền")],
              ["stop", tr("Dừng tất cả")],
            ]}
          />
        </SettingRow>
        <SettingRow
          htmlFor="set-host-login"
          title={tr("Host tự chạy khi đăng nhập")}
          description={tr(
            "Host chạy nền từ lúc đăng nhập, kể cả khi chưa mở ikeTerm. Terminal đang chạy mất khi khởi động lại máy; tab Claude chạy lại bằng --resume khi mở app. Mặc định tắt.",
          )}
          keywords="host autostart login startup background boot"
        >
          <Switch id="set-host-login" checked={form.hostAutostart} onCheckedChange={(on) => set({ hostAutostart: on })} />
        </SettingRow>
      </Card>
      <SandboxCard />
    </>
  );
}

/** Worktrees: branch names, the primary kept up to date, where new ones go and what runs in them. */
export function WorktreeSection({ form, set, repo, repos }: FormProps & { repo: string | null; repos: string[] }) {
  const [autoRename, setAutoRenameState] = useState(autoRenameOn);
  const [primarySync, setPrimarySyncState] = useState(primarySyncOn);
  // What an empty command falls back to, shown for the current repo.
  const [scripts, setScripts] = useState<RepoScripts | null>(null);
  useEffect(() => {
    if (repo) void invoke<RepoScripts>("repo_scripts", { path: repo }).then(setScripts, () => setScripts(null));
  }, [repo]);
  const guessNote = (command: string | null | undefined) =>
    [tr("Để trống để tự nhận theo repo."), repo && tr("Repo {name}: {command}", { name: basename(repo), command: command ?? tr("chưa nhận ra lệnh") })]
      .filter(Boolean)
      .join(" ");
  async function browse() {
    const picked = await open({ directory: true, multiple: false, defaultPath: form.worktreeRoot || undefined }).catch(() => null);
    if (typeof picked === "string") set({ worktreeRoot: picked });
  }
  return (
    <>
      <Card>
        <SettingRow
          htmlFor="set-autorename"
          title={tr("Tự đổi tên nhánh theo việc")}
          description={tr(
            "Workspace để trống tên được đặt một từ ngẫu nhiên. Khi agent đặt tiêu đề cho phiên, nhánh đổi theo tiêu đề đó. Nhánh đã push không bị đổi; thư mục giữ nguyên.",
          )}
          keywords="branch rename auto name workspace"
        >
          <Switch id="set-autorename" checked={autoRename} onCheckedChange={(on) => (setAutoRename(on), setAutoRenameState(on))} />
        </SettingRow>
        <SettingRow
          htmlFor="set-primarysync"
          title={tr("Giữ primary cập nhật")}
          description={tr(
            "Mỗi 5 phút, worktree primary của mỗi repo được fetch và fast-forward theo nhánh remote, khi không có file đang sửa hay commit riêng.",
          )}
          keywords="primary pull fetch update upstream sync"
        >
          <Switch id="set-primarysync" checked={primarySync} onCheckedChange={(on) => (setPrimarySync(on), setPrimarySyncState(on))} />
        </SettingRow>
        <SettingRow
          htmlFor="set-root"
          title={tr("Thư mục workspace")}
          description={tr("Mỗi repo một thư mục con: <thư mục>/<repo>/<task>. Worktree đã tạo vẫn ở chỗ cũ.")}
          keywords="folder path worktree root"
          stacked
        >
          {/* Picked with the system folder dialog, not typed. Empty is the default folder. */}
          <div className="flex gap-2">
            <Input id="set-root" readOnly className="font-mono" value={form.worktreeRoot} placeholder="~/iketerm/workspaces" />
            <Button type="button" variant="outline" onClick={() => void browse()}>
              <FolderOpen data-icon="inline-start" />
              {tr("Chọn thư mục…")}
            </Button>
            {form.worktreeRoot && (
              <Button type="button" variant="ghost" onClick={() => set({ worktreeRoot: "" })}>
                {tr("Mặc định")}
              </Button>
            )}
          </div>
        </SettingRow>
        <SettingRow
          htmlFor="set-post"
          title={tr("Lệnh chạy sau khi tạo worktree")}
          description={[
            tr(
              "Để trống: khi bạn tự bấm tạo workspace, ikeTerm chạy lệnh cài đặt nhận ra từ repo. Cột hoặc monitor tự giao chỉ chạy lệnh ghi ở đây.",
            ),
            repo && tr("Repo {name}: {command}", { name: basename(repo), command: scripts?.install ?? tr("chưa nhận ra lệnh") }),
          ]
            .filter(Boolean)
            .join(" ")}
          keywords="post create install setup"
          stacked
        >
          <Input
            id="set-post"
            className="font-mono"
            value={form.postCreate}
            onChange={(e) => set({ postCreate: e.target.value })}
            placeholder={tr("Tự nhận theo repo")}
          />
        </SettingRow>
        <SettingRow htmlFor="set-compare" title={tr("Lệnh của bảng so sánh")} description={guessNote(scripts?.test)} keywords="compare test check" stacked>
          <Input
            id="set-compare"
            className="font-mono"
            value={form.compare}
            onChange={(e) => set({ compare: e.target.value })}
            placeholder={tr("Tự nhận theo repo")}
          />
        </SettingRow>
      </Card>
      <ChecksCard repo={repo} repos={repos} />
    </>
  );
}

/** The kinds of tab in the + menu. */
export function PresetsSection({ form, set }: FormProps) {
  return (
    <Card>
      <SettingRow
        title={tr("Preset")}
        description={tr("Tên và lệnh của mỗi loại tab. Trống là shell mặc định.")}
        keywords="preset tab command launcher"
        stacked
      >
        <div className="flex flex-col gap-3">
          {listRows(form.presets, (presets) => set({ presets }), "preset")}
          <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => set({ presets: [...form.presets, { name: "", text: "" }] })}>
            <Plus data-icon="inline-start" />
            {tr("Thêm preset")}
          </Button>
        </div>
      </SettingRow>
    </Card>
  );
}

/** Prompts opened with Cmd+Shift+P. */
export function SnippetsSection({ form, set }: FormProps) {
  return (
    <Card>
      <SettingRow title={tr("Prompt đã lưu")} description={tr("Tên và nội dung của mỗi prompt.")} keywords="snippet prompt" stacked>
        <div className="flex flex-col gap-3">
          {listRows(form.snippets, (snippets) => set({ snippets }), "snippet")}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => set({ snippets: [...form.snippets, { name: "", text: "" }] })}
          >
            <Plus data-icon="inline-start" />
            {tr("Thêm prompt")}
          </Button>
        </div>
      </SettingRow>
    </Card>
  );
}

/** Rows of a preset or saved-prompt list: name, command or text, move up, delete. */
function listRows(list: ListRow[], update: (next: ListRow[]) => void, kind: "preset" | "snippet") {
  return list.map((row, i) => {
    const patch = (p: Partial<ListRow>) => update(list.map((r, j) => (j === i ? { ...r, ...p } : r)));
    const n = i + 1;
    return (
      <div key={i} className="flex items-start gap-2">
        <Input
          aria-label={tr("Tên {kind} {n}", { kind, n })}
          className="w-40 shrink-0"
          value={row.name}
          onChange={(e) => patch({ name: e.target.value })}
          placeholder={kind === "preset" ? "Claude" : "Review"}
        />
        {kind === "preset" ? (
          <Input
            aria-label={tr("Lệnh preset {n}", { n })}
            className="font-mono"
            value={row.text}
            onChange={(e) => patch({ text: e.target.value })}
            placeholder={tr("trống = shell mặc định")}
          />
        ) : (
          <Textarea aria-label={tr("Nội dung prompt {n}", { n })} rows={2} value={row.text} onChange={(e) => patch({ text: e.target.value })} />
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={tr("Đưa {kind} {n} lên", { kind, n })}
          disabled={i === 0}
          onClick={() => update(up(list, i))}
        >
          <ArrowUp />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={tr("Xóa {kind} {n}", { kind, n })}
          onClick={() => update(list.filter((_, j) => j !== i))}
        >
          <Trash2 />
        </Button>
      </div>
    );
  });
}

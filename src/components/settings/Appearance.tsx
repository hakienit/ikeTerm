import { Card as Surface } from "@/components/ui/card";
import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Check } from "lucide-react";
import { basename } from "@/lib/worktrees";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LANGS, setLang, tr, useLang } from "@/lib/i18n";
import { BACKDROP_IMAGES, BACKDROP_VIDEOS, applyBackdrop } from "@/lib/backdrop";
import { applyDockIcon } from "@/lib/logo";
import { terminals } from "@/lib/terminals";
import {
  ANSI_COLORS,
  APP_FONTS,
  CUSTOM_COLORS,
  CUSTOM_THEME,
  DEFAULT_THEME,
  THEMES,
  applyTheme,
  currentThemeId,
  customTheme,
  setCustomTheme,
  userTheme,
  type Custom,
  type CustomColor,
} from "@/lib/themes";
import { cn } from "@/lib/utils";
import { Segmented } from "@/components/ui/segmented";
import { applyUi, currentDensity, currentScale, DENSITIES, SCALES, type Density, type Scale } from "@/lib/uiScale";
import { SettingRow, Card } from "./ui";

const DENSITY_LABEL: Record<Density, string> = { compact: "Gọn", normal: "Vừa", spacious: "Rộng" };

/** Size of the whole interface: letters, spacing and controls move together; the terminal keeps its own font size. */
function UiSize() {
  const [scale, setScale] = useState<Scale>(currentScale);
  const [density, setDensity] = useState<Density>(currentDensity);
  return (
    <>
      <SettingRow
        title={tr("Cỡ giao diện")}
        description={tr("Phóng to hoặc thu nhỏ cả app: chữ, đệm và chiều cao các nút. Terminal có cỡ chữ riêng.")}
        keywords="scale zoom font size ty le co chu"
      >
        <Segmented
          label={tr("Cỡ giao diện")}
          size="sm"
          value={String(scale)}
          onChange={(v) => {
            setScale(Number(v) as Scale);
            applyUi({ scale: Number(v) as Scale });
          }}
          options={SCALES.map((n) => [String(n), `${n}%`] as const)}
        />
      </SettingRow>
      <SettingRow
        title={tr("Mật độ")}
        description={tr("Giãn hoặc thu khoảng cách giữa các phần tử, giữ nguyên cỡ chữ.")}
        keywords="density spacing padding khoang cach mat do"
      >
        <Segmented
          label={tr("Mật độ")}
          size="sm"
          value={density}
          onChange={(v) => {
            setDensity(v);
            applyUi({ density: v });
          }}
          options={DENSITIES.map((d) => [d, tr(DENSITY_LABEL[d])] as const)}
        />
      </SettingRow>
    </>
  );
}

/** Language, interface size and color theme. */
export function AppearanceSection() {
  return (
    <Card>
      <SettingRow title={tr("Ngôn ngữ")} description={tr("Ngôn ngữ của app và thông báo.")} keywords="language tieng viet english">
        <div role="radiogroup" aria-label={tr("Ngôn ngữ")} className="flex gap-2">
          {LANGS.map((l) => (
            <LangButton key={l.id} id={l.id} label={l.label} />
          ))}
        </div>
      </SettingRow>
      <UiSize />
      <SettingRow
        title={tr("Chủ đề")}
        description={tr("Bảng màu cho app, mọi terminal và icon trên Dock.")}
        keywords="theme color mau custom tuy chinh font radius"
        stacked
      >
        <Themes />
      </SettingRow>
    </Card>
  );
}

function LangButton({ id, label }: { id: (typeof LANGS)[number]["id"]; label: string }) {
  const lang = useLang();
  return (
    <Button type="button" role="radio" aria-checked={id === lang} variant="outline" size="sm" onClick={() => setLang(id)}>
      {label}
    </Button>
  );
}

/** Color themes, and the user's own one ("Custom"). A choice applies at once, to the app, every terminal and the Dock icon, and is kept across restarts. */
function Themes() {
  const [current, setCurrent] = useState(currentThemeId);
  const [custom, setCustom] = useState<Custom>(customTheme);
  const mine = userTheme(custom);
  const pick = (id: string) => {
    setCurrent(id);
    applyTheme(id, terminals.values());
    applyDockIcon(id);
    void applyBackdrop();
  };
  const save = (next: Custom) => {
    setCustom(next);
    setCustomTheme(next, terminals.values());
    applyDockIcon(currentThemeId());
    void applyBackdrop();
  };
  return (
    <div className="grid gap-4">
      <div role="radiogroup" aria-label={tr("Chủ đề")} className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {[...THEMES, mine].map((t) => {
          const p = t.palette;
          const on = t.id === current;
          const name = t.id === CUSTOM_THEME ? tr("Tuỳ chỉnh") : t.name;
          const tagline =
            t.id === CUSTOM_THEME ? tr(t.tagline, { base: THEMES.find((b) => b.id === (custom.base ?? DEFAULT_THEME))?.name ?? "" }) : tr(t.tagline);
          return (
            <Button
              variant="row"
              size="row"
              key={t.id}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={`${name}. ${tagline}`}
              onClick={() => pick(t.id)}
              className={cn(
                "p-0 flex flex-col gap-2.5 rounded-xl border p-3 text-left transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
                on && "border-primary bg-primary/10 ring-1 ring-primary hover:bg-primary/10",
              )}
            >
              {/* A miniature of the app: sidebar, a focused pane, a plain pane, and the status colors. */}
              <span className="flex h-16 overflow-hidden rounded-lg border" style={{ background: p.bg, borderColor: p.line }}>
                <span className="w-1/4" style={{ background: p.side, borderRight: `1px solid ${p.line}` }} />
                <span className="flex flex-1 gap-1.5 p-1.5">
                  <span className="flex-1 rounded-md border" style={{ background: p.panel, borderColor: p.acc }} />
                  <span className="flex-1 rounded-md border" style={{ background: p.panel, borderColor: p.line }} />
                </span>
              </span>
              <span className="flex items-center gap-2">
                <span className="text-sm font-medium">{name}</span>
                {on && <Check className="size-4 text-primary" />}
                <span className="ml-auto flex gap-1">
                  {[p.acc, p.wait, p.busy, p.shell, p.err].map((c, i) => (
                    <i key={i} className="size-2.5 rounded-full" style={{ background: c }} />
                  ))}
                </span>
              </span>
              <span className="text-xs text-muted-foreground">{tagline}</span>
            </Button>
          );
        })}
      </div>
      {current === CUSTOM_THEME && <CustomTheme value={custom} onChange={save} />}
    </div>
  );
}

/** What each custom color paints. */
const COLOR_NAMES: Record<CustomColor, string> = {
  acc: "Màu chính",
  bg: "Nền app",
  side: "Sidebar, thẻ",
  panel: "Nền terminal",
  sel: "Dòng chọn, nút phụ",
  text: "Chữ",
  mut: "Chữ phụ",
  wait: "Chờ bạn",
  busy: "Đang chạy",
  shell: "Shell",
  err: "Lỗi",
};

/** Editor of the user's theme: the theme it is built on, its accent, app font and corner radius. */
function CustomTheme({ value: c, onChange: save }: { value: Custom; onChange: (c: Custom) => void }) {
  const base = userTheme({ base: c.base });
  const font = c.font ?? null;
  return (
    <Surface className="grid gap-4 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-24 text-(length:--text-compact)">{tr("Dựa trên")}</span>
        <div role="radiogroup" aria-label={tr("Dựa trên")} className="flex flex-wrap gap-2">
          {THEMES.map((t) => (
            <Button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={(c.base ?? DEFAULT_THEME) === t.id}
              variant="outline"
              size="sm"
              onClick={() => save({ ...c, base: t.id })}
            >
              <i className="size-2.5 rounded-full" style={{ background: t.palette.bg, boxShadow: `inset 0 0 0 1px ${t.palette.line}` }} />
              {t.name}
            </Button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-start gap-2">
        <span className="w-24 pt-1 text-(length:--text-compact)">{tr("Màu")}</span>
        <div className="grid flex-1 grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-x-4 gap-y-2">
          {CUSTOM_COLORS.map((k) => (
            <label key={k} className="flex items-center gap-2 text-(length:--text-compact)">
              <Input
                type="color"
                aria-label={tr(COLOR_NAMES[k])}
                className="h-7 w-10 cursor-pointer p-0.5"
                value={c.colors?.[k] ?? base.palette[k]}
                onChange={(e) => save({ ...c, colors: { ...c.colors, [k]: e.target.value } })}
              />
              <span className="min-w-0 truncate">{tr(COLOR_NAMES[k])}</span>
            </label>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-start gap-2">
        <span className="w-24 pt-1 text-(length:--text-compact)">{tr("Màu terminal")}</span>
        {/* Normal colors on the first row, their bright ones below, as terminals list them. */}
        <div className="grid grid-cols-8 gap-1.5">
          {ANSI_COLORS.map((k) => (
            <Input
              key={k}
              type="color"
              aria-label={`ANSI ${k}`}
              title={k}
              className="h-7 w-9 cursor-pointer p-0.5"
              value={c.ansi?.[k] ?? (base.terminal[k] as string)}
              onChange={(e) => save({ ...c, ansi: { ...c.ansi, [k]: e.target.value } })}
            />
          ))}
        </div>
      </div>
      <div className="pl-26">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!Object.keys(c.colors ?? {}).length && !Object.keys(c.ansi ?? {}).length}
          onClick={() => save({ ...c, colors: undefined, ansi: undefined })}
        >
          {tr("Màu như chủ đề gốc")}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-24 text-(length:--text-compact)">{tr("Font app")}</span>
        <div role="radiogroup" aria-label={tr("Font app")} className="flex flex-wrap gap-2">
          <Button type="button" role="radio" aria-checked={font === null} variant="outline" size="sm" onClick={() => save({ ...c, font: undefined })}>
            {tr("Theo chủ đề gốc")}
          </Button>
          {APP_FONTS.map((f) => (
            <Button
              key={f.id}
              type="button"
              role="radio"
              aria-checked={font === f.id}
              variant="outline"
              size="sm"
              style={{ fontFamily: f.family }}
              onClick={() => save({ ...c, font: f.id })}
            >
              {f.label} · Việt
            </Button>
          ))}
        </div>
      </div>
      <label className="flex flex-wrap items-center gap-2">
        <span className="w-24 text-(length:--text-compact)">{tr("Bo góc")}</span>
        <Input
          type="range"
          min={0}
          max={16}
          className="w-40"
          value={c.radius ?? base.radius}
          onChange={(e) => save({ ...c, radius: Number(e.target.value) })}
        />
        <span className="w-10 text-xs text-muted-foreground tabular-nums">{c.radius ?? base.radius}px</span>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-24 text-(length:--text-compact)">{tr("Ảnh nền")}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={async () => {
            const path = await open({
              multiple: false,
              filters: [{ name: tr("Ảnh hoặc video"), extensions: [...BACKDROP_IMAGES, ...BACKDROP_VIDEOS] }],
            });
            // A picture behind a solid app would not show, so a first picture starts the background at 70%.
            if (typeof path === "string") save({ ...c, image: path, opacity: c.opacity ?? 0.7 });
          }}
        >
          {c.image ? basename(c.image) : tr("Chọn ảnh hoặc video…")}
        </Button>
        {c.image && (
          <>
            <div role="radiogroup" aria-label={tr("Cách vừa khung")} className="flex gap-2">
              {(["cover", "contain"] as const).map((f) => (
                <Button
                  key={f}
                  type="button"
                  role="radio"
                  aria-checked={(c.imageFit ?? "cover") === f}
                  variant="outline"
                  size="sm"
                  onClick={() => save({ ...c, imageFit: f })}
                >
                  {f === "cover" ? tr("Lấp đầy") : tr("Vừa khung")}
                </Button>
              ))}
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={() => save({ ...c, image: undefined })}>
              {tr("Bỏ ảnh")}
            </Button>
          </>
        )}
        <span className="basis-full pl-26 text-xs text-muted-foreground">
          {tr("PNG, JPG, WebP, GIF động hoặc video MP4/WebM, tối đa 50 MB. Giữ nguyên tỉ lệ: Lấp đầy cắt phần thừa, Vừa khung hiện cả ảnh.")}
        </span>
      </div>
      <label className="flex flex-wrap items-center gap-2">
        <span className="w-24 text-(length:--text-compact)">{tr("Độ đặc nền")}</span>
        <Input
          type="range"
          min={30}
          max={100}
          step={5}
          aria-label={tr("Độ đặc nền")}
          className="w-40"
          value={Math.round((c.opacity ?? 1) * 100)}
          onChange={(e) => save({ ...c, opacity: Number(e.target.value) < 100 ? Number(e.target.value) / 100 : undefined })}
        />
        <span className="w-10 text-xs text-muted-foreground tabular-nums">{Math.round((c.opacity ?? 1) * 100)}%</span>
        <span className="basis-full pl-26 text-xs text-muted-foreground">{tr("Dưới 100% thì thấy màn hình phía sau, làm mờ (macOS).")}</span>
      </label>
    </Surface>
  );
}

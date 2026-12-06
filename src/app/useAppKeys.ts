import { useEffect, useEffectEvent } from "react";
import type { Section } from "@/components/settings/sections";
import type { View } from "@/components/TopBar";
import { zoomFont } from "@/lib/terminals";
import { needsYou, type AgentInfo, type Preset, type Tab } from "@/types";

const isMac = navigator.platform.startsWith("Mac");
// Cmd +/-/0 on macOS, Ctrl +/-/0 on Windows. Shift is allowed because "+" needs it on most layouts.
const ZOOM_KEYS: Record<string, number> = { Equal: 1, NumpadAdd: 1, Minus: -1, NumpadSubtract: -1, Digit0: 0, Numpad0: 0 };

/** What the app's shortcuts read and do, as of the last render. */
export type AppKeys = {
  settingsOpen: boolean;
  presets: Preset[];
  shellPreset: Preset | undefined;
  tabs: Tab[];
  /** The selected repo's tabs, in strip order: ⌘1–9. */
  shown: Tab[];
  activeId: string | null;
  active: Tab | undefined;
  repo: string | null;
  recent: string[];
  agents: Record<string, AgentInfo>;
  view: View;
  /** Tabs the last fan-out sent to. */
  lastSent: React.RefObject<string[]>;
  setActiveId: (id: string) => void;
  selectTab: (tab: Tab) => void;
  closeTab: (id: string) => void;
  splitPane: (preset: Preset | undefined, from: Tab, side?: "right" | "bottom") => void;
  openAsk: () => void;
  /** Opens or closes the bot's floating panel (Phase 7, B2). */
  toggleBot: () => void;
  openSettings: (section?: Section) => void;
  reloadApp: () => void;
  toggleCollapsed: () => void;
  togglePreview: () => void;
  setLaunchOpen: (open: boolean) => void;
  setSnippetsOpen: (open: boolean) => void;
  setChangesOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setNewTaskRepo: (repo: string) => void;
  setJumpOpen: (open: boolean) => void;
  setNewPaneOpen: (open: boolean) => void;
  setSearchOpen: (open: boolean) => void;
  /** Runs the active tab's nth quick action; false when there is none. */
  runQuick: (n: number) => boolean;
};

/** The app's shortcuts (⌘ on macOS, Ctrl+Shift elsewhere), caught in the capture phase so the terminal never sees them. */
export function useAppKeys(k: AppKeys) {
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    // Zoom uses plain Ctrl on Windows, so it is checked before the Ctrl+Shift rule below.
    const zoomKey = isMac ? e.metaKey : e.ctrlKey;
    const zoom = zoomKey && !e.altKey ? ZOOM_KEYS[e.code] : undefined;
    if (zoom !== undefined) {
      zoomFont(zoom);
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const modifier = isMac ? e.metaKey : e.ctrlKey && e.shiftKey;
    // The Settings page covers the app, so app shortcuts wait until it closes.
    if (!modifier || k.settingsOpen) return;
    const digit = /^Digit([1-9])$/.exec(e.code);
    if (e.code === "KeyT" && k.presets.length > 0) {
      k.setLaunchOpen(true);
    } else if (e.code === "KeyW" && k.activeId) {
      k.closeTab(k.activeId);
    } else if (e.code === "KeyA" && e.shiftKey) {
      k.openAsk();
    } else if (e.code === "KeyK" && e.shiftKey) {
      k.toggleBot();
    } else if (e.code === "KeyU" && e.shiftKey) {
      k.openSettings("usage");
    } else if (e.code === "KeyP" && e.shiftKey && k.activeId) {
      k.setSnippetsOpen(true);
    } else if (e.code === "KeyG" && e.shiftKey) {
      k.setChangesOpen((o) => !o);
    } else if (e.code === "KeyN" && !e.shiftKey) {
      k.setNewTaskRepo(k.active?.repo ?? k.repo ?? k.recent[0] ?? "");
    } else if (e.code === "KeyN" && e.shiftKey) {
      // Next agent that waits on you, in any repo, wrapping around after the active tab.
      const waiting = k.tabs.filter((t) => needsYou(k.agents[t.id]) && t.id !== k.activeId);
      if (waiting.length === 0) return;
      const from = k.tabs.findIndex((t) => t.id === k.activeId);
      k.selectTab(waiting.find((t) => k.tabs.indexOf(t) > from) ?? waiting[0]);
    } else if (e.code === "KeyB" && e.shiftKey) {
      // Back to the tab the last fan-out sent to, the first one still open.
      const sent = k.tabs.find((t) => k.lastSent.current.includes(t.id));
      if (!sent) return;
      k.selectTab(sent);
    } else if (e.code === "KeyV" && e.shiftKey) {
      k.togglePreview();
    } else if (e.code === "KeyJ") {
      k.setJumpOpen(true);
    } else if (e.code === "KeyR" && !(isMac && e.shiftKey)) {
      k.reloadApp();
    } else if (e.code === "Comma") {
      k.openSettings();
    } else if (e.code === "KeyB" && !e.shiftKey) {
      k.toggleCollapsed();
    } else if (e.code === "KeyD" && e.shiftKey) {
      k.setNewPaneOpen(true);
    } else if (e.code === "KeyD" && k.active) {
      k.splitPane(k.shellPreset, k.active);
    } else if (e.code === "KeyE" && k.active) {
      k.splitPane(k.shellPreset, k.active, "bottom");
    } else if (e.code === "KeyF" && k.activeId) {
      k.setSearchOpen(true);
    } else if (digit && (isMac ? e.shiftKey : e.altKey) && k.runQuick(Number(digit[1]))) {
      // ⌘⇧1–9 (Ctrl+Shift+Alt+1–9 elsewhere, where Ctrl+Shift+1–9 picks a tab): the active tab's quick actions
    } else if (digit && k.shown[Number(digit[1]) - 1]) {
      k.setActiveId(k.shown[Number(digit[1]) - 1].id);
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);
}

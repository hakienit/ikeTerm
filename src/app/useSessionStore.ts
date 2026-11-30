import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { mapTree, type PaneNode } from "@/lib/paneTree";
import { tr } from "@/lib/i18n";
import { readSession, resumeCommand, snapshot, type SavedSession } from "@/lib/session";
import type { AgentInfo, Preset, Tab } from "@/types";

type Deps = {
  presets: Preset[];
  rawTabs: Tab[];
  activeId: string | null;
  agents: Record<string, AgentInfo>;
  grid: boolean;
  paneTree: PaneNode | null;
  panes: string[];
  /** Creation counter for `Tab.seq`. */
  nextSeq: React.RefObject<number>;
  addTab: (preset: Preset) => string;
  setTabs: (tabs: Tab[]) => void;
  setRepo: (repo: string | null) => void;
  setActiveId: (id: string | null) => void;
  setGrid: (on: boolean) => void;
  setPaneTree: (tree: PaneNode | null) => void;
  setPanes: (ids: string[]) => void;
  setError: (message: string | null) => void;
};

/**
 * The open tabs across runs: the last run's tabs come back once the presets are known, each Claude tab resuming its
 * session (one shell tab when nothing was saved), and the tabs are saved after every change from then on. Returns
 * whether the restore has run.
 */
export function useSessionStore(d: Deps) {
  const started = useRef(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const { presets, nextSeq } = d;
    if (presets.length === 0 || started.current) return;
    started.current = true;
    invoke<string | null>("load_session")
      .then((json) => {
        const saved: SavedSession | null = json ? readSession(json) : null;
        if (json && !saved) throw new Error(tr("file phiên bị hỏng"));
        if (!saved || saved.tabs.length === 0) return d.addTab(presets[0]);
        const opened: Tab[] = saved.tabs.map((s) => ({
          id: crypto.randomUUID(),
          seq: s.seq ?? nextSeq.current++,
          title: s.title.replace(/ \d+$/, ""),
          name: s.name ?? null,
          muted: s.muted === true,
          command: resumeCommand(s),
          account: s.account,
          repo: s.repo,
          cwd: s.cwd,
          pid: null,
          exited: false,
          run: 0,
        }));
        nextSeq.current = Math.max(nextSeq.current, ...opened.map((t) => (t.seq ?? -1) + 1));
        d.setTabs(opened);
        const current = opened[Math.min(saved.active, opened.length - 1)];
        d.setRepo(current.repo);
        d.setActiveId(current.id);
        d.setGrid(saved.grid === true);
        d.setPaneTree(mapTree(saved.tree ?? null, (i) => opened[i]?.id ?? null));
        d.setPanes((saved.panes ?? []).flatMap((i) => (opened[i] ? [opened[i].id] : [])));
      })
      .catch((e) => {
        d.setError(tr("Không khôi phục được phiên trước: {error}", { error: String(e) }));
        d.addTab(presets[0]);
      })
      // Same render as the tabs above, so the save below never sees an empty list.
      .finally(() => setReady(true));
  }, [d.presets]);

  // Nothing is saved before the restore above has run.
  const sessionJson = JSON.stringify(snapshot(d.rawTabs, d.activeId, d.agents, { grid: d.grid, tree: d.paneTree, paneIds: d.panes }));
  useEffect(() => {
    if (ready) invoke("save_session", { json: sessionJson }).catch((e) => d.setError(tr("Không lưu được các tab đang mở: {error}", { error: String(e) })));
  }, [ready, sessionJson]);
  return ready;
}

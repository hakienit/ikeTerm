import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Extension, ExtPanel } from "@/lib/extensions";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { LOCAL_HOST } from "@/lib/workflows";

/** A node of a panel, as the host checked it (docs/p6-extensions-spec.md section 9.2). Everything in it is drawn as plain text. */
export type PanelNode =
  | { type: "text"; text: string; tone?: "muted" | "warning" }
  | { type: "list"; items: string[] }
  | { type: "table"; columns: string[]; rows: string[][] }
  | { type: "button"; label: string; action: string }
  | { type: "stack"; children: PanelNode[] };

function Node({ node, onAction, busy }: { node: PanelNode; onAction: (action: string) => void; busy: boolean }) {
  switch (node.type) {
    case "text":
      return <p className={cn("text-sm", node.tone === "muted" && "text-muted-foreground", node.tone === "warning" && "text-state-waiting")}>{node.text}</p>;
    case "list":
      return (
        <ul className="list-disc pl-5 text-sm">
          {node.items.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
      );
    case "table":
      return (
        <Table>
          <TableHeader>
            <TableRow>
              {node.columns.map((c, i) => (
                <TableHead key={i}>{c}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {node.rows.map((r, i) => (
              <TableRow key={i}>
                {r.map((c, j) => (
                  <TableCell key={j}>{c}</TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      );
    case "button":
      return (
        <Button size="sm" variant="outline" className="self-start" disabled={busy} onClick={() => onAction(node.action)}>
          {node.label}
        </Button>
      );
    case "stack":
      return (
        <div className="flex flex-col gap-2">
          {node.children.map((c, i) => (
            <Node key={i} node={c} onAction={onAction} busy={busy} />
          ))}
        </div>
      );
  }
}

/** One panel of an extension: what its module shows now, drawn again after a button of it is pressed, and when `stamp` (how its run
 * stands) changes. */
export function ExtensionPanel({
  hostId,
  host,
  ext,
  panel,
  run,
  stamp,
}: {
  hostId: string;
  host?: string;
  ext: Extension;
  panel: ExtPanel;
  run?: string;
  stamp?: string;
}) {
  const [content, setContent] = useState<PanelNode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const draw = (action?: string) => {
    setBusy(true);
    const ask = { extension: ext.id, panel: panel.id, ...(run ? { run } : {}), ...(action ? { action } : {}) };
    invoke<PanelNode>("extension_panel", hostId === LOCAL_HOST ? { ask } : { hostId, ask })
      .then(
        (c) => {
          setContent(c);
          setError(null);
        },
        (e) => setError(String(e)),
      )
      .finally(() => setBusy(false));
  };
  useEffect(() => draw(), [hostId, ext.id, panel.id, run, stamp]);
  return (
    <Card size="default" className="flex flex-col gap-2" data-testid={`ext-panel-${ext.id}-${panel.id}`}>
      <CardTitle className="flex items-center gap-2">
        {panel.title}
        <span className="text-xs font-normal text-muted-foreground">
          {ext.name}
          {host && ` · ${host}`}
        </span>
        {busy && <LoaderCircle className="size-3.5 animate-spin text-muted-foreground" />}
      </CardTitle>
      {error && <p className="text-xs text-state-error">{error}</p>}
      {content && <Node node={content} onAction={draw} busy={busy} />}
    </Card>
  );
}

/** The panels an extension shows in a run of its workflows. */
export function RunExtensionPanels({ hostId, extension, run, stamp }: { hostId: string; extension: string; run: string; stamp: string }) {
  const [ext, setExt] = useState<Extension | null>(null);
  useEffect(() => {
    invoke<Extension[]>("extension_list", hostId === LOCAL_HOST ? {} : { hostId }).then(
      (l) => setExt(l.find((e) => e.id === extension) ?? null),
      () => setExt(null),
    );
  }, [hostId, extension]);
  const panels = ext?.panels?.filter((p) => p.places.includes("run")) ?? [];
  if (!ext || panels.length === 0) return null;
  return (
    <div className="mt-3 grid gap-2">
      {panels.map((p) => (
        <ExtensionPanel key={p.id} hostId={hostId} ext={ext} panel={p} run={run} stamp={stamp} />
      ))}
    </div>
  );
}

type RemoteHost = { id: string; name: string };

/** Agents › Extensions: the panels of the extensions of this machine's host and of each remote host that answers, that are cards of their
 * own. */
export function ExtensionsView() {
  const [list, setList] = useState<{ hostId: string; host: string; ext: Extension }[] | null>(null);
  useEffect(() => {
    const of = async (hostId: string, host: string) => {
      try {
        if (hostId !== LOCAL_HOST) await invoke("host_connect", { hostId });
        const l = await invoke<Extension[]>("extension_list", hostId === LOCAL_HOST ? {} : { hostId });
        return l.map((ext) => ({ hostId, host, ext }));
      } catch {
        // a host that does not answer, or has no extensions, shows nothing here; Settings says why
        return [];
      }
    };
    void (async () => {
      const remote = await invoke<RemoteHost[]>("remote_hosts").catch(() => [] as RemoteHost[]);
      const all = await Promise.all([of(LOCAL_HOST, tr("Máy này")), ...remote.map((h) => of(h.id, h.name))]);
      setList(all.flat());
    })();
  }, []);
  if (list === null) return null;
  const several = new Set(list.map((x) => x.hostId)).size > 1;
  const cards = list.flatMap((x) => (x.ext.panels ?? []).filter((p) => p.places.includes("tab")).map((p) => ({ ...x, panel: p })));
  if (cards.length === 0)
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{tr("Chưa có panel nào")}</EmptyTitle>
          <EmptyDescription>{tr("Phần mở rộng có panel sẽ hiện ở đây. Cài phần mở rộng ở Cài đặt › Tích hợp › Phần mở rộng.")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  return (
    <div className="grid gap-3 p-3 md:grid-cols-2">
      {cards.map((c) => (
        <ExtensionPanel key={`${c.hostId}/${c.ext.id}/${c.panel.id}`} hostId={c.hostId} host={several ? c.host : undefined} ext={c.ext} panel={c.panel} />
      ))}
    </div>
  );
}

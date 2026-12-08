import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PickSelect } from "@/components/PickSelect";
import { tr } from "@/lib/i18n";
import { HOSTS_CHANGED, type RemoteHost } from "@/lib/remoteHosts";
import { LOCAL_HOST } from "@/lib/workflows";

/** A note a host keeps for a repo (IKE-242). `source` is `desktop` or `agent:<task id>`. */
export type RepoNote = { id: string; repo: string; text: string; source: string; createdAt: string; updatedAt: string };

/** As the host keeps them: 50 notes a repo, 1000 characters a note, 8 KB of whole notes a run. */
const NOTES_MAX = 50;
const NOTE_CHARS = 1000;
const RUN_BYTES = 8 * 1024;

/** The ids of the notes a run does not get: past the first 8 KB of whole notes, newest change first, as the host joins them. */
function unread(notes: RepoNote[]): Set<string> {
  const out = new Set<string>();
  let bytes = 0;
  for (const n of notes) {
    const line = new TextEncoder().encode(`- ${n.text}\n`).length;
    if (out.size || bytes + line > RUN_BYTES) out.add(n.id);
    else bytes += line;
  }
  return out;
}

/**
 * Agents › Ghi chú (IKE-242): the notes a host keeps for each repo. Every headless run in the repo reads them after its prompt; an agent
 * proposes new ones in the queue, and the user adds, edits and deletes them here.
 */
export function NotesView({ epoch, repos }: { epoch: number; repos: string[] }) {
  const [hosts, setHosts] = useState<RemoteHost[]>([]);
  const [hostId, setHostId] = useState(LOCAL_HOST);
  // the host's answer: the notes of the repo shown, and every repo that keeps notes; `null` from a host before notes
  const [list, setList] = useState<{ notes: RepoNote[]; repos: string[] } | null | undefined>(undefined);
  const [repo, setRepo] = useState("");
  const [typed, setTyped] = useState("");
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const args = hostId === LOCAL_HOST ? {} : { hostId };
  useEffect(() => {
    const read = () => void invoke<RemoteHost[]>("remote_hosts").then(setHosts, () => setHosts([]));
    read();
    window.addEventListener(HOSTS_CHANGED, read);
    return () => window.removeEventListener(HOSTS_CHANGED, read);
  }, []);
  // the repo picked or typed, then the repos that keep notes, then this machine's recent ones
  const known = [...new Set([...(repo ? [repo] : []), ...(list?.repos ?? []), ...(hostId === LOCAL_HOST ? repos : [])])];
  const shown = repo || known[0] || "";
  // the host reads a folder as its runs do (a worktree is its repo), so it picks the notes of the repo shown
  useEffect(() => {
    let live = true;
    const connect = hostId === LOCAL_HOST ? Promise.resolve() : invoke("host_connect", { hostId });
    void connect
      .then(() => invoke<{ notes: RepoNote[]; repos: string[] } | null>("note_list", { ...(hostId === LOCAL_HOST ? {} : { hostId }), repo: shown || null }))
      .then(
        (l) => live && (setList(l), setError(null)),
        (e) => live && (setList(undefined), setError(String(e))),
      );
    return () => {
      live = false;
    };
  }, [hostId, shown, epoch, again]);
  const mine = list?.notes ?? [];
  const late = unread(mine);
  const name = (id: string) => (id === LOCAL_HOST ? tr("Máy này") : (hosts.find((h) => h.id === id)?.name ?? id));

  async function act<T>(f: () => Promise<T>): Promise<T | undefined> {
    setError(null);
    try {
      const out = await f();
      setAgain((n) => n + 1);
      return out;
    } catch (e) {
      setError(String(e));
    }
  }

  return (
    <div className="grid gap-3" data-testid="notes-view">
      <div className="flex flex-wrap items-center gap-2">
        {hosts.length > 0 && (
          <PickSelect
            value={hostId}
            onChange={(id) => (setHostId(id), setRepo(""), setError(null))}
            label={tr("Host")}
            options={[LOCAL_HOST, ...hosts.map((h) => h.id)].map((id) => [id, name(id)])}
          />
        )}
        {known.length > 0 && <PickSelect value={shown} onChange={setRepo} label={tr("Repo")} options={known.map((r) => [r, r])} />}
        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed.trim()) (setRepo(typed.trim()), setTyped(""));
          }}
        >
          <Input
            className="h-8 w-64 font-mono text-xs"
            placeholder={tr("Thư mục khác trên host…")}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            aria-label={tr("Thư mục repo")}
          />
          <Button size="sm" variant="ghost" type="submit" disabled={!typed.trim()}>
            {tr("Mở")}
          </Button>
        </form>
      </div>
      {error && <Alert variant="destructive">{error}</Alert>}
      {list === null ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{tr("Host này chưa giữ ghi chú")}</EmptyTitle>
            <EmptyDescription>{tr("Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        list &&
        (shown ? (
          <>
            <p className="text-xs text-muted-foreground">
              {tr("Mọi lần chạy headless trong repo này đọc các ghi chú này sau lời nhắc, ghi chú sửa gần nhất trước, tối đa 8 KB.")}{" "}
              <span data-testid="notes-count">{tr("{n}/{max} ghi chú", { n: mine.length, max: NOTES_MAX })}</span>
            </p>
            <div className="grid gap-2">
              <Textarea
                value={text}
                maxLength={NOTE_CHARS}
                onChange={(e) => setText(e.target.value)}
                placeholder={tr("Một điều agent nên biết về repo này")}
                aria-label={tr("Ghi chú mới")}
              />
              <div>
                <Button
                  size="sm"
                  disabled={!text.trim() || mine.length >= NOTES_MAX}
                  onClick={() =>
                    // the host keeps a worktree's note under its repo: show that one
                    void act(() => invoke<RepoNote>("note_add", { ...args, repo: shown, text })).then((n) => n && (setText(""), setRepo(n.repo)))
                  }
                >
                  {tr("Thêm ghi chú")}
                </Button>
              </div>
            </div>
            {mine.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("Repo này chưa có ghi chú.")}</p>
            ) : (
              <ul className="grid gap-2">
                {mine.map((n) => (
                  <li key={n.id} className="grid gap-1.5 rounded-md border p-3 text-sm" data-testid={`note-${n.id}`}>
                    {editing?.id === n.id ? (
                      <Textarea
                        value={editing.text}
                        maxLength={NOTE_CHARS}
                        onChange={(e) => setEditing({ id: n.id, text: e.target.value })}
                        aria-label={tr("Sửa ghi chú")}
                      />
                    ) : (
                      <span className="whitespace-pre-wrap">{n.text}</span>
                    )}
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span>{n.source.startsWith("agent:") ? tr("agent đề xuất, bạn đã duyệt") : tr("bạn viết")}</span>
                      <span>· {new Date(n.updatedAt).toLocaleString()}</span>
                      {late.has(n.id) && <Badge variant="outline">{tr("quá 8 KB: lần chạy không nhận")}</Badge>}
                      <span className="ml-auto flex gap-1.5">
                        {editing?.id === n.id ? (
                          <>
                            <Button size="xs" variant="ghost" onClick={() => setEditing(null)}>
                              {tr("Hủy")}
                            </Button>
                            <Button
                              size="xs"
                              disabled={!editing.text.trim()}
                              onClick={() =>
                                void act(() => invoke<RepoNote>("note_update", { ...args, id: n.id, text: editing.text })).then((n) => n && setEditing(null))
                              }
                            >
                              {tr("Lưu")}
                            </Button>
                          </>
                        ) : (
                          <>
                            <Button size="xs" variant="ghost" onClick={() => setEditing({ id: n.id, text: n.text })}>
                              {tr("Sửa")}
                            </Button>
                            <Button size="xs" variant="ghost" onClick={() => void act(() => invoke("note_delete", { ...args, id: n.id }))}>
                              {tr("Xóa")}
                            </Button>
                          </>
                        )}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>{tr("Chưa có repo nào")}</EmptyTitle>
              <EmptyDescription>{tr("Gõ thư mục của một repo trên host để thêm ghi chú cho nó.")}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ))
      )}
    </div>
  );
}

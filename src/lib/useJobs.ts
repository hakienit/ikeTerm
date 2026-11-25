import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Job } from "@/lib/jobs";

/** Jobs of ikeTerm's own workflows, kept in ikeTerm's data folder. Each change saves the whole list. */
export function useJobs(): { jobs: Job[]; add: (job: Job) => Promise<void>; patch: (id: string, change: Partial<Job>) => Promise<void> } {
  const [jobs, setJobs] = useState<Job[]>([]);
  // The latest list, so two changes in a row build on each other instead of on a render's copy.
  const latest = useRef<Job[]>([]);
  useEffect(() => {
    invoke<string | null>("jobs_load")
      .then((text) => {
        const list = text ? (JSON.parse(text) as unknown) : [];
        latest.current = Array.isArray(list) ? (list as Job[]) : [];
        setJobs(latest.current);
      })
      .catch(() => {});
  }, []);
  const write = useCallback(async (next: Job[]) => {
    latest.current = next;
    setJobs(next);
    await invoke("jobs_save", { json: JSON.stringify(next, null, 2) });
  }, []);
  const add = useCallback((job: Job) => write([...latest.current.filter((j) => j.id !== job.id), job]), [write]);
  const patch = useCallback((id: string, change: Partial<Job>) => write(latest.current.map((j) => (j.id === id ? { ...j, ...change } : j))), [write]);
  return { jobs, add, patch };
}

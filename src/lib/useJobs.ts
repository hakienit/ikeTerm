import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isJob, type Job } from "@/lib/jobs";

/** Jobs of ikeTerm's own workflows, kept in ikeTerm's data folder. Each change saves the whole list. */
/** A change to a job: its new fields, or a function of the job as it is now (null: nothing to change). */
export type JobChange = Partial<Job> | ((job: Job) => Partial<Job> | null);

export function useJobs(): { jobs: Job[]; add: (job: Job) => Promise<void>; patch: (id: string, change: JobChange) => Promise<void> } {
  const [jobs, setJobs] = useState<Job[]>([]);
  // The latest list, so two changes in a row build on each other instead of on a render's copy.
  const latest = useRef<Job[]>([]);
  useEffect(() => {
    invoke<string | null>("jobs_load")
      .then((text) => {
        const list = text ? (JSON.parse(text) as unknown) : [];
        latest.current = Array.isArray(list) ? list.filter(isJob) : [];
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
  // A function change is built from the latest copy of the job, so two writers appending to one list do not lose each other.
  const patch = useCallback(
    async (id: string, change: JobChange) => {
      const job = latest.current.find((j) => j.id === id);
      if (!job) return;
      const next = typeof change === "function" ? change(job) : change;
      if (next) await write(latest.current.map((j) => (j.id === id ? { ...j, ...next } : j)));
    },
    [write],
  );
  return { jobs, add, patch };
}

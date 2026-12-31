/**
 * The Task a line of the host's log names by its id alone (IKE-492): the line holds no `title`. A line from before holds one and reads as it did;
 * a line of a run keeps being named by its run. Pure.
 */
export const untitledTask = (e: { data?: Record<string, unknown> | null }): string | undefined => {
  const { title, run, task } = e.data ?? {};
  return typeof title !== "string" && typeof run !== "string" && typeof task === "string" && task ? task : undefined;
};

/** Its title from the list at hand; a Task the list does not hold (or no list yet) reads by its short id. */
export const taskName = (id: string, titles: ReadonlyMap<string, string | null>): string => titles.get(id) || id.slice(0, 8);

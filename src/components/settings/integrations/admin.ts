import { invoke } from "@tauri-apps/api/core";
import { tr } from "@/lib/i18n";

export type AdminOut = { code: number | null; stdout: string; stderr: string };

/** Runs an allowed `claude plugin|mcp ...` command for the active account (Rust `claude_admin`). */
export const admin = (args: string[]) => invoke<AdminOut>("claude_admin", { args });

/** The last line `claude` printed about a failure, or the exit code. */
export const failure = (o: AdminOut) =>
  (o.stderr.trim() || o.stdout.trim()).split("\n").pop() || (o.code === null ? tr("Quá thời gian chờ.") : `exit ${o.code}`);

// Run: node --experimental-strip-types src/lib/statusSince.check.ts
import { statusSince } from "./statusSince.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (a !== b) throw new Error(`${what}: ${a} != ${b}`);
};
eq(statusSince(undefined, { status: "idle" }, 500), 500, "first sight starts now");
eq(statusSince({ status: "busy", since: 100 }, { status: "idle" }, 500), 500, "a changed status starts now");
eq(statusSince({ status: "idle", since: 100 }, { status: "idle", lastActivity: 50 }, 500), 100, "no work since: keeps its start");
eq(statusSince({ status: "idle", since: 100 }, { status: "idle", lastActivity: null }, 500), 100, "no transcript: keeps its start");
eq(statusSince({ status: "idle", since: 100 }, { status: "idle", lastActivity: 300 }, 500), 300, "a short turn between two polls restarts the idle clock");
eq(statusSince({ status: "idle", since: 100 }, { status: "idle", lastActivity: 900 }, 500), 500, "a clock ahead of this one never lies in the future");
eq(statusSince({ status: "busy", since: 100 }, { status: "busy", lastActivity: 300 }, 500), 100, "a busy agent keeps its start");
console.log("statusSince ok");

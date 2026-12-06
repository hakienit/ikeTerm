// Run: node --experimental-strip-types src/lib/remoteHosts.check.ts
import { EMPTY_DRAFT, draftErrors, draftOf, hostOf, sshCheckCommand } from "./remoteHosts.ts";

const eq = (a: unknown, b: unknown, what = "") => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what} got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};

const ok = { ...EMPTY_DRAFT, name: "Build box", destination: "me@build.example" };

// a good draft has no error; the three fields that ssh or a remote shell could misread are refused
eq(draftErrors(ok), {});
eq(draftErrors({ ...ok, destination: "-oProxyCommand=x" }), { destination: true });
eq(draftErrors({ ...ok, destination: "a b" }), { destination: true });
eq(draftErrors({ ...ok, destination: "me@m;rm -rf ~" }), { destination: true });
eq(draftErrors({ ...ok, destination: "" }), { destination: true });
eq(draftErrors({ ...ok, destination: "me@[::1]" }), {});
eq(draftErrors({ ...ok, name: "   " }), { name: true });
eq(draftErrors({ ...ok, name: "x".repeat(61) }), { name: true });
eq(draftErrors({ ...ok, port: "0" }), { port: true });
eq(draftErrors({ ...ok, port: "65536" }), { port: true });
eq(draftErrors({ ...ok, port: "22x" }), { port: true });
eq(draftErrors({ ...ok, port: "2222" }), {});
eq(draftErrors({ ...ok, hostPath: "~/bin/iketerm host" }), { hostPath: true });
eq(draftErrors({ ...ok, hostPath: "~/bin/iketerm-host" }), {});
eq(draftErrors({ ...ok, identity: "-oX" }), { identity: true });
eq(draftErrors({ ...ok, identity: "/home/me/my keys/id" }), {});
eq(draftErrors({ ...ok, identity: "C:\\Users\\me\\keys\\id" }), {});
for (const k of ["/k;rm x", "/k'$(x)", "/k`x`", "/k|x", "/k&x"]) eq(draftErrors({ ...ok, identity: k }), { identity: true });

// what is sent is trimmed and leaves out an empty optional field; a draft made from a host goes back to the same host
eq(hostOf({ ...ok, name: " Build box ", port: " 2222 " }), { id: "", name: "Build box", destination: "me@build.example", port: 2222 });
const h = { id: "h1", name: "A", destination: "me@a", port: 22, identity: "/k", hostPath: "~/iketerm-host" };
eq(hostOf(draftOf(h)), h);
eq(hostOf(draftOf({ id: "h2", name: "B", destination: "me@b" })), { id: "h2", name: "B", destination: "me@b" });

// the line for the first connection names the key file and port, and quotes a path with a space
eq(sshCheckCommand({ destination: "me@build.example" }), "ssh me@build.example true");
eq(sshCheckCommand({ destination: "me@m", port: 2222, identity: "/home/me/my keys/id" }), "ssh -p 2222 -i '/home/me/my keys/id' me@m true");
eq(sshCheckCommand({ destination: "me@m" }).includes("StrictHostKeyChecking"), false);
console.log("remoteHosts.check: ok");

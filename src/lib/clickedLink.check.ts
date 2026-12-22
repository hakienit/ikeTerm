import { takeLink } from "./clickedLink.ts";

function click(attrs: Record<string, string> | null) {
  let stopped = false;
  const link = attrs && { getAttribute: (n: string) => attrs[n] ?? null };
  const address = takeLink({ target: { closest: () => link }, preventDefault: () => void (stopped = true) });
  return JSON.stringify([address, stopped]);
}

function eq(got: string, want: unknown, what: string) {
  if (got !== JSON.stringify(want)) throw new Error(`${what}: ${got}`);
}

eq(click(null), [null, false], "not a link: the click goes on");
eq(click({}), ["", true], "a link without address is still stopped");
eq(click({ href: "" }), ["", true], "an empty address is stopped");
eq(click({ "xlink:href": "https://a.invalid" }), ["https://a.invalid", true], "SVG xlink:href");
eq(click({ href: "#x", "xlink:href": "https://a.invalid" }), ["#x", true], "href wins over xlink:href");
let selector = "";
takeLink({ target: { closest: (s: string) => ((selector = s), null) }, preventDefault: () => {} });
eq(JSON.stringify(selector.split(", ")), ["a", "area", "math[href]", "math [href]"], "what counts as a link");
console.log("clickedLink ok");

# UI polish backlog (IKE-237) and open items from the design canvas (IKE-238)

Linear was not reachable when this was written, so the findings were kept here. Linear works again (2026-12-09): the work and its gaps are recorded in IKE-237 (Done) and IKE-238 (In Review). This file stays as the detailed list.

## Appearance findings (IKE-237, appearance only)

- Agents board: job card buttons ("Approve, run stage 2…", "Reject…") are cut off on narrow board cards.
- Agents Task board: the "Done" column scrolls off the right edge at 1360 px width.

## Flow pages that no longer match the app (need the user's approval to change)

- Framework A8: the page says Settings search skips library items; the app lists matching workflows and roles under a Framework heading.
- Framework A9: the page says unsaved drafts are lost without asking; the app asks "Discard the unsaved changes to …?".
- Agents B9: the page says List rows have an "open terminal" button; they show only Stop, Continue and the changes chip (Board cards have the button).
- Monitor H5 is an OS notification: `monitor.host.error` shows the host card and its error count, not the notification itself.

## Frames that cover a flow only in part

- Agents F6 (arrows and legend) is a legend label; Q4 (six-link chain) is one trace card; T9 is the card after the drop; Q9 is the Trace section with a Monitor present.
- Browser D2 is a native `title` tooltip, which a static frame cannot draw: the frame keeps the button that carries it.

## FRDs 08–12 on the canvas

FRDs 08–12 (host, runtime, remote, extensions, api) have no flow page, so their flows are their requirements: `scripts/design.mjs` reads the `### FR-…` headings of `docs/frd/<name>.md` as the flow ids, and a frame lists them in its row (`frd/10-remote`, `FR-R3`). 53 frames: Host 12, Runtime 5, Remote hosts 8, Extensions 19, API and phone 17 (captured by `e2e/capture-design-{host,runtime,remote,extensions,api}.spec.ts`). Requirements with no screen of their own (protocol, files, the event log, the hook) are `NO_UI` rows that name the frame that shows their result.

- Runtime (FRD 09) is mostly the Agents frames; only the Task list, a gate and a Plan have frames of their own. The other FRs point at `agents.*` frames.
- The auto-recovery countdown of the host-lost banner (FR-H1) needs a fake clock and is not a frame; the host that did not start is (`host.lifecycle.down`).
- Phone page for phones (FR-P7) is a web page of the host, not an app screen: the frames show its Settings side (code, devices, PIN, home network), not the page itself.
- A frame keeps the scroll position of a panel now (`data-scroll-top`), so a control below the fold of a long Settings page is shown. Frames saved before this show the top of the page.

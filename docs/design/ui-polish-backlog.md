# UI polish backlog (IKE-237) and open items from the design canvas (IKE-238)

Linear was not reachable when this was written, so the findings were kept here. Linear works again (2026-12-09): the work and its gaps are recorded in IKE-237 (Done) and IKE-238 (In Review). This file stays as the detailed list.

## Appearance findings (IKE-237, appearance only)

- Agents board: job card buttons ("Approve, run stage 2…", "Reject…") are cut off on narrow board cards.
- Agents Task board: the "Done" column scrolls off the right edge at 1360 px width.

### Seen in the installed 0.0.15 app during P9 manual QA (2026-12-09, 1920 px window)

- Agents › Agent tasks: after a second task exists, the Task list on the left overlaps the detail pane. The "Running" badge of the first item is hidden under the detail title and the card border runs under the detail text. Fixed in 35913cb (IKE-245): the list column has `min-w-0 grid-cols-1`; an e2e test keeps a long title in its column.
- New Task dialog: opening Advanced makes the dialog taller than the window area, so it scrolls and the header (title, intro) goes out of view; the Run button stays at the bottom edge close to the Dock. Retracted: the dialog header is sticky and my screenshot region cut the dialog; not reproduced.
- Monitor panel tabs (`src/components/MonitorPanel.tsx`, the Monitor / Events / Inbox tablist): the active tab is drawn as a square outline box and the primary underline is not readable, so the active state does not look like the other tab bars. User report with screenshot, 2026-12-09. Not yet reproduced in a dev build; the tab has `focus-visible:ring-2 ring-inset` with `rounded-none`, which may be what draws the box. Fixed in 35913cb (IKE-245): the active tab colours only its bottom border.
- Switch (`src/components/ui/switch.tsx`, seen on the host monitor card "QA sandbox issues"): when on, the white thumb sits left of the track end, not at the right edge, so on and off read alike. User report with screenshot, 2026-12-09. Not yet reproduced in a dev build. Fixed in 35913cb (IKE-245): `in-data-[size=sm]` matched the Card of size sm; the size is now read from the switch's own group.
- Agents › Agent tasks, confirmed again by the user with a second screenshot: the list column overlaps the detail pane for every task, and the "Done" badge of the detail title sits on top of the list item.
- New monitor dialog, step 5: the workflow picker does not say that the model is chosen when the proposal is approved (the QA row expects "a workflow that uses haiku", and no workflow in the list names a model). Fixed (IKE-245): a line under the picker says the model is chosen when the proposal is approved.

## Flow pages and the app

- Framework A8, Framework A9 and Agents B9 were first listed here as pages that disagree with the app. They do not: each flow page is a review log (before, decision, done), approved and pushed on 2026-11-28; its "before" column describes the state before the fix and its decision column describes what the app does now. Nothing to change (IKE-246, closed).
- Monitor H5 is an OS notification: `monitor.host.error` shows the host card and its error count, not the notification itself.

## Frames that cover a flow only in part

- Agents F6 (arrows and legend) is a legend label; Q4 (six-link chain) is one trace card; T9 is the card after the drop; Q9 is the Trace section with a Monitor present.
- Browser D2 is a native `title` tooltip, which a static frame cannot draw: the frame keeps the button that carries it.

## FRDs 08–12 on the canvas

FRDs 08–12 (host, runtime, remote, extensions, api) have no flow page, so their flows are their requirements: `scripts/design.mjs` reads the `### FR-…` headings of `docs/frd/<name>.md` as the flow ids, and a frame lists them in its row (`frd/10-remote`, `FR-R3`). 53 frames: Host 12, Runtime 5, Remote hosts 8, Extensions 19, API and phone 17 (captured by `e2e/capture-design-{host,runtime,remote,extensions,api}.spec.ts`). Requirements with no screen of their own (protocol, files, the event log, the hook) are `NO_UI` rows that name the frame that shows their result.

- Runtime (FRD 09) is mostly the Agents frames; only the Task list, a gate and a Plan have frames of their own. The other FRs point at `agents.*` frames.
- The auto-recovery countdown of the host-lost banner (FR-H1) is a frame (`host.lifecycle.recovering`, saved with a paused fake clock: one failed try, next try in 2 s); the host that did not start is `host.lifecycle.down`.
- The phone page (FR-P7) is a web page of the host, not an app screen. Its Settings side has frames (`api.web.*`), and the page itself has four (`api.web.page.pair`, `.chat`, `.approve`, `.lan`), saved by `e2e/capture-design-phone.spec.ts` from `src-tauri/phone-web` served from disk with made-up answers. The page is Vietnamese and dark only, so the frames are drawn as a 390 px phone and ignore the canvas theme switch (`<meta name="theme-fixed">`). Not framed: the unfenced warning strip, the locked-PIN state.
- A frame keeps the scroll position of a panel now (`data-scroll-top`), so a control below the fold of a long Settings page is shown. Frames saved before this show the top of the page; all of them were saved again on 2026-12-09 (22 capture specs, run one or two at a time against one dev server: four at once time out).

## Themes and formal ACs on the canvas (2026-12-09)

- The canvas has a theme switch (`docs/design/theme.js`, generated from `src/lib/themes.ts`): every frame can be opened as `frames/<id>.html?theme=<theme>`. Looked at by eye: Paper Light (the only light theme) on a sample from every module, Frost Glass and Ink Mono on two frames. Amber and Dusk are generated and load, but nobody looked at them. No hard-coded dark surface found. A script that flags large dark surfaces in Paper Light gave false positives only (translucent colours). In a frame the terminal text keeps the colours xterm painted (the cursor stays indigo); the theme's own background and text colour are laid over it.
- `docs/design/acs.js` maps the 28 formal ACs (p0-host-spec section 14, product-goal-v2-discovery section 4.9, source-control-spec) to frames: 12 shown, 10 partial, 5 no screen (each names its test or CI job), 1 not built (amend and sign-off, `SC-P4.1`). `npm run check` compares the file with the three specs.
- Every FRD flow is an AC; the canvas counts them from `docs/design/flows.js` (408 flows: 384 shown, 24 explained).
- Not mapped: requirement lists with no AC (PLAN.md, product-goal-v2.1.md M1-M9, p1-p7, P8, p9-spec.md).

# UI polish backlog (IKE-237) and open items from the design canvas (IKE-238)

Linear was not reachable when this was written, so the findings are kept here until tickets can be made.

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

## Not on the canvas yet

- FRDs 08–12 (host, runtime, remote, extensions, api) have no flow page; their screens appear only where another module's frames show them.

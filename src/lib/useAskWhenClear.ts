// What asks the owner something on its own, after a wait, opens over nothing: not a dialog, a menu or a list opened meanwhile, and not over a
// field being typed in, where its first key would answer it unread. Read off the page, so what is mounted anywhere in the app counts.
import { useLayoutEffect, useState } from "react";

/** The roles of what opens over the app and takes the keys: also what covers a native webview (`useOverlayOpen`). */
export const OVERLAY_ROLES = '[role="dialog"], [role="menu"], [role="listbox"]';
const OPEN = `${OVERLAY_ROLES}, [role="alertdialog"]`;
/** Focused, it is being typed in; a terminal's hidden textarea is one. */
const TYPING =
  'textarea, [contenteditable]:not([contenteditable="false"]), input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="reset"], [type="image"], [type="file"], [type="range"], [type="color"])';

/** Where the keys were as a question opened: they go back there when it closes. Null when that was nowhere, or cannot take them now. */
export const heldFocus = (el: Element | null): HTMLElement | null =>
  el instanceof HTMLElement && el !== document.body && el.isConnected && !el.matches(":disabled") ? el : null;

/** `now`: true once `want` has stood with nothing open and no field focused, and from then until `want` ends: what is asked is a dialog itself,
 * and one opened over it stacks on it. `held`: it waits, and for longer than a closing menu takes to leave, so it is worth a sentence.
 * `also`: what else covers the one who asks, as a selector. */
export function useAskWhenClear(want: boolean, also = ""): { now: boolean; held: boolean } {
  const [clear, setClear] = useState(false);
  const [held, setHeld] = useState(false);
  // set while rendering, so the next thing asked starts from "not clear"
  if (!want && (clear || held)) {
    setClear(false);
    setHeld(false);
  }
  // before the paint: with nothing in the way, "waiting" is never seen
  useLayoutEffect(() => {
    if (!want || clear) return;
    let timer = 0;
    const look = () => {
      // nothing opens under a press or a drag, which would take the click or the drop: the page is `:active` through both
      if (document.documentElement.matches(":active")) return;
      const typing = !!document.activeElement?.matches(TYPING);
      const over = [...document.querySelectorAll(also ? `${OPEN}, ${also}` : OPEN)];
      if (!typing && !over.length) return setClear(true);
      // the menu the question was asked from is still leaving as a quick answer comes: it holds, and nothing is said of it
      setHeld(typing || over.some((el) => el.getAttribute("data-state") !== "closed"));
    };
    // once the event is over: at `focusout` the focus has not landed yet, and at `pointerup` the click is still to come
    const later = () => {
      clearTimeout(timer);
      timer = window.setTimeout(look);
    };
    // a focused field taken off the page sends no `focusout` everywhere: the change of the page tells it
    const seen = new MutationObserver(look);
    seen.observe(document.body, { childList: true, subtree: true, attributeFilter: ["inert"] });
    // a drag ends with `dragend`, no `pointerup`; a release or a drag's end the page was not told of shows at the next move
    const heard = [
      ["focusout", later],
      ["pointerup", later],
      ["dragend", later],
      ["pointermove", look],
    ] as const;
    for (const [event, on] of heard) document.addEventListener(event, on, true);
    look();
    return () => {
      seen.disconnect();
      clearTimeout(timer);
      for (const [event, on] of heard) document.removeEventListener(event, on, true);
    };
  }, [want, clear, also]);
  return { now: want && clear, held: want && !clear && held };
}

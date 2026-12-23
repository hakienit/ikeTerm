import { useCallback, useRef } from "react";

/**
 * Ref of the card another screen opened: it is scrolled to and takes the focus itself, never a button in it. Only once: a card
 * that comes back (a host that reconnected) takes neither again. The card needs `tabIndex={-1}`.
 */
export function useReveal() {
  const revealed = useRef(false);
  return useCallback((el: HTMLElement | null) => {
    if (!el || revealed.current) return;
    revealed.current = true;
    el.scrollIntoView({ block: "nearest" });
    el.focus({ preventScroll: true });
  }, []);
}

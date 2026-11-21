import { useEffect, useState } from "react";

/** An open/closed state kept in localStorage under `key` ("1" open). `openOn`: a window event that opens it, such as a
 * terminal asking to show a file or a link. */
export function useStoredToggle(key: string, openOn?: string) {
  const [open, setOpen] = useState(() => localStorage.getItem(key) === "1");
  const toggle = () =>
    setOpen((o) => {
      localStorage.setItem(key, o ? "0" : "1");
      return !o;
    });
  useEffect(() => {
    if (!openOn) return;
    const show = () =>
      setOpen((o) => {
        if (!o) localStorage.setItem(key, "1");
        return true;
      });
    window.addEventListener(openOn, show);
    return () => window.removeEventListener(openOn, show);
  }, []);
  return [open, toggle] as const;
}

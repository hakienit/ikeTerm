import { invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { initialLang, translate, type Lang } from "./translate.ts";

export const LANGS: { id: Lang; label: string }[] = [
  { id: "vi", label: "Tiếng Việt" },
  { id: "en", label: "English" },
];

const KEY = "iketerm.lang";

let lang: Lang = initialLang(localStorage.getItem(KEY), navigator.language);
const listeners = new Set<() => void>();

export const tr = (key: string, params?: Record<string, string | number>) => translate(lang, key, params);

/** Call once in the root component: it renders again on a language change, and so do its children. */
export function useLang(): Lang {
  return useSyncExternalStore(
    (cb) => (listeners.add(cb), () => listeners.delete(cb)),
    () => lang,
  );
}

/** Rust error messages follow the same language. */
function syncBackend() {
  invoke("set_lang", { lang }).catch(() => {});
}

export function setLang(next: Lang) {
  lang = next;
  localStorage.setItem(KEY, next);
  document.documentElement.lang = next;
  syncBackend();
  listeners.forEach((cb) => cb());
}

/** Before the first render, so the page never flashes the other language. */
export function applyLang() {
  document.documentElement.lang = lang;
  syncBackend();
}

import { en } from "./en.ts";

export type Lang = "vi" | "en";

/** The saved language, else the system language (Vietnamese or English). */
export function initialLang(saved: string | null, system: string): Lang {
  if (saved === "vi" || saved === "en") return saved;
  return system.toLowerCase().startsWith("vi") ? "vi" : "en";
}

/**
 * Text for `key`. The key is the Vietnamese text, so a missing English entry falls back to Vietnamese. `{name}` marks a value
 * from `params`. An English entry `one|other` takes its second form unless `params.count` is 1.
 */
export function translate(l: Lang, key: string, params?: Record<string, string | number>): string {
  let text = l === "en" ? (en[key] ?? key) : key;
  if (l === "en" && text.includes("|")) text = text.split("|")[params?.count === 1 ? 0 : 1];
  return params ? text.replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? "")) : text;
}

// Localized data fields: a plain string means English; a map is { en, zh, ... }.
import type { Locale } from "./i18n";

export type LText = string | Record<string, string>;

export interface Localized {
  text: string;
  /** True when the requested locale had no text and English (or another) was used. */
  fallback: boolean;
  /** The language the text is actually in, for the lang attribute. */
  lang: string;
}

export function loc(value: LText | null | undefined, locale: Locale): Localized {
  if (value == null) return { text: "", fallback: false, lang: locale };
  if (typeof value === "string") return { text: value, fallback: locale !== "en", lang: "en" };
  const own = value[locale];
  if (typeof own === "string" && own.trim()) return { text: own, fallback: false, lang: locale };
  if (typeof value.en === "string") return { text: value.en, fallback: true, lang: "en" };
  const first = Object.entries(value).find(([, v]) => typeof v === "string" && v.trim());
  return first ? { text: first[1], fallback: true, lang: first[0] } : { text: "", fallback: false, lang: locale };
}

/** Every string a localized field carries, for search indexes. */
export function allTexts(value: LText | null | undefined): string[] {
  if (value == null) return [];
  return typeof value === "string" ? [value] : Object.values(value).filter((v) => typeof v === "string");
}

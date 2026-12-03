// *text* fields: a plain string means English; a map is keyed by BCP 47 tags ({en, zh} or {en, "zh-Hans"}).
import type { Locale } from "./i18n";

export type LText = string | Record<string, string>;

export interface Localized {
  text: string;
  /** True when the requested locale had no text and another language was used. */
  fallback: boolean;
  /** BCP 47 tag of the text actually shown, for the lang attribute. */
  lang: string;
}

const base = (tag: string) => tag.toLowerCase().split("-")[0];

/** Chinese script of a tag: Hant for zh-Hant / zh-TW / zh-HK / zh-MO, Hans otherwise. Other languages have none. */
function script(tag: string): string | null {
  const t = tag.toLowerCase();
  if (base(t) !== "zh") return null;
  return /-(hant|tw|hk|mo)(-|$)/.test(t) ? "hant" : "hans";
}

/**
 * Find the entry of a locale map that serves `locale`: the exact tag, then the same base language in the same
 * script. The zh UI is Simplified, so a zh-Hant entry never serves it (that is a fallback, not a match).
 */
function pick(map: Record<string, string>, locale: string): [string, string] | undefined {
  const ok = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
  if (ok(map[locale])) return [locale, map[locale]];
  return Object.entries(map).find(([k, v]) => base(k) === base(locale) && script(k) === script(locale) && ok(v));
}

export function loc(value: LText | null | undefined, locale: Locale): Localized {
  if (value == null) return { text: "", fallback: false, lang: locale };
  if (typeof value === "string") return { text: value, fallback: base(locale) !== "en", lang: "en" };
  const own = pick(value, locale);
  if (own) return { text: own[1], fallback: false, lang: own[0] };
  const en = pick(value, "en");
  if (en) return { text: en[1], fallback: true, lang: "en" };
  const first = Object.entries(value).find(([, v]) => typeof v === "string" && v.trim());
  return first ? { text: first[1], fallback: true, lang: first[0] } : { text: "", fallback: false, lang: locale };
}

/** Every string a text field carries, for search indexes. */
export function allTexts(value: LText | null | undefined): string[] {
  if (value == null) return [];
  return typeof value === "string" ? [value] : Object.values(value).filter((v) => typeof v === "string");
}

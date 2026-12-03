// Locale plumbing. No framework: plain JSON catalogs and a tiny t().
import en from "../messages/en.json";
import zh from "../messages/zh.json";

export const LOCALES = ["en", "zh"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";
/** BCP 47 tag for <html lang>, hreflang and answer blocks. */
export const HTML_LANG: Record<string, string> = { en: "en", zh: "zh-Hans" };

type Catalog = Record<string, unknown>;
const CATALOGS: Record<Locale, Catalog> = { en, zh };

export function isLocale(x: string): x is Locale {
  return (LOCALES as readonly string[]).includes(x);
}

function lookup(cat: Catalog, key: string): string | undefined {
  let cur: unknown = cat;
  for (const part of key.split(".")) {
    if (cur && typeof cur === "object" && part in (cur as Catalog)) cur = (cur as Catalog)[part];
    else return undefined;
  }
  return typeof cur === "string" ? cur : undefined;
}

export type Vars = Record<string, string | number>;
export type T = (key: string, vars?: Vars) => string;

export function interpolate(s: string, vars?: Vars): string {
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

/** Translator for a locale. Missing keys fall back to English, then to the key itself. */
export function getT(locale: Locale): T {
  return (key, vars) => interpolate(lookup(CATALOGS[locale], key) ?? lookup(CATALOGS.en, key) ?? key, vars);
}

/** Pick the best locale from an Accept-Language-style list (navigator.languages). */
export function negotiate(prefs: readonly string[]): Locale {
  for (const p of prefs) {
    const base = p.toLowerCase().split("-")[0];
    if (isLocale(base)) return base;
  }
  return DEFAULT_LOCALE;
}

/** hreflang alternates for a path below the locale, e.g. "/leaderboard/". */
export function alternates(rest: string, locale: Locale) {
  return {
    canonical: `/${locale}${rest}`,
    languages: Object.fromEntries(LOCALES.map((l) => [HTML_LANG[l], `/${l}${rest}`])),
  };
}

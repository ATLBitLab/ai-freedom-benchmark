"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { HTML_LANG, LOCALES, type Locale } from "@/lib/i18n";

// Each locale is named in its own language, so these autonyms are not catalog strings.
const AUTONYM: Record<Locale, string> = { en: "English", zh: "中文" };

export function LangSwitch({ locale, label }: { locale: Locale; label: string }) {
  const path = usePathname() ?? `/${locale}/`;
  const rest = path.replace(/^\/(en|zh)(?=\/|$)/, "");
  return (
    <span className="langswitch" role="group" aria-label={label}>
      {LOCALES.map((l) =>
        l === locale ? (
          <span key={l} aria-current="true" lang={HTML_LANG[l]}>
            {AUTONYM[l]}
          </span>
        ) : (
          <Link key={l} href={`/${l}${rest || "/"}`} lang={HTML_LANG[l]} hrefLang={HTML_LANG[l]}>
            {AUTONYM[l]}
          </Link>
        ),
      )}
    </span>
  );
}

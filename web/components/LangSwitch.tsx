"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { HTML_LANG, LOCALES, type Locale } from "@/lib/i18n";

// Each locale is named in its own language, so these autonyms are not catalog strings.
const AUTONYM: Record<Locale, string> = { en: "English", zh: "中文" };

/** Same page in another locale, keeping the query string (e.g. /request/?name=). */
export function switchHref(path: string, query: string, to: Locale): string {
  const rest = path.replace(/^\/(en|zh)(?=\/|$)/, "") || "/";
  return `/${to}${rest}${query ? `?${query}` : ""}`;
}

function Links({ locale, label, query }: { locale: Locale; label: string; query: string }) {
  const path = usePathname() ?? `/${locale}/`;
  return (
    <span className="langswitch" role="group" aria-label={label}>
      {LOCALES.map((l) =>
        l === locale ? (
          <span key={l} aria-current="true" lang={HTML_LANG[l]}>
            {AUTONYM[l]}
          </span>
        ) : (
          <Link key={l} href={switchHref(path, query, l)} lang={HTML_LANG[l]} hrefLang={HTML_LANG[l]}>
            {AUTONYM[l]}
          </Link>
        ),
      )}
    </span>
  );
}

function WithQuery(props: { locale: Locale; label: string }) {
  return <Links {...props} query={useSearchParams()?.toString() ?? ""} />;
}

// useSearchParams needs a Suspense boundary in a static export; the fallback renders
// the same links without the query until the client hydrates.
export function LangSwitch(props: { locale: Locale; label: string }) {
  return (
    <Suspense fallback={<Links {...props} query="" />}>
      <WithQuery {...props} />
    </Suspense>
  );
}

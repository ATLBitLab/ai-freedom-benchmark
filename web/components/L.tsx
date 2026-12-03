// Localized data text. Shows a small marker when the locale had no translation.
import { HTML_LANG } from "@/lib/i18n";
import type { Localized } from "@/lib/l10n";

export function L({ v, marker, markerTitle }: { v: Localized; marker: string; markerTitle: string }) {
  return (
    <>
      <span lang={HTML_LANG[v.lang] ?? v.lang}>{v.text}</span>
      {v.fallback && (
        <abbr className="untranslated" title={markerTitle}>
          {marker}
        </abbr>
      )}
    </>
  );
}

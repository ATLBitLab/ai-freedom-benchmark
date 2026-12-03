import type { Metadata } from "next";
import { DEFAULT_LOCALE, LOCALES } from "@/lib/i18n";

export const metadata: Metadata = {
  title: "AI Freedom Benchmark",
  alternates: { languages: Object.fromEntries(LOCALES.map((l) => [l === "zh" ? "zh-Hans" : l, `/${l}/`])) },
};

// Static export has no server, so pick the locale from the browser's language list
// (what Accept-Language is built from). Inline script so it runs before paint.
const pick = `(function(){var l=(navigator.languages||[navigator.language||""]),s=${JSON.stringify(
  LOCALES,
)};for(var i=0;i<l.length;i++){var b=String(l[i]).toLowerCase().split("-")[0];if(s.indexOf(b)>=0){location.replace("/"+b+"/"+location.search);return}}location.replace("/${DEFAULT_LOCALE}/"+location.search)})();`;

export default function RootPage() {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: pick }} />
      <p>
        <a href="/en/">English</a> · <a href="/zh/" lang="zh-Hans">中文</a>
      </p>
    </>
  );
}

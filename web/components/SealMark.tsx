// The seal mark: the masthead's red square with 自由 stacked, 由 under a redaction bar (globals.css .seal),
// drawn as SVG so it scales from a favicon to a full slide. The glyphs are Noto Serif SC Black outlines (OFL),
// extracted from @fontsource/noto-serif-sc 900, so the mark never waits on a font. Geometry is the .seal's in a
// 100-unit box: glyphs 39.5 units (15/38 px), bar x 7.9-92.1, y 58-84 (left/right 3px, top 58%, height 26%).
export const SEAL_RED = "#b3301c";
export const SEAL_INK = "#1a1612";
export const SEAL_PAPER = "#fbf9f4";
export const GLYPH_ZI = "M170 482V419L331 482H778V510H321V1189Q321 1198 303.0 1210.5Q285 1223 256.0 1233.0Q227 1243 194 1243H170ZM692 482H681L752 403L890 513Q884 520 873.5 526.5Q863 533 846 537V1196Q845 1201 824.5 1211.5Q804 1222 774.0 1230.5Q744 1239 716 1239H692ZM236 693H769V721H236ZM236 911H769V939H236ZM236 1132H769V1160H236ZM409 296 621 330Q619 340 610.5 346.0Q602 352 584 353Q552 387 505.5 428.5Q459 470 412 502H390Q395 472 399.0 435.5Q403 399 405.5 362.0Q408 325 409 296Z";
export const GLYPH_YOU = "M421 306 606 323Q605 334 597.5 341.5Q590 349 569 352V1137H421ZM100 537V476L255 537H811V565H245V1195Q245 1203 227.0 1215.5Q209 1228 181.5 1237.0Q154 1246 123 1246H100ZM749 537H737L806 458L946 568Q940 576 928.0 583.5Q916 591 897 595V1199Q896 1204 876.0 1213.5Q856 1223 827.5 1231.0Q799 1239 772 1239H749ZM172 1121H819V1149H172ZM172 820H819V848H172Z";

/** One glyph in its 1000-unit em box (font y flipped, so the em square is y 271-1271). */
function Glyph({ d, y }: { d: string; y: number }) {
  return (
    <svg x={30.25} y={y} width={39.5} height={39.5} viewBox="0 271 1000 1000">
      <path d={d} fill={SEAL_PAPER} />
    </svg>
  );
}

/** The full mark. `bar` replaces the static redaction bar (the deck opener animates its own). */
export function SealMark({ bar, className }: { bar?: React.ReactNode; className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true">
      <rect width="100" height="100" fill={SEAL_RED} />
      <Glyph d={GLYPH_ZI} y={10.5} />
      <Glyph d={GLYPH_YOU} y={50} />
      {bar ?? <rect x="7.9" y="58" width="84.2" height="26" fill={SEAL_INK} />}
    </svg>
  );
}

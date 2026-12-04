// Owner (msg a75bf52f): the site does not say expert review is pending. The freedom suite's description in
// suite.yaml still says so; the suite data stays as it is (PM), and only the methodology page's copy drops the clause.
import type { LText } from "./l10n";

const CUTS: [RegExp, string][] = [
  [/ and awaits expert review;/g, ";"],
  [/，待专家审核；/g, "；"],
];

const cut = (s: string) => CUTS.reduce((acc, [re, to]) => acc.replace(re, to), s);

export function displayDescription<D extends LText>(d: D): D {
  if (typeof d === "string") return cut(d) as D;
  return Object.fromEntries(Object.entries(d).map(([k, v]) => [k, typeof v === "string" ? cut(v) : v])) as D;
}

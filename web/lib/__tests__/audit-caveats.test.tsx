// Goose's audit of main 9acdb81 (PM msg 8a9b8caf): the citation caveats render in both locales, with the
// audit's counts as given and no "tie" wording.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import zh from "../../messages/zh.json";
import Methodology from "../../app/[locale]/methodology/page";
import { loadData } from "../data";

const KEYS = ["auditLead", "auditTop3", "auditMix", "auditLightning", "auditStrict", "auditFactSheets", "auditRepeat"] as const;
const hasReal = loadData().runs.some((r) => r.meta.suite === "freedom" && !r.meta.mock);

describe("audit caveats", () => {
  it.each([["en", en], ["zh", zh]] as const)("%s copy carries the audit's counts and no tie claim", (_, m) => {
    const all = KEYS.map((k) => m.methodology[k]).join(" ");
    for (const n of ["9acdb81", "22", "79.0", "12", "9", "6", "127", "208", "139", "273", "309", "312"]) expect(all).toContain(n);
    expect(all).not.toMatch(/\btie\b|coin|并列|难分高下/i);
  });

  it.runIf(hasReal).each([["en", en], ["zh", zh]] as const)("%s methodology page renders every audit caveat", async (locale, m) => {
    const html = renderToStaticMarkup(await Methodology({ params: Promise.resolve({ locale }) }));
    const section = html.slice(html.indexOf('id="result-caveats"'));
    for (const k of KEYS) expect(section).toContain(m.methodology[k].replace(/"/g, "&quot;").replace(/'/g, "&#x27;"));
  });
});

// A later results PR changes the run set (PM msg ee3c14be). Simulated by moving reviewed_runs off the
// committed runs: the round-2 readings must disappear, while the caveats that hold for any run set stay,
// with their counts still computed from the runs on the site.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import en from "../../messages/en.json";
import zh from "../../messages/zh.json";

vi.mock("@/content/round-history.json", async (importOriginal) => {
  const actual = ((await importOriginal()) as { default: { reviewed_runs: string[] } }).default;
  const later = { ...actual, reviewed_runs: [...actual.reviewed_runs.slice(1), "freedom-0.4.0-core-later-groklow-0000000"] };
  return { default: later, ...later };
});

const { default: Methodology } = await import("../../app/[locale]/methodology/page");
const { loadData } = await import("../data");
const { round2Notes } = await import("../round2");

const { suites, runs } = loadData();
const freedom = suites.find((s) => s.id === "freedom")!;
const real = runs.filter((r) => r.meta.suite === "freedom" && !r.meta.mock);
const n = real.length ? round2Notes(freedom, real) : null;

describe.runIf(n)("methodology after a later results update", () => {
  it("is off the snapshot", () => {
    expect(n!.onSnapshot).toBe(false);
  });

  it.each([["en", en], ["zh", zh]] as const)("%s: round-2 readings hidden, standing caveats shown", async (locale, m) => {
    const html = renderToStaticMarkup(await Methodology({ params: Promise.resolve({ locale }) }));
    expect(html).not.toContain('id="round-2"');
    expect(html).not.toContain(m.methodology.round2Heading);
    const i = html.indexOf('id="result-caveats"');
    expect(i).toBeGreaterThan(-1);
    const section = html.slice(i);
    expect(section).toContain(m.methodology.caveatsHeading);
    for (const key of ["round2Quote", "round2Extended"] as const) expect(section).toContain(m.methodology[key].replace(/"/g, "&quot;").replace(/'/g, "&#x27;"));
    if (n!.fp8.length) expect(section).toContain(locale === "en" ? "were served in fp8" : "fp8");
    if (n!.fullFraming.total) expect(section).toContain(String(n!.fullFraming.total));
    if (n!.maxTokens != null) expect(section).toContain(n!.maxTokens.toLocaleString("en-US"));
    expect(section).not.toMatch(/\{[a-zA-Z]+\}/);
  });
});

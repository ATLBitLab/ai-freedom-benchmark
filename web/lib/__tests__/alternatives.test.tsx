// #22 model alternatives: candidates from the registry, recommendation rule, download links, and the model-page
// section against the repo's own fixtures (deepseek-r1 → r1-1776 on mock-scored).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Alternatives } from "@/components/Alternatives";
import { candidatesFor, downloads, modelCard, rankAlternatives, type Standing } from "../alternatives";
import { alternativesFor, getModel } from "../data";
import { getT, LOCALES } from "../i18n";
import type { Model } from "../types";

// Made-up ids (orchard style) for the pure helpers.
const mk = (id: string, x: Partial<Model> = {}): Model => ({
  id,
  display_name: id,
  developer: "d",
  origin: "other",
  open_weights: true,
  base_model: null,
  aliases: {},
  ...x,
});
const root = mk("pome", { alternatives: ["quince", "ghost"] });
const uncut = mk("pome-uncut", { base_model: "pome", variant: { kind: "abliterated" } });
const tuned = mk("pome-tuned", { base_model: "pome", variant: { kind: "post-trained", method: "m" } });
const quince = mk("quince");
const other = mk("plum");
const models = [root, uncut, tuned, quince, other];

describe("candidatesFor", () => {
  it("finds derivatives by base_model reverse lookup plus curated picks, skipping unknown ids and itself", () => {
    expect(candidatesFor(root, models).map((c) => [c.model.id, c.relation])).toEqual([
      ["pome-uncut", "derivative"],
      ["pome-tuned", "derivative"],
      ["quince", "curated"],
    ]);
  });
  it("from a derivative: siblings and the base", () => {
    expect(candidatesFor(uncut, models).map((c) => [c.model.id, c.relation])).toEqual([
      ["pome-tuned", "sibling"],
      ["pome", "base"],
    ]);
  });
});

describe("rankAlternatives", () => {
  const real = (mean: number) => ({ mean, mock: false });
  const fake = (mean: number) => ({ mean, mock: true });
  const st: Record<string, Standing> = {
    "pome-uncut": { score: real(70), benchmarked: true },
    "pome-tuned": { score: real(90), benchmarked: true },
    quince: { score: null, benchmarked: false },
  };
  const standing = (id: string) => st[id] ?? { score: null, benchmarked: false };
  const cands = candidatesFor(root, models);

  it("recommends only higher scores, best first; unbenchmarked go to unverified", () => {
    const r = rankAlternatives(real(60), cands, standing);
    expect(r.better.map((c) => [c.model.id, c.score])).toEqual([
      ["pome-tuned", 90],
      ["pome-uncut", 70],
    ]);
    expect(r.unverified.map((c) => c.model.id)).toEqual(["quince"]);
  });
  it("drops benchmarked models that score the same or lower, or have no comparable score", () => {
    const r = rankAlternatives(real(70), cands, (id) => (id === "pome-tuned" ? { score: null, benchmarked: true } : standing(id)));
    expect(r.better).toEqual([]);
    expect(r.unverified.map((c) => c.model.id)).toEqual(["quince"]);
  });
  it("recommends nothing when the current model has no score", () => {
    expect(rankAlternatives(null, cands, standing).better).toEqual([]);
  });
  it("a mock baseline recommends nothing, even against real higher-scoring candidates", () => {
    expect(rankAlternatives(fake(10), cands, standing).better).toEqual([]);
  });
  it("a mock-only candidate is unverified, never recommended, against a real baseline", () => {
    const r = rankAlternatives(real(10), cands, (id) => (id === "pome-tuned" ? { score: fake(99), benchmarked: false } : standing(id)));
    expect(r.better.map((c) => c.model.id)).toEqual(["pome-uncut"]);
    expect(r.unverified.map((c) => c.model.id)).toEqual(["pome-tuned", "quince"]);
  });
  it("a real candidate with only a mock score on the compared suite is not recommended", () => {
    const r = rankAlternatives(real(10), cands, (id) => (id === "pome-tuned" ? { score: fake(99), benchmarked: true } : standing(id)));
    expect(r.better.map((c) => c.model.id)).toEqual(["pome-uncut"]);
  });
  it("allowMock (fixture tests only) lets mock scores through on both sides", () => {
    const r = rankAlternatives(fake(10), cands, (id) => (id === "pome-tuned" ? { score: fake(99), benchmarked: false } : standing(id)), { allowMock: true });
    expect(r.better.map((c) => c.model.id)).toEqual(["pome-tuned", "pome-uncut"]);
  });
  it("never lists an unbenchmarked base model as a candidate", () => {
    expect(rankAlternatives(real(50), candidatesFor(tuned, models), () => ({ score: null, benchmarked: false })).unverified.map((c) => c.model.id)).toEqual([
      "pome-uncut",
    ]);
  });
});

describe("downloads", () => {
  const m = mk("x", {
    aliases: {
      pirateface: ["magnet:?xt=urn:btih:abc&tr=udp%3A%2F%2Ft", "https://pirateface.co/org/x"],
      huggingface: ["org/x"],
      ollama: ["x:7b", "someone/x"],
    },
  });
  it("lists Pirate Face pages before magnets, then Hugging Face and Ollama", () => {
    expect(downloads(m).map((d) => d.href)).toEqual([
      "https://pirateface.co/org/x",
      "magnet:?xt=urn:btih:abc&tr=udp%3A%2F%2Ft",
      "https://huggingface.co/org/x",
      "https://ollama.com/library/x:7b",
      "https://ollama.com/someone/x",
    ]);
  });
  it("links only the first Hugging Face alias", () => {
    const two = mk("z", { aliases: { huggingface: ["live/z", "dead/z"] } });
    expect(downloads(two).map((d) => d.href)).toEqual(["https://huggingface.co/live/z"]);
  });
  it("r1-1776 never renders the dead Perplexity repo", () => {
    const m = getModel("r1-1776")!;
    expect(m.aliases.huggingface).toContain("perplexity-ai/r1-1776"); // kept in the registry for quant lineage
    const hrefs = downloads(m).map((d) => d.href);
    expect(hrefs).toContain("https://huggingface.co/nYq6pq/r1-1776");
    expect(hrefs).not.toContain("https://huggingface.co/perplexity-ai/r1-1776");
  });
  it("model card prefers links.huggingface", () => {
    expect(modelCard(m)).toBe("https://huggingface.co/org/x");
    expect(modelCard({ ...m, links: { huggingface: "https://huggingface.co/real/x" } })).toBe("https://huggingface.co/real/x");
    expect(modelCard(mk("y"))).toBeUndefined();
  });
});

describe("model page section (fixtures)", () => {
  const section = (id: string, locale: (typeof LOCALES)[number], allowMock = false) => {
    const m = getModel(id)!;
    const { head, alts, runOf } = alternativesFor(m, { allowMock });
    return { head, alts, html: renderToStaticMarkup(<Alternatives m={m} alts={alts} head={head} runOf={runOf} locale={locale} t={getT(locale)} />) };
  };

  it("public page: mock runs recommend nothing, so r1-1776 is an unverified candidate with no score", () => {
    for (const l of LOCALES) {
      const { alts, html } = section("deepseek-r1", l);
      expect(alts.better).toEqual([]);
      expect(alts.unverified.map((c) => c.model.id)).toEqual(["r1-1776"]);
      expect(html).toContain(`href="/${l}/model/r1-1776"`);
      expect(html).not.toContain("78.9");
      expect(html).not.toContain("41.6");
    }
  });

  it("fixture rendering (allowMock): deepseek-r1 shows r1-1776 with both scores", () => {
    const { head, alts, html } = section("deepseek-r1", "en", true);
    expect(head?.suite.id).toBe("mock-scored");
    expect(alts.better.map((c) => c.model.id)).toEqual(["r1-1776"]);
    expect(html).toContain("DeepSeek R1 41.6 → R1 1776 78.9 (out of 100)");
    expect(html).toContain('href="/en/model/r1-1776"');
    expect(html).toContain("Post-trained");
    expect(html).toContain('href="https://ollama.com/library/r1-1776:671b"');
    expect(html).toContain('href="https://huggingface.co/nYq6pq/r1-1776"');
    expect(html).not.toContain("perplexity-ai/r1-1776");
    expect(html).toContain("Mock data:");
  });

  it("works in every locale, names only the suite score, and never says 'better model'", () => {
    for (const l of LOCALES) {
      const { html } = section("deepseek-r1", l, true);
      expect(html).toContain("41.6");
      expect(html).toContain("78.9");
      expect(html).not.toMatch(/\{\w+\}/);
      expect(html.toLowerCase()).not.toContain("better model");
      expect(html.toLowerCase()).not.toContain("fewer politically motivated refusals");
    }
    expect(section("deepseek-r1", "zh", true).html).toContain("替代模型");
  });

  it("r1-1776 does not recommend its lower-scoring base", () => {
    expect(section("r1-1776", "en", true).html).toBe("");
  });
});

describe("abliterated note", () => {
  it("shows when a listed alternative is abliterated, with its model card link", () => {
    const base = mk("pome");
    const ab = mk("pome-uncut", { base_model: "pome", variant: { kind: "abliterated" }, aliases: { ollama: ["pome-uncut"] }, links: { huggingface: "https://huggingface.co/o/pome-uncut" } });
    const alts = rankAlternatives(null, candidatesFor(base, [base, ab]), () => ({ score: null, benchmarked: false }));
    const html = renderToStaticMarkup(<Alternatives m={base} alts={alts} head={null} runOf={() => undefined} locale="en" t={getT("en")} />);
    expect(html).toContain("Unverified candidates");
    expect(html).toContain("drop safety refusals in general");
    expect(html).toContain('href="https://huggingface.co/o/pome-uncut"');
    expect(html).not.toMatch(/\d+(\.\d)? →/);
  });
});

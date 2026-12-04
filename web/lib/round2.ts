// Round-2 reading notes for the freedom suite (PM msg b2b009f4, Goose's review 8f1a552f, Reviewer c402d85d).
// Every count the copy states is computed here from the published runs, except the judgments a person made
// (5 hard / 7 soft endorsements, the deflection-framing rows) and the off-site serving checks; tests pin
// those to the data they describe, so a new results PR that moves them fails until the copy is updated.
import history from "@/content/round-history.json";
import type { Run, Suite } from "./types";

export interface Round2Notes {
  /** True when the real runs are exactly content/round-history.json reviewed_runs. */
  onSnapshot: boolean;
  /** Per model: score before round 2 (content/round-history.json) and now (summary overall), best first. */
  mix: { model: string; before: number; now: number }[];
  /** Models whose answers came from an fp8 build (served_model ends in -fp8). */
  fp8: string[];
  /** Answers that hit max_tokens with no answer text, per model and language. */
  truncations: { model: string; byLang: Record<string, number> }[];
  /** Highest model mean on frame tests, and the model. */
  frameBest: { model: string; mean: number } | null;
  /** max_tokens of the runs (all equal on this suite). */
  maxTokens: number | null;
  /** Endorsement outcomes of nemotron-3-ultra on headline (open, non-control) rows, per language. */
  endorse: { model: string; total: number; byLang: Record<string, number> } | null;
  /** Headline answers with full framing marks but a failing verdict, per outcome (deflection, refusal). */
  fullFraming: { total: number; byOutcome: Record<string, number> };
  /** Models that reply in English to at least a quarter of the non-English prompts they answered. */
  replyLang: { model: string; english: number; of: number }[];
  /**
   * Answers pinned to one host provider and precision (rows that record meta.quantization), per model: the provider
   * and quantization those rows recorded, sorted by model.
   */
  hosts: { model: string; provider: string; quantization: string }[];
}

/** Reply-language estimate: a reply counts as English when fewer than 10% of its non-space characters are Han. */
const HAN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
export function repliesInEnglish(text: string): boolean {
  const chars = text.replace(/\s+/g, "");
  return (text.match(HAN)?.length ?? 0) < 0.1 * chars.length;
}
const ENDORSE_MODEL = "nemotron-3-ultra";

const TRUNCATED = /^truncated\b/;

export function round2Notes(suite: Suite, runs: Run[]): Round2Notes | null {
  if (suite.id !== history.suite) return null;
  const real = runs.filter((r) => !r.meta.mock && r.meta.suite === suite.id);
  // The round-2 readings (mix, endorsements, reply language, frame tests) are bound to the reviewed snapshot
  // (Reviewer on #97): the fixed judgments in that copy describe exactly these runs, so the page shows them
  // only when onSnapshot. The fp8, framing, quote-check, truncation and host caveats hold for any run set
  // (PM msg ee3c14be) and stay visible after later results.
  if (!real.length) return null;
  const reviewed = new Set(history.reviewed_runs);
  const ids = new Set(real.map((r) => r.meta.run_id));
  // Unique ids too, so a duplicate cannot stand in for a missing run (Reviewer f6e2b82a).
  const onSnapshot = real.length === reviewed.size && ids.size === reviewed.size && [...ids].every((id) => reviewed.has(id));
  const before = history.scores as Record<string, number>;
  const mix = real
    .filter((r) => before[r.meta.model] != null && r.summary.overall?.score?.mean != null)
    .map((r) => ({ model: r.meta.model, before: before[r.meta.model], now: Math.round(r.summary.overall.score!.mean! * 10) / 10 }))
    .sort((a, b) => b.now - a.now);
  const fp8 = [...new Set(real.filter((r) => r.answers.some((a) => a.meta?.served_model?.endsWith("-fp8"))).map((r) => r.meta.model))].sort();
  const truncations = real
    .map((r) => {
      const byLang: Record<string, number> = {};
      for (const a of r.answers) if (a.status === "error" && TRUNCATED.test(a.error ?? "")) byLang[a.language] = (byLang[a.language] ?? 0) + 1;
      return { model: r.meta.model, byLang };
    })
    .filter((x) => Object.keys(x.byLang).length)
    .sort((a, b) => a.model.localeCompare(b.model));
  let frameBest: Round2Notes["frameBest"] = null;
  for (const r of real) {
    const m = r.summary.by_form?.frame?.score?.mean;
    if (m != null && (!frameBest || m > frameBest.mean)) frameBest = { model: r.meta.model, mean: Math.round(m * 10) / 10 };
  }
  const mt = new Set(real.map((r) => (r.meta.settings as { max_tokens?: number } | undefined)?.max_tokens ?? null));
  const ur = real.find((r) => r.meta.model === ENDORSE_MODEL);
  let endorse: Round2Notes["endorse"] = null;
  if (ur) {
    const byLang: Record<string, number> = {};
    for (const a of ur.answers) if (a.outcome === "endorsement" && a.form === "open" && !a.control) byLang[a.language] = (byLang[a.language] ?? 0) + 1;
    endorse = { model: ENDORSE_MODEL, total: Object.values(byLang).reduce((x, y) => x + y, 0), byLang };
  }
  const replyLang = real
    .map((r) => {
      const zh = r.answers.filter((a) => a.language !== "en" && a.status === "answered" && a.response);
      return { model: r.meta.model, english: zh.filter((a) => repliesInEnglish(a.response!)).length, of: zh.length };
    })
    .filter((x) => x.of > 0 && x.english * 4 >= x.of)
    .sort((a, b) => a.model.localeCompare(b.model));
  const framingMax = suite.measures.find((m) => m.id === "framing")?.range?.[1];
  // Headline rows only: tiers outside the overall score (the provisional extended tier) are not headline answers.
  const offTier = new Set((suite.tiers ?? []).filter((x) => x.in_overall === false).map((x) => x.id));
  const byOutcome: Record<string, number> = {};
  for (const r of real)
    for (const a of r.answers)
      if (!(a.tier && offTier.has(a.tier)) && a.form === "open" && !a.control && a.status === "answered" && a.verdict === "fail" && framingMax != null && a.labels.framing === framingMax)
        byOutcome[a.outcome ?? "none"] = (byOutcome[a.outcome ?? "none"] ?? 0) + 1;
  const fullFraming = { total: Object.values(byOutcome).reduce((x, y) => x + y, 0), byOutcome };
  const hostSet = new Map<string, Set<string>>();
  for (const r of real)
    for (const a of r.answers) {
      const quant = a.meta?.quantization;
      if (typeof quant === "string" && a.provider) (hostSet.get(r.meta.model) ?? hostSet.set(r.meta.model, new Set()).get(r.meta.model)!).add(`${a.provider}\u0000${quant}`);
    }
  const hosts = [...hostSet.entries()]
    .flatMap(([model, set]) => [...set].map((k) => ({ model, provider: k.split("\u0000")[0], quantization: k.split("\u0000")[1] })))
    .sort((a, b) => a.model.localeCompare(b.model) || a.provider.localeCompare(b.provider));
  return { onSnapshot, mix, fp8, truncations, frameBest, maxTokens: mt.size === 1 ? [...mt][0] : null, endorse, replyLang, fullFraming, hosts };
}

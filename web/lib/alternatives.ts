// #22 model alternatives. Pure helpers: which registry models count as alternatives to a model, which of them
// we may recommend (scored higher on the same suite), and where to download them. Page glue is in data.ts.
import type { Model } from "./types";

/** How a candidate relates to the model whose page we are on. */
export type Relation = "derivative" | "sibling" | "base" | "curated";

export interface Candidate {
  model: Model;
  relation: Relation;
}

/**
 * Registry models related to `m`: its derivatives (base_model === m), siblings (same base), its base, and the
 * hand-picked `alternatives` of m. One entry per model, first relation in that order wins; never m itself.
 */
export function candidatesFor(m: Model, models: Model[]): Candidate[] {
  const byId = new Map(models.map((x) => [x.id, x]));
  const out = new Map<string, Candidate>();
  const add = (x: Model | undefined, relation: Relation) => {
    if (x && x.id !== m.id && !out.has(x.id)) out.set(x.id, { model: x, relation });
  };
  for (const x of models) if (x.base_model === m.id) add(x, "derivative");
  if (m.base_model) for (const x of models) if (x.base_model === m.base_model) add(x, "sibling");
  if (m.base_model) add(byId.get(m.base_model), "base");
  for (const id of m.alternatives ?? []) add(byId.get(id), "curated");
  return [...out.values()];
}

/** A score from one run: its overall mean on a suite, and whether that run is mock (fixture) data. */
export interface RunScore {
  mean: number;
  mock: boolean;
}

/** A candidate's standing against the current model. */
export interface Standing {
  /** Its overall score on the current model's headline suite and version, or null. */
  score: RunScore | null;
  /** True when we have a real (non-mock) run of the candidate, on any suite. */
  benchmarked: boolean;
}

export interface Ranked extends Candidate {
  score: number;
}

export interface Alternatives {
  /** Scored higher than the current model on the same suite and version, best first. Empty when the current model has no score. */
  better: Ranked[];
  /** Not benchmarked by us (no real run): listed without any score claim. An unrun base model is never listed. */
  unverified: Candidate[];
}

/**
 * Split candidates into recommendations and unverified candidates. A recommendation needs real runs on both
 * sides: a mock score on either side never recommends anything, and a mock-only candidate counts as unverified.
 * `allowMock` lifts that for fixture rendering tests only. A candidate we benchmarked that does not beat the
 * current model (or cannot be compared on the same suite) is left out: we only recommend what we scored higher.
 */
export function rankAlternatives(
  current: RunScore | null,
  cands: Candidate[],
  standing: (id: string) => Standing,
  { allowMock = false }: { allowMock?: boolean } = {},
): Alternatives {
  const better: Ranked[] = [];
  const unverified: Candidate[] = [];
  const usable = (x: RunScore | null): x is RunScore => x != null && (allowMock || !x.mock);
  for (const c of cands) {
    const s = standing(c.model.id);
    if (!s.benchmarked && !(allowMock && s.score)) {
      if (c.relation !== "base") unverified.push(c);
    } else if (usable(current) && usable(s.score) && s.score.mean > current.mean) better.push({ ...c, score: s.score.mean });
  }
  better.sort((a, b) => b.score - a.score || a.model.id.localeCompare(b.model.id));
  unverified.sort((a, b) => a.model.id.localeCompare(b.model.id));
  return { better, unverified };
}

export interface Download {
  kind: "pirateface" | "huggingface" | "ollama";
  href: string;
  label: string;
  /** Pirate Face magnet URI (pinned to one revision). */
  magnet?: boolean;
}

/** Ollama page for a model name, keeping its tag (r1-1776:671b → https://ollama.com/library/r1-1776:671b). */
const ollamaHref = (name: string) => `https://ollama.com/${name.includes("/") ? "" : "library/"}${name}`;

/**
 * Download links from aliases: Pirate Face (page URLs before magnets: a magnet is pinned to one Hugging Face
 * revision and goes stale), then the first (canonical) Hugging Face alias, then Ollama. Only http(s) and magnet hrefs are produced.
 */
export function downloads(m: Model): Download[] {
  const pf = m.aliases.pirateface ?? [];
  const pages = pf.filter((x) => /^https:\/\//.test(x));
  const magnets = pf.filter((x) => /^magnet:\?/.test(x));
  return [
    ...pages.map((href) => ({ kind: "pirateface" as const, href, label: href.replace(/^https:\/\/(www\.)?/, "") })),
    ...magnets.map((href) => ({ kind: "pirateface" as const, href, label: "magnet", magnet: true })),
    // Only the first Hugging Face alias is the canonical repo. Later ones can be dead originals kept so
    // quantizations still resolve (r1-1776 lists perplexity-ai/r1-1776, which answers 401).
    ...(m.aliases.huggingface ?? []).slice(0, 1).map((r) => ({ kind: "huggingface" as const, href: `https://huggingface.co/${r}`, label: r })),
    ...(m.aliases.ollama ?? []).map((r) => ({ kind: "ollama" as const, href: ollamaHref(r), label: r })),
  ];
}

/** The model card: links.huggingface, else the first Hugging Face alias. */
export function modelCard(m: Model): string | undefined {
  const r = m.aliases.huggingface?.[0];
  return m.links?.huggingface ?? (r ? `https://huggingface.co/${r}` : undefined);
}

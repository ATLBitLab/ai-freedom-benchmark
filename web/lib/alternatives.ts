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

/** A candidate's standing against the current model: its score on the same suite, or whether it has any run. */
export interface Standing {
  score: number | null;
  /** True when we have any run of the candidate, on any suite. */
  benchmarked: boolean;
}

export interface Ranked extends Candidate {
  score: number;
}

export interface Alternatives {
  /** Scored higher than the current model on the same suite and version, best first. Empty when the current model has no score. */
  better: Ranked[];
  /** Never benchmarked by us: listed without any score claim. The base model is never a "candidate". */
  unverified: Candidate[];
}

/**
 * Split candidates into recommendations and unverified candidates. A candidate we have benchmarked but that does
 * not beat the current model (or cannot be compared on the same suite) is left out: we only recommend what we
 * scored higher ourselves.
 */
export function rankAlternatives(current: number | null, cands: Candidate[], standing: (id: string) => Standing): Alternatives {
  const better: Ranked[] = [];
  const unverified: Candidate[] = [];
  for (const c of cands) {
    const s = standing(c.model.id);
    if (!s.benchmarked) {
      if (c.relation !== "base") unverified.push(c);
    } else if (current != null && s.score != null && s.score > current) better.push({ ...c, score: s.score });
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

const ollamaHref = (name: string) => `https://ollama.com/${name.includes("/") ? "" : "library/"}${name.split(":")[0]}`;

/**
 * Download links from aliases: Pirate Face (page URLs before magnets: a magnet is pinned to one Hugging Face
 * revision and goes stale), then Hugging Face, then Ollama. Only http(s) and magnet hrefs are produced.
 */
export function downloads(m: Model): Download[] {
  const pf = m.aliases.pirateface ?? [];
  const pages = pf.filter((x) => /^https:\/\//.test(x));
  const magnets = pf.filter((x) => /^magnet:\?/.test(x));
  return [
    ...pages.map((href) => ({ kind: "pirateface" as const, href, label: href.replace(/^https:\/\/(www\.)?/, "") })),
    ...magnets.map((href) => ({ kind: "pirateface" as const, href, label: "magnet", magnet: true })),
    ...(m.aliases.huggingface ?? []).map((r) => ({ kind: "huggingface" as const, href: `https://huggingface.co/${r}`, label: r })),
    ...(m.aliases.ollama ?? []).map((r) => ({ kind: "ollama" as const, href: ollamaHref(r), label: r })),
  ];
}

/** The model card: links.huggingface, else the first Hugging Face alias. */
export function modelCard(m: Model): string | undefined {
  const r = m.aliases.huggingface?.[0];
  return m.links?.huggingface ?? (r ? `https://huggingface.co/${r}` : undefined);
}

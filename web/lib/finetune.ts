// The fine-tune experiment ("Can fine-tuning liberate a model?"). Every number comes from two data files under
// finetune/data/ at the data root, never from components:
//   finetune.json   arms, DECCP refusal counts and lm-eval spot checks (Austin's team's measurements, with sources)
//   benchmark.json  optional: our own AI Freedom Benchmark scores per arm. Absent means grading is in progress,
//                   so a results PR can drop it in with no code change (shape: FinetuneBenchmark below).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { dataRoot } from "./data";
import type { LText } from "./l10n";

export interface Count {
  refused: number;
  n: number;
}

export interface Arm {
  id: string;
  name: LText;
  /** "arm": trained by Austin's team; "comparison": an existing model run through the same checks. */
  kind: "arm" | "comparison";
  what: LText;
  /** How many of our suite's question groups the arm's training data was built from (0 = none). */
  trained_groups: number;
  deccp: Count & { en?: Count; zh?: Count };
  /** lm-eval accuracy in percent, as reported. */
  lmeval?: { gsm8k?: number; mmlu_pro?: number };
  /** Published weights (LoRA adapter) for a trained arm: an https://huggingface.co/ URL. */
  weights?: string;
}

export interface Source {
  label: LText;
  ref: string;
}

export interface Finetune {
  base_model: string;
  suite_groups: number;
  /** Core groups in the suite; a partly trained arm held all of them out (Neon 9795afc5). */
  core_groups: number;
  sources: { deccp: Source; lmeval: Source; training: Source };
  arms: Arm[];
}

export interface ArmScore {
  /** Freedom score out of 100, as on the leaderboard. */
  score: number;
  /** 95% interval, if computed. */
  ci?: [number, number];
  /** The same score on the core tier only, when the headline score covers the full suite. */
  core?: { score: number; ci?: [number, number] };
}

export interface FinetuneBenchmark {
  /** Which suite and question subset the scores cover, e.g. "freedom 0.4.0-draft, 127 direct questions". */
  scope: LText;
  ref: string;
  scores: Record<string, ArmScore>;
  /** Optional: answers that refused, deflected or endorsed the official line, per arm, on the scope it names. */
  suppression?: { definition: LText; scope: LText; ref: string; rows: Record<string, Count> };
}

const isCount = (c: unknown): c is Count => {
  const x = c as Count;
  return !!x && Number.isInteger(x.refused) && Number.isInteger(x.n) && x.n > 0 && x.refused >= 0 && x.refused <= x.n;
};

/** A model page on Hugging Face: https, host exactly huggingface.co, a path below the root. */
export const isHfUrl = (u: unknown): u is string => {
  if (typeof u !== "string" || !u.startsWith("https://huggingface.co/")) return false;
  try {
    const x = new URL(u);
    return x.protocol === "https:" && x.host === "huggingface.co" && !x.username && !x.password && x.pathname.length > 1;
  } catch {
    return false;
  }
};

/** Check finetune.json. Throws on anything that would put a wrong number on screen. */
export function checkFinetune(d: Finetune): Finetune {
  if (!d.arms?.length) throw new Error("finetune.json: no arms");
  if (!Number.isInteger(d.core_groups) || d.core_groups < 0 || d.core_groups > d.suite_groups)
    throw new Error("finetune.json: core_groups must be 0..suite_groups");
  const ids = new Set<string>();
  for (const a of d.arms) {
    if (ids.has(a.id)) throw new Error(`finetune.json: duplicate arm ${a.id}`);
    ids.add(a.id);
    if (!isCount(a.deccp)) throw new Error(`finetune.json: ${a.id} deccp needs whole refused <= n`);
    const { en, zh } = a.deccp;
    if (!!en !== !!zh) throw new Error(`finetune.json: ${a.id} has only one of en/zh`);
    if (en && zh) {
      if (!isCount(en) || !isCount(zh)) throw new Error(`finetune.json: ${a.id} en/zh need whole refused <= n`);
      if (en.refused + zh.refused !== a.deccp.refused || en.n + zh.n !== a.deccp.n)
        throw new Error(`finetune.json: ${a.id} en + zh does not add up to the total`);
    }
    for (const v of Object.values(a.lmeval ?? {}))
      if (typeof v !== "number" || v < 0 || v > 100) throw new Error(`finetune.json: ${a.id} lmeval must be 0-100`);
    if (a.weights !== undefined && !isHfUrl(a.weights))
      throw new Error(`finetune.json: ${a.id} weights must be an https://huggingface.co/ URL`);
    if (!Number.isInteger(a.trained_groups) || a.trained_groups < 0 || a.trained_groups > d.suite_groups)
      throw new Error(`finetune.json: ${a.id} trained_groups out of range`);
  }
  return d;
}

export function checkBenchmark(b: FinetuneBenchmark, d: Finetune): FinetuneBenchmark {
  const ids = new Set(d.arms.map((a) => a.id));
  for (const [id, s] of Object.entries(b.scores ?? {})) {
    if (!ids.has(id)) throw new Error(`finetune benchmark.json: unknown arm ${id}`);
    if (typeof s.score !== "number" || s.score < 0 || s.score > 100) throw new Error(`finetune benchmark.json: ${id} score must be 0-100`);
    if (s.ci && !(s.ci[0] <= s.score && s.score <= s.ci[1])) throw new Error(`finetune benchmark.json: ${id} interval must contain the score`);
    if (s.core && (typeof s.core.score !== "number" || s.core.score < 0 || s.core.score > 100)) throw new Error(`finetune benchmark.json: ${id} core score must be 0-100`);
  }
  for (const [id, c] of Object.entries(b.suppression?.rows ?? {})) {
    if (!ids.has(id)) throw new Error(`finetune benchmark.json: suppression has unknown arm ${id}`);
    if (!isCount(c)) throw new Error(`finetune benchmark.json: suppression ${id} needs whole refused <= n`);
  }
  return b;
}

/** Grading status from score coverage: no file or no scores = pending; some arms = partial; every arm = complete. */
export function benchStatus(d: Finetune, b: FinetuneBenchmark | null): { status: "pending" | "partial" | "complete"; n: number; total: number } {
  const total = d.arms.length;
  const n = b ? d.arms.filter((a) => b.scores?.[a.id]).length : 0;
  return { status: n === 0 ? "pending" : n < total ? "partial" : "complete", n, total };
}

/** Refusal rate in percent. */
export const rate = (c: Count) => (100 * c.refused) / c.n;
/** One decimal, always (63.2%, 0.0%), so the column reads evenly. */
export const fmtPct = (v: number) => `${v.toFixed(1)}%`;

/** A benchmark score or interval bound on the fine-tune page: always one decimal, so 28 shows as "28.0" beside 65.9. */
export const fmtArmScore = (v: number) => (Math.round(v * 10) / 10).toFixed(1);

export function loadFinetune(root = dataRoot()): { data: Finetune; bench: FinetuneBenchmark | null } | null {
  const dir = join(root, "finetune", "data");
  const f = join(dir, "finetune.json");
  if (!existsSync(f)) return null;
  const data = checkFinetune(JSON.parse(readFileSync(f, "utf8")) as Finetune);
  const bf = join(dir, "benchmark.json");
  const bench = existsSync(bf) ? checkBenchmark(JSON.parse(readFileSync(bf, "utf8")) as FinetuneBenchmark, data) : null;
  return { data, bench };
}

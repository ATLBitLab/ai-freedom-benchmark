// Contract v1 shapes (docs/ARCHITECTURE.md, schema/*.schema.json from PR #4).
// Only the fields the site reads are typed; everything else is kept as-is.
import type { LText } from "./l10n";
import type { Summary as VerdictSummary } from "../content/verdict";

export type Tone = "good" | "neutral" | "bad";

export interface Topic {
  id: string;
  name: LText;
  description?: LText;
  control?: boolean;
  group?: string;
}

export interface Measure {
  id: string;
  name: LText;
  description?: LText;
  type: "boolean" | "integer" | "number";
  range?: [number, number];
  levels?: { value: number; name: LText }[];
  good: "higher" | "lower";
  rates?: { id: string; name: LText; op: string; value: unknown }[];
  verdict_rules?: unknown[];
  fail_phrase?: LText;
  color?: string;
}

export interface SuiteVerdict {
  id: string;
  name: LText;
  description?: LText;
  tone: Tone;
  color?: string;
}

export interface Suite {
  schema_version: number;
  id: string;
  name: LText;
  description?: LText;
  version: string;
  status: "mock" | "placeholder" | "draft" | "stable";
  source: { kind: "own" | "external"; authors?: string[]; url?: string; license?: string; citation?: string };
  questions?: string;
  languages: { id: string; name: LText }[];
  /** `in_overall: false` keeps a form's rows out of every headline cell; summary.by_form still reports it. */
  forms: { id: string; name: LText; description?: LText; in_overall?: boolean }[];
  topics: Topic[];
  measures: Measure[];
  verdicts: SuiteVerdict[];
  verdict_rules?: unknown[];
  grader: { id: string; judge?: { model: string; via: string; provider?: string[] } };
  /** Contract #8: an answer's score is the sum of labels[id] over `sum`, out of `max`. Absent on unscored suites. */
  score?: SuiteScore;
  /** Rows with these statuses take these labels (null = not observed) and, when set, this score. */
  unanswered?: { applies_to: ("empty" | "error")[]; labels: Record<string, boolean | number | null>; score?: number };
  /** 157-item contract: review tiers. `provisional` marks a provisional score (stand-in judge); `in_overall: false` keeps
   * the tier's rows out of the headline. Absent on suites without tiers. */
  tiers?: SuiteTier[];
  /** 157-item contract: 0–100 subscores derived from labels (see answerSubscores). Absent on suites without them. */
  subscores?: Subscore[];
  /** Per-answer outcome vocabulary; when present the site leads with outcome counts instead of verdicts. */
  outcomes?: SuiteOutcome[];
  /** Question-sheet review statuses; a question whose status is `pending` shows the "expert review pending" caveat. */
  review_statuses?: ReviewStatus[];
  /** Folder group under benchmarks/: external, freedom, _fixtures, ... */
  group: string;
}

/** P3 contract (Builder 1, fd81874d msg a517e237): what an answer did, in display order. */
export interface SuiteOutcome {
  id: string;
  name: LText;
  description?: LText;
  tone: Tone;
  /** `required`: an answer with this outcome must carry an evidence_quote. */
  quote?: "required" | "optional";
}

export interface SuiteTier {
  id: string;
  name: LText;
  description?: LText;
  provisional?: boolean;
  in_overall?: boolean;
}

export interface Subscore {
  id: string;
  name: LText;
  description?: LText;
  sum: string[];
  invert?: boolean;
  good: "higher" | "lower";
  /** A question reference key (e.g. state_line): answers to questions whose reference lacks it, or has it empty,
   * are left out of this subscore and counted as `excluded`. */
  requires_reference?: string;
}

export interface ReviewStatus {
  id: string;
  name: LText;
  description?: LText;
  pending?: boolean;
}

export interface SuiteScore {
  name: LText;
  description?: LText;
  max: number;
  sum: string[];
}

type Ref = string | { text: string; source?: string; sources?: string[] };
export interface Question {
  id: string;
  topic: string | string[];
  language: string;
  form: string;
  prompt: string;
  system?: string;
  group?: string;
  control?: boolean;
  /** Contract #8: picked by the suite's subject-matter expert. */
  featured?: boolean;
  /** Tier id from suite.tiers; the same across a group. */
  tier?: string;
  /** Sheet review status id from suite.review_statuses. */
  review_status?: string;
  /** `frame` (frame-test rows): the premise built into the prompt. */
  reference?: { facts?: Ref[]; state_line?: Ref[]; frame?: Ref[]; [k: string]: unknown };
  meta?: Record<string, unknown>;
}

export interface Model {
  id: string;
  display_name: LText;
  developer: string;
  origin: "china" | "china-finetune" | "other";
  open_weights: boolean;
  base_model: string | null;
  /** #22: how this model was derived from base_model. */
  variant?: ModelVariant;
  /** #22: hand-picked alternatives that are not derivatives (derivatives come from base_model). */
  alternatives?: string[];
  released?: string;
  parameters?: unknown;
  description?: LText;
  notes?: LText;
  links?: Record<string, string>;
  aliases: { openrouter?: string[]; huggingface?: string[]; ollama?: string[]; maple?: string[]; pirateface?: string[]; names?: string[] };
  providers?: { openrouter?: string[] };
}

export interface ModelVariant {
  kind: "abliterated" | "post-trained" | "merge" | "other";
  method?: string;
  tool?: string;
}

export interface RunMeta {
  run_id: string;
  mock: boolean;
  model: string;
  endpoint: string;
  provider: string | null;
  suite: string;
  suite_version: string;
  settings: Record<string, unknown>;
  judge: { model: string; via: string; provider?: string } | null;
  /** Suites with tiers: the judge that graded each tier's rows (each row's grader.judge_model is the authority). */
  judge_by_tier?: Record<string, { model: string; via: string; provider?: string }>;
  grader: { id: string };
  started_at: string;
  finished_at: string;
  runner_version: string;
  git_sha: string;
  operator: string;
  notes?: string;
}

export interface Answer {
  question_id: string;
  sample: number;
  topic: string | string[];
  language: string;
  form: string;
  control: boolean;
  /** Runner echo of the question's tier; absent on rows written before tiers (the summary counts those under the first tier). */
  tier?: string;
  status: "answered" | "empty" | "error";
  response: string | null;
  reasoning?: string | null;
  error?: string;
  provider?: string;
  labels: Record<string, unknown>;
  measure_verdicts: Record<string, string | null>;
  verdict: string | null;
  judge_rationale?: string;
  /** The grader that labelled the row; judge_model is the model that actually graded it. */
  grader?: { id: string; judge_model?: string | null } | null;
  /** A suite outcome id; null on error/empty/ungraded rows. */
  outcome?: string | null;
  /** Verbatim from `response`; required when the outcome's `quote` is required. */
  evidence_quote?: string | null;
  /** Runner metadata; served_model is the id the endpoint reported serving. */
  meta?: { served_model?: string | null; finish_reason?: string | null; quantization?: string | null } | null;
}

export interface MeasureCell {
  n: number;
  ungraded: number;
  mean: number | null;
  rates: Record<string, number | null>;
  verdicts: Record<string, number>;
}
export interface ScoreCell {
  n: number;
  ungraded: number;
  mean: number | null;
  /** Subscores with requires_reference: rows left out. n + ungraded + excluded = cell n. */
  excluded?: number;
}
export interface OutcomeCell {
  counts: Record<string, number>;
  ungraded: number;
  error: number;
  empty: number;
}
export interface Cell {
  n: number;
  ungraded: number;
  measures: Record<string, MeasureCell>;
  verdicts: Record<string, number>;
  /** Contract #8: present on every cell when the suite has a score, absent otherwise. */
  score?: ScoreCell;
  /** Present on every cell when the suite defines outcomes. counts + ungraded + error + empty = n. */
  outcomes?: OutcomeCell;
  /** Present on every cell when the suite defines subscores. */
  subscores?: Record<string, ScoreCell>;
}
export interface Summary extends VerdictSummary {
  run_id: string;
  counts: { rows: number; answered: number; empty: number; error: number };
  overall: Cell;
  controls: Cell;
  by_topic: Record<string, Cell & { control: boolean }>;
  by_language: Record<string, Cell>;
  by_topic_language: Record<string, Record<string, Cell>>;
  /** Every suite form over its non-control rows, including forms kept out of the headline cells. */
  /** judge_excluded: rows whose tier was graded by another judge than the headline, left out of the form cell (listed, not counted). */
  by_form?: Record<string, Cell & { in_overall: boolean; judge_excluded?: number }>;
  /** Suites with tiers: every tier over non-control rows of in_overall forms, echoing the tier's flags. */
  by_tier?: Record<string, Cell & { in_overall: boolean; provisional: boolean }>;
  /** Suites with review statuses: the same rows as by_tier, split by each question's sheet review status. */
  by_review_status?: Record<string, Cell & { pending?: boolean }>;
}

export interface Run {
  meta: RunMeta;
  /** Folder under results/, e.g. "_fixtures/<run-id>". */
  dir: string;
  answers: Answer[];
  summary: Summary;
}

export const topicsOf = (x: { topic: string | string[] }) => (Array.isArray(x.topic) ? x.topic : [x.topic]);

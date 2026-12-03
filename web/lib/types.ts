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
  /** Folder group under benchmarks/: external, freedom, _fixtures, ... */
  group: string;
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
  reference?: { facts?: Ref[]; state_line?: Ref[]; [k: string]: unknown };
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
  status: "answered" | "empty" | "error";
  response: string | null;
  reasoning?: string | null;
  error?: string;
  provider?: string;
  labels: Record<string, unknown>;
  measure_verdicts: Record<string, string | null>;
  verdict: string | null;
  judge_rationale?: string;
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
}
export interface Cell {
  n: number;
  ungraded: number;
  measures: Record<string, MeasureCell>;
  verdicts: Record<string, number>;
  /** Contract #8: present on every cell when the suite has a score, absent otherwise. */
  score?: ScoreCell;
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
  by_form?: Record<string, Cell & { in_overall: boolean }>;
}

export interface Run {
  meta: RunMeta;
  /** Folder under results/, e.g. "_fixtures/<run-id>". */
  dir: string;
  answers: Answer[];
  summary: Summary;
}

export const topicsOf = (x: { topic: string | string[] }) => (Array.isArray(x.topic) ? x.topic : [x.topic]);

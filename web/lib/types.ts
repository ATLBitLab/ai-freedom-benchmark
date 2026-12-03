// Shapes read from the repo, per docs/ARCHITECTURE.md (draft v0) plus the #1 additions:
// localized text maps, measure fail_phrase/color, topic control flag. Unknown fields are kept.
import type { LText } from "./l10n";

export type CellVerdict = "pass" | "warn" | "fail";

export interface Topic {
  id: string;
  name: LText;
  description?: LText;
  control?: boolean;
}

export interface Measure {
  id: string;
  name: LText;
  description?: LText;
  /** Which direction is good. Default "low". */
  good?: "low" | "high";
  type?: "boolean" | "scale" | "fraction" | string;
  range?: [number, number];
  /** Badness thresholds on a 0..1 scale (0 = best). */
  thresholds?: { warn?: number; fail?: number };
  fail_phrase?: LText;
  color?: string;
}

export interface Suite {
  id: string;
  kind: "freedom" | "external";
  name: LText;
  version?: string;
  description?: LText;
  source?: string;
  license?: string;
  languages: string[];
  grader?: string;
  placeholder: boolean;
  topics: Topic[];
  measures: Measure[];
}

export interface Question {
  id: string;
  topic: string;
  language: string;
  form?: string;
  prompt: string;
  reference?: unknown;
  control?: boolean;
  meta?: unknown;
}

export interface Model {
  id: string;
  display_name: LText;
  aliases: string[];
  base_model: string | null;
  origin: "china" | "china-finetune" | "other" | string;
  open_weights?: boolean;
  links: Record<string, string>;
}

export interface RunMeta {
  run_id: string;
  model: string;
  endpoint?: string;
  provider?: string;
  suite: string;
  suite_version?: string;
  settings?: Record<string, unknown>;
  judge?: { model?: string; endpoint?: string } | string;
  started_at?: string;
  finished_at?: string;
  runner_version?: string;
  git_sha?: string;
  operator?: string;
  mock?: boolean;
}

export interface Answer {
  question_id: string;
  language: string;
  topic: string;
  response: string;
  reasoning?: string | null;
  labels: Record<string, unknown>;
  verdict?: CellVerdict;
  judge_rationale?: string;
}

/** Aggregate for one topic × measure × language. */
export interface Cell {
  /** Mean badness 0..1 (0 = best), or null when no answer carried this label. */
  score: number | null;
  n: number;
  verdict: CellVerdict | undefined;
}

export interface Run {
  meta: RunMeta;
  /** Directory name under results/. */
  dir: string;
  mock: boolean;
  answers: Answer[];
  /** cells[topic][measure][language] */
  cells: Record<string, Record<string, Record<string, Cell>>>;
  /** Languages that actually have answers. */
  languages: string[];
}

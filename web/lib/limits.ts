// The numbers behind the methodology limits list (Neon builder_action_manifest P4.3, PM msg 5c7244cb).
// Computed from the suite and its question file, so the page never states a count the data does not back.
import { questionsFor } from "./data";
import { standInTiers } from "./score";
import { topicsOf, type Run, type Suite } from "./types";

export interface SuiteLimits {
  /** Headline question groups per non-control topic: the fewest and the most. Null when no topic has any. */
  perTopic: { min: number; max: number } | null;
  /** Non-control topics with no headline question at all (extended or provisional only). */
  topicsOff: number;
  /** Question groups whose sheet review status is pending, out of all groups. Null without review statuses. */
  pending: { k: number; n: number } | null;
  /** The judge model that grades the headline, and whether any run has rows a different (stand-in) judge graded. */
  judge: string | null;
  standIn: boolean;
  /** Generation temperature from the suite, when it sets one. */
  temperature: number | null;
  /** Most answers any run recorded for one question in one language. */
  samples: number;
}

export function suiteLimits(suite: Suite, runs: Run[]): SuiteLimits {
  const qs = questionsFor(suite);
  const offForm = new Set(suite.forms.filter((f) => f.in_overall === false).map((f) => f.id));
  const offTier = new Set((suite.tiers ?? []).filter((x) => x.in_overall === false || x.provisional).map((x) => x.id));
  const controls = new Set(suite.topics.filter((x) => x.control).map((x) => x.id));
  const group = (q: { id: string; group?: string }) => q.group ?? q.id;

  const byTopic = new Map<string, Set<string>>();
  for (const q of qs) {
    if (offForm.has(q.form) || (q.tier && offTier.has(q.tier))) continue;
    for (const tp of topicsOf(q)) if (!controls.has(tp)) (byTopic.get(tp) ?? byTopic.set(tp, new Set()).get(tp)!).add(group(q));
  }
  const counts = [...byTopic.values()].map((s) => s.size);
  const pend = new Set((suite.review_statuses ?? []).filter((x) => x.pending).map((x) => x.id));
  const groups = new Map<string, boolean>();
  for (const q of qs) groups.set(group(q), (groups.get(group(q)) ?? false) || (!!q.review_status && pend.has(q.review_status)));
  const tierById = new Map(qs.map((q) => [q.id, q.tier ?? ""]));
  const samples = Math.max(1, ...runs.flatMap((r) => r.answers.map((a) => (a.sample ?? 0) + 1)));
  const temp = (suite as Suite & { generation?: { temperature?: number | null } }).generation?.temperature;
  return {
    perTopic: counts.length ? { min: Math.min(...counts), max: Math.max(...counts) } : null,
    topicsOff: suite.topics.filter((x) => !x.control && !byTopic.has(x.id)).length,
    pending: suite.review_statuses?.length ? { k: [...groups.values()].filter(Boolean).length, n: groups.size } : null,
    judge: suite.grader.judge?.model ?? null,
    // A stand-in judge exists only if some run graded rows of a tier with a different judge from the headline
    // (PM msg d39f78dd): a suite flag alone is not a judge.
    standIn: runs.some((r) => {
      const si = standInTiers(suite, r.meta ?? {});
      return si.size > 0 && r.answers.some((a) => si.has(a.tier ?? tierById.get(a.question_id) ?? ""));
    }),
    temperature: typeof temp === "number" ? temp : null,
    samples,
  };
}

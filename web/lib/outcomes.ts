// P3: per-answer outcomes (contract fd81874d msg a517e237, PM amendment 9721b82f). Outcome ids, names and tones
// all come from suite.outcomes; nothing here knows any id.
import { headlineAnswers, tierOf, type QuestionLookup } from "./score";
import type { Answer, OutcomeCell, Suite } from "./types";

export const hasOutcomes = (suite: Pick<Suite, "outcomes">) => !!suite.outcomes?.length;

/** An OutcomeCell over rows, the same shape afb_contract.summary writes: counts + ungraded + error + empty = n. */
export function outcomeCell(suite: Pick<Suite, "outcomes">, rows: Answer[]): OutcomeCell & { n: number } {
  const counts: Record<string, number> = Object.fromEntries((suite.outcomes ?? []).map((o) => [o.id, 0]));
  let ungraded = 0;
  let error = 0;
  let empty = 0;
  for (const a of rows) {
    if (a.status === "error") error += 1;
    else if (a.status === "empty") empty += 1;
    else if (a.outcome != null && a.outcome in counts) counts[a.outcome] += 1;
    else ungraded += 1;
  }
  return { n: rows.length, counts, ungraded, error, empty };
}

/** Tiers whose grades are provisional (a stand-in judge). Their rows never count toward a headline or ranked number. */
export const provisionalTiers = (suite: Pick<Suite, "tiers">) => new Set((suite.tiers ?? []).filter((x) => x.provisional).map((x) => x.id));

/**
 * Rows behind the headline outcome counts: headline rows (form and tier in_overall) outside provisional tiers
 * (PM msg 3868cea8: stand-in judge grades never count toward a headline). Controls are kept; callers split them.
 */
export function outcomeHeadlineRows(suite: Suite, rows: Answer[], questions: QuestionLookup): Answer[] {
  const prov = provisionalTiers(suite);
  const head = headlineAnswers(suite, rows, questions);
  return prov.size ? head.filter((a) => !prov.has(tierOf(suite, a, questions) ?? "")) : head;
}

/** Rows of one provisional tier that would otherwise be headline rows, shown in their own labelled section. */
export function provisionalRows(suite: Suite, rows: Answer[], tier: string, questions: QuestionLookup): Answer[] {
  // By form only: a provisional tier may also be kept out of the headline (in_overall false) and still be shown here.
  const off = new Set(suite.forms.filter((f) => f.in_overall === false).map((f) => f.id));
  return rows.filter((a) => !off.has(a.form) && tierOf(suite, a, questions) === tier);
}

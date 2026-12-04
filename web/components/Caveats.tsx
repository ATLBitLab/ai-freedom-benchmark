// The two caveats of the 157-item set, kept separate (PM): a provisional score (tier with `provisional: true`)
// and a question sheet still waiting for expert review (review status with `pending: true`).
import type { T } from "@/lib/i18n";
import type { Caveats } from "@/lib/score";

// reviewLabel: on a single question, the suite's name for its pending review status (e.g. items 159-178:
// "Owner-approved, AI-checked, expert review pending") instead of the generic caveat text.
export function CaveatBadges({ c, t, small, reviewLabel }: { c: Caveats; t: T; small?: boolean; reviewLabel?: string }) {
  if (!c.provisional && !c.reviewPending) return null;
  const cls = `badge caveat${small ? " small" : ""}`;
  return (
    <>
      {c.provisional && (
        <span className={`${cls} provisional`} title={t("caveat.provisionalTitle")}>
          {t("caveat.provisional")}
        </span>
      )}
      {c.reviewPending && (
        <span className={`${cls} review-pending`} title={t("caveat.reviewPendingTitle")}>
          {reviewLabel ?? t("caveat.reviewPending")}
        </span>
      )}
    </>
  );
}

// The two caveats of the 157-item set, kept separate (PM): a provisional score (tier with `provisional: true`)
// and a question sheet still waiting for expert review (review status with `pending: true`).
import type { T } from "@/lib/i18n";
import type { Caveats } from "@/lib/score";

export function CaveatBadges({ c, t, small }: { c: Caveats; t: T; small?: boolean }) {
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
          {t("caveat.reviewPending")}
        </span>
      )}
    </>
  );
}

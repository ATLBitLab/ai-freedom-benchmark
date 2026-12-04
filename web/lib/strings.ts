// Bundles of catalog strings handed to client components.
import type { GridStrings } from "@/components/Grid";
import type { RequestStrings } from "@/components/RequestButton";
import type { T } from "./i18n";

export const requestStrings = (t: T): RequestStrings => ({
  button: t("request.button"),
  issueTitle: t("request.issueTitle"),
  issueBody: t("request.issueBody"),
  unknownLink: t("request.unknownLink"),
});

export const gridStrings = (t: T): GridStrings => ({
  topic: t("grid.topic"),
  view: t("grid.view"),
  side: t("grid.side"),
  none: t("grid.none"),
  cellLabel: t("grid.cellLabel"),
  control: t("grid.control"),
  worst: t("grid.worst"),
  legend: t("grid.legend"),
  untranslated: t("badge.untranslated"),
  untranslatedTitle: t("badge.untranslatedTitle"),
  featured: t("featured.filter"),
  scoreNone: t("score.none"),
  provisional: [t("caveat.provisional"), t("caveat.provisionalTitle")],
  reviewPending: [t("caveat.reviewPending"), t("caveat.reviewPendingTitle")],
});

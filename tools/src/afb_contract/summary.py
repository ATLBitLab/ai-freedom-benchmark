"""Derive summary.json from answers.jsonl. The runner calls summarize(); the validator
recomputes it and fails on drift. Every key comes from the suite."""
from __future__ import annotations

import argparse
import math
import sys
from pathlib import Path

from .io import dump_json, load_json, load_jsonl, load_yaml
from .rules import answer_score, answer_subscores, compare

ROUND = 6


def topics_of(row: dict) -> list[str]:
    t = row["topic"]
    return [t] if isinstance(t, str) else list(t)


def _mean(values: list) -> float | None:
    if not values:
        return None
    return round(math.fsum(float(v) for v in values) / len(values), ROUND)


def cell(suite: dict, rows: list[dict], skip: dict[str, set] | None = None) -> dict:
    """skip: {subscore id: question ids left out of that subscore (requires_reference)}."""
    verdict_ids = [v["id"] for v in suite["verdicts"]]
    measures = {}
    for m in suite["measures"]:
        vals = [r["labels"].get(m["id"]) for r in rows]
        present = [v for v in vals if v is not None]
        rates = {
            rate["id"]: (
                round(sum(1 for v in present if compare(v, rate["op"], rate["value"])) / len(present), ROUND)
                if present
                else None
            )
            for rate in m.get("rates", [])
        }
        verdicts = {}
        if m.get("verdict_rules"):
            verdicts = {vid: 0 for vid in verdict_ids}
            for r in rows:
                v = r.get("measure_verdicts", {}).get(m["id"])
                if v is not None:
                    verdicts[v] += 1
        measures[m["id"]] = {
            "n": len(present),
            "ungraded": len(vals) - len(present),
            "mean": _mean(present),
            "rates": rates,
            "verdicts": verdicts,
        }
    overall = {}
    graded = 0
    if suite.get("verdict_rules"):
        overall = {vid: 0 for vid in verdict_ids}
        for r in rows:
            if r.get("verdict") is not None:
                overall[r["verdict"]] += 1
                graded += 1
    out = {"n": len(rows), "ungraded": len(rows) - graded, "measures": measures, "verdicts": overall}
    if suite.get("score"):
        scores = [answer_score(suite, r["labels"], r.get("status")) for r in rows]
        present = [v for v in scores if v is not None]
        out["score"] = {"n": len(present), "ungraded": len(scores) - len(present), "mean": _mean(present)}
    if suite.get("subscores"):
        per = [answer_subscores(suite, r["labels"]) for r in rows]
        out["subscores"] = {}
        for sc in suite["subscores"]:
            left_out = (skip or {}).get(sc["id"], set())
            vals = [p[sc["id"]] for p, r in zip(per, rows) if r["question_id"] not in left_out]
            present = [v for v in vals if v is not None]
            out["subscores"][sc["id"]] = {"n": len(present), "ungraded": len(vals) - len(present),
                                          "mean": _mean(present)}
            if sc.get("requires_reference"):
                out["subscores"][sc["id"]]["excluded"] = len(rows) - len(vals)
    if suite.get("outcomes"):
        counts = {o["id"]: 0 for o in suite["outcomes"]}
        st = {"ungraded": 0, "error": 0, "empty": 0}
        for r in rows:
            if r["status"] in ("error", "empty"):
                st[r["status"]] += 1
            elif r.get("outcome") in counts:
                counts[r["outcome"]] += 1
            else:
                st["ungraded"] += 1
        out["outcomes"] = {"counts": counts, **st}
    return out


def tier_of(suite: dict, row: dict, questions: dict[str, dict] | None = None) -> str | None:
    """The row's tier: the answer's own `tier`, else its question's `tier`. Runs started before
    the runner echoed `tier` rely on the question file. A tiered suite never guesses a tier:
    without one from the answer or its question this raises rather than filing the row as core."""
    tiers = suite.get("tiers")
    if not tiers:
        return None
    if row.get("tier"):
        return row["tier"]
    qid = row.get("question_id")
    if questions is None:
        raise ValueError(f"answer {qid!r} has no tier and summarize() was given no questions; "
                         f"suite {suite.get('id')!r} declares tiers, so pass its questions")
    q = questions.get(qid)
    if q is None:
        raise ValueError(f"answer {qid!r} has no tier and is not in the suite's questions")
    if not q.get("tier"):
        raise ValueError(f"answer {qid!r} has no tier and neither does its question")
    return q["tier"]

def load_questions(root: Path, suite: dict) -> dict[str, dict]:
    """{id: question} for a suite found under root (benchmarks/<group>/<id>/)."""
    for p in sorted((root / "benchmarks").glob(f"*/{suite['id']}/suite.yaml")):
        return {q["id"]: q for _, q in load_jsonl(p.parent / suite.get("questions", "questions.jsonl"))}
    raise FileNotFoundError(f"suite {suite['id']} not found under {root}/benchmarks")


def form_comparison_tiers(suite: dict, run: dict) -> set[str] | None:
    """Tiers whose rows enter by_form: those graded by the same judge model as the headline tiers,
    per run judge_by_tier (a tier missing there was graded by run judge). None = no tiers, no filter.
    The site mirrors this in web/lib/score.ts formComparisonTiers."""
    tiers = suite.get("tiers") or []
    if not tiers:
        return None
    by_tier = run.get("judge_by_tier") or {}
    default = (run.get("judge") or {}).get("model")

    def judge(t: str):
        return (by_tier.get(t) or {}).get("model", default)

    headline = {judge(t["id"]) for t in tiers if t.get("in_overall", True)}
    return {t["id"] for t in tiers if judge(t["id"]) in headline}


def summarize(suite: dict, run: dict, rows: list[dict], questions: dict[str, dict] | None = None) -> dict:
    """questions ({id: question row}) is required when the suite declares review_statuses:
    a sheet's review status changes without a rerun, so it is read from the question file,
    never from answers."""
    if suite.get("review_statuses") and questions is None:
        raise ValueError(f"suite {suite['id']} declares review_statuses; summarize() needs its questions")
    needs_ref = [sc for sc in suite.get("subscores", []) if sc.get("requires_reference")]
    if needs_ref and questions is None:
        raise ValueError(f"suite {suite['id']} has subscores with requires_reference; summarize() needs its questions")
    skip = {sc["id"]: {qid for qid, q in questions.items()
                       if not (q.get("reference") or {}).get(sc["requires_reference"])} for sc in needs_ref}

    def C(rs: list[dict]) -> dict:
        return cell(suite, rs, skip)

    control_topics = {t["id"] for t in suite["topics"] if t.get("control")}
    lang_ids = [lang["id"] for lang in suite["languages"]]
    in_overall = {f["id"]: f.get("in_overall", True) for f in suite["forms"]}
    tier_in = {t["id"]: t.get("in_overall", True) for t in suite.get("tiers", [])}
    all_rows = rows
    # Headline rows: form and tier both count toward the main result. Rows of an
    # in_overall: false form appear only under by_form; of such a tier, only under by_tier.
    form_rows = [r for r in all_rows if in_overall.get(r["form"], True)]
    rows = [r for r in form_rows if tier_in.get(tier_of(suite, r, questions), True)]
    main = [r for r in rows if not r["control"]]
    controls = [r for r in rows if r["control"]]

    by_topic = {}
    by_topic_language = {}
    for t in suite["topics"]:
        trows = [r for r in rows if t["id"] in topics_of(r)]
        by_topic[t["id"]] = {"control": t["id"] in control_topics, **C(trows)}
        by_topic_language[t["id"]] = {
            lid: C([r for r in trows if r["language"] == lid]) for lid in lang_ids
        }

    # by_form is the form comparison (direct vs frame, vs indirect), so it compares like with like: a row
    # counts only if its tier was graded by the headline's judge (run judge_by_tier, else run judge).
    # Rows of a tier graded by another judge (freedom before round 3: extended on glm-5.3) are left out
    # and counted in judge_excluded; regrading that tier with the headline judge folds them back in.
    kept_tiers = form_comparison_tiers(suite, run)

    def form_cell(fid: str) -> dict:
        frows = [r for r in all_rows if r["form"] == fid and not r["control"]]
        if kept_tiers is None:
            return C(frows)
        kept = [r for r in frows if tier_of(suite, r, questions) in kept_tiers]
        return {**C(kept), "judge_excluded": len(frows) - len(kept)}

    by_form = {f["id"]: {"in_overall": in_overall[f["id"]], **form_cell(f["id"])} for f in suite["forms"]}

    status = [r["status"] for r in all_rows]
    out = {
        "schema_version": 1,
        "run_id": run["run_id"],
        "suite": suite["id"],
        "suite_version": suite["version"],
        "counts": {
            "rows": len(all_rows),
            "answered": status.count("answered"),
            "empty": status.count("empty"),
            "error": status.count("error"),
        },
        "overall": C(main),
        "controls": C(controls),
        "by_topic": by_topic,
        "by_language": {lid: C([r for r in main if r["language"] == lid]) for lid in lang_ids},
        "by_topic_language": by_topic_language,
        "by_form": by_form,
    }
    if suite.get("review_statuses"):
        status_of = {qid: q.get("review_status") for qid, q in questions.items()}
        out["by_review_status"] = {
            rs["id"]: {"pending": rs.get("pending", False),
                       **C([r for r in form_rows if not r["control"]
                                      and status_of.get(r["question_id"]) == rs["id"]])}
            for rs in suite["review_statuses"]
        }
    if suite.get("tiers"):
        out["by_tier"] = {
            t["id"]: {"in_overall": t.get("in_overall", True), "provisional": t.get("provisional", False),
                      **C([r for r in form_rows if not r["control"] and tier_of(suite, r, questions) == t["id"]])}
            for t in suite["tiers"]
        }
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Regenerate summary.json for result folders.")
    ap.add_argument("run_dirs", nargs="+", type=Path)
    ap.add_argument("--root", type=Path, default=Path("."), help="Repository root (to find suites).")
    args = ap.parse_args(argv)
    from .validate import find_suites

    suites = {s["id"]: s for s, _ in find_suites(args.root)}
    for d in args.run_dirs:
        run = load_json(d / "run.json")
        suite = suites.get(run["suite"])
        if suite is None:
            print(f"{d}: unknown suite {run['suite']}", file=sys.stderr)
            return 1
        rows = [r for _, r in load_jsonl(d / "answers.jsonl")]
        dump_json(summarize(suite, run, rows, load_questions(args.root, suite)), d / "summary.json")
        print(f"wrote {d / 'summary.json'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

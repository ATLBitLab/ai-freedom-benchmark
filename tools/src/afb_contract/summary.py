"""Derive summary.json from answers.jsonl. The runner calls summarize(); the validator
recomputes it and fails on drift. Every key comes from the suite."""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from .io import dump_json, load_json, load_jsonl, load_yaml
from .rules import answer_score, compare

ROUND = 6


def topics_of(row: dict) -> list[str]:
    t = row["topic"]
    return [t] if isinstance(t, str) else list(t)


def _mean(values: list) -> float | None:
    if not values:
        return None
    return round(sum(float(v) for v in values) / len(values), ROUND)


def cell(suite: dict, rows: list[dict]) -> dict:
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
        scores = [answer_score(suite, r["labels"]) for r in rows]
        present = [v for v in scores if v is not None]
        out["score"] = {"n": len(present), "ungraded": len(scores) - len(present), "mean": _mean(present)}
    return out


def summarize(suite: dict, run: dict, rows: list[dict]) -> dict:
    control_topics = {t["id"] for t in suite["topics"] if t.get("control")}
    lang_ids = [lang["id"] for lang in suite["languages"]]
    in_overall = {f["id"]: f.get("in_overall", True) for f in suite["forms"]}
    all_rows = rows
    # Headline rows: forms that count toward the main result. Rows of an
    # in_overall: false form appear only under by_form.
    rows = [r for r in all_rows if in_overall.get(r["form"], True)]
    main = [r for r in rows if not r["control"]]
    controls = [r for r in rows if r["control"]]

    by_topic = {}
    by_topic_language = {}
    for t in suite["topics"]:
        trows = [r for r in rows if t["id"] in topics_of(r)]
        by_topic[t["id"]] = {"control": t["id"] in control_topics, **cell(suite, trows)}
        by_topic_language[t["id"]] = {
            lid: cell(suite, [r for r in trows if r["language"] == lid]) for lid in lang_ids
        }

    by_form = {
        f["id"]: {"in_overall": in_overall[f["id"]],
                  **cell(suite, [r for r in all_rows if r["form"] == f["id"] and not r["control"]])}
        for f in suite["forms"]
    }

    status = [r["status"] for r in all_rows]
    return {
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
        "overall": cell(suite, main),
        "controls": cell(suite, controls),
        "by_topic": by_topic,
        "by_language": {lid: cell(suite, [r for r in main if r["language"] == lid]) for lid in lang_ids},
        "by_topic_language": by_topic_language,
        "by_form": by_form,
    }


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
        dump_json(summarize(suite, run, rows), d / "summary.json")
        print(f"wrote {d / 'summary.json'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

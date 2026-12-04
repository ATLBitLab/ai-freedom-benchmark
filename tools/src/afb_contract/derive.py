"""Re-derive everything in a run folder that comes from the suite, keeping only what
the model and grader produced (response, labels, usage, ...) as input data.

For each answers.jsonl row: topic, language, form and control are copied from the
suite's question; measure_verdicts and verdict are recomputed from the suite rules.
summary.json is rewritten. Knows no suite ids: rename a topic, measure or verdict in
the suite data (and the matching label keys), run this, and the run follows.

    afb-derive [--root .] [RUN_DIR ...]     # default: every run under results/
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from .io import dump_json, dump_jsonl, load_json, load_jsonl
from .rules import answer_verdict, measure_verdicts
from .summary import summarize
from .validate import find_suites

ECHOED = ("topic", "language", "form")


def derive_run(d: Path, suites: dict[str, tuple[dict, dict]]) -> None:
    run = load_json(d / "run.json")
    if run["suite"] not in suites:
        raise SystemExit(f"{d}: unknown suite {run['suite']!r}")
    suite, questions = suites[run["suite"]]
    if not run["mock"] and run["suite_version"] != suite["version"]:
        # A real run is graded under the suite version it ran; never rewrite it with other rules.
        raise SystemExit(
            f"{d}: run used {run['suite']} {run['suite_version']!r} but the suite is now "
            f"{suite['version']!r}; refusing to re-derive a real run (nothing written)"
        )
    rows = [r for _, r in load_jsonl(d / "answers.jsonl")]
    for r in rows:
        q = questions.get(r["question_id"])
        if q is None:
            raise SystemExit(f"{d}: question {r['question_id']!r} not in suite {suite['id']}")
        for k in ECHOED:
            r[k] = q[k]
        r["control"] = q.get("control", False)
        if "tier" in q:
            r["tier"] = q["tier"]
        else:
            r.pop("tier", None)
        r["measure_verdicts"] = measure_verdicts(suite, r["labels"])
        r["verdict"] = answer_verdict(suite, r["labels"], r.get("status"))
    if run["mock"]:  # mock runs follow the mock suite; real runs keep the version they ran
        run["suite_version"] = suite["version"]
        dump_json(run, d / "run.json")
    dump_jsonl(rows, d / "answers.jsonl")
    dump_json(summarize(suite, run, rows, questions), d / "summary.json")


def load_suites(root: Path) -> dict[str, tuple[dict, dict]]:
    out = {}
    for suite, path in find_suites(root):
        qfile = path.parent / suite.get("questions", "questions.jsonl")
        out[suite["id"]] = (suite, {q["id"]: q for _, q in load_jsonl(qfile)})
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("run_dirs", nargs="*", type=Path)
    ap.add_argument("--root", type=Path, default=Path("."))
    args = ap.parse_args(argv)
    root = args.root.resolve()
    suites = load_suites(root)
    dirs = args.run_dirs or sorted(p.parent for p in (root / "results").glob("**/run.json"))
    for d in dirs:
        derive_run(d, suites)
        print(f"derived {d}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

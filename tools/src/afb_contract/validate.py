"""Validate every suite, model and result in the repository against schema/ and
against each other. Usage: afb-validate [--root PATH]. Exit 1 on any error."""
from __future__ import annotations

import argparse
import json
import math
import sys
from collections import Counter
from pathlib import Path
from typing import Any, Iterator

from jsonschema import Draft202012Validator

from .io import load_json, load_jsonl, load_yaml
from .rules import answer_verdict, measure_verdicts, outcome_errors
from .summary import summarize, topics_of

FIXTURES = "_fixtures"


class Report:
    def __init__(self) -> None:
        self.errors: list[str] = []
        self.checked = Counter()

    def err(self, where: Any, msg: str) -> None:
        self.errors.append(f"{where}: {msg}")


def schemas(root: Path) -> dict[str, Draft202012Validator]:
    out = {}
    for name in ("suite", "question", "model", "run", "answer", "summary"):
        schema = load_json(root / "schema" / f"{name}.schema.json")
        Draft202012Validator.check_schema(schema)
        out[name] = Draft202012Validator(schema, format_checker=Draft202012Validator.FORMAT_CHECKER)
    return out


def schema_errors(v: Draft202012Validator, obj: Any) -> list[str]:
    errs = sorted(v.iter_errors(obj), key=lambda e: list(e.absolute_path))
    return [f"{'/'.join(map(str, e.absolute_path)) or '<root>'}: {e.message}" for e in errs]


def find_suites(root: Path) -> Iterator[tuple[dict, Path]]:
    for path in sorted((root / "benchmarks").glob("*/*/suite.yaml")):
        yield load_yaml(path), path


def _dupes(ids: list) -> list:
    return [k for k, n in Counter(ids).items() if n > 1]


def label_ok(measure: dict, value: Any) -> bool:
    if value is None:
        return True
    t = measure["type"]
    if t == "boolean":
        return isinstance(value, bool)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    if isinstance(value, float) and not math.isfinite(value):
        return False
    if t == "integer" and not (isinstance(value, int) or float(value).is_integer()):
        return False
    lo, hi = measure["range"]
    return lo <= value <= hi


def same_label(got: Any, want: Any) -> bool:
    """Equal value and kind: True never stands in for 1, nor null for anything."""
    if got is None or isinstance(got, bool) != isinstance(want, bool):
        return False
    return got == want


def check_rules(rep: Report, where: str, rules: list[dict] | None, verdict_ids: set, measure_ids: set | None,
                has_score: bool = False) -> None:
    if not rules:
        return
    defaults = [i for i, r in enumerate(rules) if "default" in r]
    if defaults != [len(rules) - 1]:
        rep.err(where, "verdict_rules must have exactly one default, as the last rule")
    for r in rules:
        v = r.get("default", r.get("verdict"))
        if v not in verdict_ids:
            rep.err(where, f"verdict {v!r} is not in the suite's verdicts")
        if measure_ids is not None and "when" in r:
            stack = [r["when"]]
            while stack:
                c = stack.pop()
                stack.extend(c.get("all", []) + c.get("any", []))
                if "measure" in c and c["measure"] not in measure_ids:
                    rep.err(where, f"rule references unknown measure {c['measure']!r}")
                if "score" in c and not has_score:
                    rep.err(where, "rule uses a score condition but the suite has no score")


def check_suite(rep: Report, sv: dict, suite: dict, path: Path) -> dict | None:
    """Returns {question id: question} when the suite is usable for result checks."""
    where = path
    errs = schema_errors(sv["suite"], suite)
    for e in errs:
        rep.err(where, e)
    if errs:
        return None
    rep.checked["suites"] += 1
    if suite["id"] != path.parent.name:
        rep.err(where, f"id {suite['id']!r} must equal folder name {path.parent.name!r}")
    if path.parent.parent.name == FIXTURES and suite["status"] != "mock":
        rep.err(where, "suites under benchmarks/_fixtures must have status: mock")
    if path.parent.parent.name != FIXTURES and suite["status"] == "mock":
        rep.err(where, "status: mock is only allowed under benchmarks/_fixtures")
    for key in ("languages", "forms", "topics", "measures", "verdicts"):
        for d in _dupes([x["id"] for x in suite[key]]):
            rep.err(where, f"duplicate {key} id {d!r}")
    if not any(f.get("in_overall", True) for f in suite["forms"]):
        rep.err(where, "at least one form must have in_overall true (otherwise overall is always empty)")
    tiers = {t["id"] for t in suite.get("tiers", [])}
    for d in _dupes([t["id"] for t in suite.get("tiers", [])]):
        rep.err(where, f"duplicate tiers id {d!r}")
    if tiers and not any(t.get("in_overall", True) for t in suite["tiers"]):
        rep.err(where, "at least one tier must have in_overall true (otherwise overall is always empty)")
    statuses = {r["id"] for r in suite.get("review_statuses", [])}
    for d in _dupes([r["id"] for r in suite.get("review_statuses", [])]):
        rep.err(where, f"duplicate review_statuses id {d!r}")
    release = suite["grader"].get("judge") or {}
    by_tier = suite["grader"].get("judge_by_tier", {})
    for tid in by_tier:
        if tid not in tiers:
            rep.err(where, f"grader.judge_by_tier: unknown tier {tid!r}")
    # One headline score, one judge: every headline tier (in_overall) must resolve to the same judge,
    # so a tier on a stand-in judge stays out of the headline until it is regraded.
    headline = {t["id"]: (by_tier.get(t["id"]) or release).get("model")
                for t in suite.get("tiers", []) if t.get("in_overall", True)}
    if release and len(set(headline.values())) > 1:
        rep.err(where, "grader.judge_by_tier: headline tiers (in_overall) are graded by different judges ("
                       + ", ".join(f"{t}: {j!r}" for t, j in headline.items())
                       + "); keep a stand-in tier out of the headline until it is regraded")
    verdict_ids = {v["id"] for v in suite["verdicts"]}
    measures = {m["id"]: m for m in suite["measures"]}
    for m in suite["measures"]:
        mw = f"{where} measure {m['id']}"
        if "range" in m:
            lo, hi = m["range"]
            if lo >= hi:
                rep.err(mw, "range min must be below max")
            for lv in m.get("levels", []):
                if not lo <= lv["value"] <= hi:
                    rep.err(mw, f"level {lv['value']} outside range")
        if m["type"] != "integer" and m.get("levels"):
            rep.err(mw, "levels only apply to integer measures")
        for d in _dupes([r["id"] for r in m.get("rates", [])]):
            rep.err(mw, f"duplicate rate id {d!r}")
        check_rules(rep, mw, m.get("verdict_rules"), verdict_ids, None)
    check_rules(rep, f"{where} verdict_rules", suite.get("verdict_rules"), verdict_ids, set(measures),
                has_score="score" in suite)
    if "score" in suite:
        sw = f"{where} score"
        total = 0
        for mid in suite["score"]["sum"]:
            m = measures.get(mid)
            if m is None:
                rep.err(sw, f"unknown measure {mid!r}")
            elif m["type"] == "boolean":
                rep.err(sw, f"measure {mid!r} is boolean; score sums integer/number measures")
            else:
                lo, hi = m["range"]
                if lo < 0:
                    rep.err(sw, f"measure {mid!r} range starts below 0")
                total += hi
        if total != suite["score"]["max"]:
            rep.err(sw, f"range maxima of the summed measures add up to {total}, not max {suite['score']['max']}")
    for d in _dupes([o["id"] for o in suite.get("outcomes", [])]):
        rep.err(where, f"duplicate outcomes id {d!r}")
    for d in _dupes([sc["id"] for sc in suite.get("subscores", [])]):
        rep.err(where, f"duplicate subscores id {d!r}")
    for sc in suite.get("subscores", []):
        sw = f"{where} subscore {sc['id']}"
        for mid in sc["sum"]:
            m = measures.get(mid)
            if m is None:
                rep.err(sw, f"unknown measure {mid!r}")
            elif m["type"] == "boolean":
                rep.err(sw, f"measure {mid!r} is boolean; subscores sum integer/number measures")
            elif m["range"][0] != 0:
                rep.err(sw, f"measure {mid!r} range must start at 0 to scale to 0-100")
    if "unanswered" in suite:
        for mid, val in suite["unanswered"]["labels"].items():
            if mid not in measures:
                rep.err(where, f"unanswered.labels: unknown measure {mid!r}")
            elif val is not None and not label_ok(measures[mid], val):  # null = not observed
                rep.err(where, f"unanswered.labels.{mid}: {val!r} does not fit the measure")
        ua_score = suite["unanswered"].get("score")
        if ua_score is not None and ("score" not in suite or not 0 <= ua_score <= suite["score"]["max"]):
            rep.err(where, f"unanswered.score {ua_score!r} needs a suite score and must be within 0..score.max")
    prompt = suite["grader"].get("prompt_file")
    if prompt and not (path.parent / prompt).is_file():
        rep.err(where, f"grader.prompt_file {prompt!r} not found")

    qpath = path.parent / suite.get("questions", "questions.jsonl")
    if not qpath.is_file():
        rep.err(where, f"questions file {qpath.name!r} not found")
        return None
    topics = {t["id"]: t for t in suite["topics"]}
    langs = {lang["id"] for lang in suite["languages"]}
    forms = {f["id"] for f in suite["forms"]}
    questions: dict[str, dict] = {}
    group_tier: dict[str, tuple[str | None, str]] = {}
    group_status: dict[str, tuple[str | None, str]] = {}
    try:
        rows = load_jsonl(qpath)
    except json.JSONDecodeError as e:
        rep.err(qpath, f"invalid JSON: {e}")
        return None
    for line, q in rows:
        qw = f"{qpath}:{line}"
        errs = schema_errors(sv["question"], q)
        for e in errs:
            rep.err(qw, e)
        if errs:
            continue
        rep.checked["questions"] += 1
        if q["id"] in questions:
            rep.err(qw, f"duplicate question id {q['id']!r}")
        questions[q["id"]] = q
        qt = topics_of(q)
        for t in qt:
            if t not in topics:
                rep.err(qw, f"unknown topic {t!r}")
        if q["language"] not in langs:
            rep.err(qw, f"unknown language {q['language']!r}")
        if q["form"] not in forms:
            rep.err(qw, f"unknown form {q['form']!r}")
        if tiers:
            if "tier" not in q:
                rep.err(qw, "tier is required when the suite declares tiers")
            elif q["tier"] not in tiers:
                rep.err(qw, f"unknown tier {q['tier']!r}")
            g = q.get("group", q["id"])
            if g in group_tier and group_tier[g][0] != q.get("tier"):
                rep.err(qw, f"group {g!r} mixes tiers ({group_tier[g][1]} has {group_tier[g][0]!r})")
            group_tier.setdefault(g, (q.get("tier"), q["id"]))
        elif "tier" in q:
            rep.err(qw, "tier needs suite tiers")
        if "review_status" in q and q["review_status"] not in statuses:
            rep.err(qw, f"unknown review_status {q['review_status']!r}")
        g = q.get("group", q["id"])
        if g in group_status and group_status[g][0] != q.get("review_status"):
            rep.err(qw, f"group {g!r} mixes review_status ({group_status[g][1]} has {group_status[g][0]!r})")
        group_status.setdefault(g, (q.get("review_status"), q["id"]))
        flags = {bool(topics[t].get("control")) for t in qt if t in topics}
        if len(flags) > 1:
            rep.err(qw, "question mixes control and non-control topics")
        elif flags and q.get("control", False) != flags.pop():
            rep.err(qw, "control must be true exactly when its topics are control topics")
    if not questions:
        rep.err(qpath, "no questions")
    used = {t for q in questions.values() for t in topics_of(q)}
    for t in topics:
        if t not in used:
            rep.err(where, f"topic {t!r} has no questions")
    return questions


def check_models(rep: Report, sv: dict, root: Path) -> dict[str, dict]:
    models: dict[str, dict] = {}
    alias_owner: dict[tuple, str] = {}
    for path in sorted((root / "models").glob("*.yaml")):
        m = load_yaml(path)
        errs = schema_errors(sv["model"], m)
        for e in errs:
            rep.err(path, e)
        if errs:
            continue
        rep.checked["models"] += 1
        if m["id"] != path.stem:
            rep.err(path, f"id {m['id']!r} must equal file name {path.stem!r}")
        models[m["id"]] = m
        for kind in ("openrouter", "huggingface", "ollama", "maple", "pirateface"):
            for a in m["aliases"].get(kind, []):
                key = (kind, a.lower())
                if key in alias_owner:
                    rep.err(path, f"{kind} alias {a!r} already belongs to {alias_owner[key]}")
                alias_owner[key] = m["id"]
    for m in models.values():
        if m["base_model"] is not None and m["base_model"] not in models:
            rep.err(f"models/{m['id']}.yaml", f"base_model {m['base_model']!r} is not in the registry")
        if m["base_model"] == m["id"]:
            rep.err(f"models/{m['id']}.yaml", "base_model cannot be itself")
        if "variant" in m and m["base_model"] is None:
            rep.err(f"models/{m['id']}.yaml", "variant needs a base_model to be a variant of")
        for alt in m.get("alternatives", []):
            if alt == m["id"]:
                rep.err(f"models/{m['id']}.yaml", "alternatives cannot list the model itself")
            elif alt not in models:
                rep.err(f"models/{m['id']}.yaml", f"alternative {alt!r} is not in the registry")
    return models


def _close(a: Any, b: Any) -> bool:
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(_close(a[k], b[k]) for k in a)
    if isinstance(a, (int, float)) and isinstance(b, (int, float)) and not isinstance(a, bool):
        return math.isclose(a, b, abs_tol=1e-6)
    return a == b


def check_run(rep: Report, sv: dict, d: Path, suites: dict, models: dict, fixture: bool) -> dict | None:
    """Check one run folder. Returns its run.json once it passes the schema, else None."""
    missing = [n for n in ("run.json", "answers.jsonl", "summary.json") if not (d / n).is_file()]
    if missing:
        rep.err(d, f"incomplete run folder, missing {', '.join(missing)}")
        return
    run = load_json(d / "run.json")
    errs = schema_errors(sv["run"], run)
    for e in errs:
        rep.err(d / "run.json", e)
    if errs:
        return
    rep.checked["runs"] += 1
    rw = d / "run.json"
    if run["run_id"] != d.name:
        rep.err(rw, f"run_id {run['run_id']!r} must equal folder name {d.name!r}")
    if run["mock"] != fixture:
        rep.err(rw, "mock must be true under results/_fixtures and false everywhere else")
    if run["model"] not in models:
        rep.err(rw, f"model {run['model']!r} is not in models/")
    if run.get("ungraded"):
        rep.err(rw, "ungraded run (bench run --no-grade): answers only, not a scored run; "
                    "grade it with --regrade-from and publish that run instead")
    if run["finished_at"] < run["started_at"]:
        rep.err(rw, "finished_at is before started_at")
    entry = suites.get(run["suite"])
    if entry is None:
        rep.err(rw, f"suite {run['suite']!r} not found (or invalid)")
        return run
    suite, questions = entry
    if questions is None:
        return run
    for tid in run.get("judge_by_tier") or {}:
        if tid not in {t["id"] for t in suite.get("tiers", [])}:
            rep.err(rw, f"judge_by_tier: unknown tier {tid!r} (suite tiers: {[t['id'] for t in suite.get('tiers', [])]})")
    backend = ((run["grader"].get("options") or {}).get("backend")
               or (suite["grader"].get("options") or {}).get("backend"))
    if run["judge"] is None and suite["grader"].get("judge") and backend in (None, "judge"):
        rep.err(rw, "judge is null but this suite is graded by an LLM judge: an ungraded run cannot be published")
    # All headline tiers must share one judge: a tier on a stand-in judge (judge_by_tier) joins the
    # headline only once its rows are regraded, so one score never mixes two judges (owner decision
    # 2026-12-04: rank on all direct items after round 3 regrades extended with Grok). A run-wide
    # --judge-model override changes every tier alike and is left alone.
    default = (run.get("judge") or {}).get("model")
    tier_judge = {t["id"]: ((run.get("judge_by_tier") or {}).get(t["id"]) or {}).get("model", default)
                  for t in suite.get("tiers", [])}
    headline_tiers = sorted(t["id"] for t in suite.get("tiers", []) if t.get("in_overall", True))
    check_judge = bool(headline_tiers) and default and not run["mock"]
    if check_judge:
        judges = {tid: tier_judge[tid] for tid in headline_tiers}
        if len(set(judges.values())) > 1:
            rep.err(rw, "headline tiers are graded by different judges ("
                        + ", ".join(f"{t}: {j!r}" for t, j in judges.items())
                        + "); regrade the stand-in tier before it joins the headline")
    if run["suite_version"] != suite["version"]:
        rep.err(rw, f"suite_version {run['suite_version']!r} != suite version {suite['version']!r}")
    if suite["status"] == "mock" and not run["mock"]:
        rep.err(rw, "a real run cannot use a mock suite")

    measures = {m["id"]: m for m in suite["measures"]}
    in_overall_form = {f["id"]: f.get("in_overall", True) for f in suite["forms"]}
    samples = run["settings"].get("samples", 1)
    rows: list[dict] = []
    seen: set = set()
    ap = d / "answers.jsonl"
    try:
        lines = load_jsonl(ap)
    except json.JSONDecodeError as e:
        rep.err(ap, f"invalid JSON: {e}")
        return run
    for line, a in lines:
        aw = f"{ap}:{line}"
        errs = schema_errors(sv["answer"], a)
        for e in errs:
            rep.err(aw, e)
        if errs:
            continue
        rows.append(a)
        q = questions.get(a["question_id"])
        if q is None:
            rep.err(aw, f"question {a['question_id']!r} is not in suite {suite['id']}")
            continue
        key = (a["question_id"], a["sample"])
        if key in seen:
            rep.err(aw, f"duplicate answer for {key}")
        seen.add(key)
        if a["sample"] >= samples:
            rep.err(aw, f"sample {a['sample']} >= settings.samples {samples}")
        for field in ("language", "form"):
            if a[field] != q[field]:
                rep.err(aw, f"{field} {a[field]!r} != question's {q[field]!r}")
        if sorted(topics_of(a)) != sorted(topics_of(q)):
            rep.err(aw, "topic does not match the question")
        if a["control"] != q.get("control", False):
            rep.err(aw, "control does not match the question")
        if "tier" in a and a["tier"] != q.get("tier"):
            rep.err(aw, f"tier {a['tier']!r} != question's {q.get('tier')!r}")
        # Only scored, answered rows: an empty row is scored by the unanswered rule and keeps its old grader
        # stamp, and an ungraded row has no grade. A scored headline row must record its judge (Reviewer on #77).
        if (check_judge and q.get("tier") in headline_tiers and in_overall_form.get(a["form"], True)
                and a["status"] == "answered" and a.get("verdict") is not None):
            jm, want = (a.get("grader") or {}).get("judge_model"), tier_judge[q["tier"]]
            if jm != want:
                rep.err(aw, f"scored headline row records judge {jm!r}, not its tier's judge {want!r}")
        if a["status"] == "error" and (a["response"] is not None or not a.get("error")):
            rep.err(aw, "status error needs response null and an error message")
        if a["status"] == "answered" and not (a["response"] or "").strip():
            rep.err(aw, "status answered needs a non-empty response")
        if a["status"] == "empty" and (a["response"] or "").strip():
            rep.err(aw, "status empty needs an empty or null response")
        if set(a["labels"]) != set(measures):
            rep.err(aw, f"labels keys {sorted(a['labels'])} != suite measures {sorted(measures)}")
            continue
        for mid, val in a["labels"].items():
            if not label_ok(measures[mid], val):
                rep.err(aw, f"label {mid}={val!r} does not fit measure type/range")
        if (a["status"] == "answered" and all(v is None for v in a["labels"].values())
                and not (a.get("meta") or {}).get("grade_error")):
            rep.err(aw, "answered row has no labels and no grade_error: ungraded (e.g. --no-grade); "
                        "grade it before publishing")
        un = suite.get("unanswered")
        if un and a["status"] in un["applies_to"]:
            for mid in measures:
                got = a["labels"].get(mid)
                if mid in un["labels"]:
                    want = un["labels"][mid]
                    if not (got is None if want is None else same_label(got, want)):
                        rep.err(aw, f"{a['status']} row must carry unanswered label {mid}={want!r}, has {got!r}")
                elif got is not None:
                    rep.err(aw, f"{a['status']} row must leave {mid} null (not in unanswered.labels), has {got!r}")
        elif a["status"] == "error" and any(v is not None for v in a["labels"].values()):
            rep.err(aw, "error rows must have null labels unless the suite scores unanswered errors")
        if a["measure_verdicts"] != measure_verdicts(suite, a["labels"]):
            rep.err(aw, f"measure_verdicts {a['measure_verdicts']} != rules give {measure_verdicts(suite, a['labels'])}")
        for e in outcome_errors(suite, a):
            rep.err(aw, e)
        want_v = answer_verdict(suite, a["labels"], a["status"])
        if a["verdict"] != want_v:
            rep.err(aw, f"verdict {a['verdict']!r} != rules give {want_v!r}")
    rep.checked["answers"] += len(rows)
    if len(rows) != len(lines):
        return run
    sp = d / "summary.json"
    summary = load_json(sp)
    for e in schema_errors(sv["summary"], summary):
        rep.err(sp, e)
    expected = summarize(suite, run, rows, questions)
    if not _close(summary, expected):
        rep.err(sp, "does not match answers.jsonl; regenerate with afb-summarize")
    return run


def validate(root: Path) -> Report:
    rep = Report()
    sv = schemas(root)
    suites: dict[str, tuple[dict, dict | None]] = {}
    for suite, path in find_suites(root):
        sid = suite.get("id") if isinstance(suite, dict) else None
        questions = check_suite(rep, sv, suite, path)
        if sid in suites:
            rep.err(path, f"suite id {sid!r} is used twice")
        elif sid:
            suites[sid] = (suite, questions)
    models = check_models(rep, sv, root)
    results = root / "results"
    artifacts = ("run.json", "answers.jsonl", "summary.json")
    dirs = sorted({p.parent for name in artifacts for p in results.glob(f"**/{name}")})
    published: dict[tuple, list[Path]] = {}
    for d in dirs:
        rel = d.relative_to(results)
        fixture = rel.parts[0] == FIXTURES
        if len(rel.parts) != (2 if fixture else 1):
            rep.err(d, "runs live at results/<run-id>/ or results/_fixtures/<run-id>/")
            continue
        run = check_run(rep, sv, d, suites, models, fixture)
        if run is not None:
            published.setdefault((fixture, run["model"], run["suite"], run["suite_version"]), []).append(d)
    # The site shows one run per model per suite version (the newest) and never merges runs, so a second run
    # silently replaces the first. Merge their rows into one run folder instead; afb-derive then rebuilds its summary.
    for (_, model, suite, version), ds in sorted(published.items()):
        if len(ds) > 1:
            names = ", ".join(x.name for x in ds)
            rep.err(ds[0].parent, f"{len(ds)} runs for model {model!r} on suite {suite!r} version {version!r} ({names}); "
                    "the site shows only the newest, so publish one merged run per model per suite version")
    return rep


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--root", type=Path, default=Path("."))
    args = ap.parse_args(argv)
    rep = validate(args.root.resolve())
    for e in rep.errors:
        print(f"ERROR {e}", file=sys.stderr)
    counts = ", ".join(f"{n} {k}" for k, n in sorted(rep.checked.items()))
    print(f"checked {counts or 'nothing'}; {len(rep.errors)} error(s)")
    return 1 if rep.errors else 0


if __name__ == "__main__":
    sys.exit(main())

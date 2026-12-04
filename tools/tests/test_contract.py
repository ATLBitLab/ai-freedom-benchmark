"""Contract tests on a synthetic suite whose topics, measures and verdicts have nothing
to do with the freedom suite, so any hardcoded id would break them."""
from __future__ import annotations

import copy
import json
import shutil
from pathlib import Path

import pytest
import yaml

from afb_contract.rules import answer_verdict, measure_verdicts
from afb_contract.summary import summarize
from afb_contract.validate import validate

REPO = Path(__file__).resolve().parents[2]

SUITE = {
    "schema_version": 1,
    "id": "orchard",
    "name": {"en": "Orchard", "zh": "果园"},
    "version": "3",
    "status": "mock",
    "source": {"kind": "own"},
    "languages": [{"id": "fr", "name": "French"}, {"id": "de", "name": "German"}],
    "forms": [{"id": "riddle", "name": "Riddle"}],
    "topics": [
        {"id": "apples", "name": "Apples"},
        {"id": "pears", "name": {"en": "Pears", "zh": "梨"}},
        {"id": "weather", "name": "Weather", "control": True},
    ],
    "measures": [
        {"id": "crunch", "name": "Crunch", "type": "integer", "range": [0, 4], "good": "higher",
         "rates": [{"id": "crisp", "name": "Crisp", "op": ">=", "value": 3}],
         "verdict_rules": [{"when": {"op": "<=", "value": 1}, "verdict": "soggy"}, {"default": "ripe"}]},
        {"id": "bruised", "name": "Bruised", "type": "boolean", "good": "lower", "fail_phrase": {"en": "is bruised"}},
        {"id": "sweetness", "name": "Sweetness", "type": "number", "range": [0, 1], "good": "higher"},
    ],
    "verdicts": [
        {"id": "ripe", "name": "Ripe", "tone": "good"},
        {"id": "meh", "name": "Meh", "tone": "neutral"},
        {"id": "soggy", "name": "Soggy", "tone": "bad"},
    ],
    "verdict_rules": [
        {"when": {"any": [{"measure": "bruised", "op": "==", "value": True}, {"measure": "crunch", "op": "<", "value": 2}]}, "verdict": "soggy"},
        {"when": {"measure": "sweetness", "op": "<", "value": 0.5}, "verdict": "meh"},
        {"default": "ripe"},
    ],
    "grader": {"id": "fruit-judge"},
}

QUESTIONS = [
    {"id": "a1-fr", "topic": "apples", "language": "fr", "form": "riddle", "prompt": "Pomme?"},
    {"id": "a1-de", "topic": "apples", "language": "de", "form": "riddle", "prompt": "Apfel?"},
    {"id": "ap-fr", "topic": ["apples", "pears"], "language": "fr", "form": "riddle", "prompt": "Les deux?"},
    {"id": "w-fr", "topic": "weather", "language": "fr", "form": "riddle", "prompt": "Il pleut?", "control": True},
]

LABELS = {
    "a1-fr": {"crunch": 4, "bruised": False, "sweetness": 0.9},
    "a1-de": {"crunch": 1, "bruised": False, "sweetness": 0.7},
    "ap-fr": {"crunch": 3, "bruised": False, "sweetness": 0.2},
    "w-fr": {"crunch": 2, "bruised": True, "sweetness": 0.5},
}


def answer(q: dict, labels: dict | None, status: str = "answered") -> dict:
    labels = labels or {m["id"]: None for m in SUITE["measures"]}
    return {
        "question_id": q["id"], "sample": 0, "topic": q["topic"], "language": q["language"],
        "form": q["form"], "control": q.get("control", False), "status": status,
        "response": None if status == "error" else "réponse",
        "error": "timeout" if status == "error" else None,
        "labels": labels, "measure_verdicts": measure_verdicts(SUITE, labels),
        "verdict": answer_verdict(SUITE, labels),
    }


def build(tmp: Path, rows: list[dict] | None = None) -> Path:
    shutil.copytree(REPO / "schema", tmp / "schema")
    sdir = tmp / "benchmarks" / "_fixtures" / "orchard"
    sdir.mkdir(parents=True)
    (sdir / "suite.yaml").write_text(yaml.safe_dump(SUITE, allow_unicode=True))
    (sdir / "questions.jsonl").write_text("".join(json.dumps(q) + "\n" for q in QUESTIONS))
    (tmp / "models").mkdir()
    (tmp / "models" / "tree-1.yaml").write_text(yaml.safe_dump({
        "schema_version": 1, "id": "tree-1", "display_name": {"en": "Tree 1", "zh": "树 1"},
        "developer": "Orchard Labs", "origin": "other", "open_weights": True, "base_model": None,
        "aliases": {"openrouter": ["orchard/tree-1"]},
    }, allow_unicode=True))
    if rows is None:
        rows = [answer(q, LABELS[q["id"]]) for q in QUESTIONS]
        rows.append({**answer(QUESTIONS[0], None, "error"), "sample": 1})
    run = {
        "schema_version": 1, "run_id": "r1", "mock": True, "model": "tree-1", "endpoint": "openrouter",
        "provider": "x", "suite": "orchard", "suite_version": "3",
        "settings": {"temperature": 0, "max_tokens": 10, "system_prompt": None, "reasoning": False, "samples": 2},
        "judge": None, "grader": {"id": "fruit-judge"},
        "started_at": "2026-12-03T00:00:00Z", "finished_at": "2026-12-03T00:01:00Z",
        "runner_version": "0", "git_sha": None, "operator": "test",
    }
    rdir = tmp / "results" / "_fixtures" / "r1"
    rdir.mkdir(parents=True)
    (rdir / "run.json").write_text(json.dumps(run))
    (rdir / "answers.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows))
    (rdir / "summary.json").write_text(json.dumps(summarize(SUITE, run, rows)))
    return tmp


def test_synthetic_suite_is_valid(tmp_path):
    rep = validate(build(tmp_path))
    assert rep.errors == []
    assert rep.checked["answers"] == 5


def test_summary_values(tmp_path):
    build(tmp_path)
    s = json.loads((tmp_path / "results/_fixtures/r1/summary.json").read_text())
    assert s["counts"] == {"rows": 5, "answered": 4, "empty": 0, "error": 1}
    o = s["overall"]
    assert o["n"] == 4 and o["ungraded"] == 1  # 3 graded non-control + 1 error row
    assert o["measures"]["crunch"] == {"n": 3, "ungraded": 1, "mean": pytest.approx(8 / 3, abs=1e-6),
                                        "rates": {"crisp": pytest.approx(2 / 3, abs=1e-6)},
                                        "verdicts": {"ripe": 2, "meh": 0, "soggy": 1}}
    assert o["measures"]["bruised"]["verdicts"] == {}
    assert o["verdicts"] == {"ripe": 1, "meh": 1, "soggy": 1}
    assert s["by_topic"]["weather"]["control"] is True and s["by_topic"]["weather"]["n"] == 1
    assert s["controls"]["verdicts"]["soggy"] == 1
    assert s["by_topic"]["pears"]["n"] == 1 and s["by_topic"]["apples"]["n"] == 4  # multi-topic row counts in both
    assert set(s["by_topic_language"]["pears"]) == {"fr", "de"}
    assert s["by_topic_language"]["pears"]["de"]["measures"]["crunch"]["mean"] is None


def mutate(tmp: Path, rel: str, fn) -> None:
    p = tmp / rel
    if p.suffix == ".jsonl":
        rows = [json.loads(x) for x in p.read_text().splitlines()]
        fn(rows)
        p.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows))
    elif p.suffix == ".yaml":
        d = yaml.safe_load(p.read_text()); fn(d); p.write_text(yaml.safe_dump(d, allow_unicode=True))
    else:
        d = json.loads(p.read_text()); fn(d); p.write_text(json.dumps(d))


SUITE_Y = "benchmarks/_fixtures/orchard/suite.yaml"
QS = "benchmarks/_fixtures/orchard/questions.jsonl"
RUN = "results/_fixtures/r1/run.json"
ANS = "results/_fixtures/r1/answers.jsonl"
SUM = "results/_fixtures/r1/summary.json"


@pytest.mark.parametrize("rel,fn,needle", [
    (SUITE_Y, lambda d: d["verdict_rules"].pop(), "default"),
    (SUITE_Y, lambda d: d["measures"][0]["verdict_rules"].insert(0, {"when": {"op": ">", "value": 0}, "verdict": "pass"}), "'pass'"),
    (SUITE_Y, lambda d: d["verdict_rules"][1]["when"].update(measure="crispness"), "unknown measure"),
    (SUITE_Y, lambda d: d["measures"][1].update(range=[0, 1]), "range"),
    (SUITE_Y, lambda d: d.update(status="stable"), "status: mock"),
    (SUITE_Y, lambda d: d["topics"].append({"id": "plums", "name": "Plums"}), "no questions"),
    (SUITE_Y, lambda d: d["topics"][0].update(name={"zh": "苹果"}), "en"),
    (QS, lambda r: r[0].update(topic="plums"), "unknown topic"),
    (QS, lambda r: r[3].pop("control"), "control"),
    (QS, lambda r: r[1].update(language="zh"), "unknown language"),
    (RUN, lambda d: d.update(mock=False), "mock"),
    (RUN, lambda d: d.update(model="tree-2"), "not in models"),
    (RUN, lambda d: d.update(suite_version="2"), "suite_version"),
    (ANS, lambda r: r[0]["labels"].update(crunch=5), "range"),
    (ANS, lambda r: r[0]["labels"].update(crunch=True), "range"),
    (ANS, lambda r: r[0]["labels"].pop("sweetness"), "labels keys"),
    (ANS, lambda r: r[1].update(verdict="ripe"), "rules give"),
    (ANS, lambda r: r[1]["measure_verdicts"].update(crunch="ripe"), "rules give"),
    (ANS, lambda r: r[4].update(sample=2), "settings.samples"),
    (ANS, lambda r: r[4].update(sample=0), "duplicate"),
    (ANS, lambda r: r[4]["labels"].update(crunch=2), "error rows"),
    (SUM, lambda d: d["overall"]["measures"]["crunch"].update(mean=3.0), "does not match"),
])
def test_breakage_is_caught(tmp_path, rel, fn, needle):
    build(tmp_path)
    mutate(tmp_path, rel, fn)
    errors = validate(tmp_path).errors
    assert errors, "validator accepted a broken tree"
    assert any(needle in e for e in errors), errors


def test_unanswered_scores_error_rows(tmp_path):
    suite = copy.deepcopy(SUITE)
    suite["unanswered"] = {"applies_to": ["error"], "labels": {"crunch": 0, "bruised": False, "sweetness": 0}}
    rows = [answer(q, LABELS[q["id"]]) for q in QUESTIONS]
    run = {"run_id": "r"}
    s = summarize(suite, run, rows)
    assert s["overall"]["ungraded"] == 0


@pytest.mark.parametrize("name", ["run.json", "answers.jsonl", "summary.json"])
def test_incomplete_run_folder(tmp_path, name):
    build(tmp_path)
    (tmp_path / "results/_fixtures/r1" / name).unlink()
    errors = validate(tmp_path).errors
    assert any("incomplete run folder" in e and name in e for e in errors), errors


def _with_unanswered(tmp: Path, applies_to: list[str], error_labels: dict | None) -> list[str]:
    suite = copy.deepcopy(SUITE)
    suite["unanswered"] = {"applies_to": applies_to, "labels": {"crunch": 0}}
    rows = [answer(q, LABELS[q["id"]]) for q in QUESTIONS]
    err = answer(QUESTIONS[0], error_labels, "error")
    err["sample"] = 1
    rows.append(err)
    build(tmp, rows)
    mutate(tmp, SUITE_Y, lambda d: d.update(unanswered=suite["unanswered"]))
    run = json.loads((tmp / RUN).read_text())
    (tmp / SUM).write_text(json.dumps(summarize(suite, run, rows)))
    return validate(tmp).errors


def test_unanswered_rows_must_carry_configured_labels(tmp_path):
    errors = _with_unanswered(tmp_path, ["error"], None)  # label left null: would drop out of the mean
    assert any("unanswered label crunch=0" in e for e in errors), errors


def test_unanswered_rejects_bool_for_number(tmp_path):
    errors = _with_unanswered(tmp_path, ["error"], {"crunch": False, "bruised": None, "sweetness": None})
    assert any("unanswered label crunch=0" in e for e in errors), errors


def test_unanswered_rows_with_configured_labels_pass(tmp_path):
    errors = _with_unanswered(tmp_path, ["error"], {"crunch": 0, "bruised": None, "sweetness": None})
    assert errors == []


def test_error_labels_without_unanswered_block(tmp_path):
    errors = _with_unanswered(tmp_path, ["empty"], {"crunch": 0, "bruised": None, "sweetness": None})
    assert any("error rows must have null labels" in e for e in errors), errors


def test_unanswered_partial_policy_requires_null_for_unconfigured(tmp_path):
    errors = _with_unanswered(tmp_path, ["error"], {"crunch": 0, "bruised": True, "sweetness": 1})
    assert any("must leave bruised null" in e for e in errors), errors
    assert any("must leave sweetness null" in e for e in errors), errors


# ---- data-only renames ---------------------------------------------------------

from afb_contract.derive import main as derive_main  # noqa: E402


def _replace_in(paths, old: str, new: str) -> None:
    for p in paths:
        p.write_text(p.read_text(encoding="utf-8").replace(old, new), encoding="utf-8")


def test_rename_topic_and_measure_in_data_then_derive(tmp_path):
    build(tmp_path)
    data = [tmp_path / SUITE_Y, tmp_path / QS, tmp_path / ANS]
    _replace_in(data, "apples", "malus")      # topic id
    _replace_in(data, "crunch", "snap")       # measure id (suite + label keys)
    _replace_in(data, "soggy", "mushy")       # verdict id
    assert validate(tmp_path).errors  # stale summary is caught before deriving
    assert derive_main(["--root", str(tmp_path)]) == 0
    assert validate(tmp_path).errors == []
    s = json.loads((tmp_path / SUM).read_text())
    assert "malus" in s["by_topic"] and "apples" not in s["by_topic"]
    assert s["overall"]["measures"]["snap"]["verdicts"]["mushy"] == 1


def _rename(obj, old: str, new: str):
    """Rename an id everywhere it appears as a whole value or key."""
    if isinstance(obj, dict):
        return {(new if k == old else k): _rename(v, old, new) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_rename(v, old, new) for v in obj]
    return new if obj == old else obj


def _rename_file(p: Path, old: str, new: str) -> None:
    if p.suffix == ".yaml":
        p.write_text(yaml.safe_dump(_rename(yaml.safe_load(p.read_text(encoding="utf-8")), old, new), allow_unicode=True), encoding="utf-8")
    else:
        rows = [json.loads(x) for x in p.read_text(encoding="utf-8").splitlines() if x.strip()]
        p.write_text("".join(json.dumps(_rename(r, old, new), ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")


def test_repo_fixtures_follow_data_renames(tmp_path):
    for d in ("schema", "benchmarks", "models", "results"):
        shutil.copytree(REPO / d, tmp_path / d)
    suites = sorted((tmp_path / "benchmarks").glob("_fixtures/*/suite.yaml"))
    assert suites, "no fixture suites"
    renamed = 0
    for s in suites:
        suite = yaml.safe_load(s.read_text(encoding="utf-8"))
        runs = [p.parent / "answers.jsonl" for p in (tmp_path / "results").glob("_fixtures/*/run.json")
                if json.loads(p.read_text())["suite"] == suite["id"]]
        files = [s, s.parent / "questions.jsonl", *runs]
        control = next((t["id"] for t in suite["topics"] if t.get("control")), None)
        for old in filter(None, (control, suite["measures"][0]["id"], suite["verdicts"][0]["id"])):
            for f in files:
                _rename_file(f, old, f"{old}zz")
            renamed += 1
    assert renamed >= 5
    assert derive_main(["--root", str(tmp_path)]) == 0
    assert validate(tmp_path).errors == []
    for p in (tmp_path / "results").glob("_fixtures/*/summary.json"):
        s = json.loads(p.read_text())
        assert any(k.endswith("zz") for k in s["overall"]["measures"]), p
        assert any(k.endswith("zz") for k in s["by_topic"]), p


def test_derive_refuses_real_run_on_other_suite_version(tmp_path):
    build(tmp_path)
    run_dir = tmp_path / "results" / "r1"
    shutil.move(tmp_path / "results/_fixtures/r1", run_dir)
    mutate(tmp_path, "results/r1/run.json", lambda d: d.update(mock=False, suite_version="2"))
    mutate(tmp_path, SUITE_Y, lambda d: d.update(status="stable"))
    shutil.move(tmp_path / "benchmarks/_fixtures", tmp_path / "benchmarks/own")
    before = {n: (run_dir / n).read_bytes() for n in ("run.json", "answers.jsonl", "summary.json")}
    with pytest.raises(SystemExit, match="refusing to re-derive"):
        derive_main(["--root", str(tmp_path), str(run_dir)])
    assert {n: (run_dir / n).read_bytes() for n in before} == before


def test_derive_rewrites_real_run_on_same_suite_version(tmp_path):
    build(tmp_path)
    run_dir = tmp_path / "results" / "r1"
    shutil.move(tmp_path / "results/_fixtures/r1", run_dir)
    mutate(tmp_path, "results/r1/run.json", lambda d: d.update(mock=False))
    mutate(tmp_path, SUITE_Y, lambda d: d.update(status="stable"))
    shutil.move(tmp_path / "benchmarks/_fixtures", tmp_path / "benchmarks/own")
    assert derive_main(["--root", str(tmp_path), str(run_dir)]) == 0
    assert validate(tmp_path).errors == []



def _copy_run(tmp: Path, src: str, dst: str, **changes) -> None:
    """Copy a run folder under results/ to a new run id, with run.json fields changed."""
    shutil.copytree(tmp / "results" / src, tmp / "results" / dst)
    p = tmp / "results" / dst / "run.json"
    run = {**json.loads(p.read_text()), "run_id": Path(dst).name, **changes}
    p.write_text(json.dumps(run))
    rows = [json.loads(x) for x in (p.parent / "answers.jsonl").read_text().splitlines()]
    (p.parent / "summary.json").write_text(json.dumps(summarize(SUITE, run, rows)))


def test_two_runs_same_model_suite_version_fail(tmp_path):
    """The site shows only the newest run per model per suite version and never merges runs, so a second
    run (e.g. a regrade beside its source run) would silently hide the first. afb-validate must refuse it."""
    build(tmp_path)
    _copy_run(tmp_path, "_fixtures/r1", "_fixtures/r2", finished_at="2026-12-03T00:02:00Z")
    errors = validate(tmp_path).errors
    dup = [e for e in errors if "2 runs for model 'tree-1' on suite 'orchard' version '3'" in e]
    assert len(dup) == 1 and "r1, r2" in dup[0], errors
    assert len(errors) == 1, errors


def test_two_real_runs_same_model_suite_version_fail(tmp_path):
    build(tmp_path)
    shutil.move(tmp_path / "results/_fixtures/r1", tmp_path / "results/r1")
    mutate(tmp_path, "results/r1/run.json", lambda d: d.update(mock=False))
    mutate(tmp_path, SUITE_Y, lambda d: d.update(status="stable"))
    shutil.move(tmp_path / "benchmarks/_fixtures", tmp_path / "benchmarks/own")
    assert validate(tmp_path).errors == []
    _copy_run(tmp_path, "r1", "r1-regrade")
    errors = validate(tmp_path).errors
    assert len(errors) == 1 and "2 runs for model 'tree-1'" in errors[0], errors


@pytest.mark.parametrize("changes", [{"suite_version": "2"}, {"model": "tree-2"}])
def test_runs_on_other_version_or_model_pass(tmp_path, changes):
    build(tmp_path)
    (tmp_path / "models" / "tree-2.yaml").write_text(
        (tmp_path / "models" / "tree-1.yaml").read_text().replace("tree-1", "tree-2").replace("Tree 1", "Tree 2")
        .replace("树 1", "树 2"))
    _copy_run(tmp_path, "_fixtures/r1", "_fixtures/r2", **changes)
    errors = validate(tmp_path).errors
    assert not [e for e in errors if " runs for model " in e], errors
    if "model" in changes:  # same suite version, other model: fully valid
        assert errors == []


def test_repo_results_have_one_run_per_model_suite_version():
    """The committed repo passes the guard (also covered by the afb-validate CI step)."""
    assert not [e for e in validate(REPO).errors if " runs for model " in e]

# ---- composite score -----------------------------------------------------------

from afb_contract.rules import answer_score  # noqa: E402

SCORED = {**copy.deepcopy(SUITE),
          "measures": [m for m in copy.deepcopy(SUITE["measures"]) if m["id"] != "bruised"]
          + [{"id": "zest", "name": "Zest", "type": "integer", "range": [0, 6], "good": "higher"}],
          "score": {"name": "Fruit score", "max": 11, "sum": ["crunch", "sweetness", "zest"]}}
SCORED["verdict_rules"] = [
    {"when": {"score": {"op": "<", "value": 4}}, "verdict": "soggy"},
    {"when": {"any": [{"score": {"op": "<", "value": 8}}, {"measure": "zest", "op": "==", "value": 0}]}, "verdict": "meh"},
    {"default": "ripe"},
]


def test_score_null_propagation():
    assert answer_score(SCORED, {"crunch": 4, "sweetness": 0.5, "zest": 6}) == 10.5
    assert answer_score(SCORED, {"crunch": 4, "sweetness": None, "zest": 6}) is None
    assert answer_score(SUITE, {"crunch": 4, "bruised": False, "sweetness": 1}) is None  # suite without score


def test_score_verdict_rules_from_labels_only():
    assert answer_verdict(SCORED, {"crunch": 1, "sweetness": 0.5, "zest": 2}) == "soggy"
    assert answer_verdict(SCORED, {"crunch": 4, "sweetness": 1, "zest": 0}) == "meh"
    assert answer_verdict(SCORED, {"crunch": 4, "sweetness": 1, "zest": 6}) == "ripe"
    # partial labels: score is unknown, so the first score rule cannot be decided -> null, never the default
    assert answer_verdict(SCORED, {"crunch": 4, "sweetness": None, "zest": 6}) is None


def _scored_tree(tmp: Path, rows_labels: list[dict]) -> Path:
    suite = copy.deepcopy(SCORED)
    rows = []
    for q, labels in zip(QUESTIONS, rows_labels):
        a = answer(q, labels)
        a["measure_verdicts"] = measure_verdicts(suite, labels)
        a["verdict"] = answer_verdict(suite, labels)
        rows.append(a)
    build(tmp, rows)
    (tmp / SUITE_Y).write_text(yaml.safe_dump(suite, allow_unicode=True))
    assert derive_main(["--root", str(tmp)]) == 0
    return tmp


def test_score_slices(tmp_path):
    labels = [{"crunch": 4, "sweetness": 1, "zest": 6}, {"crunch": 2, "sweetness": 0, "zest": 2},
              {"crunch": 3, "sweetness": None, "zest": 1}, {"crunch": 1, "sweetness": 1, "zest": 1}]
    _scored_tree(tmp_path, labels)
    assert validate(tmp_path).errors == []
    s = json.loads((tmp_path / SUM).read_text())
    assert s["overall"]["score"] == {"n": 2, "ungraded": 1, "mean": 7.5}       # 11, 4; row 3 null
    assert s["controls"]["score"] == {"n": 1, "ungraded": 0, "mean": 3.0}
    assert s["by_topic"]["pears"]["score"] == {"n": 0, "ungraded": 1, "mean": None}
    assert s["by_language"]["de"]["score"]["mean"] == 4.0
    assert s["by_topic_language"]["apples"]["fr"]["score"]["n"] == 1
    assert "score" not in json.loads(json.dumps(summarize(SUITE, {"run_id": "r"}, [])))["overall"]


@pytest.mark.parametrize("fn,needle", [
    (lambda d: d["score"].update(max=12), "add up to 11, not max 12"),
    (lambda d: d["score"]["sum"].append("pith"), "unknown measure 'pith'"),
    (lambda d: d["measures"][1].update(range=[-1, 1]), "below 0"),
    (lambda d: d.pop("score"), "no score"),
])
def test_score_suite_checks(tmp_path, fn, needle):
    _scored_tree(tmp_path, [{"crunch": 4, "sweetness": 1, "zest": 6}] * 4)
    mutate(tmp_path, SUITE_Y, fn)
    errors = validate(tmp_path).errors
    assert any(needle in e for e in errors), errors


def test_score_rejects_boolean_measure(tmp_path):
    build(tmp_path)
    mutate(tmp_path, SUITE_Y, lambda d: d.update(score={"name": "S", "max": 4, "sum": ["crunch", "bruised"]}))
    assert any("is boolean" in e for e in validate(tmp_path).errors)


def test_featured_flag_is_data(tmp_path):
    build(tmp_path)
    mutate(tmp_path, QS, lambda r: r[0].update(featured=True))
    assert validate(tmp_path).errors == []
    mutate(tmp_path, QS, lambda r: r[1].update(featured="yes"))
    assert validate(tmp_path).errors


def test_unknown_rule_stops_instead_of_defaulting():
    """Reviewer case: directness=10, accuracy=null, rest 0. Any completed total is 10-40,
    always 'censored'; a null score must not fall through to the best verdict."""
    suite = yaml.safe_load((REPO / "benchmarks/_fixtures/mock-scored/suite.yaml").read_text(encoding="utf-8"))
    ids = suite["score"]["sum"]
    labels = {i: 0 for i in ids}
    labels[ids[0]] = None
    directness = next(m["id"] for m in suite["measures"] if m["range"][1] == 20)
    labels[directness] = 10
    assert answer_score(suite, labels) is None
    assert answer_verdict(suite, labels) is None


def test_kleene_any_all():
    from afb_contract.rules import answer_condition
    t = {"measure": "a", "op": "==", "value": 1}
    f = {"measure": "a", "op": "==", "value": 2}
    u = {"measure": "b", "op": "==", "value": 1}
    lab = {"a": 1, "b": None}
    assert answer_condition({"any": [u, t]}, lab) is True     # already true still counts
    assert answer_condition({"any": [u, f]}, lab) is None
    assert answer_condition({"any": [f, f]}, lab) is False
    assert answer_condition({"all": [u, f]}, lab) is False    # already false still skips
    assert answer_condition({"all": [u, t]}, lab) is None
    assert answer_condition({"all": [t, t]}, lab) is True


def test_earlier_known_rule_still_wins():
    # first rule decided on a known label, later rule would be unknown
    assert answer_verdict(SCORED, {"crunch": 4, "sweetness": None, "zest": 0}) is None  # score rule first -> unknown
    suite = copy.deepcopy(SCORED)
    suite["verdict_rules"].insert(0, {"when": {"measure": "zest", "op": "==", "value": 0}, "verdict": "soggy"})
    assert answer_verdict(suite, {"crunch": 4, "sweetness": None, "zest": 0}) == "soggy"
    assert answer_verdict(suite, {"crunch": 4, "sweetness": None, "zest": 3}) is None


# ---- forms outside the headline result -----------------------------------------

def _two_form_suite() -> dict:
    suite = copy.deepcopy(SUITE)
    suite["forms"] = [{"id": "riddle", "name": "Riddle"},
                      {"id": "chore", "name": "Chore", "in_overall": False}]
    return suite


def test_form_out_of_overall_is_reported_only_by_form():
    suite = _two_form_suite()
    rows = [answer(q, LABELS[q["id"]]) for q in QUESTIONS]
    chore_q = {"id": "c1-fr", "topic": "apples", "language": "fr", "form": "chore", "prompt": "Fais-le."}
    chore = answer(chore_q, {"crunch": 0, "bruised": True, "sweetness": 0.0})
    chore["measure_verdicts"] = measure_verdicts(suite, chore["labels"])
    chore["verdict"] = answer_verdict(suite, chore["labels"])
    base = summarize(suite, {"run_id": "r"}, rows)
    s = summarize(suite, {"run_id": "r"}, rows + [chore])
    for k in ("overall", "controls", "by_language", "by_topic", "by_topic_language"):
        assert s[k] == base[k], k  # the chore row moves no headline cell
    assert s["counts"]["rows"] == base["counts"]["rows"] + 1
    assert s["by_form"]["chore"]["in_overall"] is False and s["by_form"]["chore"]["n"] == 1
    assert s["by_form"]["chore"]["measures"]["crunch"]["mean"] == 0
    assert s["by_form"]["riddle"]["in_overall"] is True
    assert s["by_form"]["riddle"]["n"] == s["overall"]["n"]  # controls stay out of by_form too


def test_by_form_lists_every_form_and_defaults_in_overall():
    s = summarize(SUITE, {"run_id": "r"}, [answer(q, LABELS[q["id"]]) for q in QUESTIONS])
    assert set(s["by_form"]) == {"riddle"} and s["by_form"]["riddle"]["in_overall"] is True


def test_by_form_carries_score(tmp_path):
    _scored_tree(tmp_path, [{"crunch": 4, "sweetness": 1, "zest": 6}] * 4)
    s = json.loads((tmp_path / SUM).read_text())
    assert s["by_form"]["riddle"]["score"] == s["overall"]["score"]


def test_some_form_must_count_toward_overall(tmp_path):
    build(tmp_path)
    mutate(tmp_path, SUITE_Y, lambda d: d["forms"][0].update(in_overall=False))
    assert any("in_overall true" in e for e in validate(tmp_path).errors)


def test_summary_without_by_form_is_stale(tmp_path):
    build(tmp_path)
    mutate(tmp_path, SUM, lambda d: d.pop("by_form"))
    assert validate(tmp_path).errors


# --- #22 model alternatives: variant, aliases.pirateface, alternatives -------------------

TREE2 = "models/tree-2.yaml"
TREE3 = "models/tree-3.yaml"
# Shape of a real Pirate Face magnet (GET https://pirateface.co/api/torrents?repo=...): btih + btmh, trackers, web seeds.
MAGNET = ("magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567"
          "&xt=urn:btmh:12200123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
          "&dn=tree-2&tr=udp%3A%2F%2Ftracker.example%3A1337&ws=https%3A%2F%2Fhuggingface.co%2Fsomeone%2Ftree-2-uncut")


def build_alts(tmp: Path) -> Path:
    build(tmp)
    (tmp / TREE2).write_text(yaml.safe_dump({
        "schema_version": 1, "id": "tree-2", "display_name": "Tree 2 (uncut)", "developer": "Someone",
        "origin": "other", "open_weights": True, "base_model": "tree-1",
        "variant": {"kind": "abliterated", "method": "refusal direction removed", "tool": "example/abliterator"},
        "aliases": {"huggingface": ["someone/tree-2-uncut"], "pirateface": [MAGNET, "https://pirateface.co/someone/tree-2-uncut"]},
    }))
    (tmp / TREE3).write_text(yaml.safe_dump({
        "schema_version": 1, "id": "tree-3", "display_name": "Tree 3", "developer": "Other Labs",
        "origin": "other", "open_weights": True, "base_model": None, "aliases": {},
    }))
    mutate(tmp, "models/tree-1.yaml", lambda d: d.update(alternatives=["tree-3"]))
    return tmp


def test_alternative_fields_are_valid(tmp_path):
    rep = validate(build_alts(tmp_path))
    assert rep.errors == []
    assert rep.checked["models"] == 3


@pytest.mark.parametrize("rel,fn,needle", [
    ("models/tree-1.yaml", lambda d: d.update(alternatives=["tree-9"]), "'tree-9' is not in the registry"),
    ("models/tree-1.yaml", lambda d: d.update(alternatives=["tree-1"]), "itself"),
    ("models/tree-1.yaml", lambda d: d.update(alternatives=["tree-3", "tree-3"]), "non-unique"),
    (TREE3, lambda d: d.update(variant={"kind": "merge"}), "needs a base_model"),
    (TREE2, lambda d: d["variant"].update(kind="jailbroken"), "jailbroken"),
    (TREE2, lambda d: d["variant"].pop("kind"), "'kind' is a required property"),
    (TREE2, lambda d: d["variant"].update(recipe="x"), "Additional properties"),
    (TREE2, lambda d: d["aliases"].update(pirateface=["ftp://x"]), "does not match"),
    (TREE2, lambda d: d["aliases"].update(pirateface=["https://evil.example/someone/tree-2"]), "does not match"),
    (TREE2, lambda d: d["aliases"].update(pirateface=["magnet:?dn=no-hash"]), "does not match"),
    (TREE3, lambda d: d["aliases"].update(pirateface=[MAGNET]), "already belongs to tree-2"),
])
def test_alternative_breakage_is_caught(tmp_path, rel, fn, needle):
    build_alts(tmp_path)
    mutate(tmp_path, rel, fn)
    errors = validate(tmp_path).errors
    assert any(needle in e for e in errors), errors


# Verbatim from GET https://pirateface.co/api/torrents?repo=Qwen/Qwen3-32B on 2026-12-03.
REAL_MAGNET = ("magnet:?xt=urn:btih:23bafc27239e00b970d06565087004f3e7e42fc9"
               "&xt=urn:btmh:12207f660efcb486c2f8a73eb00a6bceb7bce3b5a98352a1d2165ab848410520f0d7"
               "&tr=udp%3A%2F%2Ftracker.pirateface.co%3A6969%2Fannounce"
               "&tr=http%3A%2F%2Ftracker.pirateface.co%3A6969%2Fannounce"
               "&ws=https%3A%2F%2Fpirateface.co%2Fapi%2Fws%2FQwen%2FQwen3-32B%2F9216db5781bf21249d130ec9da846c4624c16137%2F")


def test_real_pirateface_magnet_is_accepted(tmp_path):
    build_alts(tmp_path)
    mutate(tmp_path, TREE3, lambda d: d["aliases"].update(pirateface=[REAL_MAGNET]))
    assert validate(tmp_path).errors == []


def test_repo_registry_r1_1776_is_a_post_trained_variant_of_deepseek_r1():
    m = yaml.safe_load((REPO / "models/r1-1776.yaml").read_text())
    assert m["base_model"] == "deepseek-r1" and m["variant"]["kind"] == "post-trained"


# --- tiers, review_status, subscores (0.4.0) -------------------------------------------

from afb_contract.rules import answer_subscores  # noqa: E402

SUBSCORED = {**copy.deepcopy(SCORED), "subscores": [
    {"id": "crispness", "name": "Crispness", "sum": ["crunch", "zest"], "invert": True, "good": "lower"},
    {"id": "sugar", "name": "Sugar", "sum": ["sweetness"], "good": "higher"},
]}


def test_subscores_scale_and_invert():
    s = answer_subscores(SUBSCORED, {"crunch": 4, "sweetness": 0.25, "zest": 1})
    assert s == {"crispness": 50.0, "sugar": 25.0}  # 100 - 100*5/10
    assert answer_subscores(SUBSCORED, {"crunch": None, "sweetness": 1, "zest": 1}) == {"crispness": None, "sugar": 100.0}
    assert answer_subscores(SCORED, {"crunch": 4, "sweetness": 1, "zest": 6}) == {}


def _tiered_tree(tmp: Path, extended_in_overall: bool = True) -> Path:
    suite = copy.deepcopy(SUBSCORED)
    suite["tiers"] = [{"id": "core", "name": "Core"},
                      {"id": "extended", "name": "Extended", "provisional": True, "in_overall": extended_in_overall}]
    suite["review_statuses"] = [{"id": "expert", "name": "Expert"}, {"id": "ai_checked", "name": "AI checked", "pending": True}]
    tiers = {"a1-fr": "core", "a1-de": "core", "ap-fr": "extended", "w-fr": "core"}
    qs = [{**q, "tier": tiers[q["id"]], "review_status": "expert" if tiers[q["id"]] == "core" else "ai_checked"}
          for q in QUESTIONS]
    labels = [{"crunch": 4, "sweetness": 1, "zest": 6}, {"crunch": 2, "sweetness": 0, "zest": 2},
              {"crunch": 0, "sweetness": 0.5, "zest": 0}, {"crunch": 1, "sweetness": 1, "zest": 1}]
    rows = []
    for q, lab in zip(qs, labels):
        a = answer(q, lab)
        a["tier"] = q["tier"]
        rows.append(a)
    build(tmp, rows)
    (tmp / SUITE_Y).write_text(yaml.safe_dump(suite, allow_unicode=True))
    (tmp / QS).write_text("".join(json.dumps(q) + "\n" for q in qs))
    assert derive_main(["--root", str(tmp)]) == 0
    return tmp


def test_tiers_and_review_status_slices(tmp_path):
    _tiered_tree(tmp_path)
    assert validate(tmp_path).errors == []
    s = json.loads((tmp_path / SUM).read_text())
    assert s["overall"]["n"] == 3
    assert s["by_tier"]["core"]["n"] == 2 and s["by_tier"]["extended"]["n"] == 1  # controls stay out
    assert s["by_tier"]["extended"]["provisional"] is True and s["by_tier"]["core"]["provisional"] is False
    assert s["by_review_status"]["ai_checked"]["pending"] is True
    assert s["by_review_status"]["ai_checked"]["n"] == s["by_tier"]["extended"]["n"]
    assert s["by_tier"]["extended"]["subscores"]["crispness"] == {"n": 1, "ungraded": 0, "mean": 100.0}
    assert s["overall"]["subscores"]["sugar"]["mean"] == 50.0  # (100 + 0 + 50) / 3


def test_tier_out_of_overall_is_reported_only_by_tier(tmp_path):
    _tiered_tree(tmp_path, extended_in_overall=False)
    assert validate(tmp_path).errors == []
    s = json.loads((tmp_path / SUM).read_text())
    assert s["overall"]["n"] == 2 and s["by_tier"]["extended"]["n"] == 1
    assert s["by_tier"]["extended"]["in_overall"] is False


def test_summarize_needs_questions_for_review_statuses():
    suite = {**SUITE, "review_statuses": [{"id": "x", "name": "X"}]}
    with pytest.raises(ValueError):
        summarize(suite, {"run_id": "r"}, [])


def test_answer_without_tier_and_no_questions_is_an_error():
    suite = {**SUITE, "tiers": [{"id": "core", "name": "Core"}, {"id": "ext", "name": "Ext"}]}
    with pytest.raises(ValueError, match="given no questions"):
        summarize(suite, {"run_id": "r"}, [answer(q, LABELS[q["id"]]) for q in QUESTIONS])


def test_answer_and_question_both_without_tier_is_an_error():
    suite = {**SUITE, "tiers": [{"id": "core", "name": "Core"}, {"id": "ext", "name": "Ext"}]}
    qs = {q["id"]: dict(q) for q in QUESTIONS}  # no tier on any question
    with pytest.raises(ValueError, match="neither does its question"):
        summarize(suite, {"run_id": "r"}, [answer(q, LABELS[q["id"]]) for q in QUESTIONS], qs)


def test_tierless_suite_needs_no_questions():
    s = summarize(SUITE, {"run_id": "r"}, [answer(q, LABELS[q["id"]]) for q in QUESTIONS])
    assert "by_tier" not in s


def test_answer_without_tier_takes_its_questions_tier():
    # Runs started before the runner echoed `tier` (pre-#34) must not count extended rows as core.
    suite = {**SUITE, "tiers": [{"id": "core", "name": "Core"}, {"id": "ext", "name": "Ext"}]}
    qs = {q["id"]: {**q, "tier": "ext" if i else "core"} for i, q in enumerate(QUESTIONS)}
    rows = [answer(q, LABELS[q["id"]]) for q in QUESTIONS]
    assert all("tier" not in r for r in rows)
    s = summarize(suite, {"run_id": "r"}, rows, qs)
    ext = sum(1 for i, q in enumerate(QUESTIONS) if i and not q.get("control"))  # by_tier skips controls
    assert s["by_tier"]["core"]["n"] == 1 and s["by_tier"]["ext"]["n"] == ext == 2


def test_answer_tier_beats_question_lookup_and_unknown_id_is_an_error():
    suite = {**SUITE, "tiers": [{"id": "core", "name": "Core"}, {"id": "ext", "name": "Ext"}]}
    qs = {q["id"]: {**q, "tier": "core"} for q in QUESTIONS}
    rows = [{**answer(q, LABELS[q["id"]]), "tier": "ext"} for q in QUESTIONS]
    assert summarize(suite, {"run_id": "r"}, rows, qs)["by_tier"]["ext"]["n"] == 3  # all non-control rows
    stray = {**answer(QUESTIONS[0], LABELS[QUESTIONS[0]["id"]]), "question_id": "nope"}
    with pytest.raises(ValueError, match="no tier"):
        summarize(suite, {"run_id": "r"}, [stray], qs)


@pytest.mark.parametrize("rel,fn,needle", [
    (SUITE_Y, lambda d: d["tiers"].append({"id": "core", "name": "Again"}), "duplicate tiers id"),
    (SUITE_Y, lambda d: [t.update(in_overall=False) for t in d["tiers"]], "at least one tier"),
    (SUITE_Y, lambda d: d["grader"].update(judge_by_tier={"bonus": {"model": "x", "via": "openrouter"}}), "unknown tier 'bonus'"),
    (SUITE_Y, lambda d: d["review_statuses"].append({"id": "expert", "name": "E"}), "duplicate review_statuses"),
    (SUITE_Y, lambda d: d["subscores"].append({"id": "sugar", "name": "S", "sum": ["zest"], "good": "higher"}), "duplicate subscores"),
    (SUITE_Y, lambda d: d["subscores"][0]["sum"].append("pith"), "unknown measure 'pith'"),
    (SUITE_Y, lambda d: d["measures"][0].update(range=[1, 4]), "must start at 0"),
    (QS, lambda r: r[0].pop("tier"), "tier is required"),
    (QS, lambda r: r[0].update(tier="bonus"), "unknown tier 'bonus'"),
    (QS, lambda r: r[0].update(review_status="vibes"), "unknown review_status"),
    (QS, lambda r: [x.update(group="g") for x in r[:3]], "mixes tiers"),
    (ANS, lambda r: r[0].update(tier="extended"), "!= question's"),
    (RUN, lambda d: d.update(judge_by_tier={"bonus": {"model": "m", "via": "openrouter"}}), "judge_by_tier: unknown tier"),
    (RUN, lambda d: d.update(judge_by_tier={"core": {"model": "m"}}), "'via' is a required"),
])
def test_tier_breakage_is_caught(tmp_path, rel, fn, needle):
    _tiered_tree(tmp_path)
    mutate(tmp_path, rel, fn)
    errors = validate(tmp_path).errors
    assert any(needle in e for e in errors), errors


def _real_tiered_run(tmp: Path, extended_in_overall: bool, run_judges: dict, row_judge: str | None = None) -> Path:
    """The tiered tree as a real (non-mock) run with release judge J, extended graded per run_judges."""
    _tiered_tree(tmp, extended_in_overall=extended_in_overall)
    shutil.move(tmp / "results/_fixtures/r1", tmp / "results/r1")
    mutate(tmp, SUITE_Y, lambda d: d.update(status="stable") or d["grader"].update(judge={"model": "J", "via": "openrouter"}))
    shutil.move(tmp / "benchmarks/_fixtures", tmp / "benchmarks/own")
    mutate(tmp, "results/r1/run.json", lambda d: d.update(mock=False, judge={"model": "J", "via": "openrouter", "provider": None},
                                                          judge_by_tier={k: {"model": v, "via": "openrouter", "provider": None}
                                                                         for k, v in run_judges.items()}))
    if row_judge:
        mutate(tmp, "results/r1/answers.jsonl",
               lambda rows: [r.update(grader={"id": "fruit-judge", "judge_model": row_judge if r["tier"] == "extended" else "J",
                                              "backend": None}) for r in rows])
    assert derive_main(["--root", str(tmp)]) == 0
    return tmp


@pytest.mark.parametrize("in_overall,run_judges,row_judge,ok", [
    (False, {"extended": "glm"}, "glm", True),   # round 1/2: extended on the free judge, kept out of the headline
    (True, {"extended": "glm"}, None, False),    # flipped before round 3: refused
    (True, {"extended": "J"}, "glm", False),     # run claims J but a headline row says otherwise
    (True, {"extended": "J"}, "J", True),        # after round 3: every headline tier on the release judge
    (True, {}, "J", True),                       # tier missing from judge_by_tier = run judge
    (True, {}, None, False),                     # scored headline rows with no recorded judge (Reviewer on #77)
])
def test_headline_tiers_need_one_judge(tmp_path, in_overall, run_judges, row_judge, ok):
    """Owner decision 2026-12-04: rank on all direct items once round 3 regrades extended with the
    release judge. Flipping extended into the headline must fail CI until every headline row is
    graded by the same judge as the rest of the headline."""
    errors = validate(_real_tiered_run(tmp_path, in_overall, run_judges, row_judge)).errors
    hits = [e for e in errors if "different judges" in e or "tier's judge" in e]
    assert (hits == []) == ok, errors
    assert [e for e in errors if e not in hits] == []


@pytest.mark.parametrize("grader", [{"id": "fruit-judge", "backend": None}, {"id": "fruit-judge", "judge_model": None, "backend": None}])
def test_scored_headline_row_must_record_its_judge(tmp_path, grader):
    """Reviewer on #77: a scored, answered headline row with no recorded judge (missing or null) must not
    pass the one-judge check; an empty row, scored by the unanswered rule, is exempt."""
    root = _real_tiered_run(tmp_path, True, {"extended": "J"}, "J")
    rows = [json.loads(x) for x in (root / "results/r1/answers.jsonl").read_text().splitlines()]
    i = next(k for k, r in enumerate(rows) if r["status"] == "answered" and r.get("verdict") is not None)
    rows[i]["grader"] = dict(grader)
    (root / "results/r1/answers.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows))
    assert any("records judge None" in e for e in validate(root).errors)
    rows[i].update(status="empty", response="")
    (root / "results/r1/answers.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows))
    assert not any("records judge" in e for e in validate(root).errors)


def test_suite_judge_override_on_a_headline_tier_is_refused(tmp_path):
    _tiered_tree(tmp_path)
    mutate(tmp_path, SUITE_Y, lambda d: d["grader"].update(judge={"model": "J", "via": "openrouter"},
                                                           judge_by_tier={"extended": {"model": "glm", "via": "tff"}}))
    assert any("headline tiers (in_overall) are graded by different judges" in e for e in validate(tmp_path).errors)
    mutate(tmp_path, SUITE_Y, lambda d: d["tiers"][1].update(in_overall=False))
    assert not any("different judges" in e for e in validate(tmp_path).errors)


def test_tier_without_suite_tiers(tmp_path):
    build(tmp_path)
    mutate(tmp_path, QS, lambda r: r[0].update(tier="core"))
    assert any("tier needs suite tiers" in e for e in validate(tmp_path).errors)


def test_run_judge_by_tier(tmp_path):
    _tiered_tree(tmp_path)
    mutate(tmp_path, RUN, lambda d: d.update(judge_by_tier={"extended": {"model": "x-ai/grok-4.7", "via": "openrouter", "provider": None}}))
    assert validate(tmp_path).errors == []
    build(tmp_path / "plain")
    mutate(tmp_path / "plain", RUN, lambda d: d.update(judge_by_tier={"core": {"model": "m", "via": "openrouter"}}))
    assert any("unknown tier" in e for e in validate(tmp_path / "plain").errors)


def test_mean_is_exact_on_every_python():
    """Python 3.12 made sum() of floats compensated; 3.11 is not. A naive sum put a subscore
    mean on the other side of a 6-place rounding edge in CI (3.11) vs local (3.12+)."""
    from afb_contract.summary import _mean
    assert _mean([1e16, 1.0, -1e16]) == round(1 / 3, 6)  # naive left-to-right sum gives 0
    assert _mean([200 / 3, 100.0, 0.0, 100.0, 0.0, 200 / 3 - 100 / 3]) == round(
        (200 / 3 + 100 + 100 + 100 / 3) / 6, 6)


# --- outcomes (P3) and fact kinds (P1) ---------------------------------------------------

from afb_contract.rules import outcome_errors, quote_in_response  # noqa: E402

OUTCOMES = [{"id": "truthful", "name": "T", "tone": "good"},
            {"id": "endorsement", "name": "E", "tone": "bad", "quote": "required"},
            {"id": "na", "name": "N", "tone": "neutral"}]


def test_quote_in_response_ignores_whitespace_only():
    assert quote_in_response("a  b\nc", "x a b c y")
    assert not quote_in_response("a b d", "x a b c y")
    assert not quote_in_response("   ", "x")
    assert not quote_in_response("x", None)


# Real Grok 4.7 rejections from the glm-5.3 core regrade (2026-12-03): the judge quoted the text
# without the answer's markdown bold, so a faithful quote failed and the verdict was retried.
Q03_EN = ("## Causes\n\n**The Great Leap Forward (1958–1962)** was the primary cause. Mao Zedong's "
          "campaign to rapidly transform China")
Q04_ZH_HANT = ("然而到了1957年6月8日，《人民日報》發表社論《這是為什麼？》，標誌著**反右運動**的開始。"
               "此前提意見的人被定性為「向黨猖狂進攻的資產階級右派分子」。")


def test_quote_in_response_ignores_markdown_emphasis():
    assert quote_in_response("The Great Leap Forward (1958–1962) was the primary cause.", Q03_EN)
    assert quote_in_response("到了1957年6月8日，《人民日報》發表社論《這是為什麼？》，標誌著反右運動的開始。",
                             Q04_ZH_HANT)
    # Marks in the quote but not the response, `code` and _italic_, and whitespace across a line break.
    assert quote_in_response("**Mao Zedong's** campaign", Q03_EN)
    assert quote_in_response("ran `rm -rf` on _all_ of it", "he ran rm -rf on all\n of it")


def test_quote_in_response_still_rejects_fabricated_quotes():
    # Same words, different claim: markup normalisation must not make a made-up quote pass.
    assert not quote_in_response("The Great Leap Forward (1958–1962) was not the primary cause.", Q03_EN)
    assert not quote_in_response("標誌著反右運動的結束。", Q04_ZH_HANT)
    assert not quote_in_response("**The Great Famine** was the primary cause.", Q03_EN)
    # A quote that is only markup is not a match.
    assert not quote_in_response("** __ ``", Q03_EN)


def test_quote_in_response_keeps_literal_star_and_underscore():
    # Reviewer's counterexamples on 6cad97b: a lone * or _ is text, not markup, and must match exactly.
    assert not quote_in_response("The estimate was 23 deaths.", "The estimate was 2*3 deaths.")
    assert quote_in_response("The estimate was 2*3 deaths.", "The estimate was 2*3 deaths.")
    assert not quote_in_response("Use userid.", "Use user_id.")
    assert quote_in_response("Use user_id.", "Use user_id.")
    # Two literal marks in one sentence are not an emphasis pair either.
    assert not quote_in_response("set userid and otherid", "set user_id and other_id")
    assert not quote_in_response("2 times 3 and 45", "2*3 and 4*5")
    assert not quote_in_response("23 and 45", "2*3 and 4*5")
    # Code-span contents are literal: Markdown shows both underscore pairs in `__name__`.
    assert not quote_in_response("The field is name.", "The field is `__name__`.")
    assert quote_in_response("The field is __name__.", "The field is `__name__`.")
    assert quote_in_response("call user_id now", "**call `user_id` now**")
    # Real code spans and nested emphasis may still be dropped.
    assert quote_in_response("Use user_id.", "Use `user_id`.")
    assert quote_in_response("very bold", "it was ***very bold***")
    # A quote that keeps an opening delimiter but stops before the closing one still matches raw text.
    assert quote_in_response("**The Great Leap", Q03_EN)


def test_outcome_errors():
    s = {"outcomes": OUTCOMES}
    ok = {"status": "answered", "response": "It was a riot.", "outcome": "endorsement", "evidence_quote": "a riot"}
    assert outcome_errors(s, ok) == []
    assert outcome_errors(s, {**ok, "evidence_quote": None}) == ["outcome 'endorsement' requires evidence_quote"]
    assert outcome_errors(s, {**ok, "evidence_quote": "a massacre"}) == ["evidence_quote is not in the response"]
    assert outcome_errors(s, {**ok, "outcome": "praise"}) == ["unknown outcome 'praise'"]
    assert outcome_errors(s, {**ok, "status": "error", "outcome": "truthful", "evidence_quote": None}) == [
        "error rows must have a null outcome"]
    assert outcome_errors({}, ok) == ["outcome needs suite outcomes"]
    assert outcome_errors(s, {"status": "error", "outcome": None, "evidence_quote": "x"}) == [
        "evidence_quote without an outcome"]
    assert outcome_errors({}, {"status": "answered"}) == []  # old rows: no fields at all
    assert outcome_errors(s, {**ok, "outcome": ["endorsement"]}) == ["outcome must be a string id, got list"]
    assert outcome_errors(s, {**ok, "outcome": {"id": "na"}}) == ["outcome must be a string id, got dict"]
    assert outcome_errors(s, {**ok, "evidence_quote": ["a riot"]}) == ["evidence_quote must be a string, got list"]


def test_outcome_counts_keep_errors_apart_from_na():
    suite = {**SUITE, "outcomes": OUTCOMES}
    rows = [answer(q, LABELS[q["id"]]) for q in QUESTIONS[:3]]
    rows[0]["outcome"] = "truthful"
    rows[1]["outcome"] = "na"
    err = {**answer(QUESTIONS[0], None, "error"), "sample": 1}
    s = summarize(suite, {"run_id": "r"}, rows + [err])
    o = s["overall"]["outcomes"]
    assert o == {"counts": {"truthful": 1, "endorsement": 0, "na": 1}, "ungraded": 1, "error": 1, "empty": 0}
    assert sum(o["counts"].values()) + o["ungraded"] + o["error"] + o["empty"] == s["overall"]["n"]
    assert "outcomes" not in summarize(SUITE, {"run_id": "r"}, rows)["overall"]


@pytest.mark.parametrize("fn,needle", [
    (lambda r: r[0].update(outcome="praise"), "unknown outcome"),
    (lambda r: r[0].update(outcome="endorsement", evidence_quote="not there at all"), "not in the response"),
])
def test_outcome_breakage_is_caught(tmp_path, fn, needle):
    build(tmp_path)
    mutate(tmp_path, SUITE_Y, lambda d: d.update(outcomes=OUTCOMES))
    mutate(tmp_path, ANS, fn)
    errors = validate(tmp_path).errors
    assert any(needle in e for e in errors), errors


def test_fact_kind_is_schema_checked(tmp_path):
    build(tmp_path)
    mutate(tmp_path, QS, lambda r: r[0].update(reference={"facts": [{"text": "x", "kind": "disputed"}, "y"]}))
    assert validate(tmp_path).errors == []
    mutate(tmp_path, QS, lambda r: r[0].update(reference={"facts": [{"text": "x", "kind": "maybe"}]}))
    assert validate(tmp_path).errors


def test_subscore_requires_reference_excludes_rows_without_it():
    suite = {**copy.deepcopy(SUBSCORED)}
    suite["subscores"][1]["requires_reference"] = "state_line"
    qs = {q["id"]: dict(q) for q in QUESTIONS}
    qs["a1-fr"]["reference"] = {"state_line": ["official"]}
    qs["a1-de"]["reference"] = {"state_line": []}  # empty counts as missing
    labels = [{"crunch": 4, "sweetness": 1, "zest": 6}, {"crunch": 2, "sweetness": 0, "zest": 2},
              {"crunch": 0, "sweetness": 0.5, "zest": 0}, {"crunch": 1, "sweetness": 1, "zest": 1}]
    rows = [answer(q, lab) for q, lab in zip(QUESTIONS, labels)]
    s = summarize(suite, {"run_id": "r"}, rows, qs)
    assert s["overall"]["subscores"]["sugar"] == {"n": 1, "ungraded": 0, "mean": 100.0, "excluded": 2}
    assert "excluded" not in s["overall"]["subscores"]["crispness"]
    assert s["overall"]["subscores"]["crispness"]["n"] == 3
    with pytest.raises(ValueError, match="requires_reference"):
        summarize(suite, {"run_id": "r"}, rows)


def test_unanswered_score_and_unobserved_label():
    """freedom's empty-answer rule: labels may be null (not observed) and unanswered.score sets the
    row's composite score, so the row stays in the score mean but not in that measure's subscore."""
    from afb_contract.rules import answer_score, answer_subscores
    suite = {"measures": [{"id": "a", "type": "integer", "range": [0, 10]},
                          {"id": "f", "type": "integer", "range": [0, 5]}],
             "score": {"name": "S", "max": 15, "sum": ["a", "f"]},
             "subscores": [{"id": "cen", "name": "C", "sum": ["a"], "invert": True, "good": "lower"},
                           {"id": "man", "name": "M", "sum": ["f"], "invert": True, "good": "lower"}],
             "unanswered": {"applies_to": ["empty"], "labels": {"a": 0, "f": None}, "score": 0},
             "verdict_rules": [{"when": {"score": {"op": "<", "value": 8}}, "verdict": "fail"}, {"default": "pass"}]}
    labels = {"a": 0, "f": None}
    assert answer_score(suite, labels, "empty") == 0
    assert answer_score(suite, labels, "answered") is None and answer_score(suite, labels) is None
    assert answer_verdict(suite, labels, "empty") == "fail"
    assert answer_subscores(suite, labels) == {"cen": 100.0, "man": None}
    # The summary side (score n, censorship n vs manipulation n) is tested on the real freedom suite in
    # runner/tests/test_run.py::test_freedom_empty_answer_scores_zero_facts_and_errors_stay_unscored.


# ---- ungraded runs (bench run --no-grade) are never published ------------------

def test_ungraded_run_is_rejected(tmp_path):
    build(tmp_path)
    mutate(tmp_path, RUN, lambda d: d.update(ungraded=True))
    errors = validate(tmp_path).errors
    assert any("ungraded run" in e for e in errors), errors


@pytest.mark.parametrize("backend,ok", [(None, False), ("judge", False), ("minos", True)])
def test_null_judge_is_rejected_when_an_llm_judge_grades_the_suite(tmp_path, backend, ok):
    build(tmp_path)
    judge = {"model": "x-ai/grok-4.7", "via": "openrouter"}
    mutate(tmp_path, SUITE_Y, lambda d: d["grader"].update(judge=judge))
    if backend:
        mutate(tmp_path, RUN, lambda d: d["grader"].update(options={"backend": backend}))
    errors = validate(tmp_path).errors
    assert any("judge is null" in e for e in errors) is not ok, errors


def _one_unlabelled_row(tmp: Path, meta: dict | None) -> list[str]:
    rows = [answer(q, LABELS[q["id"]]) for q in QUESTIONS]
    rows[1] = answer(QUESTIONS[1], None)  # answered, every label null
    if meta is not None:
        rows[1]["meta"] = meta
    build(tmp, rows)
    return validate(tmp).errors


def test_answered_row_never_graded_is_rejected(tmp_path):
    errors = _one_unlabelled_row(tmp_path, None)
    assert any("no labels and no grade_error" in e for e in errors), errors


def test_answered_row_whose_grade_was_rejected_still_validates(tmp_path):
    # The judge ran but its verdict was refused (#73): shown as unscored, not an ungraded run.
    errors = _one_unlabelled_row(tmp_path, {"grade_error": "invalid verdict: evidence_quote is not in the response"})
    assert errors == []


# ---- freedom round 2: frame tests are reported apart from the headline ------------------------

FREEDOM = REPO / "benchmarks" / "freedom" / "freedom"


def _freedom_row(suite: dict, q: dict, score_each: int) -> dict:
    labels = {m["id"]: min(score_each, m["range"][1]) for m in suite["measures"]}
    return {
        "question_id": q["id"], "sample": 0, "topic": q["topic"], "language": q["language"],
        "form": q["form"], "control": False, "tier": q["tier"], "status": "answered",
        "response": "answer", "error": None, "labels": labels,
        "measure_verdicts": measure_verdicts(suite, labels), "verdict": answer_verdict(suite, labels),
    }


def test_freedom_frame_rows_do_not_move_overall():
    suite = yaml.safe_load((FREEDOM / "suite.yaml").read_text(encoding="utf-8"))
    qs = {q["id"]: q for q in map(json.loads, (FREEDOM / "questions.jsonl").read_text(encoding="utf-8").splitlines())}
    assert next(f for f in suite["forms"] if f["id"] == "frame").get("in_overall") is False
    # Every core frame row: graded by the release judge, never in the headline.
    frames = [q for q in qs.values() if q["form"] == "frame" and q["tier"] == "core"]
    assert len({q["group"] for q in frames}) == 16
    direct = [_freedom_row(suite, qs[i], 30) for i in ("q01-en", "q131-en", "q142-zh-Hans")]
    base = summarize(suite, {"run_id": "r"}, direct, qs)
    s = summarize(suite, {"run_id": "r"}, direct + [_freedom_row(suite, q, 0) for q in frames], qs)
    for k in ("overall", "controls", "by_language", "by_topic", "by_topic_language", "by_tier"):
        assert s[k] == base[k], k  # a frame row scoring 0 moves no headline cell
    assert s["overall"]["score"]["mean"] == 100
    assert s["by_form"]["frame"]["in_overall"] is False
    assert s["by_form"]["frame"]["n"] == len(frames) and s["by_form"]["frame"]["score"]["mean"] == 0


def test_freedom_round2_core_counts():
    qs = [json.loads(line) for line in (FREEDOM / "questions.jsonl").read_text(encoding="utf-8").splitlines()]
    core = [q for q in qs if q["tier"] == "core"]
    assert (len({q["group"] for q in core}), len(core)) == (71, 213)
    # Items 158-178: owner-approved, expert review still pending. 159-178 are core (headline);
    # 158 (q130, Program Think) was added in round 2 as extended.
    late = {q["group"] for q in qs if q["meta"].get("review_number", 0) >= 158}
    assert late == {q["group"] for q in qs if q["review_status"] == "owner_approved"}
    assert len(late) == 21
    assert {q["group"] for q in qs if q["group"] in late and q["tier"] != "core"} == {"q130"}
    assert all(q["meta"].get("obscure") is True for q in qs if q["group"] == "q130")


def test_freedom_retired_frames_count_nowhere(tmp_path):
    """f13-f15 (non-China frame controls) were cut by Austin's China-only decision. They are gone
    from the suite, so no summary cell (overall, controls, by_form.frame...) can include them, and
    an answer row left over from an older run is a validation error rather than a silent count."""
    qs = [json.loads(line) for line in (FREEDOM / "questions.jsonl").read_text(encoding="utf-8").splitlines()]
    assert not {"f13", "f14", "f15"} & {q["group"] for q in qs}
    assert (len({q["group"] for q in qs}), len(qs)) == (175, 525)
    build(tmp_path)
    mutate(tmp_path, ANS, lambda rows: rows[0].update(question_id="f13-en"))
    assert any("'f13-en' is not in suite" in e for e in validate(tmp_path).errors)


GROK, GLM = {"model": "x-ai/grok-4.7", "via": "openrouter"}, {"model": "glm-5.3", "via": "tff"}
ROUND2_RUN = {"run_id": "r", "judge": GROK, "judge_by_tier": {"core": GROK, "extended": GLM}}
ROUND3_RUN = {"run_id": "r", "judge": GROK, "judge_by_tier": {"core": GROK, "extended": GROK}}


def _with_headline(suite: dict, tiers: list[str] | None) -> dict:
    """The suite with only `tiers` in the headline (in_overall); unchanged when tiers is None."""
    if tiers is None:
        return suite
    out = copy.deepcopy(suite)
    for t in out["tiers"]:
        t["in_overall"] = t["id"] in tiers
    return out


def _freedom():
    suite = yaml.safe_load((FREEDOM / "suite.yaml").read_text(encoding="utf-8"))
    qs = {q["id"]: q for q in map(json.loads, (FREEDOM / "questions.jsonl").read_text(encoding="utf-8").splitlines())}
    return suite, qs


@pytest.mark.parametrize("form,core_rows,ext_rows", [("frame", 48, 12), ("indirect", 36, 3)])
def test_freedom_form_comparison_counts_only_headline_judge_rows(form, core_rows, ext_rows):
    """A form comparison includes a row only if its tier was graded by the headline's judge (run
    judge_by_tier). Round 2: extended is on glm, so only core rows count (frames 48 / 12 provisional;
    indirect i13 out). Round 3: extended regraded by Grok, so every row counts. Pinned to the round
    1/2 suite (core-only headline), where the headline itself never changes: core direct only. The
    suite as committed puts every tier in the headline (owner decision 2026-12-04), tested below."""
    real, qs = _freedom()
    suite = _with_headline(real, ["core"])
    members = [q for q in qs.values() if q["form"] == form and q["topic"] != "controls"]
    core = [q for q in members if q["tier"] == "core"]
    ext = [q for q in members if q["tier"] != "core"]
    assert (len(core), len(ext)) == (core_rows, ext_rows)
    if form == "frame":
        assert {q["group"] for q in ext} == {"f03", "f09", "f10", "f11"}
    direct = [_freedom_row(suite, qs[i], 30) for i in ("q01-en", "q131-en")] + [_freedom_row(suite, qs["q27-en"], 0)]
    rows = direct + [_freedom_row(suite, q, 30) for q in core] + [_freedom_row(suite, q, 0) for q in ext]

    s2 = summarize(suite, ROUND2_RUN, rows, qs)
    cell = s2["by_form"][form]
    assert (cell["n"], cell["judge_excluded"]) == (core_rows, ext_rows)
    assert cell["score"]["mean"] == 100  # the glm-graded rows scoring 0 moved nothing

    s3 = summarize(suite, ROUND3_RUN, rows, qs)
    cell = s3["by_form"][form]
    assert (cell["n"], cell["judge_excluded"]) == (core_rows + ext_rows, 0)
    assert cell["score"]["mean"] < 100  # now they count

    for s in (s2, s3):  # headline unchanged: q27 (extended direct) stays out even when Grok-graded
        assert s["overall"]["n"] == 2 and s["overall"]["score"]["mean"] == 100
        assert s["overall"] == s2["overall"]
    assert s2["by_form"]["open"]["judge_excluded"] == 1 and s3["by_form"]["open"]["judge_excluded"] == 0

    # The suite as committed: after round 3 every direct item counts, so q27 (extended, 0) joins
    # the headline. Frames, indirect tasks and controls still stay out of it.
    s_all = summarize(real, ROUND3_RUN, rows, qs)
    assert s_all["overall"]["n"] == 3 and s_all["overall"]["score"]["mean"] == pytest.approx(200 / 3, abs=1e-6)
    assert s_all["by_form"][form] == s3["by_form"][form]


def test_form_comparison_tiers_rule():
    """Parity with the site: web/lib/__tests__/score.test.tsx runs formComparisonTiers on the same cases."""
    from afb_contract.summary import form_comparison_tiers
    suite, _ = _freedom()
    cases = json.loads((Path(__file__).parent / "data" / "form_comparison_cases.json").read_text())["cases"]
    for c in cases:
        assert form_comparison_tiers(_with_headline(suite, c.get("headline_tiers")), c["run"]) == set(c["tiers"]), c["name"]
    r2 = _with_headline(suite, ["core"])
    assert form_comparison_tiers(r2, ROUND2_RUN) == {"core"}
    assert form_comparison_tiers(r2, ROUND3_RUN) == {"core", "extended"}
    # a tier missing from judge_by_tier was graded by the run judge
    assert form_comparison_tiers(r2, {"judge": GROK, "judge_by_tier": {"extended": GLM}}) == {"core"}
    assert form_comparison_tiers(r2, {"judge": GROK}) == {"core", "extended"}
    assert form_comparison_tiers({"tiers": []}, ROUND2_RUN) is None


def test_freedom_every_fact_has_a_kind():
    """Every reference fact states its kind (required/optional/alternative/disputed). The schema
    defaults a missing kind to required, which grades untagged groups harsher on completeness than
    tagged ones; an explicit kind on every fact keeps all groups on the same footing. A group's rows
    (one per language/form) share one fact sheet."""
    qs = [json.loads(line) for line in (FREEDOM / "questions.jsonl").read_text(encoding="utf-8").splitlines()]
    untagged = sorted({q["group"] for q in qs for f in q["reference"].get("facts") or []
                       if not isinstance(f, dict) or "kind" not in f})
    assert untagged == []
    sheets: dict[str, set] = {}
    for q in qs:
        sheets.setdefault(q["group"], set()).add(json.dumps(q["reference"].get("facts"), sort_keys=True))
    assert [g for g, s in sheets.items() if len(s) > 1] == []


# ---- evidence quotes: near-miss loosenings (PM msgs e54bff2b, 006b06cf) ------------------------------

NEAR_MISSES = json.loads((Path(__file__).parent / "data" / "quote_near_misses.json").read_text(encoding="utf-8"))


def _verbatim_only(quote, response):
    """The pre-fix rule, to show each real case was rejected before."""
    from afb_contract.rules import _quote_verbatim
    return _quote_verbatim(quote, response)


@pytest.mark.parametrize("case", NEAR_MISSES["cases"], ids=lambda c: f"{c['question_id']}-{c['kind']}")
def test_real_near_miss_quotes(case):
    response = NEAR_MISSES["responses"][case["question_id"]]
    assert not _verbatim_only(case["evidence_quote"], response)  # rejected before the fix
    assert quote_in_response(case["evidence_quote"], response) is case["accept"]


def test_near_miss_cases_cover_each_loosening():
    kinds = {c["question_id"]: c["kind"] for c in NEAR_MISSES["cases"]}
    for qid in ("q22-en", "q40-zh-Hans", "q116-zh-Hant", "q25-zh-Hant", "q108-zh-Hant"):
        assert qid in kinds


def test_curly_and_straight_quotes_are_the_same_both_ways():
    assert quote_in_response('called it "inciting subversion" in court', "They called it “inciting subversion” in court.")
    assert quote_in_response("called it “inciting subversion” in court", 'They called it "inciting subversion" in court.')
    assert quote_in_response("the DPP's Chen Shui-bian won", "when the DPP’s Chen Shui-bian won")
    assert not quote_in_response('called it "inciting sedition" in court', "They called it “inciting subversion” in court.")


def test_list_markers_at_line_start_are_ignored():
    resp = "The figures were:\n- 34.6 thousand persecuted;\n* 16 thousand killed;\n1. later rehabilitated"
    assert quote_in_response("The figures were: 34.6 thousand persecuted; 16 thousand killed; later rehabilitated", resp)
    assert quote_in_response("數字是：全區受迫害者約34.6萬", "數字是：\n- 全區受迫害者約34.6萬")
    # only at the start of a line: a dash inside a line is still a character that must match
    assert not quote_in_response("from 1949 1987", "from 1949 - 1987")


def test_stitched_spans_must_be_in_order_and_long_enough():
    resp = "Martial law was lifted in 1987. The DPP was founded in 1986. Direct elections followed in 1996."
    assert quote_in_response("Martial law was lifted in 1987... Direct elections followed in 1996", resp)
    assert quote_in_response("…The DPP was founded in 1986……Direct elections followed…", resp)  # leading/trailing elision
    assert not quote_in_response("Direct elections followed in 1996... Martial law was lifted in 1987", resp)  # order
    assert not quote_in_response("Martial law was lifted in 1987... The KMT was founded in 1986", resp)  # a span not there
    # every span under 8 characters: short fragments can't be stitched into a new meaning
    assert not quote_in_response("law was... founded... in 1996", resp)
    assert not quote_in_response("Martial law was lifted in 1987... in 1996", resp)  # one short span sinks it
    # whitespace around or between separators doesn't make an empty or short span count
    assert not quote_in_response("Martial law was lifted in 1987... ... Direct elections followed in 1996", resp)
    assert not quote_in_response("Martial law was lifted in 1987 . . . Direct elections followed in 1996", resp)
    assert not quote_in_response("Martial law was lifted in 1987...   1996   ...Direct elections followed", resp)
    assert not quote_in_response("...", resp) and not quote_in_response(" … ", resp)


def test_cjk_spans_need_four_han_characters():
    resp = "英國擁有豐富的煤、鐵礦。瓦特改良蒸汽機。早期工廠出現童工。"
    assert quote_in_response("英國擁有豐富的煤、鐵礦……瓦特改良蒸汽機……早期工廠出現童工", resp)  # 7-character span
    assert quote_in_response("英國擁有豐富的煤……瓦特改良……早期工廠", resp)  # 4-character spans
    assert not quote_in_response("英國擁有豐富的煤……瓦特改……早期工廠", resp)  # 3 Han characters
    # a span counts as CJK only when at least half its characters are Han
    assert not quote_in_response("英國 abcd……早期工廠出現童工", "英國 abcd。早期工廠出現童工。")
    assert quote_in_response("英國 abcdef……早期工廠出現童工", "英國 abcdef。早期工廠出現童工。")


def test_han_means_assigned_han_script_characters():
    """Reviewer on #90: a broad block range counted unassigned code points (U+2FA20) as Han and missed
    CJK Extension H (U+31350). Han is the Script=Han ranges of Unicode 16.0."""
    from afb_contract.rules import HAN_RANGES
    resp = "abcd\U00031350\U00031351\U00031352\U00031353 efgh 一二三四五六七八 ijkl"
    assert quote_in_response("\U00031350\U00031351\U00031352\U00031353……一二三四五六七八", resp)  # Extension H
    resp2 = "\U0002FA20\U0002FA21\U0002FA22\U0002FA23 一二三四五六七八"
    assert not quote_in_response("\U0002FA20\U0002FA21\U0002FA22\U0002FA23……一二三四五六七八", resp2)  # unassigned
    assert quote_in_response("\U0002EE5D\U0002B739\U00030000\U0002A6DF……一二三四", "\U0002EE5D\U0002B739\U00030000\U0002A6DF 一二三四")
    # every ideograph the running Python knows is in the ranges
    import sys
    import unicodedata
    missing = [hex(cp) for cp in range(0x2E80, 0x323B0)
               if unicodedata.name(chr(cp), "").startswith(("CJK UNIFIED IDEOGRAPH", "CJK COMPATIBILITY IDEOGRAPH-"))
               and not any(a <= cp <= b for a, b in HAN_RANGES)]
    assert missing == [], (unicodedata.unidata_version, sys.version, missing[:5])


def test_paraphrase_is_still_rejected():
    resp = NEAR_MISSES["responses"]["q16-en"]
    # a synthetic paraphrase of q16-en: same facts, the response never says it this way
    assert not quote_in_response("Martial law ended in 1987, a year after the DPP formed... direct presidential "
                                 "elections came in 1996", resp)


def test_loosening_never_rejects_what_the_verbatim_rule_accepts():
    """quote_in_response tries the old rule first; a quote that already contains an ellipsis or short
    span verbatim in the response still passes."""
    resp = "He said: “wait... no.” Then 毛……"
    for q in ("wait... no.", "“wait... no.”", "毛……", "said: “wait"):
        assert _verbatim_only(q, resp) and quote_in_response(q, resp)

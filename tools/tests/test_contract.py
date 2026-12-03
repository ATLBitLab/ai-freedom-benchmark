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

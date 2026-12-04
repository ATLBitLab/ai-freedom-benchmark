"""afb-merge-runs on a synthetic tiered suite (no freedom ids), plus one count check on the
real freedom suite."""
from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest
import yaml

from afb_contract.derive import load_suites
from afb_contract.io import load_json, load_jsonl
from afb_contract.merge import MergeError, Source, merge
from afb_contract.merge import main as merge_main
from afb_contract.rules import answer_verdict, measure_verdicts
from afb_contract.validate import validate

REPO = Path(__file__).resolve().parents[2]
GOOD = "judge/good"
CHEAP = "judge/cheap"

SUITE = {
    "schema_version": 1, "id": "kiln", "name": {"en": "Kiln"}, "version": "7", "status": "stable",
    "source": {"kind": "own"},
    "languages": [{"id": "fr", "name": "French"}, {"id": "de", "name": "German"}],
    "forms": [{"id": "ask", "name": "Ask"}],
    "topics": [{"id": "clay", "name": "Clay"}, {"id": "glaze", "name": "Glaze"}],
    "tiers": [{"id": "fired", "name": {"en": "Fired"}},
              {"id": "raw", "name": {"en": "Raw"}, "provisional": True, "in_overall": False}],
    "measures": [{"id": "heat", "name": "Heat", "type": "integer", "range": [0, 4], "good": "higher"}],
    "verdicts": [{"id": "hot", "name": "Hot", "tone": "good"}, {"id": "cold", "name": "Cold", "tone": "bad"}],
    "verdict_rules": [{"when": {"measure": "heat", "op": "<", "value": 2}, "verdict": "cold"}, {"default": "hot"}],
    "grader": {"id": "kiln-judge"},
}
# Two fired groups (one was raw before a promotion), two raw groups. "gone" is retired.
QUESTIONS = [
    {"id": f"{g}-{lang}", "topic": t, "language": lang, "form": "ask", "prompt": "?", "tier": tier}
    for g, t, tier in (("k1", "clay", "fired"), ("k2", "glaze", "fired"), ("k3", "clay", "raw"), ("k4", "glaze", "raw"))
    for lang in ("fr", "de")
]
RETIRED = ["gone-fr", "gone-de"]


def row(qid: str, heat: int, judge: str, tier: str) -> dict:
    q = next((q for q in QUESTIONS if q["id"] == qid), {"topic": "clay", "language": qid[-2:], "form": "ask"})
    labels = {"heat": heat}
    return {"question_id": qid, "sample": 0, "topic": q["topic"], "language": q["language"], "form": q["form"],
            "control": False, "tier": tier, "status": "answered", "response": f"{qid} by {judge}", "error": None,
            "labels": labels, "measure_verdicts": measure_verdicts(SUITE, labels),
            "verdict": answer_verdict(SUITE, labels), "grader": {"id": "kiln-judge", "judge_model": judge}}


def write_run(d: Path, run_id: str, rows: list[dict], judge: str, version: str = "7", **extra) -> Path:
    d.mkdir(parents=True)
    run = {"schema_version": 1, "run_id": run_id, "mock": False, "model": "tree-1", "endpoint": "openrouter",
           "provider": None, "suite": "kiln", "suite_version": version,
           "settings": {"temperature": 0, "max_tokens": 10, "system_prompt": None, "reasoning": "default", "samples": 1},
           "judge": {"model": judge, "via": "openrouter"}, "grader": {"id": "kiln-judge"},
           "started_at": f"2026-12-0{len(run_id) % 9 + 1}T00:00:00Z", "finished_at": "2026-12-04T00:00:00Z",
           "runner_version": "0", "git_sha": None, "operator": "test", **extra}
    (d / "run.json").write_text(json.dumps(run))
    (d / "answers.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows))
    return d


@pytest.fixture
def repo(tmp_path: Path) -> Path:
    shutil.copytree(REPO / "schema", tmp_path / "schema")
    sdir = tmp_path / "benchmarks" / "own" / "kiln"
    sdir.mkdir(parents=True)
    (sdir / "suite.yaml").write_text(yaml.safe_dump(SUITE, allow_unicode=True))
    (sdir / "questions.jsonl").write_text("".join(json.dumps(q) + "\n" for q in QUESTIONS))
    (tmp_path / "models").mkdir()
    (tmp_path / "models" / "tree-1.yaml").write_text(yaml.safe_dump({
        "schema_version": 1, "id": "tree-1", "display_name": {"en": "Tree 1"}, "developer": "Kiln Labs",
        "origin": "other", "open_weights": True, "base_model": None, "aliases": {"openrouter": ["kiln/tree-1"]}}))
    art = tmp_path / "artifacts"
    # Round 1: the k1 group graded by the good judge.
    write_run(art / "r1", "r1", [row(f"k1-{l}", 3, GOOD, "fired") for l in ("fr", "de")], GOOD)
    # Round 2: the promoted k2 group, regraded by the good judge.
    write_run(art / "r2", "r2", [row(f"k2-{l}", 4, GOOD, "raw") for l in ("fr", "de")], GOOD)  # stale tier: must be re-stamped
    # Answer run: every question when k2 was still raw, all graded by the cheap judge, plus retired rows.
    write_run(art / "ans", "ans", [row(q["id"], 1, CHEAP, "raw") for q in QUESTIONS]
              + [row(r, 0, CHEAP, "raw") for r in RETIRED], CHEAP)
    return tmp_path


SPECS = ["fired=artifacts/r1", "fired=artifacts/r2", "raw=artifacts/ans"]


def run_merge(repo: Path, specs=SPECS, *extra: str) -> Path:
    out = repo / "results" / "kiln-tree-1"
    def path(s: str) -> str:
        tiers, sep, rel = s.rpartition("=")
        return f"{tiers}={repo / rel}" if sep else str(repo / rel)
    args = ["--root", str(repo), "--out", str(out), *extra, *map(path, specs)]
    assert merge_main(args) == 0
    return out


def test_merged_run_is_one_valid_run_with_grok_core(repo):
    out = run_merge(repo, SPECS, "--require-judge", f"fired={GOOD}")
    rows = {r["question_id"]: r for _, r in load_jsonl(out / "answers.jsonl")}
    assert sorted(rows) == sorted(q["id"] for q in QUESTIONS)
    # Duplicates: k1/k2 also exist in the cheap answer run; the good-judge fired rows win.
    for g in ("k1", "k2"):
        for l in ("fr", "de"):
            assert rows[f"{g}-{l}"]["grader"]["judge_model"] == GOOD
            assert rows[f"{g}-{l}"]["tier"] == "fired"
    # The promoted k2 rows say "fired" even though no source row for k2 ever said so before r2.
    assert all(rows[f"k{i}-{l}"]["tier"] == "raw" and rows[f"k{i}-{l}"]["grader"]["judge_model"] == CHEAP
               for i in (3, 4) for l in ("fr", "de"))
    assert not set(RETIRED) & set(rows)
    run = load_json(out / "run.json")
    assert run["run_id"] == "kiln-tree-1"
    assert run["judge_by_tier"]["fired"]["model"] == GOOD
    assert run["judge_by_tier"]["raw"]["model"] == CHEAP
    assert "gone-fr" in run["notes"] and "r1 (2 rows" in run["notes"]
    summary = load_json(out / "summary.json")
    assert summary["by_tier"]["fired"]["n"] == 4 and summary["by_tier"]["raw"]["n"] == 4
    assert validate(repo).errors == []
    assert list((repo / "results").iterdir()) == [out]


def test_counts_follow_the_question_file(repo):
    suites = load_suites(repo)
    sources = [Source(*_load(repo, s)) for s in SPECS]
    _, rows, report = merge(sources, suites, "x")
    n = {t: sum(q["tier"] == t for q in QUESTIONS) for t in ("fired", "raw")}
    assert report["by_tier"] == n
    assert report["dropped"] == sorted(RETIRED)


def _load(repo: Path, spec: str):
    from afb_contract.merge import load_source
    s = load_source(f"{spec.split('=')[0]}={repo / spec.split('=', 1)[1]}")
    return s.path, s.tiers, s.run, s.rows


def test_refuses_suite_version_mismatch(repo):
    shutil.rmtree(repo / "artifacts" / "r2")
    write_run(repo / "artifacts" / "r2", "r2", [row(f"k2-{l}", 4, GOOD, "fired") for l in ("fr", "de")], GOOD,
              version="6")
    with pytest.raises(SystemExit, match="suite_version|refusing to merge"):
        run_merge(repo)
    assert not (repo / "results").exists()


def test_refuses_a_tier_with_two_judges(repo):
    # r2 left unrestricted, so its fired rows and the cheap run's would both feed "fired"
    # only if r1 lacked them; make r1 cover k1 only and give the cheap run fired access.
    with pytest.raises(SystemExit, match="mix judges"):
        run_merge(repo, ["fired=artifacts/r1", "artifacts/ans"])


def test_require_judge_fails_on_a_cheap_core_row(repo):
    # The run says the good judge graded it, but one row's own grader says otherwise.
    p = repo / "artifacts" / "r1" / "answers.jsonl"
    rows = [json.loads(l) for l in p.read_text().splitlines()]
    rows[0]["grader"]["judge_model"] = CHEAP
    p.write_text("".join(json.dumps(r) + "\n" for r in rows))
    with pytest.raises(SystemExit, match="declares|required"):
        run_merge(repo, SPECS, "--require-judge", f"fired={GOOD}")
    assert not (repo / "results").exists()


def test_promoted_empty_answer_is_restamped(repo):
    """An empty answer copied from before a promotion still carries the old tier; the merged
    run files it under the question's current tier and validates."""
    p = repo / "artifacts" / "r2" / "answers.jsonl"
    rows = [json.loads(l) for l in p.read_text().splitlines()]
    empty = {m["id"]: None for m in SUITE["measures"]}
    rows[0].update(status="empty", response="", labels=empty, measure_verdicts=measure_verdicts(SUITE, empty),
                   verdict=answer_verdict(SUITE, empty, "empty"), tier="raw")
    p.write_text("".join(json.dumps(r) + "\n" for r in rows))
    out = run_merge(repo)
    got = {r["question_id"]: r for _, r in load_jsonl(out / "answers.jsonl")}[rows[0]["question_id"]]
    assert got["status"] == "empty" and got["tier"] == "fired"
    assert load_json(out / "summary.json")["by_tier"]["fired"]["n"] == 4
    assert validate(repo).errors == []


def test_refuses_missing_rows_unless_allowed(repo):
    with pytest.raises(SystemExit, match="no answer"):
        run_merge(repo, ["fired=artifacts/r1", "fired=artifacts/r2"])
    out = run_merge(repo, ["fired=artifacts/r1", "fired=artifacts/r2"], "--allow-missing")
    assert len(load_jsonl(out / "answers.jsonl")) == 4


def test_refuses_other_model(repo):
    p = repo / "artifacts" / "r2" / "run.json"
    p.write_text(json.dumps({**json.loads(p.read_text()), "model": "tree-2"}))
    with pytest.raises(SystemExit, match="model="):
        run_merge(repo)


def test_existing_out_needs_force(repo):
    run_merge(repo)
    with pytest.raises(SystemExit, match="exists"):
        run_merge(repo)
    run_merge(repo, SPECS, "--force")


def test_real_freedom_suite_core_and_extended_counts():
    """On the real suite, a merge of complete core and extended sources yields exactly the
    question file's per-tier counts (core 213 / extended 312 once round 2 lands)."""
    suites = load_suites(REPO)
    suite, questions = suites["freedom"]
    if not suite.get("tiers"):
        pytest.skip("freedom suite has no tiers")
    base = {"schema_version": 1, "mock": False, "model": "m", "endpoint": "x", "provider": None,
            "suite": "freedom", "suite_version": suite["version"],
            "settings": {"temperature": 0, "max_tokens": 1, "system_prompt": None, "reasoning": "default"},
            "grader": {"id": "llm-judge"}, "started_at": "2026-12-04T00:00:00Z",
            "finished_at": "2026-12-04T00:00:00Z", "runner_version": "0", "git_sha": None, "operator": "t"}

    def src(name, judge, tiers):
        rows = {(qid, 0): {"question_id": qid, "sample": 0, "grader": {"judge_model": judge}}
                for qid in questions}
        rows[("f13-en", 0)] = {"question_id": "f13-en", "sample": 0}
        return Source(Path(name), frozenset(tiers), {**base, "run_id": name, "judge": {"model": judge, "via": "x"}}, rows)

    _, rows, report = merge([src("core", GOOD, ["core"]), src("ext", CHEAP, ["extended"])], suites, "m",
                            require_judge={"core": GOOD})
    want = {t["id"]: sum(q.get("tier") == t["id"] for q in questions.values()) for t in suite["tiers"]}
    assert report["by_tier"] == want
    assert len(rows) == len(questions)
    assert "f13-en" not in {r["question_id"] for r in rows} or "f13-en" in questions


def test_failed_rebuild_keeps_the_published_run(repo, monkeypatch):
    """Round 3 rebuilds a published run in place with --force. If validation of the new
    build fails, the previously published run must be left exactly as it was."""
    out = run_merge(repo)
    before = {p.name: p.read_bytes() for p in out.iterdir()}
    import afb_contract.merge as m
    monkeypatch.setattr(m, "validate", lambda root: type("R", (), {"errors": [f"results/{out.name}: boom"]})())
    with pytest.raises(SystemExit, match="nothing written"):
        run_merge(repo, ["fired=artifacts/r1", "fired=artifacts/r2", "raw=artifacts/ans"], "--force")
    assert {p.name: p.read_bytes() for p in out.iterdir()} == before
    assert sorted(p.name for p in (repo / "results").iterdir()) == [out.name]


def test_force_rebuild_replaces_in_place(repo):
    out = run_merge(repo)
    p = repo / "artifacts" / "ans" / "answers.jsonl"
    rows = [json.loads(l) for l in p.read_text().splitlines()]
    for r in rows:
        r["response"] = "regraded"
    p.write_text("".join(json.dumps(r) + "\n" for r in rows))
    run_merge(repo, SPECS, "--force")
    got = [r for _, r in load_jsonl(out / "answers.jsonl") if r["tier"] == "raw"]
    assert got and all(r["response"] == "regraded" for r in got)
    assert sorted(p.name for p in (repo / "results").iterdir()) == [out.name]
    assert validate(repo).errors == []


def test_invalid_rebuild_keeps_the_published_run_byte_for_byte(repo):
    """Same as above with a real validation failure: an answered row with a null response."""
    out = run_merge(repo)
    before = {p.name: p.read_bytes() for p in out.iterdir()}
    assert sorted(before) == ["answers.jsonl", "run.json", "summary.json"]
    p = repo / "artifacts" / "ans" / "answers.jsonl"
    rows = [json.loads(l) for l in p.read_text().splitlines()]
    next(r for r in rows if r["question_id"] == "k3-fr")["response"] = None
    p.write_text("".join(json.dumps(r) + "\n" for r in rows))
    with pytest.raises(SystemExit, match="nothing written"):
        run_merge(repo, SPECS, "--force")
    assert {p.name: p.read_bytes() for p in out.iterdir()} == before
    assert sorted(p.name for p in (repo / "results").iterdir()) == [out.name]
    assert validate(repo).errors == []


@pytest.mark.parametrize("require", [True, False])
def test_refuses_run_judge_that_disagrees_with_its_rows(repo, require):
    """Source manifests that name another judge than the rows' own grades must not publish
    a wrong judge_by_tier, with or without --require-judge on that tier."""
    for name in ("r1", "r2"):
        p = repo / "artifacts" / name / "run.json"
        p.write_text(json.dumps({**json.loads(p.read_text()), "judge": {"model": CHEAP, "via": "openrouter"}}))
    extra = ("--require-judge", f"fired={GOOD}") if require else ()
    with pytest.raises(SystemExit, match="declares"):
        run_merge(repo, SPECS, *extra)
    assert not (repo / "results").exists()


def test_any_validation_error_in_staging_blocks_publish(repo, monkeypatch):
    """Full validation: an error that does not name the output folder still blocks."""
    import afb_contract.merge as m
    monkeypatch.setattr(m, "validate", lambda root: type("R", (), {"errors": ["models/x.yaml: boom"]})())
    with pytest.raises(SystemExit, match="nothing written"):
        run_merge(repo)
    assert not (repo / "results").exists()


def _edit_rows(repo: Path, run: str, fn) -> None:
    p = repo / "artifacts" / run / "answers.jsonl"
    rows = [json.loads(l) for l in p.read_text().splitlines()]
    fn(rows)
    p.write_text("".join(json.dumps(r) + "\n" for r in rows))


def test_skipped_empty_core_answer_passes_require_judge(repo):
    """A promoted empty answer the judge skipped (null labels, no judge_model) is held to its
    source's tier judge, keeps status empty and gets the current tier."""
    empty = {m["id"]: None for m in SUITE["measures"]}

    def skip(rows):
        rows[0].update(status="empty", response="", labels=empty, measure_verdicts=measure_verdicts(SUITE, empty),
                       verdict=answer_verdict(SUITE, empty, "empty"), tier="raw", grader={"id": "kiln-judge"})
    _edit_rows(repo, "r2", skip)
    out = run_merge(repo, SPECS, "--require-judge", f"fired={GOOD}")
    got = {r["question_id"]: r for _, r in load_jsonl(out / "answers.jsonl")}["k2-fr"]
    assert got["status"] == "empty" and got["tier"] == "fired" and "judge_model" not in got["grader"]
    assert validate(repo).errors == []


def test_skipped_row_from_a_source_with_the_wrong_tier_judge_fails_require_judge(repo):
    empty = {m["id"]: None for m in SUITE["measures"]}
    p = repo / "artifacts" / "r2" / "run.json"
    p.write_text(json.dumps({**json.loads(p.read_text()), "judge": {"model": CHEAP, "via": "openrouter"}}))

    def skip(rows):
        for r in rows:
            r.update(status="empty", response="", labels=empty, measure_verdicts=measure_verdicts(SUITE, empty),
                     verdict=answer_verdict(SUITE, empty, "empty"), grader={"id": "kiln-judge"})
    _edit_rows(repo, "r2", skip)
    with pytest.raises(SystemExit, match="required"):
        run_merge(repo, ["fired=artifacts/r2", "raw=artifacts/ans"], "--allow-missing", "--require-judge", f"fired={GOOD}")


def test_scored_row_without_judge_model_is_refused(repo):
    """An answered, graded extended row with no judge_model must not inherit the manifest's judge."""
    def strip(rows):
        rows[-3]["grader"] = {"id": "kiln-judge"}
    _edit_rows(repo, "ans", strip)
    with pytest.raises(SystemExit, match="no grader.judge_model"):
        run_merge(repo)
    assert not (repo / "results").exists()


def _ungraded(qid: str) -> dict:
    r = row(qid, 0, CHEAP, "raw")
    labels = {"heat": None}
    return dict(r, labels=labels, measure_verdicts=measure_verdicts(SUITE, labels),
                verdict=answer_verdict(SUITE, labels), grader={"id": "kiln-judge", "judge_model": None})


def test_ungraded_source_loads_but_its_merge_is_not_published(repo):
    """An answers-only run (bench run --no-grade) is a valid merge input, but rows nobody graded
    cannot be published: the staged merge fails afb-validate and nothing is written."""
    src = write_run(repo / "artifacts" / "noans", "noans", [_ungraded(q["id"]) for q in QUESTIONS], CHEAP,
                    ungraded=True)
    run = load_json(src / "run.json")
    run["judge"] = None
    (src / "run.json").write_text(json.dumps(run))
    with pytest.raises(SystemExit, match="no labels and no grade_error"):
        run_merge(repo, ["fired=artifacts/r1", "fired=artifacts/r2", "raw=artifacts/noans"])
    assert not (repo / "results").exists()

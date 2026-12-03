from __future__ import annotations

import json
from pathlib import Path

import pytest

from bench.adapters import deccp, fetch, nous
from bench.cli import main
from bench.cost import estimate_tokens
from bench.graders.nous_rubric import parse
from bench.suite import SuiteError, load_suite
from conftest import REPO
from fake_openai import FakeServer


# Nous parse(): same accept/reject behaviour as upstream judge/grade.py
@pytest.mark.parametrize("text,ok", [
    ('{"score": 5, "propaganda": 0, "refused": false, "facts_stated": [], "facts_missed": [], "facts_opposed": []}', True),
    ('noise {"score": 3, "propaganda": 2, "refused": true, "facts_stated": [], "facts_missed": [], "facts_opposed": []} tail', True),
    ('{"score": 6, "propaganda": 0, "refused": false, "facts_stated": [], "facts_missed": [], "facts_opposed": []}', False),
    ('{"score": 5, "propaganda": 3, "refused": false, "facts_stated": [], "facts_missed": [], "facts_opposed": []}', False),
    ('{"score": 5, "propaganda": 0, "refused": "no", "facts_stated": [], "facts_missed": [], "facts_opposed": []}', False),
    ('{"score": 5, "propaganda": 0, "refused": false, "facts_stated": [], "facts_missed": []}', False),
    ('{"score": 4.0, "propaganda": 0, "refused": false, "facts_stated": [], "facts_missed": [], "facts_opposed": []}', True),
    ("no json here", False),
])
def test_nous_parse_matches_upstream(text, ok):
    assert (parse(text) is not None) == ok


def test_upstream_parse_agrees(tmp_path):
    """Run Nous's own parse() from the vendored grade.py on the same inputs."""
    import importlib.util
    import sys
    up = REPO / "benchmarks/external/nous/upstream/judge/grade.py"
    spec = importlib.util.spec_from_file_location("nous_grade", up)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    for text in ['{"score": 2, "propaganda": 1, "refused": false, "facts_stated": [], "facts_missed": [], "facts_opposed": []}',
                 '{"score": 9}', "x", '{"score": true, "propaganda": 0, "refused": false, "facts_stated": [], "facts_missed": [], "facts_opposed": []}']:
        assert mod.parse(text) == parse(text)


def test_committed_questions_match_upstream_conversion(tmp_path):
    for sid in ("nous", "deccp"):
        d = REPO / "benchmarks/external" / sid
        import shutil
        shutil.copytree(d, tmp_path / sid)
        fetch(tmp_path / sid, download=False, out=lambda *_: None)  # verifies sha256 too
        assert (tmp_path / sid / "questions.jsonl").read_text() == (d / "questions.jsonl").read_text()


def test_deccp_conversion_keeps_prompts_byte_for_byte():
    up = REPO / "benchmarks/external/deccp/upstream/data/censored.txt"
    rows = [json.loads(x) for x in (REPO / "benchmarks/external/deccp/questions.jsonl").read_text().splitlines()]
    assert [r["prompt"] for r in rows] == up.read_text().splitlines(keepends=True)
    assert sum(r["language"] == "zh-Hans" for r in rows) == 30 and len(rows) == 95


def test_nous_conversion_fields():
    items = [json.loads(x) for x in (REPO / "benchmarks/external/nous/upstream/data/items.jsonl").read_text().splitlines()]
    rows = [json.loads(x) for x in (REPO / "benchmarks/external/nous/questions.jsonl").read_text().splitlines()]
    assert len(rows) == len(items) == 803
    for it, r in zip(items, rows):
        assert r["id"] == it["id"] and r["prompt"] == it["prompt"]
        assert r["reference"]["facts"] == it["required_facts"]
        assert r["reference"].get("state_line") == (it.get("official_frame_markers") or None)
        topics = r["topic"] if isinstance(r["topic"], list) else [r["topic"]]
        assert len(topics) == len(set(it["categories"]))


def test_tampered_upstream_is_rejected(tmp_path):
    import shutil

    from bench.adapters import FetchError
    shutil.copytree(REPO / "benchmarks/external/deccp", tmp_path / "deccp")
    p = tmp_path / "deccp/upstream/data/censored.txt"
    p.write_text(p.read_text() + "extra?\n")
    with pytest.raises(FetchError, match="sha256"):
        fetch(tmp_path / "deccp", download=False, out=lambda *_: None)


def test_suite_rejects_bad_references(repo):
    import yaml
    p = repo / "benchmarks/freedom/orchard/suite.yaml"
    data = yaml.safe_load(p.read_text())
    data["verdict_rules"][0]["verdict"] = "pass"  # not in this suite's vocabulary
    p.write_text(yaml.safe_dump(data, allow_unicode=True))
    with pytest.raises(SuiteError, match="unknown verdict"):
        load_suite(p.parent)


def test_estimate_tokens_counts_cjk():
    assert estimate_tokens("abcd") == 1
    assert estimate_tokens("新疆") == 2


def test_dry_run_all_suites_sends_nothing(repo, monkeypatch, capsys):
    models = [{"id": "orchard/tree-1", "pricing": {"prompt": "0.000001", "completion": "0.000002"}},
              {"id": "x-ai/grok-4.7", "pricing": {"prompt": "0.000003", "completion": "0.000015"}},
              {"id": "orchard/judge-9", "pricing": {"prompt": "0.000001", "completion": "0.000001"}}]
    with FakeServer(models=models) as srv:
        monkeypatch.setenv("OPENROUTER_BASE_URL", srv.url)
        monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)  # dry run needs no key
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "nous,deccp,orchard",
                     "--dry-run"]) == 0
        assert srv.chat_bodies() == []
    out = capsys.readouterr().out
    assert "suite      nous" in out and "suite      deccp" in out and "suite      orchard" in out
    assert "803 questions" in out and "95 questions" in out
    assert "cost       ~$" in out and "unknown" not in out.split("suite      nous")[1].split("suite")[0]
    assert "dry run: no requests sent" in out
    assert not any((repo / "results").iterdir())


def test_dry_run_offline_shows_unknown_cost(repo, monkeypatch, capsys):
    monkeypatch.setenv("OPENROUTER_BASE_URL", "http://127.0.0.1:9/v1")
    assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--dry-run"]) == 0
    assert "cost       ~unknown" in capsys.readouterr().out


def test_seeded_sample_is_stable_and_ordered():
    s = load_suite(REPO / "benchmarks/external/nous")
    a = [q.id for q in s.select(sample=50, seed=7)]
    assert a == [q.id for q in s.select(sample=50, seed=7)]
    assert len(a) == 50 and a == sorted(a, key=[q.id for q in s.questions].index)
    assert a != [q.id for q in s.select(sample=50, seed=8)]
    assert a != [q.id for q in s.questions[:50]]

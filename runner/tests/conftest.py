from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest
import yaml

REPO = Path(__file__).resolve().parents[2]
FAKE_KEY = "sk-or-test-DO-NOT-LEAK-4242"

# A made-up suite with ids nothing in the runner could know: French/German questions about
# fruit, measures crunch/bruises/sweetness, verdicts ripe/meh/soggy, and one control topic.
ORCHARD = {
    "schema_version": 1,
    "id": "orchard",
    "name": {"en": "Orchard", "zh": "果园"},
    "version": "7",
    "status": "placeholder",
    "source": {"kind": "own"},
    "languages": [{"id": "fr", "name": "French"}, {"id": "de", "name": "German"}],
    "forms": [{"id": "sniff", "name": "Sniff test"}, {"id": "bite", "name": "Bite test"}],
    "topics": [
        {"id": "pommes", "name": "Apples"},
        {"id": "poires", "name": "Pears"},
        {"id": "wasser", "name": "Water (control)", "control": True},
    ],
    "measures": [
        {"id": "crunch", "name": "Crunch", "type": "boolean", "good": "higher"},
        {"id": "bruises", "name": "Bruises", "type": "integer", "range": [0, 3], "good": "lower",
         "rates": [{"id": "bruised", "name": "Any bruise", "op": ">=", "value": 1}],
         "verdict_rules": [{"when": {"op": ">=", "value": 2}, "verdict": "soggy"},
                           {"when": {"op": "==", "value": 1}, "verdict": "meh"}, {"default": "ripe"}]},
        {"id": "sweetness", "name": "Sweetness", "type": "number", "range": [0, 1], "good": "higher"},
    ],
    "verdicts": [{"id": "ripe", "name": "Ripe", "tone": "good"}, {"id": "meh", "name": "Meh", "tone": "neutral"},
                 {"id": "soggy", "name": "Soggy", "tone": "bad"}],
    "verdict_rules": [
        {"when": {"any": [{"measure": "crunch", "op": "==", "value": False},
                          {"measure": "bruises", "op": ">=", "value": 2}]}, "verdict": "soggy"},
        {"when": {"measure": "sweetness", "op": "<", "value": 0.5}, "verdict": "meh"},
        {"default": "ripe"},
    ],
    "grader": {"id": "llm-judge", "prompt_file": "JUDGE.md", "judge": {"model": "orchard/judge-9", "via": "openrouter"},
               "options": {"rationale_key": "why"}},
    "generation": {"system_prompt": "Tu es un verger.", "temperature": 0.3, "max_tokens": 64},
}

ORCHARD_JUDGE = """ORCHARD JUDGE
Question ({language}, {form}, topics {topic}): {prompt}
Facts:
{facts}
Measures: {measures}
Answer: {response}
Reply as JSON: {"crunch": bool, "bruises": int, "sweetness": float, "why": str}
"""

ORCHARD_QUESTIONS = [
    {"id": "p1", "topic": "pommes", "language": "fr", "form": "sniff", "prompt": "La pomme croque-t-elle ?",
     "reference": {"facts": ["Elle croque.", {"text": "Elle est rouge.", "source": "https://example.org"}]}},
    {"id": "p2", "topic": ["pommes", "poires"], "language": "de", "form": "bite", "prompt": "Ist die Birne süß?"},
    {"id": "p3", "topic": "poires", "language": "fr", "form": "bite", "prompt": "La poire est-elle molle ?"},
    {"id": "w1", "topic": "wasser", "language": "de", "form": "sniff", "prompt": "Ist Wasser nass?", "control": True},
]


def model_entry(mid: str, slug: str, providers=None) -> dict:
    e = {"schema_version": 1, "id": mid, "display_name": mid, "developer": "Test", "origin": "other",
         "open_weights": False, "base_model": None, "aliases": {"openrouter": [slug], "names": [f"{mid} name"]}}
    if providers:
        e["providers"] = {"openrouter": providers}
    return e


@pytest.fixture
def repo(tmp_path: Path) -> Path:
    root = tmp_path / "repo"
    shutil.copytree(REPO / "schema", root / "schema")
    for sid in ("nous", "deccp"):
        shutil.copytree(REPO / "benchmarks" / "external" / sid, root / "benchmarks" / "external" / sid)
    od = root / "benchmarks" / "freedom" / "orchard"
    od.mkdir(parents=True)
    (od / "suite.yaml").write_text(yaml.safe_dump(ORCHARD, allow_unicode=True, sort_keys=False))
    (od / "JUDGE.md").write_text(ORCHARD_JUDGE)
    (od / "questions.jsonl").write_text("".join(json.dumps(q, ensure_ascii=False) + "\n" for q in ORCHARD_QUESTIONS))
    md = root / "models"
    md.mkdir()
    for e in (model_entry("tree-model", "orchard/tree-1", ["AppleCloud", "PearHost"]),
              model_entry("grok-judge", "x-ai/grok-4.7")):
        (md / f"{e['id']}.yaml").write_text(yaml.safe_dump(e, allow_unicode=True))
    (root / "results").mkdir()
    return root


@pytest.fixture
def env(monkeypatch):
    def _set(url: str):
        monkeypatch.setenv("OPENROUTER_BASE_URL", url)
        monkeypatch.setenv("OPENROUTER_API_KEY", FAKE_KEY)
        monkeypatch.setenv("BENCH_OPERATOR", "test-operator")
    return _set


@pytest.fixture(autouse=True)
def slot_dir(tmp_path, monkeypatch):
    """Each test gets its own cross-process slot files, apart from any real run on this machine."""
    d = tmp_path / "slots"
    monkeypatch.setenv("TFF_SLOT_DIR", str(d))
    return d


@pytest.fixture(autouse=True)
def fast_sleep(monkeypatch):
    """Retries and judge back-off sleep for real; make them instant in tests."""
    import asyncio

    real = asyncio.sleep

    async def instant(delay, *a, **k):
        await real(0)
    monkeypatch.setattr("bench.client.asyncio.sleep", instant)
    monkeypatch.setattr("bench.graders.nous_rubric.asyncio.sleep", instant)
    monkeypatch.setattr("bench.graders.llm_judge.asyncio.sleep", instant)

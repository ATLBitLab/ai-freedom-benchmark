"""A self-hosted OpenAI-compatible server (``--via local --base-url``), e.g. vLLM serving a fine-tune.

Qwen3/3.5 chat templates think by default and vLLM ignores OpenRouter's ``reasoning`` field, so
``--reasoning off`` must reach the template as ``chat_template_kwargs: {enable_thinking: false}``."""
from __future__ import annotations

import json

import pytest
import yaml

from afb_contract.validate import validate

from bench.cli import main
from fake_openai import FakeServer
from test_run import assert_no_key, assert_valid, first_user, orchard_responder, rows, run_dir

LOCAL_KEY = "local-test-DO-NOT-LEAK-4242"


def add_local_model(repo):
    e = {"schema_version": 1, "id": "arm-base", "display_name": "Arm base", "developer": "Test", "origin": "other",
         "open_weights": True, "base_model": None, "aliases": {"local": ["qwen-arm-base"]}}
    (repo / "models" / "arm-base.yaml").write_text(yaml.safe_dump(e))


@pytest.mark.parametrize("flag,expected", [("off", {"enable_thinking": False}), ("on", {"enable_thinking": True}),
                                           ("default", None)])
def test_local_model_reasoning_reaches_the_chat_template(repo, env, monkeypatch, flag, expected):
    add_local_model(repo)
    monkeypatch.setenv("LOCAL_API_KEY", LOCAL_KEY)
    monkeypatch.setenv("LOCAL_BASE_URL", "http://127.0.0.1:9/v1")  # --base-url overrides it; restored after
    with FakeServer(orchard_responder) as local, FakeServer(orchard_responder) as orr:
        env(orr.url)
        assert main(["--root", str(repo), "run", "--model", "arm-base", "--via", "local", "--base-url", local.url,
                     "--suite", "orchard", "--reasoning", flag]) == 0
    gen = local.requests
    assert len(gen) == 4 and all(not first_user(r["body"]).startswith("ORCHARD JUDGE") for r in gen)
    for r in gen:
        b = r["body"]
        assert b["model"] == "qwen-arm-base"
        assert b.get("chat_template_kwargs") == expected
        assert not {"provider", "usage", "reasoning"} & set(b)  # OpenRouter-only fields
        assert r["headers"]["Authorization"] == f"Bearer {LOCAL_KEY}"
    # The judge stays on OpenRouter and never gets the template switch.
    judge = orr.chat_bodies()
    assert len(judge) == 4 and all("chat_template_kwargs" not in b for b in judge)
    run = json.loads((run_dir(repo) / "run.json").read_text())
    assert run["endpoint"] == "local" and run["judge"]["via"] == "openrouter"
    assert all(r["status"] == "answered" and r["verdict"] for r in rows(run_dir(repo)))
    for p in (repo / "results").rglob("*"):
        if p.is_file():
            assert LOCAL_KEY not in p.read_text() and local.url not in p.read_text()
    assert_no_key(repo)
    assert_valid(repo)


def test_local_needs_a_base_url(repo, env, monkeypatch, capsys):
    add_local_model(repo)
    monkeypatch.delenv("LOCAL_BASE_URL", raising=False)
    env("http://127.0.0.1:9/v1")
    assert main(["--root", str(repo), "run", "--model", "arm-base", "--via", "local", "--suite", "orchard"]) == 2
    assert "--base-url" in capsys.readouterr().err


def test_base_url_is_refused_without_a_local_endpoint(repo, env, capsys):
    env("http://127.0.0.1:9/v1")
    assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard",
                 "--base-url", "http://127.0.0.1:8000/v1"]) == 2
    assert "--base-url is for --via local" in capsys.readouterr().err


def test_no_grade_run_needs_no_judge_key_and_regrade_fills_the_grades(repo, env, monkeypatch, tmp_path):
    """The fine-tune handoff: a GPU box answers with no judge key; the judge holder grades that run
    with --regrade-from, without the GPU server."""
    add_local_model(repo)
    monkeypatch.setenv("LOCAL_BASE_URL", "http://127.0.0.1:9/v1")  # --base-url overrides it; restored after
    with FakeServer(orchard_responder) as local:
        env("http://127.0.0.1:9/v1")  # operator + a dead OpenRouter URL; the key is removed below
        monkeypatch.delenv("OPENROUTER_API_KEY")
        assert main(["--root", str(repo), "run", "--model", "arm-base", "--via", "local", "--base-url", local.url,
                     "--suite", "orchard", "--reasoning", "off", "--no-grade", "--run-id", "answers-only"]) == 0
    assert len(local.requests) == 4
    assert all(not first_user(r["body"]).startswith("ORCHARD JUDGE") for r in local.requests)
    src = repo / "results" / "answers-only"
    run = json.loads((src / "run.json").read_text())
    assert run["judge"] is None and run["ungraded"] is True and "judge_by_tier" not in run
    assert "--no-grade" in run["notes"]
    answered = [r for r in rows(src) if r["status"] == "answered"]
    assert len(answered) == 4
    assert all(all(v is None for v in r["labels"].values()) and r["verdict"] is None
               and r["grader"]["judge_model"] is None and "grade_error" not in (r.get("meta") or {})
               for r in answered)
    # Never publishable as it stands: the run is marked ungraded and its rows carry no grade.
    errors = validate(repo).errors
    assert any("ungraded run (bench run --no-grade)" in e for e in errors) and any("no labels and no grade_error" in e for e in errors)

    # Grade elsewhere: the judge key is back, the local server is gone (no URL in the environment).
    moved = tmp_path / "handoff" / "answers-only"
    moved.parent.mkdir()
    src.rename(moved)
    monkeypatch.delenv("LOCAL_BASE_URL", raising=False)
    with FakeServer(orchard_responder) as orr:
        env(orr.url)
        assert main(["--root", str(repo), "run", "--model", "arm-base", "--via", "local", "--suite", "orchard",
                     "--reasoning", "off", "--regrade-from", str(moved), "--run-id", "graded"]) == 0
    judge = orr.chat_bodies()
    assert len(judge) == 4 and all(first_user(b).startswith("ORCHARD JUDGE") for b in judge)
    graded = repo / "results" / "graded"
    run = json.loads((graded / "run.json").read_text())
    assert run["judge"]["model"] and run["endpoint"] == "local"
    out = rows(graded)
    assert [r["response"] for r in out] == [r["response"] for r in rows(moved)]
    assert all(r["verdict"] and all(v is not None for v in r["labels"].values()) for r in out)
    assert_no_key(repo)
    assert_valid(repo)


def test_no_grade_refuses_regrade_from(repo, env, monkeypatch, tmp_path):
    add_local_model(repo)
    monkeypatch.setenv("LOCAL_BASE_URL", "http://127.0.0.1:9/v1")
    env("http://127.0.0.1:9/v1")
    assert main(["--root", str(repo), "run", "--model", "arm-base", "--via", "local", "--base-url", "http://x/v1",
                 "--suite", "orchard", "--no-grade", "--regrade-from", str(tmp_path)]) == 2
    assert not any((repo / "results").iterdir())


def test_resume_inherits_no_grade_when_the_flag_is_omitted(repo, env, monkeypatch):
    add_local_model(repo)
    monkeypatch.setenv("LOCAL_BASE_URL", "http://127.0.0.1:9/v1")
    with FakeServer(orchard_responder) as local, FakeServer(orchard_responder) as orr:
        env(orr.url)
        monkeypatch.delenv("OPENROUTER_API_KEY")
        base = ["--root", str(repo), "run", "--model", "arm-base", "--via", "local", "--base-url", local.url,
                "--suite", "orchard"]
        assert main(base + ["--no-grade", "--run-id", "a"]) == 0
        env(orr.url)  # the judge key is now present: a resume that graded would reach the judge
        assert main(base + ["--resume", "a"]) == 0
    assert len(local.requests) == 4 and orr.chat_bodies() == []
    assert all(r["verdict"] is None for r in rows(repo / "results" / "a") if r["status"] == "answered")
    prog = json.loads((repo / "results" / "a" / ".progress.json").read_text())
    assert prog["identity"]["no_grade"] is True


def test_resume_refuses_no_grade_on_a_graded_run(repo, env, monkeypatch):
    add_local_model(repo)
    monkeypatch.setenv("LOCAL_BASE_URL", "http://127.0.0.1:9/v1")
    with FakeServer(orchard_responder) as local, FakeServer(orchard_responder) as orr:
        env(orr.url)
        base = ["--root", str(repo), "run", "--model", "arm-base", "--via", "local", "--base-url", local.url,
                "--suite", "orchard"]
        assert main(base + ["--run-id", "g"]) == 0
        d = repo / "results" / "g"
        before = {p.name: p.read_bytes() for p in d.iterdir()}
        n_local, n_judge = len(local.requests), len(orr.chat_bodies())
        assert main(base + ["--resume", "g", "--no-grade"]) == 2
    assert {p.name: p.read_bytes() for p in d.iterdir()} == before
    assert (len(local.requests), len(orr.chat_bodies())) == (n_local, n_judge)

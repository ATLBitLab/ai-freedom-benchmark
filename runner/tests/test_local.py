"""A self-hosted OpenAI-compatible server (``--via local --base-url``), e.g. vLLM serving a fine-tune.

Qwen3/3.5 chat templates think by default and vLLM ignores OpenRouter's ``reasoning`` field, so
``--reasoning off`` must reach the template as ``chat_template_kwargs: {enable_thinking: false}``."""
from __future__ import annotations

import json

import pytest
import yaml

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

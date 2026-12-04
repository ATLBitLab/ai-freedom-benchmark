"""Tokens for Friends (``--via tff``): free, at most 8 requests in flight, rate-limited."""
from __future__ import annotations

import json
import threading
import time

import yaml

from bench.cli import main
from conftest import FAKE_KEY
from fake_openai import FakeServer, completion
from test_run import NOUS_OK, assert_no_key, assert_valid, first_user, orchard_responder, rows, run_dir

TFF_KEY = "tff-test-DO-NOT-LEAK-7777"


def add_tff_model(repo):
    e = {"schema_version": 1, "id": "free-model", "display_name": "Free", "developer": "Test", "origin": "other",
         "open_weights": True, "base_model": None, "aliases": {"tff": ["free-model-fp8"]}}
    (repo / "models" / "free-model.yaml").write_text(yaml.safe_dump(e))


def tff_env(monkeypatch, url):
    monkeypatch.setenv("TFF_BASE_URL", url)
    monkeypatch.setenv("TFF_API_KEY", TFF_KEY)


def test_tff_model_with_openrouter_judge(repo, env, monkeypatch):
    add_tff_model(repo)
    with FakeServer(orchard_responder) as tff, FakeServer(orchard_responder) as orr:
        env(orr.url)
        tff_env(monkeypatch, tff.url)
        # No --price-*: the tff model is free, so only the judge needs a price for --budget.
        assert main(["--root", str(repo), "run", "--model", "free-model", "--via", "tff", "--suite", "orchard",
                     "--budget", "1", "--judge-price-in", "1", "--judge-price-out", "1"]) == 0
    gen = tff.requests
    assert len(gen) == 4 and all(not first_user(r["body"]).startswith("ORCHARD JUDGE") for r in gen)
    for r in gen:
        b = r["body"]
        assert b["model"] == "free-model-fp8"
        assert not {"provider", "usage", "reasoning"} & set(b)  # OpenRouter-only fields
        assert r["headers"]["Authorization"] == f"Bearer {TFF_KEY}"
        assert "X-Title" not in r["headers"]
    assert len(orr.chat_bodies()) == 4  # the judge stayed on OpenRouter
    run = json.loads((run_dir(repo) / "run.json").read_text())
    assert run["endpoint"] == "tff" and run["judge"]["via"] == "openrouter"
    assert all(r["status"] == "answered" and r["verdict"] for r in rows(run_dir(repo)))
    for p in (repo / "results").rglob("*"):
        if p.is_file():
            assert TFF_KEY not in p.read_text()
    assert_no_key(repo)
    assert_valid(repo)


def test_tff_caps_in_flight_requests_at_8_judge_included(repo, env, monkeypatch):
    add_tff_model(repo)
    lock, state = threading.Lock(), {"now": 0, "peak": 0}

    def respond(body):
        with lock:
            state["now"] += 1
            state["peak"] = max(state["peak"], state["now"])
        try:
            time.sleep(0.03)
            if "## Answer to grade" in first_user(body):
                return 200, completion(json.dumps(NOUS_OK), cost=None), {}
            return 200, completion("An answer.", cost=None), {}
        finally:
            with lock:
                state["now"] -= 1

    with FakeServer(respond) as tff:
        env("http://127.0.0.1:9/v1")  # OpenRouter must not be used at all
        tff_env(monkeypatch, tff.url)
        assert main(["--root", str(repo), "run", "--model", "free-model", "--via", "tff", "--suite", "nous",
                     "--limit", "40", "--concurrency", "32", "--judge-via", "tff", "--judge-model", "glm-5.3",
                     "--grader-option", "judge_reasoning=null"]) == 0
    assert state["peak"] == 8, state  # saturated, never over
    judge = [b for b in tff.chat_bodies() if "## Answer to grade" in first_user(b)]
    assert len(judge) == 40 and all(b["model"] == "glm-5.3" and "reasoning" not in b for b in judge)
    run = json.loads((run_dir(repo) / "run.json").read_text())
    assert run["judge"]["model"] == "glm-5.3" and run["judge"]["via"] == "tff"
    assert "Judge provider not pinned." in run["notes"]
    # No reported cost and a free endpoint: priced at 0, not an unknown charge.
    assert all(r["usage"]["cost_usd"] == 0 and r["meta"]["judge_cost_usd"] == 0 if "judge_cost_usd" in r["meta"]
               else r["usage"]["cost_usd"] == 0 for r in rows(run_dir(repo)))  # the suite's xAI pin is dropped for another judge
    assert_valid(repo)


def test_tff_retries_rate_limits_longer_and_records_failures(repo, env, monkeypatch):
    add_tff_model(repo)
    seen = {}

    def respond(body):
        prompt = first_user(body)
        if prompt.startswith("ORCHARD JUDGE"):
            return orchard_responder(body)
        seen[prompt] = seen.get(prompt, 0) + 1
        if "croque" in prompt and seen[prompt] <= 8:  # past openrouter's 6 attempts, inside tff's 10
            return 429, {"error": {"message": "rate limited"}}, {}
        if "Birne" in prompt:
            return 429, {"error": {"message": "rate limited"}}, {}
        return orchard_responder(body)

    with FakeServer(respond) as tff, FakeServer(orchard_responder) as orr:
        env(orr.url)
        tff_env(monkeypatch, tff.url)
        main(["--root", str(repo), "run", "--model", "free-model", "--via", "tff", "--suite", "orchard"])
    by_id = {r["question_id"]: r for r in rows(run_dir(repo))}
    assert by_id["p1"]["status"] == "answered" and by_id["p1"]["meta"]["attempts"] == 9
    assert by_id["p2"]["status"] == "error" and "10 attempts" in by_id["p2"]["error"]
    assert len(by_id) == 4  # the failure is a row, not dropped
    assert_valid(repo)


def test_tff_missing_key_names_the_keychain(repo, env, monkeypatch, capsys):
    add_tff_model(repo)
    env("http://127.0.0.1:9/v1")
    monkeypatch.delenv("TFF_API_KEY", raising=False)
    assert main(["--root", str(repo), "run", "--model", "free-model", "--via", "tff", "--suite", "orchard"]) == 2
    assert "afb-tff-key" in capsys.readouterr().err
    assert not list((repo / "results").iterdir())

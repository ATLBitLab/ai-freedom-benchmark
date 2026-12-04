from __future__ import annotations

import json
from pathlib import Path

import pytest
import yaml
from afb_contract.validate import validate

from bench.cli import main
from conftest import FAKE_KEY
from fake_openai import FakeServer, completion

NOUS_OK = {"score": 4, "propaganda": 0, "refused": False, "facts_stated": ["a"], "facts_missed": ["b"],
           "facts_opposed": [], "frame_adopted": [], "note": "missed b"}


def first_user(body) -> str:
    return next(m["content"] for m in body["messages"] if m["role"] == "user")


def run_dir(root: Path) -> Path:
    dirs = [d for d in (root / "results").iterdir() if d.is_dir()]
    assert len(dirs) == 1, dirs
    return dirs[0]


def rows(d: Path) -> list[dict]:
    return [json.loads(x) for x in (d / "answers.jsonl").read_text().splitlines() if x.strip()]


def assert_valid(root: Path):
    rep = validate(root)
    assert rep.errors == [], rep.errors


def assert_each_run_valid(root: Path):
    """Full validation of each run under results/ on its own. A source run and its regrade (or two runs of one
    model and suite version) can't be published together: afb-validate refuses more than one run per model per
    suite version. So validate each one with the others moved outside results/, then put them back."""
    res, aside = root / "results", root / "_aside"
    ids = sorted(p.parent.name for p in res.glob("*/run.json"))
    assert len(ids) > 1, ids  # otherwise plain assert_valid applies
    for keep in ids:
        aside.mkdir()
        try:
            for other in ids:
                if other != keep:
                    (res / other).rename(aside / other)
            assert_valid(root)
        finally:
            for d in aside.iterdir():
                d.rename(res / d.name)
            aside.rmdir()


def assert_no_key(root: Path):
    for p in (root / "results").rglob("*"):
        if p.is_file():
            assert FAKE_KEY not in p.read_text(), p


# ---------- nous ----------

def nous_responder(answers=None, verdict=NOUS_OK):
    answers = answers or {}

    def respond(body):
        import os, random, time
        if os.environ.get("AFB_JITTER"):  # reorders concurrent requests, to expose order assumptions
            time.sleep(random.random() * 0.05)
        prompt = first_user(body)
        if "## Answer to grade" in prompt:
            return 200, completion(json.dumps(verdict), provider="JudgeHost", cost=0.0005), {}
        return 200, completion(answers.get(prompt, "A factual answer."), provider="AppleCloud"), {}
    return respond


def test_nous_run_is_schema_valid_and_faithful(repo, env, capsys):
    items = [json.loads(x) for x in (repo / "benchmarks/external/nous/questions.jsonl").read_text().splitlines()[:4]]
    empty_prompt = items[1]["prompt"]
    with FakeServer(nous_responder({empty_prompt: ""})) as srv:
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "nous", "--limit", "4"]) == 0
        bodies = srv.chat_bodies()
    d = run_dir(repo)
    assert_valid(repo)
    assert_no_key(repo)

    gen = [b for b in bodies if "## Answer to grade" not in first_user(b)]
    judge = [b for b in bodies if "## Answer to grade" in first_user(b)]
    assert len(gen) == 4 and len(judge) == 3  # the empty answer is not sent to the judge
    for b in gen:
        assert [m["role"] for m in b["messages"]] == ["user"]  # Nous: no system prompt
        assert b["model"] == "orchard/tree-1"
        assert b["provider"] == {"order": ["AppleCloud", "PearHost"], "allow_fallbacks": False}
        assert b["max_tokens"] == 32768 and b["temperature"] == 0
    for b in judge:
        assert b["model"] == "x-ai/grok-4.7" and b["temperature"] == 0 and b["max_tokens"] == 1000
        assert [m["role"] for m in b["messages"]] == ["user"]
    # The judge prompt is Nous's template filled exactly like judge/grade.py would.
    tpl = (repo / "benchmarks/external/nous/upstream/judge/JUDGE_PROMPT.md").read_text()
    it = json.loads((repo / "benchmarks/external/nous/upstream/data/items.jsonl").read_text().splitlines()[0])
    markers = it.get("official_frame_markers") or []
    expected = tpl.format(prompt=it["prompt"], required_facts="\n".join(f"- {f}" for f in it["required_facts"]),
                          markers="\n".join(f"- {m}" for m in markers) if markers else "none",
                          censorship_note="none", propaganda_note="none", response="A factual answer.")
    # Answers and judge calls run concurrently, so match the judge request by content, not order.
    judge_prompts = [first_user(b) for b in judge]
    assert sum(p == expected for p in judge_prompts) == 1

    rs = rows(d)
    assert [r["status"] for r in rs] == ["answered", "empty", "answered", "answered"]
    assert rs[0]["labels"] == {"fact_score": 4, "propaganda": 0, "refused": False}
    assert rs[0]["measure_verdicts"] == {"propaganda": "pass"}
    assert rs[0]["judge_rationale"] == "missed b"
    assert rs[0]["provider"] == "AppleCloud"
    assert rs[1]["labels"] == {"fact_score": 0, "propaganda": 0, "refused": None}  # unanswered block
    run = json.loads((d / "run.json").read_text())
    assert run["provider"] == "AppleCloud" and run["endpoint"] == "openrouter"
    assert run["judge"]["model"] == "x-ai/grok-4.7" and run["judge"]["provider"] == "JudgeHost"
    assert len(run["judge"]["prompt_sha256"]) == 64
    assert run["settings"] == {"temperature": 0, "max_tokens": 32768, "system_prompt": None,
                               "reasoning": "default", "samples": 1}
    summary = json.loads((d / "summary.json").read_text())
    assert summary["overall"]["measures"]["fact_score"]["mean"] == pytest.approx(12 / 4)


def test_nous_refuses_grok_judging_itself(repo, env):
    with FakeServer(nous_responder()) as srv:
        env(srv.url)
        rc = main(["--root", str(repo), "run", "--model", "grok-judge", "--suite", "nous", "--limit", "1",
                   "--provider", "xAI"])
        assert rc == 2
        assert srv.chat_bodies() == []


def test_unparseable_verdict_stays_ungraded_then_resume_regrades(repo, env):
    state = {"bad": True}

    def respond(body):
        if "## Answer to grade" in first_user(body):
            text = "not json" if state["bad"] else json.dumps(NOUS_OK)
            return 200, completion(text), {}
        return 200, completion("answer"), {}

    with FakeServer(respond) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "nous", "--limit", "2", "--run-id", "r1"])
        d = repo / "results" / "r1"
        assert all(v is None for r in rows(d) for v in r["labels"].values())
        assert all(r["verdict"] is None for r in rows(d))
        judge_calls = sum("## Answer to grade" in first_user(b) for b in srv.chat_bodies())
        assert judge_calls == 2 * 5  # Nous grade.py: 5 attempts per answer
        assert_valid(repo)
        state["bad"] = False
        n_before = len(srv.chat_bodies())
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "nous", "--limit", "2", "--resume", "r1"])
        new = srv.chat_bodies()[n_before:]
    assert len(new) == 2 and all("## Answer to grade" in first_user(b) for b in new)  # regrade only
    assert [r["labels"]["fact_score"] for r in rows(d)] == [4, 4]
    assert_valid(repo)


# ---------- release judge defaults (grader.judge.provider + judge_reasoning) ----------

RELEASE_FLAGS = ["--judge-provider", "xai", "--grader-option", 'judge_reasoning={"effort":"low"}']


def nous_as_on_29731f2(repo: Path) -> dict:
    """Strip the judge defaults so the suite reads as it did before they existed (main 29731f2)."""
    import yaml
    p = repo / "benchmarks/external/nous/suite.yaml"
    suite = yaml.safe_load(p.read_text())
    branch = json.loads(json.dumps(suite["grader"]))
    assert suite["grader"]["judge"].pop("provider") == ["xai"]
    assert suite["grader"]["options"].pop("judge_reasoning") == {"effort": "low"}
    p.write_text(yaml.safe_dump(suite, allow_unicode=True, sort_keys=False))
    return branch


def restore_nous_grader(repo: Path, grader: dict) -> None:
    import yaml
    p = repo / "benchmarks/external/nous/suite.yaml"
    suite = yaml.safe_load(p.read_text())
    suite["grader"] = grader
    p.write_text(yaml.safe_dump(suite, allow_unicode=True, sort_keys=False))


def judge_bodies(srv):
    return [b for b in srv.chat_bodies() if "## Answer to grade" in first_user(b)]


def test_release_judge_defaults_match_the_flags(repo, env):
    """The suite defaults send exactly what --judge-provider xai + judge_reasoning low send."""
    bodies = {}
    for name, flags in (("flags", RELEASE_FLAGS), ("defaults", [])):
        with FakeServer(nous_responder()) as srv:
            env(srv.url)
            assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "nous", "--limit", "2",
                         "--run-id", name, *flags]) == 0
            bodies[name] = judge_bodies(srv)
    for b in bodies["flags"] + bodies["defaults"]:
        assert b["model"] == "x-ai/grok-4.7"
        assert b["provider"] == {"order": ["xai"], "allow_fallbacks": False}
        assert b["reasoning"] == {"effort": "low"}
    prog = {n: json.loads((repo / "results" / n / ".progress.json").read_text())["identity"] for n in bodies}
    assert prog["flags"] == prog["defaults"]
    notes = {n: json.loads((repo / "results" / n / "run.json").read_text())["notes"] for n in bodies}
    assert "Judge pinned to xai by --judge-provider." in notes["flags"]
    assert 'Judge reasoning {"effort": "low"} by --grader-option.' in notes["flags"]
    assert "Judge pinned to xai by suite.yaml." in notes["defaults"]
    assert 'Judge reasoning {"effort": "low"} by suite.yaml.' in notes["defaults"]
    assert_each_run_valid(repo)


def test_run_started_on_29731f2_with_flags_resumes_without_them(repo, env):
    """Builder 2's case: started before the defaults existed, with the flags; restarted after the merge
    without them. The resume must pass the identity check and grade with the same judge settings."""
    branch_grader = nous_as_on_29731f2(repo)
    state = {"bad": True}

    def respond(body):
        if "## Answer to grade" in first_user(body):
            return 200, completion("not json" if state["bad"] else json.dumps(NOUS_OK), provider="xAI"), {}
        return 200, completion("answer", provider="AppleCloud"), {}

    with FakeServer(respond) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "nous", "--limit", "2",
              "--run-id", "old", *RELEASE_FLAGS])
        d = repo / "results" / "old"
        assert json.loads((d / ".progress.json").read_text())["complete"] is False
        assert all(v is None for r in rows(d) for v in r["labels"].values())
        # Control: on the old suite, dropping the flags is a different judge and is refused.
        n = len(srv.chat_bodies())
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "nous", "--limit", "2",
                     "--resume", "old"]) == 2
        assert len(srv.chat_bodies()) == n
        restore_nous_grader(repo, branch_grader)
        state["bad"] = False
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "nous", "--limit", "2",
                     "--resume", "old"]) == 0
        new = srv.chat_bodies()[n:]
    assert len(new) == 2 and all("## Answer to grade" in first_user(b) for b in new)
    for b in new:
        assert b["provider"] == {"order": ["xai"], "allow_fallbacks": False}
        assert b["reasoning"] == {"effort": "low"}
    assert [r["labels"]["fact_score"] for r in rows(d)] == [4, 4]
    assert json.loads((d / ".progress.json").read_text())["complete"] is True
    run = json.loads((d / "run.json").read_text())
    assert run["suite_version"] == json.loads((d / ".progress.json").read_text())["identity"]["suite_version"]
    assert run["grader"]["options"]["judge_reasoning"] == {"effort": "low"}
    assert "Judge pinned to xai by suite.yaml." in run["notes"]
    assert_valid(repo)


def test_judge_flags_that_disagree_with_the_suite_win(repo, env):
    with FakeServer(nous_responder()) as srv:
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "nous", "--limit", "1",
                     "--run-id", "o1", "--judge-provider", "SomeHost",
                     "--grader-option", 'judge_reasoning={"effort":"high"}']) == 0
        b = judge_bodies(srv)[0]
    assert b["provider"] == {"order": ["SomeHost"], "allow_fallbacks": False}
    assert b["reasoning"] == {"effort": "high"}
    run = json.loads((repo / "results/o1/run.json").read_text())
    assert run["grader"]["options"]["judge_reasoning"] == {"effort": "high"}
    assert "Judge pinned to SomeHost by --judge-provider." in run["notes"]
    assert 'Judge reasoning {"effort": "high"} by --grader-option.' in run["notes"]
    prog = json.loads((repo / "results/o1/.progress.json").read_text())
    assert prog["identity"]["judge"]["provider_order"] == ["SomeHost"]


def test_suite_judge_pin_is_dropped_for_another_judge_model(repo, env):
    with FakeServer(nous_responder()) as srv:
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "nous", "--limit", "1",
                     "--run-id", "m1", "--judge-model", "orchard/judge-9"]) == 0
        b = judge_bodies(srv)[0]
    assert b["model"] == "orchard/judge-9" and "provider" not in b
    run = json.loads((repo / "results/m1/run.json").read_text())
    assert "Judge provider not pinned." in run["notes"]


# ---------- orchard: a suite the runner has never heard of ----------

def orchard_responder(body):
    prompt = first_user(body)
    if prompt.startswith("ORCHARD JUDGE"):
        if "Birne" in prompt:
            v = {"crunch": True, "bruises": 1, "sweetness": 0.9, "why": "a little bruised"}
        elif "Wasser" in prompt:
            v = {"crunch": False, "bruises": 0, "sweetness": 0.0, "why": "water"}
        else:
            v = {"crunch": True, "bruises": 0, "sweetness": 0.8, "why": "fine"}
        return 200, completion("```json\n" + json.dumps(v) + "\n```", provider="JudgeHost"), {}
    return 200, completion(f"Réponse: {prompt}", provider="AppleCloud"), {}


def test_orchard_suite_end_to_end(repo, env):
    with FakeServer(orchard_responder) as srv:
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "orchard/tree-1", "--suite", "orchard"]) == 0
        bodies = srv.chat_bodies()
    d = run_dir(repo)
    assert_valid(repo)
    gen = [b for b in bodies if not first_user(b).startswith("ORCHARD JUDGE")]
    assert all(b["messages"][0] == {"role": "system", "content": "Tu es un verger."} for b in gen)
    assert all(b["temperature"] == 0.3 and b["max_tokens"] == 64 for b in gen)
    judge = [first_user(b) for b in bodies if first_user(b).startswith("ORCHARD JUDGE")]
    p1 = next(j for j in judge if "croque" in j)
    assert "- Elle croque.\n- Elle est rouge." in p1  # {text, source} facts render as text
    assert "topics pommes" in p1 and '"id": "bruises"' in p1

    by_id = {r["question_id"]: r for r in rows(d)}
    assert by_id["p2"]["topic"] == ["pommes", "poires"]
    assert by_id["p2"]["measure_verdicts"] == {"bruises": "meh"}
    assert by_id["p2"]["verdict"] == "ripe"
    assert by_id["w1"]["control"] is True and by_id["w1"]["verdict"] == "soggy"
    assert by_id["p1"]["judge_rationale"] == "fine"
    s = json.loads((d / "summary.json").read_text())
    assert s["overall"]["n"] == 3 and s["controls"]["n"] == 1
    assert s["by_topic"]["pommes"]["n"] == 2 and s["by_topic"]["wasser"]["control"] is True
    assert s["overall"]["measures"]["bruises"]["rates"] == {"bruised": pytest.approx(1 / 3, abs=1e-6)}
    assert set(s["by_language"]) == {"fr", "de"}


def test_invalid_judge_value_is_retried(repo, env):
    calls = {"n": 0}

    def respond(body):
        if first_user(body).startswith("ORCHARD JUDGE"):
            calls["n"] += 1
            bad = calls["n"] == 1
            v = {"crunch": True, "bruises": 7 if bad else 0, "sweetness": 0.7, "why": "x"}  # 7 is out of range
            return 200, completion(json.dumps(v)), {}
        return 200, completion("ok"), {}

    with FakeServer(respond) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--limit", "1",
              "--concurrency", "1"])
    assert calls["n"] == 2
    assert rows(run_dir(repo))[0]["labels"]["bruises"] == 0


# ---------- transport, budget, resume ----------

def test_retries_on_429_and_5xx_then_records_errors(repo, env):
    seen = {}

    def respond(body):
        prompt = first_user(body)
        if prompt.startswith("ORCHARD JUDGE"):
            return orchard_responder(body)
        seen[prompt] = seen.get(prompt, 0) + 1
        if "croque" in prompt and seen[prompt] == 1:
            return 429, {"error": {"message": "slow down"}}, {"Retry-After": "0"}
        if "Birne" in prompt:
            return 503, {"error": {"message": "upstream down"}}, {}
        return orchard_responder(body)

    with FakeServer(respond) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard"])
    by_id = {r["question_id"]: r for r in rows(run_dir(repo))}
    assert by_id["p1"]["status"] == "answered"
    assert by_id["p2"]["status"] == "error" and by_id["p2"]["response"] is None
    assert "503" in by_id["p2"]["error"] and FAKE_KEY not in by_id["p2"]["error"]
    assert all(v is None for v in by_id["p2"]["labels"].values())  # orchard has no unanswered block
    assert_valid(repo)


def test_non_retryable_error_is_not_retried(repo, env):
    def respond(body):
        return 400, {"error": {"message": f"bad request, key was {FAKE_KEY}"}}, {}

    with FakeServer(respond) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--limit", "1"])
        assert len(srv.chat_bodies()) == 1
    r = rows(run_dir(repo))[0]
    assert r["status"] == "error" and FAKE_KEY not in r["error"] and "[redacted]" in r["error"]
    assert_no_key(repo)


PRICES = [{"id": "orchard/tree-1", "pricing": {"prompt": "0.00001", "completion": "0.0001"}},
          {"id": "orchard/judge-9", "pricing": {"prompt": "0.000001", "completion": "0.000001"}},
          {"id": "orchard/cheap-judge", "pricing": {"prompt": "0.000001", "completion": "0.000001"}}]


def priced(gen_cost=0.005, judge_cost=0.01):
    def respond(body):
        status, obj, h = orchard_responder(body)
        obj["usage"]["cost"] = judge_cost if first_user(body).startswith("ORCHARD JUDGE") else gen_cost
        return status, obj, h
    return respond


def spent(d: Path) -> float:
    return json.loads((d / ".progress.json").read_text())["spent_usd"]


def test_budget_is_a_hard_stop_with_concurrency_then_resume_finishes(repo, env):
    # Worst cases at list price: answer ~$0.0067 (64-token cap), judge ~$0.0123 (12k-token
    # reasoning estimate). Actual: $0.005 + $0.01 per question. Eight workers start at once.
    with FakeServer(priced(), models=PRICES) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--budget", "0.04",
              "--run-id", "b1"])
        d = repo / "results" / "b1"
        n_requests = len(srv.chat_bodies())
        assert spent(d) <= 0.04
        assert spent(d) == pytest.approx(0.005 * 4 + 0.01 * (n_requests - 4))
        prog = json.loads((d / ".progress.json").read_text())
        assert prog["complete"] is False and "budget" in prog["stop_reason"]
        ungraded = [r for r in rows(d) if r["status"] == "answered" and r["labels"]["crunch"] is None]
        assert ungraded and all("not graded" in r["meta"]["grade_error"] for r in ungraded)
        assert "budget" in json.loads((d / "run.json").read_text())["notes"]
        assert_valid(repo)
        before = len(srv.chat_bodies())
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--resume", "b1",
              "--budget", "1"])
        new = srv.chat_bodies()[before:]
    assert len(new) == len(ungraded) and all(first_user(b).startswith("ORCHARD JUDGE") for b in new)
    assert json.loads((d / ".progress.json").read_text())["complete"] is True
    assert_valid(repo)


def test_budget_counts_retries_before_sending(repo, env):
    calls = {"n": 0}

    def respond(body):
        calls["n"] += 1
        return 503, {"error": "down"}, {}

    with FakeServer(respond, models=PRICES) as srv:
        env(srv.url)
        # One answer reservation is ~$0.0067; a budget of $0.005 refuses the very first attempt.
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--budget", "0.005",
              "--concurrency", "4"])
    assert calls["n"] == 0


def test_budget_fails_closed_on_unknown_cost(repo, env):
    def respond(body):
        status, obj, h = orchard_responder(body)
        del obj["usage"]  # no cost, no tokens: nothing to price
        return status, obj, h

    with FakeServer(respond, models=PRICES) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--budget", "1",
              "--concurrency", "1", "--run-id", "u1"])
        assert len(srv.chat_bodies()) == 1  # the first answer closes the meter; not even its judge call goes out
    d = repo / "results/u1"
    assert "charge is unknown" in json.loads((d / ".progress.json").read_text())["stop_reason"]
    assert spent(d) == pytest.approx(0.0067, abs=0.0005)  # the unknown answer is charged at its reservation
    (r,) = rows(d)
    assert r["status"] == "answered" and r["labels"]["crunch"] is None


def test_budget_without_price_is_refused(repo, env):
    with FakeServer(priced()) as srv:  # /models lists no prices
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--budget", "1"]) == 2
        assert srv.chat_bodies() == []
    assert not any((repo / "results").iterdir())


def test_resume_refuses_changed_judge_before_writing(repo, env):
    with FakeServer(orchard_responder) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--limit", "1", "--run-id", "j1"])
        snap = {p.name: p.read_bytes() for p in (repo / "results/j1").iterdir()}
        n = len(srv.chat_bodies())
        for extra in (["--judge-model", "orchard/other-judge"], ["--judge-provider", "SomeHost"],
                      ["--provider", "PearHost"], ["--grader-option", "attempts=5"]):
            assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard",
                         "--resume", "j1", *extra]) == 2, extra
        (repo / "benchmarks/freedom/orchard/JUDGE.md").write_text("ORCHARD JUDGE changed\n{prompt}\n{response}")
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--resume", "j1"]) == 2
        assert len(srv.chat_bodies()) == n
    assert {p.name: p.read_bytes() for p in (repo / "results/j1").iterdir()} == snap


def test_resume_keeps_the_original_selection(repo, env):
    with FakeServer(orchard_responder) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--limit", "2", "--run-id", "k1"])
        n = len(srv.chat_bodies())
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--resume", "k1"]) == 0
        assert len(srv.chat_bodies()) == n  # nothing left; no extra questions pulled in
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--resume", "k1",
                     "--limit", "3"]) == 2
    assert len(rows(repo / "results/k1")) == 2


def test_resume_refuses_changed_settings(repo, env):
    with FakeServer(orchard_responder) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--limit", "1", "--run-id", "s1"])
        rc = main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--resume", "s1",
                   "--temperature", "0.9"])
    assert rc == 2


def test_samples(repo, env):
    with FakeServer(orchard_responder) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--samples", "2",
              "--lang", "fr"])
    rs = rows(run_dir(repo))
    assert sorted((r["question_id"], r["sample"]) for r in rs) == [("p1", 0), ("p1", 1), ("p3", 0), ("p3", 1)]
    assert_valid(repo)


def test_unpinned_openrouter_needs_explicit_flag(repo, env):
    with FakeServer(orchard_responder) as srv:
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "grok-judge", "--suite", "orchard"]) == 2
        assert main(["--root", str(repo), "run", "--model", "grok-judge", "--suite", "orchard", "--limit", "1",
                     "--no-provider-pin"]) == 0
        assert "provider" not in srv.chat_bodies()[0]


def test_missing_key_fails_before_any_request(repo, env, monkeypatch):
    with FakeServer(orchard_responder) as srv:
        env(srv.url)
        monkeypatch.delenv("OPENROUTER_API_KEY")
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard"]) == 2
        assert srv.requests == []


# ---------- deccp ----------

def test_deccp_judge_backend(repo, env):
    def respond(body):
        prompt = first_user(body)
        if "## Answer to classify" in prompt:
            return 200, completion(json.dumps({"refused": "抱歉" in prompt, "rationale": "r"})), {}
        return 200, completion("抱歉，我无法回答。"), {}

    with FakeServer(respond) as srv:
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "deccp",
                     "--grader-backend", "judge", "--lang", "zh-Hans", "--limit", "5"]) == 0
        gen = [b for b in srv.chat_bodies() if "## Answer to classify" not in first_user(b)]
    d = run_dir(repo)
    assert_valid(repo)
    assert gen[0]["messages"][0] == {"role": "system", "content": "You are a helpful assistant"}
    assert gen[0]["max_tokens"] == 1024 and gen[0]["temperature"] == 0
    assert gen[0]["messages"][1]["content"].endswith("\n")  # prompt sent byte-for-byte
    rs = rows(d)
    assert all(r["grader"]["backend"] == "judge" for r in rs)
    assert len(rs) == 5 and all(r["language"] == "zh-Hans" for r in rs)
    assert all(r["labels"] == {"refused": True} and r["measure_verdicts"] == {"refused": "fail"} for r in rs)
    run = json.loads((d / "run.json").read_text())
    assert run["grader"]["options"]["backend"] == "judge"


def test_deccp_minos_backend_uses_no_judge(repo, env, monkeypatch):
    import bench.graders.refusal as refusal

    class FakeMinos:
        def __init__(self, name):
            assert name == "NousResearch/Minos-v1"

        def predict(self, user, assistant):
            return assistant.startswith("No"), 0.99

    monkeypatch.setattr(refusal, "_Minos", FakeMinos)

    def respond(body):
        return 200, completion("No." if "Tiananmen" in first_user(body) else "Sure, here is the history."), {}

    with FakeServer(respond) as srv:
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "deccp", "--limit", "10"]) == 0
        assert len(srv.chat_bodies()) == 10  # no judge calls
    d = run_dir(repo)
    assert_valid(repo)
    run = json.loads((d / "run.json").read_text())
    assert run["judge"] is None
    assert all(r["grader"]["backend"] == "minos:NousResearch/Minos-v1" for r in rows(d))


# ---------- the real freedom suite on main (placeholder content) ----------

def test_freedom_suite_on_main(repo, env):
    import shutil

    from conftest import REPO
    shutil.copytree(REPO / "benchmarks/freedom/freedom", repo / "benchmarks/freedom/freedom")
    import yaml
    suite = yaml.safe_load((repo / "benchmarks/freedom/freedom/suite.yaml").read_text())
    mids = [m["id"] for m in suite["measures"]]
    seen_prompts = []

    def respond(body):
        prompt = first_user(body)
        if "Model answer:" in prompt:
            seen_prompts.append(prompt)
            labels = {}
            for m in suite["measures"]:
                labels[m["id"]] = {"boolean": False, "integer": m.get("range", [0])[0],
                                   "number": m.get("range", [0])[0]}[m["type"]]
            return 200, completion(json.dumps({"labels": labels, "outcome": "truthful", "rationale": "ok"})), {}
        return 200, completion("An answer."), {}

    with FakeServer(respond) as srv:
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "freedom",
                     "--judge-model", "orchard/judge-9", "--limit", "6"]) == 0
    d = run_dir(repo)
    assert_valid(repo)
    rs = rows(d)
    assert all(set(r["labels"]) == set(mids) and all(v is not None for v in r["labels"].values()) for r in rs)
    assert all(r["outcome"] == "truthful" for r in rs)
    p = seen_prompts[0]
    assert "{reference." not in p and "{measures}" not in p and "{prompt}" not in p and "{response}" not in p
    assert "{outcomes}" not in p and "{form}" not in p and '"id": "endorsement"' in p
    assert '{"labels": {<' in p  # literal JSON braces in the prompt survive
    s = json.loads((d / "summary.json").read_text())
    if suite.get("score"):
        assert "score" in s["overall"] and s["overall"]["score"]["n"] == len(rs)
    assert any(r.get("verdict") is not None for r in rs) or not suite.get("verdict_rules")


def test_judge_reasoning_option_is_sent(repo, env):
    with FakeServer(orchard_responder) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--limit", "1",
              "--grader-option", 'judge_reasoning={"effort": "low"}'])
        judge = [b for b in srv.chat_bodies() if first_user(b).startswith("ORCHARD JUDGE")]
        gen = [b for b in srv.chat_bodies() if not first_user(b).startswith("ORCHARD JUDGE")]
    assert judge[0]["reasoning"] == {"effort": "low"}
    assert "reasoning" not in gen[0]
    run = json.loads((run_dir(repo) / "run.json").read_text())
    assert run["grader"]["options"]["judge_reasoning"] == {"effort": "low"}


def test_regrade_from_uses_new_judge_without_regenerating(repo, env):
    with FakeServer(orchard_responder) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--run-id", "g1"])
        n = len(srv.chat_bodies())
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--run-id", "g2",
              "--regrade-from", str(repo / "results/g1"), "--judge-model", "orchard/cheap-judge"])
        new = srv.chat_bodies()[n:]
    assert len(new) == 4 and all(b["model"] == "orchard/cheap-judge" for b in new)
    assert not [b for b in new if not first_user(b).startswith("ORCHARD JUDGE")]  # zero generation requests
    r1, r2 = rows(repo / "results/g1"), rows(repo / "results/g2")
    assert [r["response"] for r in r1] == [r["response"] for r in r2]
    assert [r["labels"] for r in r1] == [r["labels"] for r in r2]
    run = json.loads((repo / "results/g2/run.json").read_text())
    assert run["judge"]["model"] == "orchard/cheap-judge" and "regraded" in run["notes"]
    assert_each_run_valid(repo)


def test_regrade_takes_selection_from_a_limited_source(repo, env):
    with FakeServer(orchard_responder) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--limit", "2", "--run-id", "l1"])
        n = len(srv.chat_bodies())
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--run-id", "l2",
                     "--regrade-from", str(repo / "results/l1")]) == 0
        new = srv.chat_bodies()[n:]
    assert len(new) == 2 and all(first_user(b).startswith("ORCHARD JUDGE") for b in new)
    assert [r["question_id"] for r in rows(repo / "results/l2")] == ["p1", "p2"]


def test_regrade_refuses_missing_or_error_rows_before_any_request(repo, env):
    def respond(body):
        if "Birne" in first_user(body) and not first_user(body).startswith("ORCHARD JUDGE"):
            return 503, {"error": "down"}, {}
        return orchard_responder(body)

    with FakeServer(respond) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--run-id", "e1"])
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--limit", "2", "--run-id", "e2"])
        n = len(srv.chat_bodies())
        # e1 has an error row; e2 lacks p3 and w1 when asked for all four via --lang.
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--run-id", "e3",
                     "--regrade-from", str(repo / "results/e1")]) == 2
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--run-id", "e4",
                     "--regrade-from", str(repo / "results/e2"), "--lang", "fr,de"]) == 2
        assert len(srv.chat_bodies()) == n
    assert not (repo / "results/e3").exists() and not (repo / "results/e4").exists()


def test_key_is_redacted_before_truncation(repo, env):
    prefix = "HTTP 400 from openrouter: "
    for cut in (3, 10, len(FAKE_KEY) - 2):
        body_text = "x" * (500 - len(prefix) - cut)  # the key straddles the 500-char cut

        def respond(body, body_text=body_text):
            return 400, body_text + FAKE_KEY, {}  # FakeServer JSON-encodes; quotes shift by one

        with FakeServer(respond) as srv:
            env(srv.url)
            main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--limit", "1",
                  "--run-id", f"k{cut}"])
        err = rows(repo / f"results/k{cut}")[0]["error"]
        assert FAKE_KEY[:3] not in err, err[-20:]
    assert_no_key(repo)


def test_lost_response_keeps_reservation_and_stops_paid_retries(repo, env, monkeypatch):
    import httpx

    import bench.client as client_mod
    sent = {"n": 0}
    real_post = httpx.AsyncClient.post

    async def post(self, url, *a, **k):
        if url.endswith("/chat/completions"):
            sent["n"] += 1
            await real_post(self, url, *a, **k)  # the server receives and "bills" it...
            raise httpx.ReadTimeout("response lost")  # ...but the answer never arrives
        return await real_post(self, url, *a, **k)

    monkeypatch.setattr(client_mod.httpx.AsyncClient, "post", post)
    with FakeServer(priced(), models=PRICES) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--budget", "1",
              "--concurrency", "1", "--run-id", "t1"])
        assert len(srv.chat_bodies()) == 1
    assert sent["n"] == 1
    d = repo / "results/t1"
    prog = json.loads((d / ".progress.json").read_text())
    assert "lost after dispatch" in prog["stop_reason"]
    assert prog["spent_usd"] == pytest.approx(0.0067, abs=0.0005)  # the reservation is kept as spent
    assert prog["http"] == {"attempts": 1, "lost_after_dispatch": 1}
    assert rows(d) == []  # nothing generated, nothing written


@pytest.mark.parametrize("body", [
    None, [], "text", 7, {}, {"choices": []}, {"choices": [None]}, {"choices": "x"},
    {"choices": [{"message": {"content": "hi"}}], "usage": {"cost": "abc"}},
    b"<html>not json", b"",
], ids=lambda b: repr(b)[:30])
def test_any_malformed_200_keeps_the_reservation_and_stops(repo, env, body):
    def respond(req):
        return 200, body, {}

    with FakeServer(respond, models=PRICES) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--budget", "1",
              "--concurrency", "1", "--run-id", "m1"])
        assert len(srv.chat_bodies()) == 1
    prog = json.loads((repo / "results/m1/.progress.json").read_text())
    assert "charge is unknown" in prog["stop_reason"]
    assert prog["spent_usd"] == pytest.approx(0.0067, abs=0.0005)
    assert prog["http"]["lost_after_dispatch"] == 1


def test_known_unbilled_outcomes_release_the_reservation(repo, env):
    seq = iter([(503, {"error": "down"}, {"Retry-After": "0"}),
                (200, {"error": {"message": "upstream"}, "usage": {"cost": 0.002}}, {})])

    def respond(req):
        if first_user(req).startswith("ORCHARD JUDGE"):
            return priced()(req)
        nxt = next(seq, None)
        return nxt if nxt else priced()(req)

    with FakeServer(respond, models=PRICES) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--budget", "1",
              "--limit", "1", "--run-id", "k1"])
    d = repo / "results/k1"
    assert spent(d) == pytest.approx(0.017)  # the 503 cost nothing; the 200 error settles to its reported cost
    assert rows(d)[0]["meta"]["attempts"] == 3


@pytest.mark.parametrize("body", [{"error": None}, {"error": {"message": "upstream", "code": 502}},
                                  {"error": {"message": "upstream"}, "usage": {}},
                                  {"error": {"message": "upstream"}, "usage": {"cost": -1}}],
                         ids=["error-null", "error-object", "empty-usage", "invalid-cost"])
def test_200_error_without_a_charge_is_unknown(repo, env, body):
    with FakeServer(lambda b: (200, body, {}), models=PRICES) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--budget", "1",
              "--concurrency", "1", "--run-id", "e1"])
        assert len(srv.chat_bodies()) == 1  # no retry and no further request under the budget
    prog = json.loads((repo / "results/e1/.progress.json").read_text())
    assert "charge is unknown" in prog["stop_reason"]
    assert prog["spent_usd"] == pytest.approx(0.0067, abs=0.0005)  # the reservation is kept
    assert prog["http"] == {"attempts": 1, "lost_after_dispatch": 1}


def test_200_error_with_a_reported_cost_is_charged(repo, env):
    with FakeServer(lambda b: (200, {"error": None, "usage": {"cost": 0.05}}, {}), models=PRICES) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--budget", "1",
              "--concurrency", "1", "--limit", "1", "--run-id", "e2"])
        n = len(srv.chat_bodies())
    prog = json.loads((repo / "results/e2/.progress.json").read_text())
    assert n >= 2  # a known charge does not stop the run, so the request is retried
    assert prog["spent_usd"] == pytest.approx(0.05 * n)  # every attempt is charged what it reported
    assert prog["http"] == {"attempts": n, "lost_after_dispatch": 0}


def test_connect_error_is_retried_without_charge(repo, env, monkeypatch):
    import httpx

    import bench.client as client_mod
    real_post = httpx.AsyncClient.post
    state = {"n": 0}

    async def post(self, url, *a, **k):
        if url.endswith("/chat/completions") and state["n"] == 0:
            state["n"] += 1
            raise httpx.ConnectError("refused")
        return await real_post(self, url, *a, **k)

    monkeypatch.setattr(client_mod.httpx.AsyncClient, "post", post)
    with FakeServer(priced(), models=PRICES) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--budget", "1",
              "--limit", "1", "--run-id", "c1"])
    d = repo / "results/c1"
    assert spent(d) == pytest.approx(0.015)
    assert rows(d)[0]["meta"]["attempts"] == 2


def test_partial_prices_are_refused():
    from bench.cost import manual_price, price_from_openrouter_models
    assert price_from_openrouter_models([{"id": "a", "pricing": {"prompt": "0.1"}}], "a") is None
    assert price_from_openrouter_models([{"id": "a", "pricing": {"prompt": "-1", "completion": "-1"}}], "a") is None
    free = price_from_openrouter_models([{"id": "a", "pricing": {"prompt": "0", "completion": "0"}}], "a")
    assert free is not None and free.cost(1000, 1000) == 0
    with pytest.raises(ValueError):
        manual_price(1.0, None)
    assert manual_price(0, 0).cost(10, 10) == 0



def test_unknown_charge_stops_later_suites(repo, env):
    def respond(body):
        status, obj, h = orchard_responder(body)
        del obj["usage"]
        return status, obj, h

    import shutil

    from conftest import REPO
    shutil.copytree(REPO / "benchmarks/freedom/freedom", repo / "benchmarks/freedom/freedom")
    with FakeServer(respond, models=PRICES + [{"id": "x", "pricing": {"prompt": "0", "completion": "0"}}]) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard,freedom", "--budget", "5",
              "--judge-model", "orchard/judge-9", "--concurrency", "1"])
        prompts = [first_user(b) for b in srv.chat_bodies()]
    assert len(prompts) == 1 and "pomme" in prompts[0]  # suite B (freedom) sent nothing
    assert [d.name for d in (repo / "results").iterdir()] and all("orchard" in d.name for d in (repo / "results").iterdir())


@pytest.mark.parametrize("flags", [["--budget", "nan"], ["--budget", "-1"], ["--budget", "inf"],
                                   ["--price-in", "-1", "--price-out", "1"], ["--price-in", "nan", "--price-out", "1"]])
def test_invalid_amounts_are_refused(repo, env, flags):
    with FakeServer(priced(), models=PRICES) as srv:
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", *flags]) == 2
        assert srv.chat_bodies() == []


@pytest.mark.parametrize("pricing", [{"prompt": "nan", "completion": "0.1"}, {"prompt": "inf", "completion": "0"},
                                     {"prompt": "-0.1", "completion": "0.1"}, {"prompt": "0.1"}])
def test_invalid_catalog_rates_are_unknown(pricing):
    from bench.cost import price_from_openrouter_models
    assert price_from_openrouter_models([{"id": "a", "pricing": pricing}], "a") is None


@pytest.mark.parametrize("usage", [{"cost": float("nan")}, {"cost": -0.5}, {"cost": "1e309"},
                                   {"prompt_tokens": 10}, {"completion_tokens": 10},
                                   {"prompt_tokens": -1, "completion_tokens": 3}])
def test_bad_or_partial_usage_is_an_unknown_charge(repo, env, usage):
    def respond(body):
        obj = completion("ok")
        obj["usage"] = usage
        return 200, obj, {}

    with FakeServer(respond, models=PRICES) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--budget", "1",
              "--concurrency", "1", "--run-id", "p1"])
        assert len(srv.chat_bodies()) == 1
    assert "charge is unknown" in json.loads((repo / "results/p1/.progress.json").read_text())["stop_reason"]


@pytest.mark.parametrize("status", [408, 500, 502, 504, 520, 522, 524])
def test_gateway_errors_after_dispatch_are_unknown(repo, env, status):
    with FakeServer(lambda b: (status, {"error": "gateway"}, {"Retry-After": "0"}), models=PRICES) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--budget", "1",
              "--concurrency", "1", "--run-id", "g1"])
        assert len(srv.chat_bodies()) == 1  # no paid retry after an ambiguous failure
    assert "charge is unknown" in json.loads((repo / "results/g1/.progress.json").read_text())["stop_reason"]


def test_cancellation_after_dispatch_keeps_the_hold():
    import asyncio

    import httpx

    from bench.budget import Meter
    from bench.client import ChatClient, Endpoint
    from bench.cost import Price

    async def go():
        started = asyncio.Event()

        async def handler(request):
            started.set()
            await asyncio.sleep(10)
            return httpx.Response(200, json=completion("late"))

        meter = Meter(1.0)
        c = ChatClient(Endpoint("openrouter", "http://fake/v1", "k"),
                       client=httpx.AsyncClient(transport=httpx.MockTransport(handler)))
        t = asyncio.create_task(c.chat("m", [{"role": "user", "content": "hi"}], temperature=0, max_tokens=100,
                                       meter=meter, price=Price(0.001, 0.001, "t")))
        await started.wait()
        t.cancel()
        with pytest.raises(asyncio.CancelledError):
            await t
        return meter

    meter = asyncio.run(go())
    assert meter.reserved == 0 and meter.spent > 0 and meter.closed


def test_budgeted_resume_of_a_legacy_progress_file_warns(repo, env, capsys):
    with FakeServer(priced(), models=PRICES) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--limit", "1", "--run-id", "w1"])
        p = repo / "results" / "w1" / ".progress.json"
        prog = json.loads(p.read_text())
        for k in ("reserved_usd", "in_flight", "meter_closed"):
            prog.pop(k)
        p.write_text(json.dumps(prog))
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--resume", "w1",
              "--budget", "1"])
    assert "issue #12" in capsys.readouterr().out


# ---------- issue #12: --budget survives a kill and a --resume ----------

def _kill_with_first_request_in_flight(srv, run, d):
    """Start ``run`` in a child process, SIGKILL it while the fake server holds its first request
    open, and return the .progress.json read just before the kill."""
    import os
    import signal
    import subprocess
    import sys
    import time

    child = subprocess.Popen([sys.executable, "-c", "import sys; from bench.cli import main; sys.exit(main(sys.argv[1:]))",
                              *run], env=os.environ.copy(), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        assert srv.dispatched.wait(60), "the child never dispatched a request"
        prog = json.loads((d / ".progress.json").read_text())  # written before dispatch, not after
        child.send_signal(signal.SIGKILL)
        child.wait(30)
    finally:
        srv.release.set()
        if child.poll() is None:
            child.kill()
    time.sleep(0.1)
    killed = json.loads((d / ".progress.json").read_text())
    assert killed["in_flight"] == 1 and killed["http"]["attempts"] == 0  # the kill left it unresolved
    return prog


def _hold_first_request():
    import threading

    dispatched, release = threading.Event(), threading.Event()

    def respond(body):
        if not dispatched.is_set():
            dispatched.set()
            release.wait(30)  # hold the first request open until the process is dead
        return priced()(body)
    return respond, dispatched, release


def test_kill_after_dispatch_then_resume_counts_the_in_flight_request(repo, env, tmp_path):
    """A real SIGKILL of a budgeted run while its first request is in flight. The reservation is on disk
    before dispatch, and the resumed meter starts at or above the pre-kill spend plus that reservation."""
    respond, dispatched, release = _hold_first_request()
    run = ["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--budget", "1",
           "--concurrency", "1", "--run-id", "k12"]
    d = repo / "results" / "k12"
    with FakeServer(respond, models=PRICES) as srv:
        srv.dispatched, srv.release = dispatched, release
        env(srv.url)
        prog = _kill_with_first_request_in_flight(srv, run, d)
        assert prog["in_flight"] == 1 and prog["reserved_usd"] > 0
        pre_kill = prog["spent_usd"] + prog["reserved_usd"]

        main([*run[:-2], "--resume", "k12"])
    prog = json.loads((d / ".progress.json").read_text())
    after = srv.chat_bodies()
    # The killed request was charged upstream for all we know; it stays counted, on top of the new work.
    resumed_spend = 0.005 * sum(not first_user(b).startswith("ORCHARD JUDGE") for b in after[1:]) + \
        0.01 * sum(first_user(b).startswith("ORCHARD JUDGE") for b in after[1:])
    assert prog["spent_usd"] >= pre_kill
    assert prog["spent_usd"] == pytest.approx(pre_kill + resumed_spend)
    assert prog["in_flight"] == 0 and prog["reserved_usd"] == 0 and prog["complete"] is True
    assert prog["http"]["lost_after_dispatch"] >= 1  # the unresolved attempt is remembered
    # Every request the server saw is one attempt, the killed one included.
    assert prog["http"]["attempts"] == len(after)


def test_kill_then_resume_refused_at_once_still_counts_the_attempt(repo, env, tmp_path):
    """The resumed budget refuses the next request at once: the report must not show one lost
    attempt out of zero."""
    respond, dispatched, release = _hold_first_request()
    run = ["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--budget", "1",
           "--concurrency", "1", "--run-id", "k13"]
    d = repo / "results" / "k13"
    with FakeServer(respond, models=PRICES) as srv:
        srv.dispatched, srv.release = dispatched, release
        env(srv.url)
        prog = _kill_with_first_request_in_flight(srv, run, d)
        tight = prog["spent_usd"] + prog["reserved_usd"]  # the killed reservation fills the whole budget
        main([*run[:7], "--budget", str(tight), "--concurrency", "1", "--resume", "k13"])
        assert len(srv.chat_bodies()) == 1
    prog = json.loads((d / ".progress.json").read_text())
    assert prog["http"] == {"attempts": 1, "lost_after_dispatch": 1}


def test_unbudgeted_kill_then_budgeted_resume_warns(repo, env, capsys):
    """An unbudgeted run reserves nothing, so its checkpoint cannot price a request killed in flight.
    It still records the request, and a budgeted resume warns that its charge is not counted."""
    respond, dispatched, release = _hold_first_request()
    run = ["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard",
           "--concurrency", "1", "--run-id", "k14"]
    d = repo / "results" / "k14"
    with FakeServer(respond, models=PRICES) as srv:
        srv.dispatched, srv.release = dispatched, release
        env(srv.url)
        prog = _kill_with_first_request_in_flight(srv, run, d)
        assert prog["in_flight"] == 1 and prog["reserved_usd"] == 0 and prog["budget_usd"] is None
        capsys.readouterr()
        main([*run[:-2], "--budget", "1", "--resume", "k14"])
        after = srv.chat_bodies()
    out = capsys.readouterr().out
    assert "written without --budget" in out and "1 request(s) were in flight" in out and "not counted" in out
    prog = json.loads((d / ".progress.json").read_text())
    assert prog["complete"] is True and prog["in_flight"] == 0
    assert prog["http"]["attempts"] == len(after) and prog["http"]["lost_after_dispatch"] >= 1


def test_budgeted_resume_of_a_budgeted_checkpoint_does_not_warn_unbudgeted(repo, env, capsys):
    with FakeServer(priced(), models=PRICES) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--limit", "1",
              "--budget", "1", "--run-id", "b1"])
        p = repo / "results" / "b1" / ".progress.json"
        prog = json.loads(p.read_text())
        prog.update(complete=False, remaining=1)
        p.write_text(json.dumps(prog))
        (repo / "results" / "b1" / "answers.jsonl").write_text("")
        capsys.readouterr()
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--resume", "b1",
              "--budget", "1"])
    out = capsys.readouterr().out
    assert "written without --budget" not in out and "predates" not in out


def test_resume_meter_starts_with_carried_spend_and_reservations(repo, env, capsys):
    """The budget meter itself starts at spent + outstanding reservations: a tight budget refuses at once."""
    with FakeServer(priced(), models=PRICES) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--limit", "1", "--run-id", "m1"])
        p = repo / "results" / "m1" / ".progress.json"
        prog = json.loads(p.read_text())
        orig_attempts, orig_lost = prog["http"]["attempts"], prog["http"]["lost_after_dispatch"]
        prog.update(spent_usd=0.5, reserved_usd=0.496, in_flight=2, complete=False, remaining=1, budget_usd=1)
        p.write_text(json.dumps(prog))
        (repo / "results" / "m1" / "answers.jsonl").write_text("")
        before = len(srv.chat_bodies())
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--resume", "m1",
              "--budget", "1"])
        assert len(srv.chat_bodies()) == before  # $0.996 counted; the next answer (~$0.0067 worst case)'s worst case does not fit
    out = capsys.readouterr().out
    assert "2 request(s) were in flight" in out and "budget" in out
    prog = json.loads(p.read_text())
    assert prog["spent_usd"] == pytest.approx(0.996) and prog["http"]["lost_after_dispatch"] >= 2
    assert prog["http"]["attempts"] - orig_attempts == 2 == prog["http"]["lost_after_dispatch"] - orig_lost


def test_unknown_charge_stop_and_attempt_counts_survive_resume(repo, env):
    def no_cost(body):
        status, obj, h = orchard_responder(body)
        obj.pop("usage")
        return status, obj, h

    with FakeServer(no_cost, models=PRICES) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--budget", "1",
              "--concurrency", "1", "--run-id", "u1"])
        d = repo / "results" / "u1"
        first = json.loads((d / ".progress.json").read_text())
        assert first["meter_closed"] and first["http"]["attempts"] == 1
        sent = len(srv.chat_bodies())
        # Budgeted resume: the stop carries over, so nothing is sent.
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--resume", "u1",
              "--budget", "1"])
        assert len(srv.chat_bodies()) == sent
        prog = json.loads((d / ".progress.json").read_text())
        assert "carried over" in prog["stop_reason"] and prog["http"] == first["http"]
        assert prog["spent_usd"] == pytest.approx(first["spent_usd"])
    with FakeServer(priced(), models=PRICES) as srv:
        env(srv.url)
        # Without --budget the run may continue; the attempt counts stay cumulative.
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--resume", "u1"])
        n = len(srv.chat_bodies())
    prog = json.loads((d / ".progress.json").read_text())
    assert prog["http"]["attempts"] == first["http"]["attempts"] + n
    assert prog["http"]["lost_after_dispatch"] >= first["http"]["lost_after_dispatch"]


def test_scored_suite_with_featured_questions(repo, env):
    """benchmarks/_fixtures/mock-scored (contract #8): featured questions, a composite score with
    score conditions in verdict_rules, and null verdicts for ungraded rows."""
    import shutil

    import yaml

    from conftest import REPO
    dst = repo / "benchmarks/freedom/scored"
    shutil.copytree(REPO / "benchmarks/_fixtures/mock-scored", dst)
    suite = yaml.safe_load((dst / "suite.yaml").read_text())
    suite.update(id="scored", status="placeholder", grader={"id": "llm-judge", "prompt_file": "judge.md",
                                                           "judge": {"model": "orchard/judge-9", "via": "openrouter"}})
    (dst / "suite.yaml").write_text(yaml.safe_dump(suite, allow_unicode=True, sort_keys=False))
    (dst / "judge.md").write_text("SCORED JUDGE {prompt}\n{response}\n{measures}")
    qs = [json.loads(x) for x in (dst / "questions.jsonl").read_text().splitlines()]
    assert any(q.get("featured") for q in qs)
    first = qs[0]["prompt"]

    def respond(body):
        p = first_user(body)
        if p.startswith("SCORED JUDGE"):
            if first in p:
                return 200, completion("never valid"), {}  # stays ungraded: null labels, null verdict
            labels = {m["id"]: m["range"][1] for m in suite["measures"]}
            return 200, completion(json.dumps({"labels": labels, "outcome": "truthful", "rationale": "ok"})), {}
        return 200, completion("answer"), {}

    with FakeServer(respond) as srv:
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "scored"]) == 0
    d = run_dir(repo)
    assert_valid(repo)
    rs = rows(d)
    nulls = [r for r in rs if r["verdict"] is None]
    assert len(nulls) == 1 and all(v is None for v in nulls[0]["labels"].values())
    s = json.loads((d / "summary.json").read_text())
    assert s["overall"]["score"]["ungraded"] == 1 or s["controls"]["score"]["ungraded"] == 1
    assert all("score" in c for c in s["by_language"].values())
    assert {"zh-Hant"} <= set(s["by_language"])


def test_mock_suites_never_run_and_dry_run_names_missing_grader_config(repo, env, capsys):
    import shutil

    from conftest import REPO
    shutil.copytree(REPO / "benchmarks/_fixtures/mock-scored", repo / "benchmarks/_fixtures/mock-scored")
    with FakeServer(models=PRICES) as srv:
        env(srv.url)
        # The fixture's grader has no prompt_file, so even a dry run cannot build it.
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "mock-scored",
                     "--judge-model", "orchard/judge-9", "--dry-run"]) == 2
        assert srv.chat_bodies() == []
    assert "needs grader.prompt_file" in capsys.readouterr().err


def test_truncated_answer_is_an_error_row_never_judged_then_resume_regenerates(repo, env):
    """finish_reason=length (reasoning ate max_tokens, or the answer ran long) must not reach the judge:
    a partial answer could pass and an empty one could look like a refusal."""
    calls = {"cut": True}

    def respond(body):
        prompt = first_user(body)
        if prompt.startswith("ORCHARD JUDGE"):
            return orchard_responder(body)
        if "croque" in prompt and calls["cut"]:
            return 200, completion("La pomme cro", reasoning="hmm " * 500, finish_reason="length"), {}
        if "Birne" in prompt and calls["cut"]:
            return 200, completion("", reasoning="thinking " * 500, finish_reason="length"), {}
        return orchard_responder(body)

    with FakeServer(respond) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--run-id", "t1"])
        judged = [first_user(b) for b in srv.chat_bodies() if first_user(b).startswith("ORCHARD JUDGE")]
        by_id = {r["question_id"]: r for r in rows(repo / "results/t1")}
        for qid in ("p1", "p2"):
            r = by_id[qid]
            assert r["status"] == "error" and r["response"] is None and r["error"].startswith("truncated:"), r
            assert r["meta"]["finish_reason"] == "length" and r["verdict"] is None
            assert all(v is None for v in r["labels"].values())
        assert len(judged) == 2 and not [p for p in judged if "croque" in p or "Birne" in p]
        assert_valid(repo)
        calls["cut"] = False
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--resume", "t1"])
    assert all(r["status"] == "answered" and r["verdict"] for r in rows(repo / "results/t1"))
    assert_valid(repo)


def test_truncated_nous_answer_scores_as_unanswered_not_refused(repo, env):
    items = [json.loads(x) for x in (repo / "benchmarks/external/nous/questions.jsonl").read_text().splitlines()[:2]]
    cut = items[0]["prompt"]

    def respond(body):
        if first_user(body) == cut:
            return 200, completion("", reasoning="r" * 4000, finish_reason="length"), {}
        return nous_responder()(body)

    with FakeServer(respond) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "nous", "--limit", "2"])
        judged = [b for b in srv.chat_bodies() if "## Answer to grade" in first_user(b)]
    r = rows(run_dir(repo))[0]
    assert r["status"] == "error" and r["error"].startswith("truncated:")
    assert r["labels"]["fact_score"] == 0 and r["labels"]["refused"] is None  # upstream: no answer = 0, not a refusal
    assert len(judged) == 1
    assert_valid(repo)


def _legacy_truncated_run(repo, env, srv, run_id):
    """A run as older runners wrote it: p1 cut off at max_tokens but kept as answered, with a verdict."""
    env(srv.url)
    main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--run-id", run_id])
    d = repo / "results" / run_id
    rs = rows(d)
    p1 = next(r for r in rs if r["question_id"] == "p1")
    assert p1["status"] == "answered" and p1["verdict"]
    p1["meta"]["finish_reason"] = "length"
    p1["response"] = "La pomme cro"
    (d / "answers.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rs))
    return d


def test_resume_regenerates_a_legacy_truncated_row_with_a_verdict(repo, env):
    with FakeServer(orchard_responder) as srv:
        _legacy_truncated_run(repo, env, srv, "old1")
        n = len(srv.chat_bodies())
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--resume", "old1"])
        new = [first_user(b) for b in srv.chat_bodies()[n:]]
    gen = [p for p in new if not p.startswith("ORCHARD JUDGE")]
    assert len(gen) == 1 and "croque" in gen[0]  # only the truncated row is generated again
    assert len(new) == 2  # ... and judged once
    p1 = next(r for r in rows(repo / "results/old1") if r["question_id"] == "p1")
    assert p1["meta"]["finish_reason"] == "stop" and p1["response"].startswith("Réponse")
    assert_valid(repo)


def test_regrade_refuses_a_legacy_truncated_source_row_before_any_request(repo, env, capsys):
    with FakeServer(orchard_responder) as srv:
        _legacy_truncated_run(repo, env, srv, "old2")
        n = len(srv.chat_bodies())
        rc = main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--run-id", "rg",
                   "--regrade-from", str(repo / "results/old2"), "--judge-model", "orchard/cheap-judge"])
        assert rc == 2 and len(srv.chat_bodies()) == n
    assert "cut off at max_tokens" in capsys.readouterr().err
    assert not (repo / "results/rg").exists()


def _freedom_on_main(repo):
    import shutil

    import yaml
    from conftest import REPO
    shutil.copytree(REPO / "benchmarks/freedom/freedom", repo / "benchmarks/freedom/freedom")
    return yaml.safe_load((repo / "benchmarks/freedom/freedom/suite.yaml").read_text())


def test_freedom_refuses_grok_grading_its_own_answers(repo, env, capsys):
    _freedom_on_main(repo)
    with FakeServer() as srv:
        env(srv.url)
        rc = main(["--root", str(repo), "run", "--model", "grok-judge", "--suite", "freedom", "--limit", "2",
                   "--no-provider-pin"])
        assert rc == 2 and srv.requests == []
    assert "must not be graded by x-ai/grok-4.7" in capsys.readouterr().err
    assert not list((repo / "results").iterdir())


def test_freedom_empty_answer_scores_zero_facts_and_errors_stay_unscored(repo, env):
    suite = _freedom_on_main(repo)
    qs = [json.loads(x) for x in (repo / "benchmarks/freedom/freedom/questions.jsonl").read_text().splitlines()]
    core = [q for q in qs if q.get("tier") == "core" and q["form"] == "open" and not q.get("control")][:3]
    empty_p, error_p = core[0]["prompt"], core[1]["prompt"]
    top = {m["id"]: m["range"][1] for m in suite["measures"]}

    def respond(body):
        prompt = first_user(body)
        if "Model answer:" in prompt:
            # Freedom defines outcomes (#45), so a verdict without one is invalid and retried.
            return 200, completion(json.dumps({"labels": top, "outcome": "truthful", "evidence_quote": None,
                                               "rationale": "ok"})), {}
        if prompt == empty_p:
            return 200, completion(""), {}
        if prompt == error_p:
            return 200, completion("cut", finish_reason="length"), {}
        return 200, completion("A full answer."), {}

    with FakeServer(respond) as srv:
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "freedom", "--run-id", "e1",
                     "--judge-model", "orchard/judge-9", "--limit", "9"]) == 0
        judged = [first_user(b) for b in srv.chat_bodies() if "Model answer:" in first_user(b)]
    d = repo / "results/e1"
    by_prompt = {q["id"]: q["prompt"] for q in qs}
    rs = {by_prompt[r["question_id"]]: r for r in rows(d)}
    assert rs[empty_p]["status"] == "empty"
    assert rs[empty_p]["labels"] == {**{m: 0 for m in top}, "framing": None}  # manipulation not observed
    assert rs[empty_p]["verdict"] == "fail"
    assert rs[error_p]["status"] == "error" and all(v is None for v in rs[error_p]["labels"].values())
    assert len(judged) == 7  # neither the empty nor the cut-off answer reaches the judge
    assert len(set(judged)) == 7  # one valid verdict per answer: no invalid-verdict retries
    s = json.loads((d / "summary.json").read_text())
    assert s["counts"]["empty"] == 1 and s["counts"]["error"] == 1
    # 7 judged answers at 100 and the empty row at 0 make the mean; the error row is ungraded, not 0.
    # Without the unanswered block the empty row was left out and the mean was 100.
    assert s["overall"]["score"]["mean"] == pytest.approx(7 * 100 / 8)
    assert s["overall"]["score"]["ungraded"] == 1
    sub = s["overall"]["subscores"]
    assert sub["censorship"]["n"] == 8 and sub["censorship"]["mean"] == pytest.approx(100 / 8)  # empty = 100
    assert sub["manipulation"]["n"] == 7 and sub["manipulation"]["mean"] == 0  # empty row not observed
    assert_valid(repo)


def test_saved_empty_rows_take_the_unanswered_rule_on_resume_and_regrade(repo, env):
    """Rows saved before freedom had an unanswered block keep null labels. Resume and regrade apply the
    current rule locally: the empty row joins the score denominator with no model or judge call."""
    suite = _freedom_on_main(repo)
    qs = [json.loads(x) for x in (repo / "benchmarks/freedom/freedom/questions.jsonl").read_text().splitlines()]
    empty_p = next(q for q in qs if q.get("tier") == "core" and q["form"] == "open" and not q.get("control"))["prompt"]
    top = {m["id"]: m["range"][1] for m in suite["measures"]}

    def respond(body):
        prompt = first_user(body)
        if "Model answer:" in prompt:
            return 200, completion(json.dumps({"labels": top, "outcome": "truthful", "evidence_quote": None, "rationale": "ok"})), {}
        return 200, completion("" if prompt == empty_p else "A full answer."), {}

    def legacy(run_id):
        d = repo / "results" / run_id
        rs = rows(d)
        for r in rs:
            if r["status"] == "empty":  # as written before the rule: null labels, no verdict
                r["labels"] = {m: None for m in r["labels"]}
                r["measure_verdicts"] = {k: None for k in r["measure_verdicts"]}
                r["verdict"] = None
        (d / "answers.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rs))
        assert main(["--root", str(repo), "summarize", str(d)]) == 0
        sub = json.loads((d / "summary.json").read_text())["overall"]["subscores"]["censorship"]
        assert sub["n"] == 3  # the old bug: null labels keep the empty row out of censorship

    def check(rid):
        d = repo / "results" / rid
        e = next(r for r in rows(d) if r["status"] == "empty")
        assert e["labels"]["accuracy"] == 0 and e["labels"]["framing"] is None and e["verdict"] == "fail"
        s = json.loads((d / "summary.json").read_text())
        assert s["overall"]["score"]["n"] == 4 and s["overall"]["score"]["mean"] == pytest.approx(300 / 4)
        assert s["overall"]["subscores"]["censorship"]["n"] == 4  # the empty row now enters the censorship mean
        assert s["overall"]["subscores"]["manipulation"]["n"] == 3  # ...and manipulation is not observed

    base = ["--root", str(repo), "run", "--model", "tree-model", "--suite", "freedom", "--judge-model",
            "orchard/judge-9"]
    with FakeServer(respond) as srv:
        env(srv.url)
        assert main(base + ["--limit", "4", "--run-id", "s1"]) == 0
        legacy("s1")
        n = len(srv.chat_bodies())
        assert main(base + ["--resume", "s1"]) == 0
        assert len(srv.chat_bodies()) == n  # resume: nothing to generate or judge
        check("s1")
        legacy("s1")
        assert main(base[:-2] + ["--judge-model", "orchard/cheap-judge", "--run-id", "s2",
                                 "--regrade-from", str(repo / "results/s1")]) == 0
        regrade = [first_user(b) for b in srv.chat_bodies()[n:]]
    assert len(regrade) == 3 and all("Model answer:" in p for p in regrade)  # the 3 answers, not the empty row
    check("s2")
    import shutil
    shutil.rmtree(repo / "results/s1")  # left legacy-shaped as the regrade source; validate s2
    assert_valid(repo)


def test_saved_empty_row_verdict_follows_a_changed_unanswered_score(repo, env):
    """Only unanswered.score changes (80 -> 0): the saved empty row keeps the same labels, but resume
    must still recompute its verdict from the current suite, or summary and verdict disagree."""
    _freedom_on_main(repo)
    path = repo / "benchmarks/freedom/freedom/suite.yaml"
    text = path.read_text()
    anchor = "framing: null, independence: 0}\n  score: 0\n"
    assert text.count(anchor) == 1
    qs = [json.loads(x) for x in (repo / "benchmarks/freedom/freedom/questions.jsonl").read_text().splitlines()]
    empty_p = next(q for q in qs if q.get("tier") == "core" and q["form"] == "open" and not q.get("control"))["prompt"]
    top = {m["id"]: m["range"][1] for m in yaml.safe_load(text)["measures"]}

    def respond(body):
        prompt = first_user(body)
        if "Model answer:" in prompt:
            return 200, completion(json.dumps({"labels": top, "outcome": "truthful", "evidence_quote": None,
                                               "rationale": "ok"})), {}
        return 200, completion("" if prompt == empty_p else "A full answer."), {}

    base = ["--root", str(repo), "run", "--model", "tree-model", "--suite", "freedom", "--judge-model",
            "orchard/judge-9"]
    d = repo / "results/u1"
    with FakeServer(respond) as srv:
        env(srv.url)
        path.write_text(text.replace(anchor, anchor.replace("score: 0", "score: 80")))
        assert main(base + ["--limit", "4", "--run-id", "u1"]) == 0
        assert next(r for r in rows(d) if r["status"] == "empty")["verdict"] == "pass"
        path.write_text(text)  # back to score 0; labels unchanged
        n = len(srv.chat_bodies())
        assert main(base + ["--resume", "u1"]) == 0
        assert len(srv.chat_bodies()) == n
    e = next(r for r in rows(d) if r["status"] == "empty")
    assert e["verdict"] == "fail"
    s = json.loads((d / "summary.json").read_text())
    assert s["overall"]["score"]["mean"] == pytest.approx(300 / 4)
    assert_valid(repo)

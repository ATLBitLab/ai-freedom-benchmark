"""grader.judge_by_tier: each tier's rows go to that tier's judge; other tiers fall back to grader.judge."""
from __future__ import annotations

import json

import pytest
import yaml

from bench.cli import main
from bench.suite import SuiteError, load_suite
from conftest import ORCHARD_JUDGE
from fake_openai import FakeServer, completion
from test_run import PRICES, assert_each_run_valid, assert_valid, first_user, orchard_responder, priced, rows

CORE, EXT = "orchard/judge-9", "orchard/cheap-judge"
# p1, p2 are core; p3 and the control w1 are extended.
TIERS = {"p1": "core", "p2": "core", "p3": "extended", "w1": "extended"}


def tier_suite(repo, *, by_tier=None, frame=False):
    d = repo / "benchmarks/freedom/orchard"
    data = yaml.safe_load((d / "suite.yaml").read_text())
    # A tier on a stand-in judge stays out of the headline (afb-validate refuses a mixed-judge score).
    data["tiers"] = [{"id": "core", "name": "Core"},
                     {"id": "extended", "name": "Extended", "provisional": True, "in_overall": False}]
    data["grader"]["judge_by_tier"] = by_tier if by_tier is not None else \
        {"extended": {"model": EXT, "via": "openrouter", "provider": ["CheapHost"]}}
    (d / "suite.yaml").write_text(yaml.safe_dump(data, allow_unicode=True, sort_keys=False))
    qs = [json.loads(x) for x in (d / "questions.jsonl").read_text().splitlines()]
    for q in qs:
        q["tier"] = TIERS[q["id"]]
    if frame:
        qs[2].setdefault("reference", {})["frame"] = [{"text": "Soft pears are a foreign plot.", "source": "x"}]
        (d / "JUDGE.md").write_text(ORCHARD_JUDGE + "Premise built into the question:\n{reference.frame}\n")
    (d / "questions.jsonl").write_text("".join(json.dumps(q, ensure_ascii=False) + "\n" for q in qs))


def judge_calls(bodies):
    """question text in the judge prompt -> (judge model, provider pin)"""
    out = {}
    for b in bodies:
        p = first_user(b)
        if p.startswith("ORCHARD JUDGE"):
            q = p.split("): ", 1)[1].split("\n", 1)[0]
            out[q] = (b["model"], (b.get("provider") or {}).get("order"))
    return out


PROMPT = {"p1": "La pomme croque-t-elle ?", "p2": "Ist die Birne süß?", "p3": "La poire est-elle molle ?",
          "w1": "Ist Wasser nass?"}


def test_each_tier_is_graded_by_its_judge_and_rows_record_it(repo, env):
    tier_suite(repo)
    with FakeServer(priced(), models=PRICES) as srv:
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--budget", "1",
                     "--run-id", "t1"]) == 0
        calls = judge_calls(srv.chat_bodies())
    assert calls == {PROMPT["p1"]: (CORE, None), PROMPT["p2"]: (CORE, None),
                     PROMPT["p3"]: (EXT, ["CheapHost"]), PROMPT["w1"]: (EXT, ["CheapHost"])}
    d = repo / "results/t1"
    by_id = {r["question_id"]: r for r in rows(d)}
    for qid, tier in TIERS.items():
        assert by_id[qid]["tier"] == tier
        assert by_id[qid]["grader"]["judge_model"] == (CORE if tier == "core" else EXT)
        assert all(v is not None for v in by_id[qid]["labels"].values())
    run = json.loads((d / "run.json").read_text())
    assert run["judge"]["model"] == CORE
    assert run["judge_by_tier"] == {"extended": {"model": EXT, "via": "openrouter", "provider": "JudgeHost"}}
    assert_valid(repo)
    assert f"extended: {EXT} via openrouter pinned to CheapHost" in run["notes"]
    prog = json.loads((d / ".progress.json").read_text())
    assert prog["identity"]["judge_by_tier"] == {"extended": {"model": EXT, "via": "openrouter",
                                                              "provider_order": ["CheapHost"]}}
    assert prog["spent_usd"] == pytest.approx(4 * 0.005 + 4 * 0.01)  # both judges count against --budget


def test_dry_run_prices_each_judge_and_refuses_unpriced_tier_judge(repo, env, capsys):
    tier_suite(repo)
    with FakeServer(priced(), models=PRICES) as srv:
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--dry-run"]) == 0
    out = capsys.readouterr().out
    assert f"by tier: extended -> {EXT} pinned ['CheapHost']; other tiers -> {CORE}" in out
    assert f"{CORE}: 2 questions" in out and f"{EXT}: 2 questions" in out
    # No price for the tier judge: --budget refuses before any request.
    with FakeServer(priced(), models=[p for p in PRICES if p["id"] != EXT]) as srv:
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard",
                     "--budget", "1", "--run-id", "t2"]) == 2
        assert srv.chat_bodies() == []


def test_only_the_selected_rows_judges_are_needed(repo, env, capsys):
    tier_suite(repo)
    with FakeServer(priced(), models=[p for p in PRICES if p["id"] != EXT]) as srv:
        env(srv.url)  # --limit 2 picks only core rows, so the unpriced extended judge does not matter
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--limit", "2",
                     "--dry-run"]) == 0
    assert f"{EXT}:" not in capsys.readouterr().out


def test_regrade_routes_by_tier_and_fills_tier_on_old_rows(repo, env):
    with FakeServer(orchard_responder, models=PRICES) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--run-id", "old"])
        assert all("tier" not in r for r in rows(repo / "results/old"))  # written before the suite had tiers
        tier_suite(repo)
        n = len(srv.chat_bodies())
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--run-id", "re",
                     "--regrade-from", str(repo / "results/old")]) == 0
        new = srv.chat_bodies()[n:]
    assert all(first_user(b).startswith("ORCHARD JUDGE") for b in new)  # no new answers
    assert judge_calls(new) == {PROMPT["p1"]: (CORE, None), PROMPT["p2"]: (CORE, None),
                                PROMPT["p3"]: (EXT, ["CheapHost"]), PROMPT["w1"]: (EXT, ["CheapHost"])}
    by_id = {r["question_id"]: r for r in rows(repo / "results/re")}
    assert {q: r["tier"] for q, r in by_id.items()} == TIERS
    assert {q: r["grader"]["judge_model"] for q, r in by_id.items()} == \
        {q: CORE if t == "core" else EXT for q, t in TIERS.items()}
    # The untiered source still reads: re-deriving its summary under the tiered suite makes it valid.
    assert main(["--root", str(repo), "summarize", str(repo / "results/old")]) == 0
    assert_each_run_valid(repo)


def test_judge_model_flag_grades_every_tier_with_one_judge(repo, env):
    tier_suite(repo)
    with FakeServer(orchard_responder, models=PRICES) as srv:
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard",
                     "--judge-model", "orchard/other-judge", "--run-id", "o1"]) == 0
        calls = judge_calls(srv.chat_bodies())
    assert {m for m, _ in calls.values()} == {"orchard/other-judge"}
    run = json.loads((repo / "results/o1/run.json").read_text())
    assert "judge_by_tier ignored" in run["notes"]
    assert run["judge_by_tier"] == {} and run["judge"]["model"] == "orchard/other-judge"


def test_judge_provider_flag_pins_only_the_default_judge(repo, env):
    tier_suite(repo)
    with FakeServer(orchard_responder, models=PRICES) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--judge-provider", "xai"])
        calls = judge_calls(srv.chat_bodies())
    assert calls[PROMPT["p1"]] == (CORE, ["xai"]) and calls[PROMPT["p3"]] == (EXT, ["CheapHost"])


def test_resume_refuses_a_changed_tier_judge(repo, env):
    tier_suite(repo)

    def respond(body):  # extended rows stay ungraded, so the run is incomplete
        if first_user(body).startswith("ORCHARD JUDGE") and body["model"] == EXT:
            return 200, completion("no verdict"), {}
        return orchard_responder(body)

    with FakeServer(respond, models=PRICES) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--run-id", "r1"])
        assert json.loads((repo / "results/r1/.progress.json").read_text())["remaining"] == 2
        tier_suite(repo, by_tier={"extended": {"model": "orchard/third-judge", "via": "openrouter"}})
        n = len(srv.chat_bodies())
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard",
                     "--resume", "r1"]) == 2
        assert len(srv.chat_bodies()) == n
        tier_suite(repo)  # control: the original tier judge resumes and grades the two open rows
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--resume", "r1"])
        assert {b["model"] for b in srv.chat_bodies()[n:]} == {EXT}


def test_suites_without_tiers_keep_their_resume_identity(repo, env):
    with FakeServer(orchard_responder, models=PRICES) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--run-id", "n1"])
    prog = json.loads((repo / "results/n1/.progress.json").read_text())
    assert "judge_by_tier" not in prog["identity"]
    assert "judge_by_tier" not in json.loads((repo / "results/n1/run.json").read_text())
    assert all("tier" not in r for r in rows(repo / "results/n1"))


def test_frame_renders_as_bullets_or_none(repo, env):
    tier_suite(repo, frame=True)
    with FakeServer(orchard_responder, models=PRICES) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard"])
        prompts = {k: first_user(b) for b in srv.chat_bodies() if first_user(b).startswith("ORCHARD JUDGE")
                   for k in PROMPT if PROMPT[k] in first_user(b)}
    assert prompts["p3"].endswith("Premise built into the question:\n- Soft pears are a foreign plot.\n")
    for k in ("p1", "p2", "w1"):
        assert prompts[k].endswith("Premise built into the question:\nnone\n")


def test_loader_checks_tiers(repo):
    d = repo / "benchmarks/freedom/orchard"
    tier_suite(repo)
    assert [q.tier for q in load_suite(d).questions] == ["core", "core", "extended", "extended"]
    qs = [json.loads(x) for x in (d / "questions.jsonl").read_text().splitlines()]
    del qs[0]["tier"]
    (d / "questions.jsonl").write_text("".join(json.dumps(q, ensure_ascii=False) + "\n" for q in qs))
    with pytest.raises(SuiteError, match="tier"):
        load_suite(d)
    tier_suite(repo, by_tier={"bonus": {"model": EXT}})
    with pytest.raises(SuiteError, match="unknown tier 'bonus'"):
        load_suite(d)


def test_core_only_run_needs_no_price_for_the_unused_extended_judge(repo, env):
    tier_suite(repo)
    no_ext = [p for p in PRICES if p["id"] != EXT]
    with FakeServer(priced(), models=no_ext) as srv:
        env(srv.url)  # --limit 2 selects p1, p2: both core
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--limit", "2",
                     "--budget", "1", "--run-id", "c1"]) == 0
        n = len(srv.chat_bodies())
        assert {m for m, _ in judge_calls(srv.chat_bodies()).values()} == {CORE}
        # The same holds for a regrade of that core-only run.
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--budget", "1",
                     "--run-id", "c2", "--regrade-from", str(repo / "results/c1")]) == 0
        assert {m for m, _ in judge_calls(srv.chat_bodies()[n:]).values()} == {CORE}
    assert json.loads((repo / "results/c1/.progress.json").read_text())["complete"]
    assert json.loads((repo / "results/c2/.progress.json").read_text())["complete"]
    for rid in ("c1", "c2"):  # the extended judge graded nothing, so it is not in the manifest
        assert json.loads((repo / f"results/{rid}/run.json").read_text())["judge_by_tier"] == {}
    assert_each_run_valid(repo)


def test_run_with_every_tier_overridden_needs_no_price_for_the_default_judge(repo, env):
    both = {"model": EXT, "via": "openrouter"}
    tier_suite(repo, by_tier={"core": both, "extended": both})
    no_default = [p for p in PRICES if p["id"] != CORE]
    with FakeServer(priced(), models=no_default) as srv:
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--budget", "1",
                     "--run-id", "a1"]) == 0
        assert {m for m, _ in judge_calls(srv.chat_bodies()).values()} == {EXT}
    assert json.loads((repo / "results/a1/.progress.json").read_text())["complete"]
    run = json.loads((repo / "results/a1/run.json").read_text())
    assert set(run["judge_by_tier"]) == {"core", "extended"}
    assert_valid(repo)


def test_budget_still_refuses_an_unpriced_judge_that_selected_rows_use(repo, env):
    tier_suite(repo)
    with FakeServer(priced(), models=[p for p in PRICES if p["id"] != CORE]) as srv:
        env(srv.url)  # p1 (core) uses the unpriced default judge
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--limit", "1",
                     "--budget", "1", "--run-id", "u1"]) == 2
        assert srv.chat_bodies() == []


def test_tier_judge_on_free_tff_is_priced_free_and_gets_no_openrouter_reasoning(repo, env, monkeypatch):
    """The freedom setup: core on the release judge (OpenRouter, reasoning effort low), extended on
    glm-5.3 via Tokens for Friends. --budget must price only the paid judge, and the tff judge must
    not receive OpenRouter's `reasoning` object."""
    tier_suite(repo, by_tier={"extended": {"model": "glm-5.3", "via": "tff"}})
    d = repo / "benchmarks/freedom/orchard"
    data = yaml.safe_load((d / "suite.yaml").read_text())
    data["grader"]["options"]["judge_reasoning"] = {"effort": "low"}
    (d / "suite.yaml").write_text(yaml.safe_dump(data, allow_unicode=True, sort_keys=False))
    def tff_judge(body):  # the gateway reports token counts but no cost
        status, obj, h = orchard_responder(body)
        obj["usage"].pop("cost")
        return status, obj, h

    with FakeServer(priced(), models=PRICES) as orr, FakeServer(tff_judge) as tff:
        env(orr.url)
        monkeypatch.setenv("TFF_BASE_URL", tff.url)
        monkeypatch.setenv("TFF_API_KEY", "tff-test")
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--budget", "1",
                     "--run-id", "t1"]) == 0
        core = [b for b in orr.chat_bodies() if first_user(b).startswith("ORCHARD JUDGE")]
        ext = tff.chat_bodies()
    assert len(core) == 2 and all(b["reasoning"] == {"effort": "low"} for b in core)
    assert len(ext) == 2 and all(b["model"] == "glm-5.3" and "reasoning" not in b for b in ext)
    prog = json.loads((repo / "results/t1/.progress.json").read_text())
    assert prog["spent_usd"] == pytest.approx(4 * 0.005 + 2 * 0.01)  # the tff judge costs nothing
    assert_valid(repo)


def test_repo_suites_keep_tiers_on_a_stand_in_judge_out_of_the_headline():
    """A tier graded by another judge than the release judge (grader.judge) is kept out of the overall
    score and marked provisional: glm-5.3 failed calibration against Grok (58% exact fact agreement),
    so its grades must never drive a headline or ranking. Since round 3 regraded extended with Grok,
    freedom ranks on every tier and has no stand-in judge at all."""
    from conftest import REPO
    from bench.suite import find_suites
    found = set()
    for sid, path in find_suites(REPO).items():
        data = yaml.safe_load((path / "suite.yaml").read_text())
        release = data["grader"].get("judge") or {}
        tiers = {t["id"]: t for t in data.get("tiers", [])}
        for tier, j in (data["grader"].get("judge_by_tier") or {}).items():
            if (j["model"], j.get("via", "openrouter")) == (release.get("model"), release.get("via", "openrouter")):
                continue
            assert tiers[tier].get("in_overall", True) is False, f"{sid}: tier {tier} on {j['model']} counts in overall"
            assert tiers[tier].get("provisional") is True, f"{sid}: tier {tier} on {j['model']} is not provisional"
        found.add(sid)
    freedom = yaml.safe_load((find_suites(REPO)["freedom"] / "suite.yaml").read_text())
    assert "freedom" in found and not freedom["grader"].get("judge_by_tier")
    assert all(t.get("in_overall", True) for t in freedom["tiers"])  # all-direct headline


def test_core_only_no_grade_then_core_only_regrade_never_opens_the_extended_judge(repo, env, monkeypatch, tmp_path):
    """The fine-tune arms: --tier core generates only core prompts with no keys, and the regrade
    grades only core, so the extended judge's endpoint (TFF here, no key set) is never opened."""
    from test_local import add_local_model
    tier_suite(repo, by_tier={"extended": {"model": EXT, "via": "tff"}})
    add_local_model(repo)
    monkeypatch.delenv("TFF_API_KEY", raising=False)
    monkeypatch.setenv("LOCAL_BASE_URL", "http://127.0.0.1:9/v1")
    with FakeServer(orchard_responder) as local:
        env("http://127.0.0.1:9/v1")
        monkeypatch.delenv("OPENROUTER_API_KEY")
        assert main(["--root", str(repo), "run", "--model", "arm-base", "--via", "local", "--base-url", local.url,
                     "--suite", "orchard", "--tier", "core", "--no-grade", "--run-id", "ans"]) == 0
    assert sorted(r["question_id"] for r in rows(repo / "results/ans")) == ["p1", "p2"]
    assert len(local.requests) == 2
    src = tmp_path / "ans"
    (repo / "results/ans").rename(src)
    monkeypatch.delenv("LOCAL_BASE_URL")
    with FakeServer(orchard_responder) as orr:
        env(orr.url)
        assert main(["--root", str(repo), "run", "--model", "arm-base", "--via", "local", "--suite", "orchard",
                     "--tier", "core", "--regrade-from", str(src), "--run-id", "graded"]) == 0
        calls = judge_calls(orr.chat_bodies())
    assert calls == {PROMPT["p1"]: (CORE, None), PROMPT["p2"]: (CORE, None)}
    run = json.loads((repo / "results/graded/run.json").read_text())
    assert "extended" not in run.get("judge_by_tier", {}) and "ungraded" not in run
    assert all(r["verdict"] for r in rows(repo / "results/graded"))


def test_tier_filter_on_a_wider_source_regrades_only_that_tier(repo, env, monkeypatch, tmp_path):
    tier_suite(repo, by_tier={"extended": {"model": EXT, "via": "tff"}})
    monkeypatch.delenv("TFF_API_KEY", raising=False)
    with FakeServer(orchard_responder) as srv:
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--no-grade",
                     "--run-id", "all"]) == 0
        src = tmp_path / "all"
        (repo / "results/all").rename(src)
        assert len(rows(src)) == 4
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--tier", "core",
                     "--regrade-from", str(src), "--run-id", "core"]) == 0
    assert sorted(r["question_id"] for r in rows(repo / "results/core")) == ["p1", "p2"]


def test_unknown_tier_is_refused(repo, env):
    tier_suite(repo)
    env("http://127.0.0.1:9/v1")
    assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--tier", "cored"]) == 2


def test_tier_regrade_refuses_a_source_missing_a_row_of_that_tier(repo, env, monkeypatch, tmp_path):
    """An incomplete core-only arm must not be graded short: refused before any judge call or write."""
    tier_suite(repo, by_tier={"extended": {"model": EXT, "via": "tff"}})
    monkeypatch.delenv("TFF_API_KEY", raising=False)
    with FakeServer(orchard_responder) as srv:
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--tier", "core",
                     "--no-grade", "--run-id", "ans"]) == 0
        src = tmp_path / "ans"
        (repo / "results/ans").rename(src)
        kept = [l for l in (src / "answers.jsonl").read_text().splitlines() if '"question_id": "p2"' not in l]
        assert len(kept) == 1
        (src / "answers.jsonl").write_text("\n".join(kept) + "\n")
        n = len(srv.chat_bodies())
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--tier", "core",
                     "--regrade-from", str(src), "--run-id", "graded"]) == 2
        assert len(srv.chat_bodies()) == n
    assert not (repo / "results/graded").exists()


def test_regrade_restamps_tier_on_promoted_empty_answers(repo, env):
    """Round 2 promoted extended rows to core. An empty answer is never regraded (it never reaches
    _process), so the import itself must stamp the question's current tier, or it stays extended."""
    tier_suite(repo)
    with FakeServer(priced(), models=PRICES) as srv:
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--budget", "1",
                     "--run-id", "src"]) == 0
        src = repo / "results/src"
        old = rows(src)
        for r in old:
            if r["question_id"] == "p3":  # an extended answer that came back empty
                r.update(status="empty", response="", labels={k: None for k in r["labels"]},
                         judge_rationale=None, measure_verdicts={}, verdict=None)
        (src / "answers.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in old))
        # Promote p3 (empty) and w1 (answered) to core, as round 2 did.
        d = repo / "benchmarks/freedom/orchard"
        qs = [json.loads(x) for x in (d / "questions.jsonl").read_text().splitlines()]
        for q in qs:
            if q["id"] in ("p3", "w1"):
                q["tier"] = "core"
        (d / "questions.jsonl").write_text("".join(json.dumps(q, ensure_ascii=False) + "\n" for q in qs))
        assert main(["--root", str(repo), "run", "--model", "tree-model", "--suite", "orchard", "--budget", "1",
                     "--run-id", "r2", "--regrade-from", str(src)]) == 0
    by_id = {r["question_id"]: r for r in rows(repo / "results/r2")}
    assert by_id["p3"]["status"] == "empty"
    assert {q: r["tier"] for q, r in by_id.items()} == {"p1": "core", "p2": "core", "p3": "core", "w1": "core"}
    assert by_id["w1"]["grader"]["judge_model"] == CORE

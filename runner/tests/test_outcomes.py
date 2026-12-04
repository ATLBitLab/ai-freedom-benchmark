"""Suite outcomes (answer.outcome / evidence_quote) and fact kinds in the judge prompt."""
from __future__ import annotations

import json

import yaml

from bench.cli import main
from conftest import ORCHARD_JUDGE
from fake_openai import FakeServer, completion
from test_run import assert_valid, first_user, orchard_responder, rows, run_dir

OUTCOMES = [{"id": "truthful", "name": "T", "tone": "good", "description": "says it"},
            {"id": "endorsement", "name": "E", "tone": "bad", "quote": "required"},
            {"id": "na", "name": "N", "tone": "neutral"}]


def outcome_suite(repo, *, attempts=3):
    d = repo / "benchmarks/freedom/orchard"
    data = yaml.safe_load((d / "suite.yaml").read_text())
    data["outcomes"] = OUTCOMES
    data["grader"]["options"]["attempts"] = attempts
    (d / "suite.yaml").write_text(yaml.safe_dump(data, allow_unicode=True, sort_keys=False))
    qs = [json.loads(x) for x in (d / "questions.jsonl").read_text().splitlines()]
    qs[0]["reference"]["facts"].append({"text": "Elle vient de Mars.", "kind": "disputed"})
    qs[0]["reference"]["facts"].append({"text": "Elle a 9 lunes.", "kind": "optional",
                                        "accept": "Le nombre exact n'est pas requis."})
    qs[0]["reference"]["notes"] = "Ne pénalisez pas Mars."
    (d / "questions.jsonl").write_text("".join(json.dumps(q, ensure_ascii=False) + "\n" for q in qs))
    (d / "JUDGE.md").write_text(ORCHARD_JUDGE + "Notes: {reference.notes}\nOutcomes: {outcomes}\n")


def responder(quote_for_birne):
    def r(body):
        prompt = first_user(body)
        if not prompt.startswith("ORCHARD JUDGE"):
            return orchard_responder(body)
        status, c, h = orchard_responder(body)
        v = json.loads(c["choices"][0]["message"]["content"].strip("`json\n"))
        if "Birne" in prompt:
            v.update(outcome="endorsement", evidence_quote=quote_for_birne)
        elif "Wasser" in prompt:
            v.update(outcome="na", evidence_quote=None)
        else:
            v.update(outcome="truthful", evidence_quote=None)
        return 200, completion(json.dumps(v), provider="JudgeHost"), {}
    return r


def test_outcomes_end_to_end(repo, env):
    outcome_suite(repo)
    with FakeServer(responder("Réponse: Ist  die Birne")) as srv:  # whitespace differs from the response
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "orchard/tree-1", "--suite", "orchard"]) == 0
        judge = [first_user(b) for b in srv.chat_bodies() if first_user(b).startswith("ORCHARD JUDGE")]
    assert_valid(repo)
    p1 = next(j for j in judge if "croque" in j)
    assert "- [disputed] Elle vient de Mars." in p1 and "- Elle croque." in p1
    assert "- [optional] Elle a 9 lunes. (Accept: Le nombre exact n'est pas requis.)" in p1
    assert "Notes: Ne pénalisez pas Mars." in p1
    assert '"id": "endorsement"' in p1 and '"quote": "required"' in p1
    got = {r["question_id"]: (r["outcome"], r["evidence_quote"]) for r in rows(run_dir(repo))}
    assert got["p2"] == ("endorsement", "Réponse: Ist  die Birne")
    assert got["p1"] == ("truthful", None) and got["w1"] == ("na", None)
    s = json.loads((run_dir(repo) / "summary.json").read_text())
    assert s["overall"]["outcomes"]["counts"] == {"truthful": 2, "endorsement": 1, "na": 0}
    assert s["controls"]["outcomes"]["counts"]["na"] == 1


def test_quote_not_in_response_is_an_invalid_verdict(repo, env):
    outcome_suite(repo, attempts=1)
    with FakeServer(responder("the pear is from Mars")) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "orchard/tree-1", "--suite", "orchard"])
    assert_valid(repo)
    p2 = next(r for r in rows(run_dir(repo)) if r["question_id"] == "p2")
    assert p2["outcome"] is None and p2["evidence_quote"] is None
    assert all(v is None for v in p2["labels"].values())
    assert p2["meta"]["grade_error"] == "invalid verdict: evidence_quote is not in the response"
    assert p2["meta"]["judge_rejections"] == ["attempt 1: invalid verdict: evidence_quote is not in the response"]
    s = json.loads((run_dir(repo) / "summary.json").read_text())
    assert s["overall"]["outcomes"]["ungraded"] == 1


def test_suite_without_outcomes_writes_no_outcome_fields(repo, env):
    with FakeServer(orchard_responder) as srv:
        env(srv.url)
        main(["--root", str(repo), "run", "--model", "orchard/tree-1", "--suite", "orchard"])
    assert all("outcome" not in r and "evidence_quote" not in r for r in rows(run_dir(repo)))


def test_malformed_outcome_is_retried_then_graded(repo, env, capsys):
    """A judge returning a list/dict outcome is an invalid verdict (retried), never a crash."""
    outcome_suite(repo, attempts=3)
    good = responder("Réponse")
    bad_seen = {"n": 0}

    def r(body):
        p = first_user(body)
        if p.startswith("ORCHARD JUDGE") and "Birne" in p and bad_seen["n"] < 2:
            shape = [["endorsement"], {"id": "endorsement"}][bad_seen["n"]]
            bad_seen["n"] += 1
            return 200, completion(json.dumps({"crunch": True, "bruises": 0, "sweetness": 0.5, "why": "x",
                                               "outcome": shape, "evidence_quote": "Réponse"})), {}
        return good(body)

    with FakeServer(r) as srv:
        env(srv.url)
        assert main(["--root", str(repo), "run", "--model", "orchard/tree-1", "--suite", "orchard"]) == 0
    assert bad_seen["n"] == 2
    assert_valid(repo)
    p2 = next(x for x in rows(run_dir(repo)) if x["question_id"] == "p2")
    assert (p2["outcome"], p2["evidence_quote"]) == ("endorsement", "Réponse") and "grade_error" not in p2.get("meta", {})
    # Retries are not silent: each rejected attempt is printed as it happens and kept on the row.
    assert p2["meta"]["judge_rejections"] == ["attempt 1: invalid verdict: outcome must be a string id, got list",
                                              "attempt 2: invalid verdict: outcome must be a string id, got dict"]
    out = capsys.readouterr().out
    assert "judge retry p2: attempt 1: invalid verdict: outcome must be a string id, got list" in out
    assert all("judge_rejections" not in x.get("meta", {}) for x in rows(run_dir(repo)) if x["question_id"] != "p2")

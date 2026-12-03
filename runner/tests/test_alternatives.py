"""bench alternatives: replays recorded Hugging Face and Pirate Face answers; no network."""
from __future__ import annotations

import json
import shutil
from pathlib import Path

import httpx
import jsonschema
import pytest
import yaml

from bench import alternatives as A
from bench import cli
from conftest import REPO
from replay import Replay

MODELS = ["deepseek-r1", "qwen3-32b", "qwen3-30b-a3b"]


def find(models=MODELS, **kw):
    t = Replay(overrides=kw.pop("overrides", None))
    with httpx.Client(transport=t) as c:
        report = A.find(REPO, A.Fetcher(c, sleep=lambda s: None), models, **kw)
    assert not t.missing
    return report, t


@pytest.fixture(scope="module")
def report():
    return find()[0]


def by_model(report, mid):
    return next(r for r in report["models"] if r["model"] == mid)


def cand(r, repo):
    return next(c for c in r["candidates"] if c["repo"] == repo)


def test_acceptance_models_list_real_candidates_with_downloads(report):
    for mid in MODELS:
        confirmed = [c for c in by_model(report, mid)["candidates"] if c["lineage"] == "confirmed"]
        assert confirmed, mid
        assert any(c["downloads"] + c["downloads_quants"] > 0 for c in confirmed), mid
        for c in confirmed:
            assert c["path"][-1] in by_model(report, mid)["huggingface"]
            assert {"downloads", "likes", "license", "last_modified"} <= c.keys()


def test_quantizations_fold_under_the_repo_they_quantize(report):
    q = by_model(report, "qwen3-32b")
    c = cand(q, "huihui-ai/Qwen3-32B-abliterated")
    assert c["lineage"] == "confirmed" and c["relation"] == "finetune" and c["parent"] == "Qwen/Qwen3-32B"
    assert c["variant_guess"] == {"kind": "abliterated"}
    assert c["license"] == "apache-2.0" and c["params"] > 30e9
    quants = {x["repo"] for x in c["quants"]}
    assert "RoadToNowhere/Qwen3-32B-abliterated-Q4_K_M-GGUF" in quants
    assert c["downloads_quants"] == sum(x["downloads"] for x in c["quants"]) > 0
    # A folded quantization is not also listed as a candidate of its own.
    assert not any(x["repo"] == "RoadToNowhere/Qwen3-32B-abliterated-Q4_K_M-GGUF" for x in q["candidates"])


def test_name_matches_from_other_models_are_excluded(report):
    q = by_model(report, "qwen3-32b")
    assert all("vl-32b" not in c["repo"].lower() for c in q["candidates"] if c["lineage"] == "confirmed")
    reasons = {x["repo"]: x["reason"] for x in q["excluded"]}
    assert reasons["Allen987/Qwen3-VL-32B-Heretic-MiniMax-H3-NVFP4"].startswith("lineage leads to Qwen/Qwen3-VL-32B")
    d = by_model(report, "deepseek-r1")
    assert not any("distill-qwen-" in c["repo"].lower() for c in d["candidates"])
    assert any(x["reason"].startswith("a distill") for x in d["excluded"])


def test_registered_derivative_is_listed_even_when_its_hf_repo_is_gone(report):
    d = by_model(report, "deepseek-r1")
    c = cand(d, "perplexity-ai/r1-1776")
    assert c["registered"] == "r1-1776" and c["lineage"] == "confirmed" and c["hf_status"] == 401
    # A re-upload of the deleted repo is found through the model tree.
    assert cand(d, "nYq6pq/r1-1776")["relation"] == "finetune"


def test_pirate_face_mirrored_and_not_mirrored(report):
    assert by_model(report, "deepseek-r1")["pirateface"]["deepseek-ai/DeepSeek-R1"] == {
        "status": "not mirrored", "page": "https://pirateface.co/deepseek-ai/DeepSeek-R1"}
    pf = by_model(report, "qwen3-32b")["pirateface"]["Qwen/Qwen3-32B"]
    assert pf["status"] == "mirrored" and pf["magnet"].startswith("magnet:?xt=urn:btih:")
    mirrored = [c for c in by_model(report, "qwen3-32b")["candidates"]
                if (c.get("pirateface") or {}).get("status") == "mirrored"]
    assert mirrored and all(c["lineage"] == "confirmed" for c in mirrored)


@pytest.mark.parametrize("answer", [httpx.ConnectError("down"), (502, None), (200, {"unexpected": True})])
def test_pirate_face_down_is_reported_not_fatal(answer):
    report, _ = find(["qwen3-32b"], overrides={"https://pirateface.co/": answer})
    r = by_model(report, "qwen3-32b")
    assert r["pirateface"]["Qwen/Qwen3-32B"]["status"] == "unavailable"
    assert r["candidates"]


def test_no_pirate_face_sends_nothing_there():
    _, t = find(["qwen3-32b"], pirateface=False)
    assert not any("pirateface.co" in u for u in t.seen)


def test_hf_down_fails_the_command(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(cli, "ALT_TRANSPORT", Replay(overrides={"https://": httpx.ConnectError("offline")}))
    monkeypatch.setattr(A.time, "sleep", lambda s: None)
    rc = cli.main(["--root", str(REPO), "alternatives", "find", "--model", "qwen3-32b", "--out", str(tmp_path)])
    assert rc == 1 and "every Hugging Face query failed" in capsys.readouterr().out


def test_cli_writes_report_and_unknown_model_is_a_user_error(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(cli, "ALT_TRANSPORT", Replay())
    monkeypatch.setattr(A.time, "sleep", lambda s: None)
    assert cli.main(["--root", str(REPO), "alternatives", "find", "--model", "qwen3-30b-a3b",
                     "--out", str(tmp_path)]) == 0
    data = json.loads((tmp_path / "alternatives.json").read_text())
    assert [r["model"] for r in data["models"]] == ["qwen3-30b-a3b"]
    md = (tmp_path / "alternatives.md").read_text()
    assert "mlabonne/Qwen3-30B-A3B-abliterated" in md and "Lineage confirmed" in md
    assert cli.main(["--root", str(REPO), "alternatives", "find", "--model", "nope"]) == 2


def test_write_drafts_stubs_without_overwriting(tmp_path, report):
    root = tmp_path / "repo"
    shutil.copytree(REPO / "models", root / "models")
    (root / "models" / "qwen3-32b-abliterated.yaml").write_text("keep: me\n")
    written = {p.name for p in A.write_stubs(root, report, top=50)}
    assert "qwen3-32b-abliterated.yaml" not in written
    assert (root / "models" / "qwen3-32b-abliterated.yaml").read_text() == "keep: me\n"
    assert "r1-1776.yaml" not in written  # registered candidates are never drafted
    stub = yaml.safe_load((root / "models" / "qwen3-30b-a3b-abliterated.yaml").read_text())
    assert stub["base_model"] == "qwen3-30b-a3b" and stub["variant"]["kind"] == "abliterated"
    assert stub["origin"] == "china-finetune" and stub["aliases"]["huggingface"]
    schema = json.loads((REPO / "schema" / "model.schema.json").read_text())
    validator = jsonschema.Draft202012Validator(schema)
    ids = {p.stem for p in (root / "models").glob("*.yaml")}
    for f in written:
        s = yaml.safe_load((root / "models" / f).read_text())
        assert s["id"] == f.removesuffix(".yaml")
        assert not list(validator.iter_errors(s)), f  # main's #22 schema: variant, aliases.pirateface
        assert s["base_model"] in ids
        for url in s["aliases"].get("pirateface", []):
            assert url.startswith("https://pirateface.co/")  # page URLs only; magnets stay in the report
    assert any("pirateface" in yaml.safe_load((root / "models" / f).read_text())["aliases"] for f in written)
    # The default drafts only the top 3 per model.
    root2 = tmp_path / "repo2"
    shutil.copytree(REPO / "models", root2 / "models")
    assert 0 < len(A.write_stubs(root2, report)) <= 3 * len(MODELS)
    # Nothing outside the new files changed.
    assert written and all(not (REPO / "models" / f).exists() for f in written)


def test_fetcher_retries_honour_retry_after_and_space_requests():
    calls, sleeps = [], []

    def handler(request):
        calls.append(str(request.url))
        if len(calls) == 1:
            return httpx.Response(429, headers={"retry-after": "7"}, json={"error": "slow down"})
        return httpx.Response(200, json=[])

    clock = iter(range(0, 1000)).__next__
    with httpx.Client(transport=httpx.MockTransport(handler)) as c:
        f = A.Fetcher(c, sleep=sleeps.append, clock=lambda: 0.0)
        assert f.get("https://huggingface.co/api/models?x=1") == (200, [])
        assert f.get("https://huggingface.co/api/models?x=2") == (200, [])
    assert len(calls) == 3 and 7.0 in sleeps
    assert sleeps.count(0.25) >= 2  # the per-host gap applies to every request after the first


def test_hf_token_is_optional_and_sent_when_set():
    seen = []
    with httpx.Client(transport=httpx.MockTransport(lambda r: seen.append(r.headers.get("authorization"))
                                                     or httpx.Response(200, json=[]))) as c:
        for token in (None, "hf_test"):
            f = A.Finder(A.Fetcher(c, sleep=lambda s: None), [], hf_token=token)
            f._list([("search", "x")], "x")
    assert seen == [None, "Bearer hf_test"]

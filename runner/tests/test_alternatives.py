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
    # The verified re-upload of the deleted repo is now a registry alias of r1-1776.
    assert cand(d, "nYq6pq/r1-1776")["registered"] == "r1-1776"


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


SUSPECT = "rim89987/DeepSeek-R1-0528-Qwen3-8B-abliterated-Q5_0-GGUF"


def test_size_mismatch_moves_a_declared_lineage_to_suspect(report):
    d = by_model(report, "deepseek-r1")
    # The uploader declares it a quantization of DeepSeek-R1, but it has 8.2B parameters.
    assert SUSPECT not in {c["repo"] for c in d["candidates"]}
    s = next(c for c in d["lineage_suspect"] if c["repo"] == SUSPECT)
    assert s["lineage"] == "suspect" and s["suspect_reason"].startswith("8.2B params vs 684.5B")
    md = A.markdown(report)
    assert "Lineage suspect" in md and SUSPECT in md
    # A LoRA adapter is small by design and stays confirmed.
    lora = cand(by_model(report, "qwen3-30b-a3b"), "chenrm/qwen3-30b-a3b-abliterated-lora")
    assert lora["relation"] == "adapter" and lora["lineage"] == "confirmed"


def test_write_never_stubs_a_suspect_even_when_it_ranks_first(tmp_path, report):
    rep = json.loads(json.dumps(report))
    d = by_model(rep, "deepseek-r1")
    s = next(c for c in d["lineage_suspect"] if c["repo"] == SUSPECT)
    s["downloads"] = 10**9
    d["candidates"].insert(0, s)  # even if it somehow sat at the top of the candidates
    shutil.copytree(REPO / "models", tmp_path / "models")
    written = {p.name for p in A.write_stubs(tmp_path, rep, top=50)}
    assert A.slug(SUSPECT) + ".yaml" not in written and written


def _tree(parents_order):
    """A merge whose parents are an unrelated model and our base, in the given order."""
    models = {
        "me/merged-abliterated": {"id": "me/merged-abliterated", "downloads": 5, "tags": ["abliterated"],
                                  "baseModels": {"relation": "merge",
                                                 "models": [{"id": i} for i in parents_order]}},
        "other/unrelated": {"id": "other/unrelated", "tags": []},
        "loop/a": {"id": "loop/a", "tags": [], "baseModels": {"relation": "finetune", "models": [{"id": "loop/b"}]}},
        "loop/b": {"id": "loop/b", "tags": [], "baseModels": {"relation": "finetune", "models": [{"id": "loop/a"}]}},
    }

    def handler(request):
        path = request.url.path.removeprefix("/api/models/")
        return httpx.Response(200, json=models[path]) if path in models else httpx.Response(404, json={})
    return handler


@pytest.mark.parametrize("order", [["other/unrelated", "base/model"], ["base/model", "other/unrelated"],
                                   ["loop/a", "base/model"]])
def test_merge_reaches_base_through_any_parent(order):
    with httpx.Client(transport=httpx.MockTransport(_tree(order))) as c:
        f = A.Finder(A.Fetcher(c, sleep=lambda s: None), [])
        chain, outcome = f.lineage("me/merged-abliterated", "base/model")
        assert outcome == "reaches" and chain[0] == ("me/merged-abliterated", "merge")
        out = {"candidates": [], "excluded": [], "lineage_suspect": []}
        f._collect({"id": "base"}, "base/model", {"me/merged-abliterated": {"tree:abliterated"}}, out)
        assert [(x["repo"], x["parent"], x["lineage"]) for x in out["candidates"]] == [
            ("me/merged-abliterated", "base/model", "confirmed")]


def test_parent_cycle_terminates_as_unknown():
    with httpx.Client(transport=httpx.MockTransport(_tree(["loop/a"]))) as c:
        f = A.Finder(A.Fetcher(c, sleep=lambda s: None), [])
        assert f.lineage("me/merged-abliterated", "base/model")[1] == "unknown"


GROXAXO = "groxaxo/Qwen3.6-35B-A3B-Abliterated-Heretic-GGUF"


def test_architecture_mismatch_moves_a_declared_lineage_to_suspect(report):
    q = by_model(report, "qwen3-30b-a3b")
    # Its card lists Qwen3-30B-A3B first, but the GGUF is qwen35moe (Qwen3.6, 34.7B, within 25%).
    assert GROXAXO not in {c["repo"] for c in q["candidates"]}
    s = next(c for c in q["lineage_suspect"] if c["repo"] == GROXAXO)
    assert s["suspect_reason"] == "architecture qwen35moe (gguf) vs qwen3_moe (config) for Qwen/Qwen3-30B-A3B"
    # Same family under another spelling stays confirmed: GGUF "qwen3moe" vs config "qwen3_moe".
    assert any(tuple(c["arch"] or ()) == ("gguf", "qwen3moe") and c["lineage"] == "confirmed" for c in q["candidates"])
    # The adapter exemption still holds (a LoRA declares no base architecture of its own).
    lora = cand(q, "chenrm/qwen3-30b-a3b-abliterated-lora")
    assert lora["lineage"] == "confirmed"


@pytest.mark.parametrize("a,b,same", [
    (("gguf", "deepseek2"), ("config", "deepseek_v3"), True),   # llama.cpp's name for DeepSeek V3 / R1
    (("gguf", "deepseek2"), ("config", "kimi_k25"), True),
    (("config", "mistral3"), ("gguf", "llama"), True),
    (("gguf", "minimax-m2"), ("config", "minimax_m2"), True),
    (("gguf", "qwen3moe"), ("config", "qwen3_moe"), True),
    # Two config types (or two GGUF names) must match exactly: the table is for GGUF vs config only.
    (("config", "kimi_k25"), ("config", "deepseek_v2"), False),
    (("config", "llama"), ("config", "mistral3"), False),
    (("gguf", "deepseek2"), ("gguf", "llama"), False),
    (("gguf", "qwen35moe"), ("config", "qwen3_moe"), False),
    (("config", "qwen3"), ("config", "qwen3_moe"), False),
])
def test_same_arch(a, b, same):
    assert A.same_arch(a, b) is same
    assert A.same_arch(b, a) is same


@pytest.mark.parametrize("base_type", ["deepseek_v3", "kimi_k25"])
def test_deepseek2_gguf_fits_either_base_but_distinct_config_types_are_suspect(base_type):
    other = {"deepseek_v3": "kimi_k25", "kimi_k25": "deepseek_v3"}[base_type]
    infos = {"base/model": {"id": "base/model", "config": {"model_type": base_type}}}
    f = A.Finder(A.Fetcher(httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(404))),
                           sleep=lambda s: None), [])
    f._info.update(infos)

    def c(repo, arch):
        return {"repo": repo, "lineage": "confirmed", "relation": "finetune", "path": [repo, "base/model"],
                "arch": arch}
    out = {"candidates": [c("q/gguf", ("gguf", "deepseek2")), c("x/same", ("config", base_type)),
                          c("x/other", ("config", other))], "lineage_suspect": []}
    f._flag_size_mismatch(["base/model"], out)
    assert [x["repo"] for x in out["candidates"]] == ["q/gguf", "x/same"]
    assert [(x["repo"], x["suspect_reason"]) for x in out["lineage_suspect"]] == [
        ("x/other", f"architecture {other} (config) vs {base_type} (config) for base/model")]

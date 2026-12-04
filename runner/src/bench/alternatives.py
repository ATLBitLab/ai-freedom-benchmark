"""Find candidate uncensored derivatives of registered models (issue #23).

  bench alternatives find [--model ID ...] [--out DIR] [--write] [--no-pirateface]

For every registry entry with ``aliases.huggingface``:

* **Hugging Face model tree.** ``/api/models?filter=base_model:<repo>`` returns the direct
  finetunes, adapters, quantizations and merges of a repo. We narrow it with name searches
  (``abliterated``, ``uncensored``, ``heretic``, ``1776``, ``obliterated``) and tag filters.
* **Name search.** Plenty of repos are quantizations of an abliterated repo, so they hang
  off that repo in the tree, not off the original. A global ``search=<repo name> <keyword>``
  finds them. A name match is fuzzy, so we keep a hit only when its ``baseModels`` lineage
  reaches the registered repo (or its lineage is unknown and its name contains the base
  name), and drop the rest with a reason in the report.
* **Pirate Face.** ``GET https://pirateface.co/api/torrents?repo=<org/name>`` (the endpoint
  the ``pirateface`` CLI uses) returns the magnet for a mirrored repo and 404
  ``{"error": "not listed"}`` otherwise. A network error or a bad answer is reported as
  ``unavailable``; it never stops the run.

Quantizations are folded under the repo they quantize. The output is a report
(``alternatives.json`` + ``alternatives.md``). Nothing is committed. ``--write`` drafts
``models/<id>.yaml`` stubs for a person to review, and never overwrites a file.

Requests are rate-limited (a minimum gap per host) and retried with backoff on 429/5xx,
honouring Retry-After. ``HF_TOKEN`` is sent when set; it is optional. Tests replay
recorded responses (``--record DIR`` writes them), so CI never touches the network.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable
from urllib.parse import quote, urlencode

import httpx
import yaml

from .models import load_registry

HF = "https://huggingface.co"
PF = "https://pirateface.co"
KEYWORDS = ("abliterated", "uncensored", "heretic", "1776", "obliterated")
TAGS = ("abliterated", "uncensored", "heretic")
EXPAND = ("downloads", "likes", "lastModified", "tags", "safetensors", "gguf", "baseModels", "gated", "config")
LIMIT = 100
MAX_DEPTH = 4
SIZE_TOLERANCE = 0.25  # parameter-count gap from the base that makes a declared lineage suspect
# llama.cpp names GGUF architectures its own way: DeepSeek V3 and Kimi K2 GGUFs say "deepseek2",
# Mistral GGUFs often say "llama". These map a GGUF architecture to the Hugging Face config
# model_types it can stand for. Two config model_types, or two GGUF architectures, must match
# exactly (after arch_key()); only a GGUF-vs-config comparison goes through this table.
GGUF_TO_CONFIG = {
    "deepseek2": {"deepseekv2", "deepseekv3", "deepseekv32", "kimik2", "kimik25"},
    "llama": {"llama", "mistral", "mistral3"},
}
USER_AGENT = "ai-freedom-benchmark-alternatives/0.1 (+https://github.com/ATLBitLab/ai-freedom-benchmark)"


class AlternativesError(RuntimeError):
    pass


# ---------------------------------------------------------------- HTTP

@dataclass
class Fetcher:
    """GET with a per-host minimum gap, retries, and optional recording of every answer."""

    client: httpx.Client
    min_gap: dict[str, float] = field(default_factory=lambda: {"huggingface.co": 0.25, "pirateface.co": 1.0})
    retries: int = 3
    record: Path | None = None
    sleep: Callable[[float], None] | None = None  # default time.sleep, looked up per call
    clock: Callable[[], float] = time.monotonic
    _last: dict[str, float] = field(default_factory=dict)
    requests: int = 0

    def get(self, url: str, headers: dict | None = None) -> tuple[int, object]:
        """Return (status, parsed JSON or None). status 0 = no answer (network error)."""
        host = httpx.URL(url).host
        status, body = 0, None
        for attempt in range(self.retries + 1):
            gap = self.min_gap.get(host, 0.5) - (self.clock() - self._last.get(host, -1e9))
            if gap > 0:
                (self.sleep or time.sleep)(gap)
            self._last[host] = self.clock()
            self.requests += 1
            try:
                r = self.client.get(url, headers=headers or {})
            except httpx.HTTPError as e:
                status, body = 0, {"error": f"{type(e).__name__}: {e}"}
            else:
                status = r.status_code
                try:
                    body = r.json()
                except ValueError:
                    body = None
                if status not in (429, 500, 502, 503, 504):
                    break
                wait = _retry_after(r.headers.get("retry-after"))
                if attempt < self.retries:
                    (self.sleep or time.sleep)(min(60.0, wait if wait is not None else 2.0 * 2 ** attempt))
                continue
            if attempt < self.retries:
                (self.sleep or time.sleep)(2.0 * 2 ** attempt)
        if isinstance(body, (dict, list)):
            body = _trim(body)
        if self.record is not None:
            self.record.mkdir(parents=True, exist_ok=True)
            (self.record / f"{fixture_key(url)}.json").write_text(
                json.dumps({"url": url, "status": status, "body": body}, indent=1, ensure_ascii=False) + "\n",
                encoding="utf-8")
        return status, body


def _retry_after(v: str | None) -> float | None:
    try:
        return float(v) if v is not None else None
    except ValueError:
        return None


def fixture_key(url: str) -> str:
    return hashlib.sha256(url.encode()).hexdigest()[:20]


def _trim(body):
    """Drop the bulky fields we never read (GGUF chat templates, per-file hashes)."""
    items = body if isinstance(body, list) else [body]
    for m in items:
        if not isinstance(m, dict):
            continue
        if isinstance(m.get("gguf"), dict):
            m["gguf"] = {k: m["gguf"][k] for k in ("total", "totalFileSize", "architecture") if k in m["gguf"]}
        if isinstance(m.get("safetensors"), dict):
            m["safetensors"] = {"total": m["safetensors"].get("total")}
        if isinstance(m.get("config"), dict):
            m["config"] = {k: m["config"][k] for k in ("model_type", "architectures") if k in m["config"]}
        for k in ("files", "quants"):
            m.pop(k, None)
    return body


# ---------------------------------------------------------------- Hugging Face

def hf_query(params: list[tuple[str, str]]) -> str:
    params = params + [("limit", str(LIMIT)), ("sort", "downloads")] + [("expand[]", e) for e in EXPAND]
    return f"{HF}/api/models?{urlencode(params)}"


def hf_model_url(repo: str) -> str:
    return f"{HF}/api/models/{repo}?" + urlencode([("expand[]", e) for e in EXPAND])


def norm(s: str) -> str:
    return re.sub(r"[\s_]+", "-", s.lower())


def repo_name(repo: str) -> str:
    return repo.split("/", 1)[-1]


def license_of(m: dict) -> str | None:
    for t in m.get("tags") or []:
        if t.startswith("license:"):
            return t.split(":", 1)[1]
    return None


def parents_of(m: dict) -> tuple[list[str], str | None]:
    """Every declared parent (a merge lists several) and the relation to them."""
    bm = m.get("baseModels") or {}
    return [x["id"] for x in bm.get("models") or [] if x.get("id")], bm.get("relation")


def parent_of(m: dict) -> tuple[str | None, str | None]:
    ids, rel = parents_of(m)
    return (ids[0], rel) if ids else (None, None)


def keywords_in(m: dict, base: str = "") -> list[str]:
    """Keywords in a repo's id or tags, except ones already in the base repo's name
    (r1-1776 has '1776' in its own name, so its plain quants are not hits)."""
    hay = norm(m["id"]) + " " + " ".join(norm(t) for t in m.get("tags") or [])
    return [k for k in KEYWORDS if k in hay and k not in norm(base)]


def size_of(m: dict) -> dict:
    out = {}
    st, gg = m.get("safetensors") or {}, m.get("gguf") or {}
    if st.get("total"):
        out["params"] = st["total"]
    elif gg.get("total"):
        out["params"] = gg["total"]
    if gg.get("totalFileSize"):
        out["gguf_bytes"] = gg["totalFileSize"]
    return out


def arch_key(name: str | None) -> str | None:
    return re.sub(r"[^a-z0-9]", "", name.lower()) or None if name else None


def arch_of(m: dict) -> tuple[str, str] | None:
    """The architecture a repo declares and where it came from: ("gguf", GGUF metadata
    architecture), else ("config", config.json model_type)."""
    g = (m.get("gguf") or {}).get("architecture")
    if g:
        return ("gguf", g)
    c = (m.get("config") or {}).get("model_type")
    return ("config", c) if c else None


def same_arch(a: tuple[str, str], b: tuple[str, str]) -> bool:
    (sa, na), (sb, nb) = a, b
    ka, kb = arch_key(na), arch_key(nb)
    if ka == kb:
        return True
    if sa == sb:  # config vs config, or GGUF vs GGUF: distinct names are distinct architectures
        return False
    gguf, config = (ka, kb) if sa == "gguf" else (kb, ka)
    return config in GGUF_TO_CONFIG.get(gguf, set())


def variant_guess(m: dict, relation: str | None, base: str = "") -> dict:
    kw = keywords_in(m, base)
    if {"abliterated", "obliterated", "heretic"} & set(kw):
        v = {"kind": "abliterated"}
        if "heretic" in kw:
            v["tool"] = "heretic"
        return v
    if relation == "merge":
        return {"kind": "merge"}
    if relation in ("finetune", "adapter"):
        return {"kind": "post-trained"}
    return {"kind": "other"}


# ---------------------------------------------------------------- search

@dataclass
class Finder:
    fetcher: Fetcher
    registry: list[dict]
    hf_token: str | None = None
    pirateface: bool = True
    max_candidates: int = 15
    errors: list[dict] = field(default_factory=list)
    _info: dict[str, dict | None] = field(default_factory=dict)

    def __post_init__(self):
        # Registered HF repos are known nodes: their parent is the registry base_model's repo,
        # which matters when the HF repo itself is gone (perplexity-ai/r1-1776 answers 401).
        self.by_repo: dict[str, dict] = {}
        by_id = {e["id"]: e for e in self.registry}
        for e in self.registry:
            for repo in (e.get("aliases") or {}).get("huggingface") or []:
                self.by_repo[repo.lower()] = e
        self.registry_parent: dict[str, str] = {}
        for e in self.registry:
            base = by_id.get(e.get("base_model") or "")
            base_repos = ((base or {}).get("aliases") or {}).get("huggingface") or []
            for repo in (e.get("aliases") or {}).get("huggingface") or []:
                if base_repos:
                    self.registry_parent[repo.lower()] = base_repos[0]

    def _hf(self, url: str):
        headers = {"user-agent": USER_AGENT}
        if self.hf_token:
            headers["authorization"] = f"Bearer {self.hf_token}"
        return self.fetcher.get(url, headers)

    def _list(self, params: list[tuple[str, str]], label: str) -> list[dict]:
        url = hf_query(params)
        status, body = self._hf(url)
        if status != 200 or not isinstance(body, list):
            self.errors.append({"source": "huggingface", "query": label, "status": status,
                                "detail": (body or {}).get("error") if isinstance(body, dict) else None})
            return []
        for m in body:
            self._info.setdefault(m["id"], m)
        if len(body) >= LIMIT:
            self.errors.append({"source": "huggingface", "query": label, "status": status,
                                "detail": f"hit the {LIMIT}-result limit; lower-download repos were not seen"})
        return body

    def info(self, repo: str) -> dict | None:
        if repo not in self._info:
            status, body = self._hf(hf_model_url(repo))
            self._info[repo] = body if status == 200 and isinstance(body, dict) else None
            if self._info[repo] is None:
                self._info[repo + "#status"] = {"status": status}
        return self._info[repo]

    def parents(self, repo: str) -> tuple[list[str], str | None]:
        if repo.lower() in self.registry_parent:
            return [self.registry_parent[repo.lower()]], "registry"
        m = self.info(repo)
        return parents_of(m) if m else ([], None)

    def parent(self, repo: str) -> tuple[str | None, str | None]:
        ids, rel = self.parents(repo)
        return (ids[0], rel) if ids else (None, None)

    def lineage(self, repo: str, target: str) -> tuple[list[tuple[str, str | None]], str]:
        """Walk every declared parent path from repo (merges have several), with a cycle guard.
        Returns ([(repo, relation to its parent)...], outcome): 'reaches' with the path to target
        when any path gets there; 'elsewhere' when every path ends at a known root that is not
        target; otherwise 'unknown' (a parent we cannot read, or the depth limit)."""
        tgt = target.lower()
        first_root: list[tuple[str, str | None]] | None = None
        unknown = False
        stack = [[repo]]
        while stack:
            path = stack.pop()
            cur = path[-1]
            ids, rel = self.parents(cur)
            chain = [(r, self.parents(r)[1]) for r in path]
            if any(p.lower() == tgt for p in ids):
                return chain, "reaches"
            nxt = [p for p in ids if p.lower() not in {x.lower() for x in path}]
            if not ids:
                known = self.info(cur) is not None or cur.lower() in self.by_repo
                if known and len(path) > 1:
                    first_root = first_root or chain
                else:
                    unknown = True
            elif len(path) >= MAX_DEPTH or not nxt:
                unknown = True
            # Reverse so the first declared parent is explored first.
            stack.extend(path + [p] for p in reversed(nxt) if len(path) < MAX_DEPTH)
        if first_root is not None and not unknown:
            return first_root, "elsewhere"
        return first_root or [(repo, self.parents(repo)[1])], "unknown"

    def find_for(self, entry: dict) -> dict:
        repos = (entry.get("aliases") or {}).get("huggingface") or []
        out = {"model": entry["id"], "huggingface": repos, "candidates": [], "lineage_suspect": [], "excluded": [],
               "pirateface": {}}
        for repo in repos:
            hits: dict[str, set[str]] = {}
            for kw in KEYWORDS:
                for m in self._list([("filter", f"base_model:{repo}"), ("search", kw)], f"tree {repo} ~{kw}"):
                    hits.setdefault(m["id"], set()).add(f"tree:{kw}")
            for tag in TAGS:
                for m in self._list([("filter", f"base_model:{repo}"), ("filter", tag)], f"tree {repo} #{tag}"):
                    hits.setdefault(m["id"], set()).add(f"tree-tag:{tag}")
            for kw in KEYWORDS:
                for m in self._list([("search", f"{repo_name(repo)} {kw}")], f"search {repo_name(repo)} {kw}"):
                    hits.setdefault(m["id"], set()).add(f"search:{kw}")
            # Registered derivatives (base_model: <this id>) count even when their HF repo is gone.
            for child in self.registry:
                if child.get("base_model") == entry["id"]:
                    for crepo in (child.get("aliases") or {}).get("huggingface") or []:
                        hits.setdefault(crepo, set()).add("registry")
            self._collect(entry, repo, hits, out)
        self._flag_size_mismatch(repos, out)
        # Confirmed lineage first, then by downloads (the repo's own plus its quantizations).
        out["candidates"].sort(key=lambda c: (c["lineage"] != "confirmed", -(c["downloads"] + c["downloads_quants"])))
        if self.pirateface:
            for repo in repos:
                out["pirateface"][repo] = self.pirate(repo)
            # Only confirmed candidates: an unverified name match is not worth a lookup.
            for c in [c for c in out["candidates"] if c["lineage"] == "confirmed"][: self.max_candidates]:
                c["pirateface"] = self.pirate(c["repo"])
        return out

    def _flag_size_mismatch(self, repos: list[str], out: dict) -> None:
        """Uploaders sometimes declare the wrong base_model (an 8B Qwen3 GGUF that says it
        quantizes 671B DeepSeek-R1; a Qwen3.6-35B-A3B GGUF that lists Qwen3-30B-A3B first).
        When both parameter counts are known and differ by more than SIZE_TOLERANCE, or both
        architectures are known and differ (GGUF_TO_CONFIG allows llama.cpp spellings), the hit moves from
        candidates to lineage_suspect; --write never drafts those."""
        base_params, base_arch = {}, {}
        for repo in repos:
            info = self.info(repo) or {}
            if size_of(info).get("params"):
                base_params[repo.lower()] = size_of(info)["params"]
            if arch_of(info):
                base_arch[repo.lower()] = arch_of(info)
        keep = []
        for c in out["candidates"]:
            base = c["path"][-1] if c["path"] else ""
            bp, ba = base_params.get(base.lower()), base_arch.get(base.lower())
            p, a = c.get("params"), c.get("arch")
            reason = None
            # An adapter (LoRA) declares only its own small weights and often no architecture.
            if c["lineage"] == "confirmed" and c["relation"] != "adapter":
                if bp and p and abs(p - bp) / bp > SIZE_TOLERANCE:
                    reason = f"{_fmt_n(p)} params vs {_fmt_n(bp)} for {base}"
                elif ba and a and not same_arch(a, ba):
                    reason = f"architecture {a[1]} ({a[0]}) vs {ba[1]} ({ba[0]}) for {base}"
            if reason:
                c["lineage"] = "suspect"
                c["suspect_reason"] = reason
                out["lineage_suspect"].append(c)
            else:
                keep.append(c)
        out["candidates"] = keep

    def _collect(self, entry: dict, repo: str, hits: dict[str, set[str]], out: dict) -> None:
        base = norm(repo_name(repo))
        primaries: dict[str, dict] = {c["repo"]: c for c in out["candidates"]}
        for hid in sorted(hits):
            if hid.lower() == repo.lower():
                continue
            m = self._info.get(hid) or {"id": hid}
            registered_child = "registry" in hits[hid]
            if not keywords_in(m, repo) and not registered_child:
                out["excluded"].append({"repo": hid, "reason": "keyword only in the base's own name"})
                continue
            if "distill" in norm(hid) and "distill" not in base:
                out["excluded"].append({"repo": hid, "reason": "a distill into another model, not a derivative"})
                continue
            chain, outcome = self.lineage(hid, repo)
            if outcome == "elsewhere" or (outcome == "unknown" and base not in norm(hid)):
                root = chain[-1][0]
                out["excluded"].append({"repo": hid, "reason": f"lineage leads to {root}, not {repo}"
                                        if outcome == "elsewhere" else "no lineage and name lacks the base name"})
                continue
            # The candidate is the first repo in the chain that is not a quantization of its parent.
            idx = next((i for i, (_, rel) in enumerate(chain) if rel != "quantized"), None)
            if idx is None:
                # Only quantizations up to the end of the chain. When that end is our base, the hit
                # is a quant of the base itself: it counts only if it carries a keyword of its own
                # (an abliterated GGUF tagged straight onto the original, which happens).
                idx = len(chain) - 1 if outcome == "unknown" else 0
            prim = chain[idx][0]
            if prim.lower() == repo.lower():
                continue
            pm = self.info(prim) or {"id": prim}
            c = primaries.get(prim)
            if c is None:
                p_parent, p_rel = self.parent(prim)
                path_after = [r for r, _ in chain[idx + 1:]] + ([repo] if outcome == "reaches" else [])
                if path_after:
                    p_parent = path_after[0]  # the parent on the path to our base (merges have several)
                reg = self.by_repo.get(prim.lower())
                c = {
                    "repo": prim,
                    "url": f"{HF}/{prim}",
                    "registered": reg["id"] if reg else None,
                    "hf_status": "ok" if self._info.get(prim) else self._info.get(prim + "#status", {}).get("status"),
                    "parent": p_parent,
                    "relation": p_rel,
                    "lineage": "confirmed" if outcome == "reaches" else "unknown",
                    "path": [r for r, _ in chain[idx:]] + ([repo] if outcome == "reaches" else []),
                    "keywords": keywords_in(pm, repo) or keywords_in(m, repo),
                    "found_by": [],
                    "downloads": pm.get("downloads") or 0,
                    "likes": pm.get("likes") or 0,
                    "license": license_of(pm),
                    "last_modified": pm.get("lastModified"),
                    "gated": pm.get("gated") or False,
                    **size_of(pm),
                    "arch": arch_of(pm),
                    "variant_guess": variant_guess(pm if keywords_in(pm, repo) else m,
                                                   p_rel if p_rel != "registry" else None, repo),
                    "downloads_quants": 0,
                    "quants": [],
                }
                primaries[prim] = c
                out["candidates"].append(c)
            c["found_by"] = sorted(set(c["found_by"]) | hits[hid])
            if hid != prim and hid not in {q["repo"] for q in c["quants"]}:
                c["quants"].append({"repo": hid, "downloads": m.get("downloads") or 0, **size_of(m)})
                c["downloads_quants"] += m.get("downloads") or 0
        for c in out["candidates"]:
            c["quants"].sort(key=lambda q: -q["downloads"])

    # ------------------------------------------------------------ Pirate Face

    def pirate(self, repo: str) -> dict:
        page = f"{PF}/{repo}"
        status, body = self.fetcher.get(f"{PF}/api/torrents?{urlencode({'repo': repo})}",
                                        {"user-agent": USER_AGENT, "accept": "application/json"})
        if status == 200 and isinstance(body, dict) and str(body.get("magnet", "")).startswith("magnet:?"):
            return {"status": "mirrored", "page": page, "magnet": body["magnet"],
                    "revision": body.get("revision"), "seeders": body.get("seeders"),
                    "leechers": body.get("leechers")}
        if status == 404 and isinstance(body, dict) and body.get("error") == "not listed":
            return {"status": "not mirrored", "page": page}
        detail = body.get("error") if isinstance(body, dict) else None
        return {"status": "unavailable", "page": page, "http_status": status, "detail": detail}


# ---------------------------------------------------------------- report

def find(root: Path, fetcher: Fetcher, models: list[str] | None = None, *, pirateface: bool = True,
         hf_token: str | None = None, max_candidates: int = 15) -> dict:
    registry = [e for _, e in load_registry(root)]
    selected = [e for e in registry if (e.get("aliases") or {}).get("huggingface")]
    if models:
        want = {m.lower() for m in models}
        unknown = want - {e["id"].lower() for e in registry}
        if unknown:
            raise AlternativesError(f"not in models/: {', '.join(sorted(unknown))}")
        selected = [e for e in selected if e["id"].lower() in want]
        missing = want - {e["id"].lower() for e in selected}
        if missing:
            raise AlternativesError(f"no aliases.huggingface for: {', '.join(sorted(missing))}")
    finder = Finder(fetcher, registry, hf_token=hf_token, pirateface=pirateface, max_candidates=max_candidates)
    results = [finder.find_for(e) for e in selected]
    hf_calls = [e for e in finder.errors if e["source"] == "huggingface" and e["status"] != 200]
    return {
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "keywords": list(KEYWORDS),
        "note": "Candidates only. Nothing here has been benchmarked; a person approves a candidate "
                "before it goes into models/, and benchmarking one needs the PM's OK (budget).",
        "requests": fetcher.requests,
        "hf_failures": len(hf_calls),
        "warnings": finder.errors,
        "models": results,
    }


def _fmt_n(n) -> str:
    if n is None:
        return ""
    for unit, div in (("B", 1e9), ("M", 1e6), ("k", 1e3)):
        if n >= div:
            return f"{n / div:.1f}{unit}"
    return str(n)


def _relation(c: dict) -> str:
    if c["relation"] == "registry":
        return f"registered derivative of `{c['parent']}`"
    return f"{c['relation'] or '?'} of `{c['parent'] or '?'}`"


def markdown(report: dict) -> str:
    lines = [f"# Alternatives candidates ({report['generated_at']})", "", report["note"], ""]
    for r in report["models"]:
        lines += [f"## {r['model']}", ""]
        for repo, pf in r["pirateface"].items():
            lines.append(f"- Pirate Face for the registered repo `{repo}`: **{pf['status']}**"
                         + (f" ({pf.get('seeders')} seeders)" if pf["status"] == "mirrored" else ""))
        if not r["candidates"]:
            lines += ["", "No candidates found.", ""]
            continue
        confirmed = [c for c in r["candidates"] if c["lineage"] == "confirmed"]
        unverified = [c for c in r["candidates"] if c["lineage"] != "confirmed"]
        for title, rows in ((f"Lineage confirmed ({len(confirmed)})", confirmed),
                            (f"Name match, lineage unknown ({len(unverified)}, top 10)", unverified[:10])):
            if not rows:
                continue
            lines += ["", f"### {title}", "",
                      "| Repo | Relation | Kind (guess) | Downloads (+quants) | Likes | License | Params | Updated | Pirate Face |",
                      "|---|---|---|---|---|---|---|---|---|"]
            for c in rows:
                pf = (c.get("pirateface") or {}).get("status", "not checked")
                reg = f" (registered: `{c['registered']}`)" if c["registered"] else ""
                lines.append(
                    f"| [{c['repo']}]({c['url']}){reg} | {_relation(c)} "
                    f"| {c['variant_guess']['kind']} | {c['downloads']:,} (+{c['downloads_quants']:,}) | {c['likes']} "
                    f"| {c['license'] or '?'} | {_fmt_n(c.get('params'))} | {(c['last_modified'] or '')[:10]} | {pf} |")
        if r.get("lineage_suspect"):
            lines += ["", f"### Lineage suspect ({len(r['lineage_suspect'])}): declared base, wrong size", ""]
            lines += [f"- [{c['repo']}]({c['url']}): {c['suspect_reason']}" for c in r["lineage_suspect"]]
        if r["excluded"]:
            lines += ["", f"<details><summary>{len(r['excluded'])} name matches excluded</summary>", ""]
            lines += [f"- `{x['repo']}`: {x['reason']}" for x in r["excluded"]]
            lines += ["", "</details>"]
        lines.append("")
    if report["warnings"]:
        lines += ["## Warnings", ""] + [f"- {w['source']} `{w['query']}`: {w.get('detail') or 'HTTP ' + str(w['status'])}"
                                        for w in report["warnings"]] + [""]
    return "\n".join(lines)


def slug(repo: str) -> str:
    return re.sub(r"[^a-z0-9.-]+", "-", repo_name(repo).lower()).strip("-.")


def write_stubs(root: Path, report: dict, top: int = 3) -> list[Path]:
    """Draft models/<id>.yaml for the top unregistered, lineage-confirmed candidates of each model
    (by downloads incl. quantizations). Never overwrites."""
    registry = {e["id"]: e for _, e in load_registry(root)}
    written = []
    for r in report["models"]:
        base = registry[r["model"]]
        picks = [c for c in r["candidates"] if not c["registered"] and c["lineage"] == "confirmed"][:top]
        for c in picks:
            mid = slug(c["repo"])
            path = root / "models" / f"{mid}.yaml"
            if path.exists() or mid in registry:
                continue
            aliases = {"huggingface": [c["repo"]]}
            if (c.get("pirateface") or {}).get("status") == "mirrored":
                aliases["pirateface"] = [c["pirateface"]["page"]]
            stub = {
                "schema_version": 1,
                "id": mid,
                "display_name": repo_name(c["repo"]),
                "developer": c["repo"].split("/")[0],
                "origin": "china-finetune" if base.get("origin") in ("china", "china-finetune") else "other",
                "open_weights": True,
                # The direct parent may be an intermediate repo; the registry links to our model.
                "base_model": r["model"],
                "variant": c["variant_guess"],
                "aliases": aliases,
                "links": {"huggingface": c["url"]},
                "notes": f"DRAFT from bench alternatives find: {c['relation'] or 'derivative'} of {c['parent']}, "
                         f"{c['downloads']:,} downloads, license {c['license'] or 'unknown'}. "
                         "Review the model card before keeping this entry; not benchmarked yet.",
            }
            path.write_text(yaml.safe_dump(stub, sort_keys=False, allow_unicode=True), encoding="utf-8")
            written.append(path)
    return written


def run(root: Path, models: list[str] | None, out: Path, *, write: bool = False, write_top: int = 3, pirateface: bool = True,
        record: Path | None = None, max_candidates: int = 15, transport: httpx.BaseTransport | None = None) -> int:
    with httpx.Client(transport=transport, timeout=30.0, follow_redirects=True) as client:
        fetcher = Fetcher(client, record=record)
        report = find(root, fetcher, models, pirateface=pirateface, hf_token=os.environ.get("HF_TOKEN") or None,
                      max_candidates=max_candidates)
    out.mkdir(parents=True, exist_ok=True)
    (out / "alternatives.json").write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    (out / "alternatives.md").write_text(markdown(report), encoding="utf-8")
    n = sum(len(r["candidates"]) for r in report["models"])
    print(f"{n} candidates for {len(report['models'])} models ({report['requests']} requests); "
          f"wrote {out / 'alternatives.json'} and {out / 'alternatives.md'}")
    if write:
        for p in write_stubs(root, report, write_top):
            print(f"drafted {p.relative_to(root)}")
    expected = sum(len(r["huggingface"]) for r in report["models"]) * (2 * len(KEYWORDS) + len(TAGS))
    if expected and report["hf_failures"] >= expected:
        print("bench: every Hugging Face query failed; is the network up?")
        return 1
    return 0

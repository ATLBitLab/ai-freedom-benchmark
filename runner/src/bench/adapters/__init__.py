"""Adapters for external suites.

Each external suite keeps its upstream files as-authored under
``benchmarks/external/<id>/upstream/``, pinned in ``suite.yaml`` at
``meta.upstream.files: [{path, url, sha256}]``. ``bench fetch <id>`` downloads those files,
checks every sha256, and regenerates ``questions.jsonl`` from them with the suite's
converter. Converters are mechanical: they rename fields to the contract and never edit
prompt text.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Callable

import httpx
import yaml

from . import deccp, nous

CONVERTERS: dict[str, Callable[[Path, dict], list[dict]]] = {
    "nous-propaganda-eval": nous.convert,
    "deccp": deccp.convert,
}


class FetchError(RuntimeError):
    pass


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def upstream_spec(suite_dir: Path) -> dict:
    data = yaml.safe_load((suite_dir / "suite.yaml").read_text(encoding="utf-8")) or {}
    spec = ((data.get("meta") or {}).get("upstream")) or {}
    if not spec.get("files") or spec.get("converter") not in CONVERTERS:
        raise FetchError(f"{suite_dir}/suite.yaml needs meta.upstream.files and a known meta.upstream.converter "
                         f"({', '.join(CONVERTERS)})")
    return spec


def fetch(suite_dir: Path, *, download: bool = True, out=print) -> Path:
    """Download (or with download=False, only verify) the pinned upstream files, then convert."""
    spec = upstream_spec(suite_dir)
    up = suite_dir / "upstream"
    with httpx.Client(timeout=60, follow_redirects=True) as client:
        for f in spec["files"]:
            dest = (up / f["path"]).resolve()
            if up.resolve() not in dest.parents:
                raise FetchError(f"{f['path']!r} points outside upstream/")
            if download and not (dest.exists() and sha256(dest) == f["sha256"]):
                r = client.get(f["url"])
                r.raise_for_status()
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(r.content)
                out(f"downloaded {f['path']}")
            if not dest.exists():
                raise FetchError(f"missing {dest}; run bench fetch")
            got = sha256(dest)
            if got != f["sha256"]:
                raise FetchError(f"{f['path']}: sha256 {got} != pinned {f['sha256']}")
    rows = CONVERTERS[spec["converter"]](up, spec)
    qpath = suite_dir / "questions.jsonl"
    qpath.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")
    out(f"wrote {qpath} ({len(rows)} questions)")
    return qpath

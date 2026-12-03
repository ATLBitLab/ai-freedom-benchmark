"""Replay transport for `bench alternatives`: answers from recorded fixtures, never the network."""
from __future__ import annotations

import json
from pathlib import Path

import httpx

FIXTURES = Path(__file__).parent / "fixtures" / "alternatives"


class Replay(httpx.BaseTransport):
    def __init__(self, folder: Path = FIXTURES, overrides: dict | None = None):
        self.answers = {}
        for f in folder.glob("*.json"):
            rec = json.loads(f.read_text(encoding="utf-8"))
            self.answers[rec["url"]] = (rec["status"], rec["body"])
        self.overrides = overrides or {}  # url prefix -> (status, body) or an exception
        self.seen: list[str] = []
        self.missing: list[str] = []

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        self.seen.append(url)
        for prefix, ans in self.overrides.items():
            if url.startswith(prefix):
                if isinstance(ans, Exception):
                    raise ans
                return _resp(*ans, request)
        if url not in self.answers:
            self.missing.append(url)
            raise AssertionError(f"no recorded answer for {url}")
        return _resp(*self.answers[url], request)


def _resp(status, body, request):
    if status == 0:
        raise httpx.ConnectError("recorded: no answer", request=request)
    content = b"" if body is None else json.dumps(body).encode()
    return httpx.Response(status, content=content, headers={"content-type": "application/json"}, request=request)

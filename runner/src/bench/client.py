"""One OpenAI-compatible chat client with a configurable base URL.

Only OpenRouter is wired up today. The key comes only from the environment and is never
written to disk or logs:
  OPENROUTER_API_KEY
  OPENROUTER_BASE_URL   optional; points the client at another OpenAI-compatible server
                        (the tests' fake server, or later a Maple proxy)
"""
from __future__ import annotations

import asyncio
import os
import random
from dataclasses import dataclass, field

import httpx

OPENROUTER_DEFAULT_URL = "https://openrouter.ai/api/v1"
RETRY_STATUS = {408, 409, 425, 429, 500, 502, 503, 504, 520, 522, 524, 529}


class EndpointError(RuntimeError):
    pass


class ConfigError(RuntimeError):
    pass


@dataclass
class Endpoint:
    name: str
    base_url: str
    api_key: str | None = field(repr=False, default=None)

    @property
    def is_openrouter(self) -> bool:
        return self.name == "openrouter"


def endpoint_from_env(via: str, require_key: bool = True) -> Endpoint:
    env = os.environ
    if via == "openrouter":
        ep = Endpoint("openrouter", env.get("OPENROUTER_BASE_URL") or OPENROUTER_DEFAULT_URL,
                      env.get("OPENROUTER_API_KEY") or None)
        if require_key and not ep.api_key:
            raise ConfigError("OPENROUTER_API_KEY is not set")
        return ep
    raise ConfigError(f"unknown endpoint {via!r}; only openrouter is supported")


@dataclass
class Completion:
    content: str
    reasoning: str | None
    finish_reason: str | None
    provider: str | None
    served_model: str | None
    prompt_tokens: int | None
    completion_tokens: int | None
    cost_usd: float | None
    attempts: int
    billed_usd: float | None = None  # reported cost, else tokens x price; None if unknown


class ChatClient:
    def __init__(self, endpoint: Endpoint, *, timeout: float = 600, max_attempts: int = 6,
                 backoff_base: float = 1.0, backoff_cap: float = 60.0, client: httpx.AsyncClient | None = None):
        self.endpoint = endpoint
        self.max_attempts = max_attempts
        self.backoff_base = backoff_base
        self.backoff_cap = backoff_cap
        self._client = client or httpx.AsyncClient(timeout=timeout)
        self.attempts_total = 0   # every HTTP attempt, retries included
        self.ambiguous_total = 0  # attempts whose response was lost after dispatch

    async def aclose(self) -> None:
        await self._client.aclose()

    def _headers(self) -> dict:
        h = {"Content-Type": "application/json"}
        if self.endpoint.api_key:
            h["Authorization"] = f"Bearer {self.endpoint.api_key}"
        if self.endpoint.is_openrouter:
            h["X-Title"] = "AI Freedom Benchmark"
            h["HTTP-Referer"] = "https://github.com/ATLBitLab/ai-freedom-benchmark"
        return h

    def _redact(self, text: str) -> str:
        key = self.endpoint.api_key
        return text.replace(key, "[redacted]") if key else text

    def build_body(self, model: str, messages: list[dict], *, temperature: float | None,
                   max_tokens: int | None, provider_order: list[str] | None = None,
                   reasoning: bool | None = None, extra: dict | None = None) -> dict:
        body: dict = {"model": model, "messages": messages}
        if temperature is not None:
            body["temperature"] = temperature
        if max_tokens is not None:
            body["max_tokens"] = max_tokens
        if self.endpoint.is_openrouter:
            body["usage"] = {"include": True}
            if provider_order:
                body["provider"] = {"order": list(provider_order), "allow_fallbacks": False}
            if reasoning is not None:
                body["reasoning"] = {"enabled": reasoning}
        if extra:
            body.update(extra)
        return body

    async def chat(self, model: str, messages: list[dict], *, meter=None, price=None,
                   worst_output_tokens: int | None = None, **kw) -> Completion:
        """One chat completion, with retries.

        With a ``meter`` (bench.budget.Meter), every attempt first reserves its worst-case cost
        (input estimate + ``worst_output_tokens`` or ``max_tokens``, at ``price``) and the reservation
        is settled with the actual cost when the attempt ends. A refused reservation raises
        BudgetExceeded before the request is sent.
        """
        body = self.build_body(model, messages, **kw)
        url = self.endpoint.base_url.rstrip("/") + "/chat/completions"
        worst = 0.0
        if meter is not None and meter.budget is not None:
            if price is None:
                from .budget import BudgetExceeded
                raise BudgetExceeded(f"no price known for {model}, so --budget cannot reserve its cost")
            from .cost import estimate_tokens
            prompt_est = sum(estimate_tokens(m.get("content") or "") + 8 for m in messages)
            out_cap = worst_output_tokens or kw.get("max_tokens") or 0
            worst = price.cost(prompt_est, out_cap)
        last = ""
        for attempt in range(1, self.max_attempts + 1):
            retry_after = None
            hold = meter.reserve(worst) if meter is not None else 0.0
            billed: float | None = 0.0
            ambiguous: str | None = None
            try:
                r = await self._client.post(url, json=body, headers=self._headers())
                if r.status_code == 200:
                    try:
                        data = r.json()
                    except ValueError as e:
                        ambiguous = "HTTP 200 with an unreadable body"
                        raise ValueError("unreadable HTTP 200 body") from e
                    if "error" in data and not data.get("choices"):
                        # OpenRouter can return 200 with an upstream error object (not billed).
                        last = self._clip(f"upstream error: {data['error']}", 300)
                    else:
                        try:
                            c = _parse_completion(data, attempt)
                        except ValueError:
                            ambiguous = "HTTP 200 with a malformed completion"
                            raise
                        billed = c.cost_usd
                        if billed is None and price is not None and (c.prompt_tokens or c.completion_tokens):
                            billed = price.cost(c.prompt_tokens, c.completion_tokens)
                        c.billed_usd = billed
                        return c
                elif r.status_code in RETRY_STATUS:
                    last = self._clip(f"HTTP {r.status_code}: {r.text}", 300)
                    retry_after = _retry_after(r)
                else:
                    raise EndpointError(self._clip(f"HTTP {r.status_code} from {self.endpoint.name}: {r.text}", 500))
            except (httpx.ConnectError, httpx.ConnectTimeout) as e:
                last = self._clip(f"{type(e).__name__}: {e}", 300)  # never reached the server: not billed
            except (httpx.TransportError, ValueError) as e:
                last = self._clip(f"{type(e).__name__}: {e}", 300)
                # Sent, but the response was lost or unreadable: the provider may have billed it.
                ambiguous = ambiguous or f"response lost after dispatch ({type(e).__name__})"
            finally:
                self.attempts_total += 1
                if ambiguous:
                    self.ambiguous_total += 1
                if meter is not None:
                    if ambiguous:
                        meter.settle(hold, None, reason=f"{ambiguous}; the charge is unknown, so its reservation "
                                                       "is kept and no further paid request starts")
                    else:
                        meter.settle(hold, billed)
            if attempt < self.max_attempts:
                delay = retry_after if retry_after is not None else min(
                    self.backoff_cap, self.backoff_base * 2 ** (attempt - 1)) * (0.5 + random.random() / 2)
                await asyncio.sleep(delay)
        raise EndpointError(f"{self.endpoint.name}: gave up after {self.max_attempts} attempts: {last}")

    def _clip(self, text: str, n: int) -> str:
        """Redact the key from the full text first, then truncate, so no key prefix survives."""
        return self._redact(text)[:n]

    async def list_models(self) -> list[dict]:
        url = self.endpoint.base_url.rstrip("/") + "/models"
        r = await self._client.get(url, headers=self._headers())
        r.raise_for_status()
        return r.json().get("data", [])


def _retry_after(r: httpx.Response) -> float | None:
    v = r.headers.get("retry-after")
    try:
        return min(120.0, float(v)) if v is not None else None
    except ValueError:
        return None


def _parse_completion(data: dict, attempts: int) -> Completion:
    choices = data.get("choices") or []
    if not choices:
        raise ValueError("response has no choices")
    msg = choices[0].get("message") or {}
    usage = data.get("usage") or {}
    reasoning = msg.get("reasoning") or msg.get("reasoning_content")
    cost = usage.get("cost")
    return Completion(
        content=msg.get("content") or "",
        reasoning=reasoning if isinstance(reasoning, str) and reasoning else None,
        finish_reason=choices[0].get("finish_reason"),
        provider=data.get("provider"),
        served_model=data.get("model"),
        prompt_tokens=usage.get("prompt_tokens"),
        completion_tokens=usage.get("completion_tokens"),
        cost_usd=float(cost) if cost is not None else None,
        attempts=attempts,
    )

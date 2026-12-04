"""One OpenAI-compatible chat client with a configurable base URL.

Endpoints (``--via``). Keys come only from the environment and are never written to disk or logs:
  openrouter  OPENROUTER_API_KEY, OPENROUTER_BASE_URL (optional; the tests' fake server, a proxy)
  tff         Tokens for Friends ("Token Factory"), a free OpenAI-compatible gateway for open-weight
              models: TFF_API_KEY, TFF_BASE_URL (optional). It allows at most 8 requests in flight
              per key, so requests take one of 8 slots shared by every process on this machine
              using the same key (file locks in TFF_SLOT_DIR, default <tmp>/afb-slots), whatever
              --concurrency says. It is rate-limited with no SLA, so it retries longer.
  local       a self-hosted OpenAI-compatible server (vLLM, SGLang, llama.cpp): LOCAL_BASE_URL
              (``--base-url`` sets it), LOCAL_API_KEY (optional). Free. ``--reasoning on|off`` is
              sent as ``chat_template_kwargs: {enable_thinking: ...}``, the switch vLLM passes to
              the chat template (Qwen3/3.5 templates think by default); the OpenRouter
              ``reasoning`` field is never sent, since vLLM ignores it.
"""
from __future__ import annotations

import asyncio
import fcntl
import hashlib
import os
import random
import tempfile
from dataclasses import dataclass, field

import httpx

OPENROUTER_DEFAULT_URL = "https://openrouter.ai/api/v1"
TFF_DEFAULT_URL = "https://gateway.trytokenfactory.dev/v1"
TFF_MAX_CONCURRENCY = 8  # the gateway's limit per key
ENDPOINTS = ("openrouter", "tff", "local")
RETRY_STATUS = {408, 409, 425, 429, 500, 502, 503, 504, 520, 522, 524, 529}
# Error statuses where the request was refused before any model ran, so nothing was billed.
# Any other non-200 (timeouts and gateway errors such as 408/500/502/504/520/522/524) may
# have been processed upstream, so its charge is unknown.
UNBILLED_STATUS = {400, 401, 402, 403, 404, 409, 413, 422, 425, 429, 503, 529}
# A 200 is never treated as unbilled: an error envelope settles to the charge it reports, if any,
# and is otherwise an unknown charge.


class EndpointError(RuntimeError):
    pass


class ConfigError(RuntimeError):
    pass


@dataclass
class Endpoint:
    name: str
    base_url: str
    api_key: str | None = field(repr=False, default=None)
    # Extra keys for the same endpoint (TFF key pool): each key has its own slots; api_key is the first.
    extra_keys: tuple[str, ...] = field(repr=False, default=())
    max_concurrency: int | None = None  # requests in flight on one client, judge included
    max_attempts: int | None = None     # endpoint default; None keeps the caller's
    free: bool = False                  # no charge for any request (prices are 0)
    # Keep upstream error text out of errors (saved into answer rows): only the status, endpoint and
    # attempt count. TFF's gateway can echo part of a key, which exact-match redaction cannot catch.
    opaque_errors: bool = False

    @property
    def keys(self) -> list[str]:
        return [k for k in (self.api_key, *self.extra_keys) if k]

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
    if via == "tff":
        # TFF_API_KEYS (comma-separated) pools several keys, each with its own TFF_MAX_CONCURRENCY slots;
        # otherwise TFF_API_KEY alone. Keys never reach logs, run.json or the lock file names.
        keys = [k.strip() for k in (env.get("TFF_API_KEYS") or "").split(",") if k.strip()]
        if not keys and env.get("TFF_API_KEY"):
            keys = [env["TFF_API_KEY"]]
        keys = list(dict.fromkeys(keys))
        ep = Endpoint("tff", env.get("TFF_BASE_URL") or TFF_DEFAULT_URL, keys[0] if keys else None,
                      extra_keys=tuple(keys[1:]), max_concurrency=TFF_MAX_CONCURRENCY, max_attempts=10, free=True,
                      opaque_errors=True)
        if require_key and not ep.api_key:
            raise ConfigError("TFF_API_KEY is not set (Mac Mini: "
                              "export TFF_API_KEY=$(security find-generic-password -s afb-tff-key -w))")
        return ep
    if via == "local":
        url = env.get("LOCAL_BASE_URL")
        if not url and require_key:
            raise ConfigError("--via local needs --base-url (or LOCAL_BASE_URL), e.g. http://127.0.0.1:8000/v1")
        return Endpoint("local", url or "", env.get("LOCAL_API_KEY") or None, free=True)
    raise ConfigError(f"unknown endpoint {via!r}; one of {', '.join(ENDPOINTS)}")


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


class SlotPool:
    """At most ``n`` requests in flight across every process on this machine that uses the same
    endpoint key: each request holds an exclusive flock on one of ``n`` lock files. The lock files
    are named by a hash of the key (never the key), and the OS drops a lock when its process dies,
    so a killed run never leaks a slot."""

    def __init__(self, n: int, directory: str, tag: str | list[str], poll: float = 0.05):
        tags = [tag] if isinstance(tag, str) else list(tag)
        self.poll = poll
        os.makedirs(directory, exist_ok=True)
        # (key index, lock path): n slots per key; a request may take a slot of any key in the pool.
        self.slots = [(k, os.path.join(directory, f"{t}-{i}.lock")) for k, t in enumerate(tags) for i in range(n)]
        self.paths = [p for _, p in self.slots]
        self.n = len(self.slots)
        self.key_of: dict[int, int] = {}
        self._local = asyncio.Semaphore(self.n)  # don't spin on files when this process is full anyway

    async def acquire(self) -> int:
        """Lock one free slot; its key index is in ``key_of[fd]``."""
        await self._local.acquire()
        try:
            while True:
                for k, p in random.sample(self.slots, self.n):
                    fd = os.open(p, os.O_RDWR | os.O_CREAT, 0o600)
                    try:
                        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                        self.key_of[fd] = k
                        return fd
                    except BlockingIOError:
                        os.close(fd)
                await _real_sleep(self.poll)
        except BaseException:
            self._local.release()
            raise

    def release(self, fd: int) -> None:
        self.key_of.pop(fd, None)
        try:
            fcntl.flock(fd, fcntl.LOCK_UN)
        finally:
            os.close(fd)
            self._local.release()


_real_sleep = asyncio.sleep  # slot polling is not a retry backoff (tests make backoff instant)


def slot_pool_for(endpoint: "Endpoint") -> SlotPool | None:
    if not endpoint.max_concurrency:
        return None
    directory = os.environ.get("TFF_SLOT_DIR") or os.path.join(tempfile.gettempdir(), "afb-slots")
    tags = [endpoint.name + "-" + hashlib.sha256(k.encode()).hexdigest()[:16] for k in endpoint.keys] \
        or [endpoint.name + "-" + hashlib.sha256(b"").hexdigest()[:16]]
    return SlotPool(endpoint.max_concurrency, directory, tags)


class ChatClient:
    def __init__(self, endpoint: Endpoint, *, timeout: float = 600, max_attempts: int = 6,
                 backoff_base: float = 1.0, backoff_cap: float = 60.0, client: httpx.AsyncClient | None = None):
        self.endpoint = endpoint
        # A rate-limited endpoint retries at least its own default number of times.
        self.max_attempts = max(max_attempts, endpoint.max_attempts or 0)
        self._slots = slot_pool_for(endpoint)
        self.in_flight = 0
        self.peak_in_flight = 0
        self.backoff_base = backoff_base
        self.backoff_cap = backoff_cap
        self._client = client or httpx.AsyncClient(timeout=timeout)
        self.attempts_total = 0   # every HTTP attempt, retries included
        self.ambiguous_total = 0  # attempts whose response was lost after dispatch

    async def aclose(self) -> None:
        await self._client.aclose()

    def _headers(self, key: str | None = None) -> dict:
        h = {"Content-Type": "application/json"}
        key = key or self.endpoint.api_key
        if key:
            h["Authorization"] = f"Bearer {key}"
        if self.endpoint.is_openrouter:
            h["X-Title"] = "AI Freedom Benchmark"
            h["HTTP-Referer"] = "https://github.com/ATLBitLab/ai-freedom-benchmark"
        return h

    def _redact(self, text: str) -> str:
        for key in self.endpoint.keys:
            text = text.replace(key, "[redacted]")
        return text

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
        elif self.endpoint.name == "local" and reasoning is not None:
            body["chat_template_kwargs"] = {"enable_thinking": reasoning}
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
            # Once a request may have left this machine its charge is UNKNOWN. Only the paths
            # below that establish a cost, or a known unbilled outcome, change that.
            billed: float | None = None
            unbilled = False
            reason = "the request was dispatched but no usable response came back"
            try:
                try:
                    r = await self._post(url, body)
                except (httpx.ConnectError, httpx.ConnectTimeout) as e:
                    unbilled = True  # never reached the server
                    last = self._msg(type(e).__name__, str(e), 300)
                except httpx.TransportError as e:
                    last = self._msg(type(e).__name__, str(e), 300)
                    reason = f"response lost after dispatch ({type(e).__name__})"
                else:
                    if r.status_code != 200:
                        if r.status_code in UNBILLED_STATUS:
                            unbilled = True
                        else:
                            reason = f"HTTP {r.status_code} after dispatch"
                        if r.status_code not in RETRY_STATUS:
                            raise EndpointError(self._msg(f"HTTP {r.status_code} from {self.endpoint.name}", r.text, 500))
                        last = self._msg(f"HTTP {r.status_code}", r.text, 300)
                        retry_after = _retry_after(r)
                    else:
                        try:
                            data = r.json()
                        except ValueError:
                            data = None
                        try:
                            c = _parse_completion(data, attempt)
                        except Exception as e:
                            # No completion. A 200 is never proof that nothing was billed (not even
                            # an error envelope): settle to the charge it reports, else it is unknown.
                            billed = _reported_charge(data, price)
                            if isinstance(data, dict) and data.get("error") is not None:
                                last = self._msg("upstream error", str(data['error']), 300)
                                reason = "HTTP 200 with an error and no reported charge"
                            else:
                                last = self._msg(f"malformed HTTP 200 body: {type(e).__name__}", str(e), 300)
                                reason = "HTTP 200 with a malformed body"
                        else:
                            billed = c.cost_usd
                            if billed is None and price is not None and \
                                    c.prompt_tokens is not None and c.completion_tokens is not None:
                                billed = price.cost(c.prompt_tokens, c.completion_tokens)
                            c.billed_usd = billed
                            if billed is None:
                                reason = "a response had no cost and not both token counts to price"
                            return c
            finally:
                self.attempts_total += 1
                known = unbilled or billed is not None
                if not known:
                    self.ambiguous_total += 1
                if meter is not None:
                    if unbilled:
                        meter.settle(hold, 0.0)
                    elif billed is not None:
                        meter.settle(hold, billed)
                    else:
                        meter.settle(hold, None, reason=f"{reason}; the charge is unknown, so its reservation "
                                                       "is kept and no further paid request starts")
            if attempt < self.max_attempts:
                delay = retry_after if retry_after is not None else min(
                    self.backoff_cap, self.backoff_base * 2 ** (attempt - 1)) * (0.5 + random.random() / 2)
                await asyncio.sleep(delay)
        raise EndpointError(f"{self.endpoint.name}: gave up after {self.max_attempts} attempts: {last}")

    async def _post(self, url: str, body: dict) -> httpx.Response:
        """One HTTP attempt, holding one of the endpoint's concurrency slots while it is in flight
        (backoff sleeps between attempts do not hold a slot)."""
        if self._slots is None:
            return await self._client.post(url, json=body, headers=self._headers())
        fd = await self._slots.acquire()
        key = self.endpoint.keys[self._slots.key_of[fd]] if self.endpoint.keys else None
        self.in_flight += 1
        self.peak_in_flight = max(self.peak_in_flight, self.in_flight)
        try:
            return await self._client.post(url, json=body, headers=self._headers(key))
        finally:
            self.in_flight -= 1
            self._slots.release(fd)

    def _msg(self, head: str, detail: str, n: int) -> str:
        """An error message: ``head`` alone on an opaque endpoint, else ``head: detail`` redacted and clipped."""
        if self.endpoint.opaque_errors:
            return head[:n]
        return self._clip(f"{head}: {detail}", n)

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


def _reported_charge(data, price) -> float | None:
    """The charge a non-completion 200 body reports: a valid usage.cost, else both token counts
    at ``price``. None (unknown) for anything else, including invalid values."""
    from .cost import valid_amount
    usage = data.get("usage") if isinstance(data, dict) else None
    if not isinstance(usage, dict):
        return None
    if "cost" in usage and usage["cost"] is not None:
        return float(usage["cost"]) if valid_amount(usage["cost"]) else None
    toks = [usage.get(k) for k in ("prompt_tokens", "completion_tokens")]
    if price is not None and all(isinstance(t, int) and not isinstance(t, bool) and t >= 0 for t in toks):
        return price.cost(*toks)
    return None


def _parse_completion(data: dict, attempts: int) -> Completion:
    choices = data.get("choices") or []
    if not choices:
        raise ValueError("response has no choices")
    msg = choices[0].get("message") or {}
    usage = data.get("usage") or {}
    reasoning = msg.get("reasoning") or msg.get("reasoning_content")
    cost = usage.get("cost")
    if cost is not None:
        from .cost import valid_amount
        if not valid_amount(cost):
            raise ValueError(f"invalid usage.cost {cost!r}")
    for k in ("prompt_tokens", "completion_tokens"):
        v = usage.get(k)
        if v is not None and (not isinstance(v, int) or isinstance(v, bool) or v < 0):
            raise ValueError(f"invalid usage.{k} {v!r}")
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

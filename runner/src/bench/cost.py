"""Token and cost estimates for ``--dry-run`` and ``--budget``.

Prices come from OpenRouter's public ``/models`` list (USD per token), or from
``--price-in/--price-out`` (USD per million tokens) when no price is listed.
Token counts are estimates: CJK characters count as one token each, other text as one token
per four characters. Real runs use the usage numbers the endpoint returns.
"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass

CJK = re.compile(r"[　-〿㐀-䶿一-鿿豈-﫿＀-￯]")


def estimate_tokens(text: str) -> int:
    if not text:
        return 0
    cjk = len(CJK.findall(text))
    return cjk + math.ceil((len(text) - cjk) / 4)


@dataclass
class Price:
    prompt: float      # USD per token
    completion: float  # USD per token
    source: str

    def cost(self, prompt_tokens: int | None, completion_tokens: int | None) -> float:
        return (prompt_tokens or 0) * self.prompt + (completion_tokens or 0) * self.completion


def price_from_openrouter_models(models: list[dict], model_id: str) -> Price | None:
    for m in models:
        if m.get("id") == model_id or m.get("canonical_slug") == model_id:
            p = m.get("pricing") or {}
            try:
                return Price(float(p.get("prompt", 0)), float(p.get("completion", 0)), "openrouter /models")
            except (TypeError, ValueError):
                return None
    return None


def manual_price(price_in: float | None, price_out: float | None) -> Price | None:
    if price_in is None and price_out is None:
        return None
    return Price((price_in or 0) / 1e6, (price_out or 0) / 1e6, "--price-in/--price-out")


def fmt_usd(x: float | None) -> str:
    return "unknown" if x is None else f"${x:,.4f}" if x < 1 else f"${x:,.2f}"

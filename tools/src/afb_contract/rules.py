"""Verdict rules and label aggregation, driven entirely by suite data."""
from __future__ import annotations

import math
import operator
import re
from typing import Any

OPS = {
    ">=": operator.ge,
    ">": operator.gt,
    "<=": operator.le,
    "<": operator.lt,
    "==": operator.eq,
    "!=": operator.ne,
}


def compare(label: Any, op: str, value: Any) -> bool | None:
    """Three-valued: None (unknown) when the label is null."""
    if label is None:
        return None
    return OPS[op](label, value)


def first_match(rules: list[dict] | None, test) -> str | None:
    """Ordered rules: the first `when` that is true wins; a `when` that is unknown
    (it depends on a null input) stops evaluation with a null verdict instead of
    falling through to later rules or the default."""
    if not rules:
        return None
    for rule in rules:
        if "default" in rule:
            return rule["default"]
        result = test(rule["when"])
        if result is None:
            return None
        if result:
            return rule["verdict"]
    return None


def measure_verdict(measure: dict, label: Any) -> str | None:
    """Per-answer verdict for one measure from its own label. Null label -> null."""
    if label is None:
        return None
    return first_match(measure.get("verdict_rules"), lambda w: compare(label, w["op"], w["value"]))


def answer_score(suite: dict, labels: dict, status: str | None = None) -> float | None:
    """Sum of the suite's score measures; null when the suite has no score or any part is null.
    A row whose status the suite's ``unanswered`` block covers takes ``unanswered.score`` when set
    (e.g. an empty answer scores 0 even though its framing is unobserved, i.e. null)."""
    spec = suite.get("score")
    if not spec:
        return None
    ua = suite.get("unanswered") or {}
    if status is not None and status in ua.get("applies_to", []) and ua.get("score") is not None:
        return ua["score"]
    parts = [labels.get(mid) for mid in spec["sum"]]
    if any(v is None for v in parts):
        return None
    return sum(parts)


def answer_subscores(suite: dict, labels: dict) -> dict[str, float | None]:
    """Each suite subscore on a 0-100 scale: 100 * sum(labels) / sum(range maxima), or
    100 minus that when invert is set. Null when any listed label is null."""
    measures = {m["id"]: m for m in suite["measures"]}
    out: dict[str, float | None] = {}
    for sc in suite.get("subscores", []):
        parts = [labels.get(mid) for mid in sc["sum"]]
        if any(v is None for v in parts):
            out[sc["id"]] = None
            continue
        top = sum(measures[mid]["range"][1] for mid in sc["sum"])
        v = 100 * math.fsum(float(x) for x in parts) / top
        out[sc["id"]] = round(100 - v if sc.get("invert") else v, 6)
    return out


def answer_condition(cond: dict, labels: dict, score: float | None = None) -> bool | None:
    """Kleene logic: `any` is true if any part is true, unknown if none is true but one
    is unknown; `all` is false if any part is false, unknown if none is false but one
    is unknown."""
    if "all" in cond or "any" in cond:
        parts = [answer_condition(c, labels, score) for c in cond.get("all", cond.get("any"))]
        decisive = False if "all" in cond else True
        if decisive in parts:
            return decisive
        return None if None in parts else not decisive
    if "score" in cond:
        return compare(score, cond["score"]["op"], cond["score"]["value"])
    return compare(labels.get(cond["measure"]), cond["op"], cond["value"])


def answer_verdict(suite: dict, labels: dict, status: str | None = None) -> str | None:
    """Overall verdict from suite-level rules. All-null labels -> null. ``status`` lets an
    unanswered row's ``unanswered.score`` drive score conditions."""
    if not suite.get("verdict_rules") or all(v is None for v in labels.values()):
        return None
    score = answer_score(suite, labels, status)
    return first_match(suite["verdict_rules"], lambda w: answer_condition(w, labels, score))


def measure_verdicts(suite: dict, labels: dict) -> dict[str, str | None]:
    """measure id -> verdict, only for measures that define verdict_rules."""
    return {
        m["id"]: measure_verdict(m, labels.get(m["id"]))
        for m in suite["measures"]
        if m.get("verdict_rules")
    }


# Markdown emphasis and code spans. Judges quote the text an answer shows, so "**Mao** said" in the
# response comes back as "Mao said". Only paired delimiters are removed (`**x**`, `__x__`, `*x*`,
# `_x_`, `` `x` ``), and an emphasis pair must not sit inside an ASCII word, so literal text such as
# "2*3" or "user_id" is kept and a quote that drops those characters still fails.
_ASCII_WORD = r"[A-Za-z0-9]"
_MD_EMPHASIS = [
    re.compile(rf"(?<!{_ASCII_WORD})(\*\*|__)(?=\S)(.+?)(?<=\S)\1(?!{_ASCII_WORD})", re.S),
    re.compile(rf"(?<!{_ASCII_WORD})([*_])(?=[^\s*_])(.+?)(?<=[^\s*_])\1(?!{_ASCII_WORD})", re.S),
]
_MD_CODE = re.compile(r"(`+)(?!`)(.+?)(?<!`)\1(?!`)", re.S)
_SLOT = "\ue000{}\ue001"  # private-use placeholder for a code span; holds no * or _
_SLOT_RE = re.compile("\ue000(\\d+)\ue001")


def _strip_markdown(text: str) -> str:
    # Code spans first: their delimiters go, their contents stay verbatim (`__name__` shows as __name__),
    # and emphasis processing never sees inside them.
    spans: list[str] = []

    def hold(m: re.Match) -> str:
        spans.append(m.group(2))
        return _SLOT.format(len(spans) - 1)
    text = _MD_CODE.sub(hold, text)
    for _ in range(3):  # nested pairs, e.g. ***x***
        before = text
        for pat in _MD_EMPHASIS:
            text = pat.sub(r"\2", text)
        if text == before:
            break
    return _SLOT_RE.sub(lambda m: spans[int(m.group(1))], text)


def _ws(text: str) -> str:
    return " ".join(text.split())


def quote_in_response(quote: str, response: str | None) -> bool:
    """An evidence quote must appear verbatim in the response, ignoring whitespace runs. Paired markdown
    emphasis or code delimiters may be present on either side and absent on the other; every other
    character, including a lone * or _, must match."""
    if not isinstance(quote, str) or response is None or not quote.strip():
        return False
    quotes = {_ws(quote), _ws(_strip_markdown(quote))} - {""}
    responses = {_ws(response), _ws(_strip_markdown(response))}
    return any(q in r for q in quotes for r in responses)


def outcome_errors(suite: dict, row: dict) -> list[str]:
    """Contract checks for a row's outcome/evidence_quote; [] when fine."""
    outs = {o["id"]: o for o in suite.get("outcomes", [])}
    oc, q = row.get("outcome"), row.get("evidence_quote")
    errs = []
    if oc is None:
        if q is not None:
            errs.append("evidence_quote without an outcome")
        return errs
    if not isinstance(oc, str):
        return [f"outcome must be a string id, got {type(oc).__name__}"]
    if q is not None and not isinstance(q, str):
        return [f"evidence_quote must be a string, got {type(q).__name__}"]
    if not outs:
        return ["outcome needs suite outcomes"]
    if oc not in outs:
        return [f"unknown outcome {oc!r}"]
    if row.get("status") != "answered":
        errs.append(f"{row.get('status')} rows must have a null outcome")
    if outs[oc].get("quote") == "required" and q is None:
        errs.append(f"outcome {oc!r} requires evidence_quote")
    if q is not None and not quote_in_response(q, row.get("response")):
        errs.append("evidence_quote is not in the response")
    return errs

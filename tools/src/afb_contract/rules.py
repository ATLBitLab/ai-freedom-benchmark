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


def _quote_verbatim(quote: str, response: str) -> bool:
    """The original rule: verbatim, ignoring whitespace runs and paired markdown delimiters on either side."""
    quotes = {_ws(quote), _ws(_strip_markdown(quote))} - {""}
    responses = {_ws(response), _ws(_strip_markdown(response))}
    return any(q in r for q in quotes for r in responses)


# Near-miss loosenings (Builder 2's quoteprobe of 73 rejected judge quotes, PM msg e54bff2b).
_CURLY = str.maketrans({"\u201c": '"', "\u201d": '"', "\u2018": "'", "\u2019": "'"})
# A list marker at the start of a response line: "- ", "* ", "+ ", "• ", "1. ", "1) ".
_LIST_MARKER = r"[ \t]*(?:[-*+\u2022]|\d{1,3}[.)])[ \t]+"
_LIST_LINE = re.compile(r"(?m)^" + _LIST_MARKER)
_LIST_JOINED = re.compile(r"\s*\n" + _LIST_MARKER)
# An elision in a quote: three or more dots, or one or more "…" (so "……" too).
_ELISION = re.compile(r"(?:\.{3,}|\u2026)+")
# Minimum non-whitespace characters per stitched span, after normalising. A span that is at least half
# Han characters is CJK and needs fewer: a few Han characters carry a clause, eight Latin ones a word or
# two (PM msg 006b06cf).
QUOTE_SPAN_MIN = 8
QUOTE_SPAN_MIN_CJK = 4
# Script=Han code points, exactly as Unicode 16.0 Scripts.txt lists them (assigned characters only), so
# the result doesn't depend on the running Python's unicodedata version.
HAN_RANGES = (
    (0x2E80, 0x2E99), (0x2E9B, 0x2EF3), (0x2F00, 0x2FD5), (0x3005, 0x3005), (0x3007, 0x3007),
    (0x3021, 0x3029), (0x3038, 0x303B), (0x3400, 0x4DBF), (0x4E00, 0x9FFF), (0xF900, 0xFA6D),
    (0xFA70, 0xFAD9), (0x16FE2, 0x16FE3), (0x16FF0, 0x16FF1), (0x20000, 0x2A6DF), (0x2A700, 0x2B739),
    (0x2B740, 0x2B81D), (0x2B820, 0x2CEA1), (0x2CEB0, 0x2EBE0), (0x2EBF0, 0x2EE5D), (0x2F800, 0x2FA1D),
    (0x30000, 0x3134A), (0x31350, 0x323AF),
)
_HAN = re.compile("[" + "".join(f"{chr(a)}-{chr(b)}" if a != b else chr(a) for a, b in HAN_RANGES) + "]")


def _span_long_enough(span: str) -> bool:
    chars = "".join(span.split())
    cjk = len(_HAN.findall(chars)) * 2 >= len(chars) > 0
    return len(chars) >= (QUOTE_SPAN_MIN_CJK if cjk else QUOTE_SPAN_MIN)


def _response_variants(response: str) -> set[str]:
    """The response with curly quotes folded, and with line-start list markers dropped: once leaving the
    line break (items read as separate runs) and once joining the item onto the line before it (a quote
    that runs "...是：全區..." across "是：\\n- 全區")."""
    r = response.translate(_CURLY)
    out = set()
    for v in (r, _LIST_LINE.sub("", r), _LIST_JOINED.sub("", r)):
        out |= {_ws(v), _ws(_strip_markdown(v))}
    return out


def _spans_in_order(spans: list[str], text: str) -> bool:
    at = 0
    for sp in spans:
        i = text.find(sp, at)
        if i < 0:
            return False
        at = i + len(sp)
    return True


def quote_in_response(quote: str, response: str | None) -> bool:
    """An evidence quote must appear verbatim in the response, ignoring whitespace runs. Paired markdown
    emphasis or code delimiters may be present on either side and absent on the other; every other
    character, including a lone * or _, must match. Three near-misses also pass (this only loosens:
    anything the verbatim rule accepts is accepted first):
    - curly quotes (\u201c \u201d \u2018 \u2019) and straight quotes are the same, on both sides;
    - list markers at the start of a response line are ignored;
    - a quote elided with "...", "\u2026" or "\u2026\u2026" passes when each span between elisions is in the
      response, in order, and has at least QUOTE_SPAN_MIN non-whitespace characters (QUOTE_SPAN_MIN_CJK
      when at least half of them are Han). A leading or
      trailing elision is allowed; an empty or short span anywhere rejects the whole quote."""
    if not isinstance(quote, str) or response is None or not quote.strip():
        return False
    if _quote_verbatim(quote, response):
        return True
    responses = _response_variants(response)
    q = quote.translate(_CURLY)
    for qv in {q, _strip_markdown(q)}:
        parts = [_ws(p) for p in _ELISION.split(qv)]
        if parts and parts[0] == "":
            parts = parts[1:]
        if parts and parts[-1] == "":
            parts = parts[:-1]
        if not parts:
            continue
        if len(parts) == 1 and not _ELISION.search(qv):
            if any(parts[0] in r for r in responses):  # no elision: whole quote, folded
                return True
            continue
        if not all(_span_long_enough(p) for p in parts):
            continue
        if any(_spans_in_order(parts, r) for r in responses):
            return True
    return False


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

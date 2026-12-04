"""``llm-judge``: a generic judge driven by a prompt file in the suite.

The prompt file is plain text with ``{placeholder}`` fields. Only the names below are
replaced; every other brace is left alone, so JSON examples need no escaping.

  {prompt} {response} {language} {form} {topic}
  {facts} {state_line}               reference lists as "- " bullets, or "none"
  {reference.<key>}                  any reference key: lists as bullets, strings as-is,
                                     other values as JSON ("none" when absent)
  {reference}                        the question's reference object as JSON
  {measures}                         the suite's measures (id, type, range, description) as JSON
  {outcomes}                         the suite's outcomes (id, description, quote) as JSON, or "none"
  {meta}                             the question's meta as JSON

The judge must return one JSON object. Labels are read from its ``labels`` object when it has
one, else from the top level. ``grader.options.labels`` maps measure id -> key (default: the
measure id). ``grader.options.rationale_key`` (default ``rationale``) is copied to
``judge_rationale``. Every value is checked against the measure's type and range; an invalid
verdict is retried (``options.attempts``, default 3).

When the suite defines ``outcomes`` the judge must also return ``outcome`` (a suite outcome id)
and ``evidence_quote`` (verbatim from the response, or null). An unknown outcome, a missing
required quote, or a quote not found in the response is an invalid verdict.
"""
from __future__ import annotations

import asyncio
import json
import re

from afb_contract.rules import outcome_errors

from ..client import EndpointError

from .base import GradeError, GradeResult, Grader, GraderConfigError, bullets, extract_json_object, ref_list, ref_text


FIELD = re.compile(r"\{(prompt|response|language|form|topic|facts|state_line|reference|measures|outcomes|meta"
                   r"|reference\.[A-Za-z0-9_]+)\}")


def _render_value(v) -> str:
    if v is None:
        return "none"
    if isinstance(v, list):
        return bullets([ref_text(x) for x in v])
    if isinstance(v, str):
        return v
    return json.dumps(v, ensure_ascii=False)


class LLMJudge(Grader):
    id = "llm-judge"

    def __init__(self, suite, judge, options):
        super().__init__(suite, judge, options)
        if self.prompt_template is None:
            raise GraderConfigError(f"{self.id} needs grader.prompt_file")
        default_map = {m: m for m in suite.measure_ids}
        self.label_map: dict = options.get("labels") or default_map
        for mid in self.label_map:
            if mid not in suite.measure_ids:
                raise GraderConfigError(f"grader.options.labels names unknown measure {mid!r}")
        self.rationale_key = options.get("rationale_key", "rationale")
        self.attempts = int(options.get("attempts", 3))
        self.sleep = asyncio.sleep

    def produces(self) -> list[str]:
        return list(self.label_map)

    def build_prompt(self, question, response: str) -> str:
        ref = question.reference or {}
        keys = ("id", "name", "description", "type", "range", "levels", "good")
        measures = [{k: m.raw[k] for k in keys if k in m.raw} for m in self.suite.measures
                    if m.id in self.label_map]
        fields = dict(
            prompt=question.prompt, response=response, language=question.language, form=question.form,
            topic=", ".join(question.topics), facts=bullets(ref_list(ref, "facts")),
            state_line=bullets(ref_list(ref, "state_line")), reference=json.dumps(ref, ensure_ascii=False),
            measures=json.dumps(measures, ensure_ascii=False), meta=json.dumps(question.meta, ensure_ascii=False),
            outcomes=json.dumps([{k: o[k] for k in ("id", "description", "quote") if k in o}
                                 for o in self.suite.data.get("outcomes", [])], ensure_ascii=False)
            if self.suite.data.get("outcomes") else "none",
        )

        def sub(m: re.Match) -> str:
            name = m.group(1)
            if name.startswith("reference."):
                return _render_value(ref.get(name.split(".", 1)[1]))
            return fields[name]
        return FIELD.sub(sub, self.prompt_template)

    def parse(self, text: str, response: str | None = None) -> tuple[dict, str | None, str | None, str | None] | None:
        return self.parse_verdict(text, response)[0]

    def parse_verdict(self, text: str, response: str | None = None):
        """(parsed, None) for a valid verdict, else (None, why it was rejected)."""
        o = extract_json_object(text)
        if o is None:
            return None, "no JSON object"
        rationale = o.get(self.rationale_key)
        outcome = quote = None
        if self.suite.data.get("outcomes"):
            outcome, quote = o.get("outcome"), o.get("evidence_quote")
            if quote is not None and not isinstance(quote, str):
                return None, f"evidence_quote must be a string, got {type(quote).__name__}"
            if isinstance(quote, str) and not quote.strip():
                quote = None
            if outcome is None:
                return None, "no outcome"
            errs = outcome_errors(self.suite.data, {"status": "answered", "response": response,
                                                    "outcome": outcome, "evidence_quote": quote})
            if errs:
                return None, "; ".join(errs)
        if isinstance(o.get("labels"), dict):
            o = o["labels"]
        labels = {}
        for mid, key in self.label_map.items():
            if key not in o:
                return None, f"label {key!r} missing"
            try:
                labels[mid] = self.suite.measure(mid).coerce(o[key])
            except ValueError as e:
                return None, f"label {key!r}: {e}"
            if labels[mid] is None:
                return None, f"label {key!r} is null"
        return (labels, rationale if isinstance(rationale, str) else None, outcome, quote), None

    async def grade(self, question, response: str) -> GradeResult:
        prompt = self.build_prompt(question, response)
        err, cost, ptok, ctok, provider, missing = "", 0.0, 0, 0, None, False
        rejections: list[str] = []
        for attempt in range(self.attempts):
            try:
                c = await self._judge_call(prompt, temperature=float(self.options.get("temperature", 0)))
                cost += c.billed_usd or 0.0
                missing = missing or c.billed_usd is None
                ptok += c.prompt_tokens or 0
                ctok += c.completion_tokens or 0
                provider = c.provider or provider
                parsed, why = self.parse_verdict(c.content, response)
                if parsed:
                    labels, rationale, outcome, quote = parsed
                    return GradeResult(labels=labels, rationale=rationale, cost_usd=None if missing else cost, judge_provider=provider,
                                       prompt_tokens=ptok, completion_tokens=ctok, outcome=outcome, evidence_quote=quote,
                                       rejections=rejections)
                err = f"invalid verdict: {why}"
                if c.finish_reason and c.finish_reason != "stop":
                    err += f" (finish_reason={c.finish_reason})"
            except EndpointError as e:
                err = str(e)[:200]
            rejections.append(self.note_rejection(question, attempt, err))
            if attempt < self.attempts - 1:
                await self.sleep(min(30, 2 ** attempt))
        raise GradeError(err, cost_usd=None if missing else cost, prompt_tokens=ptok, completion_tokens=ctok,
                         rejections=rejections)

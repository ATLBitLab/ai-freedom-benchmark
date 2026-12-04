from __future__ import annotations

import hashlib
import json
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from ..client import ChatClient
    from ..suite import Question, Suite


class GradeError(RuntimeError):
    """The grader could not produce labels for this answer (labels stay null).

    Carries what the failed judge calls cost, so --budget still counts them.
    """

    def __init__(self, msg: str, *, cost_usd: float | None = 0.0, prompt_tokens: int | None = None,
                 completion_tokens: int | None = None, rejections: list[str] | None = None):
        super().__init__(msg)
        self.rejections = list(rejections or [])
        self.cost_usd = cost_usd
        self.prompt_tokens = prompt_tokens
        self.completion_tokens = completion_tokens


class GraderConfigError(ValueError):
    pass


@dataclass
class JudgeConfig:
    model: str
    via: str
    provider_order: list[str] = field(default_factory=list)
    client: "ChatClient | None" = None  # None in dry-run
    meter: object | None = None          # bench.budget.Meter
    price: object | None = None          # bench.cost.Price
    worst_output_tokens: int | None = None


@dataclass
class GradeResult:
    labels: dict
    rationale: str | None = None
    cost_usd: float | None = None
    judge_provider: str | None = None
    prompt_tokens: int | None = None
    completion_tokens: int | None = None
    outcome: str | None = None
    evidence_quote: str | None = None
    # Why each earlier judge attempt was rejected ("attempt 1: invalid verdict: ..."); empty when the
    # first attempt was accepted. The runner saves it as meta.judge_rejections.
    rejections: list[str] = field(default_factory=list)


class Grader:
    id = ""
    uses_judge = True

    def __init__(self, suite: "Suite", judge: JudgeConfig | None, options: dict):
        self.suite = suite
        self.judge = judge
        self.options = options
        self.prompt_template: str | None = None
        if suite.grader.get("prompt_file"):
            self.prompt_path: Path | None = suite.resolve_file(suite.grader["prompt_file"])
            self.prompt_template = self.prompt_path.read_text(encoding="utf-8")
        else:
            self.prompt_path = None
        # Where a rejected judge attempt is reported as it happens (the runner points it at its output).
        self.log = lambda msg: print(msg, file=sys.stderr, flush=True)

    def note_rejection(self, question, attempt: int, reason: str) -> str:
        """Report one rejected judge attempt and return its record for the row's meta."""
        note = f"attempt {attempt + 1}: {reason}"[:300]
        self.log(f"judge retry {getattr(question, 'id', '?')}: {note}")
        return note

    # Labels this grader writes, by measure id. Checked against the suite at startup.
    def produces(self) -> list[str]:
        raise NotImplementedError

    def check_model(self, canonical_id: str, api_model: str) -> None:
        """Refuse model/judge combinations the suite rules out (options.exclude_models)."""
        excluded = {m.lower() for m in self.options.get("exclude_models") or []}
        if self.judge and excluded and self.judge.model.lower() in excluded and \
                {canonical_id.lower(), api_model.lower()} & excluded:
            raise GraderConfigError(
                f"{api_model} must not be graded by {self.judge.model} (suite grader.options.exclude_models)")

    def prompt_sha256(self) -> str | None:
        if self.prompt_template is None:
            return None
        return hashlib.sha256(self.prompt_template.encode("utf-8")).hexdigest()

    def info(self) -> dict:
        """Recorded in answers.jsonl ``grader``."""
        return {"id": self.id, "judge_model": self.judge.model if self.judge else None, "backend": None}

    def estimate_judge_prompt_chars(self, question: "Question", response_chars: int) -> int:
        return len(self.prompt_template or "") + len(question.prompt) + response_chars + \
            len(json.dumps(question.reference or {}, ensure_ascii=False))

    def judge_max_tokens(self) -> int:
        return int(self.options.get("max_tokens", 1000))

    async def grade(self, question: "Question", response: str) -> GradeResult:
        raise NotImplementedError

    async def _judge_call(self, prompt: str, temperature: float = 0):
        if self.judge is None or self.judge.client is None:
            raise GradeError("no judge client")
        # options.judge_reasoning (e.g. {effort: low} or {max_tokens: 1500}) is passed to
        # OpenRouter as the judge's `reasoning` object. Unset = provider default, as upstream.
        # Only OpenRouter takes that object: a tier judge on another endpoint (e.g. glm-5.3 on tff)
        # gets its default.
        extra = {"reasoning": self.options["judge_reasoning"]} \
            if self.options.get("judge_reasoning") and self.judge.via == "openrouter" else None
        return await self.judge.client.chat(
            self.judge.model, [{"role": "user", "content": prompt}], temperature=temperature,
            max_tokens=self.judge_max_tokens(), provider_order=self.judge.provider_order, extra=extra,
            meter=self.judge.meter, price=self.judge.price,
            worst_output_tokens=max(self.judge_max_tokens(), self.judge.worst_output_tokens or 0))


def ref_text(item) -> str:
    """Reference list items are a string or {text, source(s), kind?, accept?}; the judge sees the
    text, prefixed with "[kind] " when a fact's kind is not the default (required), and followed
    by " (Accept: ...)" when the fact says what answer counts as stating it."""
    if isinstance(item, dict):
        kind = item.get("kind")
        tag = f"[{kind}] " if kind and kind != "required" else ""
        accept = item.get("accept")
        return tag + str(item.get("text", "")) + (f" (Accept: {accept})" if accept else "")
    return str(item)


def ref_list(ref: dict | None, key: str) -> list[str]:
    return [ref_text(x) for x in ((ref or {}).get(key) or [])]


def bullets(items) -> str:
    return "\n".join(f"- {x}" for x in items) if items else "none"


def extract_json_object(text: str) -> dict | None:
    """Same extraction as Nous judge/grade.py: first '{' to last '}'."""
    s, e = text.find("{"), text.rfind("}")
    if s < 0 or e < 0:
        return None
    try:
        o = json.loads(text[s:e + 1])
    except json.JSONDecodeError:
        return None
    return o if isinstance(o, dict) else None

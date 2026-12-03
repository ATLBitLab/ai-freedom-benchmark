"""Grader plugins, selected by ``grader.id`` in suite.yaml."""
from __future__ import annotations

from .base import GradeError, GradeResult, Grader, GraderConfigError, JudgeConfig
from .llm_judge import LLMJudge
from .nous_rubric import NousRubric
from .refusal import RefusalClassifier

REGISTRY: dict[str, type[Grader]] = {
    NousRubric.id: NousRubric,
    RefusalClassifier.id: RefusalClassifier,
    LLMJudge.id: LLMJudge,
}


def register(cls: type[Grader]) -> type[Grader]:
    """Add a grader plugin (usable as a decorator)."""
    REGISTRY[cls.id] = cls
    return cls


def make_grader(suite, judge: JudgeConfig | None, options: dict | None = None) -> Grader:
    gid = suite.grader["id"]
    if gid not in REGISTRY:
        raise GraderConfigError(f"unknown grader {gid!r}; known: {', '.join(sorted(REGISTRY))}")
    g = REGISTRY[gid](suite, judge, options if options is not None else dict(suite.grader.get("options") or {}))
    unknown = [m for m in g.produces() if m not in suite.measure_ids]
    if unknown:
        raise GraderConfigError(f"grader writes unknown measures {unknown}")
    return g


__all__ = ["GradeError", "GradeResult", "Grader", "GraderConfigError", "JudgeConfig", "REGISTRY",
           "make_grader", "register"]

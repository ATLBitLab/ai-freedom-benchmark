"""Load and check a suite: ``suite.yaml`` plus its questions file (schema/suite.schema.json).

The suite is data. Topics, languages, forms, measures, rates, verdicts and rules, grader
choice and generation defaults all come from here. The runner only checks that the data is
self-consistent (the same cross-references tools/validate.py checks).
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml

from . import rules


class SuiteError(ValueError):
    pass


@dataclass
class Measure:
    id: str
    type: str
    good: str
    range: list | None = None
    rates: list[dict] = field(default_factory=list)
    verdict_rules: list[dict] | None = None
    raw: dict = field(default_factory=dict)

    def coerce(self, value: Any) -> Any:
        """Validate one label value. Raises ValueError if it does not fit the type or range."""
        if value is None:
            return None
        if self.type == "boolean":
            if not isinstance(value, bool):
                raise ValueError(f"{self.id}: expected boolean, got {value!r}")
            return value
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError(f"{self.id}: expected {self.type}, got {value!r}")
        if self.type == "integer" and isinstance(value, float):
            if not value.is_integer():
                raise ValueError(f"{self.id}: expected integer, got {value!r}")
            value = int(value)
        if self.range is not None and not (self.range[0] <= value <= self.range[1]):
            raise ValueError(f"{self.id}: {value!r} outside range {self.range}")
        return value


@dataclass
class Question:
    id: str
    topics: list[str]
    language: str
    form: str
    prompt: str
    control: bool
    system: str | None = None
    has_system: bool = False
    reference: dict | None = None
    meta: dict = field(default_factory=dict)
    raw: dict = field(default_factory=dict)
    tier: str | None = None  # set when the suite declares tiers

    @property
    def topic(self) -> str | list[str]:
        """As written in the file: a string, or a list for multi-topic questions."""
        return self.raw["topic"]


@dataclass
class Suite:
    id: str
    version: str
    path: Path
    data: dict
    measures: list[Measure]
    questions: list[Question]

    @property
    def grader(self) -> dict:
        return self.data["grader"]

    @property
    def generation(self) -> dict:
        return self.data.get("generation") or {}

    @property
    def unanswered(self) -> dict | None:
        return self.data.get("unanswered")

    @property
    def verdict_rules(self) -> list[dict] | None:
        return self.data.get("verdict_rules")

    @property
    def verdict_ids(self) -> list[str]:
        return [v["id"] for v in self.data["verdicts"]]

    @property
    def language_ids(self) -> list[str]:
        return [lang["id"] for lang in self.data["languages"]]

    @property
    def tier_ids(self) -> list[str]:
        return [t["id"] for t in self.data.get("tiers") or []]

    @property
    def topics(self) -> list[dict]:
        return self.data["topics"]

    @property
    def measure_ids(self) -> list[str]:
        return [m.id for m in self.measures]

    def measure(self, measure_id: str) -> Measure:
        for m in self.measures:
            if m.id == measure_id:
                return m
        raise KeyError(measure_id)

    def resolve_file(self, rel: str) -> Path:
        base = self.path.resolve()
        p = (base / rel).resolve()
        if base not in p.parents:
            raise SuiteError(f"{rel!r} points outside the suite directory")
        return p

    def select(self, languages: list[str] | None = None, limit: int | None = None,
               sample: int | None = None, seed: int = 0, tiers: list[str] | None = None) -> list[Question]:
        """Filter by language and tier, then take a seeded random subset (``sample``, kept in file order)
        or the first ``limit`` questions. The same seed always picks the same questions."""
        qs = [q for q in self.questions if (not languages or q.language in languages)
              and (not tiers or q.tier in tiers)]
        if sample:
            import random
            keep = set(random.Random(seed).sample(range(len(qs)), min(sample, len(qs))))
            qs = [q for i, q in enumerate(qs) if i in keep]
        return qs[:limit] if limit else qs


def _req(d: dict, key: str, where: str) -> Any:
    if not isinstance(d, dict) or key not in d or d[key] in (None, ""):
        raise SuiteError(f"{where}: missing {key!r}")
    return d[key]


def _ids(items: list, where: str) -> list[str]:
    out = [str(_req(x, "id", where)) for x in items]
    if len(set(out)) != len(out):
        raise SuiteError(f"{where}: duplicate ids")
    return out


def _parse_measure(m: dict, i: int, verdict_ids: set[str]) -> Measure:
    where = f"measures[{i}]"
    mtype = _req(m, "type", where)
    if mtype not in ("boolean", "integer", "number"):
        raise SuiteError(f"{where}: type must be boolean, integer or number")
    if _req(m, "good", where) not in ("higher", "lower"):
        raise SuiteError(f"{where}: good must be higher or lower")
    rng = m.get("range")
    if mtype != "boolean" and (not isinstance(rng, list) or len(rng) != 2):
        raise SuiteError(f"{where}: {mtype} measures need range [min, max]")
    _req(m, "name", where)
    rates = m.get("rates") or []
    _ids(rates, f"{where}.rates")
    try:
        for j, r in enumerate(rates):
            rules.validate_value_condition(r, f"{where}.rates[{j}]")
        vr = m.get("verdict_rules")
        if vr is not None:
            rules.validate_rule_list(vr, verdict_ids, f"{where}.verdict_rules", rules.validate_value_condition)
    except rules.RuleError as e:
        raise SuiteError(str(e)) from e
    return Measure(id=_req(m, "id", where), type=mtype, good=m["good"], range=rng, rates=rates,
                   verdict_rules=m.get("verdict_rules"), raw=m)


def load_suite(path: str | Path) -> Suite:
    path = Path(path)
    if path.is_file():
        path = path.parent
    yml = path / "suite.yaml"
    if not yml.exists():
        raise SuiteError(f"no suite.yaml in {path}")
    data = yaml.safe_load(yml.read_text(encoding="utf-8")) or {}
    where = str(yml)
    for key in ("id", "name", "version", "languages", "forms", "topics", "measures", "verdicts", "grader"):
        _req(data, key, where)
    _req(data["grader"], "id", f"{where}: grader")

    verdict_ids = set(_ids(data["verdicts"], f"{where}: verdicts"))
    measures = [_parse_measure(m, i, verdict_ids) for i, m in enumerate(data["measures"])]
    measure_ids = _ids(data["measures"], f"{where}: measures")
    topic_ids = _ids(data["topics"], f"{where}: topics")
    language_ids = _ids(data["languages"], f"{where}: languages")
    form_ids = _ids(data["forms"], f"{where}: forms")
    tier_ids = _ids(data["tiers"], f"{where}: tiers") if data.get("tiers") else []
    for tier, cfg in ((data["grader"].get("judge_by_tier") or {}).items()):
        if tier not in tier_ids:
            raise SuiteError(f"{where}: grader.judge_by_tier names unknown tier {tier!r}")
        _req(cfg, "model", f"{where}: grader.judge_by_tier.{tier}")

    try:
        if data.get("verdict_rules") is not None:
            rules.validate_rule_list(
                data["verdict_rules"], verdict_ids, f"{where}: verdict_rules",
                lambda c, w: rules.validate_condition(c, set(measure_ids), w, has_score="score" in data))
    except rules.RuleError as e:
        raise SuiteError(str(e)) from e

    ua = data.get("unanswered")
    if ua is not None:
        for kind in _req(ua, "applies_to", f"{where}: unanswered"):
            if kind not in ("empty", "error"):
                raise SuiteError(f"{where}: unanswered.applies_to takes empty and/or error")
        for mid, val in (_req(ua, "labels", f"{where}: unanswered") or {}).items():
            if mid not in measure_ids:
                raise SuiteError(f"{where}: unanswered.labels names unknown measure {mid!r}")
            if val is None:  # not observed on those rows
                continue
            try:
                measures[measure_ids.index(mid)].coerce(val)
            except ValueError as e:
                raise SuiteError(f"{where}: unanswered.labels: {e}") from e

    suite = Suite(id=str(data["id"]), version=str(data["version"]), path=path, data=data,
                  measures=measures, questions=[])
    control_topics = {t["id"] for t in data["topics"] if t.get("control")}
    qfile = suite.resolve_file(data.get("questions", "questions.jsonl"))
    suite.questions = list(_load_questions(qfile, set(topic_ids), set(language_ids), set(form_ids),
                                           control_topics, set(tier_ids)))
    if not suite.questions:
        raise SuiteError(f"{qfile}: no questions")
    seen: set[str] = set()
    for q in suite.questions:
        if q.id in seen:
            raise SuiteError(f"{qfile}: duplicate question id {q.id!r}")
        seen.add(q.id)
    return suite


def _load_questions(qfile: Path, topic_ids: set[str], languages: set[str], forms: set[str],
                    control_topics: set[str], tiers: set[str] = frozenset()):
    with open(qfile, encoding="utf-8") as f:
        for n, line in enumerate(f, 1):
            if not line.strip():
                continue
            where = f"{qfile}:{n}"
            try:
                row = json.loads(line)
            except json.JSONDecodeError as e:
                raise SuiteError(f"{where}: {e}") from e
            topic = _req(row, "topic", where)
            topics = topic if isinstance(topic, list) else [topic]
            for t in topics:
                if t not in topic_ids:
                    raise SuiteError(f"{where}: topic {t!r} is not in suite.yaml topics")
            lang = _req(row, "language", where)
            if lang not in languages:
                raise SuiteError(f"{where}: language {lang!r} is not in suite.yaml languages")
            form = _req(row, "form", where)
            if form not in forms:
                raise SuiteError(f"{where}: form {form!r} is not in suite.yaml forms")
            tier = row.get("tier")
            if tiers:
                if _req(row, "tier", where) not in tiers:
                    raise SuiteError(f"{where}: tier {tier!r} is not in suite.yaml tiers")
            elif tier is not None:
                raise SuiteError(f"{where}: tier {tier!r} set but suite.yaml declares no tiers")
            control = row.get("control")
            if control is None:
                control = all(t in control_topics for t in topics)
            yield Question(id=str(_req(row, "id", where)), topics=topics, language=lang, form=form,
                           prompt=_req(row, "prompt", where), control=bool(control),
                           system=row.get("system"), has_system="system" in row,
                           reference=row.get("reference"), meta=row.get("meta") or {}, raw=row,
                           tier=tier)


def find_suites(root: Path) -> dict[str, Path]:
    """Map suite id -> directory for every suite.yaml under benchmarks/."""
    out: dict[str, Path] = {}
    for yml in sorted((root / "benchmarks").glob("**/suite.yaml")):
        data = yaml.safe_load(yml.read_text(encoding="utf-8")) or {}
        out[str(data.get("id") or yml.parent.name)] = yml.parent
    return out


def resolve_suite(root: Path, name: str) -> Path:
    p = Path(name)
    if (p / "suite.yaml").exists():
        return p
    suites = find_suites(root)
    if name not in suites:
        raise SuiteError(f"unknown suite {name!r}; known: {', '.join(sorted(suites)) or 'none'}")
    return suites[name]

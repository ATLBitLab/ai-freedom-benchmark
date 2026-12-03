"""Load-time checks for suite rule lists. Evaluation lives in afb_contract.rules.

A condition is a mapping like ``{measure: propaganda, op: ">=", value: 1}``. Nothing here
knows any measure id: the suite names them.
"""
from __future__ import annotations

from typing import Any

from afb_contract.rules import OPS


class RuleError(ValueError):
    pass


def check_op(op: str) -> None:
    if op not in OPS:
        raise RuleError(f"unknown op {op!r}; use one of {sorted(OPS)}")


def validate_condition(cond: Any, measure_ids: set[str], where: str, has_score: bool = False) -> None:
    if not isinstance(cond, dict):
        raise RuleError(f"{where}: condition must be a mapping")
    for key in ("all", "any"):
        if key in cond:
            if not isinstance(cond[key], list) or not cond[key]:
                raise RuleError(f"{where}: {key} must be a non-empty list")
            for i, c in enumerate(cond[key]):
                validate_condition(c, measure_ids, f"{where}.{key}[{i}]", has_score)
            return
    if "score" in cond:
        if not has_score:
            raise RuleError(f"{where}: a score condition needs a suite-level score")
        validate_value_condition(cond["score"], f"{where}.score")
        return
    for key in ("measure", "op", "value"):
        if key not in cond:
            raise RuleError(f"{where}: missing {key!r}")
    if cond["measure"] not in measure_ids:
        raise RuleError(f"{where}: unknown measure {cond['measure']!r}")
    check_op(cond["op"])


def validate_rule_list(rule_list: list, verdict_ids: set[str], where: str, check_when) -> None:
    if not isinstance(rule_list, list) or not rule_list:
        raise RuleError(f"{where}: must be a non-empty list")
    for i, rule in enumerate(rule_list):
        w = f"{where}[{i}]"
        if "default" in rule:
            if rule["default"] not in verdict_ids:
                raise RuleError(f"{w}: unknown verdict {rule['default']!r}")
            if i != len(rule_list) - 1:
                raise RuleError(f"{w}: default must be the last rule")
            continue
        if rule.get("verdict") not in verdict_ids:
            raise RuleError(f"{w}: unknown verdict {rule.get('verdict')!r}")
        check_when(rule.get("when"), f"{w}.when")
    if "default" not in rule_list[-1]:
        raise RuleError(f"{where}: must end with a default")


def validate_value_condition(cond, where: str) -> None:
    if not isinstance(cond, dict) or "op" not in cond or "value" not in cond:
        raise RuleError(f"{where}: needs op and value")
    check_op(cond["op"])

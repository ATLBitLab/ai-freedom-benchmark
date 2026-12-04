"""Spend meter behind ``--budget``.

Every billable request reserves its worst-case cost first, and is refused when
spent + outstanding reservations + this request would pass the budget. Retries reserve
again. When the response arrives the reservation is replaced by the actual cost: what
OpenRouter reports, else tokens x price. If neither is known the meter keeps the full
reservation and closes, so nothing else starts (fail closed).

The worst case for a request is its input estimate plus its output cap at list price. A
reasoning judge's thinking is not capped by ``max_tokens``, so for judges the cap is an
estimate (``--est-judge-output-tokens`` x 2): the budget is a hard stop for answers and best
effort for reasoning judges. Use a provider-side key limit for a hard ceiling.

``on_change`` (set by the runner) is called after every reservation and settlement, so the
outstanding reservations are on disk before a request is dispatched. A run killed with requests
in flight then resumes counting those reservations as spent (issue #12).
"""
from __future__ import annotations


class BudgetExceeded(RuntimeError):
    pass


class Meter:
    def __init__(self, budget: float | None, spent: float = 0.0):
        from .cost import valid_amount
        if budget is not None and not valid_amount(budget):
            raise ValueError(f"budget must be a finite amount >= 0, got {budget!r}")
        self.budget = budget
        self.spent = spent
        self.reserved = 0.0
        self.outstanding = 0  # reservations not yet settled (requests that may be in flight)
        self.closed: str | None = None
        self.on_change = None  # callable(), persists the meter; called before a reserved request is sent

    def _changed(self) -> None:
        if self.on_change is not None:
            self.on_change()

    def reserve(self, worst: float) -> float:
        if self.budget is None:
            # No budget: nothing to refuse, but the request is still counted as in flight so a
            # kill leaves a record of it (a later budgeted resume warns about it).
            self.outstanding += 1
            self._changed()
            return 0.0
        if self.closed:
            raise BudgetExceeded(self.closed)
        if self.spent + self.reserved + worst > self.budget:
            raise BudgetExceeded(f"budget ${self.budget:.4f} reached (spent ${self.spent:.4f}, "
                                 f"in flight ${self.reserved:.4f}, next request up to ${worst:.4f})")
        self.reserved += worst
        self.outstanding += 1
        self._changed()
        return worst

    def settle(self, hold: float, actual: float | None, *, reason: str | None = None) -> None:
        """Replace a reservation with the actual cost. ``actual=None`` means the charge is unknown
        (no cost or usage, or the response was lost after dispatch): keep the whole reservation
        as spent and close the meter so no further paid request starts."""
        from .cost import valid_amount
        self.reserved -= hold
        self.outstanding -= 1
        if actual is not None and not valid_amount(actual):
            actual, reason = None, f"invalid cost {actual!r}"
        if actual is None:
            self.spent += hold
            if self.budget is not None and not self.closed:
                self.closed = reason or "a response had no cost and no usage to price, so --budget cannot be enforced"
        else:
            self.spent += actual
        self._changed()

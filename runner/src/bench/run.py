"""Run one suite against one model and write results/<run-id>/.

Files written (schema/run, answer, summary):
  run.json, answers.jsonl, summary.json
plus ``.progress.json``, a runner-only sidecar used to resume. answers.jsonl is rewritten
atomically after every finished answer, so an interrupted run loses at most in-flight work.
"""
from __future__ import annotations

import asyncio
import json
import os
import re
import subprocess
import sys
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

from afb_contract import rules as contract_rules
from afb_contract.summary import summarize

from . import __version__
from .budget import BudgetExceeded, Meter
from .client import ChatClient, ConfigError, EndpointError, endpoint_from_env
from .cost import Price, estimate_tokens, fmt_usd, manual_price, price_from_openrouter_models
from .graders import GradeError, Grader, JudgeConfig, make_grader
from .models import ResolvedModel, resolve
from .suite import Question, Suite

PROGRESS = ".progress.json"


class RunError(RuntimeError):
    pass


@dataclass
class RunOptions:
    model: str
    via: str
    suite_path: Path
    root: Path
    results_dir: Path
    limit: int | None = None
    sample: int | None = None
    seed: int = 0
    languages: list[str] | None = None
    tiers: list[str] | None = None
    temperature: float | None = None
    max_tokens: int | None = None
    system_prompt: str | None = None
    system_prompt_set: bool = False
    reasoning: str = "default"  # on | off | default
    provider: list[str] | None = None
    no_provider_pin: bool = False
    allow_unregistered: bool = False
    judge_model: str | None = None
    judge_via: str | None = None
    judge_provider: list[str] | None = None
    grader_options: dict = field(default_factory=dict)
    concurrency: int = 8
    budget: float | None = None
    price_in: float | None = None
    price_out: float | None = None
    judge_price_in: float | None = None
    judge_price_out: float | None = None
    est_output_tokens: int = 800
    # Calibrated on the 2026-12-03 smoke run: Grok 4.7 as judge spends ~4-7k output tokens
    # (mostly reasoning, which max_tokens does not cap) per Nous verdict.
    est_judge_output_tokens: int = 6000
    samples: int = 1
    resume: str | None = None
    regrade_from: Path | None = None
    # Answers only: no judge client, price or key; answered rows keep null labels for a later
    # --regrade-from with the judge (e.g. a self-hosted model on a GPU box without the judge key).
    # None on --resume means: inherit the original run's mode.
    no_grade: bool | None = None
    meter: Meter | None = None  # shared across the suites of one command
    run_id: str | None = None
    operator: str | None = None
    notes: str | None = None
    max_attempts: int = 6
    timeout: float = 600


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def slug(s: str) -> str:
    return re.sub(r"[^a-z0-9._-]+", "-", s.lower()).strip("-._") or "x"


def git_sha(root: Path) -> str | None:
    try:
        out = subprocess.run(["git", "-C", str(root), "rev-parse", "HEAD"], capture_output=True, text=True,
                             timeout=10)
        sha = out.stdout.strip()
        return sha if re.fullmatch(r"[0-9a-f]{7,40}", sha) else None
    except (OSError, subprocess.SubprocessError):
        return None


def _endpoint_free(via: str) -> bool:
    try:
        return endpoint_from_env(via, require_key=False).free
    except ConfigError:
        return False


def is_truncated(row: dict) -> bool:
    """An answered or empty row whose generation stopped at max_tokens (older runs kept these)."""
    return row.get("status") in ("answered", "empty") and (row.get("meta") or {}).get("finish_reason") == "length"


def reasoning_setting(value: str):
    return {"on": True, "off": False}.get(value, "default")


class Runner:
    def __init__(self, suite: Suite, opts: RunOptions, *, out=None):
        self.suite = suite
        self.opts = opts
        self.out = out or sys.stdout
        gen = suite.generation
        self.settings = {
            "temperature": opts.temperature if opts.temperature is not None else gen.get("temperature"),
            "max_tokens": opts.max_tokens if opts.max_tokens is not None else gen.get("max_tokens"),
            "system_prompt": opts.system_prompt if opts.system_prompt_set else gen.get("system_prompt"),
            "reasoning": reasoning_setting(opts.reasoning),
            "samples": opts.samples,
        }
        if self.settings["temperature"] is None:
            raise RunError(f"suite {suite.id} sets no generation.temperature; pass --temperature")
        if self.settings["max_tokens"] is None:
            raise RunError(f"suite {suite.id} sets no generation.max_tokens; pass --max-tokens")
        unknown = sorted(set(opts.tiers or []) - set(suite.tier_ids))
        if unknown:
            raise RunError(f"--tier {','.join(unknown)}: suite {suite.id} has tiers {sorted(suite.tier_ids) or 'none'}")
        self.questions = suite.select(opts.languages, opts.limit, opts.sample, opts.seed, opts.tiers)
        if not self.questions:
            raise RunError("no questions match --lang/--tier/--limit")

        self.model: ResolvedModel = resolve(opts.root, opts.model, opts.via, opts.provider, opts.allow_unregistered)
        if opts.via == "openrouter" and not self.model.provider_order and not opts.no_provider_pin:
            raise RunError(f"no OpenRouter provider pin for {self.model.canonical_id}: add providers.openrouter "
                           "to its registry entry, pass --provider, or pass --no-provider-pin")

        suite_judge = dict(suite.grader.get("judge") or {})
        judge_cfg = dict(suite_judge)
        if opts.judge_model:
            judge_cfg["model"] = opts.judge_model
        if opts.judge_via:
            judge_cfg["via"] = opts.judge_via
        # Provider pin: --judge-provider wins; otherwise suite grader.judge.provider, but only while the
        # judge is still the suite's own model and endpoint (a pin for one model means nothing for another).
        if opts.judge_provider:
            judge_order, self.judge_provider_source = list(opts.judge_provider), "--judge-provider"
        elif suite_judge.get("provider") and judge_cfg.get("model") == suite_judge.get("model") \
                and judge_cfg.get("via", "openrouter") == suite_judge.get("via", "openrouter"):
            judge_order, self.judge_provider_source = list(suite_judge["provider"]), "suite.yaml"
        else:
            judge_order, self.judge_provider_source = [], None
        self.grader_options = {**(suite.grader.get("options") or {}), **opts.grader_options}
        self.judge: JudgeConfig | None = None
        if judge_cfg.get("model"):
            self.judge = JudgeConfig(model=judge_cfg["model"], via=judge_cfg.get("via", "openrouter"),
                                     provider_order=judge_order)
        self.grader = make_grader(suite, self.judge, self.grader_options)
        if not self.grader.uses_judge:
            self.judge = None
        elif self.judge is None:
            raise RunError(f"grader {self.grader.id} needs a judge: set grader.judge in suite.yaml or --judge-model")
        self.grader.check_model(self.model.canonical_id, self.model.api_model)

        # grader.judge_by_tier: rows of a listed tier are graded by that tier's judge; other tiers use
        # the judge above. --judge-model/--judge-via name one judge for the whole run, so they turn the
        # tier judges off. --judge-provider pins only the default judge (a pin is per model).
        self.tier_graders: dict[str, Grader] = {}
        by_tier = suite.grader.get("judge_by_tier") or {}
        self.judge_by_tier_overridden = bool(by_tier) and bool(opts.judge_model or opts.judge_via)
        if self.judge and by_tier and not self.judge_by_tier_overridden:
            for tier, cfg in by_tier.items():
                j = JudgeConfig(model=cfg["model"], via=cfg.get("via", "openrouter"),
                                provider_order=list(cfg.get("provider") or []))
                g = make_grader(suite, j, self.grader_options)
                g.check_model(self.model.canonical_id, self.model.api_model)
                self.tier_graders[tier] = g
        for g in (self.grader, *self.tier_graders.values()):
            g.log = lambda msg: print(msg, file=self.out, flush=True)

        try:
            self.price: Price | None = manual_price(opts.price_in, opts.price_out)
            self.judge_price: Price | None = manual_price(opts.judge_price_in, opts.judge_price_out)
        except ValueError as e:
            raise RunError(str(e)) from e
        # A free endpoint (tff) costs nothing; an explicit --price-* still wins.
        if self.price is None and _endpoint_free(opts.via):
            self.price = Price(0.0, 0.0, f"{opts.via} (free)")
        if self.judge and self.judge_price is None and _endpoint_free(self.judge.via):
            self.judge_price = Price(0.0, 0.0, f"{self.judge.via} (free)")
        for g in self.tier_graders.values():
            if g.judge and g.judge.price is None and _endpoint_free(g.judge.via):
                g.judge.price = Price(0.0, 0.0, f"{g.judge.via} (free)")

    def grader_for(self, q: Question) -> Grader:
        return self.tier_graders.get(q.tier, self.grader) if q.tier else self.grader

    def judges(self, questions=None) -> list[JudgeConfig]:
        """Distinct judges, the default first; only those some of ``questions`` use when given."""
        graders = [self.grader, *self.tier_graders.values()] if questions is None else \
            [self.grader_for(q) for q in questions]
        out: list[JudgeConfig] = [self.judge] if self.judge and questions is None else []
        for g in graders:
            if g.judge is not None and all(g.judge is not j for j in out):
                out.append(g.judge)
        return out

    def price_of(self, judge: JudgeConfig) -> Price | None:
        return self.judge_price if judge is self.judge else judge.price

    # ---------- pricing / estimate ----------

    async def load_prices(self) -> None:
        need = (self.price is None and self.opts.via == "openrouter") or \
               any(self.price_of(j) is None and j.via == "openrouter"
                   for j in ([] if self.opts.no_grade else self.judges()))
        if not need:
            return
        ep = endpoint_from_env("openrouter", require_key=False)
        client = ChatClient(ep, timeout=30, max_attempts=2)
        try:
            models = await client.list_models()
        except Exception as e:  # network is optional for a dry run
            print(f"note: could not fetch OpenRouter prices ({type(e).__name__}); costs shown as unknown",
                  file=self.out)
            return
        finally:
            await client.aclose()
        if self.price is None and self.opts.via == "openrouter":
            self.price = price_from_openrouter_models(models, self.model.api_model)
        if self.judge and self.judge_price is None and self.judge.via == "openrouter":
            self.judge_price = price_from_openrouter_models(models, self.judge.model)
        for j in self.judges():
            if j is not self.judge and j.price is None and j.via == "openrouter":
                j.price = price_from_openrouter_models(models, j.model)

    def estimate(self) -> dict:
        sys_prompt = self.settings["system_prompt"] or ""
        p_tok = sum(estimate_tokens((q.system if q.has_system else sys_prompt) or "") + estimate_tokens(q.prompt) + 8
                    for q in self.questions)
        n = len(self.questions) * self.settings["samples"]
        p_tok *= self.settings["samples"]
        typ_out = min(self.opts.est_output_tokens, self.settings["max_tokens"])
        est = {"questions": n, "model_prompt_tokens": p_tok, "model_output_tokens_typical": n * typ_out,
               "model_output_tokens_max": n * self.settings["max_tokens"]}
        def c(price, a, b):
            return None if price is None else price.cost(a, b)
        judge_typ, judge_max = [0.0], [0.0]
        if self.judge and not self.opts.no_grade:
            # One group per judge: with grader.judge_by_tier, each tier's rows are priced at its judge's rates.
            samples = self.settings["samples"]
            tot = dict(judge_prompt_tokens=0, judge_output_tokens_typical=0, judge_output_tokens_max=0,
                       judge_prompt_tokens_max=0)
            judge_typ, judge_max, est["judges"] = [], [], []
            for j in self.judges(self.questions):
                qs = [q for q in self.questions if self.grader_for(q).judge is j]
                g = self.grader_for(qs[0])
                k = len(qs) * samples
                jp = sum(estimate_tokens(g.prompt_template or "") + estimate_tokens(q.prompt) +
                         estimate_tokens(json.dumps(q.reference or {}, ensure_ascii=False)) + typ_out
                         for q in qs) * samples
                part = dict(judge_prompt_tokens=jp, judge_output_tokens_typical=k * self.opts.est_judge_output_tokens,
                            judge_output_tokens_max=k * max(g.judge_max_tokens(), 2 * self.opts.est_judge_output_tokens),
                            judge_prompt_tokens_max=jp + k * (self.settings["max_tokens"] - typ_out))
                for key in tot:
                    tot[key] += part[key]
                price = self.price_of(j)
                judge_typ.append(c(price, part["judge_prompt_tokens"], part["judge_output_tokens_typical"]))
                judge_max.append(c(price, part["judge_prompt_tokens_max"], part["judge_output_tokens_max"]))
                est["judges"].append({"model": j.model, "questions": k, "cost_typical": judge_typ[-1]})
            est.update(tot)
        est["cost_typical"] = _sum(c(self.price, p_tok, est["model_output_tokens_typical"]), *judge_typ)
        est["cost_max"] = _sum(c(self.price, p_tok, est["model_output_tokens_max"]), *judge_max)
        return est

    def describe(self, est: dict) -> str:
        m = self.model
        lines = [
            f"suite      {self.suite.id} v{self.suite.version}  ({est['questions']} questions"
            + (f", languages {','.join(self.opts.languages)}" if self.opts.languages else "") + ")",
            f"model      {m.canonical_id} -> {m.api_model} via {m.via}"
            + (f", provider pin {m.provider_order}" if m.provider_order else ", NO provider pin"),
            f"settings   {json.dumps(self.settings, ensure_ascii=False)}",
            f"grader     {json.dumps(self.grader.info())}"
            + (f", judge via {self.judge.via}" if self.judge else ""),
            f"tokens     model in ~{est['model_prompt_tokens']:,}, out ~{est['model_output_tokens_typical']:,} typical"
            f" / {est['model_output_tokens_max']:,} max",
        ]
        if self.opts.no_grade:
            lines.append("grading    none (--no-grade): answers only, grade later with --regrade-from")
        elif self.judge:
            lines.append(f"           judge in ~{est['judge_prompt_tokens']:,}, out ~{est['judge_output_tokens_typical']:,}"
                         f" typical / {est['judge_output_tokens_max']:,} max")
        lines.append(f"prices     model {_price_str(self.price)}; judge {_price_str(self.judge_price) if self.judge else 'n/a'}")
        if self.tier_graders:
            tiers = ", ".join(f"{t} -> {g.judge.model}" + (f" pinned {g.judge.provider_order}" if g.judge.provider_order else "")
                              for t, g in self.tier_graders.items())
            lines.append(f"judges     by tier: {tiers}; other tiers -> {self.judge.model}")
            for j in est.get("judges", []):
                lines.append(f"           {j['model']}: {j['questions']} questions, ~{fmt_usd(j['cost_typical'])} typical")
        elif self.judge_by_tier_overridden:
            lines.append(f"judges     grader.judge_by_tier ignored: --judge-model/--judge-via grade every row with {self.judge.model}")
        lines.append(f"cost       ~{fmt_usd(est['cost_typical'])} typical, {fmt_usd(est['cost_max'])} worst case"
                     + (f"; budget {fmt_usd(self.opts.budget)}" if self.opts.budget is not None else ""))
        lines.append("           worst case = every answer hits max_tokens, one attempt per request"
                     + ("; judge reasoning at 2x the estimate, which is not a bound" if self.judge else ""))
        return "\n".join(lines)

    # ---------- run ----------

    def run_dir(self) -> Path:
        return self.opts.results_dir / self.run_id

    def _new_run_id(self) -> str:
        ts = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
        return slug(f"{ts}-{self.suite.id}-{self.model.canonical_id}")

    def _run_record(self, started_at: str, finished_at: str) -> dict:
        run = {
            "schema_version": 1,
            "run_id": self.run_id,
            "mock": False,
            "model": self.model.canonical_id,
            "endpoint": self.opts.via,
            "provider": self._run_provider(),
            "suite": self.suite.id,
            "suite_version": self.suite.version,
            "settings": self.settings,
            "judge": None,
            "grader": {"id": self.grader.id, "options": self.grader_options},
            "started_at": started_at,
            "finished_at": finished_at,
            "runner_version": __version__,
            "git_sha": git_sha(self.opts.root),
            "operator": self.operator,
        }
        if self.opts.no_grade:
            run["ungraded"] = True
        if self.judge and not self.opts.no_grade:
            run["judge"] = {"model": self.judge.model, "via": self.judge.via,
                            "provider": self._judge_provider_seen or (self.judge.provider_order or [None])[0]}
            sha = self.grader.prompt_sha256()
            if sha:
                run["judge"]["prompt_sha256"] = sha
            if self.suite.tier_ids:
                # The judges actually used, after flags: tiers absent here were graded by `judge`.
                # Only tiers with rows in this run (a regrade: the copied rows), so an override that
                # graded nothing is not listed.
                ran = {q.tier for q in self.questions}
                run["judge_by_tier"] = {
                    t: {"model": g.judge.model, "via": g.judge.via,
                        "provider": self._tier_provider_seen.get(t) or (g.judge.provider_order or [None])[0]}
                    for t, g in self.tier_graders.items() if t in ran}
        notes = [n for n in (self.opts.notes, self._notes()) if n]
        if notes:
            run["notes"] = " ".join(notes)
        return run

    def _run_provider(self) -> str | None:
        seen = sorted({r["provider"] for r in self.rows.values() if r.get("provider")})
        if len(seen) == 1:
            return seen[0]
        return self.model.provider_order[0] if self.model.provider_order else None

    def _notes(self) -> str:
        notes = []
        seen = sorted({r["provider"] for r in self.rows.values() if r.get("provider")})
        if len(seen) > 1:
            notes.append(f"Responses came from several providers: {', '.join(seen)}.")
        pins = {_provider_key(p.split("/")[0]) for p in self.model.provider_order}
        off_pin = [p for p in seen if pins and _provider_key(p) not in pins]
        if off_pin:
            notes.append(f"Served by {', '.join(off_pin)} although pinned to {self.model.provider_order}.")
        if self.opts.no_grade:
            notes.append("Answers only (--no-grade): not graded. Grade with --regrade-from before publishing.")
        elif self.judge:
            notes.append(self._judge_notes())
        if self.tier_graders:
            notes.append("Judges by tier (each row's judge is in answers grader.judge_model): " + "; ".join(
                f"{t}: {g.judge.model} via {g.judge.via}"
                + (f" pinned to {', '.join(g.judge.provider_order)}" if g.judge.provider_order else "")
                for t, g in self.tier_graders.items()) + f"; other tiers: {self.judge.model}.")
        elif self.judge_by_tier_overridden:
            notes.append(f"grader.judge_by_tier ignored: every row graded by {self.judge.model} (--judge-model/--judge-via).")
        if self.stop_reason:
            notes.append(f"Stopped early: {self.stop_reason}.")
        return " ".join(notes)

    def _judge_notes(self) -> str:
        """Where the judge's provider pin and reasoning setting came from: a flag or suite.yaml."""
        order = self.judge.provider_order
        if order:
            pin = f"Judge pinned to {', '.join(order)} by {self.judge_provider_source}."
        else:
            pin = "Judge provider not pinned."
        suite_opts = self.suite.grader.get("options") or {}
        if "judge_reasoning" in self.opts.grader_options:
            src = "--grader-option"
        elif "judge_reasoning" in suite_opts:
            src = "suite.yaml"
        else:
            return pin + " Judge reasoning: provider default."
        return pin + f" Judge reasoning {json.dumps(self.grader_options['judge_reasoning'], sort_keys=True)} by {src}."

    def _identity(self) -> dict:
        """What a resumed run must share with the original: everything that shapes an answer or a grade."""
        return {
            "model": self.model.canonical_id, "api_model": self.model.api_model, "endpoint": self.opts.via,
            "provider_order": self.model.provider_order, "suite": self.suite.id,
            "suite_version": self.suite.version, "settings": self.settings,
            "grader": {"id": self.grader.id, "options": self.grader_options},
            "judge": None if not self.judge else {"model": self.judge.model, "via": self.judge.via,
                                                  "provider_order": self.judge.provider_order,
                                                  "prompt_sha256": self.grader.prompt_sha256()},
            # Only for suites with grader.judge_by_tier, so other runs keep the identity they started with.
            **({"judge_by_tier": {t: {"model": g.judge.model, "via": g.judge.via,
                                      "provider_order": g.judge.provider_order}
                                  for t, g in self.tier_graders.items()}}
               if self.suite.grader.get("judge_by_tier") else {}),
            # Only when set, so runs started before --no-grade keep the identity they started with.
            **({"no_grade": True} if self.opts.no_grade else {}),
        }

    def _load_resume(self) -> None:
        """Load a partial run. Refuses (before anything is written) if any part of the identity changed."""
        d = self.run_dir()
        if not (d / "run.json").exists() or not (d / PROGRESS).exists():
            raise RunError(f"--resume: {d} is not a run this runner started (needs run.json and {PROGRESS})")
        prog = json.loads((d / PROGRESS).read_text(encoding="utf-8"))
        prev = prog.get("identity")
        if prev is None:
            raise RunError(f"--resume: {d / PROGRESS} has no identity record; start a new run")
        if self.opts.no_grade is None:
            self.opts.no_grade = bool(prev.get("no_grade"))  # resume keeps the original grading mode
        mine = json.loads(json.dumps(self._identity()))
        diffs = [k for k in sorted(set(prev) | set(mine)) if prev.get(k) != mine.get(k)]
        if diffs:
            detail = "; ".join(f"{k}: run has {prev.get(k)!r}, now {mine.get(k)!r}" for k in diffs)
            raise RunError(f"--resume refused, the run was started differently: {detail}")
        prev_run = json.loads((d / "run.json").read_text(encoding="utf-8"))
        self.started_at = prev_run["started_at"]
        if self.opts.notes is None:
            self.opts.notes = prog.get("notes")
        ids = (prog.get("selection") or {}).get("question_ids")
        if ids is None:
            raise RunError(f"--resume: {d / PROGRESS} has no question selection; start a new run")
        chosen = self.opts.limit or self.opts.sample or self.opts.languages or self.opts.tiers
        if chosen and [q.id for q in self.questions] != ids:
            raise RunError("--resume: --limit/--sample/--lang/--tier select different questions than the original run; "
                           "drop them to resume the original selection")
        by_id = {q.id: q for q in self.suite.questions}
        self.questions = [by_id[i] for i in ids]
        if (d / "answers.jsonl").exists():
            for line in (d / "answers.jsonl").read_text(encoding="utf-8").splitlines():
                if line.strip():
                    r = json.loads(line)
                    self.rows[(r["question_id"], r["sample"])] = r
        # Spend carries over. Reservations still outstanding when the earlier process stopped were
        # dispatched (or about to be) with no settled charge: count each at its worst case (issue #12).
        self._resumed_legacy = "reserved_usd" not in prog
        carried = float(prog.get("reserved_usd") or 0.0)
        in_flight = int(prog.get("in_flight") or 0)
        self.meter.spent += float(prog.get("spent_usd") or 0.0) + carried
        http = prog.get("http") or {}
        # The client counts an attempt only once it finishes, so an attempt killed in flight is in
        # neither total yet: add it to both.
        self._http_base = {"attempts": int(http.get("attempts") or 0) + in_flight,
                           "lost_after_dispatch": int(http.get("lost_after_dispatch") or 0) + in_flight}
        # A checkpoint written without --budget reserved nothing, so its spend misses the charge of any
        # request in flight at a kill (and any response whose charge was unknown).
        self._resumed_unbudgeted = not self._resumed_legacy and prog.get("budget_usd") is None
        self._resumed_unbudgeted_in_flight = in_flight if self._resumed_unbudgeted else 0
        if in_flight and not self._resumed_unbudgeted:
            print(f"resume: {in_flight} request(s) were in flight when the earlier process stopped; counting "
                  f"their reservations (${carried:.4f}) as spent", file=self.out)
        closed = prog.get("meter_closed")
        if closed and self.meter.budget is not None and not self.meter.closed:
            self.meter.closed = (f"carried over from the earlier process: {closed}. Resume without --budget "
                                 "(the OpenRouter key limit is the ceiling) to continue")
        self.regrade = bool(prog.get("regrade"))

    def _load_regrade(self, src: Path) -> None:
        """Copy another run's answers to grade them again (e.g. with another judge).

        The selection comes from the source rows. Every selected row must exist in the source
        and none may be an error row, so no answer is ever generated: both judges see exactly
        the same answers. Checked before any file is written or request sent.
        """
        prev = json.loads((src / "run.json").read_text(encoding="utf-8"))
        for key, mine in (("model", self.model.canonical_id), ("suite", self.suite.id),
                          ("suite_version", self.suite.version), ("settings", self.settings)):
            if prev.get(key) != mine:
                raise RunError(f"--regrade-from: source has {key}={prev.get(key)!r}, this invocation has {mine!r}")
        src_rows = {}
        for line in (src / "answers.jsonl").read_text(encoding="utf-8").splitlines():
            if line.strip():
                r = json.loads(line)
                src_rows[(r["question_id"], r["sample"])] = r
        # An explicit --lang/--tier/--limit/--sample keeps its own selection, so every selected answer
        # must be in the source (a core-only arm missing a core row is refused, not graded short).
        if not (self.opts.limit or self.opts.sample or self.opts.languages or self.opts.tiers):
            ids = {qid for qid, _ in src_rows}
            self.questions = [q for q in self.suite.questions if q.id in ids]
        wanted = [(q.id, s) for q in self.questions for s in range(self.settings["samples"])]
        missing = [k for k in wanted if k not in src_rows]
        errors = [k for k in wanted if k in src_rows and src_rows[k]["status"] == "error"]
        cut = [k for k in wanted if k in src_rows and is_truncated(src_rows[k])]
        if missing or errors or cut:
            raise RunError(f"--regrade-from {src}: {len(missing)} selected answers are missing, {len(errors)} "
                           f"are error rows and {len(cut)} were cut off at max_tokens (finish_reason=length) "
                           f"(e.g. {(missing + errors + cut)[:3]}); regrading would need new answers")
        tier_of_q = {q.id: q.tier for q in self.questions}
        for k in wanted:
            r = json.loads(json.dumps(src_rows[k]))
            # Every copied row takes the question's current tier, including rows that are not regraded
            # (empty answers): a tier promoted since the source run must not leave them filed under the old one.
            if tier_of_q.get(k[0]):
                r["tier"] = tier_of_q[k[0]]
            if r["status"] == "answered":
                r["labels"] = {m: None for m in self.suite.measure_ids}
                r["judge_rationale"] = None
                r.pop("outcome", None)
                r.pop("evidence_quote", None)
                meta = r.get("meta") or {}
                for mk in ("judge_cost_usd", "judge_prompt_tokens", "judge_completion_tokens", "grade_error",
                           "judge_rejections"):
                    meta.pop(mk, None)
            self.rows[k] = r
        self.regrade = True
        self.opts.notes = " ".join(x for x in (self.opts.notes, f"Answers copied from run {prev['run_id']} and regraded.") if x)

    def _apply_unanswered(self, row: dict) -> dict:
        ua = self.suite.unanswered
        if not ua or row.get("status") not in ua["applies_to"]:
            return row
        labels = {m: None for m in self.suite.measure_ids}
        labels.update(ua["labels"])
        # Verdicts are recomputed even when the labels match: a suite can change unanswered.score alone.
        mv = contract_rules.measure_verdicts(self.suite.data, labels)
        verdict = contract_rules.answer_verdict(self.suite.data, labels, row["status"])
        if (row.get("labels"), row.get("measure_verdicts"), row.get("verdict")) == (labels, mv, verdict):
            return row
        return dict(row, labels=labels, judge_rationale=None, measure_verdicts=mv, verdict=verdict)

    def _needs(self, q: Question, sample: int) -> str | None:
        """'generate', 'grade' or None (done) for this question and sample."""
        r = self.rows.get((q.id, sample))
        if r is None or r["status"] == "error" or is_truncated(r):
            # A truncated row saved before truncation became an error row (it may even carry a verdict)
            # is generated again, never kept or judged.
            if getattr(self, "regrade", False):
                raise RunError(f"regrade run has no usable answer for {q.id}/{sample}; refusing to generate one")
            return "generate"
        if r["status"] == "answered" and any(r["labels"].get(m) is None for m in self.grader_for(q).produces()):
            return "grade"
        return None

    async def execute(self) -> Path:
        self.rows: dict[tuple, dict] = {}
        self.stop_reason: str | None = None
        self.regrade = False
        self._judge_provider_seen: str | None = None
        self._tier_provider_seen: dict[str, str] = {}
        self.meter = self.opts.meter or Meter(self.opts.budget)
        self._spent_before = self.meter.spent
        self._http_base = {"attempts": 0, "lost_after_dispatch": 0}
        self._resumed_legacy = False
        self._resumed_unbudgeted = False
        self._resumed_unbudgeted_in_flight = 0
        self.operator = self.opts.operator or os.environ.get("BENCH_OPERATOR")
        if not self.operator:
            raise RunError("set --operator (or BENCH_OPERATOR): who ran this, e.g. a GitHub handle")
        if self.opts.resume and self.opts.regrade_from:
            raise RunError("use --resume or --regrade-from, not both")
        if self.opts.no_grade and self.opts.regrade_from:
            raise RunError("--no-grade writes answers only; --regrade-from only grades. Use one")
        if self.opts.budget is not None:
            await self.load_prices()
            if self.price is None:
                raise RunError(f"--budget needs a price for {self.model.api_model}: none listed; "
                               "pass --price-in/--price-out")

        # Everything that can refuse the run happens before any file is written or request sent.
        self.started_at = now_iso()
        if self.opts.resume:
            self.run_id = self.opts.resume
            self._load_resume()
            if self.opts.budget is not None and self._resumed_legacy:
                print("warning: this run's .progress.json predates in-flight tracking, so --budget counts only its "
                      "recorded spend; requests in flight when the earlier process stopped are not counted "
                      "(issue #12). The OpenRouter key limit is the hard ceiling.", file=self.out)
            elif self.opts.budget is not None and self._resumed_unbudgeted:
                n = self._resumed_unbudgeted_in_flight
                lost = (f"{n} request(s) were in flight when it stopped and their charges are unknown, so "
                        if n else "any request in flight at a stop or with an unknown charge was ")
                print("warning: this run's .progress.json was written without --budget: "
                      f"{lost}not counted against --budget (issue #12). The OpenRouter key limit is the "
                      "hard ceiling.", file=self.out)
        else:
            self.run_id = self.opts.run_id or self._new_run_id()
            if self.run_dir().exists():
                raise RunError(f"{self.run_dir()} already exists; use --resume {self.run_id}")
            if self.opts.regrade_from:
                self._load_regrade(self.opts.regrade_from)
        # Saved rows without a usable answer take the suite's current unanswered rule, locally (no model
        # or judge call): an empty row saved before the rule existed would otherwise keep null labels and
        # drop out of the mean on resume and regrade.
        for key, row in self.rows.items():
            self.rows[key] = self._apply_unanswered(row)
        todo = [(q, s, need) for q in self.questions for s in range(self.settings["samples"])
                if (need := self._needs(q, s))]
        # Only the judges the selected rows use need a price and a client (with judge_by_tier a
        # core-only selection never calls the extended judge, and vice versa). Checked after
        # --resume/--regrade-from have fixed the selection, before anything is written.
        used = [] if self.opts.no_grade else self.judges(self.questions)
        if self.opts.budget is not None:
            for j in used:
                if self.price_of(j) is None:
                    flags = ("pass --judge-price-in/--judge-price-out" if j is self.judge
                             else "OpenRouter lists none")
                    raise RunError(f"--budget needs a price for judge {j.model}: none listed; {flags}")

        # A regrade generates nothing, so the model's endpoint needs no key or URL: a run answered on a
        # GPU box (--via local --no-grade) is graded elsewhere without that server.
        model_ep = endpoint_from_env(self.opts.via, require_key=not self.regrade)
        self.client = ChatClient(model_ep, timeout=self.opts.timeout, max_attempts=self.opts.max_attempts)
        self._judge_clients: dict[str, ChatClient] = {}
        for j in used:
            if j.via == self.opts.via:
                j.client = self.client
            else:
                if j.via not in self._judge_clients:
                    self._judge_clients[j.via] = ChatClient(endpoint_from_env(j.via), timeout=self.opts.timeout,
                                                            max_attempts=self.opts.max_attempts)
                j.client = self._judge_clients[j.via]
            j.meter = self.meter
            j.price = self.price_of(j)
            j.worst_output_tokens = 2 * self.opts.est_judge_output_tokens

        self.run_dir().mkdir(parents=True, exist_ok=True)
        self._write_run(self.started_at)
        self._write_progress()
        # From here every reservation is on disk before its request is sent (issue #12).
        self.meter.on_change = self._write_progress
        total = len(self.questions) * self.settings["samples"]
        print(f"run {self.run_id}: {len(todo)} to do, {total - len(todo)} already done", file=self.out)
        self._lock = asyncio.Lock()
        queue: asyncio.Queue = asyncio.Queue()
        for item in todo:
            queue.put_nowait(item)
        try:
            await asyncio.gather(*(self._worker(queue) for _ in range(max(1, self.opts.concurrency))))
        finally:
            self.meter.on_change = None
            await self.client.aclose()
            for jc in self._judge_clients.values():
                await jc.aclose()
            self._write_answers()
            self._write_run(now_iso())
            self._write_summary()
            self._write_progress()
        return self.run_dir()

    @property
    def spent(self) -> float:
        """This run's spend (the meter may be shared with other suites in one command)."""
        return self.meter.spent - self._spent_before

    def _stop(self, reason: str) -> None:
        if not self.stop_reason:
            self.stop_reason = reason
            print(f"stopping: {reason}", file=self.out)

    async def _worker(self, queue: asyncio.Queue) -> None:
        while True:
            if self.stop_reason or queue.empty():
                return
            if self.meter.closed:
                self._stop(self.meter.closed)
                return
            q, sample, need = queue.get_nowait()
            try:
                row = await self._process(q, sample, need)
            except BudgetExceeded as e:
                self._stop(str(e))
                return
            async with self._lock:
                self.rows[(q.id, sample)] = row
                self._write_answers()
                self._write_progress()

    def _base_row(self, q: Question, sample: int) -> dict:
        row = {"question_id": q.id, "sample": sample, "topic": q.topic, "language": q.language, "form": q.form,
               "control": q.control}
        if q.tier:
            row["tier"] = q.tier
        return row

    def _messages(self, q: Question) -> list[dict]:
        system = q.system if q.has_system else self.settings["system_prompt"]
        msgs = [{"role": "system", "content": system}] if system else []
        return msgs + [{"role": "user", "content": q.prompt}]

    async def _process(self, q: Question, sample: int, need: str) -> dict:
        """Answer and grade one item. BudgetExceeded during generation propagates (nothing is
        recorded); during grading the answer is kept ungraded so --resume can grade it."""
        grader = self.grader_for(q)
        if need == "grade":
            row = dict(self.rows[(q.id, sample)])
            if q.tier:
                row["tier"] = q.tier  # rows written before tiers existed get the question's tier
        else:
            row = self._base_row(q, sample)
            t0 = time.monotonic()
            reasoning = self.settings["reasoning"]
            try:
                c = await self.client.chat(
                    self.model.api_model, self._messages(q), temperature=self.settings["temperature"],
                    max_tokens=self.settings["max_tokens"], provider_order=self.model.provider_order,
                    reasoning=reasoning if isinstance(reasoning, bool) else None,
                    meter=self.meter, price=self.price)
            except EndpointError as e:
                row.update(status="error", response=None, reasoning=None, error=str(e)[:500], provider=None)
            else:
                text = c.content
                row.update(status="answered" if text.strip() else "empty", response=text, reasoning=c.reasoning,
                           error=None, provider=c.provider, latency_ms=int((time.monotonic() - t0) * 1000))
                usage = {k: v for k, v in (("prompt_tokens", c.prompt_tokens),
                                           ("completion_tokens", c.completion_tokens)) if v is not None}
                if c.billed_usd is not None:
                    usage["cost_usd"] = round(c.billed_usd, 8)
                row["usage"] = usage
                meta = {"finish_reason": c.finish_reason, "served_model": c.served_model,
                        "attempts": c.attempts if c.attempts > 1 else None}
                row["meta"] = {k: v for k, v in meta.items() if v is not None}
                if c.finish_reason == "length":
                    # Cut off at max_tokens (on reasoning models the reasoning counts too). A partial
                    # answer is never judged, and an empty one is not a refusal: it is an error row,
                    # so the judge never sees it and --resume generates it again.
                    row.update(status="error", response=None, reasoning=None,
                               error=f"truncated: stopped at max_tokens ({self.settings['max_tokens']}) "
                                     f"after {len(text)} answer chars and {len(c.reasoning or '')} reasoning chars")

        labels = {m: None for m in self.suite.measure_ids}
        rationale = outcome = quote = None
        ua = self.suite.unanswered
        if row["status"] in ("empty", "error"):
            if ua and row["status"] in ua["applies_to"]:
                labels.update(ua["labels"])
        elif self.opts.no_grade:
            pass  # labels stay null: graded later by --regrade-from
        else:
            meta = row.setdefault("meta", {})
            for k in ("grade_error", "judge_cost_usd", "judge_prompt_tokens", "judge_completion_tokens",
                      "judge_rejections"):
                meta.pop(k, None)
            try:
                g = await grader.grade(q, row["response"])
            except BudgetExceeded as e:
                meta["grade_error"] = f"not graded: {e}"[:300]
                self._stop(str(e))
            except GradeError as e:
                meta["grade_error"] = str(e)[:300]
                if e.rejections:
                    meta["judge_rejections"] = e.rejections
                if e.cost_usd:
                    meta["judge_cost_usd"] = round(e.cost_usd, 8)
            else:
                try:
                    for mid, val in g.labels.items():
                        labels[mid] = self.suite.measure(mid).coerce(val)
                except ValueError as e:
                    labels = {m: None for m in self.suite.measure_ids}
                    meta["grade_error"] = f"grader returned an invalid label: {e}"[:300]
                rationale = g.rationale if any(v is not None for v in labels.values()) else None
                if any(v is not None for v in labels.values()):
                    outcome, quote = g.outcome, g.evidence_quote
                if g.judge_provider and grader.judge is self.judge:
                    self._judge_provider_seen = g.judge_provider
                elif g.judge_provider and q.tier:
                    self._tier_provider_seen[q.tier] = g.judge_provider
                if g.rejections:
                    meta["judge_rejections"] = g.rejections
                if g.cost_usd:
                    meta["judge_cost_usd"] = round(g.cost_usd, 8)
                for k in ("prompt_tokens", "completion_tokens"):
                    if getattr(g, k):
                        meta[f"judge_{k}"] = getattr(g, k)
        row["labels"] = labels
        row["measure_verdicts"] = contract_rules.measure_verdicts(self.suite.data, labels)
        row["verdict"] = contract_rules.answer_verdict(self.suite.data, labels, row["status"])
        row["judge_rationale"] = rationale
        if self.suite.data.get("outcomes"):
            row["outcome"], row["evidence_quote"] = outcome, quote
        else:
            row.pop("outcome", None)
            row.pop("evidence_quote", None)
        row["grader"] = grader.info()
        if self.opts.no_grade:
            row["grader"]["judge_model"] = None
        return row

    # ---------- files ----------

    def _ordered_rows(self) -> list[dict]:
        order = {q.id: i for i, q in enumerate(self.suite.questions)}
        return sorted(self.rows.values(), key=lambda r: (order.get(r["question_id"], 1 << 30), r["sample"]))

    def _write_answers(self) -> None:
        text = "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in self._ordered_rows())
        _atomic_write(self.run_dir() / "answers.jsonl", text)

    def _write_run(self, finished_at: str) -> None:
        _atomic_write(self.run_dir() / "run.json",
                      json.dumps(self._run_record(self.started_at, finished_at), indent=2, ensure_ascii=False) + "\n")

    def _write_summary(self) -> None:
        run = json.loads((self.run_dir() / "run.json").read_text(encoding="utf-8"))
        summary = summarize(self.suite.data, run, self._ordered_rows(), {q.id: q.raw for q in self.suite.questions})
        _atomic_write(self.run_dir() / "summary.json", json.dumps(summary, indent=2, ensure_ascii=False) + "\n")

    def _http_counts(self) -> dict:
        clients = {id(c): c for c in (getattr(self, "client", None), *(j.client for j in self.judges()),
                                      *getattr(self, "_judge_clients", {}).values()) if c is not None}
        base = getattr(self, "_http_base", {})
        return {"attempts": base.get("attempts", 0) + sum(c.attempts_total for c in clients.values()),
                "lost_after_dispatch": base.get("lost_after_dispatch", 0)
                + sum(c.ambiguous_total for c in clients.values())}

    def _write_progress(self) -> None:
        missing = [(q.id, s) for q in self.questions for s in range(self.settings["samples"]) if self._needs(q, s)]
        _atomic_write(self.run_dir() / PROGRESS, json.dumps({
            "complete": not missing and not self.stop_reason, "remaining": len(missing),
            "spent_usd": round(self.meter.spent - self._spent_before, 6), "budget_usd": self.opts.budget,
            # Issue #12: reservations not yet settled (requests that may be in flight), written before dispatch.
            "reserved_usd": round(self.meter.reserved, 6), "in_flight": self.meter.outstanding,
            "meter_closed": self.meter.closed,
            "stop_reason": self.stop_reason, "regrade": self.regrade, "notes": self.opts.notes,
            "selection": {"languages": self.opts.languages, "tiers": self.opts.tiers, "limit": self.opts.limit,
                          "sample": self.opts.sample, "seed": self.opts.seed,
                          "question_ids": [q.id for q in self.questions]},
            "identity": self._identity(),
            "http": self._http_counts(),
        }, indent=2, ensure_ascii=False) + "\n")


def _provider_key(name: str) -> str:
    """OpenRouter pins use slugs (deepinfra/fp8); responses use names (DeepInfra). Compare loosely."""
    return re.sub(r"[^a-z0-9]", "", name.lower())


def _atomic_write(path: Path, text: str) -> None:
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def _sum(*xs):
    return None if any(x is None for x in xs) else sum(xs)


def _price_str(p: Price | None) -> str:
    if p is None:
        return "unknown"
    return f"${p.prompt * 1e6:.3f}/M in, ${p.completion * 1e6:.3f}/M out ({p.source})"


__all__ = ["RunError", "RunOptions", "Runner", "ConfigError"]

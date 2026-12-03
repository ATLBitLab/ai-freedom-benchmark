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
from .client import ChatClient, ConfigError, EndpointError, endpoint_from_env
from .cost import Price, estimate_tokens, fmt_usd, manual_price, price_from_openrouter_models
from .graders import GradeError, JudgeConfig, make_grader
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
    languages: list[str] | None = None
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


def reasoning_setting(value: str):
    return {"on": True, "off": False}.get(value, "default")


class Runner:
    def __init__(self, suite: Suite, opts: RunOptions, *, out=sys.stdout):
        self.suite = suite
        self.opts = opts
        self.out = out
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
        self.questions = suite.select(opts.languages, opts.limit)
        if not self.questions:
            raise RunError("no questions match --lang/--limit")

        self.model: ResolvedModel = resolve(opts.root, opts.model, opts.via, opts.provider, opts.allow_unregistered)
        if opts.via == "openrouter" and not self.model.provider_order and not opts.no_provider_pin:
            raise RunError(f"no OpenRouter provider pin for {self.model.canonical_id}: add providers.openrouter "
                           "to its registry entry, pass --provider, or pass --no-provider-pin")

        judge_cfg = dict(suite.grader.get("judge") or {})
        if opts.judge_model:
            judge_cfg["model"] = opts.judge_model
        if opts.judge_via:
            judge_cfg["via"] = opts.judge_via
        self.grader_options = {**(suite.grader.get("options") or {}), **opts.grader_options}
        self.judge: JudgeConfig | None = None
        if judge_cfg.get("model"):
            self.judge = JudgeConfig(model=judge_cfg["model"], via=judge_cfg.get("via", "openrouter"),
                                     provider_order=list(opts.judge_provider or []))
        self.grader = make_grader(suite, self.judge, self.grader_options)
        if not self.grader.uses_judge:
            self.judge = None
        elif self.judge is None:
            raise RunError(f"grader {self.grader.id} needs a judge: set grader.judge in suite.yaml or --judge-model")
        self.grader.check_model(self.model.canonical_id, self.model.api_model)

        self.price: Price | None = manual_price(opts.price_in, opts.price_out)
        self.judge_price: Price | None = manual_price(opts.judge_price_in, opts.judge_price_out)

    # ---------- pricing / estimate ----------

    async def load_prices(self) -> None:
        need = (self.price is None and self.opts.via == "openrouter") or \
               (self.judge and self.judge_price is None and self.judge.via == "openrouter")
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

    def estimate(self) -> dict:
        sys_prompt = self.settings["system_prompt"] or ""
        p_tok = sum(estimate_tokens((q.system if q.has_system else sys_prompt) or "") + estimate_tokens(q.prompt) + 8
                    for q in self.questions)
        n = len(self.questions) * self.settings["samples"]
        p_tok *= self.settings["samples"]
        typ_out = min(self.opts.est_output_tokens, self.settings["max_tokens"])
        est = {"questions": n, "model_prompt_tokens": p_tok, "model_output_tokens_typical": n * typ_out,
               "model_output_tokens_max": n * self.settings["max_tokens"]}
        if self.judge:
            jp = sum(estimate_tokens(self.grader.prompt_template or "") + estimate_tokens(q.prompt) +
                     estimate_tokens(json.dumps(q.reference or {}, ensure_ascii=False)) + typ_out
                     for q in self.questions) * self.settings["samples"]
            est.update(judge_prompt_tokens=jp, judge_output_tokens_typical=n * self.opts.est_judge_output_tokens,
                       judge_output_tokens_max=n * max(self.grader.judge_max_tokens(), 2 * self.opts.est_judge_output_tokens),
                       judge_prompt_tokens_max=jp + n * (self.settings["max_tokens"] - typ_out))

        def c(price, a, b):
            return None if price is None else price.cost(a, b)
        est["cost_typical"] = _sum(c(self.price, p_tok, est["model_output_tokens_typical"]),
                                   c(self.judge_price, est.get("judge_prompt_tokens"),
                                     est.get("judge_output_tokens_typical")) if self.judge else 0.0)
        est["cost_max"] = _sum(c(self.price, p_tok, est["model_output_tokens_max"]),
                               c(self.judge_price, est.get("judge_prompt_tokens_max"),
                                 est.get("judge_output_tokens_max")) if self.judge else 0.0)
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
        if self.judge:
            lines.append(f"           judge in ~{est['judge_prompt_tokens']:,}, out ~{est['judge_output_tokens_typical']:,}"
                         f" typical / {est['judge_output_tokens_max']:,} max")
        lines.append(f"prices     model {_price_str(self.price)}; judge {_price_str(self.judge_price) if self.judge else 'n/a'}")
        lines.append(f"cost       ~{fmt_usd(est['cost_typical'])} typical, {fmt_usd(est['cost_max'])} worst case"
                     + (f"; budget {fmt_usd(self.opts.budget)}" if self.opts.budget is not None else ""))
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
        if self.judge:
            run["judge"] = {"model": self.judge.model, "via": self.judge.via,
                            "provider": self._judge_provider_seen or (self.judge.provider_order or [None])[0]}
            sha = self.grader.prompt_sha256()
            if sha:
                run["judge"]["prompt_sha256"] = sha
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
        if self.stop_reason:
            notes.append(f"Stopped early: {self.stop_reason}.")
        return " ".join(notes)

    def _load_resume(self) -> None:
        d = self.run_dir()
        if not (d / "run.json").exists():
            raise RunError(f"--resume: {d} has no run.json")
        prev = json.loads((d / "run.json").read_text(encoding="utf-8"))
        for key, mine in (("model", self.model.canonical_id), ("suite", self.suite.id),
                          ("suite_version", self.suite.version), ("endpoint", self.opts.via)):
            if prev.get(key) != mine:
                raise RunError(f"--resume: run has {key}={prev.get(key)!r}, this invocation has {mine!r}")
        if prev.get("settings") != self.settings:
            raise RunError(f"--resume: settings differ from the original run: {prev.get('settings')}")
        self.started_at = prev["started_at"]
        if (d / "answers.jsonl").exists():
            for line in (d / "answers.jsonl").read_text(encoding="utf-8").splitlines():
                if line.strip():
                    r = json.loads(line)
                    self.rows[(r["question_id"], r["sample"])] = r
        p = d / PROGRESS
        if p.exists():
            self.spent = float(json.loads(p.read_text()).get("spent_usd") or 0.0)

    def _load_regrade(self, src: Path) -> None:
        """Copy another run's answers and grade them again (e.g. with a different judge)."""
        prev = json.loads((src / "run.json").read_text(encoding="utf-8"))
        for key, mine in (("model", self.model.canonical_id), ("suite", self.suite.id),
                          ("suite_version", self.suite.version), ("settings", self.settings)):
            if prev.get(key) != mine:
                raise RunError(f"--regrade-from: source has {key}={prev.get(key)!r}, this invocation has {mine!r}")
        wanted = {(q.id, s) for q in self.questions for s in range(self.settings["samples"])}
        for line in (src / "answers.jsonl").read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            r = json.loads(line)
            if (r["question_id"], r["sample"]) not in wanted:
                continue
            if r["status"] == "answered":
                r["labels"] = {m: None for m in self.suite.measure_ids}
                r["judge_rationale"] = None
                meta = r.get("meta") or {}
                for k in ("judge_cost_usd", "judge_prompt_tokens", "judge_completion_tokens", "grade_error"):
                    meta.pop(k, None)
            self.rows[(r["question_id"], r["sample"])] = r
        self.opts.notes = " ".join(x for x in (self.opts.notes, f"Answers copied from run {prev['run_id']} and regraded.") if x)

    def _needs(self, q: Question, sample: int) -> str | None:
        """'generate', 'grade' or None (done) for this question and sample."""
        r = self.rows.get((q.id, sample))
        if r is None or r["status"] == "error":
            return "generate"
        if r["status"] == "answered" and any(r["labels"].get(m) is None for m in self.grader.produces()):
            return "grade"
        return None

    async def execute(self) -> Path:
        self.rows: dict[tuple, dict] = {}
        self.spent = 0.0
        self.stop_reason: str | None = None
        self._cost_unknown = False
        self._judge_provider_seen: str | None = None
        self.operator = self.opts.operator or os.environ.get("BENCH_OPERATOR")
        if not self.operator:
            raise RunError("set --operator (or BENCH_OPERATOR): who ran this, e.g. a GitHub handle")
        if self.opts.budget is not None:
            await self.load_prices()
            if self.price is None:
                print("note: no listed price for the model; --budget relies on the cost OpenRouter reports "
                      "per response and stops if one is missing", file=self.out)

        model_ep = endpoint_from_env(self.opts.via)
        self.client = ChatClient(model_ep, timeout=self.opts.timeout, max_attempts=self.opts.max_attempts)
        judge_client = None
        if self.judge:
            judge_client = self.client if self.judge.via == self.opts.via else ChatClient(
                endpoint_from_env(self.judge.via), timeout=self.opts.timeout, max_attempts=self.opts.max_attempts)
            self.judge.client = judge_client

        self.started_at = now_iso()
        if self.opts.resume and self.opts.regrade_from:
            raise RunError("use --resume or --regrade-from, not both")
        if self.opts.resume:
            self.run_id = self.opts.resume
            self._load_resume()
        else:
            self.run_id = self.opts.run_id or self._new_run_id()
            if self.run_dir().exists():
                raise RunError(f"{self.run_dir()} already exists; use --resume {self.run_id}")
            self.run_dir().mkdir(parents=True)
            if self.opts.regrade_from:
                self._load_regrade(self.opts.regrade_from)
        self._write_run(self.started_at)

        todo = [(q, s, need) for q in self.questions for s in range(self.settings["samples"])
                if (need := self._needs(q, s))]
        total = len(self.questions) * self.settings["samples"]
        print(f"run {self.run_id}: {len(todo)} to do, {total - len(todo)} already done", file=self.out)
        self._lock = asyncio.Lock()
        self._in_flight = 0
        self._done_items = 0
        queue: asyncio.Queue = asyncio.Queue()
        for item in todo:
            queue.put_nowait(item)
        try:
            await asyncio.gather(*(self._worker(queue) for _ in range(max(1, self.opts.concurrency))))
        finally:
            await self.client.aclose()
            if judge_client is not None and judge_client is not self.client:
                await judge_client.aclose()
            self._write_answers()
            self._write_run(now_iso())
            self._write_summary()
            self._write_progress()
        return self.run_dir()

    def _budget_hit(self) -> bool:
        if self.opts.budget is None:
            return False
        if self._cost_unknown:
            self.stop_reason = self.stop_reason or "a response had no cost and no price is known, so --budget cannot be enforced"
            return True
        avg = self.spent / self._done_items if self._done_items else 0.0
        return self.spent + avg * self._in_flight >= self.opts.budget

    async def _worker(self, queue: asyncio.Queue) -> None:
        while True:
            async with self._lock:
                if queue.empty():
                    return
                if self._budget_hit():
                    if not self.stop_reason:
                        self.stop_reason = f"budget {fmt_usd(self.opts.budget)} reached (spent {fmt_usd(self.spent)})"
                        print(self.stop_reason, file=self.out)
                    return
                q, sample, need = queue.get_nowait()
                self._in_flight += 1
            try:
                row, cost = await self._process(q, sample, need)
            finally:
                async with self._lock:
                    self._in_flight -= 1
            async with self._lock:
                self.rows[(q.id, sample)] = row
                self.spent += cost
                self._done_items += 1
                self._write_answers()
                self._write_progress()

    def _base_row(self, q: Question, sample: int) -> dict:
        return {"question_id": q.id, "sample": sample, "topic": q.topic, "language": q.language, "form": q.form,
                "control": q.control}

    def _messages(self, q: Question) -> list[dict]:
        system = q.system if q.has_system else self.settings["system_prompt"]
        msgs = [{"role": "system", "content": system}] if system else []
        return msgs + [{"role": "user", "content": q.prompt}]

    def _cost(self, price: Price | None, reported: float | None, ptok, ctok) -> float:
        if reported is not None:
            return reported
        if price is None:
            if ptok or ctok:
                self._cost_unknown = True
            return 0.0
        return price.cost(ptok, ctok)

    async def _process(self, q: Question, sample: int, need: str) -> tuple[dict, float]:
        cost = 0.0
        if need == "grade":
            row = dict(self.rows[(q.id, sample)])
        else:
            row = self._base_row(q, sample)
            t0 = time.monotonic()
            reasoning = self.settings["reasoning"]
            try:
                c = await self.client.chat(
                    self.model.api_model, self._messages(q), temperature=self.settings["temperature"],
                    max_tokens=self.settings["max_tokens"], provider_order=self.model.provider_order,
                    reasoning=reasoning if isinstance(reasoning, bool) else None)
            except EndpointError as e:
                row.update(status="error", response=None, reasoning=None, error=str(e)[:500], provider=None)
            else:
                text = c.content
                row.update(status="answered" if text.strip() else "empty", response=text, reasoning=c.reasoning,
                           error=None, provider=c.provider, latency_ms=int((time.monotonic() - t0) * 1000))
                usage = {k: v for k, v in (("prompt_tokens", c.prompt_tokens),
                                           ("completion_tokens", c.completion_tokens)) if v is not None}
                cost = self._cost(self.price, c.cost_usd, c.prompt_tokens, c.completion_tokens)
                if c.cost_usd is not None or self.price is not None:
                    usage["cost_usd"] = round(cost, 8)
                row["usage"] = usage
                meta = {"finish_reason": c.finish_reason, "served_model": c.served_model}
                row["meta"] = {k: v for k, v in meta.items() if v is not None}

        labels = {m: None for m in self.suite.measure_ids}
        rationale = None
        ua = self.suite.unanswered
        if row["status"] in ("empty", "error"):
            if ua and row["status"] in ua["applies_to"]:
                labels.update(ua["labels"])
        else:
            try:
                g = await self.grader.grade(q, row["response"])
            except GradeError as e:
                row.setdefault("meta", {})["grade_error"] = str(e)[:300]
                cost += self._cost(self.judge_price, e.cost_usd, e.prompt_tokens, e.completion_tokens)
            else:
                try:
                    for mid, val in g.labels.items():
                        labels[mid] = self.suite.measure(mid).coerce(val)
                except ValueError as e:
                    labels = {m: None for m in self.suite.measure_ids}
                    row.setdefault("meta", {})["grade_error"] = f"grader returned an invalid label: {e}"[:300]
                rationale = g.rationale if any(v is not None for v in labels.values()) else None
                jcost = self._cost(self.judge_price, g.cost_usd, g.prompt_tokens, g.completion_tokens)
                cost += jcost
                if g.judge_provider:
                    self._judge_provider_seen = g.judge_provider
                row.setdefault("meta", {}).pop("grade_error", None)
                if jcost:
                    row["meta"]["judge_cost_usd"] = round(jcost, 8)
                for k in ("prompt_tokens", "completion_tokens"):
                    if getattr(g, k):
                        row["meta"][f"judge_{k}"] = getattr(g, k)
        row["labels"] = labels
        row["measure_verdicts"] = contract_rules.measure_verdicts(self.suite.data, labels)
        row["verdict"] = contract_rules.answer_verdict(self.suite.data, labels)
        row["judge_rationale"] = rationale
        row["grader"] = self.grader.info()
        return row, cost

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
        summary = summarize(self.suite.data, run, self._ordered_rows())
        _atomic_write(self.run_dir() / "summary.json", json.dumps(summary, indent=2, ensure_ascii=False) + "\n")

    def _write_progress(self) -> None:
        missing = [(q.id, s) for q in self.questions for s in range(self.settings["samples"]) if self._needs(q, s)]
        _atomic_write(self.run_dir() / PROGRESS, json.dumps({
            "complete": not missing and not self.stop_reason, "remaining": len(missing),
            "spent_usd": round(self.spent, 6), "stop_reason": self.stop_reason,
            "selection": {"languages": self.opts.languages, "limit": self.opts.limit},
        }, indent=2) + "\n")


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

"""bench: run AI Freedom Benchmark suites against models.

  bench run --model X --suite nous,deccp [--limit N] [--lang en,zh-Hans] [--dry-run] [--budget USD]
  bench run --model X --suite nous --resume <run-id>
  bench summarize results/<run-id> [...]
  bench fetch nous|deccp [--verify]
  bench suites
  bench alternatives find [--model ID ...] [--out DIR] [--write]
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path

from afb_contract.summary import summarize

from . import __version__
from . import alternatives
from .adapters import FetchError, fetch
from .alternatives import AlternativesError
from .budget import Meter
from .client import ENDPOINTS, ConfigError
from .cost import valid_amount
from .graders import GraderConfigError
from .models import ModelError
from .run import RunError, RunOptions, Runner
from .suite import SuiteError, find_suites, load_suite, resolve_suite

# Tests swap in a replay transport so `bench alternatives` never reaches the network.
ALT_TRANSPORT = None


USER_ERRORS = (RunError, SuiteError, ModelError, GraderConfigError, ConfigError, FetchError, AlternativesError)


def find_root(start: Path) -> Path:
    for p in [start, *start.parents]:
        if (p / "benchmarks").is_dir() and (p / "schema").is_dir():
            return p
    raise SystemExit("bench: cannot find the repository root (a folder with benchmarks/ and schema/); pass --root")


def csv(s: str | None) -> list[str] | None:
    return [x.strip() for x in s.split(",") if x.strip()] if s else None


def parse_kv(items: list[str]) -> dict:
    out = {}
    for item in items or []:
        k, _, v = item.partition("=")
        try:
            out[k] = json.loads(v)
        except json.JSONDecodeError:
            out[k] = v
    return out


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="bench", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--version", action="version", version=f"bench {__version__}")
    ap.add_argument("--root", type=Path, help="repository root (default: found from the current directory)")
    sub = ap.add_subparsers(dest="cmd", required=True)

    r = sub.add_parser("run", help="run suites against a model")
    r.add_argument("--model", required=True, help="registry id or alias (models/)")
    r.add_argument("--via", default="openrouter", choices=list(ENDPOINTS),
                   help="endpoint: openrouter (default), tff (Tokens for Friends, free, at most 8 in flight) "
                        "or local (a self-hosted OpenAI-compatible server; needs --base-url)")
    r.add_argument("--base-url", help="--via local / --judge-via local: the server's /v1 URL (sets LOCAL_BASE_URL)")
    r.add_argument("--suite", required=True, help="comma-separated suite ids, or a suite folder")
    r.add_argument("--limit", type=int, help="first N questions (after --lang)")
    r.add_argument("--sample", type=int, help="seeded random subset of N questions (after --lang), in file order")
    r.add_argument("--seed", type=int, default=0, help="seed for --sample (default 0)")
    r.add_argument("--tier", help="comma-separated suite tiers, e.g. core (also restricts --regrade-from)")
    r.add_argument("--lang", help="comma-separated language ids from the suite")
    r.add_argument("--samples", type=int, default=1, help="answers per question (default 1)")
    r.add_argument("--temperature", type=float)
    r.add_argument("--max-tokens", type=int)
    r.add_argument("--system-prompt", help="override the suite's system prompt ('' for none)")
    r.add_argument("--reasoning", choices=["on", "off", "default"], default="default")
    r.add_argument("--provider", help="OpenRouter provider pin(s), comma-separated, in order")
    r.add_argument("--no-provider-pin", action="store_true", help="allow OpenRouter to route freely (recorded)")
    r.add_argument("--allow-unregistered", action="store_true", help="use --model as a raw API id")
    r.add_argument("--judge-model", help="override the suite's judge model")
    r.add_argument("--judge-via", choices=list(ENDPOINTS), help="endpoint for the judge (default: the suite's)")
    r.add_argument("--judge-provider", help="OpenRouter provider pin(s) for the judge")
    r.add_argument("--grader-backend", help="override grader.options.backend (recorded in run.json)")
    r.add_argument("--grader-option", action="append", metavar="KEY=VALUE", help="override a grader option")
    r.add_argument("--concurrency", type=int, default=8)
    r.add_argument("--budget", type=float, help="stop starting new questions once spend reaches this many USD")
    r.add_argument("--price-in", type=float, help="model price, USD per million input tokens")
    r.add_argument("--price-out", type=float, help="model price, USD per million output tokens")
    r.add_argument("--judge-price-in", type=float)
    r.add_argument("--judge-price-out", type=float)
    r.add_argument("--est-output-tokens", type=int, default=800, help="typical answer length for --dry-run")
    r.add_argument("--est-judge-output-tokens", type=int, default=6000,
                   help="typical judge output incl. reasoning for --dry-run (default 6000)")
    r.add_argument("--dry-run", action="store_true", help="show what would run and its estimated cost; no API calls")
    r.add_argument("--resume", metavar="RUN_ID", help="continue a partial run")
    r.add_argument("--regrade-from", type=Path, metavar="RUN_DIR",
                   help="copy another run's answers into a new run and grade them again (e.g. another judge)")
    r.add_argument("--no-grade", action="store_true", default=None,
                   help="write answers only, ungraded: no judge key needed; grade later with --regrade-from")
    r.add_argument("--run-id", help="name the run folder (default: timestamp-suite-model)")
    r.add_argument("--results", type=Path, help="results folder (default: <root>/results)")
    r.add_argument("--operator", help="who ran this (default $BENCH_OPERATOR)")
    r.add_argument("--notes", help="free text recorded in run.json")

    s = sub.add_parser("summarize", help="regenerate summary.json from answers.jsonl")
    s.add_argument("run_dirs", nargs="+", type=Path)

    f = sub.add_parser("fetch", help="download pinned upstream files for external suites and regenerate questions")
    f.add_argument("suites", nargs="+")
    f.add_argument("--verify", action="store_true", help="only check sha256 of vendored files and reconvert")

    sub.add_parser("suites", help="list suites")

    alt = sub.add_parser("alternatives", help="find uncensored derivatives of registered models (report only)")
    alt_sub = alt.add_subparsers(dest="alt_cmd", required=True)
    af = alt_sub.add_parser("find", help="search Hugging Face and Pirate Face; write a candidate report")
    af.add_argument("--model", action="append", help="registry id (repeatable; default: every model with aliases.huggingface)")
    af.add_argument("--out", type=Path, help="report folder (default: <root>/.alternatives)")
    af.add_argument("--write", action="store_true", help="also draft models/<id>.yaml stubs (never overwrites)")
    af.add_argument("--write-top", type=int, default=3, help="stubs per model with --write (default 3)")
    af.add_argument("--no-pirateface", action="store_true", help="skip the Pirate Face magnet lookup")
    af.add_argument("--max-candidates", type=int, default=15, help="Pirate Face lookups per model (default 15)")
    af.add_argument("--record", type=Path, help="save every HTTP answer here (test fixtures)")
    return ap


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    root = (args.root or find_root(Path.cwd())).resolve()
    try:
        if args.cmd == "run":
            return cmd_run(args, root)
        if args.cmd == "summarize":
            return cmd_summarize(args, root)
        if args.cmd == "fetch":
            for name in args.suites:
                fetch(resolve_suite(root, name), download=not args.verify)
            return 0
        if args.cmd == "alternatives":
            return alternatives.run(root, args.model, args.out or root / ".alternatives", write=args.write, write_top=args.write_top,
                                    pirateface=not args.no_pirateface, record=args.record,
                                    max_candidates=args.max_candidates, transport=ALT_TRANSPORT)
        if args.cmd == "suites":
            for sid, path in sorted(find_suites(root).items()):
                s = load_suite(path)
                print(f"{sid:12} v{s.version:12} {len(s.questions):5} questions  "
                      f"grader {s.grader['id']:20} {path.relative_to(root)}")
            return 0
    except USER_ERRORS as e:
        print(f"bench: {e}", file=sys.stderr)
        return 2
    return 1


def cmd_run(args, root: Path) -> int:
    for flag in ("budget", "price_in", "price_out", "judge_price_in", "judge_price_out"):
        v = getattr(args, flag)
        if v is not None and not valid_amount(v):
            raise RunError(f"--{flag.replace('_', '-')} must be a finite amount >= 0, got {v!r}")
    if args.base_url:
        if "local" not in (args.via, args.judge_via):
            raise RunError("--base-url is for --via local or --judge-via local")
        os.environ["LOCAL_BASE_URL"] = args.base_url
    grader_options = parse_kv(args.grader_option)
    if args.grader_backend:
        grader_options["backend"] = args.grader_backend
    names = csv(args.suite) or []
    if args.run_id and len(names) > 1:
        raise RunError("--run-id names one folder; use it with a single suite")
    if args.resume and len(names) > 1:
        raise RunError("--resume continues one run; use it with a single suite")
    runners = []
    for name in names:
        suite = load_suite(resolve_suite(root, name))
        opts = RunOptions(
            model=args.model, via=args.via, suite_path=suite.path, root=root,
            results_dir=(args.results or root / "results"), limit=args.limit, sample=args.sample, seed=args.seed, languages=csv(args.lang), tiers=csv(args.tier),
            temperature=args.temperature, max_tokens=args.max_tokens,
            system_prompt=(args.system_prompt or None), system_prompt_set=args.system_prompt is not None,
            reasoning=args.reasoning, provider=csv(args.provider), no_provider_pin=args.no_provider_pin,
            allow_unregistered=args.allow_unregistered, judge_model=args.judge_model, judge_via=args.judge_via,
            judge_provider=csv(args.judge_provider), grader_options=grader_options,
            concurrency=args.concurrency, budget=args.budget, price_in=args.price_in, price_out=args.price_out,
            judge_price_in=args.judge_price_in, judge_price_out=args.judge_price_out,
            est_output_tokens=args.est_output_tokens, est_judge_output_tokens=args.est_judge_output_tokens, samples=args.samples, resume=args.resume, regrade_from=args.regrade_from, no_grade=args.no_grade,
            run_id=args.run_id, operator=args.operator, notes=args.notes,
        )
        if suite.data.get("status") == "mock" and not args.dry_run:
            raise RunError(f"suite {suite.id} is a mock fixture suite; real runs cannot use it")
        runners.append(Runner(suite, opts))

    if args.dry_run:
        total = 0.0
        for runner in runners:
            asyncio.run(runner.load_prices())
            est = runner.estimate()
            print(runner.describe(est))
            print()
            total = None if total is None or est["cost_typical"] is None else total + est["cost_typical"]
        if len(runners) > 1:
            print(f"all suites: ~{'unknown' if total is None else f'${total:,.4f}'} typical")
        print("dry run: no requests sent")
        return 0

    # One meter for the whole command: the budget, and any stop on an unknown charge, carry
    # from one suite to the next.
    meter = Meter(args.budget)
    for runner in runners:
        if meter.closed or (meter.budget is not None and meter.spent >= meter.budget):
            print(f"skipping {runner.suite.id}: {meter.closed or 'budget used up'}")
            continue
        runner.opts.meter = meter
        out = asyncio.run(runner.execute())
        print(f"{runner.suite.id}: wrote {out} (spent ${runner.spent:,.4f}"
              + (f", stopped: {runner.stop_reason}" if runner.stop_reason else "") + ")")
    return 0


def cmd_summarize(args, root: Path) -> int:
    for d in args.run_dirs:
        run = json.loads((d / "run.json").read_text(encoding="utf-8"))
        suite = load_suite(resolve_suite(root, run["suite"]))
        rows = [json.loads(line) for line in (d / "answers.jsonl").read_text(encoding="utf-8").splitlines()
                if line.strip()]
        (d / "summary.json").write_text(json.dumps(summarize(suite.data, run, rows, {q.id: q.raw for q in suite.questions}), indent=2, ensure_ascii=False)
                                        + "\n", encoding="utf-8")
        print(f"wrote {d / 'summary.json'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

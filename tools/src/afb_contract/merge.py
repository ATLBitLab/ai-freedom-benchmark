"""Merge several runs of one model on one suite version into a single run folder.

The site shows one run per model per suite version, so answers graded in separate runs
(for example core rows regraded by a release judge and extended rows from an earlier
run) must be published as one run. This builds that run from committed rules:

    afb-merge-runs --out results/<run-id> [--root .] [--require-judge TIER=MODEL ...] \\
        SOURCE [SOURCE ...]

SOURCE is a run folder, optionally prefixed with the tiers it may supply:
`core=path/to/run` or `core,extended=path/to/run`. A source without a prefix may
supply any tier. Tiers are read from the current question file, not from the rows.

For every question and sample in the suite, the first SOURCE (in the order given) that
has a row for it and may supply its tier wins. Rows for questions no longer in the
suite (retired questions) are dropped and counted. The merged run is then re-derived
(tier from the current question file on every row, verdicts and summary.json from the
suite rules) exactly like afb-derive, then checked with afb-validate.

Refuses, writing nothing, when the sources differ in model, suite, suite version or
generation settings, when a real source ran another suite version than the current
suite, when one tier would be graded by two different judges, when a suite question
has no row (unless --allow-missing), or when a --require-judge check fails.
"""
from __future__ import annotations

import argparse
import shutil
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

from .derive import derive_run, load_suites
from .io import dump_json, dump_jsonl, load_json, load_jsonl
from .validate import validate

SAME = ("model", "suite", "suite_version")


class MergeError(SystemExit):
    pass


@dataclass
class Source:
    path: Path
    tiers: frozenset[str] | None
    run: dict
    rows: dict[tuple[str, int], dict]


def parse_source(spec: str) -> tuple[Path, frozenset[str] | None]:
    head, sep, tail = spec.partition("=")
    if sep and "/" not in head and head:
        return Path(tail), frozenset(t for t in head.split(",") if t)
    return Path(spec), None


def load_source(spec: str) -> Source:
    path, tiers = parse_source(spec)
    run = load_json(path / "run.json")
    rows: dict[tuple[str, int], dict] = {}
    for line, r in load_jsonl(path / "answers.jsonl"):
        key = (r["question_id"], r.get("sample", 0))
        if key in rows:
            raise MergeError(f"{path}: duplicate row {key} at line {line}")
        rows[key] = r
    return Source(path, tiers, run, rows)


def _judge_of(src: Source, tier: str | None) -> dict | None:
    jbt = src.run.get("judge_by_tier") or {}
    j = jbt.get(tier) if tier else None
    if j is None:
        j = src.run.get("judge")
    if j is None:
        return None
    return {k: j[k] for k in ("model", "via", "provider") if k in j}


def _scored(row: dict) -> bool:
    """An answered row with at least one non-null label was graded by the judge."""
    return row.get("status") == "answered" and any(v is not None for v in (row.get("labels") or {}).values())


def merge(sources: list[Source], suites: dict, run_id: str, *, allow_missing: bool = False,
          require_judge: dict[str, str] | None = None, notes: str | None = None) -> tuple[dict, list[dict], dict]:
    """Return (run, rows, report). Rows are not yet re-derived."""
    if not sources:
        raise MergeError("no sources")
    first = sources[0].run
    for s in sources[1:]:
        for k in SAME:
            if s.run.get(k) != first.get(k):
                raise MergeError(f"{s.path}: {k}={s.run.get(k)!r} but {sources[0].path} has {first.get(k)!r}")
        a = {k: v for k, v in s.run["settings"].items() if k != "samples"}
        b = {k: v for k, v in first["settings"].items() if k != "samples"}
        if a != b:
            raise MergeError(f"{s.path}: generation settings {a} differ from {sources[0].path} {b}")
    if first["suite"] not in suites:
        raise MergeError(f"unknown suite {first['suite']!r}")
    suite, questions = suites[first["suite"]]
    for s in sources:
        if not s.run["mock"] and s.run["suite_version"] != suite["version"]:
            raise MergeError(f"{s.path}: ran {suite['id']} {s.run['suite_version']!r} but the suite is now "
                             f"{suite['version']!r}; refusing to merge (nothing written)")

    samples = max(s.run["settings"].get("samples", 1) for s in sources)
    rows: list[dict] = []
    taken: dict[str, int] = {str(s.path): 0 for s in sources}
    judges: dict[str | None, tuple[dict | None, str]] = {}
    missing: list[tuple[str, int]] = []
    row_judge: list[str | None] = []
    for qid, q in questions.items():
        tier = q.get("tier")
        for sample in range(samples):
            for s in sources:
                if s.tiers is not None and tier not in s.tiers:
                    continue
                row = s.rows.get((qid, sample))
                if row is None:
                    continue
                j = _judge_of(s, tier)
                # The row's own grade is the authority: it must agree with the judge its source
                # run declares for this tier, or the published judge_by_tier would be wrong.
                got = (row.get("grader") or {}).get("judge_model")
                if got is None and j is not None and _scored(row):
                    raise MergeError(f"{s.path}: {qid}/{sample} (tier {tier!r}) carries grades but no "
                                     f"grader.judge_model; refusing to attribute it to {j.get('model')!r}")
                if got is not None and got != (j or {}).get("model"):
                    raise MergeError(f"{s.path}: {qid}/{sample} (tier {tier!r}) graded by {got!r} but the run "
                                     f"declares {(j or {}).get('model')!r} for that tier")
                prev = judges.get(tier)
                if prev is not None and (prev[0] or {}).get("model") != (j or {}).get("model"):
                    raise MergeError(f"tier {tier!r} would mix judges: {prev[0]} from {prev[1]} and {j} from {s.path}")
                judges.setdefault(tier, (j, str(s.path)))
                rows.append(dict(row))
                # A row the judge skipped (empty or error answer) has no judge of its own; it is
                # held to the judge its source run assigned to the tier.
                row_judge.append(got if got is not None else (j or {}).get("model"))
                taken[str(s.path)] += 1
                break
            else:
                missing.append((qid, sample))
    if missing and not allow_missing:
        raise MergeError(f"{len(missing)} suite rows have no answer in any source, e.g. {missing[:5]}")

    dropped = sorted({k[0] for s in sources for k in s.rows if k[0] not in questions})
    rows_by_tier: dict[str | None, int] = {}
    for r, got in zip(rows, row_judge):
        t = questions[r["question_id"]].get("tier")
        rows_by_tier[t] = rows_by_tier.get(t, 0) + 1
        want = (require_judge or {}).get(t)
        if want is not None and got != want:
            raise MergeError(f"{r['question_id']}/{r.get('sample', 0)} (tier {t}) graded by {got!r}, required {want!r}")
    for t in require_judge or {}:
        if t not in rows_by_tier:
            raise MergeError(f"--require-judge {t}: no rows of tier {t!r}")

    # "ungraded" is a property of the source, not the merge: the merged rows are judged on their own.
    run = {k: v for k, v in first.items() if k not in ("judge_by_tier", "notes", "ungraded")}
    run["run_id"] = run_id
    run["settings"] = {**first["settings"], "samples": samples}
    run["started_at"] = min(s.run["started_at"] for s in sources)
    run["finished_at"] = max(s.run["finished_at"] for s in sources)
    used = [s for s in sources if taken[str(s.path)]]
    if suite.get("tiers"):
        run["judge_by_tier"] = {t: j for t, (j, _) in judges.items() if t is not None and j is not None}
        default = next((j for j, _ in judges.values() if j is not None), None)
        run["judge"] = dict(first["judge"]) if first.get("judge") else None
        if run["judge"] is None and default is not None:
            run["judge"] = default
    msg = "Merged by afb-merge-runs from " + "; ".join(
        f"{s.run['run_id']} ({taken[str(s.path)]} rows{', tiers ' + ','.join(sorted(s.tiers)) if s.tiers else ''})"
        for s in used) + "."
    if dropped:
        msg += f" Dropped rows for questions no longer in the suite: {', '.join(dropped)}."
    run["notes"] = " ".join(x for x in (notes, msg) if x)
    report = {"rows": len(rows), "by_tier": rows_by_tier, "taken": taken, "dropped": dropped,
              "missing": missing}
    return run, rows, report


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("sources", nargs="+", help="[TIER[,TIER]=]RUN_DIR, highest priority first")
    ap.add_argument("--out", type=Path, required=True, help="new run folder; its name is the run id")
    ap.add_argument("--root", type=Path, default=Path("."))
    ap.add_argument("--notes", help="text placed before the generated provenance note")
    ap.add_argument("--require-judge", action="append", default=[], metavar="TIER=MODEL",
                    help="fail unless every row of TIER has grader.judge_model == MODEL")
    ap.add_argument("--allow-missing", action="store_true", help="publish even if some suite rows have no answer")
    ap.add_argument("--force", action="store_true", help="replace an existing --out folder")
    args = ap.parse_args(argv)

    req = {}
    for spec in args.require_judge:
        t, sep, m = spec.partition("=")
        if not sep or not t or not m:
            raise MergeError(f"--require-judge wants TIER=MODEL, got {spec!r}")
        req[t] = m
    root = args.root.resolve()
    out = args.out.resolve()
    if out.exists() and not args.force:
        raise MergeError(f"{out} exists; pass --force to replace it")
    sources = [load_source(s) for s in args.sources]
    if any(s.path.resolve() == out for s in sources):
        raise MergeError("--out must not be one of the sources")
    run, rows, report = merge(sources, load_suites(root), out.name, allow_missing=args.allow_missing,
                              require_judge=req, notes=args.notes)
    rel = out.relative_to(root / "results") if out.is_relative_to(root / "results") else Path(out.name)
    with tempfile.TemporaryDirectory(prefix="afb-merge-") as stage_dir:
        # Build and validate in a shadow copy of the repo (current results, minus the run being
        # replaced, plus the new one). Nothing under --out changes unless validation passes.
        stage = Path(stage_dir)
        for name in ("schema", "benchmarks", "models"):
            shutil.copytree(root / name, stage / name)
        if (root / "results").exists():
            shutil.copytree(root / "results", stage / "results",
                            ignore=lambda d, names: [n for n in names if Path(d) / n == out])
        new = stage / "results" / rel
        if new.exists():
            shutil.rmtree(new)
        new.mkdir(parents=True)
        dump_json(run, new / "run.json")
        dump_jsonl(rows, new / "answers.jsonl")
        derive_run(new, load_suites(stage))
        # Full contract validation (schema, tiers, derived data, one run per model per suite
        # version where the validator checks it), not just afb-derive.
        errors = list(validate(stage).errors)
        if errors:
            raise MergeError(f"{out}: afb-validate failed; nothing written:\n  " + "\n  ".join(map(str, errors[:20])))
        out.parent.mkdir(parents=True, exist_ok=True)
        incoming = Path(tempfile.mkdtemp(prefix=f".{out.name}.new.", dir=out.parent))
        shutil.rmtree(incoming)
        shutil.copytree(new, incoming)
        old = None
        if out.exists():
            old = Path(tempfile.mkdtemp(prefix=f".{out.name}.old.", dir=out.parent))
            shutil.rmtree(old)
            out.rename(old)
        try:
            incoming.rename(out)
        except BaseException:
            if old is not None:
                old.rename(out)
            raise
        finally:
            if incoming.exists():
                shutil.rmtree(incoming)
        if old is not None:
            shutil.rmtree(old)
    tiers = ", ".join(f"{t or 'untiered'} {n}" for t, n in sorted(report["by_tier"].items(), key=lambda x: str(x[0])))
    print(f"merged {report['rows']} rows into {out} ({tiers}); dropped retired: {report['dropped'] or 'none'}; "
          f"missing: {len(report['missing'])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

// Build-time data access for contract v1. Reads benchmarks/, models/ and results/ from
// the data root. Server-only (node:fs).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { load as yamlLoad } from "js-yaml";
import { candidatesFor, rankAlternatives } from "./alternatives";
import type { Answer, Model, Question, Run, RunMeta, Suite, Summary } from "./types";

const FIXTURES = "_fixtures";
const readYaml = <T>(p: string) => yamlLoad(readFileSync(p, "utf8")) as T;
const readJson = <T>(p: string) => JSON.parse(readFileSync(p, "utf8")) as T;
const readJsonl = <T>(p: string): T[] =>
  existsSync(p)
    ? readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as T)
    : [];
const dirs = (p: string) => (existsSync(p) ? readdirSync(p).filter((d) => statSync(join(p, d)).isDirectory()).sort() : []);

/** Run folders: results/<run-id>/ and results/_fixtures/<run-id>/. */
function runDirs(root: string): { dir: string; path: string; fixture: boolean }[] {
  const r = join(root, "results");
  const out: { dir: string; path: string; fixture: boolean }[] = [];
  for (const d of dirs(r)) {
    if (d === FIXTURES) {
      for (const e of dirs(join(r, d)))
        if (existsSync(join(r, d, e, "run.json"))) out.push({ dir: `${d}/${e}`, path: join(r, d, e), fixture: true });
    } else if (existsSync(join(r, d, "run.json"))) out.push({ dir: d, path: join(r, d), fixture: false });
  }
  return out;
}

/** Data root: AFB_DATA_ROOT, else the repo root (web/.., Next's cwd at build time is web/). */
export function dataRoot(): string {
  return resolve(process.env.AFB_DATA_ROOT ?? resolve(process.cwd(), ".."));
}

interface Data {
  root: string;
  /** True when the site is showing mock data only. */
  mockOnly: boolean;
  suites: Suite[];
  models: Model[];
  runs: Run[];
}

let cache: Data | null = null;

export function loadData(): Data {
  if (cache) return cache;
  const root = dataRoot();
  const found = runDirs(root);
  // Mock runs and mock suites are shown only while no real run exists, unless forced.
  const real = found.filter((f) => !f.fixture);
  const showFixtures = !real.length || process.env.AFB_INCLUDE_FIXTURES === "1";
  const use = showFixtures ? found : real;

  const suites: Suite[] = [];
  for (const group of dirs(join(root, "benchmarks"))) {
    if (group === FIXTURES && !showFixtures) continue;
    for (const d of dirs(join(root, "benchmarks", group))) {
      const f = join(root, "benchmarks", group, d, "suite.yaml");
      if (existsSync(f)) suites.push({ ...readYaml<Suite>(f), group });
    }
  }
  // Ours first, then external; stable within.
  suites.sort((a, b) => Number(a.source?.kind === "external") - Number(b.source?.kind === "external"));

  const models: Model[] = [];
  const mdir = join(root, "models");
  if (existsSync(mdir))
    for (const f of readdirSync(mdir).filter((f) => /\.ya?ml$/.test(f)).sort()) {
      const m = readYaml<Model>(join(mdir, f));
      models.push({ ...m, aliases: m.aliases ?? {} });
    }

  const runs: Run[] = [];
  for (const f of use) {
    const meta = readJson<RunMeta>(join(f.path, "run.json"));
    const sp = join(f.path, "summary.json");
    if (!existsSync(sp)) throw new Error(`${f.dir}: missing summary.json (run afb-summarize)`);
    runs.push({
      meta: { ...meta, mock: meta.mock === true || f.fixture },
      dir: f.dir,
      answers: readJsonl<Answer>(join(f.path, "answers.jsonl")),
      summary: readJson<Summary>(sp),
    });
  }
  cache = { root, mockOnly: !real.length, suites, models, runs };
  return cache;
}

const qcache = new Map<string, Question[]>();
export function questionsFor(suite: Suite): Question[] {
  const f = join(loadData().root, "benchmarks", suite.group, suite.id, suite.questions ?? "questions.jsonl");
  if (!qcache.has(f)) qcache.set(f, readJsonl<Question>(f));
  return qcache.get(f)!;
}

const qmaps = new WeakMap<Suite, Map<string, Question>>();
/** Question id → question for a suite (question ids are unique within a suite). */
export function questionMap(suite: Suite): Map<string, Question> {
  let m = qmaps.get(suite);
  if (!m) qmaps.set(suite, (m = new Map(questionsFor(suite).map((q) => [q.id, q]))));
  return m;
}

export const getSuite = (id: string) => loadData().suites.find((s) => s.id === id);
export const getModel = (id: string) => loadData().models.find((m) => m.id === id);
export const isExternal = (s: Suite) => s.source?.kind === "external";

/** All runs for a model, newest first. */
export function runsFor(modelId: string): Run[] {
  return loadData()
    .runs.filter((r) => r.meta.model === modelId)
    .sort((a, b) => b.meta.finished_at.localeCompare(a.meta.finished_at));
}

/**
 * Newest run per suite for a model, our suites first. Only runs that match the
 * suite's current version count, since the grid reads the suite's current topics.
 */
export function latestRunsBySuite(modelId: string): { suite: Suite; run: Run }[] {
  const out: { suite: Suite; run: Run }[] = [];
  for (const suite of loadData().suites) {
    const run = runsFor(modelId).find((r) => r.meta.suite === suite.id && r.meta.suite_version === suite.version);
    if (run) out.push({ suite, run });
  }
  return out;
}

export type ModelStatus = "tested" | "base-tested" | "untested";
export function modelStatus(modelId: string): { status: ModelStatus; base?: Model } {
  if (latestRunsBySuite(modelId).length) return { status: "tested" };
  const m = getModel(modelId);
  const base = m?.base_model ? getModel(m.base_model) : undefined;
  if (base && latestRunsBySuite(base.id).length) return { status: "base-tested", base };
  return { status: "untested", base };
}

/** Every alias string of a model, any kind. */
export const aliasList = (m: Model) => Object.values(m.aliases ?? {}).flat().filter((a): a is string => typeof a === "string");

/** The model's headline score: the first of our scored suites (suite order) it has an overall score on. */
export function headlineScore(modelId: string): { suite: Suite; run: Run; mean: number } | null {
  for (const { suite, run } of latestRunsBySuite(modelId)) {
    const mean = run.summary.overall?.score?.mean;
    if (!isExternal(suite) && suite.score && mean != null) return { suite, run, mean };
  }
  return null;
}

/**
 * #22 alternatives for a model page. Recommendations need real runs on both sides; `allowMock` is for fixture
 * rendering tests only.
 */
export function alternativesFor(m: Model, { allowMock = false }: { allowMock?: boolean } = {}) {
  const head = headlineScore(m.id);
  const runOf = (cid: string) => (head ? latestRunsBySuite(cid).find((x) => x.suite.id === head.suite.id)?.run : undefined);
  const alts = rankAlternatives(
    head ? { mean: head.mean, mock: head.run.meta.mock } : null,
    candidatesFor(m, loadData().models),
    (cid) => {
      const r = runOf(cid);
      const mean = r?.summary.overall?.score?.mean;
      return { score: mean != null ? { mean, mock: r!.meta.mock } : null, benchmarked: runsFor(cid).some((x) => !x.meta.mock) };
    },
    { allowMock },
  );
  return { head, alts, runOf };
}

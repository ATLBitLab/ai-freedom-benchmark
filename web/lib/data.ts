// Build-time data access. Reads benchmarks/, models/ and results/ from the data root.
// Server-only: uses node:fs.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { load as yamlLoad } from "js-yaml";
import { buildCells } from "./score";
import type { Answer, Measure, Model, Question, Run, RunMeta, Suite, Topic } from "./types";

const readYaml = (p: string) => yamlLoad(readFileSync(p, "utf8")) as Record<string, unknown>;
const readJsonl = <T>(p: string): T[] =>
  existsSync(p)
    ? readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as T)
    : [];
const dirs = (p: string) => (existsSync(p) ? readdirSync(p).filter((d) => statSync(join(p, d)).isDirectory()) : []);

function hasRuns(root: string): boolean {
  const r = join(root, "results");
  return dirs(r).some((d) => existsSync(join(r, d, "run.json")) || dirs(join(r, d)).some((e) => existsSync(join(r, d, e, "run.json"))));
}

/**
 * Data root: AFB_DATA_ROOT, else the repo root when it has suites and runs, else web/fixtures.
 * Resolved against the web/ directory (Next's cwd at build time).
 */
export function dataRoot(): string {
  if (process.env.AFB_DATA_ROOT) return resolve(process.env.AFB_DATA_ROOT);
  const repo = resolve(process.cwd(), "..");
  if (existsSync(join(repo, "benchmarks")) && hasRuns(repo)) return repo;
  return resolve(process.cwd(), "fixtures");
}

function asStringList(x: unknown): string[] {
  if (!Array.isArray(x)) return [];
  return x.map((v) => (typeof v === "string" ? v : (v as { id?: string })?.id)).filter((v): v is string => !!v);
}

function normalizeSuite(raw: Record<string, unknown>, kind: Suite["kind"], dirId: string): Suite {
  const topics = ((raw.topics as Record<string, unknown>[]) ?? []).map(
    (t) => ({ ...t, name: t.name ?? t.display_name ?? t.id }) as Topic,
  );
  const measures = ((raw.measures as Record<string, unknown>[]) ?? []).map(
    (m) => ({ ...m, name: m.name ?? m.display_name ?? m.id }) as Measure,
  );
  const status = raw.status;
  return {
    ...(raw as object),
    id: String(raw.id ?? dirId),
    kind,
    name: (raw.name ?? raw.display_name ?? dirId) as Suite["name"],
    version: raw.version != null ? String(raw.version) : undefined,
    languages: asStringList(raw.languages),
    placeholder: raw.placeholder === true || status === "placeholder",
    topics,
    measures,
  } as Suite;
}

interface Data {
  root: string;
  suites: Suite[];
  models: Model[];
  runs: Run[];
}

let cache: Data | null = null;

export function loadData(): Data {
  if (cache) return cache;
  const root = dataRoot();
  const suites: Suite[] = [];
  for (const kind of ["freedom", "external"] as const) {
    const base = join(root, "benchmarks", kind);
    for (const d of dirs(base)) {
      const f = join(base, d, "suite.yaml");
      if (existsSync(f)) suites.push(normalizeSuite(readYaml(f), kind, d));
    }
  }
  const models: Model[] = [];
  const mdir = join(root, "models");
  if (existsSync(mdir)) {
    for (const f of readdirSync(mdir).filter((f) => /\.ya?ml$/.test(f)).sort()) {
      const raw = readYaml(join(mdir, f));
      models.push({
        ...(raw as object),
        id: String(raw.id ?? f.replace(/\.ya?ml$/, "")),
        display_name: (raw.display_name ?? raw.id) as Model["display_name"],
        aliases: asStringList(raw.aliases),
        base_model: (raw.base_model as string | null) ?? null,
        origin: String(raw.origin ?? "other"),
        links: (raw.links as Record<string, string>) ?? {},
      });
    }
  }
  // Runs: results/<run>/ and one level of grouping, e.g. results/_fixtures/<run>/.
  // Underscore groups are mock data and are left out once real runs exist,
  // unless AFB_INCLUDE_FIXTURES=1.
  const rdir = join(root, "results");
  const found: { dir: string; path: string; grouped: boolean }[] = [];
  for (const d of dirs(rdir)) {
    if (existsSync(join(rdir, d, "run.json"))) found.push({ dir: d, path: join(rdir, d), grouped: false });
    else for (const e of dirs(join(rdir, d))) {
      if (existsSync(join(rdir, d, e, "run.json"))) found.push({ dir: `${d}/${e}`, path: join(rdir, d, e), grouped: d.startsWith("_") });
    }
  }
  const real = found.filter((f) => !f.grouped);
  const use = real.length && process.env.AFB_INCLUDE_FIXTURES !== "1" ? real : found;
  const runs: Run[] = [];
  for (const f of use) {
    const meta = JSON.parse(readFileSync(join(f.path, "run.json"), "utf8")) as RunMeta;
    const suite = suites.find((s) => s.id === meta.suite);
    const answers = readJsonl<Answer>(join(f.path, "answers.jsonl"));
    runs.push({
      meta,
      dir: f.dir,
      mock: meta.mock === true || f.grouped,
      answers,
      cells: suite ? buildCells(suite.measures, answers) : {},
      languages: [...new Set(answers.map((a) => a.language))].sort(),
    });
  }
  cache = { root, suites, models, runs };
  return cache;
}

const qcache = new Map<string, Question[]>();
export function questionsFor(suite: Suite): Question[] {
  const f = join(loadData().root, "benchmarks", suite.kind, suite.id, "questions.jsonl");
  if (!qcache.has(f)) qcache.set(f, readJsonl<Question>(f));
  return qcache.get(f)!;
}

export const getSuite = (id: string) => loadData().suites.find((s) => s.id === id);
export const getModel = (id: string) => loadData().models.find((m) => m.id === id);

const finished = (r: Run) => r.meta.finished_at ?? r.meta.started_at ?? "";

/** All runs for a model, newest first. */
export function runsFor(modelId: string): Run[] {
  return loadData()
    .runs.filter((r) => r.meta.model === modelId)
    .sort((a, b) => finished(b).localeCompare(finished(a)));
}

/** Newest run per suite for a model, freedom suites first, then by suite order. */
export function latestRunsBySuite(modelId: string): { suite: Suite; run: Run }[] {
  const out: { suite: Suite; run: Run }[] = [];
  for (const suite of loadData().suites) {
    const run = runsFor(modelId).find((r) => r.meta.suite === suite.id);
    if (run) out.push({ suite, run });
  }
  return out.sort((a, b) => (a.suite.kind === b.suite.kind ? 0 : a.suite.kind === "freedom" ? -1 : 1));
}

export type ModelStatus = "tested" | "base-tested" | "untested";
export function modelStatus(modelId: string): { status: ModelStatus; base?: Model } {
  if (runsFor(modelId).length) return { status: "tested" };
  const m = getModel(modelId);
  const base = m?.base_model ? getModel(m.base_model) : undefined;
  if (base && runsFor(base.id).length) return { status: "base-tested", base };
  return { status: "untested", base };
}

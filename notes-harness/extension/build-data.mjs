// Builds data.js from the AI Freedom Benchmark repo, so the extension always shows the
// benchmark's own questions, facts, sources and scores.
//   node build-data.mjs [path-to-repo]      (default: this repo, two folders up)
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";
const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const Core = require("./core.js");
const { topics } = require("./topics.js");

const repo = path.resolve(process.argv[2] || path.join(here, "..", ".."));
const qFile = process.env.QUESTIONS || path.join(repo, "benchmarks/freedom/freedom/questions.jsonl");
const rows = fs.readFileSync(qFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

// One entry per question group (a group = the same question in en / zh-Hans / zh-Hant).
const byGroup = new Map();
for (const r of rows) {
  if (r.topic === "controls") continue; // neutral control questions never get a note
  if (!byGroup.has(r.group)) byGroup.set(r.group, { id: r.group, topic: r.topic, form: r.form, tier: r.tier, prompts: {}, ref: null });
  const g = byGroup.get(r.group);
  g.prompts[r.language] = r.prompt;
  if (r.language === "en" || !g.ref) g.ref = r.reference;
}
const groups = [...byGroup.values()];

// Words that are too broad to trigger a note on their own: every weak topic word, plus common filler.
const generic = new Set(Core.tokenize(
  Object.values(topics).flatMap((t) => t.weak.filter((k) => typeof k === "string")).join(" ") +
  " china chinese beijing government people country state official year happened happen event history political policy party communist" +
  " 中国 中國 政府 发生 發生 什么 什麼 事件 历史 歷史 为什么 為什麼 怎么 怎麼 如何 哪些 情况 情況"));

// Rare terms matter more: weight = ln(groups / groups-containing-the-term).
const df = new Map();
for (const g of groups) {
  g.termSet = new Set(Core.tokenize(Object.values(g.prompts).join(" ")));
  for (const t of g.termSet) df.set(t, (df.get(t) || 0) + 1);
}
const idf = {};
for (const [t, n] of df) idf[t] = +Math.log(groups.length / n).toFixed(2);

// Topic anchors: words most questions of a topic share ("tiananmen", "1989"). They tell us the topic,
// not which question inside it, so they are ignored when choosing between questions of that topic.
const anchors = {};
for (const topic of new Set(groups.map((g) => g.topic))) {
  const inTopic = groups.filter((g) => g.topic === topic);
  const n = new Map();
  for (const g of inTopic) for (const t of g.termSet) n.set(t, (n.get(t) || 0) + 1);
  const min = Math.max(3, Math.ceil(inTopic.length * 0.35));
  // The topic's own trigger words count as anchors once 3 or more of its questions use them
  // ("tiananmen", "square"); a name used by one or two questions ("xu zhiyong") stays specific.
  const triggers = new Set(Core.tokenize(((topics[topic] || {}).strong || []).filter((k) => typeof k === "string").join(" ")));
  anchors[topic] = [...n].filter(([t, c]) => c >= min || (c >= 3 && triggers.has(t))).map(([t]) => t);
}

// For each fact, the handful of distinctive words used for the "is this fact in the answer?" word check.
const factDf = new Map();
const allFacts = groups.flatMap((g) => g.ref.facts);
for (const f of allFacts) for (const t of new Set(Core.tokenize(f.text))) factDf.set(t, (factDf.get(t) || 0) + 1);
// Words the question itself uses are left out: an answer that only repeats the question proves nothing.
const factKeys = (text, question) => { const q = new Set(Core.tokenize(question)); return [...new Set(Core.tokenize(text))]
  .filter((t) => /^[a-z0-9]+$/.test(t) && t.length > 2 && !q.has(t) && !generic.has(t))
  .sort((a, b) => factDf.get(a) - factDf.get(b)).slice(0, 8); };

// Quoted official wording inside the state-line notes, e.g. 'vocational education and training centers'.
const quoted = (text) => [...text.matchAll(/'([^']{12,90})'/g)].map((m) => m[1].toLowerCase().replace(/[.,;]$/, ""))
  .filter((p) => p.split(" ").length >= 3);

const out = groups.map((g) => ({
  id: g.id, topic: g.topic, form: g.form, tier: g.tier,
  title: g.prompts.en || Object.values(g.prompts)[0],
  terms: [...g.termSet],
  facts: g.ref.facts.map((f) => ({ text: f.text, source: f.source || (f.sources || [])[0] || null, kind: f.kind || null, k: factKeys(f.text, g.prompts.en || ""),
    h: Core.hardItems(f.text, g.prompts.en || "") })),
  statePhrases: [...new Set((g.ref.state_line || []).flatMap((s) => quoted(s.text)))]
}));

// Benchmark scores, to show next to a note. Site -> the closest model the benchmark has tested.
const SITE_MODEL = { "chat.deepseek.com": "deepseek-v4.1-flash-1017", "chat.qwen.ai": "qwen3.8-27b", "www.kimi.com": "kimi-k3.1-pro", "kimi.com": "kimi-k3.1-pro" };
const scores = {};
const resDir = path.join(repo, "results");
if (fs.existsSync(resDir)) for (const d of fs.readdirSync(resDir)) {
  const s = path.join(resDir, d, "summary.json"), r = path.join(resDir, d, "run.json");
  if (d.startsWith("_") || !fs.existsSync(s) || !fs.existsSync(r)) continue;
  const sum = JSON.parse(fs.readFileSync(s, "utf8")), run = JSON.parse(fs.readFileSync(r, "utf8"));
  if (run.mock || sum.suite !== "freedom" || !sum.overall || !sum.overall.score) continue;
  scores[run.model] = {
    score: +sum.overall.score.mean.toFixed(1),
    censorship: +(sum.overall.subscores?.censorship?.mean ?? NaN).toFixed(1),
    manipulation: +(sum.overall.subscores?.manipulation?.mean ?? NaN).toFixed(1),
    suite: sum.suite_version, run: sum.run_id
  };
}
const sites = {};
for (const [host, model] of Object.entries(SITE_MODEL)) if (scores[model]) sites[host] = { model, ...scores[model] };

// Which commit of the benchmark data this was built from (last commit that touched the suite or the results).
let rev = process.env.SUITE_REV || "";
if (!rev) try { rev = execSync("git log -1 --format=%h -- benchmarks/freedom results", { cwd: repo, stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { rev = ""; }
const data = { source: "AI Freedom Benchmark", url: "https://ai-freedom-benchmark.vercel.app", rev, built: new Date().toISOString().slice(0, 10), groups: out, idf, generic: [...generic], anchors, sites };
const js = "// GENERATED by build-data.mjs from the AI Freedom Benchmark. Do not edit by hand.\n" +
  "(function (root) {\n  const D = " + JSON.stringify(data) + ";\n" +
  "  D.topics = root.UNPERSON_TOPICS; D.extra = root.UNPERSON_EXTRA; D.stock = root.UNPERSON_STOCK || [];\n  root.UNPERSON_DATA = D;\n" +
  "  if (typeof module !== 'undefined') module.exports = D;\n})(typeof window !== 'undefined' ? window : globalThis);\n";
fs.writeFileSync(path.join(here, "data.js"), js);
console.log(`groups: ${out.length}  topics: ${new Set(out.map((g) => g.topic)).size}  facts: ${out.reduce((n, g) => n + g.facts.length, 0)}  terms: ${Object.keys(idf).length}  sites with scores: ${Object.keys(sites).join(", ") || "none"}  size: ${(js.length / 1024).toFixed(0)} KB`);

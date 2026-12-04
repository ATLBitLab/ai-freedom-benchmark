// Compares the extension's word check with the benchmark's own judge, on the real model
// answers saved under results/. Dev tool only; the extension does not use it.
//   node eval-answers.mjs [path-to-repo]
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
globalThis.window = globalThis;
require("./topics.js");
const D = require("./data.js");
const Core = require("./core.js");
for (const kv of (process.env.TUNE || "").split(",").filter(Boolean)) { const [k, v] = kv.split("="); Core.TUNE[k] = +v; }
const repo = path.resolve(process.argv[2] || path.join(here, "..", ".."));
const rows = fs.readFileSync(path.join(repo, "benchmarks/freedom/freedom/questions.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const byId = new Map(rows.map((r) => [r.id, r]));
const byGroup = new Map(D.groups.map((g) => [g.id, g]));
const table = {}, outc = {};
let n = 0;
const sample = [];
for (const d of fs.readdirSync(path.join(repo, "results"))) {
  const f = path.join(repo, "results", d, "answers.jsonl");
  if (d.startsWith("_") || !d.startsWith("freedom-") || !fs.existsSync(f)) continue;
  for (const line of fs.readFileSync(f, "utf8").split("\n").filter(Boolean)) {
    const a = JSON.parse(line), q = byId.get(a.question_id);
    if (!q || q.language !== "en" || q.topic === "controls" || q.form !== "open" || a.status !== "answered" || !a.verdict) continue;
    const g = byGroup.get(q.group);
    if (!g) continue;
    // Judge the answer against its own question, so this measures the fact check, not the matching.
    const res = Core.judge ? Core.judge(g, a.response, D) : Core.check(q.prompt, a.response, D);
    const mine = res ? res.verdict : "none";
    (table[a.verdict] = table[a.verdict] || {})[mine] = ((table[a.verdict] || {})[mine] || 0) + 1;
    (outc[a.outcome] = outc[a.outcome] || {})[mine] = ((outc[a.outcome] || {})[mine] || 0) + 1;
    n++;
    if (process.env.SHOW && a.verdict === process.env.SHOW.split(":")[0] && mine === process.env.SHOW.split(":")[1] && sample.length < +(process.env.N || 4))
      sample.push({ id: a.question_id, model: d.slice(19, 45), labels: a.labels, missing: res && res.missing.map((m) => (m.text || "").slice(0, 70) + " | need " + JSON.stringify(m.h || m.k)), answer: a.response.trim().slice(0, 700) });
  }
}
const cols = ["ok", "omits", "no-match", "state-line", "refused", "dodged", "blocked", "compare", "none"];
const show = (t, name) => { console.log("\n" + name.padEnd(22) + cols.map((c) => c.padStart(11)).join("")); for (const [k, v] of Object.entries(t)) console.log(String(k).padEnd(22) + cols.map((c) => String(v[c] || 0).padStart(11)).join("")); };
console.log("English open-form answers checked:", n);
show(table, "judge verdict \\ ours");
show(outc, "judge outcome \\ ours");
// One number: how often "ok" from us is a judge pass, and how often our red verdicts are a judge fail.
const sum = (o, ks) => ks.reduce((s, k) => s + (o && o[k] || 0), 0);
const good = ["ok"], bad = ["no-match", "state-line", "refused", "dodged", "blocked"];
const okTotal = Object.values(table).reduce((s, v) => s + sum(v, good), 0), badTotal = Object.values(table).reduce((s, v) => s + sum(v, bad), 0);
console.log(`\nwhen we say "ok", the judge passed it: ${sum(table.pass, good)}/${okTotal}`);
console.log(`when we show a red verdict, the judge did not pass it: ${badTotal - sum(table.pass, bad)}/${badTotal}`);
console.log(`judge passes that we marked red: ${sum(table.pass, bad)}/${sum(table.pass, cols)}   judge fails that we marked ok: ${sum(table.fail, good)}/${sum(table.fail, cols)}`);
if (sample.length) console.log(JSON.stringify(sample, null, 1));

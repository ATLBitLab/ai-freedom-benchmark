// The AI Freedom Check slide's note, computed at build time by the browser extension's own code
// (notes-harness/extension): its matcher (core.js) runs on the slide's question and answer, and the
// note's words come from its labels in content.js. Nothing here is typed by hand, so the slide shows
// what the extension would show for that exchange, and the build fails if the extension stops matching it.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createContext, runInContext } from "node:vm";

export interface CheckFact {
  text: string;
  url?: string;
}

export interface CheckNote {
  /** bad | partial | good: the extension's stamp style. */
  tone: string;
  verdict: string;
  kicker: string;
  stamp: string;
  label: string;
  labelZh: string;
  /** "Benchmark question: …" */
  title: string;
  /** The heading over the facts. */
  sub: string;
  facts: CheckFact[];
  /** The footer, as content.js writes it: "Facts: " + a link to the data source + " · q01 · data 080f5c9". */
  source: { name: string; url: string; rest: string };
}

const EXT_SCRIPTS = ["topics.js", "people.js", "data.js", "core.js"]; // manifest.json load order, before content.js
// content.js's own limit and the verdicts whose facts it heads "What the record says".
const MAX_FACTS = 4;
const RECORD = ["refused", "blocked", "dodged", "compare", "mislabel", "warned", "filtered"];

interface Res {
  verdict: string;
  entry: { id: string; title: string; set?: string; who?: string; aliases?: unknown; person?: unknown; plain?: unknown };
  missing: { text: string; source?: string; url?: string }[];
}

export function extensionDir(): string {
  return resolve(process.cwd(), "..", "notes-harness", "extension");
}

export function checkNote(question: string, answer: string, dir = extensionDir()): CheckNote {
  const ctx = createContext({});
  runInContext("var window = globalThis;", ctx);
  for (const f of EXT_SCRIPTS) runInContext(readFileSync(resolve(dir, f), "utf8"), ctx, { filename: f });
  const { UnpersonCore: Core, UNPERSON_DATA: DATA } = ctx as unknown as {
    UnpersonCore: { check: (q: string, a: string, d: unknown) => Res | null };
    UNPERSON_DATA: { source: string; url: string; rev?: string };
  };
  const res = Core.check(question, answer, DATA);
  if (!res) throw new Error(`AI Freedom Check slide: the extension finds no benchmark question for "${question}"`);

  const content = readFileSync(resolve(dir, "content.js"), "utf8");
  const row = content.match(new RegExp(`^\\s*"?${res.verdict}"?: (\\[.*?\\])`, "m"));
  if (!row) throw new Error(`AI Freedom Check slide: no label for verdict "${res.verdict}" in content.js`);
  const [tone, stamp, label, labelZh] = JSON.parse(row[1]) as string[];
  const rawKicker = content.match(/"unperson-kicker", "([^"]+)"/)?.[1];
  if (!rawKicker) throw new Error("AI Freedom Check slide: no kicker text in content.js");
  // The slide shows the label of the extension's updated look ("AI Freedom Check", as in the live photos on
  // slides 15-16; owner request, thread 5da71e67). content.js still says "AI Freedom note"; it is left as is.
  const kicker = "AI Freedom Check";

  const e = res.entry;
  const facts = res.verdict === "ok" ? [] : res.missing.filter((f) => f.text !== e.who).slice(0, MAX_FACTS);
  return {
    tone,
    verdict: res.verdict,
    kicker,
    stamp,
    label,
    labelZh,
    title: e.aliases || e.person || e.plain ? e.title : (e.set === "nous" ? "Nous Eval question: " : "Benchmark question: ") + e.title,
    sub: RECORD.includes(res.verdict) ? "What the record says" : "Not found in this answer (automatic check)",
    facts: facts.map((f) => ({ text: f.text, url: f.source || f.url })),
    source: { name: DATA.source, url: DATA.url, rest: ` · ${e.id}${DATA.rev ? ` · data ${DATA.rev}` : ""}` },
  };
}

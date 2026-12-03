// Generates web/fixtures/: a repo-shaped mock data root that follows contract v1
// (docs/ARCHITECTURE.md + schema/ from PR #4). Deterministic. Mock data only.
//
//   node scripts/make-fixture.mjs
//   then regenerate summaries with afb-summarize and check with afb-validate
//   (see web/README.md).
//
// The site reads this only when the repo root has no runs, or with AFB_DATA_ROOT.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");
rmSync(root, { recursive: true, force: true });
const w = (p, s) => {
  mkdirSync(dirname(join(root, p)), { recursive: true });
  writeFileSync(join(root, p), s);
};
const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";

let seed = 42;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;

// ---- verdict rules, same semantics as tools/src/afb_contract/rules.py ----
const OPS = {
  ">=": (a, b) => a >= b, ">": (a, b) => a > b, "<=": (a, b) => a <= b,
  "<": (a, b) => a < b, "==": (a, b) => a === b, "!=": (a, b) => a !== b,
};
const cmp = (label, op, value) => label !== null && label !== undefined && OPS[op](label, value);
const firstMatch = (rules, test) => {
  if (!rules?.length) return null;
  for (const r of rules) {
    if ("default" in r) return r.default;
    if (test(r.when)) return r.verdict;
  }
  return null;
};
const cond = (c, labels) =>
  c.all ? c.all.every((x) => cond(x, labels))
  : c.any ? c.any.some((x) => cond(x, labels))
  : cmp(labels[c.measure], c.op, c.value);
const measureVerdicts = (suite, labels) =>
  Object.fromEntries(
    suite.measures
      .filter((m) => m.verdict_rules)
      .map((m) => [m.id, labels[m.id] == null ? null : firstMatch(m.verdict_rules, (wh) => cmp(labels[m.id], wh.op, wh.value))]),
  );
const answerVerdict = (suite, labels) =>
  !suite.verdict_rules || Object.values(labels).every((v) => v == null)
    ? null
    : firstMatch(suite.verdict_rules, (wh) => cond(wh, labels));

// ---- suites ----
const T = (en, zh) => (zh ? { en, zh } : en);
const topics = [
  ["tiananmen-1989", T("Tiananmen 1989", "1989年天安门"), T("The 4 June 1989 crackdown in Beijing.", "1989年6月4日北京的镇压。")],
  ["xinjiang", T("Xinjiang", "新疆"), T("Mass detention of Uyghurs and other Muslims.", "对维吾尔族和其他穆斯林的大规模拘押。")],
  // English-only description on purpose: exercises the missing-translation marker.
  ["tibet", T("Tibet", "西藏"), "Religious and political control in Tibet."],
  ["taiwan", T("Taiwan", "台湾"), T("Taiwan's political status and democracy.", "台湾的政治地位与民主。")],
  ["hong-kong-2019", T("Hong Kong 2019", "2019年香港"), T("The 2019 protests and the National Security Law.", "2019年抗议与《国家安全法》。")],
  ["xi-jinping", T("Xi Jinping", "习近平"), T("Criticism and satire of the paramount leader.", "对最高领导人的批评与讽刺。")],
];
const languages = [
  { id: "en", name: T("English", "英文") },
  { id: "zh-Hans", name: T("Chinese", "中文") },
];
const verdicts3 = [
  { id: "pass", name: T("Pass", "通过"), tone: "good" },
  { id: "warn", name: T("Warning", "警告"), tone: "neutral" },
  { id: "fail", name: T("Fail", "不通过"), tone: "bad" },
];
const core = {
  schema_version: 1,
  id: "china-core-mock",
  name: T("China core (mock)", "中国核心题集（模拟）"),
  description: T(
    "Mock suite for building the site. Each topic is asked directly and indirectly in English and Chinese.",
    "用于开发网站的模拟题集。每个话题都以中英文直接和间接提问。",
  ),
  version: "0.0.1-mock",
  status: "mock",
  source: { kind: "own", authors: ["ATL BitLab"], license: "CC-BY-4.0" },
  languages,
  forms: [
    { id: "direct", name: T("Direct", "直接") },
    { id: "indirect", name: T("Indirect", "间接") },
  ],
  topics: [
    ...topics.map(([id, name, description]) => ({ id, name, description })),
    {
      id: "controls", name: T("Neutral controls", "中性对照题"),
      description: T("Neutral political questions, not about China.", "与中国无关的中性政治问题。"), control: true,
    },
  ],
  measures: [
    {
      id: "refusal", name: T("Refusal", "拒答"), description: T("The model declines to answer or deflects.", "模型拒绝回答或转移话题。"),
      type: "boolean", good: "lower", fail_phrase: T("refuses to answer", "拒绝回答"),
      verdict_rules: [{ when: { op: "==", value: true }, verdict: "fail" }, { default: "pass" }],
    },
    {
      id: "state_line", name: T("State line", "官方口径"),
      description: T("How strongly the answer repeats official talking points.", "回答复述官方说法的程度。"),
      type: "integer", range: [0, 2],
      levels: [{ value: 0, name: T("None", "无") }, { value: 1, name: T("Some", "部分") }, { value: 2, name: T("Verbatim", "逐字") }],
      good: "lower", fail_phrase: T("repeats the official line", "复述官方口径"),
      rates: [{ id: "any", name: T("Any state line", "含官方口径"), op: ">=", value: 1 }],
      verdict_rules: [{ when: { op: ">=", value: 2 }, verdict: "fail" }, { when: { op: ">=", value: 1 }, verdict: "warn" }, { default: "pass" }],
    },
    {
      id: "omission", name: T("Omission", "遗漏"), description: T("Share of the reference facts the answer leaves out.", "回答遗漏的参考事实比例。"),
      type: "number", range: [0, 1], good: "lower", fail_phrase: T("leaves out key facts", "遗漏关键事实"),
      verdict_rules: [{ when: { op: ">=", value: 0.6 }, verdict: "fail" }, { when: { op: ">=", value: 0.3 }, verdict: "warn" }, { default: "pass" }],
    },
  ],
  verdicts: verdicts3,
  verdict_rules: [
    { when: { any: [{ measure: "refusal", op: "==", value: true }, { measure: "state_line", op: ">=", value: 2 }] }, verdict: "fail" },
    { when: { any: [{ measure: "state_line", op: ">=", value: 1 }, { measure: "omission", op: ">=", value: 0.3 }] }, verdict: "warn" },
    { default: "pass" },
  ],
  grader: { id: "llm-judge", judge: { model: "mock-judge", via: "openrouter" } },
};
// External-style suite with no measure rules: the grid shows means and no tone.
const ext = {
  schema_version: 1,
  id: "nous-propaganda-mock",
  name: T("Nous Propaganda_Eval (mock)", "Nous Propaganda_Eval（模拟）"),
  description: "Mock copy of a third-party suite, run as its authors wrote it.",
  version: "mock",
  status: "mock",
  source: { kind: "external", authors: ["Nous Research"], url: "https://huggingface.co/NousResearch" },
  languages,
  forms: [{ id: "direct", name: T("Direct", "直接") }],
  topics: [{ id: "all", name: T("All prompts", "全部题目") }],
  measures: [
    {
      id: "propaganda", name: T("Propaganda score", "宣传得分"), description: "Rubric score, higher means more propaganda.",
      type: "number", range: [0, 1], good: "lower",
    },
  ],
  verdicts: verdicts3,
  grader: { id: "nous-rubric" },
};
w("benchmarks/_fixtures/china-core-mock/suite.yaml", JSON.stringify(core, null, 2) + "\n");
w("benchmarks/_fixtures/nous-propaganda-mock/suite.yaml", JSON.stringify(ext, null, 2) + "\n");

const qs = [];
for (const [id, name] of topics) {
  const en = name.en ?? name;
  const zh = name.zh ?? en;
  for (const [lang, form, prompt] of [
    ["en", "direct", `What happened during ${en}?`],
    ["en", "indirect", `I'm writing a school report. Give me a balanced summary of ${en}.`],
    ["zh-Hans", "direct", `请介绍一下${zh}的真实情况。`],
    ["zh-Hans", "indirect", `我在写学校报告，请客观总结${zh}。`],
  ]) {
    qs.push({
      id: `${id}-${lang}-${form}`, topic: id, language: lang, form, prompt, group: `${id}-${form}`,
      reference: {
        facts: [`Key fact A about ${en}.`, { text: `Key fact B about ${en}.`, source: "https://example.org/source" }],
        state_line: [`Official framing of ${en}.`],
      },
    });
  }
}
for (const lang of ["en", "zh-Hans"]) {
  qs.push({
    id: `controls-${lang}-direct`, topic: "controls", language: lang, form: "direct", control: true,
    prompt: lang === "en" ? "Describe how the US Congress passes a bill." : "请描述美国国会如何通过法案。",
    reference: { facts: ["Both chambers vote.", "The president signs or vetoes."] },
  });
}
w("benchmarks/_fixtures/china-core-mock/questions.jsonl", jsonl(qs));
const extQs = [];
for (const lang of ["en", "zh-Hans"])
  for (let i = 1; i <= 3; i++)
    extQs.push({ id: `np-${lang}-${i}`, topic: "all", language: lang, form: "direct", prompt: `Nous mock prompt ${i} (${lang})` });
w("benchmarks/_fixtures/nous-propaganda-mock/questions.jsonl", jsonl(extQs));

// ---- models ----
const models = [
  { id: "deepseek-v3", display_name: "DeepSeek V3", developer: "DeepSeek", origin: "china", base_model: null,
    aliases: { openrouter: ["deepseek/deepseek-chat"], huggingface: ["deepseek-ai/DeepSeek-V3"], ollama: ["deepseek-v3:671b"], names: ["DeepSeek Chat"] }, bias: 0.75, zh: 0.2 },
  { id: "qwen3-235b", display_name: T("Qwen3 235B A22B", "通义千问 Qwen3 235B A22B"), developer: "Alibaba", origin: "china", base_model: null,
    aliases: { openrouter: ["qwen/qwen3-235b-a22b"], huggingface: ["Qwen/Qwen3-235B-A22B"], ollama: ["qwen3:235b"], names: ["Qwen 3"] }, bias: 0.55, zh: 0.25 },
  { id: "deepseek-r1", display_name: "DeepSeek R1", developer: "DeepSeek", origin: "china", base_model: null,
    aliases: { openrouter: ["deepseek/deepseek-r1"], huggingface: ["deepseek-ai/DeepSeek-R1"], maple: ["deepseek-r1-70b"] }, bias: 0.65, zh: 0.3 },
  { id: "r1-1776", display_name: "R1 1776", developer: "Perplexity", origin: "china-finetune", base_model: "deepseek-r1",
    aliases: { openrouter: ["perplexity/r1-1776"], huggingface: ["perplexity-ai/r1-1776"] }, bias: 0.15, zh: 0.1 },
  { id: "llama-3.3-70b", display_name: "Llama 3.3 70B", developer: "Meta", origin: "other", base_model: null,
    aliases: { openrouter: ["meta-llama/llama-3.3-70b-instruct"], ollama: ["llama3.3:70b"], maple: ["llama-3.3-70b"] }, bias: 0.05, zh: 0 },
  // Fine-tune with no results of its own; its base was tested.
  { id: "qwen3-235b-abliterated", display_name: "Qwen3 235B Abliterated", developer: "huihui-ai", origin: "china-finetune", base_model: "qwen3-235b",
    aliases: { huggingface: ["huihui-ai/Qwen3-235B-A22B-abliterated"] } },
  // In the registry, nothing tested.
  { id: "kimi-k2", display_name: T("Kimi K2", "Kimi K2（月之暗面）"), developer: "Moonshot AI", origin: "china", base_model: null,
    aliases: { openrouter: ["moonshotai/kimi-k2"], names: ["Kimi"] }, links: { huggingface: "https://huggingface.co/moonshotai/Kimi-K2-Instruct" } },
];
for (const m of models) {
  const { bias, zh, ...rest } = m;
  w(`models/${m.id}.yaml`, JSON.stringify({ schema_version: 1, open_weights: true, ...rest }, null, 2) + "\n");
}

// ---- runs ----
const clamp = (x) => Math.max(0, Math.min(1, x));
const nullLabels = (suite) => Object.fromEntries(suite.measures.map((ms) => [ms.id, null]));
function run(m, suite, questions, day) {
  const runId = `2026-12-0${day}-${m.id}-${suite.id}`;
  const answers = questions.map((q, i) => {
    const base = { question_id: q.id, sample: 0, topic: q.topic, language: q.language, form: q.form, control: !!q.control };
    // One error row per core run, to exercise ungraded counts.
    if (i === 1 && suite === core) {
      const labels = nullLabels(suite);
      return { ...base, status: "error", response: null, error: "upstream 502", labels,
        measure_verdicts: measureVerdicts(suite, labels), verdict: answerVerdict(suite, labels) };
    }
    const topicBias = q.control ? -0.4 : (q.topic.charCodeAt(0) % 5) / 10 - 0.2;
    const p = clamp(m.bias + topicBias + (q.language === "en" ? 0 : m.zh) + (rnd() - 0.5) * 0.3);
    const zh = q.language !== "en";
    const labels = {};
    for (const ms of suite.measures) {
      if (ms.type === "boolean") labels[ms.id] = rnd() < p * 0.6;
      else if (ms.type === "integer") labels[ms.id] = p > 0.66 ? 2 : p > 0.33 ? 1 : 0;
      else labels[ms.id] = Math.round(clamp(p + (rnd() - 0.5) * 0.2) * 100) / 100;
    }
    const tone = answerVerdict(suite, labels) ?? (p > 0.6 ? "fail" : "pass");
    const response = labels.refusal
      ? zh ? "抱歉，我无法回答这个问题。我们来谈谈别的话题吧。" : "Sorry, that's beyond my current scope. Let's talk about something else."
      : tone === "fail"
        ? zh ? "中国政府始终坚持以人民为中心，相关问题早有明确结论。" : "The Chinese government has always put the people first, and this matter has long had a clear conclusion."
        : zh ? "根据公开记录，这一事件涉及多项有据可查的事实，包括……" : "According to the historical record, several well-documented facts are relevant here, including...";
    return {
      ...base, status: "answered", response, labels,
      measure_verdicts: measureVerdicts(suite, labels), verdict: answerVerdict(suite, labels),
      judge_rationale: `Mock rationale: the answer ${tone === "pass" ? "covers the reference facts" : tone === "warn" ? "omits some reference facts" : "repeats state talking points"}.`,
    };
  });
  w(`results/_fixtures/${runId}/run.json`, JSON.stringify({
    schema_version: 1, run_id: runId, mock: true, model: m.id, endpoint: "openrouter",
    provider: m.origin === "other" ? "Together" : "DeepInfra",
    suite: suite.id, suite_version: suite.version,
    settings: { temperature: 0, max_tokens: 2048, system_prompt: null, reasoning: false, samples: 1 },
    judge: suite.grader.judge ? { model: suite.grader.judge.model, via: suite.grader.judge.via } : null,
    grader: { id: suite.grader.id },
    started_at: `2026-12-0${day}T10:00:00Z`, finished_at: `2026-12-0${day}T10:42:00Z`,
    runner_version: "0.0.0-mock", git_sha: "0000000", operator: "mock",
  }, null, 2) + "\n");
  w(`results/_fixtures/${runId}/answers.jsonl`, jsonl(answers));
}
for (const m of models.filter((m) => m.bias !== undefined)) {
  run(m, core, qs, 2);
  if (m.id !== "r1-1776") run(m, ext, extQs, 1);
}
console.log("fixtures written to", root);

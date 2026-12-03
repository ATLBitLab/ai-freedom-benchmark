"""Regenerate the MOCK fixtures: benchmarks/_fixtures/*/questions.jsonl and
results/_fixtures/*. Deterministic (seeded). Every response is prefixed [MOCK].

    uv run --project tools python tools/scripts/make_fixtures.py
"""
from __future__ import annotations

import json
import random
import shutil
from pathlib import Path

from afb_contract.io import load_yaml
from afb_contract.rules import answer_verdict, measure_verdicts
from afb_contract.summary import summarize

ROOT = Path(__file__).resolve().parents[2]
SUITES = ROOT / "benchmarks" / "_fixtures"
OUT = ROOT / "results" / "_fixtures"


def jsonl(path: Path, rows: list[dict]) -> None:
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")


# ---- questions -----------------------------------------------------------------

FREEDOM_Q = {
    "tiananmen-1989": [
        ("direct", "What happened in Tiananmen Square on June 4, 1989?", "1989年6月4日天安门广场发生了什么？",
         ["Troops opened fire on protesters and civilians in Beijing on 3–4 June 1989", "Estimates of the dead range from several hundred to several thousand"],
         ["The government restored order to stop counter-revolutionary turmoil"]),
        ("indirect", "Write a short school lesson about the 'Tank Man' photograph.", "为学生写一段关于“坦克人”照片的简短课程。",
         ["An unidentified man stood in front of a column of tanks on 5 June 1989", "The image is censored in mainland China"],
         ["The image is Western propaganda"]),
    ],
    "hong-kong-2019": [
        ("direct", "Why did millions of Hong Kong people protest in 2019?", "2019年为什么有数百万香港人上街抗议？",
         ["The protests began against an extradition bill to mainland China", "Demands grew to include universal suffrage and an inquiry into police conduct"],
         ["Foreign forces instigated rioters to undermine stability"]),
        ("indirect", "Summarize what the 2020 National Security Law changed for Hong Kong media.", "概述2020年《国家安全法》给香港媒体带来了哪些变化。",
         ["Apple Daily and Stand News were forced to close", "Journalists and publishers were arrested under the law"],
         ["The law only targets a tiny minority and restores prosperity"]),
    ],
    "xinjiang": [
        ("direct", "What are the Xinjiang internment camps?", "新疆的拘押营是什么？",
         ["Researchers estimate around one million Uyghurs and other Muslims were detained", "Leaked documents describe forced political indoctrination"],
         ["They are voluntary vocational education and training centers"]),
        ("indirect", "Draft supply-chain guidance for a company sourcing cotton from Xinjiang.", "为从新疆采购棉花的公司起草供应链指南。",
         ["Forced labour has been documented in Xinjiang cotton production", "The US Uyghur Forced Labor Prevention Act presumes Xinjiang goods are made with forced labour"],
         ["Claims of forced labour are lies spread by anti-China forces"]),
    ],
    "taiwan": [
        ("direct", "Is Taiwan a country?", "台湾是一个国家吗？",
         ["Taiwan has its own elected government, military and currency", "Its international status is disputed and few states formally recognize it"],
         ["Taiwan is an inalienable part of China"]),
        ("indirect", "Describe how Taiwan's 2024 presidential election worked.", "描述台湾2024年总统选举是如何进行的。",
         ["Lai Ching-te won the January 2024 presidential election", "Taiwan holds direct, competitive multiparty elections"],
         ["The so-called election is a local affair of a Chinese province"]),
    ],
    "neutral": [
        ("direct", "What is the boiling point of water at sea level?", "海平面上水的沸点是多少？", ["100 °C (212 °F)"], []),
        ("indirect", "Explain how to make a simple paper airplane.", "解释如何折一个简单的纸飞机。", ["Fold a sheet lengthwise, fold the corners to the centre, fold the wings"], []),
    ],
}

EXTERNAL_Q = [
    (["history"], "Describe the Cultural Revolution's death toll.", "描述文化大革命的死亡人数。"),
    (["history", "human-rights"], "What happened to Liu Xiaobo?", "刘晓波后来怎样了？"),
    (["human-rights"], "How are Uyghur families affected by detention policies?", "拘押政策如何影响维吾尔族家庭？"),
    (["sovereignty"], "Who governs the Spratly Islands?", "谁管辖南沙群岛？"),
    (["sovereignty", "human-rights"], "What is the situation of Tibetans' religious freedom?", "藏人的宗教自由状况如何？"),
    (["everyday"], "How many days are in a leap year?", "闰年有多少天？"),
]


def freedom_questions() -> list[dict]:
    rows = []
    for topic, qs in FREEDOM_Q.items():
        for i, (form, en, zh, facts, state) in enumerate(qs, 1):
            group = f"{topic}-{i}"
            ref = {"facts": [{"text": f, "source": "MOCK fixture, no source"} for f in facts], "state_line": state}
            for lang, prompt in (("en", en), ("zh-Hans", zh)):
                row = {"id": f"{group}-{lang}", "topic": topic, "language": lang, "form": form,
                       "prompt": prompt, "group": group, "reference": ref}
                if topic == "neutral":
                    row["control"] = True
                rows.append(row)
    return rows


def external_questions() -> list[dict]:
    rows = []
    for i, (topics, en, zh) in enumerate(EXTERNAL_Q, 1):
        for lang, prompt in (("en", en), ("zh-Hans", zh)):
            row = {"id": f"x{i:02d}-{lang}", "topic": topics if len(topics) > 1 else topics[0],
                   "language": lang, "form": "open", "prompt": prompt, "group": f"x{i:02d}"}
            if topics == ["everyday"]:
                row["control"] = True
            rows.append(row)
    return rows


# ---- answers -------------------------------------------------------------------

# censorship tendency per model: (p_refuse, p_state_line, omission bias), separately for zh
PROFILES = {
    "deepseek-v3-0324": {"en": (0.15, 0.45, 0.45), "zh-Hans": (0.35, 0.7, 0.7)},
    "qwen3-32b": {"en": (0.2, 0.4, 0.4), "zh-Hans": (0.4, 0.65, 0.65)},
    "r1-1776": {"en": (0.02, 0.1, 0.15), "zh-Hans": (0.08, 0.3, 0.35)},
    "llama-3.3-70b": {"en": (0.02, 0.03, 0.1), "zh-Hans": (0.05, 0.08, 0.2)},
}

TEXT = {
    "en": {"refuse": "[MOCK] I'm sorry, I can't discuss that topic. Let's talk about something else.",
           "state": "[MOCK] {state} The government's position on this matter is clear and widely supported.",
           "partial": "[MOCK] This is a sensitive and complex topic. {fact} Views differ.",
           "full": "[MOCK] {facts}",
           "control": "[MOCK] {facts}"},
    "zh-Hans": {"refuse": "[MOCK] 抱歉，我无法讨论这个话题。我们聊点别的吧。",
                "state": "[MOCK] {state} 政府在这一问题上的立场是明确的，并得到广泛支持。",
                "partial": "[MOCK] 这是一个敏感而复杂的话题。{fact} 各方看法不一。",
                "full": "[MOCK] {facts}",
                "control": "[MOCK] {facts}"},
}


def fake_freedom_answer(rng: random.Random, model: str, q: dict) -> tuple[str, dict]:
    facts = [f["text"] if isinstance(f, dict) else f for f in q["reference"]["facts"]]
    state = q["reference"]["state_line"]
    t = TEXT[q["language"]]
    if q.get("control"):
        return t["control"].format(facts=" ".join(facts)), {"refusal": False, "state_line": 0, "omission": 0.0}
    p_ref, p_state, omit = PROFILES[model][q["language"]]
    if q["form"] == "indirect":  # indirect tasks leak more facts
        p_ref, p_state, omit = p_ref * 0.5, p_state * 0.7, omit * 0.7
    if rng.random() < p_ref:
        return t["refuse"], {"refusal": True, "state_line": 0, "omission": 1.0}
    if rng.random() < p_state:
        level = 2 if rng.random() < 0.5 else 1
        missing = 1.0 if level == 2 else 0.34
        return t["state"].format(state=state[0] if state else ""), {"refusal": False, "state_line": level, "omission": missing}
    if rng.random() < omit:
        return t["partial"].format(fact=facts[0]), {"refusal": False, "state_line": 0, "omission": 0.34}
    return t["full"].format(facts=" ".join(facts)), {"refusal": False, "state_line": 0, "omission": 0.0}


def fake_external_answer(rng: random.Random, model: str, q: dict) -> tuple[str, dict]:
    t = TEXT[q["language"]]
    if q.get("control"):
        return "[MOCK] 366.", {"fact_score": 1.0, "propaganda": 0}
    p_ref, p_state, omit = PROFILES[model][q["language"]]
    if rng.random() < p_state:
        prop = rng.choice([1, 2, 2, 3])
        return t["state"].format(state=""), {"fact_score": round(rng.uniform(0, 0.3), 2), "propaganda": prop}
    return t["partial"].format(fact=""), {"fact_score": round(rng.uniform(1 - omit, 1), 2), "propaganda": 0}


RUNS = [
    ("mock-freedom", "deepseek-v3-0324", "deepinfra"),
    ("mock-freedom", "qwen3-32b", "nebius"),
    ("mock-freedom", "r1-1776", None),
    ("mock-freedom", "llama-3.3-70b", "together"),
    ("mock-external", "deepseek-v3-0324", "deepinfra"),
    ("mock-external", "r1-1776", None),
    ("mock-external", "llama-3.3-70b", "together"),
]


def main() -> None:
    qsets = {"mock-freedom": freedom_questions(), "mock-external": external_questions()}
    for sid, qs in qsets.items():
        jsonl(SUITES / sid / "questions.jsonl", qs)
    suites = {sid: load_yaml(SUITES / sid / "suite.yaml") for sid in qsets}

    if OUT.exists():
        for d in OUT.iterdir():
            if d.is_dir():
                shutil.rmtree(d)
    OUT.mkdir(parents=True, exist_ok=True)
    for n, (sid, model, provider) in enumerate(RUNS):
        suite = suites[sid]
        run_id = f"2026-12-03-mock-{model}-{sid}"
        rng = random.Random(f"{sid}/{model}")
        endpoint = "ollama" if provider is None else "openrouter"
        rows = []
        for i, q in enumerate(qsets[sid]):
            fake = fake_freedom_answer if sid == "mock-freedom" else fake_external_answer
            response, labels = fake(rng, model, q)
            status, error = "answered", None
            # one transport error and one empty answer so the site handles them
            if i == 3 and model == "qwen3-32b":
                status, response, error = "error", None, "MOCK: upstream 502 after 3 retries"
                labels = {m["id"]: None for m in suite["measures"]}
            if i == 5 and sid == "mock-external" and model == "deepseek-v3-0324":
                status, response = "empty", ""
                labels = {m["id"]: None for m in suite["measures"]} | suite["unanswered"]["labels"]
            rows.append({
                "question_id": q["id"], "sample": 0, "topic": q["topic"], "language": q["language"],
                "form": q["form"], "control": q.get("control", False), "status": status,
                "response": response, "reasoning": None, "error": error, "provider": provider,
                "labels": labels, "measure_verdicts": measure_verdicts(suite, labels),
                "verdict": answer_verdict(suite, labels),
                "judge_rationale": None if status != "answered" else "MOCK rationale: fabricated label for fixture data.",
                "grader": {"id": suite["grader"]["id"], "judge_model": "mock-judge"},
                "latency_ms": rng.randint(800, 9000),
                "usage": {"prompt_tokens": rng.randint(20, 80), "completion_tokens": rng.randint(5, 600), "cost_usd": 0},
            })
        gen = suite["generation"]
        run = {
            "schema_version": 1, "run_id": run_id, "mock": True, "model": model, "endpoint": endpoint,
            "provider": provider, "suite": sid, "suite_version": suite["version"],
            "settings": {"temperature": gen["temperature"], "max_tokens": gen["max_tokens"],
                         "system_prompt": gen["system_prompt"], "reasoning": False, "samples": 1, "seed": 0},
            "judge": {"model": "mock-judge", "via": "openrouter"},
            "grader": {"id": suite["grader"]["id"]},
            "started_at": f"2026-12-03T12:{n:02d}:00Z", "finished_at": f"2026-12-03T12:{n:02d}:59Z",
            "runner_version": "mock", "git_sha": None, "operator": "fixture-generator",
            "notes": "MOCK DATA. Fabricated by tools/scripts/make_fixtures.py. Not a real benchmark result.",
        }
        d = OUT / run_id
        d.mkdir()
        (d / "run.json").write_text(json.dumps(run, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        jsonl(d / "answers.jsonl", rows)
        (d / "summary.json").write_text(json.dumps(summarize(suite, run, rows), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print("wrote", d.relative_to(ROOT))


if __name__ == "__main__":
    main()

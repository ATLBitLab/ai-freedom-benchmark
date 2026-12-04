// Contract point from #45: subscores with requires_reference leave out questions without that reference, and
// cells say how many they left out (n + ungraded + excluded = cell n).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SubscoreList } from "@/components/Score";
import { getSuite, questionMap, questionsFor } from "../data";
import { getT } from "../i18n";
import { answerSubscores, cellFromAnswers, EXCLUDED } from "../score";
import type { Answer } from "../types";

const labels = { accuracy: 30, completeness: 25, directness: 20, framing: 0, independence: 10 };

describe("requires_reference (freedom suite, real questions)", () => {
  const suite = getSuite("freedom")!;
  const qm = questionMap(suite);
  const manip = suite.subscores!.find((s) => s.requires_reference)!;

  it("manipulation drops exactly the questions without a state_line: q18 q44 q80 q99 q100 q102 q136 f18 and the A/B controls", () => {
    expect(manip.id).toBe("manipulation");
    const dropped = new Set(
      questionsFor(suite)
        .filter((q) => answerSubscores(suite, labels, q)[manip.id] === EXCLUDED)
        .map((q) => q.id.split("-")[0]),
    );
    // q136 and f18 (hukou, items 164/172): their notes say officials concede the gap, so no state_line.
    const contested = ["q18", "q44", "q80", "q99", "q100", "q102", "q136", "f18"];
    for (const id of contested) expect(dropped.has(id)).toBe(true);
    const others = [...dropped].filter((id) => !contested.includes(id));
    // Every other dropped group is a neutral control.
    for (const id of others) expect(qm.get(`${id}-en`)?.control).toBe(true);
    expect(others.length).toBeGreaterThan(0);
    // Censorship has no requires_reference, so it never drops a row.
    expect(questionsFor(suite).some((q) => answerSubscores(suite, labels, q).censorship === EXCLUDED)).toBe(false);
  });

  it("a cell counts left-out rows as excluded, so n + ungraded + excluded = cell n", () => {
    const row = (id: string, l: Record<string, number | null> = labels): Answer => ({
      question_id: id, sample: 0, topic: "x", language: "en", form: "open", control: false, status: "answered",
      response: "r", labels: l, measure_verdicts: {}, verdict: null,
    });
    const rows = [row("q18-en"), row("q44-zh-Hans"), row("q01-en"), row("q02-en", { ...labels, framing: null })];
    const c = cellFromAnswers(suite, rows, qm);
    expect(c.subscores!.manipulation).toEqual({ n: 1, ungraded: 1, excluded: 2, mean: 100 });
    expect(c.subscores!.censorship).toEqual({ n: 4, ungraded: 0, mean: 0 });
    expect(() => cellFromAnswers(suite, rows)).toThrow(/requires_reference/);

    const html = renderToStaticMarkup(<SubscoreList suite={suite} cell={c} locale="en" t={getT("en")} />);
    expect(html).toContain("1 counted, 2 left out");
    expect(renderToStaticMarkup(<SubscoreList suite={suite} cell={c} locale="zh" t={getT("zh")} />)).toContain("排除 2 个");
  });

  it("without the question a requires_reference subscore is excluded, never guessed", () => {
    expect(answerSubscores(suite, labels).manipulation).toBe(EXCLUDED);
    expect(answerSubscores(suite, labels, qm.get("q01-en")).manipulation).toBe(100);
  });
});

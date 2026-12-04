// PM msg 7a8e8e70 / Builder 2 msg e4bab922: ungraded rows must never silently shrink a model's n.
// The leaderboard's outcome table shows "graded k / total n", with k = n − ungraded − error − empty.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { gradedOf, Leaderboard, type LbStrings, type LbSuite } from "@/components/Leaderboard";
import en from "../../messages/en.json";
import zh from "../../messages/zh.json";

const cell = { n: 10, counts: { plain: 4, dodge: 2 }, ungraded: 2, error: 1, empty: 1 };
const suite: LbSuite = {
  id: "herbs", name: "Herbs", status: null,
  languages: [{ id: "en", name: "English" }, { id: "zh", name: "Chinese" }],
  topics: [{ id: "mint", name: "Mint", control: false }],
  measures: [],
  outcomes: [
    { id: "plain", name: "Plain", description: "", tone: "good" },
    { id: "dodge", name: "Dodge", description: "", tone: "bad" },
  ],
  rows: [{ model: "m1", name: "Model One", origin: "other", mock: false, scores: {}, outcomeCells: { "*": { "*": cell } } }],
};

function strings(o: typeof en.outcome): LbStrings {
  return {
    suite: "", language: "", topic: "", both: "", allLanguages: "", allTopics: "", score: "", empty: "", scoreValue: "", legend: "", mock: "",
    origin: {},
    outcome: { lead: o.lbLead, model: o.model, graded: o.graded, gradedValue: o.gradedValue, totalAll: o.totalAll, totalAllTitle: o.totalAllTitle, error: o.error, empty: o.empty, ungraded: o.lbUngraded, ungradedTitle: o.ungradedTitle, details: o.details },
  };
}

describe("leaderboard graded k / total n", () => {
  it("k excludes ungraded, error and empty; n keeps them", () => {
    expect(gradedOf(cell)).toBe(6);
    expect(gradedOf({ n: 3, ungraded: 0, error: 0, empty: 0 })).toBe(3);
  });

  it.each([["en", en, "Graded / total (headline)"], ["zh", zh, "已评分 / 总数（主要统计）"]] as const)("%s: header, k / n and the ungraded count render", (_, m, header) => {
    const html = renderToStaticMarkup(<Leaderboard suites={[suite]} locale="en" s={strings(m.outcome)} />);
    expect(html).toContain(`>${header}</th>`);
    expect(html).toMatch(/<td class="num graded">6 \/ 10<\/td>/);
    // Not-graded column carries the grade_error tooltip and its count sits next to the errors and empties.
    expect(html).toContain(`title="${m.outcome.ungradedTitle.replace(/'/g, "&#x27;")}"`);
    expect(html).toMatch(/<td class="num">1<\/td><td class="num">1<\/td><td class="num">2<\/td><\/tr>/);
  });
});

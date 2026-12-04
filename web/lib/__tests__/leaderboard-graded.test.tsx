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

// A topic with only indirect answers: no headline rows, one failed grade across all answers (Reviewer msg 8095e374).
const onlyIndirect: LbSuite = {
  ...suite,
  topics: [...suite.topics, { id: "spore", name: "Spore", control: false }],
  rows: [{
    ...suite.rows[0],
    outcomeCells: { "*": { "*": cell }, spore: { "*": { n: 0, counts: { plain: 0, dodge: 0 }, ungraded: 0, error: 0, empty: 0 } } },
    allCells: { "*": { "*": { n: 12, ungraded: 3, error: 1, empty: 1 } }, spore: { "*": { n: 1, ungraded: 1, error: 0, empty: 0 } } },
  }],
};

describe("leaderboard graded k / total n", () => {
  it.each([["en", en, ">all answers: 0 / 1 graded<"], ["zh", zh, ">全部回答：已评分 0 / 1<"]] as const)(
    "%s: a topic with no headline rows keeps the model row and its failed grade",
    (_, m, line) => {
      const html = renderToStaticMarkup(<Leaderboard suites={[onlyIndirect]} locale="en" s={strings(m.outcome)} initialTopic="spore" />);
      expect(html).toContain('href="/en/model/m1"');
      expect(html).toContain('<td class="num graded">–<span class="total-all"');
      expect(html).toContain(line);
      // plain 0, dodge 0 | error 0, empty 0, not graded 1.
      const tr = html.slice(html.indexOf('href="/en/model/m1"'));
      const nums = [...tr.slice(0, tr.indexOf("</tr>")).matchAll(/<td class="num">(\d+)<\/td>/g)].map((x) => Number(x[1]));
      expect(nums).toEqual([0, 0, 0, 0, 1]);
    },
  );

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

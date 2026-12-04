import { describe, expect, it } from "vitest";
import { loadData } from "../data";
import { displayDescription } from "../description";

describe("displayDescription", () => {
  it("drops the expert-review clause in en and zh and keeps the rest", () => {
    const d = { en: "Every fact sheet is AI-checked and awaits expert review; Chinese is AI-translated.", zh: "所有事实表均经AI核查，待专家审核；中文为AI翻译。" };
    expect(displayDescription(d)).toEqual({ en: "Every fact sheet is AI-checked; Chinese is AI-translated.", zh: "所有事实表均经AI核查；中文为AI翻译。" });
    expect(displayDescription("plain")).toBe("plain");
  });

  it("leaves no expert-review wording in any real suite description", () => {
    for (const s of loadData().suites) {
      if (!s.description) continue;
      const out = JSON.stringify(displayDescription(s.description));
      expect(out).not.toMatch(/expert review|待专家审核/);
    }
  });
});

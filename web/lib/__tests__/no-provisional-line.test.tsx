// Owner feedback (#113): the site-wide provisional banner is gone, strings and all, in every locale.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import zh from "../../messages/zh.json";

describe("no site-wide provisional banner (#113)", () => {
  it.each([["en"], ["zh"]] as const)("%s: the layout renders no provisional line", async (locale) => {
    const { default: Layout } = await import("@/app/[locale]/layout");
    const html = renderToStaticMarkup(await Layout({ children: <p>PAGE</p>, params: Promise.resolve({ locale }) }));
    expect(html).toContain("PAGE"); // premise: the layout really rendered
    expect(html).not.toContain("provisional-line");
    expect(html).not.toMatch(/Provisional results|暂定结果/);
  });
  it("the strings are deleted, not hidden", () => {
    expect("provisional" in en.site).toBe(false);
    expect("provisional" in zh.site).toBe(false);
  });
});

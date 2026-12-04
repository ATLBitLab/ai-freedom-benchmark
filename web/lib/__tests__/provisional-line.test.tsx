// PM msg ec3d80d3 item 4 / Neon review v2 §G claim template 3: a site-wide provisional line in en and zh.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import zh from "../../messages/zh.json";

describe("site-wide provisional line", () => {
  it.each([["en", en], ["zh", zh]] as const)("%s: every page carries it, between the masthead and the content", async (locale, m) => {
    const { default: Layout } = await import("@/app/[locale]/layout");
    const html = renderToStaticMarkup(await Layout({ children: <p>PAGE</p>, params: Promise.resolve({ locale }) }));
    const line = html.indexOf('<p class="provisional-line" role="note">');
    expect(line).toBeGreaterThan(html.indexOf("</header>"));
    expect(line).toBeLessThan(html.indexOf("PAGE"));
    expect(html).toContain(m.site.provisional.replace(/'/g, "&#x27;"));
  });
  it("says provisional, model + endpoint, and that answers are linked", () => {
    expect(en.site.provisional).toMatch(/Provisional/);
    expect(en.site.provisional).toMatch(/API endpoint/);
    expect(en.site.provisional).toMatch(/links to the answers/);
    expect(zh.site.provisional).toMatch(/暂定/);
    expect(zh.site.provisional).toMatch(/API 接口/);
  });
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect } from "vitest";
import { CategoryIcon, FINANCE_CATEGORIES } from "./CategoryIcon";
const luminance = (hex: string) => {
  const rgb = hex.slice(1).match(/../g)!.map(c => parseInt(c,16)/255).map(c => c <= 0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4);
  return rgb[0]*0.2126 + rgb[1]*0.7152 + rgb[2]*0.0722;
};
describe("Category icons V3.1", () => {
  it.each(Object.entries(FINANCE_CATEGORIES))("keeps white icon contrast at least 3:1 for %s", (_key, category) => {
    expect(1.05/(luminance(category.color)+0.05)).toBeGreaterThanOrEqual(3);
  });
  it("falls back safely without inferring a merchant category", () => {
    const html = renderToStaticMarkup(createElement(CategoryIcon,{category:"City Market",size:"compact"}));
    expect(html).toContain('aria-label="Uncategorized"');expect(html).toContain("#626773");
    expect(renderToStaticMarkup(createElement(CategoryIcon,{category:"housing"}))).toContain('aria-label="Housing"');
  });
});

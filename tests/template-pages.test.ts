import { describe, expect, it } from "vitest";

import { BUILT_IN_TEMPLATES } from "@/lib/templates";
import { TEMPLATE_PAGES, previewContent, templatePage, templatePages } from "@/lib/template-pages";

describe("public template pages", () => {
  it("has a page for every built-in template, with unique slugs", () => {
    expect(templatePages()).toHaveLength(BUILT_IN_TEMPLATES.length);
    expect(new Set(TEMPLATE_PAGES.map((p) => p.slug)).size).toBe(TEMPLATE_PAGES.length);
    expect(templatePage("nope")).toBeNull();
  });

  it("keeps search titles and descriptions a sensible length", () => {
    for (const page of TEMPLATE_PAGES) {
      expect(page.metaTitle.length).toBeLessThanOrEqual(70);
      expect(page.metaDescription.length).toBeLessThanOrEqual(200);
    }
  });

  it("turns $0 pricing tables into a readable list", () => {
    const { template } = templatePage("consulting-proposal-template")!;
    const json = JSON.stringify(previewContent(template.content));
    expect(json).not.toContain('"pricingTable"');
    expect(json).toContain("[your price]");
    expect(json).toContain("optional add-on");
  });
});

import type { MetadataRoute } from "next";

import { siteUrl } from "@/lib/site-url";
import { TEMPLATE_PAGES } from "@/lib/template-pages";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  return [
    { url: `${base}/`, changeFrequency: "monthly", priority: 1 },
    { url: `${base}/templates`, changeFrequency: "monthly", priority: 0.8 },
    ...TEMPLATE_PAGES.map((page) => ({
      url: `${base}/templates/${page.slug}`,
      changeFrequency: "monthly" as const,
      priority: 0.7,
    })),
    { url: `${base}/privacy`, changeFrequency: "yearly", priority: 0.2 },
  ];
}

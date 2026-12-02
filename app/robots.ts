import type { MetadataRoute } from "next";

import { siteUrl } from "@/lib/site-url";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/p/", "/api/", "/dashboard", "/editor", "/settings", "/start"],
    },
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}

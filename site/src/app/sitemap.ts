import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: "https://strivon.dev/",
      lastModified: "2026-12-01",
      changeFrequency: "weekly",
      priority: 1,
    },
    {
      url: "https://strivon.dev/docs",
      lastModified: "2026-12-01",
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: "https://strivon.dev/privacy",
      lastModified: "2026-12-01",
      changeFrequency: "monthly",
      priority: 0.4,
    },
    {
      url: "https://strivon.dev/terms",
      lastModified: "2026-12-01",
      changeFrequency: "monthly",
      priority: 0.4,
    },
  ];
}

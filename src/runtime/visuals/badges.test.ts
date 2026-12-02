import { expect, test } from "vitest";
import {
  isPublicCamoReachableUrl,
  listBadgeSlugs,
  renderBadgePictureHtml,
  renderBadgeSvg,
} from "./badges.ts";

test("renderBadgeSvg generates valid script-free SVG for all slugs in light and dark mode", () => {
  for (const slug of listBadgeSlugs()) {
    const light = renderBadgeSvg(slug, "light");
    const dark = renderBadgeSvg(slug, "dark");
    expect(light).toContain("<svg");
    expect(dark).toContain("<svg");
    expect(light).not.toContain("<script");
  }
  expect(renderBadgeSvg("__proto__", "light")).toBeNull();
  expect(renderBadgeSvg("unknown", "dark")).toBeNull();
});

test("isPublicCamoReachableUrl rejects localhost, http, and raw IPs", () => {
  expect(isPublicCamoReachableUrl("https://strivon.example.com")).toBe(true);
  expect(isPublicCamoReachableUrl("http://strivon.example.com")).toBe(false);
  expect(isPublicCamoReachableUrl("https://localhost:7224")).toBe(false);
  expect(isPublicCamoReachableUrl("https://127.0.0.1")).toBe(false);
  expect(isPublicCamoReachableUrl(null)).toBe(false);
});

test("renderBadgePictureHtml produces dark and light picture sources", () => {
  const html = renderBadgePictureHtml(
    "https://strivon.example.com/",
    "fix-claude",
    "Fix in Claude",
  );
  expect(html).toContain("prefers-color-scheme: dark");
  expect(html).toContain("https://strivon.example.com/assets/badges/fix-claude.svg?theme=dark");
});

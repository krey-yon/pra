import { expect, test } from "vitest";
import { buildVerdictCardPictureHtml, renderVerdictCardSvg } from "./cards.ts";

test("renderVerdictCardSvg escapes untrusted input and renders light/dark variants", () => {
  const svg = renderVerdictCardSvg(
    {
      score: 91,
      grade: "A-",
      verdictLabel: "Ready <script>alert(1)</script>",
      filesCount: 6,
      additions: 140,
      deletions: 18,
      findingsCount: 1,
      riskTags: ["security<x>", "concurrency"],
    },
    "dark",
  );
  expect(svg).toContain("<svg");
  expect(svg).not.toContain("<script>");
  expect(svg).toContain("91/100");
  expect(svg).toContain("A-");
  expect(svg).toContain("#0d1117");
});

test("buildVerdictCardPictureHtml builds Camo-friendly dark and light URLs", () => {
  const html = buildVerdictCardPictureHtml("https://strivon.example.com", {
    score: 84,
    grade: "B+",
    verdictLabel: "Review Advised",
    filesCount: 4,
    additions: 30,
    deletions: 12,
    findingsCount: 2,
    riskTags: ["api_contract"],
  });
  expect(html).toContain("/visuals/verdict.svg?");
  expect(html).toContain("theme=dark");
  expect(html).toContain("theme=light");
});

import { expect, test } from "vitest";
import { decideCommentVisuals } from "./director.ts";

test("Visual Director chooses SVG verdict + signed links on public high-risk PRs and clean text fallback locally", () => {
  const hostedHigh = decideCommentVisuals({
    command: "review",
    files: [{ path: "src/auth.ts", patch: "", changedLines: [1], additions: 80, deletions: 10 }],
    findings: [{ path: "src/auth.ts", line: 1, body: "Bypass", severity: "high" }],
    riskCategories: ["security_auth"],
    publicBaseUrl: "https://strivon.example.com",
    hasTriggerSecret: true,
    partial: false,
  });

  expect(hostedHigh.assetMode).toBe("self_hosted_svg");
  expect(hostedHigh.verdictMode).toBe("svg_card");
  expect(hostedHigh.badgeMode).toBe("svg_picture");
  expect(hostedHigh.triggerMode).toBe("signed_links");

  const localHigh = decideCommentVisuals({
    command: "review",
    files: [{ path: "src/auth.ts", patch: "", changedLines: [1], additions: 80, deletions: 10 }],
    findings: [{ path: "src/auth.ts", line: 1, body: "Bypass", severity: "high" }],
    riskCategories: ["security_auth"],
    publicBaseUrl: "http://localhost:7224",
    hasTriggerSecret: true,
    partial: false,
  });

  expect(localHigh.assetMode).toBe("text_only");
  expect(localHigh.verdictMode).toBe("mdxcn_meter");
  expect(localHigh.badgeMode).toBe("text_pill");
  expect(localHigh.triggerMode).toBe("command_hints");
});

test("Visual Director keeps trivial PRs compact without verdict banners", () => {
  const trivial = decideCommentVisuals({
    command: "review",
    files: [{ path: "docs/note.md", patch: "", changedLines: [1], additions: 3, deletions: 1 }],
    findings: [],
    riskCategories: [],
    publicBaseUrl: "https://strivon.example.com",
    hasTriggerSecret: true,
    partial: false,
  });

  expect(trivial.verdictMode).toBe("compact_line");
  expect(trivial.plan.includeWalkthrough).toBe(false);
});

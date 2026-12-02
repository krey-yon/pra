import { expect, test } from "vitest";
import {
  col,
  fence,
  fillTrack,
  frameAscii,
  GITHUB_MAX_INNER,
  reframeAscii,
  widthOf,
  wrapText,
} from "./frame.ts";

test("frameAscii centers uppercase title and caps line width for GitHub PRs", () => {
  const longLine = "a".repeat(120);
  const rendered = frameAscii("merge signal", ["short", longLine]);
  const lines = rendered.split("\n");
  expect(lines[0]).toContain("[ MERGE SIGNAL ]");
  expect(lines[0]!.startsWith("+")).toBe(true);
  expect(lines[0]!.endsWith("+")).toBe(true);
  for (const line of lines) {
    expect(widthOf(line)).toBeLessThanOrEqual(GITHUB_MAX_INNER + 4);
  }
  expect(lines[3]).toContain("...");
});

test("reframeAscii supports rule, corners, and none modes cleanly", () => {
  const boxed = frameAscii("checks", ["[x] verified"]);
  expect(reframeAscii(boxed, "none")).toBe("[ CHECKS ]\n\n[x] verified");
  expect(reframeAscii(boxed, "rule").split("\n")[0]?.startsWith("-")).toBe(true);
  expect(reframeAscii(boxed, "corners").split("\n")[0]?.startsWith("+ ")).toBe(true);
});

test("col, fillTrack, wrapText, and fence format predictable aligned output", () => {
  expect(col("42", 5, "right")).toBe("   42");
  expect(fillTrack(3, 5)).toBe("===--");
  expect(wrapText("alpha beta gamma delta", 10)).toEqual(["alpha beta", "gamma", "delta"]);
  expect(fence("hi")).toBe("```text\nhi\n```");
});

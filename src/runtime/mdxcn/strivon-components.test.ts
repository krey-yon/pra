import { expect, test } from "vitest";
import { GITHUB_MAX_INNER, widthOf } from "./frame.ts";
import {
  asciiBlastRadius,
  asciiFileGrades,
  asciiMergeSignal,
  asciiModuleTree,
} from "./strivon-components.ts";

test("asciiMergeSignal renders score, grade, blast, and risk tags within 68 cols", () => {
  const figure = asciiMergeSignal({
    score: 88,
    grade: "A-",
    filesCount: 7,
    additions: 200,
    deletions: 25,
    testFilesCount: 2,
    riskTags: ["prompt-boundary", "serialization"],
  });
  expect(figure).toContain("[ MERGE SIGNAL ]");
  expect(figure).toContain("88%  Grade A-");
  expect(figure).toContain("7 files · +200 / -25 · 2 tests");
  for (const line of figure.split("\n")) {
    expect(widthOf(line)).toBeLessThanOrEqual(GITHUB_MAX_INNER + 4);
  }
});

test("asciiFileGrades, asciiBlastRadius, and asciiModuleTree stay compact and aligned", () => {
  const grades = asciiFileGrades({
    files: [
      {
        path: "src/agent/agent.service.ts",
        grade: "B+",
        summary: "wires prepareStep memory injection",
        additions: 9,
        deletions: 2,
      },
      {
        path: "src/agent/artifacts.ts",
        grade: "B",
        summary: "adds websearch and schedule extractors",
        additions: 72,
        deletions: 23,
      },
    ],
  });
  const blast = asciiBlastRadius({
    entries: [{ symbol: "ArtifactBag", callers: 4, tests: 2 }],
  });
  const tree = asciiModuleTree({
    files: [
      { path: "src/agent/agent.service.ts", note: "prepareStep" },
      { path: "src/agent/artifacts.ts", note: "extractors" },
    ],
  });

  expect(grades).toContain("[ FILE GRADES ]");
  expect(blast).toContain("4 callers · 2 tests");
  expect(tree).toContain("src/agent/");
  for (const fig of [grades, blast, tree]) {
    for (const line of fig.split("\n")) {
      expect(widthOf(line)).toBeLessThanOrEqual(GITHUB_MAX_INNER + 4);
    }
  }
});

import { expect, test } from "vitest";
import { docsOnlyPath, isDocsOnly } from "./docs-only.ts";

test("takes the docs-only short path", () => {
  expect(isDocsOnly(["README.md", "docs/a.md"])).toBe(true);
  expect(docsOnlyPath(["README.md"])).toBe("short");
});

test("docs-only skips the orchestrator", () => {
  expect(docsOnlyPath(["src/a.ts"])).toBe("full");
  expect(docsOnlyPath(["README.md"])).toBe("short");
});

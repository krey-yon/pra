import { expect, test } from "vitest";
import { setCheckFromFindings } from "./check-from-findings.ts";

test("sets the check run from published findings", () => {
  expect(setCheckFromFindings({ publishedCount: 0, earlierFindingsLoadable: true })).toBe("success");
  expect(setCheckFromFindings({ publishedCount: 2, earlierFindingsLoadable: true })).toBe("failure");
  expect(setCheckFromFindings({ publishedCount: 2, earlierFindingsLoadable: false })).toBe("neutral");
});

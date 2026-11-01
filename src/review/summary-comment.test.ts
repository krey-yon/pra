import { expect, test } from "vitest";
import { claimSummaryComment } from "./summary-comment.ts";
test("reuses an existing summary comment", () => { expect(claimSummaryComment(9, 10)).toEqual({ id: 9, created: false }); });
test("claims a new summary comment when none exists", () => { expect(claimSummaryComment(null, 10)).toEqual({ id: 10, created: true }); });

import { expect, test } from "vitest";
import { linkOrPostFinding } from "./duplicate-link.ts";
import { publishInlineComment } from "./inline-comment.ts";

test("a finding off the diff is not published", () => {
  expect(publishInlineComment("a.ts", 9, "x", [1, 2])).toBeNull();
});

test("a second copy of a finding is linked, not reposted", () => {
  const result = linkOrPostFinding([{ id: "t1", fingerprint: "auth-null" }], "auth-null", "t2");
  expect(result).toEqual({ action: "link", id: "t1" });
});

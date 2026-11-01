import { expect, test } from "vitest";
import { publishInlineComment } from "./inline-comment.ts";
test("publishes an inline comment on a changed line", () => {
  expect(publishInlineComment("a.ts", 4, "race", [4, 5])).toEqual({ path: "a.ts", line: 4, body: "race" });
});

import { expect, test } from "vitest";
import { codeIndexRetired, searchAfterIndexRetirement } from "./code-index.ts";

test("search no longer uses the code index", () => {
  expect(codeIndexRetired()).toBe(true);
  expect(searchAfterIndexRetirement("startApp")).toEqual({ engine: "workspace", query: "startApp" });
});

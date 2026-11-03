import { expect, test } from "vitest";
import { createDescriptionWork } from "./description-work.ts";

test("adds the description work columns", () => {
  const work = createDescriptionWork({
    workItemId: "d1",
    pullRequestNumber: 7,
    title: "Title",
    managedBody: "body",
  });
  expect(work.schema.managedBody).toBe("body");
});

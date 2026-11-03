import { expect, test } from "vitest";
import { publishDescription } from "./publish-description.ts";

test("publishes the description through the pr surface", () => {
  expect(
    publishDescription({
      titleRewrite: true,
      currentTitle: "old",
      nextTitle: "new",
      body: "body",
    }).title,
  ).toBe("new");
  expect(
    publishDescription({
      titleRewrite: false,
      currentTitle: "old",
      nextTitle: "new",
      body: "body",
    }).title,
  ).toBe("old");
});

import { expect, test } from "vitest";
import { sanitizeLifecycleText } from "./sanitize-lifecycle.ts";

test("lifecycle text drops a token before it is stored", () => {
  expect(sanitizeLifecycleText("saw ghp_localtoken in the log")).toBe("saw redacted in the log");
});

import { beforeEach, expect, test } from "vitest";
import { clearAskStore, setAskQuota } from "./ask-store.ts";
import { acceptAskComment } from "./ask-quota.ts";

beforeEach(() => {
  clearAskStore();
});

test("charges quota once per accepted comment", () => {
  expect(acceptAskComment("c1")).toBe("accepted");
  expect(acceptAskComment("c1")).toBe("accepted");
  setAskQuota(0);
  expect(acceptAskComment("c2")).toBe("refused");
});

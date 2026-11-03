import { expect, test } from "vitest";
import { parseDescribeCommand, queueDescriptionOnOpen } from "./queue-description.ts";

test("queues a description from an opened pull request in auto mode", () => {
  expect(queueDescriptionOnOpen("auto")).toBe("queue");
  expect(queueDescriptionOnOpen("off")).toBe("refuse");
  expect(parseDescribeCommand("/describe please")).toBe(true);
});

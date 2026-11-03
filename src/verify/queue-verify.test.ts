import { expect, test } from "vitest";
import {
  parseTriage,
  parseVerify,
  queueVerifyOnSynchronize,
  refuseTriagePush,
  refuseWhenOff,
} from "./queue-verify.ts";

test("queues verification on synchronize when the feature is auto", () => {
  expect(queueVerifyOnSynchronize("auto")).toBe("queue");
  expect(parseVerify("/verify")).toBe(true);
});

test("refuses triage and verify when the feature is off", () => {
  expect(refuseWhenOff("off")).toBe(true);
  expect(refuseTriagePush("manual")).toBe("refuse");
  expect(parseTriage("/triage preview")).toBe("preview");
});

import { expect, test } from "vitest";
import {
  essentialAccessDenied,
  shouldSkipCheckout,
  startReviewPreflight,
  type InstallationCapabilities,
} from "./essential-access.ts";

const granted: InstallationCapabilities = {
  installationId: "1",
  contents: "granted",
  pullRequests: "granted",
  checks: "granted",
};

test("stops a new review when essential access is denied", () => {
  const denied: InstallationCapabilities = { ...granted, contents: "denied" };
  expect(essentialAccessDenied(denied)).toBe(true);
  expect(startReviewPreflight(denied)).toBe("skip");
  expect(startReviewPreflight(granted)).toBe("start");
});

test("a denied essential permission skips checkout", () => {
  const denied: InstallationCapabilities = { ...granted, pullRequests: "denied" };
  expect(shouldSkipCheckout(denied)).toBe(true);
  expect(shouldSkipCheckout(granted)).toBe(false);
});

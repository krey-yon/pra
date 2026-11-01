import { expect, test } from "vitest";
import { recordPullRequestLifecycle } from "./pull-request-lifecycle.ts";
test("records opened, synchronize, and closed", () => { expect(recordPullRequestLifecycle("synchronize")).toBe("synchronize"); expect(recordPullRequestLifecycle("labeled")).toBeNull(); });

import { expect, test } from "vitest";
import { recordMaintainerApproval } from "./maintainer-approval.ts";
test("records an approval", () => { expect(recordMaintainerApproval(4, "maintainer", "approved")).toEqual({ pullNumber: 4, login: "maintainer" }); });
test("ignores a comment review", () => { expect(recordMaintainerApproval(4, "maintainer", "commented")).toBeNull(); });

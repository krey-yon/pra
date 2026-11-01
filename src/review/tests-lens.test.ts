import { expect, test } from "vitest";
import { testsLens } from "./tests-lens.ts";
test("stores the tests lens", () => { expect(testsLens.id).toBe("tests"); });

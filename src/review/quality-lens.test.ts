import { expect, test } from "vitest";
import { qualityLens } from "./quality-lens.ts";
test("stores the quality lens", () => { expect(qualityLens.id).toBe("quality"); });

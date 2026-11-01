import { expect, test } from "vitest";
import { judgeFinding } from "./judgment.ts";
test("judgment assigns the severity", () => { expect(judgeFinding("race", "high").severity).toBe("high"); });

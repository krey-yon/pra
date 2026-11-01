import { expect, test } from "vitest";
import { admitFork } from "./fork-admission.ts";
test("admits a fork only after its workflow starts", () => { expect(admitFork(true, false)).toBe(false); expect(admitFork(true, true)).toBe(true); expect(admitFork(false, false)).toBe(false); });

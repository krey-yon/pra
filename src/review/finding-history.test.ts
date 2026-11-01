import { expect, test } from "vitest";
import { addFindingHistory } from "./finding-history.ts";
test("appends a finding to history", () => { expect(addFindingHistory([], { id: "f1", path: "a.ts", line: 3 })).toEqual([{ id: "f1", path: "a.ts", line: 3 }]); });

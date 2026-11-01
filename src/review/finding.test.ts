import { expect, test } from "vitest";
import { defineFinding } from "./finding.ts";
test("defines a review finding", () => { expect(defineFinding({ path: "a.ts", line: 4, body: "null deref", severity: "high" }).severity).toBe("high"); });

import { expect, test } from "vitest";
import { skipUnplacedInline } from "./skip-inline.ts";
test("skips an inline comment the diff cannot place", () => { expect(skipUnplacedInline("a.ts", 9, "race", [4])).toBe("skipped"); });

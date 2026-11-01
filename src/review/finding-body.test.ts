import { expect, test } from "vitest";
import { renderFindingBody } from "./finding-body.ts";
test("renders the public finding body", () => { expect(renderFindingBody({ path: "a.ts", line: 1, body: "  race on the map  ", severity: "medium" })).toBe("race on the map"); });

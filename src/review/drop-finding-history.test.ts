import { expect, test } from "vitest";
import { dropFindingHistorySql } from "./drop-finding-history.ts";
test("drops finding history once identity lives on github", () => { expect(dropFindingHistorySql).toContain("finding_history"); });

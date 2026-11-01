import { expect, test } from "vitest";
import { workspaceReadTool } from "./workspace-tool.ts";

test("defines a workspace read tool", () => {
  expect(workspaceReadTool().name).toBe("read_file");
});

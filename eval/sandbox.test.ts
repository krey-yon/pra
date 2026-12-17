import { expect, test } from "vitest";
import { createDenyByDefaultSandbox } from "./sandbox.ts";

test("deny-by-default sandbox refuses to execute anything", async () => {
  const sandbox = createDenyByDefaultSandbox();
  const result = await sandbox.run({
    command: "node",
    args: ["-e", "process.exit(0)"],
    cwd: process.cwd(),
    timeoutMs: 1_000,
    network: false,
  });
  expect(result.status).toBe("denied");
  expect(result.exitCode).toBeNull();
  expect(result.timedOut).toBe(false);
  expect(result.stderr).toContain("disabled");
  await sandbox.dispose();
});

import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect } from "vitest";
import { runLocalReview, parseCliArgs, determineExitCode } from "./review.ts";
import type { GeneratedOutput } from "../execution/contracts.ts";

const output: GeneratedOutput = {
  body: "Summary",
  findings: [],
  partial: false,
  usage: null,
  annotationFindings: [{ path: "file.ts", line: 1, severity: "medium", body: "Issue" }],
};
const generation = {
  async generate() {
    return output;
  },
};
test("CI gates annotation findings and rejects conflicting sources", () => {
  expect(parseCliArgs(["ci"]).failOn).toBe("high");
  expect(determineExitCode(output, "high")).toBe(0);
  expect(determineExitCode(output, "medium")).toBe(1);
  expect(() => parseCliArgs(["review", "--base", "main", "--staged"])).toThrow();
  expect(() => parseCliArgs(["ci", "--post"])).toThrow();
});
test("local review reads the selected revision and only trusts base instructions", async ({
  onTestFinished,
}) => {
  const cwd = mkdtempSync(join(tmpdir(), "strivon-"));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd });
  git("init", "-q", "-b", "main");
  const write = (name: string, body: string) => writeFileSync(join(cwd, name), body);
  write("AGENTS.md", "trusted policy");
  write("file.ts", "base");
  git("add", ".");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "base");
  expect((await runLocalReview({ cwd, env: {}, staged: true })).rendered).toContain(
    "No reviewable changes.",
  );
  write("file.ts", "staged");
  write("AGENTS.md", "untrusted change");
  git("add", ".");
  write("file.ts", "unstaged");
  const { snapshot, exitCode, rendered } = await runLocalReview({
    cwd,
    generation,
    staged: true,
    json: true,
    failOn: "medium",
  });
  expect(exitCode).toBe(1);
  expect(JSON.parse(rendered).annotationFindings).toHaveLength(1);
  expect(snapshot.trustedInstructions).toContain("trusted policy");
  expect(snapshot.trustedInstructions).not.toContain("untrusted change");
  expect(snapshot.files.find((file) => file.path === "file.ts")?.patch).toContain("+staged");
  expect((await snapshot.repoTools!.readFile("file.ts", "head"))?.content).toContain("| staged");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "change");
  const committed = await runLocalReview({ cwd, generation, baseRef: "HEAD^" });
  expect((await committed.snapshot.repoTools!.readFile("file.ts", "head"))?.content).toContain(
    "| staged",
  );
  symlinkSync("/etc/hosts", join(cwd, "link"));
  git("add", "link");
  const local = await runLocalReview({ cwd, generation });
  expect(await local.snapshot.repoTools!.readFile("link", "head")).toBeNull();
  expect(await local.snapshot.repoTools!.readFile("../file.ts", "head")).toBeNull();
  await expect(runLocalReview({ cwd, generation, baseRef: "bad-ref" })).rejects.toThrow();
});

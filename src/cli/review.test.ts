import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, expect } from "vitest";
import { runLocalReview, parseCliArgs, determineExitCode } from "./review.ts";
import { ByteBoundedLruCache, createLocalGitScmGateway } from "./local-scm.ts";
import { runGatewayContractTests } from "../runtime/tools/gateway-contract.ts";
import type { GeneratedOutput, MemoryGateway, Run } from "../execution/contracts.ts";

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

type TestContext = { onTestFinished: (fn: () => void) => void };

function createRepo(context: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), "strivon-"));
  context.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd });
  const write = (name: string, body: string) => {
    mkdirSync(dirname(join(cwd, name)), { recursive: true });
    writeFileSync(join(cwd, name), body);
  };
  const commit = (message: string) =>
    git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", message);
  const revParse = (ref: string) =>
    execFileSync("git", ["rev-parse", ref], { cwd }).toString().trim();
  git("init", "-q", "-b", "main");
  return { cwd, git, write, commit, revParse };
}

function rowText(read: { rows: Array<{ line: number; text: string }> }): string {
  return read.rows.map((row) => row.text).join("\n");
}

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
  const { cwd, git, write, commit } = createRepo({ onTestFinished });
  write("AGENTS.md", "trusted policy");
  write("file.ts", "base");
  git("add", ".");
  commit("base");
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
  const stagedRead = await snapshot.repoTools!.readFile("file.ts", "head");
  expect(stagedRead.ok).toBe(true);
  if (stagedRead.ok) {
    expect(rowText(stagedRead)).toContain("staged");
    expect(stagedRead.refSha).toBe("STAGED");
    expect(stagedRead.snapshotId).toBe("head:STAGED");
  }
  commit("change");
  const committed = await runLocalReview({ cwd, generation, baseRef: "HEAD^" });
  const committedRead = await committed.snapshot.repoTools!.readFile("file.ts", "head");
  expect(committedRead.ok).toBe(true);
  if (committedRead.ok) expect(rowText(committedRead)).toContain("staged");
  symlinkSync("/etc/hosts", join(cwd, "link"));
  git("add", "link");
  const local = await runLocalReview({ cwd, generation });
  expect(await local.snapshot.repoTools!.readFile("link", "head")).toMatchObject({
    ok: false,
    code: "denied",
  });
  expect(await local.snapshot.repoTools!.readFile("../file.ts", "head")).toMatchObject({
    ok: false,
    code: "invalid_arguments",
  });
  await expect(runLocalReview({ cwd, generation, baseRef: "bad-ref" })).rejects.toThrow();
});

test("local repo tools distinguish missing, oversized and out-of-repository reads", async ({
  onTestFinished,
}) => {
  const { cwd, git, write, commit } = createRepo({ onTestFinished });
  write("small.ts", "line one\nline two\n");
  write("large.ts", "x".repeat(256_001));
  git("add", ".");
  commit("files");
  const { snapshot } = await runLocalReview({ cwd, generation });
  const tools = snapshot.repoTools!;
  expect(await tools.readFile("missing.ts", "head")).toMatchObject({
    ok: false,
    code: "not_found",
  });
  expect(await tools.readFile("small.ts", "head", 99)).toMatchObject({
    ok: false,
    code: "not_found",
  });
  expect(await tools.readFile("large.ts", "head")).toMatchObject({
    ok: false,
    code: "too_large",
  });
  expect(await tools.readFile("../outside.ts", "head")).toMatchObject({
    ok: false,
    code: "invalid_arguments",
  });
  write("later.ts", "later");
  git("add", ".");
  commit("later");
  const pinned = await runLocalReview({ cwd, generation, baseRef: "HEAD^" });
  expect(await pinned.snapshot.repoTools!.readFile("large.ts", "base")).toMatchObject({
    ok: false,
    code: "too_large",
  });
});

test("local line windows preserve CRLF, blank lines and the trailing newline", async ({
  onTestFinished,
}) => {
  const { cwd, git, write, commit } = createRepo({ onTestFinished });
  write("lines.ts", "a\r\n\r\nb\r\n");
  git("add", ".");
  commit("lines");
  const { snapshot } = await runLocalReview({ cwd, generation });
  const read = await snapshot.repoTools!.readFile("lines.ts", "head");
  expect(read.ok).toBe(true);
  if (read.ok) {
    expect(read.totalLines).toBe(3);
    expect(read.rows).toEqual([
      { line: 1, text: "a" },
      { line: 2, text: "" },
      { line: 3, text: "b" },
    ]);
    expect(read.truncated).toBe(false);
  }
  const first = await snapshot.repoTools!.readFile("lines.ts", "head", 1, 1);
  expect(first.ok).toBe(true);
  if (first.ok) {
    expect(first.rows).toEqual([{ line: 1, text: "a" }]);
    expect(first.truncated).toBe(true);
  }
});

test("local search and listing enforce exact directory boundaries", async ({ onTestFinished }) => {
  const { cwd, git, write, commit } = createRepo({ onTestFinished });
  write("src/a.ts", "const needle = 1;\n");
  write("src/huge.ts", "needle\n" + "x".repeat(256_001));
  write("src2/b.ts", "const needle = 2;\n");
  write("other/c.ts", "const needle = 3;\n");
  git("add", ".");
  commit("tree");
  const { snapshot } = await runLocalReview({ cwd, generation });
  const tools = snapshot.repoTools!;
  const search = await tools.searchCode("needle", "src");
  expect(search.ok).toBe(true);
  if (search.ok) {
    expect(search.items.map((item) => item.path)).toEqual(["src/a.ts"]);
    expect(search.completeness).toEqual({
      status: "partial",
      reason: "source_unavailable",
    });
  }
  const listing = await tools.listDirectory("src", "head");
  expect(listing.ok).toBe(true);
  if (listing.ok) {
    expect(listing.entries.map((entry) => entry.path).sort()).toEqual(["src/a.ts", "src/huge.ts"]);
    expect(listing.completeness.status).toBe("complete");
  }
  const rootListing = await tools.listDirectory("", "head");
  expect(rootListing.ok).toBe(true);
  if (rootListing.ok) {
    expect(rootListing.entries.map((entry) => entry.name).sort()).toEqual(["other", "src", "src2"]);
  }
  const oversizedSearch = await tools.searchCode("needle", "src/huge.ts");
  expect(oversizedSearch.ok).toBe(true);
  if (oversizedSearch.ok) expect(oversizedSearch.items).toEqual([]);
  expect(await tools.listDirectory("missing", "head")).toMatchObject({
    ok: false,
    code: "not_found",
  });
});

test("local reads report the actual base and head ref identity", async ({ onTestFinished }) => {
  const { cwd, git, write, commit, revParse } = createRepo({ onTestFinished });
  write("file.ts", "base line\n");
  write("base-only.ts", "only in base\n");
  git("add", ".");
  commit("base");
  const baseSha = revParse("HEAD");
  write("file.ts", "head line\n");
  write("head-only.ts", "only in head\n");
  git("rm", "-q", "base-only.ts");
  git("add", ".");
  commit("head");
  const headSha = revParse("HEAD");
  const { snapshot } = await runLocalReview({
    cwd,
    generation,
    baseRef: "HEAD^",
  });
  const tools = snapshot.repoTools!;
  const baseRead = await tools.readFile("file.ts", "base");
  expect(baseRead.ok).toBe(true);
  if (baseRead.ok) {
    expect(baseRead.ref).toBe("base");
    expect(baseRead.refSha).toBe(baseSha);
    expect(baseRead.snapshotId).toBe(`base:${baseSha}`);
    expect(baseRead.rows.map((row) => row.text)).toEqual(["base line"]);
  }
  const headRead = await tools.readFile("file.ts", "head");
  expect(headRead.ok).toBe(true);
  if (headRead.ok) {
    expect(headRead.refSha).toBe(headSha);
    expect(headRead.snapshotId).toBe(`head:${headSha}`);
    expect(headRead.rows.map((row) => row.text)).toEqual(["head line"]);
  }
  const baseListing = await tools.listDirectory("", "base");
  expect(baseListing.ok).toBe(true);
  if (baseListing.ok) {
    const names = baseListing.entries.map((entry) => entry.name);
    expect(names).toContain("base-only.ts");
    expect(names).not.toContain("head-only.ts");
    expect(baseListing.refSha).toBe(baseSha);
  }
  const headListing = await tools.listDirectory("", "head");
  expect(headListing.ok).toBe(true);
  if (headListing.ok) {
    const names = headListing.entries.map((entry) => entry.name);
    expect(names).toContain("head-only.ts");
    expect(names).not.toContain("base-only.ts");
  }
  const worktree = await runLocalReview({ cwd, generation });
  const worktreeRead = await worktree.snapshot.repoTools!.readFile("file.ts", "head");
  expect(worktreeRead.ok).toBe(true);
  if (worktreeRead.ok) {
    expect(worktreeRead.refSha).toBe("WORKTREE");
    expect(worktreeRead.snapshotId).toBe("head:WORKTREE");
  }
  const firstContentId = worktree.snapshot.snapshotContentId;
  expect(firstContentId).toMatch(/^worktree:/);

  write("file.ts", "head line edited\n");
  const worktreeEdited = await runLocalReview({ cwd, generation });
  expect(worktreeEdited.snapshot.headSha).toBe("WORKTREE");
  expect(worktreeEdited.snapshot.snapshotContentId).toMatch(/^worktree:/);
  expect(worktreeEdited.snapshot.snapshotContentId).not.toBe(firstContentId);
});

test("local repo tools stop on abort", async ({ onTestFinished }) => {
  const { cwd, git, write, commit } = createRepo({ onTestFinished });
  write("file.ts", "content\n");
  git("add", ".");
  commit("file");
  const { snapshot } = await runLocalReview({ cwd, generation });
  const tools = snapshot.repoTools!;
  const signal = AbortSignal.abort();
  expect(await tools.readFile("file.ts", "head", 1, 1, signal)).toMatchObject({
    ok: false,
    code: "aborted",
  });
  expect(await tools.searchCode("content", undefined, signal)).toMatchObject({
    ok: false,
    code: "aborted",
  });
  expect(await tools.listDirectory("", "head", signal)).toMatchObject({
    ok: false,
    code: "aborted",
  });
});

runGatewayContractTests("local-git", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "strivon-contract-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd });
  const write = (name: string, body: string) => {
    mkdirSync(dirname(join(cwd, name)), { recursive: true });
    writeFileSync(join(cwd, name), body);
  };
  const commit = (message: string) =>
    git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", message);
  git("init", "-q", "-b", "main");

  write("src/a.ts", "base alpha\n");
  write("base-only.ts", "base only\n");
  git("add", ".");
  commit("base");

  write("src/a.ts", "alpha\nneedle one\n");
  write("src2/b.ts", "beta\nneedle two\n");
  write("src/window.ts", "one\ntwo\nthree\nfour\nfive\n");
  write("src/empty.ts", "");
  write("binary.ts", "a\u0000b");
  write("large.ts", "x".repeat(300_000));
  for (let index = 0; index <= 200; index++) write(`many/f${index}.ts`, "manyneedle\n");
  symlinkSync("/etc/hosts", join(cwd, "link"));
  git("add", ".");

  const scm = createLocalGitScmGateway({ cwd });
  const run: Run = {
    id: "contract",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 1,
    command: "review",
    requestedHead: "head",
    headSha: "head",
    actor: null,
    question: null,
    dedupeKey: "contract",
    status: "running",
    output: null,
    attempts: 1,
  };
  const snapshot = await scm.snapshot(run, AbortSignal.timeout(2_000));
  return {
    name: "local-git",
    gateway: snapshot.repoTools!,
    headFiles: {
      "src/a.ts": "alpha\nneedle one\n",
      "src2/b.ts": "beta\nneedle two\n",
      "src/window.ts": "one\ntwo\nthree\nfour\nfive\n",
      "src/empty.ts": "",
    },
    baseFiles: { "src/a.ts": "base alpha\n", "base-only.ts": "base only\n" },
    oversizedPath: "large.ts",
    symlinkPath: "link",
    binaryPath: "binary.ts",
    prefixProbe: { dir: "src", outsideDir: "src2", token: "needle" },
    resultLimitProbe: { dir: "many", token: "manyneedle", listCap: 200, searchCap: 10 },
    cleanup: () => rmSync(cwd, { recursive: true, force: true }),
  };
});

test("byte-bounded LRU cache evicts least recently used entries", () => {
  const cache = new ByteBoundedLruCache(10);
  cache.set("a", "12345");
  cache.set("b", "12345");
  expect(cache.get("a")).toBe("12345");
  cache.set("c", "12345");
  expect(cache.get("b")).toBeUndefined();
  expect(cache.get("a")).toBe("12345");
  expect(cache.get("c")).toBe("12345");
  cache.set("huge", "x".repeat(11));
  expect(cache.get("huge")).toBeUndefined();
});

test("local snapshot runs expandPatchHunks to attach enclosing context", async ({
  onTestFinished,
}) => {
  const { cwd, git, write, commit } = createRepo({ onTestFinished });
  const before = [
    "export function authorize(user: { role?: string }) {",
    "  if (!user.role) {",
    '    throw new Error("missing role");',
    "  }",
    "  const a = 1;",
    "  const b = 2;",
    "  const c = 3;",
    "  const d = 4;",
    "  return a + b + c + d;",
    "}",
    "",
  ].join("\n");
  write("src/auth.ts", before);
  git("add", ".");
  commit("base");
  write("src/auth.ts", before.replace("return a + b + c + d;", "return a + b + c + d + 1;"));
  const { snapshot } = await runLocalReview({ cwd, generation });
  const file = snapshot.files.find((candidate) => candidate.path === "src/auth.ts");
  expect(file).toBeDefined();
  expect(file?.expandedContext?.length).toBeGreaterThan(0);
  const beforeText =
    file?.expandedContext?.flatMap((ctx) => ctx.beforeLines.map((line) => line.text)).join("\n") ??
    "";
  expect(beforeText).toContain("export function authorize");
});

test("runLocalReview marks inventoryComplete false on memory failure and attaches neutral verdict", async ({
  onTestFinished,
}) => {
  const { cwd, git, write, commit } = createRepo({ onTestFinished });
  write("src/app.ts", "export const value = 1;\n");
  git("add", ".");
  commit("base");
  write("src/app.ts", "export const value = 2;\n");
  const failingMemory: MemoryGateway = {
    async loadContext() {
      throw new Error("db unavailable");
    },
    async recordReview() {
      return { resolvedCount: 0 };
    },
    async applyFeedback() {
      return { handled: false };
    },
  };
  const cleanGeneration = {
    async generate(): Promise<GeneratedOutput> {
      return { body: "Clean", findings: [], partial: false, usage: null };
    },
  };
  const result = await runLocalReview({
    cwd,
    generation: cleanGeneration,
    memory: failingMemory,
    failOn: "high",
  });
  expect(result.snapshot.memory).toEqual({
    prFindings: [],
    repoRules: [],
    inventoryComplete: false,
  });
  expect(result.output.verdict).toMatchObject({
    decision: "comment",
    checkConclusion: "neutral",
    exitCode: 0,
  });
  expect(result.exitCode).toBe(0);
});

test("runLocalReview verdict and determineExitCode agree on blocking prior findings and hygiene", async ({
  onTestFinished,
}) => {
  const { cwd, git, write, commit } = createRepo({ onTestFinished });
  write("src/app.ts", "export const value = 1;\n");
  git("add", ".");
  commit("base");
  write("src/app.ts", "export const value = 2;\n");

  const priorMemory: MemoryGateway = {
    async loadContext() {
      return {
        prFindings: [
          {
            fingerprint: "src/app.ts#open1",
            path: "src/app.ts",
            line: 1,
            severity: "high",
            body: "Unresolved prior bug",
            status: "open",
            headSha: "prev",
          },
        ],
        repoRules: [],
        inventoryComplete: true,
      };
    },
    async recordReview() {
      return { resolvedCount: 0 };
    },
    async applyFeedback() {
      return { handled: false };
    },
  };
  const cleanGeneration = {
    async generate(): Promise<GeneratedOutput> {
      return { body: "Clean", findings: [], partial: false, usage: null };
    },
  };

  const blocked = await runLocalReview({
    cwd,
    generation: cleanGeneration,
    memory: priorMemory,
    failOn: "high",
  });
  expect(blocked.output.verdict).toMatchObject({
    decision: "request_changes",
    checkConclusion: "failure",
    exitCode: 1,
    openPriorBlockingCount: 1,
  });
  expect(blocked.exitCode).toBe(1);

  const ignored = await runLocalReview({
    cwd,
    generation: cleanGeneration,
    memory: priorMemory,
    failOn: "none",
  });
  expect(ignored.output.verdict).toMatchObject({
    decision: "comment",
    checkConclusion: "success",
    exitCode: 0,
  });
  expect(ignored.exitCode).toBe(0);

  const hygieneFail: GeneratedOutput = {
    body: "Summary",
    findings: [],
    partial: false,
    usage: null,
    hygiene: {
      checks: [{ id: "diff_lines", label: "Diff size", status: "fail", detail: "Too big" }],
      failedCount: 1,
      warnCount: 0,
      bypassed: false,
    },
  };
  expect(determineExitCode(hygieneFail, "none")).toBe(1);
  expect(determineExitCode(output, "none")).toBe(0);
});

test("parseCliArgs parses repeatable --sarif flags and rejects missing values", () => {
  const parsed = parseCliArgs([
    "review",
    "--sarif",
    "a.sarif",
    "--sarif=reports/b.sarif",
  ]);
  expect(parsed.sarifPaths).toEqual(["a.sarif", "reports/b.sarif"]);
  expect(() => parseCliArgs(["review", "--sarif"])).toThrow(/--sarif requires a path/);
  expect(() => parseCliArgs(["review", "--sarif="])).toThrow(/--sarif requires a path/);
});

test("runLocalReview ingests SARIF files, attaches externalAlerts, and adjudicates output", async ({
  onTestFinished,
}) => {
  const { cwd, git, write, commit } = createRepo({ onTestFinished });
  write("src/app.ts", "export const a = 1;\nexport const b = 2;\nexport const c = 3;\n");
  git("add", ".");
  commit("base");
  write("src/app.ts", "export const a = 10;\nexport const b = 2;\nexport const c = 30;\n");

  write(
    "semgrep.sarif",
    JSON.stringify({
      runs: [
        {
          tool: { driver: { name: "semgrep" } },
          results: [
            {
              ruleId: "rule-confirmed",
              level: "error",
              message: { text: "confirmed issue" },
              locations: [
                {
                  physicalLocation: {
                    artifactLocation: { uri: "src/app.ts" },
                    region: { startLine: 1 },
                  },
                },
              ],
            },
            {
              ruleId: "rule-other-file",
              level: "warning",
              message: { text: "outside diff" },
              locations: [
                {
                  physicalLocation: {
                    artifactLocation: { uri: "src/other.ts" },
                    region: { startLine: 1 },
                  },
                },
              ],
            },
          ],
        },
      ],
    }),
  );

  write(
    "codeql.sarif",
    JSON.stringify({
      runs: [
        {
          tool: { driver: { name: "codeql" } },
          results: [
            {
              ruleId: "rule-uncorroborated",
              level: "warning",
              message: { text: "no matching finding" },
              locations: [
                {
                  physicalLocation: {
                    artifactLocation: { uri: "src/app.ts" },
                    region: { startLine: 20 },
                  },
                },
              ],
            },
          ],
        },
      ],
    }),
  );

  const mockGeneration = {
    async generate(): Promise<GeneratedOutput> {
      return {
        body: "Review",
        findings: [{ path: "src/app.ts", line: 2, severity: "high", body: "Real bug" }],
        partial: false,
        usage: null,
      };
    },
  };

  const result = await runLocalReview({
    cwd,
    generation: mockGeneration,
    sarifPaths: ["semgrep.sarif", "codeql.sarif"],
  });

  expect(result.snapshot.externalAlerts?.map((alert) => alert.ruleId)).toEqual([
    "rule-confirmed",
    "rule-uncorroborated",
  ]);
  expect(result.output.sarifAdjudication).toEqual({
    totalAlerts: 2,
    confirmedCount: 1,
    uncorroboratedCount: 1,
    items: [
      {
        tool: "semgrep",
        ruleId: "rule-confirmed",
        path: "src/app.ts",
        line: 1,
        severity: "high",
        status: "confirmed",
        matchedFindingLine: 2,
      },
      {
        tool: "codeql",
        ruleId: "rule-uncorroborated",
        path: "src/app.ts",
        line: 20,
        severity: "medium",
        status: "uncorroborated",
      },
    ],
  });
});

test("runLocalReview rejects missing, directory, and malformed SARIF inputs", async ({
  onTestFinished,
}) => {
  const { cwd, git, write, commit } = createRepo({ onTestFinished });
  write("src/app.ts", "export const value = 1;\n");
  git("add", ".");
  commit("base");
  write("src/app.ts", "export const value = 2;\n");
  mkdirSync(join(cwd, "sarif-dir"), { recursive: true });
  write("bad.sarif", "{not valid json");

  await expect(
    runLocalReview({ cwd, generation, sarifPaths: ["missing.sarif"] }),
  ).rejects.toMatchObject({ code: "invalid_sarif" });
  await expect(
    runLocalReview({ cwd, generation, sarifPaths: ["sarif-dir"] }),
  ).rejects.toMatchObject({ code: "invalid_sarif" });
  await expect(
    runLocalReview({ cwd, generation, sarifPaths: ["bad.sarif"] }),
  ).rejects.toMatchObject({ code: "invalid_sarif" });
});

test("CLI writes SARIF output, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY, and enforces max-cost-usd", async ({
  onTestFinished,
}) => {
  const { readFileSync } = await import("node:fs");
  const { cwd, git, write, commit } = createRepo({ onTestFinished });
  write(".github/copilot-instructions.md", "copilot base rule");
  write(".cursorrules", "cursor base rule");
  write(".cursor/rules/api.mdc", "---\nglobs: src/**/*.ts\n---\ncursor mdc rule");
  write("src/app.ts", "export const v = 1;\n");
  git("add", ".");
  commit("base");
  write("src/app.ts", "export const v = 2;\n");

  const ghOutputPath = join(cwd, "gh-output.txt");
  const ghSummaryPath = join(cwd, "gh-summary.md");
  const parsed = parseCliArgs([
    "ci",
    "--base",
    "HEAD",
    "--sarif-out",
    "reports/out.sarif",
    "--max-cost-usd",
    "0.05",
    "--timeout",
    "90",
  ]);
  expect(parsed).toMatchObject({
    sarifOut: "reports/out.sarif",
    maxCostUsd: 0.05,
    timeoutSeconds: 90,
  });

  const expensiveGen = {
    async generate() {
      return {
        body: "Found a high severity issue.",
        findings: [
          { path: "src/app.ts", line: 1, severity: "high" as const, title: "Bug", body: "Broken." },
        ],
        partial: false,
        usage: {
          provider: "openai",
          model: "gpt-5-mini",
          resolvedModel: "gpt-5-mini",
          inputTokens: 1000,
          outputTokens: 200,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          costUsd: 0.12,
        },
      };
    },
  };

  const result = await runLocalReview({
    cwd,
    generation: expensiveGen,
    sarifOut: "reports/out.sarif",
    maxCostUsd: 0.05,
    failOn: "none",
    env: {
      GITHUB_OUTPUT: ghOutputPath,
      GITHUB_STEP_SUMMARY: ghSummaryPath,
    },
  });

  expect(result.snapshot.trustedInstructions).toContain("copilot base rule");
  expect(result.snapshot.trustedInstructions).toContain("cursor base rule");
  expect(result.snapshot.trustedInstructions).toContain("cursor mdc rule");
  expect(result.costExceeded).toBe(true);
  expect(result.exitCode).toBe(1);
  expect(result.sarifPath).toBe(join(cwd, "reports/out.sarif"));

  const sarif = JSON.parse(readFileSync(result.sarifPath!, "utf8"));
  expect(sarif.version).toBe("2.1.0");
  expect(sarif.runs[0].results).toHaveLength(1);

  const ghOutput = readFileSync(ghOutputPath, "utf8");
  expect(ghOutput).toContain("findings-count=1");
  expect(ghOutput).toContain("high-count=1");
  expect(ghOutput).toContain("cost-usd=0.120000");

  const ghSummary = readFileSync(ghSummaryPath, "utf8");
  expect(ghSummary).toContain("## Strivon PR Review");
  expect(ghSummary).toContain("Budget warning:");
  expect(ghSummary).toContain("src/app.ts:1");
});

test("local publish deduplicates existing fingerprint markers and falls back on HTTP 422", async ({
  onTestFinished,
}) => {
  const { fingerprintFinding } = await import("../runtime/memory.ts");
  const { cwd, git, write, commit } = createRepo({ onTestFinished });
  write("src/a.ts", "export const a = 1;\n");
  git("add", ".");
  commit("base");
  write("src/a.ts", "export const a = 2;\nexport const b = 3;\n");
  git("add", ".");
  commit("change");

  const existingFp = fingerprintFinding("src/a.ts", "Already posted.");
  const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
  const fetchMock: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const parsedBody =
      typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ url, method, body: parsedBody });
    if (method === "GET") {
      return new Response(
        JSON.stringify([{ path: "src/a.ts", line: 1, body: `old\n<!-- strivon:fp:${existingFp} -->` }]),
        { status: 200 },
      );
    }
    if (Array.isArray(parsedBody?.comments) && parsedBody.comments.length > 0) {
      return new Response(JSON.stringify({ message: "Validation Failed" }), { status: 422 });
    }
    return new Response(JSON.stringify({ id: 987 }), { status: 200 });
  };

  const scm = createLocalGitScmGateway({
    cwd,
    baseRef: "HEAD^",
    fetch: fetchMock,
    env: {
      GITHUB_TOKEN: "ghp_test",
      GITHUB_REPOSITORY: "acme/repo",
      GITHUB_PR_NUMBER: "42",
      GITHUB_API_URL: "https://ghe.internal/api/v3",
    },
  });
  const run: Run = {
    id: "r1",
    sourceHost: "local",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 42,
    command: "review",
    requestedHead: null,
    headSha: null,
    actor: null,
    question: null,
    dedupeKey: "k1",
    status: "running",
    output: null,
    attempts: 1,
  };
  const id = await scm.publish(
    run,
    {
      body: "Summary",
      findings: [
        { path: "src/a.ts", line: 1, severity: "high", body: "Already posted." },
        { path: "src/a.ts", line: 2, severity: "medium", body: "Fresh finding." },
      ],
      partial: false,
      usage: null,
    },
    "<!-- strivon:cli -->",
    AbortSignal.timeout(5_000),
  );
  expect(id).toBe("987");
  expect(calls[0]?.url).toBe("https://ghe.internal/api/v3/repos/acme/repo/pulls/42/comments?per_page=100");
  expect(calls[1]?.body?.comments).toHaveLength(1);
  expect(calls[2]?.body?.comments).toEqual([]);
});

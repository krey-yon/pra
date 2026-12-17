import { generateKeyPairSync } from "node:crypto";
import { expect, test, vi } from "vitest";
import type { Run, Snapshot } from "../execution/contracts.ts";
import { createGithub, type Fetch } from "./github.ts";
import { boundLinkedIssues, extractIssueReferences } from "./linked-issues.ts";
import { formatContextPrompt } from "./prompts.ts";

test("extractIssueReferences parses same-repo Fixes/Closes and #N references, capped at two", () => {
  expect(
    extractIssueReferences("Add billing guard\nFixes #12, touches #7 and other/repo#9"),
  ).toEqual([12, 7]);
  expect(extractIssueReferences("Closes: #4\nResolves #4\nSee #4")).toEqual([4]);
  expect(extractIssueReferences("Nothing linked here")).toEqual([]);
});

test("boundLinkedIssues enforces 1 KB per issue and 2 KB total limits", () => {
  const issues = [
    { number: 1, title: "First", body: "a".repeat(5_000) },
    { number: 2, title: "Second", body: "b".repeat(5_000) },
    { number: 3, title: "Third", body: "c".repeat(5_000) },
  ];
  const bounded = boundLinkedIssues(issues);
  expect(bounded).toHaveLength(2);
  expect(
    Buffer.byteLength(bounded[0]!.title, "utf8") + Buffer.byteLength(bounded[0]!.body, "utf8"),
  ).toBeLessThanOrEqual(1_000);
  const total = bounded.reduce(
    (sum, issue) =>
      sum + Buffer.byteLength(issue.title, "utf8") + Buffer.byteLength(issue.body, "utf8"),
    0,
  );
  expect(total).toBeLessThanOrEqual(2_048);
});

test("snapshot fetches up to two same-repo linked issues and ignores cross-repo references", async () => {
  const key = generateKeyPairSync("rsa", { modulusLength: 2048 })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();
  const config = { appId: "123", privateKey: key };
  const fetcher = vi.fn(async (url: string | URL | Request) => {
    const path = String(url).slice("https://api.github.com".length);
    let value: unknown;
    if (path === "/app") value = { id: 123, slug: "fixture-agent" };
    else if (path.endsWith("/access_tokens"))
      value = {
        token: "installation-fixture-token",
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      };
    else if (path.includes("/files?"))
      value = [{ filename: "src/a.ts", patch: "@@ -1 +1 @@\n-old\n+new" }];
    else if (path.includes("/contents/")) value = new Response("", { status: 404 });
    else if (path.endsWith("/issues/12"))
      value = { title: "Issue twelve", body: "Expected behavior ".repeat(200), state: "open" };
    else if (path.endsWith("/issues/13"))
      value = { title: "Issue thirteen", body: "Short requirement", state: "closed" };
    else if (path.includes("/issues/"))
      value = { title: "Should not be fetched", body: "Cross-repo or extra", state: "open" };
    else
      value = {
        number: 2,
        head: { sha: "head", repo: { id: 10 } },
        base: { sha: "base", repo: { id: 10 } },
        title: "Add billing guard",
        body: "Fixes #12\nAlso #13 and other/repo#99",
        state: "open",
        draft: false,
        changed_files: 1,
      };
    return value instanceof Response
      ? value
      : new Response(JSON.stringify(value), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
  });
  const gateway = createGithub(config, fetcher as Fetch);
  const run: Run = {
    id: "r",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 2,
    command: "review",
    requestedHead: "head",
    headSha: "head",
    actor: null,
    question: null,
    dedupeKey: "d",
    status: "running",
    output: null,
    attempts: 1,
  };
  const snapshot = await gateway.snapshot(run, AbortSignal.timeout(1000));
  expect(snapshot.linkedIssues?.map((issue) => issue.number)).toEqual([12, 13]);
  expect(snapshot.linkedIssues?.[0]).toMatchObject({ title: "Issue twelve", state: "open" });
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith("/issues/12"))).toBe(true);
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith("/issues/99"))).toBe(false);
  const total = snapshot.linkedIssues!.reduce(
    (sum, issue) =>
      sum + Buffer.byteLength(issue.title, "utf8") + Buffer.byteLength(issue.body, "utf8"),
    0,
  );
  expect(total).toBeLessThanOrEqual(2_048);
});

test("formatContextPrompt injects linked issues inside an untrusted block", () => {
  const run: Run = {
    id: "r",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 2,
    command: "review",
    requestedHead: "head",
    headSha: "head",
    actor: null,
    question: null,
    dedupeKey: "d",
    status: "running",
    output: null,
    attempts: 1,
  };
  const snapshot: Snapshot = {
    headSha: "head",
    baseSha: "base",
    title: "Add billing guard",
    body: "Fixes #12",
    state: "open",
    isFork: false,
    draft: false,
    files: [],
    partial: false,
    trustedInstructions: "",
    linkedIssues: [{ number: 12, title: "Issue twelve", body: "Expected behavior", state: "open" }],
  };
  const prompt = formatContextPrompt({ run, snapshot, files: [], budgetBytes: 10_000 });
  expect(prompt.text).toContain("<linked_issues>");
  expect(prompt.text).toContain("### Issue #12: Issue twelve");
  expect(prompt.text).toContain("Expected behavior");
  expect(prompt.text).toContain("</linked_issues>");
});

import { generateKeyPairSync } from "node:crypto";
import { expect, test, vi } from "vitest";
import { addedLines, createGithub, type Fetch } from "./github.ts";
import { PublicationNotSent } from "../execution/publication-error.ts";
import type { Run } from "../execution/contracts.ts";
const key = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ type: "pkcs8", format: "pem" })
  .toString();
const config = { appId: "123", privateKey: key };
const run: Run = {
  id: "a",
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
const marker = "<!-- strivon:run:11111111-1111-4111-8111-111111111111 -->";
const output = {
  body: "Review",
  findings: [{ path: "a.ts", line: 2, body: "Defect", severity: "high" as const }],
  partial: false,
  usage: null,
};
function pr(head = "head", fork = false) {
  return {
    number: 2,
    head: { sha: head, repo: { id: fork ? 11 : 10 } },
    base: { sha: "base", repo: { id: 10 } },
    title: "Change",
    body: "Human description",
    state: "open",
    draft: false,
    changed_files: 1,
  };
}
function setup(handler: (path: string, init: RequestInit) => unknown = () => pr()) {
  const fetcher = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    const path = new URL(String(url)).pathname;
    const value =
      path === "/app"
        ? { id: 123, slug: "fixture-agent" }
        : path.endsWith("/access_tokens")
          ? {
              token: "installation-fixture-token",
              expires_at: new Date(Date.now() + 3_600_000).toISOString(),
            }
          : handler(String(url).slice("https://api.github.com".length), init);
    return value instanceof Response
      ? value
      : new Response(JSON.stringify(value), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
  });
  return { gateway: createGithub(config, fetcher as Fetch), fetcher };
}
test("added-line anchors exclude removed and context lines", () =>
  expect(addedLines("@@ -1,3 +1,4 @@\n unchanged\n-old\n+new\n+newer\n context")).toEqual([2, 3]));
test("snapshot pins instructions to base and verifies fork identity and changed lines", async () => {
  const { gateway, fetcher } = setup((path) =>
    path.includes("/files?")
      ? [{ filename: "a.ts", patch: "@@ -1 +1 @@\n-old\n+new" }]
      : path.includes("/contents/")
        ? new Response("", { status: 404 })
        : pr("head", true),
  );
  const snapshot = await gateway.snapshot(run, AbortSignal.timeout(1000));
  expect(snapshot.isFork).toBe(true);
  expect(snapshot.files[0].changedLines).toEqual([1]);
  expect(
    fetcher.mock.calls.some(([url]) => String(url).includes("contents/AGENTS.md?ref=base")),
  ).toBe(true);
  expect(
    fetcher.mock.calls.every(([url]) => String(url).startsWith("https://api.github.com/")),
  ).toBe(true);
});
test("head movement during context retrieval aborts instead of mixing commits", async () => {
  let n = 0;
  const { gateway } = setup((path) =>
    path.includes("/files?")
      ? []
      : path.includes("/contents/")
        ? new Response("", { status: 404 })
        : pr(n++ ? "new" : "head"),
  );
  await expect(gateway.snapshot(run, AbortSignal.timeout(1000))).rejects.toMatchObject({
    code: "scm_stale_head",
  });
});
test.each([
  ["write", true],
  ["read", false],
  ["triage", false],
] as const)("manual actor %s permission gates execution", async (permission, allowed) => {
  const { gateway } = setup(() => ({ permission }));
  expect(await gateway.canExecute({ ...run, actor: "user" }, AbortSignal.timeout(1000))).toBe(
    allowed,
  );
});
test("stale head cannot produce any publication request", async () => {
  const { gateway, fetcher } = setup(() => pr("new-head"));
  await expect(
    gateway.publish(run, output, marker, AbortSignal.timeout(1000)),
  ).rejects.toMatchObject({ code: "publication_not_sent", reason: "scm_stale_head" });
  expect(
    fetcher.mock.calls.filter(
      ([url, init]) => init?.method === "POST" && !String(url).endsWith("access_tokens"),
    ),
  ).toHaveLength(0);
});
test("review publishes a commit-pinned review with inline severity and stable marker", async () => {
  const { gateway, fetcher } = setup((path, init) =>
    init.method === "POST" && path.endsWith("/reviews") ? { id: 45 } : pr(),
  );
  expect(await gateway.publish(run, output, marker, AbortSignal.timeout(1000))).toBe("45");
  const call = fetcher.mock.calls.find(([url]) => String(url).endsWith("/reviews"))!;
  const body = JSON.parse(String(call[1]?.body));
  expect(body).toMatchObject({
    commit_id: "head",
    event: "COMMENT",
    comments: [{ path: "a.ts", line: 2, side: "RIGHT" }],
  });
  expect(body.body).toContain("Merge Signal");
  expect(body.body).toContain(marker);
  expect(body.comments[0]?.body).toContain("Prompt To Fix With AI");
  expect(body.comments[0]?.body).toContain("https://claude.ai/code?");
  expect(call[1]?.redirect).toBe("error");
});
test("reconciliation ignores a copied marker from another account", async () => {
  const { gateway } = setup(() => [{ id: 50, body: marker, user: { login: "attacker" } }]);
  expect(await gateway.reconcile(run, marker, AbortSignal.timeout(1000))).toEqual({
    kind: "absent",
  });
});
test("reconciliation acknowledges only the configured application's author", async () => {
  const { gateway } = setup(() => [
    { id: 51, body: marker, user: { login: "fixture-agent[bot]" } },
  ]);
  expect(await gateway.reconcile(run, marker, AbortSignal.timeout(1000))).toEqual({
    kind: "found",
    externalId: "51",
  });
});
test("oversized or failed responses have safe errors", async () => {
  const large = setup(() => new Response(" ".repeat(2_100_000)));
  await expect(large.gateway.currentHead(run, AbortSignal.timeout(1000))).rejects.toMatchObject({
    code: "scm_response_invalid",
  });
  const denied = setup(() => new Response("provider-secret-text", { status: 401 }));
  await expect(denied.gateway.currentHead(run, AbortSignal.timeout(1000))).rejects.toMatchObject({
    code: "scm_auth",
    message: "GitHub authentication failed",
  });
});
test("describe proposes an issue comment and never replaces human PR prose", async () => {
  const { gateway, fetcher } = setup((_path, init) => (init.method === "POST" ? { id: 65 } : pr()));
  expect(
    await gateway.publish(
      { ...run, command: "describe" },
      { ...output, findings: [] },
      marker,
      AbortSignal.timeout(1000),
    ),
  ).toBe("65");
  expect(fetcher.mock.calls.some(([_url, init]) => init?.method === "PATCH")).toBe(false);
  const call = fetcher.mock.calls.find(([url]) => String(url).endsWith("/issues/2/comments"))!;
  const body = JSON.parse(String(call[1]?.body)).body;
  expect(body).toContain("Proposed PR description");
  expect(body).toContain("Review");
  expect(body).toContain("Reviewed commit: `head`");
  expect(body).toContain(marker);
});
test("describe reconciliation verifies app-authored issue comments instead of trusting PR body markers", async () => {
  const { gateway, fetcher } = setup(() => [
    { id: 65, body: marker, user: { login: "fixture-agent[bot]" } },
  ]);
  expect(
    await gateway.reconcile({ ...run, command: "describe" }, marker, AbortSignal.timeout(1000)),
  ).toEqual({ kind: "found", externalId: "65" });
  expect(fetcher.mock.calls.some(([url]) => String(url).includes("/issues/2/comments?"))).toBe(
    true,
  );
});
test("preflight permission denial is explicitly not sent", async () => {
  const { gateway, fetcher } = setup((path) =>
    path.includes("/permission") ? { permission: "read" } : pr(),
  );
  await expect(
    gateway.publish({ ...run, actor: "reader" }, output, marker, AbortSignal.timeout(1000)),
  ).rejects.toMatchObject({ code: "publication_not_sent", reason: "scm_permission" });
  expect(
    fetcher.mock.calls.filter(
      ([url, init]) => init?.method === "POST" && !String(url).endsWith("access_tokens"),
    ),
  ).toHaveLength(0);
});
test("failed preflight reads are explicitly not sent", async () => {
  const { gateway } = setup(() => new Response("private server body", { status: 502 }));
  await expect(
    gateway.publish(run, output, marker, AbortSignal.timeout(1000)),
  ).rejects.toBeInstanceOf(PublicationNotSent);
});
test("exhausted bounded reconciliation returns unknown, never an assertion that no write exists", async () => {
  const { gateway } = setup(() =>
    Array.from({ length: 100 }, (_, id) => ({ id: id + 1, body: "Other review", user: null })),
  );
  expect(await gateway.reconcile(run, marker, AbortSignal.timeout(1000))).toEqual({
    kind: "unknown",
  });
});
test("a failed publication request remains potentially issued and is sent only once", async () => {
  const { gateway, fetcher } = setup((_path, init) =>
    init.method === "POST" ? new Response("private upstream body", { status: 502 }) : pr(),
  );
  const failure = await gateway
    .publish(run, output, marker, AbortSignal.timeout(1000))
    .catch((error) => error);
  expect(failure).toMatchObject({ code: "scm_request_failed", message: "GitHub request failed" });
  expect(failure).not.toBeInstanceOf(PublicationNotSent);
  expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith("/reviews"))).toHaveLength(1);
});
test.each([".", ".."])(
  "repository path traversal token %s is rejected before network",
  async (repository) => {
    const { gateway, fetcher } = setup();
    await expect(
      gateway.currentHead({ ...run, repository }, AbortSignal.timeout(1000)),
    ).rejects.toMatchObject({ code: "scm_config" });
    expect(fetcher).not.toHaveBeenCalled();
  },
);

test("snapshot uses incremental compare diff when previousReviewedHead is present and falls back on 404", async () => {
  const { gateway, fetcher } = setup((path) => {
    if (path.includes("/compare/prev-sha...head")) {
      return { status: "ahead", files: [{ filename: "inc.ts", patch: "@@ -1 +1 @@\n-a\n+b" }] };
    }
    if (path.includes("/contents/")) return new Response("", { status: 404 });
    return pr("head", false);
  });
  const incSnap = await gateway.snapshot(
    { ...run, previousReviewedHead: "prev-sha" },
    AbortSignal.timeout(1000),
  );
  expect(incSnap.incrementalFromSha).toBe("prev-sha");
  expect(incSnap.files.map((f) => f.path)).toEqual(["inc.ts"]);
  expect(fetcher.mock.calls.some(([url]) => String(url).includes("/pulls/2/files"))).toBe(false);

  const fallback = setup((path) => {
    if (path.includes("/compare/missing-sha...head")) return new Response("", { status: 404 });
    if (path.includes("/files?")) {
      return [{ filename: "full.ts", patch: "@@ -1 +1 @@\n-a\n+b" }];
    }
    if (path.includes("/contents/")) return new Response("", { status: 404 });
    return pr("head", false);
  });
  const fullSnap = await fallback.gateway.snapshot(
    { ...run, previousReviewedHead: "missing-sha" },
    AbortSignal.timeout(1000),
  );
  expect(fullSnap.incrementalFromSha).toBeUndefined();
  expect(fullSnap.files.map((f) => f.path)).toEqual(["full.ts"]);
});

test("publishCheckRun posts check run status and degrades gracefully on 403 permission denial", async () => {
  const { gateway, fetcher } = setup(() => ({ id: 999 }));
  await gateway.publishCheckRun?.(
    run,
    "completed",
    { conclusion: "success", title: "No findings", summary: "Strivon review completed." },
    AbortSignal.timeout(1000),
  );
  const postCall = fetcher.mock.calls.find(([url]) => String(url).endsWith("/check-runs"));
  expect(postCall).toBeDefined();

  const denied = setup(() => new Response("", { status: 403 }));
  await expect(
    denied.gateway.publishCheckRun?.(
      run,
      "completed",
      { conclusion: "failure", title: "1 blocking", summary: "Issue" },
      AbortSignal.timeout(1000),
    ),
  ).resolves.toBeUndefined();
});

test("snapshot preserves previous_filename for renamed files", async () => {
  const { gateway } = setup((path) =>
    path.includes("/files?")
      ? [
          {
            filename: "src/new.ts",
            previous_filename: "src/old.ts",
            status: "renamed",
            patch: "@@ -1 +1 @@\n-a\n+b",
          },
        ]
      : path.includes("/contents/")
        ? new Response("", { status: 404 })
        : pr(),
  );
  const snapshot = await gateway.snapshot(run, AbortSignal.timeout(1000));
  expect(snapshot.files[0]).toMatchObject({
    path: "src/new.ts",
    previousPath: "src/old.ts",
    status: "renamed",
  });
});

test("resolveReviewThreads resolves only bot-authored matching threads via GraphQL", async () => {
  const fetcher = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    const value = await (async () => {
      const u = new URL(String(url));
      if (u.pathname === "/app") return { id: 123, slug: "fixture-agent" };
      if (u.pathname.endsWith("/access_tokens"))
        return {
          token: "installation-fixture-token",
          expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        };
      if (u.pathname === "/graphql") {
        const body = JSON.parse(String(init.body)) as {
          query: string;
          variables?: Record<string, unknown>;
        };
        if (body.query.includes("resolveReviewThread")) {
          return {
            data: {
              resolveReviewThread: { thread: { id: body.variables?.threadId, isResolved: true } },
            },
          };
        }
        return {
          data: {
            repository: {
              pullRequest: {
                reviewThreads: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: [
                    {
                      id: "PRRT_bot",
                      isResolved: false,
                      path: "a.ts",
                      line: 2,
                      comments: {
                        nodes: [
                          {
                            databaseId: 90,
                            body: "Defect finding",
                            author: { login: "fixture-agent[bot]" },
                          },
                        ],
                      },
                    },
                    {
                      id: "PRRT_human",
                      isResolved: false,
                      path: "a.ts",
                      line: 2,
                      comments: {
                        nodes: [
                          { databaseId: 91, body: "Human comment", author: { login: "alice" } },
                        ],
                      },
                    },
                  ],
                },
              },
            },
          },
        };
      }
      return pr();
    })();
    return new Response(JSON.stringify(value), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  const gateway = createGithub(config, fetcher as Fetch);
  const findings = [
    {
      fingerprint: "fp",
      path: "a.ts",
      line: 2,
      severity: "high" as const,
      body: "Defect finding",
      status: "resolved" as const,
      headSha: "old",
    },
  ];
  expect(await gateway.listBotReviewThreads?.(run, AbortSignal.timeout(1000))).toEqual([
    {
      threadNodeId: "PRRT_bot",
      commentId: "90",
      path: "a.ts",
      line: 2,
      isResolved: false,
      body: "Defect finding",
    },
  ]);
  expect(await gateway.resolveReviewThreads?.(run, findings, AbortSignal.timeout(1000))).toBe(1);
  const mutationCalls = fetcher.mock.calls.filter(([url, init]) => {
    const u = new URL(String(url));
    return u.pathname === "/graphql" && String(init?.body).includes("resolveReviewThread");
  });
  expect(mutationCalls).toHaveLength(1);
  expect(String(mutationCalls[0]?.[1]?.body)).toContain("PRRT_bot");
});

test("publishCheckRun batches more than 50 annotations via PATCH in chunks of 50", async () => {
  const { gateway, fetcher } = setup((path, init) =>
    path.endsWith("/check-runs") && init.method === "POST" ? { id: 321 } : { ok: true },
  );
  const annotations = Array.from({ length: 55 }, (_, index) => ({
    path: `src/file${index}.ts`,
    start_line: 1,
    end_line: 1,
    annotation_level: "warning" as const,
    message: `Finding ${index}`,
  }));
  await gateway.publishCheckRun?.(
    run,
    "completed",
    { conclusion: "failure", title: "Findings", summary: "Summary", annotations },
    AbortSignal.timeout(1000),
  );
  const calls = fetcher.mock.calls.filter(([url]) => String(url).includes("/check-runs"));
  const post = calls.find(([, init]) => init?.method === "POST");
  const patch = calls.find(([, init]) => init?.method === "PATCH");
  expect(JSON.parse(String(post?.[1]?.body)).output.annotations).toHaveLength(50);
  expect(String(patch?.[0])).toContain("/check-runs/321");
  expect(JSON.parse(String(patch?.[1]?.body)).output.annotations).toHaveLength(5);
});

test("review comments include start_line and start_side for multi-line suggestions", async () => {
  const { gateway, fetcher } = setup((path, init) =>
    init.method === "POST" && path.endsWith("/reviews") ? { id: 46 } : pr(),
  );
  await gateway.publish(
    run,
    {
      ...output,
      findings: [
        {
          path: "a.ts",
          line: 3,
          startLine: 2,
          body: "Multi-line fix",
          severity: "medium",
        },
        { path: "a.ts", line: 5, body: "Single-line fix", severity: "low" },
      ],
    },
    marker,
    AbortSignal.timeout(1000),
  );
  const call = fetcher.mock.calls.find(([url]) => String(url).endsWith("/reviews"))!;
  const body = JSON.parse(String(call[1]?.body));
  expect(body.comments[0]).toMatchObject({
    path: "a.ts",
    line: 3,
    start_line: 2,
    start_side: "RIGHT",
    side: "RIGHT",
  });
  expect(body.comments[1]).not.toHaveProperty("start_line");
});

test("fork PR publication is allowed only when approvedBy is recorded", async () => {
  const { gateway, fetcher } = setup((path, init) =>
    init.method === "POST" && path.endsWith("/reviews") ? { id: 47 } : pr("head", true),
  );
  await expect(
    gateway.publish(run, output, marker, AbortSignal.timeout(1000)),
  ).rejects.toMatchObject({ code: "publication_not_sent", reason: "scm_stale_head" });
  expect(
    fetcher.mock.calls.some(
      ([, init]) =>
        init?.method === "POST" &&
        init?.body !== undefined &&
        String(init.body).includes("COMMENT"),
    ),
  ).toBe(false);

  const approved = setup((path, init) =>
    init.method === "POST" && path.endsWith("/reviews") ? { id: 47 } : pr("head", true),
  );
  expect(
    await approved.gateway.publish(
      { ...run, approvedBy: "alice" },
      output,
      marker,
      AbortSignal.timeout(1000),
    ),
  ).toBe("47");
});

test("org policy uses only the installation's .github default branch and caches per installation", async () => {
  const file = (text: string) => ({
    type: "file",
    size: text.length,
    encoding: "base64",
    content: Buffer.from(text).toString("base64"),
  });
  const { gateway, fetcher } = setup((path) => {
    if (path === "/repos/acme/.github/contents/.strivon.yml")
      return file("extends: preset:strict\nignore: [generated]\nmax_findings: 3");
    if (path.endsWith("/contents/.strivon.yml?ref=base"))
      return file("extends: https://example.com/yml\nmax_findings: 8");
    if (path.includes("/contents/")) return new Response("", { status: 404 });
    if (path.includes("/files?"))
      return [{ filename: "generated/a.ts", patch: "@@ -1 +1 @@\n-old\n+new" }];
    return pr();
  });
  for (const installationId of [1, 1, 2]) {
    const snapshot = await gateway.snapshot({ ...run, installationId }, AbortSignal.timeout(1000));
    expect(snapshot.repoPolicy).toMatchObject({ maxFindings: 8, failOnSeverity: "medium" });
    expect(snapshot.files).toEqual([]);
  }
  const calls = fetcher.mock.calls;
  expect(calls.filter(([url]) => String(url).includes("/.github/contents/"))).toHaveLength(2);
  expect(
    calls.filter(([, init]) => init?.body === JSON.stringify({ repositories: [".github"] })),
  ).toHaveLength(2);
  expect(calls.every(([url]) => String(url).startsWith("https://api.github.com/"))).toBe(true);
});

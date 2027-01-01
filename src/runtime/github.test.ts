import { generateKeyPairSync } from "node:crypto";
import { expect, test, vi } from "vitest";
import { addedLines, createGithub, type Fetch, type GithubConfig } from "./github.ts";
import { extractChangedSymbols, verifySymbolReferenceInCode } from "./symbol-impact.ts";
import { runGatewayContractTests } from "./tools/gateway-contract.ts";
import { PublicationNotSent, PublicationRejected } from "../execution/publication-error.ts";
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
function setup(
  handler: (path: string, init: RequestInit) => unknown = () => pr(),
  overrides: Partial<GithubConfig> = {},
) {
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
  return { gateway: createGithub({ ...config, ...overrides }, fetcher as Fetch), fetcher };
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
test("snapshot populates baseBranch, authorLogin, authorType, and labels", async () => {
  const { gateway } = setup((path) => {
    if (path.includes("/files?")) return [{ filename: "a.ts", patch: "@@ -1 +1 @@\n+x" }];
    if (path.includes("/contents/")) return new Response("", { status: 404 });
    return {
      ...pr(),
      head: { sha: "head", ref: "feat/x", repo: { id: 10 } },
      base: { sha: "base", ref: "release/v2", repo: { id: 10 } },
      user: { login: "renovate[bot]", type: "Bot" },
      labels: [{ name: "dependencies" }, { name: "automerge" }],
    };
  });
  const snapshot = await gateway.snapshot(run, AbortSignal.timeout(1000));
  expect(snapshot.headBranch).toBe("feat/x");
  expect(snapshot.baseBranch).toBe("release/v2");
  expect(snapshot.authorLogin).toBe("renovate[bot]");
  expect(snapshot.authorType).toBe("Bot");
  expect(snapshot.labels).toEqual(["dependencies", "automerge"]);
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
test("a marker in a mutable PR body is unknown, not proof of delivery", async () => {
  const { gateway } = setup((path) =>
    path === "/repos/acme/repo/pulls/2"
      ? { ...pr(), body: `Edited by hand: ${marker}` }
      : [{ id: 1, body: "unrelated", user: { login: "fixture-agent[bot]" } }],
  );
  expect(
    await gateway.reconcile({ ...run, command: "describe" }, marker, AbortSignal.timeout(1000)),
  ).toEqual({ kind: "unknown" });
});
test("a failed listing never proves absence", async () => {
  const { gateway } = setup(() => new Response("", { status: 502 }));
  await expect(gateway.reconcile(run, marker, AbortSignal.timeout(1000))).rejects.toBeDefined();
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
test("a successful publication is authoritative even at zero remaining quota", async () => {
  const { gateway } = setup((path, init) =>
    init.method === "POST" && path.endsWith("/reviews")
      ? new Response(JSON.stringify({ id: 77 }), {
          status: 201,
          headers: { "content-type": "application/json", "x-ratelimit-remaining": "0" },
        })
      : pr(),
  );
  expect(await gateway.publish(run, output, marker, AbortSignal.timeout(1000))).toBe("77");
});

test("a proven validation refusal of the review mutation is a typed rejection, not uncertainty", async () => {
  const { gateway } = setup((path, init) =>
    init.method === "POST" && path.endsWith("/reviews")
      ? Response.json(
          {
            message: "Validation Failed",
            errors: [{ resource: "PullRequestReviewComment", field: "line", code: "invalid" }],
            documentation_url: "https://docs.github.com/rest",
          },
          { status: 422 },
        )
      : pr(),
  );
  const failure = await gateway
    .publish(run, output, marker, AbortSignal.timeout(1000))
    .catch((error) => error);
  expect(failure).toMatchObject({
    code: "publication_rejected",
    operation: "review_post",
    status: 422,
    reason: "invalid_anchor",
    retry: "never",
    outcome: "invalid_payload",
  });
});

test("an ambiguous 422 stays an unknown outcome that must be reconciled", async () => {
  const { gateway } = setup((path, init) =>
    init.method === "POST" && path.endsWith("/reviews")
      ? new Response("Validation failed for some private reason", { status: 422 })
      : pr(),
  );
  const failure = await gateway
    .publish(run, output, marker, AbortSignal.timeout(1000))
    .catch((error) => error);
  expect(failure).toMatchObject({ code: "scm_request_failed" });
  expect(failure).not.toBeInstanceOf(PublicationRejected);
});

test.each([
  [401, {}, "permission_revoked", "never", "scm_auth", null],
  [403, {}, "permission_revoked", "never", "scm_permission", null],
  [429, { "retry-after": "90" }, "throttled", "after_interval", "scm_rate_limit", 90],
  [
    403,
    { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.ceil(Date.now() / 1000) + 45) },
    "throttled",
    "after_interval",
    "scm_rate_limit",
    45,
  ],
] as const)(
  "publication HTTP %i is classified only when the response proves refusal",
  async (status, headers, outcome, retry, reason, retryAfter) => {
    const { gateway } = setup((path, init) =>
      init.method === "POST" && path.endsWith("/reviews")
        ? new Response("", { status, headers })
        : pr(),
    );
    const failure = await gateway
      .publish(run, output, marker, AbortSignal.timeout(1000))
      .catch((error) => error);
    expect(failure).toMatchObject({
      code: "publication_rejected",
      operation: "review_post",
      status,
      outcome,
      retry,
      reason,
    });
    if (retryAfter === null) expect(failure.retryAfterSeconds).toBeNull();
    else expect(failure.retryAfterSeconds).toBeGreaterThanOrEqual(retryAfter - 2);
  },
);

test.each([
  ["review_post", "review" as const, undefined, undefined],
  ["reply_post", "ask" as const, undefined, 5],
  ["comment_post", "describe" as const, undefined, undefined],
  ["comment_patch", "describe" as const, undefined, undefined],
  ["pr_body_patch", "describe" as const, { describeMode: "fenced_pr_body" as const }, undefined],
] as const)(
  "the %s operation is preserved on a definite rejection",
  async (expected, command, renderOptions, replyToCommentId) => {
    const { gateway } = setup((path, init) => {
      if (init.method === "GET" && path.includes("/issues/2/comments?"))
        return expected === "comment_patch"
          ? [
              {
                id: 9,
                body: "<!-- strivon:slot:describe -->",
                user: { login: "fixture-agent[bot]" },
              },
            ]
          : [];
      if (init.method === "POST" || init.method === "PATCH")
        return Response.json(
          {
            message: "Validation Failed",
            errors: [{ resource: "IssueComment", field: "body", code: "invalid" }],
          },
          { status: 422 },
        );
      return pr();
    });
    const failure = await gateway
      .publish(
        { ...run, command, ...(replyToCommentId ? { replyToCommentId } : {}) },
        {
          ...output,
          findings: [],
          ...(renderOptions ? { renderOptions } : {}),
        },
        marker,
        AbortSignal.timeout(1000),
      )
      .catch((error) => error);
    expect(failure).toMatchObject({ code: "publication_rejected", operation: expected });
  },
);

test("a 5xx publication response remains an unknown outcome", async () => {
  const { gateway } = setup((path, init) =>
    init.method === "POST" && path.endsWith("/reviews")
      ? new Response("upstream disconnected", { status: 502 })
      : pr(),
  );
  const failure = await gateway
    .publish(run, output, marker, AbortSignal.timeout(1000))
    .catch((error) => error);
  expect(failure).toMatchObject({ code: "scm_request_failed" });
  expect(failure).not.toBeInstanceOf(PublicationRejected);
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
    if (path.includes("/pulls/2/files")) {
      return [{ filename: "inc.ts", patch: "@@ -1 +1 @@\n-a\n+b" }];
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
  expect(fetcher.mock.calls.some(([url]) => String(url).includes("/pulls/2/files"))).toBe(true);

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
  expect(
    denied.fetcher.mock.calls.some(([url]) => String(url).endsWith("/statuses/head")),
  ).toBe(true);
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

test.each([
  { statusCode: 403, status: "in_progress" as const, outcome: undefined, expectedState: "pending" },
  {
    statusCode: 403,
    status: "completed" as const,
    outcome: { conclusion: "success" as const, title: "No findings", summary: "Clean." },
    expectedState: "success",
  },
  {
    statusCode: 403,
    status: "completed" as const,
    outcome: { conclusion: "neutral" as const, title: "Partial review", summary: "Partial." },
    expectedState: "success",
  },
  {
    statusCode: 403,
    status: "completed" as const,
    outcome: {
      conclusion: "failure" as const,
      title: "x".repeat(180),
      summary: "Blocking defect.",
    },
    expectedState: "failure",
  },
  {
    statusCode: 404,
    status: "completed" as const,
    outcome: { conclusion: "cancelled" as const, title: "Review cancelled", summary: "Stopped." },
    expectedState: "error",
  },
])(
  "publishCheckRun falls back to commit status ($expectedState) when /check-runs returns $statusCode",
  async ({ statusCode, status, outcome, expectedState }) => {
    const { gateway, fetcher } = setup(
      (path) => {
        if (path.endsWith("/check-runs")) return new Response("", { status: statusCode });
        if (path.endsWith("/statuses/head")) return { id: 501 };
        return pr();
      },
      { publicBaseUrl: "https://strivon.example.com" },
    );

    await gateway.publishCheckRun?.(run, status, outcome, AbortSignal.timeout(1000));

    const statusCall = fetcher.mock.calls.find(([url]) => String(url).endsWith("/statuses/head"));
    expect(statusCall).toBeDefined();
    expect(statusCall?.[1]?.method).toBe("POST");
    const payload = JSON.parse(String(statusCall?.[1]?.body)) as {
      state: string;
      context: string;
      description: string;
      target_url?: string;
    };
    expect(payload.state).toBe(expectedState);
    expect(payload.context).toBe("strivon/review");
    expect(payload.description.length).toBeGreaterThan(0);
    expect(payload.description.length).toBeLessThanOrEqual(140);
    expect(payload.target_url?.startsWith("https://strivon.example.com")).toBe(true);
  },
);

test.each([null, "http://localhost:7224", "http://strivon.example.com"])(
  "publishCheckRun omits target_url on commit status fallback when publicBaseUrl is %s",
  async (publicBaseUrl) => {
    const { gateway, fetcher } = setup(
      (path) => {
        if (path.endsWith("/check-runs")) return new Response("", { status: 403 });
        if (path.endsWith("/statuses/head")) return { id: 502 };
        return pr();
      },
      { publicBaseUrl },
    );

    await gateway.publishCheckRun?.(
      run,
      "completed",
      { conclusion: "success", title: "No findings", summary: "Clean." },
      AbortSignal.timeout(1000),
    );

    const statusCall = fetcher.mock.calls.find(([url]) => String(url).endsWith("/statuses/head"));
    expect(statusCall).toBeDefined();
    const payload = JSON.parse(String(statusCall?.[1]?.body)) as Record<string, unknown>;
    expect(payload.target_url).toBeUndefined();
  },
);

test("snapshot populates expandedContext from headSha for top code files, preserves anchors, seeds repoTools cache, and degrades cleanly", async () => {
  const headFileContent = [
    "export function priorFn() {", // 1
    "  return 1;", // 2
    "}", // 3
    "", // 4
    "export async function authorizeAndCharge(user: { isAdmin: boolean }, amount: number) {", // 5
    "  if (!user.isAdmin) {", // 6
    "    throw new Error('Forbidden');", // 7
    "  }", // 8
    "  const fee = 5;", // 9
    "  const total = amount + fee;", // 10
    "  return charge(total);", // 11
    "}", // 12
  ].join("\n");

  const makeContentsFile = (text: string) => ({
    type: "file",
    encoding: "base64",
    size: Buffer.byteLength(text, "utf8"),
    content: Buffer.from(text, "utf8").toString("base64"),
  });

  const extraCodeFiles = Array.from({ length: 10 }, (_, idx) => ({
    filename: `src/mod${idx}.ts`,
    status: "modified",
    patch: `@@ -9,2 +9,2 @@\n   const fee = 5;\n-  const total = amount;\n+  const total = amount + fee;`,
  }));

  const { gateway, fetcher } = setup((path) => {
    if (path.includes("/files?")) {
      return [
        {
          filename: "src/auth.ts",
          status: "modified",
          patch:
            "@@ -9,2 +9,2 @@\n   const fee = 5;\n-  const total = amount;\n+  const total = amount + fee;",
        },
        {
          filename: "src/oversized.ts",
          status: "modified",
          patch:
            "@@ -9,2 +9,2 @@\n   const fee = 5;\n-  const total = amount;\n+  const total = amount + fee;",
        },
        {
          filename: "src/missing.ts",
          status: "modified",
          patch:
            "@@ -9,2 +9,2 @@\n   const fee = 5;\n-  const total = amount;\n+  const total = amount + fee;",
        },
        {
          filename: "src/errored.ts",
          status: "modified",
          patch:
            "@@ -9,2 +9,2 @@\n   const fee = 5;\n-  const total = amount;\n+  const total = amount + fee;",
        },
        {
          filename: "src/removed.ts",
          status: "removed",
          patch: "@@ -1,2 +0,0 @@\n-old\n-line",
        },
        {
          filename: "README.md",
          status: "modified",
          patch: "@@ -9,2 +9,2 @@\n context\n-old\n+new",
        },
        ...extraCodeFiles,
      ];
    }
    if (path.includes("contents/src/auth.ts?ref=head")) {
      return makeContentsFile(headFileContent);
    }
    if (path.includes("contents/src/oversized.ts?ref=head")) {
      return { type: "file", encoding: "base64", size: 256_000, content: "" };
    }
    if (path.includes("contents/src/errored.ts?ref=head")) {
      return new Response("upstream fail", { status: 502 });
    }
    if (path.includes("contents/src/mod") && path.includes("?ref=head")) {
      return makeContentsFile(headFileContent);
    }
    if (path.includes("/contents/")) {
      return new Response("", { status: 404 });
    }
    return pr("head", false);
  });

  const snapshot = await gateway.snapshot(run, AbortSignal.timeout(2_000));
  const auth = snapshot.files.find((f) => f.path === "src/auth.ts")!;
  expect(auth).toBeDefined();
  expect(auth.changedLines).toEqual([10]);
  expect(auth.hunkRightLines).toEqual([9, 10]);
  expect(auth.expandedContext).toHaveLength(1);
  expect(auth.expandedContext?.[0]?.beforeLines.map((l) => l.line)).toEqual([5, 6, 7, 8]);
  expect(auth.expandedContext?.[0]?.afterLines?.map((l) => l.line)).toEqual([11, 12]);

  // Degrades cleanly on oversized, 404, 502, removed, and non-code files
  expect(snapshot.files.find((f) => f.path === "src/oversized.ts")?.expandedContext).toBeUndefined();
  expect(snapshot.files.find((f) => f.path === "src/missing.ts")?.expandedContext).toBeUndefined();
  expect(snapshot.files.find((f) => f.path === "src/errored.ts")?.expandedContext).toBeUndefined();
  expect(snapshot.files.find((f) => f.path === "src/removed.ts")?.expandedContext).toBeUndefined();
  expect(snapshot.files.find((f) => f.path === "README.md")?.expandedContext).toBeUndefined();

  // Caps head fetches to top 8 eligible files
  const headFetchCount = fetcher.mock.calls.filter(([url]) =>
    String(url).includes("?ref=head"),
  ).length;
  expect(headFetchCount).toBe(8);

  // ReAct readFile on preloaded head file reuses seeded cache without duplicate GET
  const readRes = await snapshot.repoTools!.readFile("src/auth.ts", "head", 5, 10);
  expect(readRes.ok).toBe(true);
  if (readRes.ok) {
    expect(readRes.ref).toBe("head");
    expect(readRes.refSha).toBe("head");
    expect(readRes.snapshotId).toBe("head:head");
    expect(readRes.totalLines).toBe(12);
    expect(readRes.startLine).toBe(5);
    expect(readRes.endLine).toBe(10);
    expect(readRes.truncated).toBe(true);
    expect(readRes.rows.map((row) => row.text).join("\n")).toContain("authorizeAndCharge");
  }
  expect(
    fetcher.mock.calls.filter(([url]) => String(url).includes("contents/src/auth.ts?ref=head")),
  ).toHaveLength(1);
});

test("snapshot enforces 24_000 byte cap across expanded hunk contexts", async () => {
  const longLine = "  " + "x".repeat(900) + ";";
  const bigHeadLines = [
    "export function hugeFn() {",
    ...Array.from({ length: 24 }, () => longLine),
    "  const changed = 1;",
    "}",
  ];
  const bigHead = bigHeadLines.join("\n");
  const makeContentsFile = (text: string) => ({
    type: "file",
    encoding: "base64",
    size: Buffer.byteLength(text, "utf8"),
    content: Buffer.from(text, "utf8").toString("base64"),
  });

  const { gateway } = setup((path) => {
    if (path.includes("/files?")) {
      return [
        {
          filename: "src/one.ts",
          status: "modified",
          patch: "@@ -26,1 +26,1 @@\n-  const changed = 0;\n+  const changed = 1;",
        },
        {
          filename: "src/two.ts",
          status: "modified",
          patch: "@@ -26,1 +26,1 @@\n-  const changed = 0;\n+  const changed = 1;",
        },
      ];
    }
    if (path.includes("contents/src/one.ts?ref=head") || path.includes("contents/src/two.ts?ref=head")) {
      return makeContentsFile(bigHead);
    }
    if (path.includes("/contents/")) return new Response("", { status: 404 });
    return pr("head", false);
  });

  const snapshot = await gateway.snapshot(run, AbortSignal.timeout(2_000));
  const one = snapshot.files.find((f) => f.path === "src/one.ts")!;
  const two = snapshot.files.find((f) => f.path === "src/two.ts")!;
  expect(one.expandedContext).toBeDefined();
  // Second ~22KB expansion would exceed 24_000 byte snapshot cap so it is omitted cleanly
  expect(two.expandedContext).toBeUndefined();
});

function contentsFile(text: string) {
  return {
    type: "file",
    encoding: "base64",
    size: Buffer.byteLength(text, "utf8"),
    content: Buffer.from(text, "utf8").toString("base64"),
  };
}

/** Builds the real GitHub repo tool gateway through one snapshot. */
async function repoTools(
  handler: (path: string, init: RequestInit) => unknown,
  files: unknown[] = [],
) {
  const { gateway, fetcher } = setup((path, init) => {
    if (path.includes("/files?")) return files;
    if (path.includes("/contents/")) {
      const result = handler(path, init);
      return result === undefined ? new Response("", { status: 404 }) : result;
    }
    return pr();
  });
  const snapshot = await gateway.snapshot(run, AbortSignal.timeout(2_000));
  if (!snapshot.repoTools) throw new Error("repo tools were not built");
  return { tools: snapshot.repoTools, fetcher };
}

test("repo readFile maps a 404 to not_found", async () => {
  const { tools } = await repoTools(() => undefined);
  expect(await tools.readFile("missing.ts", "head", 1, 5)).toMatchObject({
    ok: false,
    code: "not_found",
    retryable: false,
  });
});

test("repo readFile maps an oversized file to too_large", async () => {
  const { tools } = await repoTools((path) =>
    path.includes("contents/big.ts")
      ? { type: "file", encoding: "base64", size: 256_000, content: "" }
      : undefined,
  );
  expect(await tools.readFile("big.ts", "head", 1, 5)).toMatchObject({
    ok: false,
    code: "too_large",
    retryable: false,
  });
});

test("repo readFile maps a rate-limited 403 to rate_limited", async () => {
  const { tools } = await repoTools((path) =>
    path.includes("contents/throttled.ts")
      ? new Response("", { status: 403, headers: { "x-ratelimit-remaining": "0" } })
      : undefined,
  );
  expect(await tools.readFile("throttled.ts", "head", 1, 5)).toMatchObject({
    ok: false,
    code: "rate_limited",
    retryable: true,
  });
});

test("repo readFile maps a 401 to unauthorized", async () => {
  const { tools } = await repoTools((path) =>
    path.includes("contents/private.ts") ? new Response("", { status: 401 }) : undefined,
  );
  expect(await tools.readFile("private.ts", "head", 1, 5)).toMatchObject({
    ok: false,
    code: "unauthorized",
    retryable: false,
  });
});

test("repo readFile maps a 429 and a permission 403 to rate_limited and unauthorized", async () => {
  const throttled = await repoTools((path) =>
    path.includes("contents/burst.ts") ? new Response("", { status: 429 }) : undefined,
  );
  expect(await throttled.tools.readFile("burst.ts", "head", 1, 5)).toMatchObject({
    ok: false,
    code: "rate_limited",
  });

  const forbidden = await repoTools((path) =>
    path.includes("contents/denied.ts") ? new Response("", { status: 403 }) : undefined,
  );
  expect(await forbidden.tools.readFile("denied.ts", "head", 1, 5)).toMatchObject({
    ok: false,
    code: "unauthorized",
  });
});

test("repo readFile maps a 500 to internal without echoing the response body", async () => {
  const { tools } = await repoTools((path) =>
    path.includes("contents/broken.ts")
      ? new Response("secret upstream body", { status: 500 })
      : undefined,
  );
  const result = await tools.readFile("broken.ts", "head", 1, 5);
  expect(result).toMatchObject({ ok: false, code: "internal" });
  if (!result.ok) expect(result.message).not.toContain("secret upstream body");
});

test("repo readFile maps a transport timeout to timeout", async () => {
  const { tools } = await repoTools((path) => {
    if (path.includes("contents/slow.ts")) {
      const error = new Error("timed out");
      error.name = "TimeoutError";
      throw error;
    }
    return undefined;
  });
  expect(await tools.readFile("slow.ts", "head", 1, 5)).toMatchObject({
    ok: false,
    code: "timeout",
  });
});

test("repo readFile maps GitHub's omitted-content oversize response to too_large", async () => {
  const { tools } = await repoTools((path) =>
    path.includes("contents/huge.ts")
      ? { type: "file", encoding: "none", size: 2_000_000, content: "" }
      : undefined,
  );
  expect(await tools.readFile("huge.ts", "head", 1, 5)).toMatchObject({
    ok: false,
    code: "too_large",
  });
});

test("repo readFile reports an aborted request as aborted", async () => {
  const { tools } = await repoTools(() => undefined);
  const controller = new AbortController();
  controller.abort();
  expect(await tools.readFile("file.ts", "head", 1, 5, controller.signal)).toMatchObject({
    ok: false,
    code: "aborted",
  });
});

test("searchCode with the src prefix excludes src2 paths", async () => {
  const patch = "@@ -1 +1 @@\n+needle";
  const { tools } = await repoTools(() => undefined, [
    { filename: "src/a.ts", patch },
    { filename: "src2/b.ts", patch },
  ]);
  const result = await tools.searchCode("needle", "src");
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.items.map((item) => item.path)).toEqual(["src/a.ts"]);
    expect(result.completeness).toEqual({
      status: "unknown",
      reason: "search_unavailable",
    });
  }
});

test("repo readFile at base returns baseSha content with matching refSha and snapshotId", async () => {
  const { tools } = await repoTools((path) => {
    if (path.includes("contents/config.ts?ref=base")) return contentsFile("base-one\nbase-two");
    if (path.includes("contents/config.ts?ref=head")) return contentsFile("head-one");
    return undefined;
  });
  expect(await tools.readFile("config.ts", "base", 1, 5)).toEqual({
    ok: true,
    path: "config.ts",
    ref: "base",
    refSha: "base",
    snapshotId: "base:base",
    totalLines: 2,
    startLine: 1,
    endLine: 2,
    rows: [
      { line: 1, text: "base-one" },
      { line: 2, text: "base-two" },
    ],
    truncated: false,
  });
});

test("repo readFile beyond EOF is not_found instead of a clamped window", async () => {
  const { tools } = await repoTools((path) =>
    path.includes("contents/short.ts") ? contentsFile("one\ntwo") : undefined,
  );
  expect(await tools.readFile("short.ts", "head", 3, 10)).toMatchObject({
    ok: false,
    code: "not_found",
    field: "startLine",
  });
});

test("listDirectory returns typed entries contained in the requested directory", async () => {
  const { tools } = await repoTools((path) =>
    path.includes("contents/src?ref=head")
      ? [
          { name: "a.ts", path: "src/a.ts", type: "file" },
          { name: "nested", path: "src/nested", type: "dir" },
          { name: "escape.ts", path: "src2/escape.ts", type: "file" },
          { name: "../evil.ts", path: "src/../evil.ts", type: "file" },
        ]
      : undefined,
  );
  const result = await tools.listDirectory("src", "head");
  expect(result).toMatchObject({
    ok: true,
    path: "src",
    ref: "head",
    refSha: "head",
    snapshotId: "head:head",
    completeness: { status: "complete" },
  });
  if (result.ok) {
    expect(result.entries).toEqual([
      { name: "a.ts", path: "src/a.ts", type: "file" },
      { name: "nested", path: "src/nested", type: "dir" },
    ]);
  }
});

runGatewayContractTests("github", async () => {
  const headFiles: Record<string, string> = {
    "src/a.ts": "alpha\nneedle one\n",
    "src2/b.ts": "beta\nneedle two\n",
    "src/window.ts": "one\ntwo\nthree\nfour\nfive\n",
    "src/empty.ts": "",
    "binary.ts": "a\u0000b",
    "large.ts": "x".repeat(200_000),
  };
  const baseFiles: Record<string, string> = {
    "src/a.ts": "base alpha\n",
    "base-only.ts": "base only\n",
  };
  for (let index = 0; index <= 80; index++) headFiles[`many/f${index}.ts`] = "manyneedle\n";

  function contentsResponse(relative: string): unknown {
    const url = new URL(`https://api.github.com${relative}`);
    const match = /^\/repos\/acme\/repo\/contents\/?(.*)$/.exec(url.pathname);
    if (!match) return undefined;
    const filePath = decodeURIComponent(match[1] ?? "");
    const ref = url.searchParams.get("ref");
    const files = ref === "base" ? baseFiles : headFiles;
    if (filePath === "link") {
      return {
        type: "symlink",
        encoding: "base64",
        content: Buffer.from("/etc/hosts").toString("base64"),
        size: 9,
      };
    }
    if (filePath && Object.hasOwn(files, filePath)) {
      const content = files[filePath]!;
      return {
        type: "file",
        encoding: "base64",
        content: Buffer.from(content).toString("base64"),
        size: Buffer.byteLength(content),
      };
    }
    const prefix = filePath ? `${filePath.replace(/\/+$/, "")}/` : "";
    const children = new Map<string, "file" | "dir">();
    for (const path of Object.keys(files)) {
      if (!path.startsWith(prefix)) continue;
      const [name, ...rest] = path.slice(prefix.length).split("/");
      if (!name) continue;
      const type = rest.length > 0 ? "dir" : "file";
      if (children.get(name) !== "dir") children.set(name, type);
    }
    if (children.size === 0) return new Response("", { status: 404 });
    return [...children].map(([name, type]) => ({ name, path: `${prefix}${name}`, type }));
  }

  const { gateway } = setup((relative) => {
    if (relative.includes("/files?")) return [];
    if (relative.startsWith("/search/code?")) {
      const url = new URL(`https://api.github.com${relative}`);
      const query = url.searchParams.get("q") ?? "";
      const prefix = /path:(\S+)/.exec(query)?.[1];
      const token = query.split(/\s+/)[0] ?? "";
      const paths = Object.keys(headFiles).filter(
        (path) =>
          (!prefix || path === prefix || path.startsWith(`${prefix}/`)) &&
          (headFiles[path] ?? "").includes(token),
      );
      return { total_count: paths.length, items: paths.slice(0, 10).map((path) => ({ path })) };
    }
    const contents = contentsResponse(relative);
    if (contents !== undefined) return contents;
    if (relative.includes("/contents/")) return new Response("", { status: 404 });
    return pr();
  });
  const snapshot = await gateway.snapshot(run, AbortSignal.timeout(2_000));
  return {
    name: "github",
    gateway: snapshot.repoTools!,
    headFiles,
    baseFiles,
    oversizedPath: "large.ts",
    symlinkPath: "link",
    binaryPath: "binary.ts",
    prefixProbe: { dir: "src", outsideDir: "src2", token: "needle" },
    resultLimitProbe: { dir: "many", token: "manyneedle", listCap: 80, searchCap: 10 },
  };
});

test("negative cache expires after the TTL while transient failures retry immediately", async () => {
  vi.useFakeTimers();
  try {
    const misses: number[] = [];
    const { tools, fetcher } = await repoTools(
      (path) => (path.includes("contents/miss.ts") ? new Response("", { status: 404 }) : undefined),
    );
    const countMiss = () =>
      fetcher.mock.calls.filter(([url]) => String(url).includes("contents/miss.ts")).length;

    expect(await tools.readFile("miss.ts", "head")).toMatchObject({ ok: false, code: "not_found" });
    expect(await tools.readFile("miss.ts", "head")).toMatchObject({ ok: false, code: "not_found" });
    expect(countMiss()).toBe(1);
    misses.push(countMiss());

    vi.setSystemTime(Date.now() + 30_001);
    expect(await tools.readFile("miss.ts", "head")).toMatchObject({ ok: false, code: "not_found" });
    expect(countMiss()).toBe(2);
  } finally {
    vi.useRealTimers();
  }

  let calls = 0;
  const { tools: retrying } = await repoTools((path) => {
    if (!path.includes("contents/retry.ts")) return undefined;
    calls++;
    return calls === 1 ? new Response("", { status: 500 }) : contentsFile("recovered");
  });
  expect(await retrying.readFile("retry.ts", "head")).toMatchObject({ ok: false, code: "internal" });
  const second = await retrying.readFile("retry.ts", "head");
  expect(second.ok).toBe(true);
  if (second.ok) expect(second.rows.map((row) => row.text)).toEqual(["recovered"]);
  expect(calls).toBe(2);
});

test("cached tool reads consume no additional HTTP attempts", async () => {
  const { tools, fetcher } = await repoTools((path) =>
    path.includes("contents/hit.ts") ? contentsFile("line one") : undefined,
  );
  expect(await tools.readFile("hit.ts", "head")).toMatchObject({ ok: true });
  expect(await tools.readFile("hit.ts", "head")).toMatchObject({ ok: true });
  const contentsCalls = fetcher.mock.calls.filter(([url]) =>
    String(url).includes("contents/hit.ts"),
  ).length;
  expect(contentsCalls).toBe(1);
});

test("tool HTTP attempts stop at the run cap", async () => {
  const { tools, fetcher } = await repoTools((path) =>
    path.includes("contents/f") ? contentsFile("x") : undefined,
  );
  for (let index = 0; index < 40; index++) {
    expect(await tools.readFile(`f${index}.ts`, "head"), String(index)).toMatchObject({ ok: true });
  }
  expect(await tools.readFile("f40.ts", "head")).toMatchObject({
    ok: false,
    code: "budget_exhausted",
  });
  const toolCalls = fetcher.mock.calls.filter(([url]) =>
    /contents\/f\d+\.ts/.test(String(url)),
  ).length;
  expect(toolCalls).toBe(40);
});

test("searchCode still calls GitHub /search/code when symbol matches cachedFiles and merges callers", async () => {
  const { gateway, fetcher } = setup((path) => {
    if (path.includes("/files?")) {
      return [
        { filename: "src/def.ts", patch: "@@ -1 +1 @@\n+export function targetFn() {}" },
      ];
    }
    if (path.startsWith("/search/code?")) {
      return {
        total_count: 2,
        items: [{ path: "src/def.ts" }, { path: "src/caller.ts" }],
      };
    }
    if (path.includes("contents/src/caller.ts?ref=head")) {
      return contentsFile('import { targetFn } from "./def.ts";\ntargetFn();\n');
    }
    if (path.includes("/contents/")) return new Response("", { status: 404 });
    return pr();
  });
  const snapshot = await gateway.snapshot(run, AbortSignal.timeout(2_000));
  const result = await snapshot.repoTools!.searchCode("targetFn");
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.items.map((item) => item.path)).toEqual(["src/def.ts", "src/caller.ts"]);
    expect(result.items[1]?.fragment).toContain("targetFn");
  }
  expect(fetcher.mock.calls.some(([url]) => String(url).includes("/search/code?"))).toBe(true);
});

test("fetchActionsLogTail streams past 300 KB and returns the EOF failure tail", async () => {
  const header = `${"npm ci installing package line\n".repeat(12_000)}`;
  const footer = "FAIL src/app.test.ts\nAssertionError: expected true to be false\n";
  const payload = header + footer;
  expect(Buffer.byteLength(payload, "utf8")).toBeGreaterThan(300_000);

  const { gateway } = setup((path) => {
    if (path.includes("/files?")) return [{ filename: "src/a.ts", patch: "@@ -1 +1 @@\n+x" }];
    if (path.includes("/check-runs?per_page=20")) {
      return {
        check_runs: [
          {
            id: 55,
            name: "test",
            status: "completed",
            conclusion: "failure",
            details_url: "https://github.com/acme/repo/actions/runs/1/job/88",
          },
        ],
      };
    }
    if (path.includes("/check-runs/55/annotations")) return [];
    if (path.includes("/actions/jobs/88/logs")) {
      const encoded = new TextEncoder().encode(payload);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const chunkSize = 64_000;
          for (let offset = 0; offset < encoded.byteLength; offset += chunkSize) {
            controller.enqueue(encoded.subarray(offset, offset + chunkSize));
          }
          controller.close();
        },
      });
      return new Response(stream, { status: 200 });
    }
    if (path.includes("/contents/")) return new Response("", { status: 404 });
    return pr();
  });

  const snapshot = await gateway.snapshot(
    { ...run, command: "checks" },
    AbortSignal.timeout(2_000),
  );
  const logTail = snapshot.ciFailures?.[0]?.logTail ?? "";
  expect(logTail).toContain("FAIL src/app.test.ts");
  expect(logTail).toContain("AssertionError: expected true to be false");
  expect(logTail).not.toBe("");
});

test("incremental compare intersects with current PR files to exclude upstream main merge files", async () => {
  const { gateway } = setup((path) => {
    if (path.includes("/compare/prev-sha...head")) {
      return {
        status: "ahead",
        files: [
          { filename: "src/pr-file.ts", patch: "@@ -1 +1 @@\n-old\n+new" },
          { filename: "src/upstream-main.ts", patch: "@@ -1 +1 @@\n-m1\n+m2" },
        ],
      };
    }
    if (path.includes("/pulls/2/files")) {
      return [{ filename: "src/pr-file.ts", patch: "@@ -1 +1 @@\n-old\n+new" }];
    }
    if (path.includes("/contents/")) return new Response("", { status: 404 });
    return pr("head", false);
  });
  const snap = await gateway.snapshot(
    { ...run, previousReviewedHead: "prev-sha" },
    AbortSignal.timeout(1_000),
  );
  expect(snap.incrementalFromSha).toBe("prev-sha");
  expect(snap.files.map((f) => f.path)).toEqual(["src/pr-file.ts"]);
});

test("snapshot fetches replyToCommentId directly when missing from the first 40 comments", async () => {
  const { gateway, fetcher } = setup((path) => {
    if (path.includes("/files?")) return [{ filename: "src/a.ts", patch: "@@ -1 +1 @@\n+x" }];
    if (path.includes("/pulls/2/comments?per_page=40")) {
      return Array.from({ length: 40 }, (_, i) => ({
        id: i + 1,
        body: `comment ${i + 1}`,
        user: { login: "alice" },
      }));
    }
    if (path.endsWith("/pulls/comments/999")) {
      return {
        id: 999,
        body: "Original bot finding",
        path: "src/a.ts",
        line: 1,
        user: { login: "fixture-agent[bot]" },
      };
    }
    if (path.includes("/contents/")) return new Response("", { status: 404 });
    return pr();
  });
  const snap = await gateway.snapshot(
    { ...run, command: "ask", replyToCommentId: 999 },
    AbortSignal.timeout(1_000),
  );
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith("/pulls/comments/999"))).toBe(
    true,
  );
  const parent = snap.priorReviewComments?.find((c) => c.id === 999);
  expect(parent).toMatchObject({
    id: 999,
    author: "fixture-agent[bot]",
    isBot: true,
    path: "src/a.ts",
    line: 1,
  });
});

test("symbol-impact preserves JS #fields / Rust attributes and extracts arrow, access-modified, and pub(crate) declarations", () => {
  expect(
    verifySymbolReferenceInCode("const x = this.#state; doWork(x);", "doWork", "src/widget.ts"),
  ).toBe(true);
  expect(
    verifySymbolReferenceInCode("#[derive(Debug)] pub fn helper() {}", "helper", "src/lib.rs"),
  ).toBe(true);
  expect(
    verifySymbolReferenceInCode("# doWork() is commented out", "doWork", "scripts/run.py"),
  ).toBe(false);

  const symbols = extractChangedSymbols([
    {
      path: "src/service.ts",
      patch: [
        "@@ -1,4 +1,4 @@",
        "+export const computeScore = () => 1;",
        "+export const fetchUser = async (id: string) => id;",
        "+  private async refreshToken(tok: string): Promise<void> {",
        "+  protected validateInput(raw: string) {",
        "+  public handleRequest() {",
      ].join("\n"),
      changedLines: [1, 2, 3, 4, 5],
    },
    {
      path: "src/lib.rs",
      patch: ["@@ -1,2 +1,2 @@", "+pub(crate) fn verifySig(sig: &[u8]) -> bool {", "+pub(crate) async fn loadState() {"].join(
        "\n",
      ),
      changedLines: [1, 2],
    },
  ]).map((s) => s.name);

  expect(symbols).toEqual(
    expect.arrayContaining([
      "computeScore",
      "fetchUser",
      "refreshToken",
      "validateInput",
      "handleRequest",
      "verifySig",
      "loadState",
    ]),
  );
});

test("publishCheckRun returns checkRunId from POST, uses PATCH with run.checkRunId, and falls back to POST on 404", async () => {
  const created = setup((path, init) =>
    path.endsWith("/check-runs") && init.method === "POST" ? { id: 4242 } : pr(),
  );
  const id = await created.gateway.publishCheckRun?.(
    run,
    "in_progress",
    undefined,
    AbortSignal.timeout(1_000),
  );
  expect(id).toBe("4242");

  const updated = setup((path, init) =>
    path.endsWith("/check-runs/4242") && init.method === "PATCH" ? { id: 4242 } : pr(),
  );
  const patchedId = await updated.gateway.publishCheckRun?.(
    { ...run, checkRunId: "4242" },
    "completed",
    { conclusion: "success", title: "All clear", summary: "Clean PR." },
    AbortSignal.timeout(1_000),
  );
  expect(patchedId).toBe("4242");
  expect(
    updated.fetcher.mock.calls.some(
      ([url, init]) => String(url).endsWith("/check-runs/4242") && init?.method === "PATCH",
    ),
  ).toBe(true);
  expect(
    updated.fetcher.mock.calls.some(
      ([url, init]) => String(url).endsWith("/check-runs") && init?.method === "POST",
    ),
  ).toBe(false);

  const fallback = setup((path, init) => {
    if (path.endsWith("/check-runs/4242") && init.method === "PATCH") {
      return new Response("", { status: 404 });
    }
    if (path.endsWith("/check-runs") && init.method === "POST") {
      return { id: 7777 };
    }
    return pr();
  });
  const fallbackId = await fallback.gateway.publishCheckRun?.(
    { ...run, checkRunId: "4242" },
    "completed",
    { conclusion: "success", title: "All clear", summary: "Clean PR." },
    AbortSignal.timeout(1_000),
  );
  expect(fallbackId).toBe("7777");
  expect(
    fallback.fetcher.mock.calls.some(
      ([url, init]) => String(url).endsWith("/check-runs/4242") && init?.method === "PATCH",
    ),
  ).toBe(true);
  expect(
    fallback.fetcher.mock.calls.some(
      ([url, init]) => String(url).endsWith("/check-runs") && init?.method === "POST",
    ),
  ).toBe(true);
});

test("publish retries once with comments: [] and downgraded summary section on 422 validation rejection", async () => {
  let reviewPosts = 0;
  const { gateway, fetcher } = setup((path, init) => {
    if (init.method === "POST" && path.endsWith("/reviews")) {
      reviewPosts++;
      if (reviewPosts === 1) {
        return Response.json(
          {
            message: "Validation Failed",
            errors: [{ resource: "PullRequestReviewComment", field: "line", code: "invalid" }],
          },
          { status: 422 },
        );
      }
      return { id: 88 };
    }
    return pr();
  });

  const externalId = await gateway.publish(run, output, marker, AbortSignal.timeout(1_000));
  expect(externalId).toBe("88");
  const reviewCalls = fetcher.mock.calls.filter(
    ([url, init]) => String(url).endsWith("/reviews") && init?.method === "POST",
  );
  expect(reviewCalls).toHaveLength(2);
  const retryBody = JSON.parse(String(reviewCalls[1]?.[1]?.body)) as {
    body: string;
    comments: unknown[];
  };
  expect(retryBody.comments).toEqual([]);
  expect(retryBody.body).toContain("### Findings moved to summary (line anchor rejected by GitHub)");
  expect(retryBody.body).toContain("a.ts:2");
  expect(retryBody.body).toContain("Defect");
  expect(retryBody.body).toContain(marker);
});

test("dismissReview sends PUT dismissal request with bounded message", async () => {
  const { gateway, fetcher } = setup((path, init) =>
    init.method === "PUT" && path.endsWith("/pulls/2/reviews/55/dismissals")
      ? { id: 55, state: "DISMISSED" }
      : pr(),
  );
  const longMessage = "x".repeat(600);
  await gateway.dismissReview?.(run, "55", longMessage, AbortSignal.timeout(1_000));
  const call = fetcher.mock.calls.find(([url]) => String(url).includes("/dismissals"));
  expect(call).toBeDefined();
  expect(String(call?.[0])).toBe("https://api.github.com/repos/acme/repo/pulls/2/reviews/55/dismissals");
  expect(call?.[1]?.method).toBe("PUT");
  const body = JSON.parse(String(call?.[1]?.body)) as { message: string };
  expect(body.message).toHaveLength(500);
});
